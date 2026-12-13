import { z } from 'zod';
import {
  ALERT_CHANNEL_TYPES,
  ALERT_EVENT_TYPES,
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
  SHORT_DATE_FORMAT_OPTIONS,
  STATUS_PAGE_LAYOUT_STYLES,
  STATUS_PAGE_THEMES,
  SUBSCRIBER_TYPES,
  TIME_FORMAT_OPTIONS,
  UPDATE_CHANNEL_TYPES,
  UPTIME_DATA_SOURCES,
} from './constants.js';

export const setupSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email address is required').max(160),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

export const login2faSchema = z.object({
  mfaToken: z.string().min(10, 'MFA session token is required'),
  code: z.string().trim().min(6, 'Verification code is required').max(32),
});

export const verify2faSchema = z.object({
  code: z.string().trim().min(6, '6-digit code is required').max(16),
});

export const disable2faSchema = z.object({
  password: z.string().min(1, 'Current password is required'),
  code: z.string().trim().min(6, '2FA or recovery code is required').max(32),
});

export const regenerateRecoverySchema = z.object({
  password: z.string().min(1, 'Current password is required'),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1, 'Current password is required'),
  newPassword: z.string().min(8, 'New password must be at least 8 characters').max(128),
});

export const monitorHeaderSchema = z.object({
  key: z.string().trim().min(1).max(128),
  value: z.string().max(2048),
});

export const monitorConfigSchema = z.object({
  packetCount: z.coerce.number().int().min(1).max(5).optional().nullable(),
  dockerHost: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  containerName: z.string().trim().max(255).optional().nullable().or(z.literal('')),
  connectionString: z.string().trim().max(2048).optional().nullable().or(z.literal('')),
  database: z.string().trim().max(255).optional().nullable().or(z.literal('')),
  username: z.string().trim().max(255).optional().nullable().or(z.literal('')),
  password: z.string().max(1024).optional().nullable().or(z.literal('')),
  query: z.string().trim().max(2000).optional().nullable().or(z.literal('')),
  tls: z.boolean().optional().nullable(),
  insecure: z.boolean().optional().nullable(),
  topic: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  successMessage: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  serviceName: z.string().trim().max(255).optional().nullable().or(z.literal('')),
  agentId: z.string().trim().max(128).optional().nullable().or(z.literal('')),
  agentName: z.string().trim().max(128).optional().nullable().or(z.literal('')),
});

export const createMonitorGroupSchema = z.object({
  name: z.string().trim().min(1, 'Group name is required').max(120),
  sortOrder: z.coerce.number().int().min(0).optional(),
});

export const updateMonitorGroupSchema = createMonitorGroupSchema.partial();

export const createMonitorSchema = z.object({
  name: z.string().trim().min(1, 'Monitor name is required').max(120),
  groupId: z.string().trim().min(1).optional().nullable().or(z.literal('')),
  type: z.enum(MONITOR_TYPES),
  url: z.string().trim().url('Valid URL is required').optional().nullable().or(z.literal('')),
  method: z.enum(HTTP_METHODS).optional().default('GET'),
  expectedStatusCodes: z.string().trim().max(64).optional().default('200-299'),
  keyword: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  jsonPath: z.string().trim().max(200).optional().nullable().or(z.literal('')),
  jsonExpectedValue: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  headers: z.array(monitorHeaderSchema).max(20).optional().default([]),
  body: z.string().max(16384).optional().nullable(),
  host: z.string().trim().max(255).optional().nullable().or(z.literal('')),
  port: z.coerce.number().int().min(1).max(65535).optional().nullable(),
  dnsRecordType: z.enum(DNS_RECORD_TYPES).optional().nullable(),
  dnsExpectedValue: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  tlsExpiryWarnDays: z.coerce.number().int().min(1).max(365).optional().default(14),
  pushGraceSeconds: z.coerce.number().int().min(10).max(86400).optional().default(60),
  intervalSeconds: z.coerce.number().int().min(10).max(86400).optional().default(60),
  timeoutMs: z.coerce.number().int().min(500).max(60000).optional().default(10000),
  retryCount: z.coerce.number().int().min(1).max(10).optional().default(3),
  retryIntervalSeconds: z.coerce.number().int().min(3).max(120).optional().default(10),
  degradedThresholdMs: z.coerce.number().int().min(50).max(60000).optional().nullable(),
  autoIncident: z.boolean().optional().default(true),
  paused: z.boolean().optional().default(false),
  alertChannelIds: z.array(z.string()).optional().default([]),
  config: monitorConfigSchema.optional().nullable(),
});

