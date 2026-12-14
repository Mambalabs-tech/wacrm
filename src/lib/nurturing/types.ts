export const LEAD_STATUSES = ['new','contacted','qualified','interested','viewing_scheduled','negotiating','converted','lost','inactive'] as const;
export type LeadStatus = typeof LEAD_STATUSES[number];

export const FOLLOW_UP_KINDS = ['new_enquiry','interested','after_viewing','inactive','viewing_reminder','manual','property_match'] as const;
export type FollowUpKind = typeof FOLLOW_UP_KINDS[number];

export const FOLLOW_UP_STATUSES = ['pending','processing','sent','completed','cancelled','failed','skipped'] as const;
export type FollowUpStatus = typeof FOLLOW_UP_STATUSES[number];
