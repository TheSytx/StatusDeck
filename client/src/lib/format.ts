import type {
  DateFormatOption,
  ShortDateFormatOption,
  TimeFormatOption,
  UptimeDecimals,
} from '@statusdeck/shared';

export function formatDuration(seconds: number | null | undefined): string {
  if (!seconds || seconds <= 0) return '0s';
  if (seconds < 60) return `${seconds}s`;
  const totalMinutes = Math.floor(seconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function formatRelativeTime(timestampMs: number | null | undefined): string {
  if (!timestampMs) return 'Never';
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function formatDateTime(timestampMs: number, locale = 'en'): string {
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(timestampMs));
}

export function formatDateShort(isoDate: string, locale = 'en'): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

/**
 * Single source of truth for uptime percentage formatting across Status Pages & Admin views.
 */
export function formatUptime(
  value: number | null | undefined,
  decimals: UptimeDecimals = 2,
  noDataLabel = 'No data',
): string {
  if (value === null || value === undefined || Number.isNaN(value)) return noDataLabel;
  return `${value.toFixed(decimals)}%`;
}

/**
 * Formats a date (timestamp ms or YYYY-MM-DD string) using Status Page long/short date tokens.
 */
export function formatCustomDate(
  input: number | string,
  format: DateFormatOption | ShortDateFormatOption = 'MMMM DD, YYYY',
  locale = 'en',
  useUtc = false,
): string {
  let date: Date;
  let forceUtc = useUtc;
  if (typeof input === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split('-').map(Number);
    date = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
    forceUtc = true;
  } else {
    date = new Date(input);
  }

  const loc = locale === 'tr' ? 'tr-TR' : 'en-US';
  const year = forceUtc ? date.getUTCFullYear() : date.getFullYear();
  const monthIdx = forceUtc ? date.getUTCMonth() : date.getMonth();
  const dayNum = forceUtc ? date.getUTCDate() : date.getDate();

  const yyyy = String(year);
  const mm = String(monthIdx + 1).padStart(2, '0');
  const dd = String(dayNum).padStart(2, '0');

  const tzOpts = forceUtc ? { timeZone: 'UTC' as const } : {};
  const monthLong = new Intl.DateTimeFormat(loc, { month: 'long', ...tzOpts }).format(date);
  const monthShort = new Intl.DateTimeFormat(loc, { month: 'short', ...tzOpts }).format(date);

  switch (format) {
    case 'MMMM DD, YYYY':
      return `${monthLong} ${dd}, ${yyyy}`;
    case 'DD MMMM YYYY':
      return `${dd} ${monthLong} ${yyyy}`;
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MMM DD, YYYY':
      return `${monthShort} ${dd}, ${yyyy}`;
    case 'DD MMM YYYY':
      return `${dd} ${monthShort} ${yyyy}`;
    case 'MMM DD':
      return `${monthShort} ${dd}`;
    case 'DD.MM.YYYY':
      return `${dd}.${mm}.${yyyy}`;
    default:
      return `${monthLong} ${dd}, ${yyyy}`;
  }
}

/**
 * Formats clock time according to Status Page 12h / 24h setting in the visitor's local timezone.
 */
export function formatCustomTime(
  timestampMs: number,
  timeFormat: TimeFormatOption = '12h',
  locale = 'en',
): string {
  const date = new Date(timestampMs);
  if (timeFormat === '24h') {
    return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      hourCycle: 'h23',
    }).format(date);
  }
  return new Intl.DateTimeFormat(locale === 'tr' ? 'tr-TR' : 'en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

/**
 * Combined date + time formatter for Public Status Page timelines, maintenance windows, and footers.
 * Always applies the status page's configured `dateFormat` + `timeFormat` unless `useShortDate`
 * is explicitly requested for compact axes/labels.
 */
export function formatPageDateTime(
  timestampMs: number,
  opts: {
    dateFormat?: DateFormatOption;
    shortDateFormat?: ShortDateFormatOption;
    timeFormat?: TimeFormatOption;
    locale?: string;
    useShortDate?: boolean;
  } = {},
): string {
  const locale = opts.locale ?? 'en';
  const dateStr = formatCustomDate(
    timestampMs,
    opts.useShortDate
      ? (opts.shortDateFormat ?? 'MMM DD, YYYY')
      : (opts.dateFormat ?? 'MMMM DD, YYYY'),
    locale,
    false,
  );
  const timeStr = formatCustomTime(timestampMs, opts.timeFormat ?? '12h', locale);
  return `${dateStr}, ${timeStr}`;
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

export interface TimezoneOption {
  value: string;
  label: string;
}

export const TIMEZONE_OPTIONS: TimezoneOption[] = [
  { value: 'UTC', label: '(UTC+00:00) UTC' },
  { value: 'Pacific/Honolulu', label: '(UTC-10:00) Pacific/Honolulu' },
  { value: 'America/Anchorage', label: '(UTC-09:00) America/Anchorage' },
  { value: 'America/Los_Angeles', label: '(UTC-08:00) America/Los_Angeles' },
  { value: 'America/Denver', label: '(UTC-07:00) America/Denver' },
  { value: 'America/Chicago', label: '(UTC-06:00) America/Chicago' },
  { value: 'America/New_York', label: '(UTC-05:00) America/New_York' },
  { value: 'America/Toronto', label: '(UTC-05:00) America/Toronto' },
  { value: 'America/Halifax', label: '(UTC-04:00) America/Halifax' },
  { value: 'America/Sao_Paulo', label: '(UTC-03:00) America/Sao_Paulo' },
  { value: 'America/Argentina/Buenos_Aires', label: '(UTC-03:00) America/Buenos_Aires' },
  { value: 'Atlantic/Azores', label: '(UTC-01:00) Atlantic/Azores' },
  { value: 'Europe/London', label: '(UTC+00:00) Europe/London' },
  { value: 'Europe/Dublin', label: '(UTC+00:00) Europe/Dublin' },
  { value: 'Europe/Lisbon', label: '(UTC+00:00) Europe/Lisbon' },
  { value: 'Europe/Paris', label: '(UTC+01:00) Europe/Paris' },
  { value: 'Europe/Berlin', label: '(UTC+01:00) Europe/Berlin' },
  { value: 'Europe/Amsterdam', label: '(UTC+01:00) Europe/Amsterdam' },
  { value: 'Europe/Madrid', label: '(UTC+01:00) Europe/Madrid' },
  { value: 'Europe/Rome', label: '(UTC+01:00) Europe/Rome' },
  { value: 'Europe/Zurich', label: '(UTC+01:00) Europe/Zurich' },
  { value: 'Europe/Stockholm', label: '(UTC+01:00) Europe/Stockholm' },
  { value: 'Europe/Warsaw', label: '(UTC+01:00) Europe/Warsaw' },
  { value: 'Europe/Athens', label: '(UTC+02:00) Europe/Athens' },
  { value: 'Europe/Bucharest', label: '(UTC+02:00) Europe/Bucharest' },
  { value: 'Europe/Helsinki', label: '(UTC+02:00) Europe/Helsinki' },
  { value: 'Europe/Kyiv', label: '(UTC+02:00) Europe/Kyiv' },
  { value: 'Africa/Cairo', label: '(UTC+02:00) Africa/Cairo' },
  { value: 'Africa/Johannesburg', label: '(UTC+02:00) Africa/Johannesburg' },
  { value: 'Asia/Jerusalem', label: '(UTC+02:00) Asia/Jerusalem' },
  { value: 'Europe/Istanbul', label: '(UTC+03:00) Europe/Istanbul' },
  { value: 'Europe/Moscow', label: '(UTC+03:00) Europe/Moscow' },
  { value: 'Asia/Riyadh', label: '(UTC+03:00) Asia/Riyadh' },
  { value: 'Asia/Dubai', label: '(UTC+04:00) Asia/Dubai' },
  { value: 'Asia/Baku', label: '(UTC+04:00) Asia/Baku' },
  { value: 'Asia/Karachi', label: '(UTC+05:00) Asia/Karachi' },
  { value: 'Asia/Kolkata', label: '(UTC+05:30) Asia/Kolkata' },
  { value: 'Asia/Dhaka', label: '(UTC+06:00) Asia/Dhaka' },
  { value: 'Asia/Bangkok', label: '(UTC+07:00) Asia/Bangkok' },
  { value: 'Asia/Jakarta', label: '(UTC+07:00) Asia/Jakarta' },
  { value: 'Asia/Singapore', label: '(UTC+08:00) Asia/Singapore' },
  { value: 'Asia/Hong_Kong', label: '(UTC+08:00) Asia/Hong_Kong' },
  { value: 'Asia/Shanghai', label: '(UTC+08:00) Asia/Shanghai' },
  { value: 'Asia/Taipei', label: '(UTC+08:00) Asia/Taipei' },
  { value: 'Australia/Perth', label: '(UTC+08:00) Australia/Perth' },
  { value: 'Asia/Seoul', label: '(UTC+09:00) Asia/Seoul' },
  { value: 'Asia/Tokyo', label: '(UTC+09:00) Asia/Tokyo' },
  { value: 'Australia/Sydney', label: '(UTC+10:00) Australia/Sydney' },
  { value: 'Australia/Melbourne', label: '(UTC+10:00) Australia/Melbourne' },
  { value: 'Pacific/Auckland', label: '(UTC+12:00) Pacific/Auckland' },
];
