package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/godbus/dbus/v5"
)

const agentVersion = "1.0.0"

type Config struct {
	ServerURL    string
	Token        string
	IntervalSec  int
	DockerSocket string
	DBusSocket   string
	Hostname     string
}

type DiscoveredDockerContainer struct {
	Name       string `json:"name"`
	ID         string `json:"id"`
	Image      string `json:"image"`
	State      string `json:"state"`
	Health     string `json:"health,omitempty"`
	StatusText string `json:"statusText"`
}

type DiscoveredSystemdService struct {
	Name        string `json:"name"`
	ActiveState string `json:"activeState"`
	SubState    string `json:"subState"`
	Description string `json:"description"`
}

type HeartbeatPayload struct {
	AgentVersion     string                      `json:"agentVersion"`
	Hostname         string                      `json:"hostname"`
	OS               string                      `json:"os"`
	Arch             string                      `json:"arch"`
	IntervalSeconds  int                         `json:"intervalSeconds"`
	DockerAvailable  bool                        `json:"dockerAvailable"`
	SystemdAvailable bool                        `json:"systemdAvailable"`
	Docker           []DiscoveredDockerContainer `json:"docker"`
	Systemd          []DiscoveredSystemdService  `json:"systemd"`
}

// ─── Docker Discovery (Pure Unix Socket HTTP, 0 external deps) ───────────────

type rawDockerContainer struct {
	ID     string   `json:"Id"`
	Names  []string `json:"Names"`
	Image  string   `json:"Image"`
	State  string   `json:"State"`
	Status string   `json:"Status"`
}

func newDockerClient(socketPath string) *http.Client {
	dialer := &net.Dialer{Timeout: 3 * time.Second}
	return &http.Client{
		Timeout: 5 * time.Second,
		Transport: &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return dialer.DialContext(ctx, "unix", socketPath)
			},
			DisableKeepAlives: false,
			MaxIdleConns:      2,
			IdleConnTimeout:   60 * time.Second,
		},
	}
}

func parseDockerHealth(statusText string) string {
	lower := strings.ToLower(statusText)
	switch {
	case strings.Contains(lower, "(unhealthy)"):
		return "unhealthy"
	case strings.Contains(lower, "(healthy)"):
		return "healthy"
	case strings.Contains(lower, "(health: starting)"):
		return "starting"
	default:
		return ""
	}
}

