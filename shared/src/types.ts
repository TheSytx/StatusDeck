import type {
  ALERT_CHANNEL_TYPES,
  ALERT_EVENT_TYPES,
  ANALYTICS_RANGES,
  DATE_FORMAT_OPTIONS,
  DNS_RECORD_TYPES,
  DOMAIN_PROVIDERS,
  HISTORY_DEPTH_OPTIONS,
  HTTP_METHODS,
  INCIDENT_IMPACTS,
  INCIDENT_STATUSES,
  MAINTENANCE_STATUSES,
  MONITOR_STATUSES,
  MONITOR_TYPES,
  PUBLIC_LOCALES,
  RECENT_NOTICES_DAYS_OPTIONS,
  SHORT_DATE_FORMAT_OPTIONS,
  STATUS_PAGE_LAYOUT_STYLES,
  STATUS_PAGE_THEMES,
  SUBSCRIBER_TYPES,
  TIME_FORMAT_OPTIONS,
  UPDATE_CHANNEL_TYPES,
  UPTIME_DATA_SOURCES,
  UPTIME_DECIMALS_OPTIONS,
} from './constants.js';

export type MonitorType = (typeof MONITOR_TYPES)[number];
export type HttpMethod = (typeof HTTP_METHODS)[number];
export type DnsRecordType = (typeof DNS_RECORD_TYPES)[number];
export type MonitorStatus = (typeof MONITOR_STATUSES)[number];
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export type IncidentImpact = (typeof INCIDENT_IMPACTS)[number];
export type MaintenanceStatus = (typeof MAINTENANCE_STATUSES)[number];
export type AlertChannelType = (typeof ALERT_CHANNEL_TYPES)[number];
export type AlertEventType = (typeof ALERT_EVENT_TYPES)[number];
export type SubscriberType = (typeof SUBSCRIBER_TYPES)[number];
export type UpdateChannelType = (typeof UPDATE_CHANNEL_TYPES)[number];
export type StatusPageTheme = (typeof STATUS_PAGE_THEMES)[number];
export type StatusPageLayoutStyle = (typeof STATUS_PAGE_LAYOUT_STYLES)[number];
export type UptimeDataSource = (typeof UPTIME_DATA_SOURCES)[number];
export type UptimeDecimals = (typeof UPTIME_DECIMALS_OPTIONS)[number];
export type RecentNoticesDays = (typeof RECENT_NOTICES_DAYS_OPTIONS)[number];
export type HistoryDepth = (typeof HISTORY_DEPTH_OPTIONS)[number];
export type DateFormatOption = (typeof DATE_FORMAT_OPTIONS)[number];
export type ShortDateFormatOption = (typeof SHORT_DATE_FORMAT_OPTIONS)[number];
export type TimeFormatOption = (typeof TIME_FORMAT_OPTIONS)[number];
export type PublicLocale = (typeof PUBLIC_LOCALES)[number];
export type AnalyticsRange = (typeof ANALYTICS_RANGES)[number];
export type DomainProvider = (typeof DOMAIN_PROVIDERS)[number];

export type OverallSystemStatus =
  | 'operational'
  | 'degraded'
  | 'major_outage'
  | 'maintenance'
  | 'no_data';

export interface DailyIncidentEntry {
  id: string;
  title: string;
  status: IncidentStatus;
  impact?: IncidentImpact;
  startedAt: number;
  resolvedAt: number | null;
  downtimeSeconds: number | null;
  componentNames?: string[];
}

export interface DailyStatBar {
  date: string;
  totalChecks: number;
  successfulChecks: number;
  degradedChecks: number;
  failedChecks: number;
  downtimeSeconds: number;
  uptimePercent: number | null;
  avgResponseTimeMs: number | null;
  p95ResponseTimeMs: number | null;
  incidentTitles: string[];
  incidents?: DailyIncidentEntry[];
}

export interface MonitorConfigInput {
  packetCount?: number | null;
  dockerHost?: string | null;
  containerName?: string | null;
  connectionString?: string | null;
  database?: string | null;
  username?: string | null;
  password?: string | null;
  query?: string | null;
  tls?: boolean | null;
  insecure?: boolean | null;
  topic?: string | null;
  successMessage?: string | null;
  serviceName?: string | null;
  agentId?: string | null;
  agentName?: string | null;
}

