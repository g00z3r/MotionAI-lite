import { calendarDay } from '../../../shared/academicCalendar';
import { instant, localParts, overlapsLocalDates } from '../../../shared/calendarTime';
import type { ConnectionSettings, ImportedCalendar, ImportedCalendarEvent, IntegrationUpdate, OAuthProvider } from '../../../shared/integrations';
import type { StudentContext } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import { calendarDigest, calendarImportLimit } from './calendarIcs';
import { isGoogle, isMail } from './oauth';

const googleCalendar = 'https://www.googleapis.com/calendar/v3';
const gmail = 'https://gmail.googleapis.com/gmail/v1/users/me';
const graph = 'https://graph.microsoft.com/v1.0';
const trustedApi = new Set(['www.googleapis.com', 'gmail.googleapis.com', 'graph.microsoft.com']);
const basic = (value: unknown, max = 200) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';

async function providerGet<T>(path: string, token: string): Promise<T> {
  const url = new URL(path);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !trustedApi.has(url.hostname)) {
    throw new ServiceError('PROVIDER_UNAVAILABLE', 'The provider returned a link outside its API.');
  }
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.timezone="UTC", IdType="ImmutableId"' },
    redirect: 'error', signal: AbortSignal.timeout(9000)
  });
  if (response.status === 401 || response.status === 403) throw new ServiceError('RECONNECT', 'Sign in again or check your organization’s consent settings.');
  if (!response.ok) throw new ServiceError('PROVIDER_UNAVAILABLE', 'The provider is temporarily unavailable. Try again later.');
  return await response.json() as T;
}

type CalendarTarget = { id: string; name: string };
export async function providerAccount(provider: OAuthProvider, token: string) {
  if (provider === 'gmail') {
    const profile = await providerGet<{ emailAddress: string }>(gmail + '/profile', token);
    if (!profile.emailAddress) throw new ServiceError('RECONNECT', 'Gmail did not return an account.');
    return { identity: profile.emailAddress, name: profile.emailAddress, options: [] as CalendarTarget[] };
  }
  if (provider === 'google-calendar') {
    const data = await providerGet<{ items?: { id: string; summary: string; primary?: boolean }[]; nextPageToken?: string }>(
      googleCalendar + '/users/me/calendarList?maxResults=250', token);
    const account = data.items?.find(row => row.primary);
    if (!account?.id) throw new ServiceError('RECONNECT', 'Google did not return the primary calendar.');
    const options = (data.items ?? []).slice(0, 250).map(row => ({ id: row.id, name: basic(row.summary) || 'Calendar' }));
    return { identity: account.id, name: account.id, options };
  }
  const account = await providerGet<{ id: string; mail?: string; userPrincipalName?: string; displayName: string }>(
    graph + '/me?$select=id,mail,userPrincipalName,displayName', token);
  if (!account.id) throw new ServiceError('RECONNECT', 'Microsoft did not return an account.');
  const calendars = provider === 'outlook-calendar'
    ? await providerGet<{ value?: CalendarTarget[] }>(graph + '/me/calendars?$select=id,name&$top=100', token)
    : undefined;
  return {
    identity: account.id, name: account.mail || account.userPrincipalName || account.displayName,
    options: (calendars?.value ?? []).slice(0, 100).map(row => ({ id: row.id, name: basic(row.name) || 'Calendar' }))
  };
}

function eventTime(value: { date?: string; dateTime?: string } | undefined, zone: string, allDay: boolean) {
  if (allDay) {
    const date = value?.date || value?.dateTime?.slice(0, 10);
    if (!date || !/^\d{4}-\d\d-\d\d$/.test(date) || calendarDay(date, 0) !== date) return;
    return new Date(instant(date, 0, zone)).toISOString();
  }
  const stamp = value?.dateTime;
  if (!stamp) return;
  const milliseconds = Date.parse(/(?:z|[+-]\d\d:\d\d)$/i.test(stamp) ? stamp : stamp + 'Z');
  return Number.isFinite(milliseconds) ? new Date(milliseconds).toISOString() : undefined;
}

interface GoogleEvent {
  id: string; summary?: string; start?: { date?: string; dateTime?: string }; end?: { date?: string; dateTime?: string };
  recurringEventId?: string; originalStartTime?: { date?: string; dateTime?: string };
  location?: string; status?: string; transparency?: string;
}

interface GraphEvent {
  id: string; subject?: string; start?: { dateTime?: string }; end?: { dateTime?: string };
  isAllDay?: boolean; isCancelled?: boolean; location?: { displayName?: string }; showAs?: string;
}

