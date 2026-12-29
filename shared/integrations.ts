export type CalendarSource = { filename: string; base64: string } | { url: string };

export interface ImportedCalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  allDay: boolean;
  location?: string;
  transparent?: boolean;
}

export interface ImportedCalendar {
  events: ImportedCalendarEvent[];
  warnings: string[];
}

export interface CalendarImportPreview {
  id: string;
  semesterId: string;
  sourceRevision: number;
  sourceName: string;
  events: (ImportedCalendarEvent & { status: 'add' | 'saved' | 'changed' })[];
  warnings: string[];
}

export interface CalendarImportSelection {
  previewId: string;
  semesterId: string;
  sourceRevision: number;
  eventIds: string[];
  mode: 'display' | 'busy';
}

export interface CalendarImportReceipt {
  event: ImportedCalendarEvent;
  mode: CalendarImportSelection['mode'];
  commitmentId?: string;
}

export const lmsProviders = ['brightspace', 'canvas', 'blackboard', 'moodle'] as const;
export type LmsProvider = typeof lmsProviders[number];
export const lmsLabels: Record<LmsProvider, string> = {
  brightspace: 'D2L Brightspace', canvas: 'Canvas', blackboard: 'Blackboard', moodle: 'Moodle'
};

export interface LmsItem {
  id: string;
  title: string;
  link?: string;
  dueAt?: string;
  postedAt?: string;
  excerpt?: string;
  kind: 'assignment' | 'announcement' | 'material' | 'grade' | 'syllabus';
}

export interface LmsCourse {
  id: string;
  code?: string;
  name: string;
  items: LmsItem[];
}

export interface LmsScan {
  provider: LmsProvider;
  origin: string;
  courses: LmsCourse[];
  warnings: string[];
  account?: string;
  watch?: boolean;
}

export interface LmsPair {
  id: string;
  code: string;
  provider: LmsProvider;
  expiresAt: string;
}

export interface LmsMatch {
  id: string;
  title: string;
  dueDate: string | null;
}

export interface LmsReview {
  pairId: string;
  sourceRevision: number;
  provider: LmsProvider;
  origin: string;
  warnings: string[];
  courses: {
    id: string;
    name: string;
    code: string;
    suggestedCourseId?: string;
    alreadyLinked: boolean;
    items: (LmsItem & { dueDate?: string; matches: LmsMatch[]; saved: boolean })[];
  }[];
}

export interface LmsConfirmation {
  pairId: string;
  sourceRevision: number;
  selections: { id: string; courseId?: string; code?: string; items: { id: string; matchId?: string; changeDate?: boolean }[] }[];
}

export interface LmsWatchStatus {
  id: string;
  provider: 'canvas' | 'brightspace';
  origin: string;
  paused: boolean;
  checked?: string;
  reviewId?: string;
  issue?: 'sign-in' | 'different-account' | 'unavailable';
}

export interface IntegrationUpdate {
  id: string;
  courseId?: string;
  title: string;
  link?: string;
  postedAt?: string;
  excerpt?: string;
  kind?: 'announcement' | 'material' | 'email' | 'assignment' | 'grade' | 'syllabus';
  assessmentId?: string;
  dueDate?: string;
  provider: LmsProvider | 'gmail' | 'outlook-mail';
}

export interface LmsReceipt {
  id: string;
  courseId: string;
  assignments: Record<string, { id: string; sourceDueDate?: string }>;
}

export const oauthProviders = ['google-calendar', 'outlook-calendar', 'gmail', 'outlook-mail'] as const;
export type OAuthProvider = typeof oauthProviders[number];
export type ConnectedProvider = OAuthProvider | 'calendar-feed';
export const connectedLabels: Record<ConnectedProvider, string> = {
  'google-calendar': 'Google Calendar', 'outlook-calendar': 'Outlook Calendar',
  gmail: 'Gmail', 'outlook-mail': 'Outlook Mail', 'calendar-feed': 'Calendar feed'
};

export interface ConnectionSettings {
  targets: string[];
  courseIds: string[];
  senders: string[];
  paused: boolean;
}

export interface ConnectedSource extends ConnectionSettings {
  id: string;
  provider: ConnectedProvider;
  name: string;
  options: { id: string; name: string }[];
  state: 'setup' | 'ready' | 'reconnect' | 'unavailable';
  lastChecked?: string;
  pending: number;
  warning?: string;
}

export interface ConnectionSnapshot {
  configured: OAuthProvider[];
  sources: ConnectedSource[];
}

export interface MailReview {
  connectionId: string;
  revision: number;
  updates: IntegrationUpdate[];
}

export interface SelectedClassEmail {
  provider: 'gmail' | 'outlook-mail';
  revision: number;
  courseId?: string;
  subject: string;
  receivedDate: string;
  excerpt?: string;
  link?: string;
}
