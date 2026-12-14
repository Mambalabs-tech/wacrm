import type { AnalyticsRange, AnalyticsRangeKey } from './types';

const TZ = 'Africa/Nairobi';

export function resolveAnalyticsRange(key: string | null, start?: string | null, end?: string | null): AnalyticsRange {
  const tz = TZ;
  const now = new Date();
  const endDate = end ? new Date(end) : now;
  const safeEnd = Number.isNaN(endDate.getTime()) ? now : endDate;

  let startDate: Date;
  const k = (key as AnalyticsRangeKey) || '30d';
  switch (k) {
    case 'today': {
      // approximate "today" in Nairobi by using UTC offset +3; for filtering we use start of day in UTC-3 approximation
      // simpler: last 24h from midnight Nairobi = subtract hours to get UTC midnight+? We'll compute using locale string.
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year:'numeric', month:'2-digit', day:'2-digit' }).formatToParts(safeEnd);
      const y = parts.find(p=>p.type==='year')?.value ?? '2026';
      const m = parts.find(p=>p.type==='month')?.value ?? '01';
      const d = parts.find(p=>p.type==='day')?.value ?? '01';
      // Nairobi is UTC+3, no DST
      startDate = new Date(`${y}-${m}-${d}T00:00:00+03:00`);
      const endOfDay = new Date(`${y}-${m}-${d}T23:59:59.999+03:00`);
      return { key: 'today', start: startDate.toISOString(), end: endOfDay.toISOString(), tz };
    }
    case '7d':
      startDate = new Date(safeEnd.getTime() - 7 * 24 * 3600 * 1000); break;
    case '90d':
      startDate = new Date(safeEnd.getTime() - 90 * 24 * 3600 * 1000); break;
    case 'year': {
      const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year:'numeric' }).formatToParts(safeEnd);
      const y = parts.find(p=>p.type==='year')?.value ?? String(safeEnd.getUTCFullYear());
      startDate = new Date(`${y}-01-01T00:00:00+03:00`);
      return { key: 'year', start: startDate.toISOString(), end: safeEnd.toISOString(), tz };
    }
    case 'custom': {
      const s = start ? new Date(start) : new Date(safeEnd.getTime() - 30 * 24 * 3600 * 1000);
      startDate = Number.isNaN(s.getTime()) ? new Date(safeEnd.getTime() - 30 * 24 * 3600 * 1000) : s;
      return { key: 'custom', start: startDate.toISOString(), end: safeEnd.toISOString(), tz };
    }
    case '30d':
    default:
      startDate = new Date(safeEnd.getTime() - 30 * 24 * 3600 * 1000);
  }
  return { key: (['7d','30d','90d'].includes(k) ? k : '30d') as AnalyticsRangeKey, start: startDate.toISOString(), end: safeEnd.toISOString(), tz };
}