export const updateMonitorSchema = createMonitorSchema.partial();

export const bulkMonitorActionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'Select at least one monitor').max(200),
  action: z.enum(['check', 'pause', 'resume', 'delete', 'update']),
  payload: z
    .object({
      autoIncident: z.boolean().optional(),
      alertChannelIds: z.array(z.string().min(1)).nullable().optional(),
      intervalSeconds: z.coerce.number().int().min(10).max(86400).optional(),
      groupId: z.string().min(1).nullable().optional(),
    })
    .optional(),
});

export const createStatusPageSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  slug: z
    .string()
    .trim()
    .min(2, 'Slug must be at least 2 characters')
    .max(64)
    .regex(/^[a-z0-9-]+$/, 'Slug may only contain lowercase letters, numbers, and hyphens'),
  customDomain: z
    .string()
    .trim()
    .max(255)
    .regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, 'Invalid domain name')
    .optional()
    .nullable()
    .or(z.literal('')),
  description: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  logoUrl: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  logoLinkUrl: z
    .string()
    .trim()
    .max(500)
    .url('Logo link must be a valid http(s) URL')
    .refine((v) => /^https?:\/\//i.test(v), 'Logo link must start with http:// or https://')
    .optional()
    .nullable()
    .or(z.literal('')),
  faviconUrl: z.string().trim().max(500).optional().nullable().or(z.literal('')),
  brandColor: z
    .string()
    .trim()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Brand color must be a valid hex color')
    .optional()
    .default('#05d7a0'),
  theme: z.enum(STATUS_PAGE_THEMES).optional().default('light'),
  layoutStyle: z.enum(STATUS_PAGE_LAYOUT_STYLES).optional().default('free'),
  allowThemeToggle: z.boolean().optional().default(true),
  uptimeDays: z.union([z.literal(30), z.literal(60), z.literal(90)]).optional().default(90),
  uptimeDecimals: z
    .union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)])
    .optional()
    .default(2),
  uptimeDataSource: z.enum(UPTIME_DATA_SOURCES).optional().default('monitor_checks'),
  recentNoticesDays: z
    .union([z.literal(7), z.literal(14), z.literal(30), z.literal(90)])
    .optional()
    .default(7),
  historyDepth: z.enum(HISTORY_DEPTH_OPTIONS).optional().default('all'),
  serviceStartedDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD')
    .optional()
    .nullable()
    .or(z.literal('')),
  dateFormat: z.enum(DATE_FORMAT_OPTIONS).optional().default('MMMM DD, YYYY'),
  shortDateFormat: z.enum(SHORT_DATE_FORMAT_OPTIONS).optional().default('MMM DD, YYYY'),
  timeFormat: z.enum(TIME_FORMAT_OPTIONS).optional().default('12h'),
  timezone: z.string().trim().min(1).max(80).optional().default('UTC'),
  enableUpdates: z.boolean().optional().default(true),
  enabledUpdateChannels: z
    .array(z.enum(UPDATE_CHANNEL_TYPES))
    .optional()
    .default(['email', 'webhook', 'rss', 'json']),
  language: z.enum(PUBLIC_LOCALES).optional().default('en'),
  isPublic: z.boolean().optional().default(true),
  showUptimePercentage: z.boolean().optional().default(true),
  autoCreateIncidents: z.boolean().optional().default(true),
  footerText: z.string().trim().max(300).optional().nullable().or(z.literal('')),
});

export const updateStatusPageSchema = createStatusPageSchema.partial();

export const createComponentGroupSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional().nullable().or(z.literal('')),
  collapsedByDefault: z.boolean().optional().default(true),
  sortOrder: z.coerce.number().int().min(0).optional(),
});