export interface MonitorConfigPublic {
  packetCount?: number | null;
  dockerHost?: string | null;
  containerName?: string | null;
  database?: string | null;
  username?: string | null;
  query?: string | null;
  tls?: boolean | null;
  insecure?: boolean | null;
  topic?: string | null;
  successMessage?: string | null;
  serviceName?: string | null;
  agentId?: string | null;
  agentName?: string | null;
  hasPassword?: boolean;
  hasConnectionString?: boolean;
}

export interface MonitorGroup {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
}

export interface MonitorSummary {
  id: string;
  name: string;
  groupId: string | null;
  type: MonitorType;
  url: string | null;
  method: HttpMethod | null;
  expectedStatusCodes: string | null;
  keyword: string | null;
  jsonPath: string | null;
  jsonExpectedValue: string | null;
  hasHeaders: boolean;
  body: string | null;
  host: string | null;
  port: number | null;
  dnsRecordType: DnsRecordType | null;
  dnsExpectedValue: string | null;
  tlsExpiryWarnDays: number | null;
  tlsExpiresAt: number | null;
  pushToken: string | null;
  pushGraceSeconds: number | null;
  lastPushAt: number | null;
  intervalSeconds: number;
  timeoutMs: number;
  retryCount: number;
  retryIntervalSeconds: number;
  degradedThresholdMs: number | null;
  autoIncident: boolean;
  paused: boolean;
  status: MonitorStatus;
  consecutiveFailures: number;
  consecutiveSuccesses: number;
  lastCheckedAt: number | null;
  lastResponseTimeMs: number | null;
  lastError: string | null;
  statusChangedAt: number | null;
  uptime24h: number | null;
  uptime90d: number | null;
  alertChannelIds: string[];
  config?: MonitorConfigPublic | null;
  createdAt: number;
  updatedAt: number;
}

export interface PublicComponentSummary {
  id: string;
  name: string;
  description: string | null;
  groupId: string | null;
  monitorId: string | null;
  status: MonitorStatus;
  uptime90d: number | null;
  lastResponseTimeMs: number | null;
  dailyBars: DailyStatBar[];
  sortOrder: number;
}

export interface PublicComponentGroup {
  id: string;
  name: string;
  description: string | null;
  collapsedByDefault: boolean;
  sortOrder: number;
  status: MonitorStatus;
  uptime90d: number | null;
  dailyBars: DailyStatBar[];
  components: PublicComponentSummary[];
}

export type PublicStatusPageItem =
  | { type: 'group'; sortOrder: number; group: PublicComponentGroup }
  | { type: 'component'; sortOrder: number; component: PublicComponentSummary };

export interface PublicIncidentUpdate {
  id: string;
  status: IncidentStatus;
  message: string;
  createdAt: number;
}

export interface PublicIncidentSummary {
  id: string;
  title: string;
  status: IncidentStatus;
  impact: IncidentImpact;
  isAuto: boolean;
  startedAt: number;
  resolvedAt: number | null;
  downtimeSeconds: number | null;
  affectedComponents: Array<{
    id: string;
    name: string;
    groupName: string | null;
  }>;
  updates: PublicIncidentUpdate[];
}

export interface PublicMaintenanceSummary {
  id: string;
  title: string;
  description: string;
  status: MaintenanceStatus;
  scheduledStart: number;
  scheduledEnd: number;
  affectedMonitorNames: string[];
}

