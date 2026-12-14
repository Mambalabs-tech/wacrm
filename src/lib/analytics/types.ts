export type AnalyticsRangeKey = 'today' | '7d' | '30d' | '90d' | 'year' | 'custom';

export interface AnalyticsRange {
  key: AnalyticsRangeKey;
  start: string;
  end: string;
  tz: string;
}