export const updateComponentGroupSchema = createComponentGroupSchema.partial();

export const createComponentSchema = z.object({
  groupId: z.string().optional().nullable(),
  monitorId: z.string().optional().nullable(),
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(300).optional().nullable().or(z.literal('')),
  manualStatus: z.enum(MONITOR_STATUSES).optional().nullable(),
  sortOrder: z.coerce.number().int().min(0).optional(),
});

export const updateComponentSchema = createComponentSchema.partial();

export const reorderStatusPageItemsSchema = z.object({
  groups: z.array(z.object({ id: z.string(), sortOrder: z.number().int().min(0) })).optional().default([]),
  components: z
    .array(
      z.object({
        id: z.string(),
        groupId: z.string().nullable(),
        sortOrder: z.number().int().min(0),
      }),
    )
    .optional()
    .default([]),
});

export const reorderStatusPageComponentsSchema = z.object({
  items: z.array(
    z.discriminatedUnion('type', [
      z.object({
        type: z.literal('group'),
        id: z.string().min(1),
        componentIds: z.array(z.string().min(1)),
      }),
      z.object({
        type: z.literal('component'),
        id: z.string().min(1),
      }),
    ]),
  ),
});

export const createIncidentSchema = z.object({
  statusPageId: z.string().min(1, 'Status page is required'),
  title: z.string().trim().min(1, 'Title is required').max(200),
  status: z.enum(INCIDENT_STATUSES).optional().default('investigating'),
  impact: z.enum(INCIDENT_IMPACTS).optional().default('major'),
  message: z.string().trim().min(1, 'Initial update message is required').max(4000),
  componentIds: z.array(z.string()).optional().default([]),
  startedAt: z.coerce.number().int().positive().optional(),
});

export const updateIncidentSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(200).optional(),
  status: z.enum(INCIDENT_STATUSES).optional(),
  impact: z.enum(INCIDENT_IMPACTS).optional(),
  componentIds: z.array(z.string()).optional(),
  startedAt: z.coerce.number().int().positive().optional(),
  resolvedAt: z.coerce.number().int().positive().optional().nullable(),
});

export const addIncidentUpdateSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
  message: z.string().trim().min(1, 'Message is required').max(4000),
  createdAt: z.coerce.number().int().positive().optional(),
});

export const updateIncidentUpdateSchema = z.object({
  status: z.enum(INCIDENT_STATUSES),
  message: z.string().trim().min(1, 'Message is required').max(4000),
  createdAt: z.coerce.number().int().positive().optional(),
});

export const bulkIncidentActionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'Select at least one incident').max(200),
  action: z.enum(['resolve', 'update', 'delete']),
  payload: z
    .object({
      status: z.enum(INCIDENT_STATUSES).optional(),
      impact: z.enum(INCIDENT_IMPACTS).optional(),
      message: z.string().trim().max(4000).optional(),
    })
    .optional(),
});

export const createMaintenanceSchema = z.object({
  statusPageId: z.string().min(1, 'Status page is required'),
  title: z.string().trim().min(2, 'Title is required').max(200),
  description: z.string().trim().min(2, 'Description is required').max(4000),
  status: z.enum(MAINTENANCE_STATUSES).optional().default('scheduled'),
  scheduledStart: z.coerce.number().int().positive(),
  scheduledEnd: z.coerce.number().int().positive(),
  suppressAlerts: z.boolean().optional().default(true),
  monitorIds: z.array(z.string()).optional().default([]),
});

export const updateMaintenanceSchema = createMaintenanceSchema.partial();

export const bulkMaintenanceActionSchema = z.object({
  ids: z.array(z.string().min(1)).min(1, 'Select at least one maintenance window').max(200),
  action: z.enum(['complete', 'update', 'delete']),
  payload: z
    .object({
      status: z.enum(MAINTENANCE_STATUSES).optional(),
      suppressAlerts: z.boolean().optional(),
    })
    .optional(),
});

