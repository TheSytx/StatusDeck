import dns from 'node:dns';
// Prioritize IPv4 DNS resolution at backend startup for container reliability
dns.setDefaultResultOrder('ipv4first');

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { config } from './config.js';
import { bootstrapDatabase, sqlite } from './db/index.js';
import { customDomainMiddleware } from './middleware/custom-domain.js';
import { sseHub } from './lib/sse.js';
import { monitorEngine } from './services/monitor-engine.js';
import { healthRouter } from './routes/health.js';
import { authRouter } from './routes/auth.js';
import { monitorsRouter } from './routes/monitors.js';
import { monitorGroupsRouter } from './routes/monitor-groups.js';
import { agentsRouter } from './routes/agents.js';
import { ingestRouter } from './routes/ingest.js';
import { statusPagesRouter } from './routes/status-pages.js';
import { incidentsRouter } from './routes/incidents.js';
import { maintenancesRouter } from './routes/maintenances.js';
import { alertChannelsRouter } from './routes/alert-channels.js';
import { subscribersRouter } from './routes/subscribers.js';
import { analyticsRouter } from './routes/analytics.js';
import { settingsRouter } from './routes/settings.js';
import { uploadsRouter } from './routes/uploads.js';
import { publicApiRouter, publicFeedRouter } from './routes/public.js';
import { badgesRouter, embedBadgeRouter } from './routes/badges.js';
import { metricsRouter } from './routes/metrics.js';

bootstrapDatabase();

const app = express();

if (config.trustProxy) {
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  }),
);
app.use(
  compression({
    filter: (req, res) => {
      // Never buffer Server-Sent Events
      if (req.path === '/api/events') {
        return false;
      }
      return compression.filter(req, res);
    },
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(customDomainMiddleware);

// API Routes (all hyphenated)
app.use('/api', healthRouter);
app.use('/api/auth', authRouter);
app.use('/api/monitors', monitorsRouter);
app.use('/api/monitor-groups', monitorGroupsRouter);
app.use('/api/agents', agentsRouter);
app.use('/api', ingestRouter);
app.use('/api/status-pages', statusPagesRouter);
app.use('/api/incidents', incidentsRouter);
app.use('/api/maintenances', maintenancesRouter);
app.use('/api/alert-channels', alertChannelsRouter);
app.use('/api/subscribers', subscribersRouter);
app.use('/api/analytics', analyticsRouter);
app.use('/api/uploads', uploadsRouter);
app.use('/api', settingsRouter);
app.use('/api/v1/public', badgesRouter);
app.use('/api/v1/public', publicApiRouter);

// Prometheus metrics exposition endpoint (token-protected)
app.use('/metrics', metricsRouter);
app.use('/api/metrics', metricsRouter);

// Public RSS / Atom feeds and embeddable badges
app.use(publicFeedRouter);
app.use(embedBadgeRouter);

// Serve built React frontend in production (or when client/dist exists)
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const clientDistCandidates = [
  path.resolve(__dirname, '../../client/dist'),
  path.resolve(process.cwd(), 'client/dist'),
  path.resolve(process.cwd(), '../client/dist'),
];
const clientDistDir = clientDistCandidates.find((dir) => fs.existsSync(path.join(dir, 'index.html')));

if (clientDistDir) {
  app.use(
    express.static(clientDistDir, {
      maxAge: '1h',
      index: false,
    }),
  );

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      res.status(404).json({ error: 'API endpoint not found' });
      return;
    }
    res.sendFile(path.join(clientDistDir, 'index.html'));
  });
}

// Global error handler
app.use(
  (
    err: Error,
    _req: express.Request,
    res: express.Response,
    _next: express.NextFunction,
  ) => {
    console.error('[Server Error]', err);
    res.status(500).json({ error: 'Internal server error' });
  },
);

const server = app.listen(config.port, config.host, async () => {
  console.log(`[StatusDeck v${config.appVersion}] Listening on http://${config.host}:${config.port}`);
  console.log(`[StatusDeck] SQLite database: ${config.dbPath}`);
  console.log(`[StatusDeck] BLOCK_PRIVATE_TARGETS=${config.blockPrivateTargets}`);
  await monitorEngine.start();
});

function gracefulShutdown(signal: string): void {
  console.log(`[StatusDeck] Received ${signal}, shutting down gracefully...`);
  monitorEngine.stop();
  sseHub.shutdown();
  server.close(() => {
    try {
      sqlite.close();
    } catch {
      // ignore
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
