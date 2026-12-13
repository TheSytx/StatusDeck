import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { SSEEventPayload } from '@statusdeck/shared';

export function useAdminSSE(enabled: boolean): { connected: boolean } {
  const [connected, setConnected] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) {
      setConnected(false);
      return;
    }

    let source: EventSource | null = null;
    let reconnectTimer: number | null = null;
    let closed = false;

    const connect = () => {
      if (closed) return;
      source = new EventSource('/api/events', { withCredentials: true });

      source.onopen = () => {
        setConnected(true);
      };

      source.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as SSEEventPayload;
          if (parsed.type === 'connected') {
            setConnected(true);
            return;
          }
          if (parsed.type === 'monitor.checked' || parsed.type === 'monitor.status') {
            void queryClient.invalidateQueries({ queryKey: ['monitors'] });
            if (parsed.data?.groupDeleted) {
              void queryClient.invalidateQueries({ queryKey: ['monitor-groups'] });
            }
            const monitorId = parsed.data?.monitorId;
            if (typeof monitorId === 'string') {
              void queryClient.invalidateQueries({ queryKey: ['monitor', monitorId] });
              void queryClient.invalidateQueries({ queryKey: ['monitor-checks', monitorId] });
              void queryClient.invalidateQueries({ queryKey: ['monitor-daily', monitorId] });
            }
          } else if (parsed.type === 'incident.created' || parsed.type === 'incident.updated') {
            void queryClient.invalidateQueries({ queryKey: ['incidents'] });
          } else if (parsed.type === 'maintenance.updated') {
            void queryClient.invalidateQueries({ queryKey: ['maintenances'] });
          } else if (parsed.type === 'agent.heartbeat' || parsed.type === 'agent.status') {
            void queryClient.invalidateQueries({ queryKey: ['agents'] });
            const agentId = parsed.data?.agentId;
            if (typeof agentId === 'string') {
              void queryClient.invalidateQueries({ queryKey: ['agent', agentId] });
            }
          }
        } catch {
          // ignore malformed SSE frames
        }
      };

      source.onerror = () => {
        setConnected(false);
        source?.close();
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };
    };

    connect();

    return () => {
      closed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      source?.close();
    };
  }, [enabled, queryClient]);

  return { connected };
}
