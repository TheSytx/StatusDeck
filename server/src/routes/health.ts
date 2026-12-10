import { Router } from 'express';
import { sqlite } from '../db/index.js';
import { config } from '../config.js';
import { sseHub } from '../lib/sse.js';

export const healthRouter = Router();

healthRouter.get('/health', (_req, res) => {
  try {
    sqlite.prepare('SELECT 1').get();
    res.json({
      status: 'ok',
      version: config.appVersion,
      uptimeSeconds: Math.floor(process.uptime()),
      sseClients: sseHub.getClientCount(),
      timestamp: Date.now(),
    });
  } catch (err) {
    res.status(500).json({
      status: 'error',
      error: err instanceof Error ? err.message : 'Database health check failed',
    });
  }
});