function calendarEvent(row: GoogleEvent | GraphEvent, provider: OAuthProvider, scope: string, zone: string): ImportedCalendarEvent | undefined {
  const google = isGoogle(provider) ? row as GoogleEvent : undefined;
  const microsoft = isGoogle(provider) ? undefined : row as GraphEvent;
  if (!row.id || google?.status === 'cancelled' || microsoft?.isCancelled) return;
  const allDay = !!(google?.start?.date || microsoft?.isAllDay);
  const start = eventTime(row.start, zone, allDay);
  const end = eventTime(row.end, zone, allDay);
  if (!start || !end || end <= start) return;
  const instance = google?.recurringEventId ? google.originalStartTime?.date ?? google.originalStartTime?.dateTime : undefined;
  const location = basic(google?.location ?? microsoft?.location?.displayName, 300);
  return { id: calendarDigest(scope, google?.recurringEventId ?? row.id, instance ?? ''), title: basic(google?.summary ?? microsoft?.subject) || 'Calendar event',
    start, end, allDay, ...(location ? { location } : {}),
    ...(google?.transparency === 'transparent' || microsoft?.showAs === 'free' ? { transparent: true } : {}) };
}

export async function providerCalendar(provider: OAuthProvider, identity: string, token: string, settings: ConnectionSettings, state: StudentContext): Promise<ImportedCalendar> {
  if (isMail(provider)) throw new ServiceError('INVALID_INPUT', 'Choose a calendar connection.');
  const zone = state.profile.timezone;
  const min = new Date(instant(state.semester.start, 0, zone)).toISOString();
  const max = new Date(instant(calendarDay(state.semester.end, 1), 0, zone)).toISOString();
  const events = new Map<string, ImportedCalendarEvent>();
  const warnings = new Set<string>();
  for (const target of settings.targets) {
    const path = encodeURIComponent(target);
    const scope = calendarDigest(provider, identity, target);
    const add = (row: GoogleEvent | GraphEvent) => {
      const event = calendarEvent(row, provider, scope, zone);
      if (event && overlapsLocalDates(event.start, event.end, state.semester.start, state.semester.end, zone)) events.set(event.id, event);
    };
    if (provider === 'google-calendar') {
      const parameters = new URLSearchParams({
        timeMin: min, timeMax: max, singleEvents: 'true', showDeleted: 'false', maxResults: '250', orderBy: 'startTime',
        fields: 'nextPageToken,items(id,summary,start,end,recurringEventId,originalStartTime,location,status,transparency)'
      });
      for (let page = 0; page < 4 && events.size <= calendarImportLimit; page++) {
        const data = await providerGet<{ items?: GoogleEvent[]; nextPageToken?: string }>(
          `${googleCalendar}/calendars/${path}/events?${parameters}`, token);
        for (const row of data.items ?? []) add(row);
        if (!data.nextPageToken) { parameters.delete('pageToken'); break; }
        parameters.set('pageToken', data.nextPageToken);
      }
      if (parameters.has('pageToken')) warnings.add('Some events are outside this review’s page limit. Choose fewer calendars or use an export.');
    } else {
      const params = new URLSearchParams({ startDateTime: min, endDateTime: max, '$top': '250',
        '$select': 'id,subject,start,end,isAllDay,isCancelled,location,showAs' });
      let url: string | undefined = `${graph}/me/calendars/${path}/calendarView?${params}`;
      for (let page = 0; url && page < 4 && events.size <= calendarImportLimit; page++) {
        const data: { value?: GraphEvent[]; '@odata.nextLink'?: string } = await providerGet(url, token);
        for (const row of data.value ?? []) add(row);
        url = data['@odata.nextLink'];
        if (url && new URL(url).hostname !== 'graph.microsoft.com') throw new ServiceError('PROVIDER_UNAVAILABLE', 'The calendar returned an unexpected page link.');
      }
      if (url) warnings.add('Some events are outside this review’s page limit. Choose fewer calendars or use an export.');
    }
    if (events.size > calendarImportLimit) {
      warnings.add('The 500-event review limit was reached. Choose fewer calendars or use an export.');
      break;
    }
  }
  return { events: [...events.values()].sort((a,b) => a.start.localeCompare(b.start)).slice(0, calendarImportLimit), warnings: [...warnings] };
}

type MailItem = { id: string; subject: string; excerpt?: string; sender?: string; postedAt: string; link?: string };
const compact = (value: string) => value.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');