export const createAlertChannelSchema = z.object({
  name: z.string().trim().min(1, 'Channel name is required').max(120),
  type: z.enum(ALERT_CHANNEL_TYPES),
  config: z.record(z.string(), z.unknown()),
  enabled: z.boolean().optional().default(true),
  isDefault: z.boolean().optional().default(true),
  events: z.array(z.enum(ALERT_EVENT_TYPES)).min(1).optional().default([
    'monitor.down',
    'monitor.up',
    'tls.expiring',
    'incident.created',
    'incident.resolved',
  ]),
});

export const updateAlertChannelSchema = createAlertChannelSchema.partial();

export const createSubscriberSchema = z.object({
  type: z.enum(SUBSCRIBER_TYPES),
  endpoint: z.string().trim().min(3).max(320),
});

export const updateSettingsSchema = z.object({
  instanceName: z.string().trim().min(1).max(120).optional(),
  publicBaseUrl: z.string().trim().max(300).optional().or(z.literal('')),
  dataRetentionDays: z.coerce.number().int().min(1).max(30).optional(),
  smtpHost: z.string().trim().max(255).optional().or(z.literal('')),
  smtpPort: z.coerce.number().int().min(1).max(65535).optional(),
  smtpUser: z.string().trim().max(255).optional().or(z.literal('')),
  smtpPass: z.string().max(255).optional().or(z.literal('')),
  smtpFrom: z.string().trim().max(255).optional().or(z.literal('')),
  smtpSecure: z.boolean().optional(),
  prometheusEnabled: z.boolean().optional(),
  domainProvider: z.enum(DOMAIN_PROVIDERS).optional(),
  domainCnameTarget: z.string().trim().max(255).optional().or(z.literal('')),
  domainAdminHostname: z.string().trim().max(255).optional().or(z.literal('')),
  cfApiToken: z.string().trim().max(512).optional().or(z.literal('')),
  cfAccountId: z.string().trim().max(128).optional().or(z.literal('')),
  cfTunnelId: z.string().trim().max(128).optional().or(z.literal('')),
  cfTunnelServiceUrl: z.string().trim().max(300).optional().or(z.literal('')),
  cfAutoDns: z.boolean().optional(),
  cfZoneId: z.string().trim().max(128).optional().or(z.literal('')),
});

export const incomingWebhookPayloadSchema = z.object({
  status: z.enum(['up', 'degraded', 'down']),
  message: z.string().trim().max(1000).optional(),
  responseTimeMs: z.coerce.number().int().min(0).max(600000).optional(),
});

export const createAgentSchema = z.object({
  name: z.string().trim().min(1, 'Agent name is required').max(120),
  heartbeatIntervalSeconds: z.coerce.number().int().min(5).max(300).optional().default(15),
});

export const updateAgentSchema = createAgentSchema.partial();

export const agentHeartbeatSchema = z.object({
  agentVersion: z.string().trim().max(32).optional(),
  hostname: z.string().trim().max(255).optional(),
  os: z.string().trim().max(64).optional(),
  arch: z.string().trim().max(64).optional(),
  intervalSeconds: z.coerce.number().int().min(5).max(300).optional(),
  dockerAvailable: z.boolean().optional().default(false),
  systemdAvailable: z.boolean().optional().default(false),
  docker: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        id: z.string().max(128).optional().default(''),
        image: z.string().max(512).optional().default(''),
        state: z.string().max(64).optional().default('unknown'),
        health: z.string().max(64).optional(),
        statusText: z.string().max(255).optional().default(''),
      }),
    )
    .max(500)
    .optional()
    .default([]),
  systemd: z
    .array(
      z.object({
        name: z.string().min(1).max(255),
        activeState: z.string().max(64).optional().default('unknown'),
        subState: z.string().max(64).optional().default('unknown'),
        description: z.string().max(512).optional().default(''),
      }),
    )
    .max(1000)
    .optional()
    .default([]),
});

export const watchAgentServiceSchema = z.object({
  kind: z.enum(['docker', 'systemd']),
  serviceName: z.string().trim().min(1).max(255),
  name: z.string().trim().min(1).max(120).optional(),
  autoIncident: z.boolean().optional().default(true),
});
