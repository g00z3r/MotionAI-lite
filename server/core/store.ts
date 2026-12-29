import { Low } from 'lowdb';
import { JSONFile } from 'lowdb/node';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { StudentContext, Semester, Timestamp } from '../../shared/types';
import { resolveClock, simulatedTimestampForDate } from '../../shared/clock';
import { createSeed, isLegacyDemo, isPristineDemo } from './seed';
import { defaultStudyPlanning, defaultStudyWorkload } from '../../shared/studyWorkload';
import { ServiceError } from './errors';
interface Database { version: 2; activeId: string; revision: number; simulatedNow?: Timestamp; simulatedSource?: 'demo' | 'explicit'; terms: Record<string, StudentContext> }
export interface Store {
  uploadDirectory: string;
  read(): StudentContext;
  mutate<T>(work: (state: StudentContext) => T): Promise<T>;
  list(): Semester[];
  create(input: Omit<Semester,'id'>, schoolDates?: StudentContext['schoolDates']): Promise<Semester>;
  select(id: string): Promise<StudentContext>;
  setSimulatedClock(now: Timestamp | null): Promise<StudentContext>;
  scope(id?: string): Store;
}
function createEmptyWorkspace(): StudentContext {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Toronto';
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const term = month <= 4
    ? { id: `winter-${year}`, label: `Winter ${year}`, start: `${year}-01-05`, end: `${year}-04-30` }
    : month <= 8
      ? { id: `summer-${year}`, label: `Summer ${year}`, start: `${year}-05-04`, end: `${year}-08-21` }
      : { id: `fall-${year}`, label: `Fall ${year}`, start: `${year}-09-08`, end: `${year}-12-18` };
  const todayIso = new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(now);
  return {
    semester: term, documents: [], revision: 0, today: todayIso, clock: { mode: 'live' },
    profile: {
      id: 'student', name: 'Student', timezone: zone,
      semesterStart: term.start, semesterEnd: term.end,
      preferredSessionMinutes: 90, studyPreference: 'afternoon',
      classGapStudy: { enabled: true },
      studyPlanning: structuredClone(defaultStudyPlanning),
      studyWorkload: structuredClone(defaultStudyWorkload)
    },
    courses: [], assessments: [], goals: [], availability: [], commitments: [],
    sessions: [], logs: [], checkIns: [], proposals: [],
    academicVersion: 1, academicActivities: [], academicExceptions: [], syllabusImports: []
  };
}

