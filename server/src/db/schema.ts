import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
  primaryKey,
} from 'drizzle-orm/sqlite-core';

export const users = sqliteTable('users', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  totpSecretEncrypted: text('totp_secret_encrypted'),
  totpEnabled: integer('totp_enabled', { mode: 'boolean' }).notNull().default(false),
  totpRecoveryCodesEncrypted: text('totp_recovery_codes_encrypted'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const monitorGroups = sqliteTable(
  'monitor_groups',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_monitor_groups_sort').on(table.sortOrder, table.createdAt)],
);

export const monitors = sqliteTable(
  'monitors',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    groupId: text('group_id').references(() => monitorGroups.id, { onDelete: 'set null' }),
    type: text('type').notNull(),
    url: text('url'),
    method: text('method').default('GET'),
    expectedStatusCodes: text('expected_status_codes').default('200-299'),
    keyword: text('keyword'),
    jsonPath: text('json_path'),
    jsonExpectedValue: text('json_expected_value'),
    headersEncrypted: text('headers_encrypted'),
    configEncrypted: text('config_encrypted'),
    body: text('body'),
    host: text('host'),
    port: integer('port'),
    dnsRecordType: text('dns_record_type'),
    dnsExpectedValue: text('dns_expected_value'),
    tlsExpiryWarnDays: integer('tls_expiry_warn_days').default(14),
    tlsExpiresAt: integer('tls_expires_at'),
    tlsLastWarnedAt: integer('tls_last_warned_at'),
    pushToken: text('push_token').unique(),
    pushGraceSeconds: integer('push_grace_seconds').default(60),
    lastPushAt: integer('last_push_at'),
    intervalSeconds: integer('interval_seconds').notNull().default(60),
    timeoutMs: integer('timeout_ms').notNull().default(10000),
    retryCount: integer('retry_count').notNull().default(3),
    retryIntervalSeconds: integer('retry_interval_seconds').notNull().default(10),
    degradedThresholdMs: integer('degraded_threshold_ms'),
    autoIncident: integer('auto_incident', { mode: 'boolean' }).notNull().default(true),
    paused: integer('paused', { mode: 'boolean' }).notNull().default(false),
    status: text('status').notNull().default('pending'),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    consecutiveSuccesses: integer('consecutive_successes').notNull().default(0),
    lastCheckedAt: integer('last_checked_at'),
    lastResponseTimeMs: integer('last_response_time_ms'),
    lastError: text('last_error'),
    statusChangedAt: integer('status_changed_at'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_monitors_status').on(table.status),
    index('idx_monitors_group').on(table.groupId),
  ],
);

export const monitorChecks = sqliteTable(
  'monitor_checks',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    statusCode: integer('status_code'),
    responseTimeMs: integer('response_time_ms'),
    errorMessage: text('error_message'),
    tlsDaysRemaining: integer('tls_days_remaining'),
    checkedAt: integer('checked_at').notNull(),
  },
  (table) => [
    index('idx_monitor_checks_monitor_checked').on(table.monitorId, table.checkedAt),
    index('idx_monitor_checks_checked_at').on(table.checkedAt),
  ],
);

export const monitorDailyStats = sqliteTable(
  'monitor_daily_stats',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    date: text('date').notNull(),
    totalChecks: integer('total_checks').notNull().default(0),
    successfulChecks: integer('successful_checks').notNull().default(0),
    degradedChecks: integer('degraded_checks').notNull().default(0),
    failedChecks: integer('failed_checks').notNull().default(0),
    downtimeSeconds: integer('downtime_seconds').notNull().default(0),
    totalResponseTimeMs: integer('total_response_time_ms').notNull().default(0),
    avgResponseTimeMs: integer('avg_response_time_ms').notNull().default(0),
    p95ResponseTimeMs: integer('p95_response_time_ms').notNull().default(0),
    responseSamplesJson: text('response_samples_json').notNull().default('[]'),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_monitor_daily_stats_monitor_date').on(table.monitorId, table.date),
    index('idx_monitor_daily_stats_date').on(table.date),
  ],
);

