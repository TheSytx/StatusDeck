export type UnifiedStatusKey =
  | 'up'
  | 'operational'
  | 'degraded'
  | 'down'
  | 'outage'
  | 'major_outage'
  | 'maintenance'
  | 'pending'
  | 'unknown'
  | 'no_data'
  | 'paused'
  | 'investigating'
  | 'identified'
  | 'monitoring'
  | 'resolved'
  | 'scheduled'
  | 'in_progress'
  | 'completed';

export interface StatusStyleToken {
  label: string;
  hex: string;
  dotClass: string;
  textClass: string;
  pillClass: string;
  glowClass: string;
}

const EMERALD = {
  hex: '#10b981',
  dotClass: 'bg-[#10b981]',
  textClass: 'text-[#10b981]',
  pillClass: 'bg-[#10b981]/15 text-[#10b981]',
  glowClass: 'shadow-[0_0_8px_rgba(16,185,129,0.65)]',
};

const AMBER = {
  hex: '#f59e0b',
  dotClass: 'bg-[#f59e0b]',
  textClass: 'text-[#f59e0b]',
  pillClass: 'bg-[#f59e0b]/15 text-[#f59e0b]',
  glowClass: 'shadow-[0_0_8px_rgba(245,158,11,0.65)]',
};

const RED = {
  hex: '#ef4444',
  dotClass: 'bg-[#ef4444]',
  textClass: 'text-[#ef4444]',
  pillClass: 'bg-[#ef4444]/15 text-[#ef4444]',
  glowClass: 'shadow-[0_0_8px_rgba(239,68,68,0.65)]',
};

const SKY = {
  hex: '#38bdf8',
  dotClass: 'bg-[#38bdf8]',
  textClass: 'text-[#38bdf8]',
  pillClass: 'bg-[#38bdf8]/15 text-[#38bdf8]',
  glowClass: 'shadow-[0_0_8px_rgba(56,189,248,0.65)]',
};

const NEUTRAL = {
  hex: '#71717a',
  dotClass: 'bg-[#71717a]',
  textClass: 'text-[#a1a1aa]',
  pillClass: 'bg-[#71717a]/15 text-[#a1a1aa]',
  glowClass: '',
};

/**
 * Single source of truth for all monitor, component, incident, and maintenance status colors
 * across both Admin Panel and Public Status Pages (badges + timeline dots).
 */
export const STATUS_STYLE_MAP: Record<UnifiedStatusKey, StatusStyleToken> = {
  // Monitor & component statuses
  up: { label: 'Up', ...EMERALD },
  operational: { label: 'Operational', ...EMERALD },
  degraded: { label: 'Degraded', ...AMBER },
  down: { label: 'Down', ...RED },
  outage: { label: 'Outage', ...RED },
  major_outage: { label: 'Major Outage', ...RED },
  maintenance: { label: 'Maintenance', ...SKY },
  pending: { label: 'Pending', ...NEUTRAL },
  unknown: { label: 'Unknown', ...NEUTRAL },
  no_data: { label: 'No data', ...NEUTRAL },
  paused: { label: 'Paused', ...NEUTRAL },

  // Incident stages (badge & timeline dot share exact color)
  investigating: { label: 'Investigating', ...RED },
  identified: { label: 'Identified', ...AMBER },
  monitoring: { label: 'Monitoring', ...SKY },
  resolved: { label: 'Resolved', ...EMERALD },

  // Maintenance stages
  scheduled: { label: 'Scheduled', ...SKY },
  in_progress: { label: 'In Progress', ...SKY },
  completed: { label: 'Completed', ...EMERALD },
};

export function getStatusStyle(status: string): StatusStyleToken {
  return (
    STATUS_STYLE_MAP[status as UnifiedStatusKey] ?? STATUS_STYLE_MAP.pending
  );
}
