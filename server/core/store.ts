import { JSONFilePreset } from 'lowdb/node';
import { mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AcademicTime, StudentContext, Semester } from '../../shared/types';
import { localParts } from '../../shared/calendarTime';
import { createSeed, DEMO_MIDTERM_TIMES } from './seed';
import { ServiceError } from './errors';
interface Database { version: 2; activeId: string; revision: number; terms: Record<string, StudentContext>; conversations?: Record<string,{expires:number;state:Record<string,unknown>}> }
export interface Store {
  uploadDirectory: string;
  read(): StudentContext;
  mutate<T>(work: (state: StudentContext) => T): Promise<T>;
  list(): Semester[];
  create(input: Omit<Semester,'id'>): Promise<Semester>;
  select(id: string): Promise<StudentContext>;
  scope(id?: string, assertCurrent?: () => void): Store;
  conversation(id:string): Record<string,unknown> | null;
  saveConversation(id:string,state:Record<string,unknown>): Promise<void>;
}
interface StoreOptions {
  seed?: () => StudentContext;
  uploadDirectory?: string;
  clock?: (zone: string) => AcademicTime;
}

export async function openStore(filename = process.env.DB_PATH || 'data/db.json', options: StoreOptions = {}): Promise<Store> {
  await mkdir(dirname(filename), { recursive: true });
  const db = await JSONFilePreset<Database | StudentContext>(filename, (options.seed || createSeed)());
  if (!('version' in db.data)) {
    const old = db.data;
    const semester = old.semester || { id: 'fall-2026', label: 'Fall 2026', start: old.profile.semesterStart, end: old.profile.semesterEnd };
    db.data = { version: 2, activeId: semester.id, revision: old.revision, terms: { [semester.id]: { ...old, semester, documents: old.documents || [] } } };
    await db.write();
  }
  const data = () => db.data as Database;
  // Additive academic schema v1. Never rebuild or replace existing domain records.
  let migrated=false;
  for(const term of Object.values(data().terms)) if(term.academicVersion!==1){
    term.academicActivities ||= []; term.academicExceptions ||= []; term.syllabusImports ||= [];
    term.academicVersion=1; migrated=true;
  }
  if(migrated){data().revision++;for(const term of Object.values(data().terms))term.revision=data().revision;await db.write();}
  // Non-destructively backfill known demo midterm times on existing demo-student records only.
  // Never fabricate times for imported syllabuses or alter progress, commitments, or study history.
  let backfilled = false;
  for (const term of Object.values(data().terms)) {
    if (term.profile?.id !== 'demo-student') continue;
    for (const a of term.assessments || []) {
      const sample = DEMO_MIDTERM_TIMES[a.id];
      if (sample && a.dueDate === sample.dueDate && (!a.start || !a.end)) {
        a.start = sample.start;
        a.end = sample.end;
        backfilled = true;
      }
    }
  }
  if (backfilled) await db.write();
  let queue: Promise<unknown> = Promise.resolve();
  function transaction<T>(work: (draft: Database) => T, academic = true): Promise<T> {
    const result = queue.then(async () => {
      const next = structuredClone(data()); const output = work(next);
      if (academic) { next.revision++; next.terms[next.activeId].revision = next.revision; }
      const previous = db.data; db.data = next;
      try { await db.write(); } catch(e) { db.data = previous; throw e; }
      return structuredClone(output);
    }); queue = result.catch(() => undefined); return result;
  }
  function withClock(term: StudentContext) {
    if (!options.clock) return { ...term };
    const clock = options.clock(term.profile.timezone);
    return { ...term, clock, today: localParts(Date.parse(clock.instant), clock.zone).date };
  }
  function scoped(expected?: string, assertCurrent?: () => void): Store {
    const check = (state: Database) => {
      assertCurrent?.();
      if (expected && expected !== state.activeId) throw new ServiceError('SEMESTER_CHANGED','Semester changed. Refresh before saving.');
    };
    return {
      uploadDirectory: resolve(options.uploadDirectory || process.env.UPLOAD_DIR || `${dirname(filename)}/uploads`),
      read() { check(data()); return structuredClone({ ...withClock(data().terms[data().activeId]), revision: data().revision }); },
      mutate: work => transaction(draft => {
        check(draft);
        const original = draft.terms[draft.activeId];
        const term = { ...withClock(original), revision: draft.revision };
        const result = work(term);
        if (options.clock) {
          delete term.clock;
          term.today = original.today;
        }
        draft.terms[draft.activeId] = term;
        for (const item of Object.values(draft.terms)) item.profile.name = term.profile.name;
        return result;
      }),
      list: () => { check(data()); return Object.values(data().terms).map(t => structuredClone(t.semester)); },
      create: input => transaction(draft => {
        check(draft);
        const semester = { ...input, id: randomUUID() }; const current = draft.terms[draft.activeId];
        draft.terms[semester.id] = { ...createSeed(), semester, profile: { ...current.profile, semesterStart: input.start, semesterEnd: input.end }, today: input.start, courses: [], assessments: [], goals: [], availability: [], commitments: [], sessions: [], logs: [], checkIns: [], proposals: [], documents: [], academicVersion:1,academicActivities:[],academicExceptions:[],syllabusImports:[] };
        return semester;
      }),
      select: id => transaction(draft => { check(draft);if (!draft.terms[id]) throw new ServiceError('NOT_FOUND','Semester not found.'); draft.activeId=id; return { ...withClock(draft.terms[id]), revision: draft.revision+1 }; }).then(result=>{if(expected)expected=id;return result;}),
      scope: (id, guard) => scoped(id, guard || assertCurrent)
      ,conversation(id) { check(data()); const entry=data().conversations?.[id]; return entry && entry.expires>Date.now()?structuredClone(entry.state):null; }
      ,saveConversation: (id,state) => transaction(draft=>{
        check(draft);
        const entries=draft.conversations ||= {};
        for(const [key,value] of Object.entries(entries)) if(value.expires<=Date.now()) delete entries[key];
        if(!entries[id]&&Object.keys(entries).length>=100) delete entries[Object.keys(entries)[0]];
        entries[id]={expires:Date.now()+30*60_000,state:structuredClone(state)};
      },false)
    };
  }
  return scoped();
}
