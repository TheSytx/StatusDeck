import { Router } from 'express';
import { incomingWebhookPayloadSchema } from '@statusdeck/shared';
import { monitorEngine } from '../services/monitor-engine.js';
import { validateBody } from '../middleware/validate.js';

export const ingestRouter = Router();

// Push (Heartbeat) endpoint — supports both GET and POST for easy curl/cron usage
ingestRouter.all('/push/:token', async (req, res) => {
  const token = req.params.token;
  const pingRaw = req.query.ping ?? req.body?.ping ?? req.body?.responseTimeMs;
  const responseTimeMs = pingRaw !== undefined ? Math.max(0, Number(pingRaw) || 0) : undefined;
  const msg = typeof req.query.msg === 'string' ? req.query.msg : req.body?.message;

  const ok = await monitorEngine.handlePushHeartbeat(token, responseTimeMs, msg);
  if (!ok) {
    res.status(404).json({ error: 'Heartbeat monitor not found or paused' });
    return;
  }
  res.json({ ok: true, receivedAt: Date.now() });
});

// Incoming Webhook endpoint — accepts status updates from external systems (Grafana, scripts, etc.)
ingestRouter.post(
  '/webhook/:token',
  validateBody(incomingWebhookPayloadSchema),
  async (req, res) => {
    const { status, message, responseTimeMs } = req.body as {
      status: 'up' | 'degraded' | 'down';
      message?: string;
      responseTimeMs?: number;
    };

    const ok = await monitorEngine.handleIncomingWebhook(
      req.params.token,
      status,
      message,
      responseTimeMs,
    );

    if (!ok) {
      res.status(404).json({ error: 'Incoming webhook monitor not found or paused' });
      return;
    }

    res.json({ ok: true, status, receivedAt: Date.now() });
  },
);
