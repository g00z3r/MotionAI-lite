import { randomBytes, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { z } from 'zod';
import { calendarDay } from '../../../shared/academicCalendar';
import { localParts } from '../../../shared/calendarTime';
import { resolveClock } from '../../../shared/clock';
import { courseIdentityMatches, importedCourseCode } from '../../../shared/courseIdentity';
import type { LmsCourse, LmsItem, LmsProvider, LmsReview, LmsScan, LmsWatchStatus } from '../../../shared/integrations';
import type { ApplicationServices } from '../../../shared/services';
import { defaultCourseStudyMinutes, nextCourseColor } from '../../../shared/studyWorkload';
import { academicTitleKey } from '../../../shared/syllabusReview';
import type { StudentContext } from '../../../shared/types';
import { ServiceError } from '../../core/errors';
import type { Store } from '../../core/store';
import { previewAfterEdit } from '../academic/services';
import { calendarDigest } from './calendarIcs';
import { readVault, removeVault, writeVault } from './connectionVault';
import { beginLmsSchema, confirmLmsSchema, lmsScanSchema, reviewLmsSchema, updateLmsWatchSchema } from './lmsSchemas';

interface Pairing {
  id: string;
  token: string;
  storeKey: string;
  semesterId: string;
  provider: LmsProvider;
  expires: number;
  extension?: string;
  scan?: LmsScan;
  watchId?: string;
}

const pairs = new Map<string, Pairing>();
interface Watch {
  id: string; token: string; storeKey: string; semesterId: string; extension: string;
  provider: LmsWatchStatus['provider']; origin: string; account: string; courses: string[];
  armed: boolean; paused: boolean; next: number; created: number; checked?: string; reviewId?: string;
  issue?: LmsWatchStatus['issue'];
}
const watches = new Map<string, Watch>();
const expireAfter = 20 * 60_000;
const clean = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
const courseKey = (scan: LmsScan, id: string) => calendarDigest(scan.provider, scan.origin, scan.account ?? '', id);
const itemKey = (item: LmsItem) => calendarDigest(item.kind, item.id);
const dateInTerm = (date: string, state: StudentContext) => date >= state.semester.start && date <= state.semester.end;
const vaultLocation = (store: Store) => join(store.uploadDirectory, 'lms');
const savedWatch = z.object({
  id: z.uuid(), token: z.string().regex(/^[A-Za-z\d_-]{32}$/), semesterId: z.string(),
  extension: z.string().regex(/^(?:motion-desktop|chrome-extension:\/\/[a-p]{32})$/),
  provider: z.enum(['canvas', 'brightspace']), origin: z.url({ protocol: /^https$/ }), account: z.string(),
  courses: z.array(z.string()).min(1).max(18), paused: z.boolean(), created: z.number(), checked: z.string().optional()
});

export async function restoreLmsWatches(store: Store) {
  for (const value of await readVault(vaultLocation(store))) {
    const result = savedWatch.safeParse(value);
    if (result.success) watches.set(result.data.id, { ...result.data, storeKey: store.uploadDirectory, armed: true, next: 0 });
  }
}

function persistWatch(store: Store, watch: Watch) {
  return writeVault(vaultLocation(store), watch.id, savedWatch.parse(watch));
}

function forPair(store: Store, id: string) {
  const pair = pairs.get(id);
  if (!pair || pair.expires <= Date.now() || pair.storeKey !== store.uploadDirectory) {
    throw new ServiceError('STALE', 'This browser link expired. Start a new LMS import.');
  }
  return pair;
}

function forExtension(store: Store, header: string | undefined, origin: string | undefined) {
  const token = header?.match(/^Bearer ([A-Za-z0-9_-]{32})$/)?.[1];
  const pair = token && [...pairs.values()].find(value => value.token === token);
  if (!pair || !origin || !(origin === 'motion-desktop' || /^chrome-extension:\/\/[a-p]{32}$/.test(origin)) ||
    pair.expires <= Date.now() || store.uploadDirectory !== pair.storeKey ||
    (pair.extension && pair.extension !== origin) || pair.scan) {
    throw new ServiceError('INVALID_INPUT', 'This browser link is invalid or has already been used. Start a new LMS import.');
  }
  store.scope(pair.semesterId).read();
  pair.extension = origin;
  return pair;
}

export function lmsBrowserSession(store: Store, authorization?: string, origin?: string) {
  const pair = forExtension(store, authorization, origin);
  const state = store.scope(pair.semesterId).read();
  return browserTerm(pair.provider, state);
}

function browserTerm(provider: LmsProvider, state: StudentContext) {
  const recent = calendarDay(state.today, -30);
  return {
    provider, semester: state.semester.label, start: state.semester.start, end: state.semester.end,
    today: state.today,
    recent: recent > state.semester.start ? recent : state.semester.start,
    timezone: state.profile.timezone
  };
}

export function stageLmsScan(store: Store, raw: unknown, authorization?: string, origin?: string) {
  const pair = forExtension(store, authorization, origin);
  const input = lmsScanSchema.parse(raw);
  if (input.provider !== pair.provider) throw new ServiceError('INVALID_INPUT', 'This browser link is for a different LMS.');
  pair.scan = normalizeScan(input, store.scope(pair.semesterId).read());
  if (input.watch && input.account && origin && (input.provider === 'canvas' || input.provider === 'brightspace')) {
    const id = randomUUID();
    const token = randomBytes(24).toString('base64url');
    for (const [expiredId, watch] of watches) if (!watch.armed && watch.created + expireAfter < Date.now()) watches.delete(expiredId);
    if (watches.size >= 32) watches.delete(watches.keys().next().value!);
    watches.set(id, { id, token, provider: input.provider, origin: input.origin, account: input.account,
      semesterId: pair.semesterId, storeKey: pair.storeKey, extension: origin,
      courses: [], paused: false, armed: false, next: 0, created: Date.now() });
    pair.watchId = id;
    return { received: pair.scan.courses.length, watch: { id, token } };
  }
  return { received: pair.scan.courses.length };
}

function normalizeScan(input: LmsScan, state: StudentContext): LmsScan {
  let source: URL;
  try { source = new URL(input.origin); } catch { throw new ServiceError('INVALID_INPUT', 'Open the school’s HTTPS LMS site.'); }
  if (source.protocol !== 'https:' || source.origin !== input.origin) throw new ServiceError('INVALID_INPUT', 'Open the school’s HTTPS LMS site.');
  const recent = calendarDay(state.today, -30);
  const courses: LmsCourse[] = input.courses.map(course => ({
    id: course.id,
    name: clean(course.name),
    code: importedCourseCode(course.code, course.name),
    items: course.items.flatMap(item => {
      if (item.dueAt && !dateInTerm(localParts(Date.parse(item.dueAt), state.profile.timezone).date, state)) return [];
      if (item.kind === 'announcement' || item.kind === 'grade') {
        if (item.kind === 'grade' && input.provider !== 'brightspace') return [];
        const date = item.postedAt && localParts(Date.parse(item.postedAt), state.profile.timezone).date;
        if (!date || !dateInTerm(date, state) || date < recent) return [];
      }
      const link = item.link && new URL(item.link);
      const title = clean(item.title);
      return title ? [{ ...item, title, excerpt: item.excerpt ? clean(item.excerpt) : undefined,
        link: link && link.origin === source.origin && !link.username && !link.password ? link.href : undefined }] : [];
    })
  })).filter(course => course.name);
  if (!courses.length) throw new ServiceError('INVALID_INPUT', 'The scan returned no readable courses.');
  return { ...input, courses, warnings: [...new Set(input.warnings.map(clean))] };
}

function getWatch(store: Store, authorization?: string, origin?: string) {
  const token = authorization?.match(/^Bearer ([A-Za-z0-9_-]{32})$/)?.[1];
  return token ? [...watches.values()].find(watch => watch.token === token && watch.extension === origin && watch.storeKey === store.uploadDirectory) : undefined;
}

export function quietLmsSession(store: Store, authorization?: string, origin?: string) {
  const watch = getWatch(store, authorization, origin);
  if (!watch || !watch.armed && watch.created + expireAfter < Date.now()) return { status: 'stop' };
  const now = Date.now();
  if (!watch.armed || watch.paused || watch.next > now || store.read().semester.id !== watch.semesterId) return { status: 'waiting' };
  watch.next = now + 15 * 60_000;
  return { status: 'ready', ...browserTerm(watch.provider, store.scope(watch.semesterId).read()),
    origin: watch.origin, account: watch.account, courseIds: watch.courses };
}

export function stageQuietLmsScan(store: Store, raw: unknown, authorization?: string, origin?: string) {
  const watch = getWatch(store, authorization, origin);
  if (!watch?.armed || watch.paused || store.read().semester.id !== watch.semesterId) {
    throw new ServiceError('STALE', 'This LMS connection is paused or the active semester changed.');
  }
  const state = store.scope(watch.semesterId).read();
  const input = lmsScanSchema.parse(raw);
  if (input.origin !== watch.origin || input.account !== watch.account || input.provider !== watch.provider ||
      input.courses.some(course => !watch.courses.includes(course.id))) {
    throw new ServiceError('INVALID_INPUT', 'This scan did not match the approved LMS account and classes.');
  }
  const scan = normalizeScan(input, state);
  const incomplete = scan.courses.length < watch.courses.length || scan.warnings.length > 0;
  watch.issue = incomplete ? 'unavailable' : undefined;
  if (!incomplete) watch.checked = new Date().toISOString();
  watch.next = Date.now() + 15 * 60_000;
  const pair: Pairing = { id: randomUUID(), token: '', storeKey: watch.storeKey, semesterId: watch.semesterId,
    provider: watch.provider, expires: Date.now() + 24 * 60 * 60_000, scan };
  const hasNewItems = buildReview(state, pair, scan).courses.some(course => course.items.some(item => !item.saved));
  const open = watch.reviewId && pairs.get(watch.reviewId);
  if (open && open.expires > Date.now()) return { received: scan.courses.length };
  if (watch.reviewId) pairs.delete(watch.reviewId);
  watch.reviewId = undefined;
  if (hasNewItems) {
    pairs.set(pair.id, pair);
    watch.reviewId = pair.id;
  }
  return { received: scan.courses.length };
}

const watchIssueSchema = z.object({ issue: z.enum(['sign-in', 'different-account', 'unavailable']) }).strict();
export function recordQuietLmsIssue(store: Store, raw: unknown, authorization?: string, origin?: string) {
  const watch = getWatch(store, authorization, origin);
  if (!watch?.armed || watch.paused || watch.semesterId !== store.read().semester.id) {
    throw new ServiceError('STALE', 'This school connection is paused or no longer active.');
  }
  watch.issue = watchIssueSchema.parse(raw).issue;
  return { recorded: true };
}

function buildReview(state: StudentContext, pair: Pairing, scan: LmsScan): LmsReview {
  return {
    pairId: pair.id, sourceRevision: state.revision, provider: scan.provider, origin: scan.origin, warnings: scan.warnings,
    courses: scan.courses.map(course => {
      const linked = state.lmsImports?.find(row => row.id === courseKey(scan, course.id));
      const matches = linked ? state.courses.filter(saved => saved.id === linked.courseId) : matchingCourses(state, course);
      const suggested = matches.length === 1 ? matches[0] : undefined;
      return { id: course.id, name: course.name, code: importedCourseCode(suggested?.code ?? course.code, course.name) ?? '',
        suggestedCourseId: suggested?.id, alreadyLinked: !!linked,
        items: course.items.map(item => {
          const ids = linked?.assignments[itemKey(item)];
          const dueDate = item.dueAt ? localParts(Date.parse(item.dueAt), state.profile.timezone).date : undefined;
          const titles = suggested && item.kind === 'assignment' ? matchingAssignments(state, suggested.id, item.title) : [];
          const previouslyLinked = ids && existingAssignment(state, ids.id);
          const candidate = previouslyLinked ? [previouslyLinked] : titles;
          return { ...item, dueDate, matches: candidate,
            saved: item.kind !== 'assignment' ? !!state.integrationUpdates?.some(update => update.id === updateKey(scan, course, item) &&
              update.title === item.title && update.excerpt === item.excerpt && update.postedAt === item.postedAt && update.dueDate === dueDate)
              : !!(previouslyLinked && ids.sourceDueDate === dueDate) };
        })
      };
    })
  };
}

function matchingCourses(state: StudentContext, course: Pick<LmsCourse, 'code' | 'name'>) {
  return courseIdentityMatches(course, state.courses.map(saved => ({ ...saved, crossListedCodes: saved.details?.crossListedCodes })));
}

function existingAssignment(state: StudentContext, id: string) {
  const saved = state.assessments.find(item => item.id === id) ?? state.academicActivities?.find(item => item.id === id && item.kind === 'assessment');
  return saved ? { id, title: saved.title, dueDate: saved.dueDate ?? null } : undefined;
}

function matchingAssignments(state: StudentContext, courseId: string, title: string) {
  return [...state.assessments, ...(state.academicActivities ?? []).filter(item => item.kind === 'assessment')]
    .filter(item => item.courseId === courseId && academicTitleKey(item.title) === academicTitleKey(title))
    .map(item => ({ id: item.id, title: item.title, dueDate: item.dueDate ?? null }));
}

const updateKey = (scan: LmsScan, course: LmsCourse, item: LmsItem) =>
  calendarDigest(courseKey(scan, course.id), itemKey(item));

export function lmsImportServices(store: Store): Pick<ApplicationServices,
  'beginLmsImport' | 'getLmsReview' | 'confirmLmsImport' | 'listLmsWatches' | 'updateLmsWatch'> {
  return {
    async listLmsWatches() {
      const active = store.read().semester.id;
      return [...watches.values()].filter(watch => watch.storeKey === store.uploadDirectory && watch.semesterId === active && watch.armed)
        .map(({ id, provider, origin, paused, checked, issue, reviewId }) => ({ id, provider, origin, paused, checked, issue,
          reviewId: reviewId && pairs.has(reviewId) ? reviewId : undefined }));
    },
    async updateLmsWatch(raw) {
      const input = updateLmsWatchSchema.parse(raw);
      const watch = watches.get(input.id);
      if (!watch || watch.storeKey !== store.uploadDirectory || watch.semesterId !== store.read().semester.id) {
        throw new ServiceError('NOT_FOUND', 'This background LMS sync is no longer connected.');
      }
      if (input.action === 'disconnect') {
        await removeVault(vaultLocation(store), watch.id);
        if (watch.reviewId) pairs.delete(watch.reviewId);
        watches.delete(watch.id);
      } else if (input.action === 'refresh') {
        if (watch.paused) throw new ServiceError('INVALID_INPUT', 'Resume this connection before syncing.');
        watch.next = 0;
      } else {
        const paused = input.action === 'pause';
        await persistWatch(store, { ...watch, paused });
        watch.paused = paused;
        if (!watch.paused) watch.next = 0;
      }
    },
    async beginLmsImport(raw) {
      const { provider } = beginLmsSchema.parse(raw);
      const now = Date.now();
      for (const [id, pair] of pairs) if (pair.expires <= now) pairs.delete(id);
      if (pairs.size >= 24) pairs.delete(pairs.keys().next().value!);
      const state = store.read();
      const pair: Pairing = {
        id: randomUUID(), token: randomBytes(24).toString('base64url'), provider,
        storeKey: store.uploadDirectory, semesterId: state.semester.id, expires: now + expireAfter
      };
      pairs.set(pair.id, pair);
      return { id: pair.id, code: pair.token, provider, expiresAt: new Date(pair.expires).toISOString() };
    },
    async getLmsReview(raw) {
      const input = reviewLmsSchema.parse(raw);
      const pair = forPair(store, input.pairId);
      const state = store.scope(pair.semesterId).read();
      return pair.scan ? buildReview(state, pair, pair.scan) : null;
    },
    async confirmLmsImport(raw) {
      const input = confirmLmsSchema.parse(raw);
      const pair = forPair(store, input.pairId);
      const scan = pair.scan;
      if (!scan) throw new ServiceError('INVALID_INPUT', 'Finish scanning the selected courses first.');
      const result = await store.scope(pair.semesterId).mutate(state => {
        if (state.revision !== input.sourceRevision) throw new ServiceError('STALE', 'The semester changed. Refresh the LMS review before saving.');
        const receipts = new Map((state.lmsImports ?? []).map(receipt => [receipt.id, receipt]));
        const updates = new Map((state.integrationUpdates ?? []).map(update => [update.id, update]));
        const assignmentUpdates: NonNullable<StudentContext['integrationUpdates']> = [];
        const syncedAt = resolveClock(state.profile.timezone, state.clock).nowIso;
        let courses = 0, assignments = 0, announcements = 0;
        for (const selected of input.selections) {
          const source = scan.courses.find(course => course.id === selected.id);
          if (!source) throw new ServiceError('INVALID_INPUT', 'Choose courses from the LMS review.');
          const key = courseKey(scan, source.id);
          const linked = receipts.get(key);
          if (linked && selected.courseId && linked.courseId !== selected.courseId) {
            throw new ServiceError('CONFLICT', 'This LMS course was already linked to another saved course.');
          }
          const chosenId = linked?.courseId ?? selected.courseId;
          let course = state.courses.find(row => row.id === chosenId);
          if (chosenId && !course) throw new ServiceError('STALE', 'The selected course is no longer in this semester.');
          if (!course) {
            const code = importedCourseCode(selected.code || source.code, source.name);
            if (!code) throw new ServiceError('INVALID_INPUT', `Enter a course code for ${source.name}.`);
            if (matchingCourses(state, { code, name: source.name }).length) {
              throw new ServiceError('CONFLICT', `Select the saved course for ${code} before proceeding.`);
            }
            course = { id: randomUUID(), code, name: source.name, color: nextCourseColor(state.courses.map(row => row.color)),
              difficulty: 3, confidence: 3, currentGrade: 0, targetGrade: 85 };
            state.courses.push(course);
            state.goals.push({ id: randomUUID(), courseId: course.id, targetGrade: course.targetGrade, weeklyMinutes: defaultCourseStudyMinutes });
            courses++;
          }
          const receipt = linked ?? { id: key, courseId: course.id, assignments: {} };
          receipts.set(key, receipt);
          for (const choice of selected.items) {
            const item = source.items.find(row => row.id === choice.id);
            if (!item) throw new ServiceError('INVALID_INPUT', 'Choose items from the selected LMS course.');
            if (item.kind !== 'assignment') {
              const id = updateKey(scan, source, item);
              const dueDate = item.dueAt ? localParts(Date.parse(item.dueAt), state.profile.timezone).date : undefined;
              const previous = updates.get(id);
              if (!updates.has(id)) announcements++;
              let assessmentId = previous?.assessmentId;
              if (item.kind === 'material' && dueDate && dueDate >= state.today && /^\s*(?:assigned\s+)?(?:read|readings?|required reading)\b/i.test(item.title) && !assessmentId) {
                const sameTitle = matchingAssignments(state, course.id, item.title);
                if (sameTitle.length === 1) assessmentId = sameTitle[0].id;
                if (sameTitle.length === 0) {
                  assessmentId = randomUUID();
                  (state.academicActivities ??= []).push({ id: assessmentId, courseId: course.id, kind: 'assessment',
                    title: item.title, dueDate, deadlineStatus: 'stated', confirmed: true, optional: false,
                    weightPercent: null, submission: item.link, workload: { activity: 'reading' } });
                  assignments++;
                }
              }
              updates.set(id, { id, courseId: course.id, title: item.title, link: item.link, postedAt: item.postedAt, excerpt: item.excerpt,
                provider: scan.provider, kind: item.kind, assessmentId, dueDate });
              continue;
            }
            const dueDate = item.dueAt ? localParts(Date.parse(item.dueAt), state.profile.timezone).date : undefined;
            const identity = itemKey(item);
            const prior = receipt.assignments[identity];
            if (prior && choice.matchId && prior.id !== choice.matchId) throw new ServiceError('CONFLICT', 'The assessment is already linked.');
            const matching = matchingAssignments(state, course.id, item.title);
            const matchId = prior?.id ?? choice.matchId;
            if (choice.matchId && !prior && !matching.some(row => row.id === choice.matchId)) {
              throw new ServiceError('INVALID_INPUT', 'Select one of the matching assessments.');
            }
            if (!matchId && matching.length) throw new ServiceError('CONFLICT', `Review the saved assessment for ${item.title}.`);
            const existing = state.assessments.find(row => row.id === matchId && row.courseId === course.id) ??
              state.academicActivities?.find(row => row.id === matchId && row.courseId === course.id && row.kind === 'assessment');
            if (matchId && !existing) throw new ServiceError('STALE', 'The linked assessment is no longer in this semester.');
            if (existing) {
              if (choice.changeDate && dueDate && dueDate !== existing.dueDate) {
                const assessed = 'gradePercent' in existing && existing.gradePercent !== null;
                const past = dueDate < state.today || !!existing.dueDate && existing.dueDate < state.today;
                const hasHistory = state.sessions.some(session => session.assessmentId === existing.id && (session.status !== 'planned' || session.date < state.today));
                if (assessed || past || hasHistory || existing.start || existing.end) {
                  throw new ServiceError('HISTORY_PROTECTED', `Review ${item.title} in Courses to preserve its saved timing and history.`);
                }
                existing.dueDate = dueDate;
                existing.deadlineStatus = 'stated';
                const id = updateKey(scan, source, item);
                assignmentUpdates.push({ id, courseId: course.id, title: item.title, link: item.link,
                  postedAt: syncedAt, excerpt: 'Due date updated to ' + dueDate,
                  provider: scan.provider, kind: 'assignment', assessmentId: existing.id });
                assignments++;
              }
              receipt.assignments[identity] = { id: existing.id, sourceDueDate: dueDate };
            } else {
              // LMS points do not establish a course percentage. Use the existing unweighted assessment representation.
              const id = randomUUID();
              (state.academicActivities ??= []).push({ id, courseId: course.id, kind: 'assessment', title: item.title,
                dueDate: dueDate ?? null, deadlineStatus: dueDate ? 'stated' : 'unannounced', confirmed: !!dueDate,
                optional: false, weightPercent: null, submission: item.link });
              receipt.assignments[identity] = { id, sourceDueDate: dueDate };
              const newsId = updateKey(scan, source, item);
              assignmentUpdates.push({ id: newsId, courseId: course.id, title: item.title, link: item.link,
                postedAt: item.postedAt ?? syncedAt, dueDate,
                provider: scan.provider, kind: 'assignment', assessmentId: id });
              assignments++;
            }
          }
        }
        for (const update of assignmentUpdates) updates.set(update.id, update);
        state.lmsImports = [...receipts.values()];
        state.integrationUpdates = [...updates.values()];
        if (courses || assignments) previewAfterEdit(state, 'LMS import reviewed: refresh academic workload');
        return { courses, assignments, announcements };
      });
      const watch = pair.watchId && watches.get(pair.watchId);
      if (watch) {
        watch.armed = true;
        watch.courses = input.selections.map(row => row.id);
        watch.next = Date.now() + 15 * 60_000;
        await persistWatch(store, watch).catch(() => {
          console.warn('Could not save the LMS connection across restarts.');
        });
      }
      pairs.delete(pair.id);
      return result;
    }
  };
}
