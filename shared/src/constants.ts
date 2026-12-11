export const APP_VERSION = '1.0.0';
export const APP_NAME = 'StatusDeck';

export const MONITOR_TYPES = [
  'http',
  'tcp',
  'dns',
  'ping',
  'docker',
  'postgres',
  'mysql',
  'redis',
  'mongodb',
  'mssql',
  'mqtt',
  'grpc',
  'push',
  'webhook',
  'agent_docker',
  'agent_systemd',
] as const;

export const ACTIVE_MONITOR_TYPES = [
  'http',
  'tcp',
  'dns',
  'ping',
  'docker',
  'postgres',
  'mysql',
  'redis',
  'mongodb',
  'mssql',
  'mqtt',
  'grpc',
] as const;
export const HTTP_METHODS = ['GET', 'HEAD', 'POST'] as const;
export const DNS_RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'TXT', 'MX'] as const;
export const MONITOR_STATUSES = ['pending', 'up', 'degraded', 'down', 'maintenance'] as const;

export const INCIDENT_STATUSES = ['investigating', 'identified', 'monitoring', 'resolved'] as const;
export const INCIDENT_IMPACTS = ['minor', 'major', 'critical'] as const;
export const MAINTENANCE_STATUSES = ['scheduled', 'in_progress', 'completed'] as const;

export const ALERT_CHANNEL_TYPES = ['discord', 'telegram', 'slack', 'smtp', 'webhook'] as const;
export const ALERT_EVENT_TYPES = [
  'monitor.down',
  'monitor.up',
  'monitor.degraded',
  'tls.expiring',
  'incident.created',
  'incident.updated',
  'incident.resolved',
  'maintenance.scheduled',
] as const;

export const SUBSCRIBER_TYPES = ['email', 'webhook'] as const;
export const UPDATE_CHANNEL_TYPES = ['email', 'webhook', 'rss', 'json'] as const;
export const DEFAULT_UPDATE_CHANNELS = ['email', 'webhook', 'rss', 'json'] as const;
export const STATUS_PAGE_THEMES = ['light', 'dark', 'system'] as const;
export const STATUS_PAGE_THEME_OPTIONS = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
] as const;
export const STATUS_PAGE_LAYOUT_STYLES = ['free', 'boxed'] as const;
export const STATUS_PAGE_LAYOUT_STYLE_OPTIONS = [
  { value: 'free', label: 'Free (Borderless)' },
  { value: 'boxed', label: 'Boxed (Cards)' },
] as const;
export const UPTIME_DATA_SOURCES = ['monitor_checks', 'incidents_only'] as const;
export const UPTIME_DATA_SOURCE_OPTIONS = [
  { value: 'monitor_checks', label: 'Monitor Checks (Raw Telemetry)' },
  { value: 'incidents_only', label: 'Incidents Only (Synced with Incidents)' },
] as const;
export const UPTIME_DECIMALS_OPTIONS = [0, 1, 2, 3] as const;
export const RECENT_NOTICES_DAYS_OPTIONS = [7, 14, 30, 90] as const;
export const HISTORY_DEPTH_OPTIONS = ['all', '90', '365'] as const;
export const DATE_FORMAT_OPTIONS = [
  'MMMM DD, YYYY',
  'DD MMMM YYYY',
  'YYYY-MM-DD',
  'DD/MM/YYYY',
] as const;
export const SHORT_DATE_FORMAT_OPTIONS = [
  'MMM DD, YYYY',
  'DD MMM YYYY',
  'MMM DD',
  'DD.MM.YYYY',
] as const;
export const TIME_FORMAT_OPTIONS = ['12h', '24h'] as const;
export const PUBLIC_LOCALES = ['en', 'tr'] as const;
export const ANALYTICS_RANGES = ['24h', '7d', '30d', '90d'] as const;
export const DOMAIN_PROVIDERS = [
  'manual',
  'caddy_auto_tls',
  'cloudflare_tunnel',
  'cloudflare_saas',
] as const;