export interface PublicStatusPagePayload {
  page: {
    id: string;
    name: string;
    slug: string;
    customDomain: string | null;
    description: string | null;
    logoUrl: string | null;
    logoLinkUrl: string | null;
    faviconUrl: string | null;
    brandColor: string;
    theme: StatusPageTheme;
    layoutStyle: StatusPageLayoutStyle;
    allowThemeToggle: boolean;
    uptimeDays: 30 | 60 | 90;
    uptimeDecimals: UptimeDecimals;
    uptimeDataSource: UptimeDataSource;
    recentNoticesDays: RecentNoticesDays;
    historyDepth: HistoryDepth;
    serviceStartedDate: string | null;
    dateFormat: DateFormatOption;
    shortDateFormat: ShortDateFormatOption;
    timeFormat: TimeFormatOption;
    timezone: string;
    enableUpdates: boolean;
    enabledUpdateChannels: UpdateChannelType[];
    language: PublicLocale;
    showUptimePercentage: boolean;
    footerText: string | null;
  };
  overallStatus: OverallSystemStatus;
  overallUptime90d: number | null;
  groups: PublicComponentGroup[];
  ungroupedComponents: PublicComponentSummary[];
  items?: PublicStatusPageItem[];
  activeIncidents: PublicIncidentSummary[];
  recentIncidents: PublicIncidentSummary[];
  hasOlderHistory: boolean;
  activeMaintenances: PublicMaintenanceSummary[];
  upcomingMaintenances: PublicMaintenanceSummary[];
  generatedAt: number;
}

export interface SSEEventPayload {
  type:
    | 'connected'
    | 'monitor.checked'
    | 'monitor.status'
    | 'incident.created'
    | 'incident.updated'
    | 'maintenance.updated'
    | 'agent.heartbeat'
    | 'agent.status';
  timestamp: number;
  data: Record<string, unknown>;
}

export interface VersionCheckResponse {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  checkedAt: number | null;
  disabled: boolean;
}

export interface TwoFactorStatusResponse {
  enabled: boolean;
  recoveryCodesRemaining: number;
}

export interface DomainVerificationRecord {
  type: 'TXT' | 'CNAME' | 'HTTP';
  name: string;
  value: string;
  purpose?: string;
}

export interface DomainProviderStatus {
  provider: DomainProvider;
  configured: boolean;
  synced: boolean;
  status: string | null;
  sslStatus: string | null;
  verificationRecords: DomainVerificationRecord[];
  errors: string[];
}

export interface DomainReachabilityResult {
  reachable: boolean;
  https: boolean;
  statusCode: number | null;
  matchedSlug: boolean;
  error: string | null;
}

export interface DomainVerifyResponse {
  domain: string;
  provider: DomainProvider;
  expectedTarget: string | null;
  resolved: boolean;
  matchesTarget: boolean | null;
  cnameRecords: string[];
  aRecords: string[];
  aaaaRecords: string[];
  reachability: DomainReachabilityResult;
  providerStatus: DomainProviderStatus | null;
  checkedAt: number;
}

export interface DomainSyncResult {
  attempted: boolean;
  ok: boolean;
  provider: DomainProvider;
  message?: string;
  error?: string;
  dnsSynced?: boolean;
  sslStatus?: string | null;
  verificationRecords?: DomainVerificationRecord[];
}

export interface DomainConfigSummary {
  provider: DomainProvider;
  cnameTarget: string | null;
  adminHostname: string | null;
  cloudflareConfigured: boolean;
  cfAutoDns: boolean;
}

export type AgentStatus = 'pending' | 'online' | 'offline';
export type AgentServiceKind = 'docker' | 'systemd';

export interface DiscoveredDockerContainer {
  name: string;
  id: string;
  image: string;
  state: string;
  health?: string;
  statusText: string;
}

export interface DiscoveredSystemdService {
  name: string;
  activeState: string;
  subState: string;
  description: string;
}

export interface AgentDiscoveredServices {
  docker: DiscoveredDockerContainer[];
  systemd: DiscoveredSystemdService[];
}

export interface AgentWatchedMonitor {
  monitorId: string;
  name: string;
  kind: AgentServiceKind;
  serviceName: string;
  status: MonitorStatus;
  paused: boolean;
  lastError: string | null;
}

export interface AgentSummary {
  id: string;
  name: string;
  hostname: string | null;
  os: string | null;
  arch: string | null;
  agentVersion: string | null;
  status: AgentStatus;
  heartbeatIntervalSeconds: number;
  dockerAvailable: boolean;
  systemdAvailable: boolean;
  dockerCount: number;
  systemdCount: number;
  watchedCount: number;
  lastSeenAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AgentDetail extends AgentSummary {
  token: string;
  serverUrl: string;
  discovered: AgentDiscoveredServices;
  watched: AgentWatchedMonitor[];
}