export function classUpdates(provider: 'gmail' | 'outlook-mail', identity: string, messages: MailItem[], settings: ConnectionSettings, state: StudentContext) {
  const courses = state.courses.filter(course => settings.courseIds.includes(course.id));
  const end = state.today < state.semester.end ? state.today : state.semester.end;
  const from = [calendarDay(end, -30), calendarDay(state.semester.start, -7)].sort().at(-1)!;
  const updates: IntegrationUpdate[] = [];
  for (const item of messages) {
    const when = Date.parse(item.postedAt);
    if (!Number.isFinite(when) || !item.id || !item.subject) continue;
    const date = localParts(when, state.profile.timezone).date;
    if (date < from || date > end) continue;
    const subject = compact(item.subject);
    const matched = courses.filter(course => compact(course.code).length > 2 && subject.includes(compact(course.code)));
    const sender = item.sender?.toLowerCase().match(/[\w.+-]+@[\w.-]+/)?.[0];
    if (!matched.length && (!sender || !settings.senders.some(value => value.toLowerCase() === sender))) continue;
    updates.push({ id: calendarDigest(provider, identity, item.id), title: basic(item.subject), courseId: matched.length === 1 ? matched[0].id : undefined,
      excerpt: basic(item.excerpt, 420) || undefined, link: item.link, postedAt: new Date(when).toISOString(), provider, kind:'email' });
  }
  return updates;
}

export async function providerMail(provider: 'gmail' | 'outlook-mail', identity: string, token: string, settings: ConnectionSettings, state: StudentContext) {
  const codes = state.courses.filter(course => settings.courseIds.includes(course.id)).map(course => course.code).slice(0, 12);
  const senders = settings.senders.slice(0, 12);
  if (!codes.length && !senders.length) return [];
  const end = state.today < state.semester.end ? state.today : state.semester.end;
  const from = [calendarDay(end, -30), calendarDay(state.semester.start, -7)].sort().at(-1)!;
  const until = calendarDay(end, 1);
  if (provider === 'gmail') {
    const safeQuery = (value: string) => value.replace(/["{}\\]/g, ' ').trim();
    const courseTerms = codes.flatMap(code => [code, compact(code)]).map(value => `subject:"${safeQuery(value)}"`);
    const terms = [...courseTerms, ...senders.map(value => 'from:' + value)];
    const after = Math.floor(instant(from, 0, state.profile.timezone) / 1000);
    const before = Math.floor(instant(until, 0, state.profile.timezone) / 1000);
    const params = new URLSearchParams({ q: `in:inbox after:${after} before:${before} {${terms.join(' ')}}`, maxResults: '30' });
    const list = await providerGet<{ messages?: { id: string }[] }>(gmail + '/messages?' + params, token);
    const rows: MailItem[] = [];
    const candidates = list.messages ?? [];
    for (let index = 0; index < candidates.length && index < 30; index += 5) {
      const items = await Promise.all(candidates.slice(index, index + 5).map(async message => {
        const item = await providerGet<{ id: string; internalDate: string; snippet?: string; payload?: { headers?: { name: string; value: string }[] } }>(
          `${gmail}/messages/${encodeURIComponent(message.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From`, token);
        const header = (name: string) => item.payload?.headers?.find(row => row.name.toLowerCase() === name)?.value;
        const date = Number(item.internalDate);
        if (!Number.isFinite(date) || Math.abs(date) > 8.64e15) return;
        return { id: item.id, subject: header('subject') ?? '', sender: header('from'), postedAt: new Date(date).toISOString(),
          excerpt: item.snippet, link: `https://mail.google.com/mail/?authuser=${encodeURIComponent(identity)}#all/${encodeURIComponent(item.id)}` };
      }));
      for (const item of items) if (item) rows.push(item);
    }
    return classUpdates(provider, identity, rows, settings, state);
  }
  const escape = (value: string) => value.replace(/'/g, "''");
  const matches = [...codes.flatMap(value => [value, compact(value)]).map(value => `contains(subject,'${escape(value)}')`),
    ...senders.map(value => `from/emailAddress/address eq '${escape(value)}'`)].join(' or ');
  const min = new Date(instant(from, 0, state.profile.timezone)).toISOString();
  const max = new Date(instant(until, 0, state.profile.timezone)).toISOString();
  const params = new URLSearchParams({
    '$filter': `receivedDateTime ge ${min} and receivedDateTime lt ${max} and (${matches})`,
    '$select': 'id,subject,bodyPreview,from,receivedDateTime,webLink', '$top': '30'
  });
  const data = await providerGet<{ value?: { id: string; subject: string; bodyPreview?: string; from?: { emailAddress?: { address?: string } };
    receivedDateTime: string; webLink?: string }[] }>(graph + '/me/mailFolders/inbox/messages?' + params, token);
  const rows = (data.value ?? []).map(item => ({
    id: item.id, subject: item.subject, excerpt: item.bodyPreview, postedAt: item.receivedDateTime,
    sender: item.from?.emailAddress?.address,
    link: item.webLink?.match(/^https:\/\/outlook\.(?:office\.com|office365\.com|live\.com)\//i) ? item.webLink : undefined
  }));
  return classUpdates(provider, identity, rows, settings, state);
}