export const statusPages = sqliteTable('status_pages', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  customDomain: text('custom_domain').unique(),
  description: text('description'),
  logoUrl: text('logo_url'),
  logoLinkUrl: text('logo_link_url'),
  faviconUrl: text('favicon_url'),
  brandColor: text('brand_color').notNull().default('#05d7a0'),
  theme: text('theme').notNull().default('light'),
  layoutStyle: text('layout_style').notNull().default('free'),
  allowThemeToggle: integer('allow_theme_toggle', { mode: 'boolean' }).notNull().default(true),
  uptimeDays: integer('uptime_days').notNull().default(90),
  uptimeDecimals: integer('uptime_decimals').notNull().default(2),
  uptimeDataSource: text('uptime_data_source').notNull().default('monitor_checks'),
  recentNoticesDays: integer('recent_notices_days').notNull().default(7),
  historyDepth: text('history_depth').notNull().default('all'),
  serviceStartedDate: text('service_started_date'),
  dateFormat: text('date_format').notNull().default('MMMM DD, YYYY'),
  shortDateFormat: text('short_date_format').notNull().default('MMM DD, YYYY'),
  timeFormat: text('time_format').notNull().default('12h'),
  timezone: text('timezone').notNull().default('UTC'),
  enableUpdates: integer('enable_updates', { mode: 'boolean' }).notNull().default(true),
  enabledUpdateChannels: text('enabled_update_channels')
    .notNull()
    .default('["email","webhook","rss","json"]'),
  language: text('language').notNull().default('en'),
  isPublic: integer('is_public', { mode: 'boolean' }).notNull().default(true),
  showUptimePercentage: integer('show_uptime_percentage', { mode: 'boolean' })
    .notNull()
    .default(true),
  autoCreateIncidents: integer('auto_create_incidents', { mode: 'boolean' })
    .notNull()
    .default(true),
  footerText: text('footer_text'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const componentGroups = sqliteTable(
  'component_groups',
  {
    id: text('id').primaryKey(),
    statusPageId: text('status_page_id')
      .notNull()
      .references(() => statusPages.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    collapsedByDefault: integer('collapsed_by_default', { mode: 'boolean' })
      .notNull()
      .default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_component_groups_page').on(table.statusPageId, table.sortOrder)],
);

export const statusPageComponents = sqliteTable(
  'status_page_components',
  {
    id: text('id').primaryKey(),
    statusPageId: text('status_page_id')
      .notNull()
      .references(() => statusPages.id, { onDelete: 'cascade' }),
    groupId: text('group_id').references(() => componentGroups.id, { onDelete: 'set null' }),
    monitorId: text('monitor_id').references(() => monitors.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    description: text('description'),
    manualStatus: text('manual_status'),
    sortOrder: integer('sort_order').notNull().default(0),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_status_page_components_page').on(table.statusPageId, table.sortOrder),
    index('idx_status_page_components_monitor').on(table.monitorId),
  ],
);

export const incidents = sqliteTable(
  'incidents',
  {
    id: text('id').primaryKey(),
    statusPageId: text('status_page_id')
      .notNull()
      .references(() => statusPages.id, { onDelete: 'cascade' }),
    monitorId: text('monitor_id').references(() => monitors.id, { onDelete: 'set null' }),
    title: text('title').notNull(),
    status: text('status').notNull().default('investigating'),
    impact: text('impact').notNull().default('major'),
    isAuto: integer('is_auto', { mode: 'boolean' }).notNull().default(false),
    startedAt: integer('started_at').notNull(),
    resolvedAt: integer('resolved_at'),
    downtimeSeconds: integer('downtime_seconds'),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [
    index('idx_incidents_page_started').on(table.statusPageId, table.startedAt),
    index('idx_incidents_monitor_status').on(table.monitorId, table.status),
  ],
);

export const incidentUpdates = sqliteTable(
  'incident_updates',
  {
    id: text('id').primaryKey(),
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    status: text('status').notNull(),
    message: text('message').notNull(),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [index('idx_incident_updates_incident').on(table.incidentId, table.createdAt)],
);

export const incidentComponents = sqliteTable(
  'incident_components',
  {
    incidentId: text('incident_id')
      .notNull()
      .references(() => incidents.id, { onDelete: 'cascade' }),
    componentId: text('component_id')
      .notNull()
      .references(() => statusPageComponents.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.incidentId, table.componentId] })],
);

export const maintenances = sqliteTable(
  'maintenances',
  {
    id: text('id').primaryKey(),
    statusPageId: text('status_page_id')
      .notNull()
      .references(() => statusPages.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    description: text('description').notNull(),
    status: text('status').notNull().default('scheduled'),
    scheduledStart: integer('scheduled_start').notNull(),
    scheduledEnd: integer('scheduled_end').notNull(),
    suppressAlerts: integer('suppress_alerts', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
    updatedAt: integer('updated_at').notNull(),
  },
  (table) => [index('idx_maintenances_window').on(table.scheduledStart, table.scheduledEnd)],
);

export const maintenanceMonitors = sqliteTable(
  'maintenance_monitors',
  {
    maintenanceId: text('maintenance_id')
      .notNull()
      .references(() => maintenances.id, { onDelete: 'cascade' }),
    monitorId: text('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.maintenanceId, table.monitorId] })],
);

export const alertChannels = sqliteTable('alert_channels', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  configEncrypted: text('config_encrypted').notNull(),
  enabled: integer('enabled', { mode: 'boolean' }).notNull().default(true),
  isDefault: integer('is_default', { mode: 'boolean' }).notNull().default(true),
  eventsJson: text('events_json')
    .notNull()
    .default('["monitor.down","monitor.up","tls.expiring","incident.created","incident.resolved"]'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});

export const monitorAlertChannels = sqliteTable(
  'monitor_alert_channels',
  {
    monitorId: text('monitor_id')
      .notNull()
      .references(() => monitors.id, { onDelete: 'cascade' }),
    alertChannelId: text('alert_channel_id')
      .notNull()
      .references(() => alertChannels.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.monitorId, table.alertChannelId] })],
);

export const subscribers = sqliteTable(
  'subscribers',
  {
    id: text('id').primaryKey(),
    statusPageId: text('status_page_id')
      .notNull()
      .references(() => statusPages.id, { onDelete: 'cascade' }),
    type: text('type').notNull(),
    endpoint: text('endpoint').notNull(),
    unsubscribeToken: text('unsubscribe_token').notNull().unique(),
    verified: integer('verified', { mode: 'boolean' }).notNull().default(true),
    createdAt: integer('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uq_subscribers_page_type_endpoint').on(
      table.statusPageId,
      table.type,
      table.endpoint,
    ),
  ],
);

export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  encrypted: integer('encrypted', { mode: 'boolean' }).notNull().default(false),
  updatedAt: integer('updated_at').notNull(),
});

export const agents = sqliteTable('agents', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull().unique(),
  tokenEncrypted: text('token_encrypted').notNull(),
  hostname: text('hostname'),
  os: text('os'),
  arch: text('arch'),
  agentVersion: text('agent_version'),
  status: text('status').notNull().default('pending'),
  heartbeatIntervalSeconds: integer('heartbeat_interval_seconds').notNull().default(15),
  dockerAvailable: integer('docker_available', { mode: 'boolean' }).notNull().default(false),
  systemdAvailable: integer('systemd_available', { mode: 'boolean' }).notNull().default(false),
  discoveredJson: text('discovered_json').notNull().default('{"docker":[],"systemd":[]}'),
  lastSeenAt: integer('last_seen_at'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
});
