import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { calendarDay } from '../../../shared/academicCalendar';
import { instant } from '../../../shared/calendarTime';
import type { ConnectedSource, ImportedCalendar, IntegrationUpdate } from '../../../shared/integrations';
import type { ApplicationServices } from '../../../shared/services';
import type { StudentContext } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import type { Store } from '../../core/store';
import { calendarUrl, fetchCalendar } from './calendarFeed';
import { calendarDigest, readCalendar } from './calendarIcs';
import { stageCalendarReview } from './calendarImport';
import { providerAccount, providerCalendar, providerMail } from './cloudSources';
import { configureConnectionSchema, confirmMailSchema, connectFeedSchema, connectionIdSchema,
  connectionSchema, connectOAuthSchema, selectedClassEmailSchema, syncConnectionsSchema } from './connectionSchemas';
import { readVault, removeVault, writeVault } from './connectionVault';
import { authorize, configuredProviders, consumeAuthorization, isMail, refreshAuthorization } from './oauth';

type Connection = z.infer<typeof connectionSchema>;
type Snapshot = {
  key: string; checked: number; successful?: string; state: ConnectedSource['state']; warning?: string;
  calendar?: ImportedCalendar; mail?: IntegrationUpdate[];
};
interface Registry {
  connections: Map<string, Connection>;
  snapshots: Map<string, Snapshot>;
  pending: Map<string, Promise<void>>;
  queue: Promise<unknown>;
}
const registries = new Map<string, Promise<Registry>>();
const refreshInterval = 15 * 60_000;
const setup = (source: Connection) => source.provider === 'calendar-feed' || source.targets.length > 0 || source.courseIds.length > 0 || source.senders.length > 0;
const windowKey = (state: StudentContext) => JSON.stringify([state.semester.start, state.semester.end, state.profile.timezone, state.today]);

async function registry(store: Store) {
  const path = store.uploadDirectory;
  let entry = registries.get(path);
  if (!entry) {
    entry = readVault(path).then(values => {
      const connections = new Map<string, Connection>();
      for (const value of values) {
        const parsed = connectionSchema.safeParse(value);
        if (parsed.success) connections.set(parsed.data.id, parsed.data);
      }
      return { connections, snapshots: new Map(), pending: new Map(), queue: Promise.resolve() };
    }).catch(error => {
      registries.delete(path);
      throw new ServiceError('CONNECTION_STORAGE', error instanceof Error
        ? 'Motion could not unlock local integration credentials for this Windows account.'
        : 'Motion could not open local integration credentials.');
    });
    registries.set(path, entry);
  }
  return entry;
}

function serialize<T>(state: Registry, work: () => Promise<T>) {
  const result = state.queue.then(work);
  state.queue = result.catch(() => undefined);
  return result;
}

async function save(storage: string, state: Registry, value: Connection) {
  await writeVault(storage, value.id, value);
  state.connections.set(value.id, value);
}

function current(state: Registry, term: StudentContext, id: string) {
  const item = state.connections.get(id);
  if (!item || item.semesterId !== term.semester.id) throw new ServiceError('NOT_FOUND', 'Connected source not found for this semester.');
  return item;
}

function snapshot(store: Registry, term: StudentContext, id: string) {
  const existing = store.snapshots.get(id);
  return existing?.key === windowKey(term) ? existing : undefined;
}

export async function finishProviderConnection(store: Store, host: string | undefined, state: unknown, code: unknown) {
  const grant = await consumeAuthorization(store.uploadDirectory, host, state, code);
  store.scope(grant.semesterId).read();
  const account = await providerAccount(grant.provider, grant.token.access);
  const reg = await registry(store);
  await serialize(reg, async () => {
    const term = store.scope(grant.semesterId).read();
    const previous = grant.replaceId ? current(reg, term, grant.replaceId) :
      [...reg.connections.values()].find(item => item.provider === grant.provider && item.semesterId === grant.semesterId && item.identity === account.identity);
    if (previous && previous.identity !== account.identity) throw new ServiceError('RECONNECT', 'Choose the same account when reconnecting.');
    const value: Connection = {
      ...account, id: previous?.id ?? randomUUID(), semesterId: term.semester.id, provider: grant.provider, token: grant.token,
      targets: previous?.targets.filter(id => account.options.some(option => option.id === id)) ?? [],
      courseIds: previous?.courseIds ?? [], senders: previous?.senders ?? [], paused: previous?.paused ?? false
    };
    await save(store.uploadDirectory, reg, value);
    reg.snapshots.delete(value.id);
  });
}

