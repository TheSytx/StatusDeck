<div align="center">

<img src="docs/assets/logo.svg" alt="StatusDeck Logo" width="88" height="88" />

# StatusDeck

**Self-hosted, ultra-lightweight Uptime Monitoring & Status Page platform.**
Single Docker container (~70 MB RAM, SQLite WAL) — monitor 16 active, passive, and remote-agent targets, publish unlimited branded status pages with custom domains, track incidents with real-time timelines, and export Prometheus metrics.

[![License](https://img.shields.io/badge/License-Apache--2.0-10b981?style=flat-square)](LICENSE)
[![Latest Release](https://img.shields.io/github/v/release/TheSytx/StatusDeck?style=flat-square&color=10b981&label=Release)](https://github.com/TheSytx/StatusDeck/releases)
[![GHCR App](https://img.shields.io/badge/GHCR-statusdeck-18181b?style=flat-square&logo=docker&logoColor=05d7a0)](https://github.com/TheSytx/StatusDeck/pkgs/container/statusdeck)
[![GHCR Agent](https://img.shields.io/badge/GHCR-statusdeck--agent-18181b?style=flat-square&logo=docker&logoColor=05d7a0)](https://github.com/TheSytx/StatusDeck/pkgs/container/statusdeck-agent)
[![Multi-Arch](https://img.shields.io/badge/Platforms-linux%2Famd64%20%7C%20linux%2Farm64-18181b?style=flat-square&labelColor=09090b&color=10b981)](https://github.com/TheSytx/StatusDeck/pkgs/container/statusdeck)

</div>

<br />

<table>
  <tr>
    <td align="center" width="50%">
      <strong>Public Status Page — Dark Mode</strong><br /><br />
      <img src="docs/screenshots/public-status-dark.png" alt="StatusDeck Public Status Page in Dark Mode" />
    </td>
    <td align="center" width="50%">
      <strong>Public Status Page — Light Mode</strong><br /><br />
      <img src="docs/screenshots/public-status-light.png" alt="StatusDeck Public Status Page in Light Mode" />
    </td>
  </tr>
</table>

---

## Core Capabilities

- **Single Container, ~70 MB RAM:** Express serves both `/api/*` and the compiled React SPA on port `3000` backed by SQLite in `WAL` mode — no Redis, no PostgreSQL, no external services required.
- **Ultra-Lightweight Remote Go Agent (`statusdeck-agent`):** Built `FROM scratch` (~9 MB image, ~4.5–6 MB RAM, 0% idle CPU) with zero open inbound ports (gzip-compressed outbound HTTPS heartbeats). Auto-discovers remote **Docker containers** (recreate-safe name-based matching) and optional least-privilege **systemd services**, with single node-level alerts to prevent alert storms on host disconnects.
- **14+ Monitor Types (16 Total):** Active probes for HTTP/HTTPS, TCP, DNS, ICMP Ping, Docker (local/remote), PostgreSQL, MySQL/MariaDB, Redis, MongoDB, MSSQL, MQTT/MQTTS, and gRPC Health v1 — plus Push Heartbeats, Incoming Webhooks, and Remote Agent Docker/systemd monitors. All secrets and credentials are encrypted at rest with **AES-256-GCM**.
- **Hybrid Public Status Pages:** Per-page **`Uptime Data Source`** lets each status page calculate bars, percentages, and uptime badges from either **Monitor Checks (Raw Telemetry)** or **Incidents Only (Interval-Merge Synced)** without affecting raw admin telemetry. Includes **Free (Borderless)** & **Boxed (Cards)** layouts, 30/60/90-day interactive bars, 3-month URL-synced **Incident History**, EN/TR localization, configurable date/time/decimal formats, and per-channel **Get Updates** toggles (Email, Webhook, RSS, JSON).
- **Zero-Config Custom Domains & Auto-TLS:** Serve unlimited status pages on dedicated domains via your choice of **Manual Reverse Proxy** (Nginx/Traefik/Caddy), bundled **Caddy Auto-TLS** (`--profile tls`), **Cloudflare Tunnel** (`--profile tunnel` with optional automatic ingress & DNS sync), or **Cloudflare for SaaS** Custom Hostnames.
- **Power-User Admin Panel:** Multi-select with Shift+Click range selection and sticky **Bulk Actions** across Monitors, Incidents, and Maintenance; unified filter & sort toolbars; persisted Card/List views; **TOTP 2FA** with single-use recovery codes; token-protected **Prometheus `/metrics`**; and clickable **Pill Embed Widgets** (`<iframe>` + live SVG badges).

---

## Supported Monitor Types

| Category | Monitor Types | Highlights |
| :--- | :--- | :--- |
| **Web & Network** | `HTTP/HTTPS`, `TCP`, `DNS`, `ICMP Ping` | Custom methods, status code ranges, keyword & JSON path assertions, encrypted headers, TLS certificate expiry alerts, `A`/`AAAA`/`CNAME`/`TXT`/`MX` checks |
| **Remote Agent** | `Docker (Agent)`, `systemd (Agent)` | Zero-port outbound Go agent (`statusdeck-agent`) with container/service auto-discovery, one-click Watch toggle, recreate-safe name matching, and anti-alert-storm node alerts |
| **Containers & Messaging** | `Docker`, `MQTT/MQTTS`, `gRPC` | Direct Docker socket or remote Engine API inspection, MQTT topic checks, `grpc.health.v1.Health/Check` |
| **Databases & Cache** | `PostgreSQL`, `MySQL/MariaDB`, `Redis`, `MongoDB`, `MSSQL` | Native protocol health checks, AES-256-GCM encrypted credentials, optional custom SQL queries |
| **Passive / Push** | `Push (Heartbeat)`, `Incoming Webhook` | Secret `/api/push/:token` cron heartbeats with grace windows and `/api/webhook/:token` external status transitions |

---

## 30-Second Quick Start

### Option A: Docker Compose (Recommended)

Create a `docker-compose.yml` file (or clone this repository):

```yaml
services:
  statusdeck:
    image: ghcr.io/thesytx/statusdeck:latest
    container_name: statusdeck
    restart: unless-stopped
    ports:
      - "3000:3000"
    environment:
      - NODE_ENV=production
      - PORT=3000
      - DATA_DIR=/app/data
      - TRUST_PROXY=true
      - COOKIE_SECURE=false
    volumes:
      - statusdeck_data:/app/data

volumes:
  statusdeck_data:
```

Start the container:

```bash
docker compose up -d
```

### Option B: Single-Line `docker run`

```bash
docker run -d \
  --name statusdeck \
  --restart unless-stopped \
  -p 3000:3000 \
  -v statusdeck_data:/app/data \
  ghcr.io/thesytx/statusdeck:latest
```

Then open **[http://localhost:3000](http://localhost:3000)**:

1. StatusDeck opens `/setup` automatically on first launch to create your local administrator account.
2. Add monitors (or connect remote servers via **Agents**) and organize them into one or more status pages.
3. Share `/s/<slug>` or attach a dedicated custom domain to each status page.

All persistent data (`statusdeck.db`, uploaded brand assets, and auto-generated `.secret`) lives inside `/app/data`.

---

## Remote Server Agent (`statusdeck-agent`)

Monitor Docker containers and `systemd` services across remote servers without exposing Docker sockets or opening inbound ports:

- **Tiny footprint:** Static Go binary inside `FROM scratch` (~9 MB image, ~4.5–6 MB RAM, 0% CPU between heartbeats).
- **Zero inbound ports:** Pushes gzip-compressed heartbeats over outbound HTTPS to your StatusDeck instance.
- **Least-privilege by default:** Docker-only installs mount only `/var/run/docker.sock:ro`. Enabling the optional **Include systemd monitoring** toggle in the admin panel adds the read-only D-Bus socket (`/run/dbus/system_bus_socket:ro`) only where needed.
- **Built-in lifecycle snippets:** Create an agent in **Admin → Agents** to copy ready-to-run **Install**, **Update**, and **Uninstall** commands for Docker Run, Docker Compose, or Native Binary.

Example Docker-only agent deployment:

```bash
docker run -d \
  --name statusdeck-agent \
  --restart unless-stopped \
  -e AGENT_SERVER_URL="https://status.example.com" \
  -e AGENT_TOKEN="YOUR_AGENT_TOKEN" \
  -e AGENT_INTERVAL="30" \
  -v /var/run/docker.sock:/var/run/docker.sock:ro \
  ghcr.io/thesytx/statusdeck-agent:latest
```

---

## Custom Domain Routing & Auto-TLS

StatusDeck inspects the incoming `Host` (or `X-Forwarded-Host`) header automatically. When it matches any public status page's `customDomain`, `/` serves that status page directly instead of the admin panel — supporting unlimited status pages on separate domains.

Default `docker compose up -d` starts **only** StatusDeck on port `3000`. Choose whichever routing & SSL mode fits your infrastructure in **Admin → Settings → Domains**:

| Method | Best For | Activation |
| :--- | :--- | :--- |
| **Manual / Reverse Proxy** *(Default)* | Servers already running Nginx, Traefik, or Caddy | Forward `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto` to `:3000` |
| **Zero-Config Auto-TLS Sidecar** | VPS with ports `80`/`443` open, zero proxy config editing | `docker compose --profile tls up -d` |
| **Cloudflare Tunnel** | Home labs, CGNAT, or zero open ports (with optional API ingress & DNS sync) | `CLOUDFLARE_TUNNEL_TOKEN=... docker compose --profile tunnel up -d` |
| **Cloudflare for SaaS** | External/client domains via a single CNAME (`domains.example.com`) | Configure Zone ID + API Token in **Settings → Domains** |

> **Reverse Proxy Note (Nginx / Caddy):** Disable response buffering (`proxy_buffering off` in Nginx or `flush_interval -1` in Caddy) so the admin panel's Server-Sent Events (`/api/events`) stream delivers live updates immediately.

---

## Screenshots

### Admin Dashboard
![StatusDeck Admin Dashboard](docs/screenshots/dashboard.png)

### Remote Agent Auto-Discovery (Docker & systemd)
![StatusDeck Agent Details](docs/screenshots/agent-details.png)

### Monitors — Multi-Select, Filtering & Bulk Actions
![StatusDeck Monitors with Multi-Select and Filtering](docs/screenshots/monitors-bulk.png)

### Incidents — Unified Toolbar, Card/List Views & Timelines
![StatusDeck Incidents Management](docs/screenshots/incidents.png)

### Analytics — SLA, Avg & P95 Latency Trends
![StatusDeck Analytics Overview](docs/screenshots/analytics.png)

### Badges & Live Pill Embed Studio
![StatusDeck Badges and Embed Widget Studio](docs/screenshots/badges-studio.png)

---

## Push (Heartbeat), Webhooks & Prometheus

```bash
# Heartbeat ping from a cron job, bot, or worker
curl -fsS https://monitor.example.com/api/push/YOUR_TOKEN

# Push an external status transition from a script or alerting pipeline
curl -X POST https://monitor.example.com/api/webhook/YOUR_TOKEN \
  -H "Content-Type: application/json" \
  -d '{"status":"down","message":"Queue worker backlog exceeded threshold"}'
```

Enable **Prometheus `/metrics`** in **Settings → Metrics & System** to generate a Bearer API token and copy a ready-to-use `prometheus.yml` scrape configuration.

---

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `HOST` | `0.0.0.0` | Bind address (`127.0.0.1` for localhost-only) |
| `PORT` | `3000` | HTTP port exposed by Express (serves both API and React frontend) |
| `DATA_DIR` | `/app/data` | Persistent directory storing `statusdeck.db`, uploads, and `.secret` |
| `APP_SECRET` | *(auto-generated)* | Optional 32+ char hex secret for session signing and AES-256-GCM encryption |
| `BLOCK_PRIVATE_TARGETS` | `false` | Set `true` to block loopback, RFC1918, and link-local monitor targets (including redirects) |
| `MAX_CONCURRENT_CHECKS` | `10` | Maximum simultaneous outbound monitor checks |
| `DISABLE_UPDATE_CHECK` | `false` | Set `true` to disable 6-hour cached GitHub release version checks |
| `TRUST_PROXY` | `true` | Trust `X-Forwarded-*` headers when running behind a reverse proxy or tunnel |
| `COOKIE_SECURE` | `false` | Set `true` when serving the admin panel strictly over HTTPS |
| `PUBLIC_CNAME_TARGET` | *(empty)* | Optional default CNAME target shown in Status Page domain setup (e.g. `domains.example.com`) |
| `TLS_CHECK_SECRET` | *(empty)* | Optional secret required by `/api/internal/domain-check` if queried outside Docker/loopback |
| `CLOUDFLARE_TUNNEL_TOKEN` | *(empty)* | Optional Cloudflare Tunnel token when starting `--profile tunnel` |

---

## Updating

StatusDeck never mounts `docker.sock` on the main app for self-updates or mutates containers automatically. To upgrade to the latest release:

```bash
docker compose pull && docker compose up -d
```

Your SQLite database, encrypted credentials, and uploads remain safely persisted in `/app/data`.

---

## Local Development

Requires **Node.js 22+** (and **Go 1.23+** if developing the agent).

```bash
git clone https://github.com/TheSytx/StatusDeck.git
cd StatusDeck
npm install
cp .env.example .env
npm run build -w shared
npm run dev
```

- Frontend dev server: `http://localhost:5173` (proxies `/api` and public feeds to `http://127.0.0.1:3000`)
- Backend API server: `http://localhost:3000`

### Type-Check & Production Build

```bash
npm run type-check
npm run build
npm start
```

---

## Tech Stack

- **Frontend:** React, Vite, TypeScript, Tailwind CSS, Radix UI, Lucide / Phosphor / Tabler Icons, TanStack Query, Recharts, `@dnd-kit`, `cmdk`
- **Backend:** Node.js 22, TypeScript, Express, Zod, `lru-cache`, `nodemailer`, `otpauth`, `pg`, `mysql2`, `ioredis`, `mongodb`, `tedious`, `mqtt`, `@grpc/grpc-js`, Server-Sent Events (SSE)
- **Remote Agent:** Pure Go 1.23 static binary (`FROM scratch`), Unix socket Docker Engine HTTP client, pure-Go D-Bus (`org.freedesktop.systemd1`) client
- **Storage & Security:** SQLite (`better-sqlite3` WAL) + Drizzle ORM, `bcryptjs`, HMAC-signed HTTP-only sessions, TOTP 2FA, AES-256-GCM encryption at rest

---

## License

Licensed under the [Apache License 2.0](LICENSE).
