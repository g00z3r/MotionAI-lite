import { Low } from 'lowdb';
import { JSONFile } from 'lowdb/node';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { StudentContext, Semester } from '../../shared/types';
import { createSeed, isLegacyDemo, isPristineDemo } from './seed';
import { defaultStudyPlanning, defaultStudyWorkload } from '../../shared/studyWorkload';
import { ServiceError } from './errors';
interface Database { version: 2; activeId: string; revision: number; terms: Record<string, StudentContext> }
export interface Store {
  uploadDirectory: string;
  read(): StudentContext;
  mutate<T>(work: (state: StudentContext) => T): Promise<T>;
  list(): Semester[];
  create(input: Omit<Semester,'id'>): Promise<Semester>;
  select(id: string): Promise<StudentContext>;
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
  const today = todayIso < term.start ? term.start : todayIso > term.end ? term.end : todayIso;
  return {
    semester: term, documents: [], revision: 0, today,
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
    db.data = { version: 2, activeId: semester.id, revision: old.revision, terms: { [semester.id]: { ...old, semester, documents: old.documents || [] } } };
    migrated = true;
  }
  const data = () => db.data as Database;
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
      read() { check(data()); return structuredClone({ ...data().terms[data().activeId], revision: data().revision }); },
      mutate: work => transaction(draft => { check(draft); draft.terms[draft.activeId].revision = draft.revision; const result=work(draft.terms[draft.activeId]); for(const term of Object.values(draft.terms))term.profile.name=draft.terms[draft.activeId].profile.name;return result; }),
      list: () => Object.values(data().terms).map(t => structuredClone(t.semester)),
      create: input => transaction(draft => {
        check(draft);
        const semester = { ...input, id: randomUUID() }; const current = draft.terms[draft.activeId];
        const profile = { ...current.profile, studyPlanning: current.profile.studyPlanning ?? structuredClone(defaultStudyPlanning), semesterStart:input.start, semesterEnd:input.end };
        if (profile.workSchedule) profile.workSchedule={};
        if (isPristineDemo(current)) {
          profile.studyWorkload=structuredClone(defaultStudyWorkload);
          profile.classGapStudy={enabled:true};
        }
        draft.terms[semester.id] = { revision:draft.revision, semester, profile, today: input.start, courses: [], assessments: [], goals: [], availability: [], commitments: [], sessions: [], logs: [], checkIns: [], proposals: [], documents: [], academicVersion:1,academicActivities:[],academicExceptions:[],syllabusImports:[] };
        return semester;
      }),
      select: id => transaction(draft => { check(draft);if (!draft.terms[id]) throw new ServiceError('NOT_FOUND','Semester not found.'); draft.activeId=id; return { ...draft.terms[id], revision: draft.revision+1 }; }).then(result=>{if(expected)expected=id;return result;}),
      scope: scoped
    };
  }
  return scoped();
}
