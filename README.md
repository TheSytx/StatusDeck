<div align="center">

<img src="docs/assets/logo.svg" alt="StatusDeck Logo" width="88" height="88" />

# StatusDeck

**Self-hosted, ultra-lightweight Uptime Monitoring & Status Page platform.**
Spin up in 30 seconds with a single Docker container — monitor 14 protocols, publish unlimited branded status pages with custom domains, track incidents with real-time timelines, and export Prometheus metrics.

[![License](https://img.shields.io/badge/License-Apache--2.0-10b981?style=flat-square)](LICENSE)
[![Latest Release](https://img.shields.io/github/v/release/TheSytx/StatusDeck?style=flat-square&color=10b981&label=Release)](https://github.com/TheSytx/StatusDeck/releases)
[![GHCR](https://img.shields.io/badge/GHCR-ghcr.io%2Fthesytx%2Fstatusdeck-18181b?style=flat-square&logo=docker&logoColor=05d7a0)](https://github.com/TheSytx/StatusDeck/pkgs/container/statusdeck)
[![Multi-Arch](https://img.shields.io/badge/Platforms-linux%2Famd64%20%7C%20linux%2Farm64-18181b?style=flat-square&labelColor=09090b&color=10b981)](https://github.com/TheSytx/StatusDeck/pkgs/container/statusdeck)

</div>

---

## Why StatusDeck?

- **Single Container, Low RAM Footprint:** Express serves both `/api/*` and the compiled React SPA on a single port (`3000`) backed by SQLite in `WAL` mode — zero external databases, zero CORS headaches.
- **14 Built-In Monitor Types:** Active checks for HTTP/HTTPS, TCP, DNS, ICMP Ping, Docker Containers, PostgreSQL, MySQL/MariaDB, Redis, MongoDB, MSSQL, MQTT, and gRPC — plus Push Heartbeats and Incoming Webhooks.
- **Fast 90-Day Rollups & False-Positive Protection:** Atomic `monitor_daily_stats` rollups with automatic raw check pruning keep status pages loading in under 15 ms, paired with configurable retry counts before flipping status.
- **Unlimited Branded Public Status Pages:** Per-page **Boxed (Cards)** or **Free (Borderless)** layout, **Light / Dark / System** theme with visitor toggle, custom logo, favicon, accent color, EN/TR localization, collapsible component groups, interactive 30/60/90-day uptime bars, and incident detail timelines with hover scrubbing.
- **Pluggable Custom Domains & SSL:** Serve every status page on its own custom domain using your preferred stack — existing Nginx/Traefik/Caddy, zero-config bundled **Caddy Auto-TLS** (`--profile tls`), **Cloudflare Tunnel** (`--profile tunnel` + optional API auto-sync), or **Cloudflare for SaaS** Custom Hostnames.
- **Encrypted Credentials & TOTP 2FA:** SMTP passwords, alert webhooks, database monitor credentials, and Cloudflare API tokens are encrypted at rest with **AES-256-GCM** using an auto-generated persistent key. Administrator login supports **2FA (TOTP)** with one-time recovery codes.
- **Embeddable Pill Widgets, Alerts & Prometheus `/metrics`:** Clickable HTML footer pill widgets, live SVG status/uptime badges, Discord/Telegram/Slack/SMTP/HMAC-SHA256 alerts, subscriber notifications (Email, Webhook, RSS/Atom, JSON API), and a token-protected OpenMetrics `/metrics` exporter.

---

## Supported Monitor Types

| Category | Monitor Types | Highlights |
| :--- | :--- | :--- |
| **Web & Network** | `HTTP/HTTPS`, `TCP`, `DNS`, `ICMP Ping` | Custom methods, status code ranges, keyword & JSON path assertions, encrypted headers, TLS certificate expiry alerts, `A`/`AAAA`/`CNAME`/`TXT`/`MX` checks |
| **Containers & Messaging** | `Docker`, `MQTT`, `gRPC` | Inspect container state & healthcheck via socket or remote Engine API, MQTT/MQTTS topic checks, `grpc.health.v1.Health/Check` |
| **Databases & Cache** | `PostgreSQL`, `MySQL`, `Redis`, `MongoDB`, `MSSQL` | Native protocol health checks, encrypted credentials, optional custom SQL queries |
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
2. Add your first monitors and organize them into one or more status pages.
3. Share `/s/<slug>` or attach a custom domain to each status page.

All persistent data (`statusdeck.db`, uploaded brand assets, and auto-generated `.secret`) lives inside `/app/data`.

---

## Custom Domain Routing

StatusDeck inspects the incoming `Host` (or `X-Forwarded-Host`) header automatically. When it matches any public status page's `customDomain`, `/` serves that status page directly instead of the admin panel — supporting unlimited status pages on separate domains.

Default `docker compose up -d` starts **only** StatusDeck on port `3000`. Choose whichever routing & SSL method fits your environment in **Admin → Settings → Domains**:

| Method | Best For | Activation |
| :--- | :--- | :--- |
| **Manual / Reverse Proxy** *(Default)* | Servers already running Nginx, Traefik, or Caddy | Forward `Host`, `X-Forwarded-Host`, and `X-Forwarded-Proto` to `:3000` |
| **Zero-Config Auto-TLS Sidecar** | VPS with ports `80`/`443` open, zero proxy config editing | `docker compose --profile tls up -d` |
| **Cloudflare Tunnel** | Home labs, CGNAT, or zero open ports | `CLOUDFLARE_TUNNEL_TOKEN=... docker compose --profile tunnel up -d` |
| **Cloudflare for SaaS** | External/client domains via a single CNAME (`domains.example.com`) | Configure Zone ID + API Token in **Settings → Domains** |

### Reverse Proxy Notes (Nginx / Caddy)

Disable response buffering (`proxy_buffering off` in Nginx or `flush_interval -1` in Caddy) so the admin panel's Server-Sent Events (`/api/events`) stream delivers live updates immediately.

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

StatusDeck never mounts `docker.sock` for self-updates or mutates containers automatically. To upgrade to the latest release:

```bash
docker compose pull && docker compose up -d
```

Your SQLite database, encrypted credentials, and uploads remain safely persisted in `/app/data`.

---

## Local Development

Requires **Node.js 22+**.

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

- **Frontend:** React, Vite, TypeScript, Tailwind CSS, Radix UI, Lucide Icons, TanStack Query, Recharts, `@dnd-kit`, `cmdk`
- **Backend:** Node.js 22, TypeScript, Express, Zod, `lru-cache`, `nodemailer`, `otpauth`, `pg`, `mysql2`, `ioredis`, `mongodb`, `tedious`, `mqtt`, `@grpc/grpc-js`, Server-Sent Events (SSE)
- **Storage & Security:** SQLite (`better-sqlite3` WAL) + Drizzle ORM, `bcryptjs`, HMAC-signed HTTP-only sessions, TOTP 2FA, AES-256-GCM encryption at rest

---

## License

Licensed under the [Apache License 2.0](LICENSE).