func collectDocker(ctx context.Context, client *http.Client, socketPath string) ([]DiscoveredDockerContainer, bool) {
	if socketPath == "" {
		return []DiscoveredDockerContainer{}, false
	}
	if _, err := os.Stat(socketPath); err != nil {
		return []DiscoveredDockerContainer{}, false
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://docker/containers/json?all=true", nil)
	if err != nil {
		return []DiscoveredDockerContainer{}, false
	}

	resp, err := client.Do(req)
	if err != nil {
		return []DiscoveredDockerContainer{}, false
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return []DiscoveredDockerContainer{}, false
	}

	var raw []rawDockerContainer
	if err := json.NewDecoder(io.LimitReader(resp.Body, 4<<20)).Decode(&raw); err != nil {
		return []DiscoveredDockerContainer{}, false
	}

	out := make([]DiscoveredDockerContainer, 0, len(raw))
	for _, c := range raw {
		name := ""
		if len(c.Names) > 0 {
			name = strings.TrimPrefix(c.Names[0], "/")
		}
		shortID := c.ID
		if len(shortID) > 12 {
			shortID = shortID[:12]
		}
		if name == "" {
			name = shortID
		}
		out = append(out, DiscoveredDockerContainer{
			Name:       name,
			ID:         shortID,
			Image:      c.Image,
			State:      strings.ToLower(c.State),
			Health:     parseDockerHealth(c.Status),
			StatusText: c.Status,
		})
	}

	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, true
}

// ─── systemd Discovery (Pure Go D-Bus with systemctl CLI fallback) ───────────

type dbusUnitStatus struct {
	Name        string
	Description string
	LoadState   string
	ActiveState string
	SubState    string
	Following   string
	Path        dbus.ObjectPath
	JobID       uint32
	JobType     string
	JobPath     dbus.ObjectPath
}

type dbusUnitFile struct {
	Path  string
	State string
}

func collectSystemdViaDBus(socketPath string) ([]DiscoveredSystemdService, error) {
	if socketPath == "" {
		return nil, errors.New("dbus socket disabled")
	}
	if _, err := os.Stat(socketPath); err != nil {
		return nil, err
	}

	conn, err := dbus.Dial("unix:path=" + socketPath)
	if err != nil {
		return nil, err
	}
	defer conn.Close()

	if err := conn.Auth([]dbus.Auth{dbus.AuthExternal(strconv.Itoa(os.Geteuid()))}); err != nil {
		return nil, err
	}
	if err := conn.Hello(); err != nil {
		return nil, err
	}

	obj := conn.Object("org.freedesktop.systemd1", dbus.ObjectPath("/org/freedesktop/systemd1"))

	var units []dbusUnitStatus
	if err := obj.Call("org.freedesktop.systemd1.Manager.ListUnits", 0).Store(&units); err != nil {
		return nil, err
	}

	seen := make(map[string]struct{}, len(units))
	out := make([]DiscoveredSystemdService, 0, 64)

	for _, u := range units {
		if !strings.HasSuffix(u.Name, ".service") {
			continue
		}
		if u.LoadState != "loaded" {
			continue
		}
		// Skip transient/internal per-user session scope noise unless active/failed
		if strings.HasPrefix(u.Name, "systemd-") && u.ActiveState != "failed" {
			continue
		}
		seen[u.Name] = struct{}{}
		out = append(out, DiscoveredSystemdService{
			Name:        u.Name,
			ActiveState: u.ActiveState,
			SubState:    u.SubState,
			Description: u.Description,
		})
	}

	// Also include enabled .service unit files that are currently stopped (not in ListUnits)
	var unitFiles []dbusUnitFile
	if err := obj.Call("org.freedesktop.systemd1.Manager.ListUnitFiles", 0).Store(&unitFiles); err == nil {
		for _, uf := range unitFiles {
			if uf.State != "enabled" {
				continue
			}
			idx := strings.LastIndex(uf.Path, "/")
			name := uf.Path
			if idx >= 0 {
				name = uf.Path[idx+1:]
			}
			if !strings.HasSuffix(name, ".service") || strings.Contains(name, "@.service") {
				continue
			}
			if strings.HasPrefix(name, "systemd-") {
				continue
			}
			if _, ok := seen[name]; ok {
				continue
			}
			seen[name] = struct{}{}
			out = append(out, DiscoveredSystemdService{
				Name:        name,
				ActiveState: "inactive",
				SubState:    "dead",
				Description: "",
			})
		}
	}

	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

func collectSystemdViaCLI(ctx context.Context) ([]DiscoveredSystemdService, error) {
	if _, err := exec.LookPath("systemctl"); err != nil {
		return nil, err
	}
	cmdCtx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()

	raw, err := exec.CommandContext(
		cmdCtx,
		"systemctl",
		"list-units",
		"--type=service",
		"--all",
		"--no-pager",
		"--no-legend",
		"--plain",
	).Output()
	if err != nil {
		return nil, err
	}

	out := make([]DiscoveredSystemdService, 0, 64)
	for _, line := range strings.Split(string(raw), "\n") {
		line = strings.TrimSpace(line)
		if line == "" {
			continue
		}
		fields := strings.Fields(line)
		if len(fields) < 4 {
			continue
		}
		name := fields[0]
		loadState := fields[1]
		activeState := fields[2]
		subState := fields[3]
		if !strings.HasSuffix(name, ".service") || loadState != "loaded" {
			continue
		}
		if strings.HasPrefix(name, "systemd-") && activeState != "failed" {
			continue
		}
		desc := ""
		if len(fields) > 4 {
			desc = strings.Join(fields[4:], " ")
		}
		out = append(out, DiscoveredSystemdService{
			Name:        name,
			ActiveState: activeState,
			SubState:    subState,
			Description: desc,
		})
	}

	sort.Slice(out, func(i, j int) bool {
		return strings.ToLower(out[i].Name) < strings.ToLower(out[j].Name)
	})
	return out, nil
}

func collectSystemd(ctx context.Context, dbusSocket string) ([]DiscoveredSystemdService, bool, error) {
	services, dbusErr := collectSystemdViaDBus(dbusSocket)
	if dbusErr == nil {
		return services, true, nil
	}
	if cliServices, cliErr := collectSystemdViaCLI(ctx); cliErr == nil {
		return cliServices, true, nil
	}
	return []DiscoveredSystemdService{}, false, dbusErr
}

// ─── Heartbeat Sender ────────────────────────────────────────────────────────

func sendHeartbeat(ctx context.Context, client *http.Client, cfg Config, payload HeartbeatPayload) error {
	raw, err := json.Marshal(payload)
	if err != nil {
		return err
	}

	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	if _, err := gz.Write(raw); err != nil {
		return err
	}
	if err := gz.Close(); err != nil {
		return err
	}

	endpoint := strings.TrimRight(cfg.ServerURL, "/") + "/api/agents/heartbeat"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, &buf)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+cfg.Token)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Content-Encoding", "gzip")
	req.Header.Set("User-Agent", "StatusDeck-Agent/"+agentVersion)

	resp, err := client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 512))
		return fmt.Errorf("HTTP %d: %s", resp.StatusCode, strings.TrimSpace(string(bodyBytes)))
	}
	_, _ = io.Copy(io.Discard, resp.Body)
	return nil
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envIntOrDefault(key string, fallback int) int {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			return n
		}
	}
	return fallback
}

