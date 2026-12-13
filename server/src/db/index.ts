import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { config } from '../config.js';
import * as schema from './schema.js';

export const sqlite = new Database(config.dbPath);

// Mandatory SQLite performance and concurrency pragmas
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('busy_timeout = 5000');
sqlite.pragma('synchronous = NORMAL');
sqlite.pragma('foreign_keys = ON');

export const db = drizzle(sqlite, { schema });

export function bootstrapDatabase(): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      totp_secret_encrypted TEXT,
      totp_enabled INTEGER NOT NULL DEFAULT 0,
      totp_recovery_codes_encrypted TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS monitor_groups (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_monitor_groups_sort ON monitor_groups(sort_order, created_at);

    CREATE TABLE IF NOT EXISTS monitors (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      group_id TEXT REFERENCES monitor_groups(id) ON DELETE SET NULL,
      type TEXT NOT NULL,
      url TEXT,
      method TEXT DEFAULT 'GET',
      expected_status_codes TEXT DEFAULT '200-299',
      keyword TEXT,
      json_path TEXT,
      json_expected_value TEXT,
      headers_encrypted TEXT,
      config_encrypted TEXT,
      body TEXT,
      host TEXT,
      port INTEGER,
      dns_record_type TEXT,
      dns_expected_value TEXT,
      tls_expiry_warn_days INTEGER DEFAULT 14,
      tls_expires_at INTEGER,
      tls_last_warned_at INTEGER,
      push_token TEXT UNIQUE,
      push_grace_seconds INTEGER DEFAULT 60,
      last_push_at INTEGER,
      interval_seconds INTEGER NOT NULL DEFAULT 60,
      timeout_ms INTEGER NOT NULL DEFAULT 10000,
      retry_count INTEGER NOT NULL DEFAULT 3,
      retry_interval_seconds INTEGER NOT NULL DEFAULT 10,
      degraded_threshold_ms INTEGER,
      auto_incident INTEGER NOT NULL DEFAULT 1,
      paused INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      consecutive_failures INTEGER NOT NULL DEFAULT 0,
      consecutive_successes INTEGER NOT NULL DEFAULT 0,
      last_checked_at INTEGER,
      last_response_time_ms INTEGER,
      last_error TEXT,
      status_changed_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_monitors_status ON monitors(status);

    CREATE TABLE IF NOT EXISTS monitor_checks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      status_code INTEGER,
      response_time_ms INTEGER,
      error_message TEXT,
      tls_days_remaining INTEGER,
      checked_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_monitor_checks_monitor_checked ON monitor_checks(monitor_id, checked_at);
    CREATE INDEX IF NOT EXISTS idx_monitor_checks_checked_at ON monitor_checks(checked_at);

    CREATE TABLE IF NOT EXISTS monitor_daily_stats (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
      date TEXT NOT NULL,
      total_checks INTEGER NOT NULL DEFAULT 0,
      successful_checks INTEGER NOT NULL DEFAULT 0,
      degraded_checks INTEGER NOT NULL DEFAULT 0,
      failed_checks INTEGER NOT NULL DEFAULT 0,
      downtime_seconds INTEGER NOT NULL DEFAULT 0,
      total_response_time_ms INTEGER NOT NULL DEFAULT 0,
      avg_response_time_ms INTEGER NOT NULL DEFAULT 0,
      p95_response_time_ms INTEGER NOT NULL DEFAULT 0,
      response_samples_json TEXT NOT NULL DEFAULT '[]',
      updated_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_monitor_daily_stats_monitor_date ON monitor_daily_stats(monitor_id, date);
    CREATE INDEX IF NOT EXISTS idx_monitor_daily_stats_date ON monitor_daily_stats(date);

    CREATE TABLE IF NOT EXISTS status_pages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      custom_domain TEXT UNIQUE,
      description TEXT,
      logo_url TEXT,
      logo_link_url TEXT,
      favicon_url TEXT,
      brand_color TEXT NOT NULL DEFAULT '#05d7a0',
      theme TEXT NOT NULL DEFAULT 'light',
      layout_style TEXT NOT NULL DEFAULT 'free',
      allow_theme_toggle INTEGER NOT NULL DEFAULT 1,
      uptime_days INTEGER NOT NULL DEFAULT 90,
      uptime_decimals INTEGER NOT NULL DEFAULT 2,
      uptime_data_source TEXT NOT NULL DEFAULT 'monitor_checks',
      recent_notices_days INTEGER NOT NULL DEFAULT 7,
      history_depth TEXT NOT NULL DEFAULT 'all',
      service_started_date TEXT,
      date_format TEXT NOT NULL DEFAULT 'MMMM DD, YYYY',
      short_date_format TEXT NOT NULL DEFAULT 'MMM DD, YYYY',
      time_format TEXT NOT NULL DEFAULT '12h',
      timezone TEXT NOT NULL DEFAULT 'UTC',
      enable_updates INTEGER NOT NULL DEFAULT 1,
      enabled_update_channels TEXT NOT NULL DEFAULT '["email","webhook","rss","json"]',
      language TEXT NOT NULL DEFAULT 'en',
      is_public INTEGER NOT NULL DEFAULT 1,
      show_uptime_percentage INTEGER NOT NULL DEFAULT 1,
      auto_create_incidents INTEGER NOT NULL DEFAULT 1,
      footer_text TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS component_groups (
      id TEXT PRIMARY KEY,
      status_page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT,
      collapsed_by_default INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_component_groups_page ON component_groups(status_page_id, sort_order);

    CREATE TABLE IF NOT EXISTS status_page_components (
      id TEXT PRIMARY KEY,
      status_page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
      group_id TEXT REFERENCES component_groups(id) ON DELETE SET NULL,
      monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL,
      name TEXT NOT NULL,
      description TEXT,
      manual_status TEXT,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_status_page_components_page ON status_page_components(status_page_id, sort_order);
    CREATE INDEX IF NOT EXISTS idx_status_page_components_monitor ON status_page_components(monitor_id);

    CREATE TABLE IF NOT EXISTS incidents (
      id TEXT PRIMARY KEY,
      status_page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
      monitor_id TEXT REFERENCES monitors(id) ON DELETE SET NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'investigating',
      impact TEXT NOT NULL DEFAULT 'major',
      is_auto INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      resolved_at INTEGER,
      downtime_seconds INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_incidents_page_started ON incidents(status_page_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_incidents_monitor_status ON incidents(monitor_id, status);

    CREATE TABLE IF NOT EXISTS incident_updates (
      id TEXT PRIMARY KEY,
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_incident_updates_incident ON incident_updates(incident_id, created_at);

    CREATE TABLE IF NOT EXISTS incident_components (
      incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
      component_id TEXT NOT NULL REFERENCES status_page_components(id) ON DELETE CASCADE,
      PRIMARY KEY (incident_id, component_id)
    );

    CREATE TABLE IF NOT EXISTS maintenances (
      id TEXT PRIMARY KEY,
      status_page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'scheduled',
      scheduled_start INTEGER NOT NULL,
      scheduled_end INTEGER NOT NULL,
      suppress_alerts INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_maintenances_window ON maintenances(scheduled_start, scheduled_end);

    CREATE TABLE IF NOT EXISTS maintenance_monitors (
      maintenance_id TEXT NOT NULL REFERENCES maintenances(id) ON DELETE CASCADE,
      monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
      PRIMARY KEY (maintenance_id, monitor_id)
    );

    CREATE TABLE IF NOT EXISTS alert_channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      config_encrypted TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 1,
      events_json TEXT NOT NULL DEFAULT '["monitor.down","monitor.up","tls.expiring","incident.created","incident.resolved"]',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS monitor_alert_channels (
      monitor_id TEXT NOT NULL REFERENCES monitors(id) ON DELETE CASCADE,
      alert_channel_id TEXT NOT NULL REFERENCES alert_channels(id) ON DELETE CASCADE,
      PRIMARY KEY (monitor_id, alert_channel_id)
    );

    CREATE TABLE IF NOT EXISTS subscribers (
      id TEXT PRIMARY KEY,
      status_page_id TEXT NOT NULL REFERENCES status_pages(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      unsubscribe_token TEXT NOT NULL UNIQUE,
      verified INTEGER NOT NULL DEFAULT 1,
      created_at INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uq_subscribers_page_type_endpoint ON subscribers(status_page_id, type, endpoint);

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      encrypted INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS agents (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      token_encrypted TEXT NOT NULL,
      hostname TEXT,
      os TEXT,
      arch TEXT,
      agent_version TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      heartbeat_interval_seconds INTEGER NOT NULL DEFAULT 15,
      docker_available INTEGER NOT NULL DEFAULT 0,
      systemd_available INTEGER NOT NULL DEFAULT 0,
      discovered_json TEXT NOT NULL DEFAULT '{"docker":[],"systemd":[]}',
      last_seen_at INTEGER,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Safe additive migrations for existing SQLite databases
  const spCols = sqlite
    .prepare(`PRAGMA table_info(status_pages)`)
    .all() as Array<{ name: string }>;
  const existingSpCols = new Set(spCols.map((c) => c.name));
  const additiveSpMigrations: Array<[string, string]> = [
    ['allow_theme_toggle', `ALTER TABLE status_pages ADD COLUMN allow_theme_toggle INTEGER NOT NULL DEFAULT 1;`],
    ['uptime_days', `ALTER TABLE status_pages ADD COLUMN uptime_days INTEGER NOT NULL DEFAULT 90;`],
    ['uptime_decimals', `ALTER TABLE status_pages ADD COLUMN uptime_decimals INTEGER NOT NULL DEFAULT 2;`],
    ['recent_notices_days', `ALTER TABLE status_pages ADD COLUMN recent_notices_days INTEGER NOT NULL DEFAULT 7;`],
    ['history_depth', `ALTER TABLE status_pages ADD COLUMN history_depth TEXT NOT NULL DEFAULT 'all';`],
    ['service_started_date', `ALTER TABLE status_pages ADD COLUMN service_started_date TEXT;`],
    ['date_format', `ALTER TABLE status_pages ADD COLUMN date_format TEXT NOT NULL DEFAULT 'MMMM DD, YYYY';`],
    ['short_date_format', `ALTER TABLE status_pages ADD COLUMN short_date_format TEXT NOT NULL DEFAULT 'MMM DD, YYYY';`],
    ['time_format', `ALTER TABLE status_pages ADD COLUMN time_format TEXT NOT NULL DEFAULT '12h';`],
    ['timezone', `ALTER TABLE status_pages ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC';`],
    ['enable_updates', `ALTER TABLE status_pages ADD COLUMN enable_updates INTEGER NOT NULL DEFAULT 1;`],
    ['enabled_update_channels', `ALTER TABLE status_pages ADD COLUMN enabled_update_channels TEXT NOT NULL DEFAULT '["email","webhook","rss","json"]';`],
    ['layout_style', `ALTER TABLE status_pages ADD COLUMN layout_style TEXT NOT NULL DEFAULT 'free';`],
    ['logo_link_url', `ALTER TABLE status_pages ADD COLUMN logo_link_url TEXT;`],
    ['uptime_data_source', `ALTER TABLE status_pages ADD COLUMN uptime_data_source TEXT NOT NULL DEFAULT 'monitor_checks';`],
  ];
  for (const [col, sqlStmt] of additiveSpMigrations) {
    if (!existingSpCols.has(col)) {
      sqlite.exec(sqlStmt);
    }
  }

  // Safe additive migrations for users (2FA TOTP)
  const userCols = sqlite
    .prepare(`PRAGMA table_info(users)`)
    .all() as Array<{ name: string }>;
  const existingUserCols = new Set(userCols.map((c) => c.name));
  const additiveUserMigrations: Array<[string, string]> = [
    ['totp_secret_encrypted', `ALTER TABLE users ADD COLUMN totp_secret_encrypted TEXT;`],
    ['totp_enabled', `ALTER TABLE users ADD COLUMN totp_enabled INTEGER NOT NULL DEFAULT 0;`],
    ['totp_recovery_codes_encrypted', `ALTER TABLE users ADD COLUMN totp_recovery_codes_encrypted TEXT;`],
  ];
  for (const [col, sqlStmt] of additiveUserMigrations) {
    if (!existingUserCols.has(col)) {
      sqlite.exec(sqlStmt);
    }
  }

  // Safe additive migrations for monitors (extended protocol configs & monitor groups)
  const monCols = sqlite
    .prepare(`PRAGMA table_info(monitors)`)
    .all() as Array<{ name: string }>;
  const existingMonCols = new Set(monCols.map((c) => c.name));
  if (!existingMonCols.has('config_encrypted')) {
    sqlite.exec(`ALTER TABLE monitors ADD COLUMN config_encrypted TEXT;`);
  }
  if (!existingMonCols.has('group_id')) {
    sqlite.exec(
      `ALTER TABLE monitors ADD COLUMN group_id TEXT REFERENCES monitor_groups(id) ON DELETE SET NULL;`,
    );
  }
  sqlite.exec(`CREATE INDEX IF NOT EXISTS idx_monitors_group ON monitors(group_id);`);
}