function sync(store: Store, reg: Registry, term: StudentContext, connection: Connection) {
  const pending = reg.pending.get(connection.id);
  if (pending) return pending;
  const task = (async () => {
    const checked = Date.now(), key = windowKey(term);
    const old = snapshot(reg, term, connection.id);
    let retained = connection;
    let result: Snapshot;
    try {
      if (connection.provider === 'calendar-feed' && connection.feedUrl) {
        const feed = await fetchCalendar(connection.feedUrl);
        result = { key, checked, state: 'ready', successful: new Date().toISOString(),
          calendar: readCalendar(feed.text, calendarDigest(feed.url), term.semester, term.profile.timezone) };
      } else {
        if (connection.provider === 'calendar-feed' || !connection.token) throw new ServiceError('RECONNECT', 'This connection needs to be set up again.');
        const token = await refreshAuthorization(connection.provider, connection.token);
        if (token !== connection.token) {
          retained = await serialize(reg, async () => {
            if (reg.connections.get(connection.id) !== connection) throw new ServiceError('STALE', 'This connection has changed.');
            const value = { ...connection, token };
            await save(store.uploadDirectory, reg, value);
            return value;
          });
        }
        switch (connection.provider) {
          case 'gmail':
          case 'outlook-mail':
            result = { key, checked, state: 'ready', successful: new Date().toISOString(),
              mail: await providerMail(connection.provider, connection.identity, token.access, connection, term) };
            break;
          default:
            result = { key, checked, state: 'ready', successful: new Date().toISOString(),
              calendar: await providerCalendar(connection.provider, connection.identity, token.access, connection, term) };
        }
      }
    } catch (failure) {
      const reconnect = failure instanceof ServiceError && failure.code === 'RECONNECT';
      result = { ...old, key, checked, state: reconnect ? 'reconnect' : 'unavailable',
        warning: failure instanceof ServiceError ? failure.message : 'Could not check the provider. Try Sync now later.' };
    }
    if (reg.connections.get(connection.id) === retained) reg.snapshots.set(connection.id, result);
  })();
  reg.pending.set(connection.id, task);
  void task.finally(() => { reg.pending.delete(connection.id); });
  return task;
}

type Methods = 'listConnections' | 'connectOAuth' | 'connectCalendarFeed' | 'configureConnection' | 'disconnectConnection'
  | 'syncConnection' | 'syncConnections' | 'reviewConnectedCalendar' | 'reviewConnectedMail' | 'confirmConnectedMail' | 'saveSelectedClassEmail';