func main() {
	defaultHost, _ := os.Hostname()

	cfg := Config{}
	flag.StringVar(&cfg.ServerURL, "url", envOrDefault("AGENT_URL", ""), "StatusDeck server base URL (e.g. https://statusdeck.example.com)")
	flag.StringVar(&cfg.Token, "token", envOrDefault("AGENT_TOKEN", ""), "Agent bearer token")
	flag.IntVar(&cfg.IntervalSec, "interval", envIntOrDefault("AGENT_INTERVAL", 15), "Heartbeat interval in seconds (min 5)")
	flag.StringVar(&cfg.DockerSocket, "docker-socket", envOrDefault("DOCKER_SOCKET", "/var/run/docker.sock"), "Path to Docker Unix socket")
	flag.StringVar(&cfg.DBusSocket, "dbus-socket", envOrDefault("DBUS_SOCKET", "/run/dbus/system_bus_socket"), "Path to system D-Bus Unix socket for systemd")
	flag.StringVar(&cfg.Hostname, "hostname", envOrDefault("AGENT_HOSTNAME", defaultHost), "Override reported hostname")
	showVersion := flag.Bool("version", false, "Print version and exit")
	flag.Parse()

	if *showVersion {
		fmt.Printf("statusdeck-agent v%s (%s/%s)\n", agentVersion, runtime.GOOS, runtime.GOARCH)
		return
	}

	if cfg.ServerURL == "" || cfg.Token == "" {
		log.Fatal("AGENT_URL (-url) and AGENT_TOKEN (-token) are required")
	}
	if cfg.IntervalSec < 5 {
		cfg.IntervalSec = 5
	}
	if cfg.IntervalSec > 300 {
		cfg.IntervalSec = 300
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	dockerClient := newDockerClient(cfg.DockerSocket)
	httpClient := &http.Client{
		Timeout: 10 * time.Second,
		Transport: &http.Transport{
			MaxIdleConns:        4,
			IdleConnTimeout:     90 * time.Second,
			TLSHandshakeTimeout: 5 * time.Second,
			ForceAttemptHTTP2:   true,
		},
	}

	log.Printf("StatusDeck Agent v%s starting (host=%s, interval=%ds, target=%s)",
		agentVersion, cfg.Hostname, cfg.IntervalSec, cfg.ServerURL)

	firstRun := true
	runOnce := func() {
		dockerList, dockerOK := collectDocker(ctx, dockerClient, cfg.DockerSocket)
		systemdList, systemdOK, systemdErr := collectSystemd(ctx, cfg.DBusSocket)

		if firstRun {
			firstRun = false
			if !systemdOK && systemdErr != nil {
				log.Printf("discovery: docker=%v (%d), systemd=false (%v)", dockerOK, len(dockerList), systemdErr)
			} else {
				log.Printf("discovery: docker=%v (%d), systemd=%v (%d)", dockerOK, len(dockerList), systemdOK, len(systemdList))
			}
		}

		payload := HeartbeatPayload{
			AgentVersion:     agentVersion,
			Hostname:         cfg.Hostname,
			OS:               runtime.GOOS,
			Arch:             runtime.GOARCH,
			IntervalSeconds:  cfg.IntervalSec,
			DockerAvailable:  dockerOK,
			SystemdAvailable: systemdOK,
			Docker:           dockerList,
			Systemd:          systemdList,
		}

		if err := sendHeartbeat(ctx, httpClient, cfg, payload); err != nil {
			log.Printf("heartbeat failed: %v", err)
		}
	}

	// Send immediate first heartbeat so UI turns online within <1s
	runOnce()

	ticker := time.NewTicker(time.Duration(cfg.IntervalSec) * time.Second)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			log.Printf("StatusDeck Agent shutting down")
			return
		case <-ticker.C:
			runOnce()
		}
	}
}