export async function openStore(filename = process.env.DB_PATH || 'data/db.json'): Promise<Store> {
  await mkdir(dirname(filename), { recursive: true });
  const adapter = new JSONFile<Database | StudentContext>(filename);
  const existing = await adapter.read();
  const initial = process.env.MOTION_EMPTY_WORKSPACE === '1' ? createEmptyWorkspace() : createSeed();
  const db = new Low(adapter, existing ?? initial);
  let migrated = existing === null;
  if (!('version' in db.data)) {
    const old = db.data;
    const semester = old.semester || { id: 'fall-2026', label: 'Fall 2026', start: old.profile.semesterStart, end: old.profile.semesterEnd };
    const isEmptyInit = existing === null && process.env.MOTION_EMPTY_WORKSPACE === '1';
    const simulatedNow = isEmptyInit
      ? undefined
      : simulatedTimestampForDate(old.today, 10 * 60, old.profile.timezone || 'America/Toronto');
    db.data = {
      version: 2,
      activeId: semester.id,
      revision: old.revision,
      ...(simulatedNow ? { simulatedNow, simulatedSource: 'demo' as const } : {}),
      terms: { [semester.id]: { ...old, semester, documents: old.documents || [] } }
    };
    migrated = true;
  }
  const data = () => db.data as Database;
  const applyClock = (dbState: Database, term: StudentContext) => {
    if (dbState.simulatedNow && dbState.simulatedSource === 'demo' && term.today) {
      const termSim = simulatedTimestampForDate(term.today, 10 * 60, term.profile.timezone);
      const clock = { mode: 'simulated' as const, simulatedNow: termSim };
      term.clock = clock;
      return term;
    }
    const clock = dbState.simulatedNow
      ? { mode: 'simulated' as const, simulatedNow: dbState.simulatedNow }
      : { mode: 'live' as const };
    const resolved = resolveClock(term.profile.timezone, clock);
    term.today = resolved.date;
    term.clock = clock;
    return term;
  };
  for (const [id,term] of Object.entries(data().terms)) {
    if (id==='fall-2026' && isLegacyDemo(term)) {
      data().terms[id] = createSeed();
      migrated = true;
      continue;
    }
    if (term.academicVersion!==1) {
      term.academicActivities ||= []; term.academicExceptions ||= []; term.syllabusImports ||= [];
      term.academicVersion=1;
      migrated=true;
    }
    if (!term.profile.studyWorkload) {
      term.profile.studyWorkload=structuredClone(defaultStudyWorkload);
      if (term.sessions.some(s=>s.status==='planned' && s.date>=term.today)) term.legacyStudyPlan=true;
      migrated=true;
    }
  }
  if (migrated) {
    if (existing) data().revision++;
    for (const term of Object.values(data().terms)) term.revision=data().revision;
    await db.write();
  }
  let queue: Promise<unknown> = Promise.resolve();
  function transaction<T>(work: (draft: Database) => T): Promise<T> {
    const result = queue.then(async () => {
      const next = structuredClone(data()); const output = work(next);
      next.revision++; next.terms[next.activeId].revision = next.revision;
      const previous = db.data; db.data = next;
      try { await db.write(); } catch(e) { db.data = previous; throw e; }
      return structuredClone(output);
    }); queue = result.catch(() => undefined); return result;
  }
  function scoped(expected?: string): Store {
    const check = (state: Database) => { if (expected && expected !== state.activeId) throw new ServiceError('SEMESTER_CHANGED','Semester changed. Refresh before saving.'); };
    return {
      uploadDirectory: resolve(process.env.UPLOAD_DIR || `${dirname(filename)}/uploads`),
      read() {
        check(data());
        const copy = structuredClone({ ...data().terms[data().activeId], revision: data().revision });
        return applyClock(data(), copy);
      },
      mutate: work => transaction(draft => {
        check(draft);
        const active = draft.terms[draft.activeId];
        active.revision = draft.revision;
        applyClock(draft, active);
        const beforeToday = active.today;
        const result = work(active);
        if (active.today !== beforeToday) {
          draft.simulatedNow = simulatedTimestampForDate(active.today, 12 * 60, active.profile.timezone);
          draft.simulatedSource = 'explicit';
          applyClock(draft, active);
        }
        for (const term of Object.values(draft.terms)) term.profile.name = active.profile.name;
        return result;
      }),
      list: () => Object.values(data().terms).map(t => structuredClone(t.semester)),
      create: (input, schoolDates) => transaction(draft => {
        check(draft);
        const semester = { ...input, id: randomUUID() }; const current = draft.terms[draft.activeId];
        const profile = { ...current.profile, studyPlanning: current.profile.studyPlanning ?? structuredClone(defaultStudyPlanning), semesterStart:input.start, semesterEnd:input.end };
        if (profile.workSchedule) profile.workSchedule={};
        if (isPristineDemo(current)) {
          profile.studyWorkload=structuredClone(defaultStudyWorkload);
          profile.classGapStudy={enabled:true};
        }
        const termClock = draft.simulatedNow
          ? {
              mode: 'simulated' as const,
              simulatedNow: draft.simulatedSource === 'demo'
                ? simulatedTimestampForDate(input.start, 10 * 60, profile.timezone)
                : draft.simulatedNow
            }
          : { mode: 'live' as const };
        const today = draft.simulatedSource === 'demo'
          ? input.start
          : resolveClock(profile.timezone, termClock).date;
        const availability = profile.studyPlanning.availabilityConfirmed ? structuredClone(current.availability) : [];
        draft.terms[semester.id] = { revision:draft.revision, semester, profile, today, clock: termClock, courses: [], assessments: [], goals: [], availability, commitments: [], sessions: [], logs: [], checkIns: [], proposals: [], documents: [], academicVersion:1,academicActivities:[],academicExceptions:[],syllabusImports:[] };
        if (schoolDates?.length) draft.terms[semester.id].schoolDates = structuredClone(schoolDates);
        return semester;
      }),
      select: id => transaction(draft => {
        check(draft);
        if (!draft.terms[id]) throw new ServiceError('NOT_FOUND','Semester not found.');
        draft.activeId=id;
        return applyClock(draft, { ...draft.terms[id], revision: draft.revision+1 });
      }).then(result=>{if(expected)expected=id;return result;}),
      setSimulatedClock: now => transaction(draft => {
        check(draft);
        if (now === null) {
          delete draft.simulatedNow;
          delete draft.simulatedSource;
        } else {
          const parsed = Date.parse(now);
          if (!Number.isFinite(parsed)) throw new ServiceError('INVALID_INPUT', 'Provide a valid simulated date and time.');
          draft.simulatedNow = new Date(parsed).toISOString();
          draft.simulatedSource = 'explicit';
        }
        const active = draft.terms[draft.activeId];
        return applyClock(draft, { ...active, revision: draft.revision + 1 });
      }),
      scope: scoped
    };
  }
  return scoped();
}