export function connectionServices(store: Store): Pick<ApplicationServices, Methods> {
  return {
    async listConnections() {
      const term = store.read(), reg = await registry(store);
      const sources: ConnectedSource[] = [...reg.connections.values()].filter(item => item.semesterId === term.semester.id).map(item => {
        const review = snapshot(reg, term, item.id);
        const mailIds = new Set((term.integrationUpdates ?? []).map(update => update.id));
        const saved = new Map((term.calendarImports ?? []).map(receipt => [receipt.event.id, receipt.event]));
        return {
          id: item.id, provider: item.provider, name: item.name, options: item.options, targets: item.targets,
          courseIds: item.courseIds, senders: item.senders, paused: item.paused,
          state: review?.state ?? (setup(item) ? 'ready' : 'setup'), lastChecked: review?.successful,
          pending: review?.mail?.filter(update => !mailIds.has(update.id)).length ??
            review?.calendar?.events.filter(event => JSON.stringify(saved.get(event.id)) !== JSON.stringify(event)).length ?? 0,
          warning: review?.warning
        };
      });
      return { configured: configuredProviders(), sources };
    },
    async connectOAuth(raw) {
      const input = connectOAuthSchema.parse(raw);
      const term = store.read();
      if (input.replaceId) {
        const existing = current(await registry(store), term, input.replaceId);
        if (existing.provider !== input.provider) throw new ServiceError('INVALID_INPUT', 'Reconnect using the original provider.');
      }
      return { url: authorize(input.provider, { semesterId: term.semester.id, storeKey: store.uploadDirectory, replaceId: input.replaceId }) };
    },
    async connectCalendarFeed(raw) {
      const { url } = connectFeedSchema.parse(raw);
      const initial = calendarUrl(url);
      const term = store.read();
      const reg = await registry(store);
      const identity = calendarDigest(initial.href);
      const value = await serialize(reg, async () => {
        const previous = [...reg.connections.values()].find(item => item.provider === 'calendar-feed' && item.identity === identity && item.semesterId === term.semester.id);
        if (previous) return previous;
        const source: Connection = { id: randomUUID(), provider: 'calendar-feed', semesterId: term.semester.id,
          feedUrl: initial.href, identity, name: initial.hostname, targets: [], courseIds: [], senders: [], options: [], paused: false };
        await save(store.uploadDirectory, reg, source);
        return source;
      });
      await sync(store, reg, term, value);
      return { id: value.id };
    },
    async configureConnection(raw) {
      const { id, ...preferences } = configureConnectionSchema.parse(raw);
      const term = store.read(), reg = await registry(store);
      await serialize(reg, async () => {
        const source = current(reg, term, id);
        if (preferences.targets.some(id => !source.options.some(option => option.id === id)) ||
            preferences.courseIds.some(id => !term.courses.some(course => course.id === id))) {
          throw new ServiceError('INVALID_INPUT', 'Choose courses and calendars available on this connection.');
        }
        const value = { ...source, ...preferences };
        await save(store.uploadDirectory, reg, value);
        if (JSON.stringify([source.targets, source.courseIds, source.senders]) !== JSON.stringify([value.targets, value.courseIds, value.senders])) {
          reg.snapshots.delete(id);
        }
      });
    },
    async disconnectConnection(raw) {
      const { id } = connectionIdSchema.parse(raw);
      const term = store.read(), reg = await registry(store);
      await serialize(reg, async () => {
        current(reg, term, id);
        await removeVault(store.uploadDirectory, id);
        reg.connections.delete(id);
        reg.snapshots.delete(id);
      });
      return { disconnected: true };
    },
    async syncConnection(raw) {
      const { id } = connectionIdSchema.parse(raw);
      const term = store.read(), reg = await registry(store);
      const source = current(reg, term, id);
      if (!setup(source)) throw new ServiceError('INVALID_INPUT', 'Select calendars or class email filters first.');
      await sync(store, reg, term, source);
    },
    async syncConnections(raw) {
      syncConnectionsSchema.parse(raw);
      const term = store.read();
      const reg = await registry(store);
      const eligible = [...reg.connections.values()].filter(source => source.semesterId === term.semester.id && !source.paused && setup(source) &&
        term.integrationsActivated?.includes(source.id))
        .filter(source => {
          const review = snapshot(reg, term, source.id);
          return !review || review.state !== 'reconnect' && Date.now() - review.checked >= refreshInterval;
        }).slice(0, 3);
      await Promise.all(eligible.map(source => sync(store, reg, term, source)));
    },
    async reviewConnectedCalendar(raw) {
      const { id } = connectionIdSchema.parse(raw);
      const term = store.read(), reg = await registry(store), source = current(reg, term, id);
      const review = snapshot(reg, term, id);
      if (!review?.calendar) throw new ServiceError('INVALID_INPUT', 'Sync this calendar before reviewing changes.');
      return stageCalendarReview(store, term, source.name, review.calendar, id);
    },
    async reviewConnectedMail(raw) {
      const { id } = connectionIdSchema.parse(raw);
      const term = store.read(), reg = await registry(store);
      const source = current(reg, term, id);
      const review = snapshot(reg, term, id);
      if (!isMail(source.provider) || !review?.mail) throw new ServiceError('INVALID_INPUT', 'Sync this inbox before reviewing updates.');
      const seen = new Set((term.integrationUpdates ?? []).map(update => update.id));
      return { connectionId: id, revision: term.revision, updates: review.mail.filter(update => !seen.has(update.id)) };
    },
    async confirmConnectedMail(raw) {
      const input = confirmMailSchema.parse(raw);
      const term = store.read(), reg = await registry(store);
      current(reg, term, input.connectionId);
      const available = new Map(snapshot(reg, term, input.connectionId)?.mail?.map(item => [item.id, item]) ?? []);
      const updates = input.updateIds.map(id => {
        const match = available.get(id);
        if (!match) throw new ServiceError('STALE', 'Review the latest class updates before saving.');
        return match;
      });
      return store.scope(term.semester.id).mutate(state => {
        if (state.revision !== input.revision) throw new ServiceError('STALE', 'The semester changed. Review the current inbox updates before saving.');
        const old = new Map((state.integrationUpdates ?? []).map(item => [item.id, item]));
        for (const item of updates) old.set(item.id, item);
        state.integrationUpdates = [...old.values()];
        if (!state.integrationsActivated?.includes(input.connectionId)) (state.integrationsActivated ??= []).push(input.connectionId);
        return { saved: updates.length };
      });
    },
    async saveSelectedClassEmail(raw) {
      const input = selectedClassEmailSchema.parse(raw);
      const link = input.link ? new URL(input.link) : undefined;
      const mailHosts = input.provider === 'gmail' ? ['mail.google.com'] : ['outlook.office.com', 'outlook.office365.com', 'outlook.live.com'];
      if (link && (link.protocol !== 'https:' || link.port || link.username || link.password || !mailHosts.includes(link.hostname))) {
        throw new ServiceError('INVALID_INPUT', 'Use an HTTPS link from the selected mail provider.');
      }
      return store.mutate(term => {
        if (term.revision !== input.revision) throw new ServiceError('STALE', 'The semester changed. Review the email before saving.');
        if (input.receivedDate < calendarDay(term.semester.start, -7) || input.receivedDate > term.semester.end) {
          throw new ServiceError('INVALID_INPUT', 'Choose a received date in the active semester or its welcome week.');
        }
        if (input.courseId && !term.courses.some(course => course.id === input.courseId)) {
          throw new ServiceError('INVALID_INPUT', 'Choose a course from the active semester.');
        }
        const id = calendarDigest(input.provider, 'manual', input.link ?? JSON.stringify([input.courseId, input.receivedDate, input.subject]));
        const updates = term.integrationUpdates ??= [];
        if (updates.some(update => update.id === id || !!input.link && update.link === input.link)) return { saved:false };
        const postedAt = new Date(instant(input.receivedDate, 12 * 60, term.profile.timezone)).toISOString();
        updates.push({ id, courseId:input.courseId, title:input.subject, postedAt, excerpt:input.excerpt, link:link?.href, provider:input.provider, kind:'email' });
        return { saved:true };
      });
    }
  };
}
