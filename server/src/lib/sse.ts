import type { Response } from 'express';
import type { SSEEventPayload } from '@statusdeck/shared';

interface SSEClient {
  id: string;
  res: Response;
}

class SSEHub {
  private clients = new Map<string, SSEClient>();
  private heartbeatTimer: NodeJS.Timeout | null = null;

  constructor() {
    this.heartbeatTimer = setInterval(() => {
      for (const client of this.clients.values()) {
        try {
          client.res.write(': heartbeat\n\n');
        } catch {
          this.clients.delete(client.id);
        }
      }
    }, 25000);
    this.heartbeatTimer.unref();
  }

  addClient(id: string, res: Response): void {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    this.clients.set(id, { id, res });

    const welcome: SSEEventPayload = {
      type: 'connected',
      timestamp: Date.now(),
      data: { clientId: id, activeClients: this.clients.size },
    };
    res.write(`data: ${JSON.stringify(welcome)}\n\n`);

    res.on('close', () => {
      this.clients.delete(id);
    });
  }

  broadcast(type: SSEEventPayload['type'], data: Record<string, unknown>): void {
    if (this.clients.size === 0) {
      return;
    }
    const payload: SSEEventPayload = {
      type,
      timestamp: Date.now(),
      data,
    };
    const serialized = `data: ${JSON.stringify(payload)}\n\n`;
    for (const [id, client] of this.clients.entries()) {
      try {
        client.res.write(serialized);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  getClientCount(): number {
    return this.clients.size;
  }

  shutdown(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const client of this.clients.values()) {
      try {
        client.res.end();
      } catch {
        // ignore close errors
      }
    }
    this.clients.clear();
  }
}

export const sseHub = new SSEHub();
