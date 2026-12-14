export const VIEWING_STATUSES = [
  'requested',
  'confirmed',
  'rescheduled',
  'completed',
  'cancelled',
  'no_show',
] as const;

export type ViewingStatus = (typeof VIEWING_STATUSES)[number];

export const ACTIVE_VIEWING_STATUSES: readonly ViewingStatus[] = [
  'requested',
  'confirmed',
  'rescheduled',
];

export interface ViewingRow {
  id: string;
  account_id: string;
  property_id: string;
  contact_id: string;
  agent_id: string | null;
  scheduled_at: string;
  duration_min: number;
  status: ViewingStatus;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ViewingReminderRow {
  id: string;
  account_id: string;
  viewing_id: string;
  minutes_before: number;
  due_at: string;
  status: 'pending' | 'processing' | 'sent' | 'failed' | 'cancelled' | 'skipped';
  attempts: number;
  last_error: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}
