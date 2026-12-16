import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createSeed } from '../server/core/seed';
import { importSyllabus } from '../server/features/academic/syllabus';
import { resolutionTasks } from '../shared/syllabusResolution';
import { reviewIssues } from '../shared/syllabusReview';
import type { AcademicDocumentFact, CourseContact, DraftActivity, SyllabusDraft } from '../shared/types';

type ContactAnnotation = {
  name: string; role: NonNullable<CourseContact['role']>; email: string; office?: string; officeHours?: RegExp;
};
type NoteAnnotation = {
  kind: AcademicDocumentFact['kind']; select: RegExp; segments: RegExp[]; excludes?: RegExp;
};
type Sample = {
  id: string; file?: string; term: [string, string]; sha256?: string; termLabel?: string;
  contacts?: ContactAnnotation[]; notes?: NoteAnnotation[];
  ambiguity?: 'courseCode' | 'date';
};
const fall: [string, string] = ['2026-09-08', '2026-12-22'];
// Contact and passage annotations come from the indicated covers, policy
// sections, and weekly tables. The legacy evaluator separately scores dates,
// grading, group membership and explicit recurrence times.
const extensionPolicy: NoteAnnotation = {
  kind: 'policy', select: /automatic 1-day extension/i,
  segments: [/automatic 1-day extension/i, /3% per day/i, /more than 7 days.*unless you have an extension/i],
};
const samples: Sample[] = [
  { id: 'classics', file: 'GKROMST 2K03 Syllabus F2026 (1).pdf', term: fall,
    sha256: '0000b9d63b6cbb38295676cc2a2efe58b1580e58e65478386069c77ddc604710',
    termLabel: 'Fall 2026', contacts: [
      { name: 'Julia de Milliano', role: 'instructor', email: 'demillij@mcmaster.ca', office: 'TSH 729', officeHours: /We\.\s*12:30/ },
    ], notes: [
      { kind: 'topic', select: /^Week 1\b/i, segments: [/Introduction to Greece and Rome/i, /Ancient Greece/i, /Ancient Rome/i], excludes: /\t|\s- Introduction\b/ },
      { kind: 'topic', select: /^Week 3\b/i, segments: [/Sparta;?\s+Warfare/i, /Greek Colonization/i], excludes: /Sparta.*Sparta/i },
      { kind: 'topic', select: /^Week 4\b/i, segments: [/Slavery in Greece/i, /Slavery in Rome/i, /Manumission/i], excludes: /Additional|Macedon/i },
      { kind: 'policy', select: /late assignments.*penalized/i, segments: [/5% per day including weekends/i, /unless accommodation has been arranged/i, /alternate arrangements can be made/i] },
    ] },
  { id: 'problem-solving', file: 'HUMAN 2PS1-Problem Solving [Wellum_Fall 2026] [Updated Oct 29] (3).pdf', term: fall,
    sha256: '7bb38ba2977ba2141d66276f7e6a65aae367835877144b1652950eb65d639b2d',
    termLabel: 'Fall 2026', ambiguity: 'date', notes:[extensionPolicy], contacts: [
      { name: 'Dr. Caleb Wellum', role: 'instructor', email: 'wellumc@mcmaster.ca', office: 'Chester New Hall (CNH) 228', officeHours: /Mondays, 2-3pm/ },
      { name: 'Athira Sanjeev', role: 'ta', email: 'sa3@mcmaster.ca', officeHours: /Office Hours TBA/i },
    ] },
  { id: 'adaptability', file: '2AR1-Adaptability and Resilience [Wellum_Fall 2026_online].pdf', term: fall,
    sha256: '6b3eb04a46cc5fcb2b0cbebdb1d404c1c7056c0cac913303b8fb915a323d1275',
    termLabel: 'Fall 2026', ambiguity: 'courseCode', notes:[extensionPolicy], contacts: [
      { name: 'Dr. Caleb Wellum', role: 'instructor', email: 'wellumc@mcmaster.ca', office: 'Chester New Hall (CNH) 228', officeHours: /Mondays, 2-3pm/ },
      { name: 'Francis Germain', role: 'ta', email: 'germainf@mcmaster.ca', officeHours: /Office Hours TBA/i },
    ] },
  { id: 'pass10-mcgill-poth204', term: ['2024-09-01', '2024-12-31'],
    sha256: '632d62df702e71d13eb064526b26cfa4faecfcfb9b041d6cad956ffc2e5e55d8',
    termLabel: 'Fall 2024', contacts: [
      { name: 'Mohammad Darainy', role: 'instructor', email: 'mohammad.darainy@mcgill.ca', officeHours: /appointment only/i },
      { name: 'Fatemeh Ostadan Safar', role: 'ta', email: 'statistics.psychology@mcgill.ca' },
    ] },
  { id: 'pass10-mcgill-psyc305', term: ['2025-01-01', '2025-04-30'],
    sha256: 'b7223078c2791178b2b9b07d3fa73a775741b197968ad709c8899c15144f0e4c',
    termLabel: 'Winter 2025', contacts: [
      { name: 'Mohammad Darainy', role: 'instructor', email: 'mohammad.darainy@mcgill.ca', officeHours: /appointment only/i },
    ] },
  { id: 'pass10-mcgill-geog202', term: ['2024-01-01', '2024-04-30'],
    sha256: 'd10a368f0f83370bde26b61fcf1d4a71cbe1dfd919aac8c2720fa0d5a21388e7',
    termLabel: 'Winter 2024', contacts: [
      { name: 'Dr. Mallik Mahmud', role: 'instructor', email: 'mallik.mahmud@mcgill.ca', officeHours: /appointment only/i },
      { name: 'Duo Zhang', role: 'ta', email: 'duo.zhang4@mail.mcgill.ca', officeHours: /Wednesday.+14:30/i },
    ] },
  { id: 'pass10-mcgill-poth682', term: ['2024-09-01', '2025-04-30'],
    sha256: '9cfcc76b060918e5d6432f1878ee24c8969cd1425153d31b321bb339db7f50c7', contacts: [
      { name: 'Sarah C. Marshall', role: 'instructor', email: 'sarah.marshall@mcgill.ca' },
    ] },
  { id: 'pass10-mcgill-occ1620', term: ['2024-09-01', '2025-04-30'],
    sha256: 'df3430d66a8af1ae85050883c1faf5961a9c497be879c58daa4a285c7bce3935', notes: [
      { kind:'policy', select:/late submissions will be penalized/i, segments:[/before midnight/i, /5% of the total mark per day/i, /including weekends/i] },
    ], contacts: [
      { name: 'Sara Saunders', role: 'instructor', email: 'sara.saunders@mcgill.ca', officeHours: /virtual office hours/i },
      { name: 'Marie-Lyne Grenier', role: 'instructor', email: 'marie-lyne.grenier@mcgill.ca', officeHours: /office hours.*TBD/i },
      { name: 'Brenda Grant', role: 'instructor', email: 'brenda.grant@mcgill.ca', officeHours: /office hours.*posted/i },
    ] },
];

const variants = [{ label: 'current', importSyllabus, resolutionTasks, reviewIssues }];
const baselineDir = process.argv.find(arg => arg.startsWith('--baseline-dir='))?.slice('--baseline-dir='.length);
if (baselineDir) {
  const load = (path: string) => import(pathToFileURL(resolve(baselineDir, path)).href);
  variants.unshift({ label: 'baseline', importSyllabus: (await load('server/features/academic/syllabus.ts')).importSyllabus,
    resolutionTasks: (await load('shared/syllabusResolution.ts')).resolutionTasks, reviewIssues: (await load('shared/syllabusReview.ts')).reviewIssues });
}

const normalizedName = (name?: string) => name?.replace(/^(?:dr|prof)\.?\s+/i, '').trim().toLowerCase();
const hasHours = (activity: DraftActivity, evidence: RegExp) =>
  activity.kind === 'officeHours' && !!activity.evidence?.some(line => evidence.test(line.text));
function contacts(draft: SyllabusDraft, annotations: ContactAnnotation[]) {
  const people = draft.details?.people ?? [], activities = draft.activities ?? [];
  let fields = 0, correctFields = 0, missing = 0, incorrect = 0;
  let entities = 0, fragments = 0, relations = 0, correctRelations = 0, confidentWrongLinks = 0;
  for (const expected of annotations) {
    const matches = people.filter(person => normalizedName(person.name) === normalizedName(expected.name) || person.email?.toLowerCase() === expected.email);
    fragments += Math.max(0, matches.length - 1);
    const person = matches.find(candidate => normalizedName(candidate.name) === normalizedName(expected.name));
    const properties = [['name', normalizedName(person?.name), normalizedName(expected.name)], ['email', person?.email, expected.email],
      ['role', person?.role, expected.role], ...(expected.office ? [['office', person?.office, expected.office]] : [])];
    for (const [, source, label] of properties) {
      fields++;
      if (source === label) correctFields++;
      else if (!source) missing++;
      else incorrect++;
    }
    if (properties.every(([, source, label]) => source === label)) entities++;
    if (expected.officeHours) {
      const hours = activities.filter(activity => hasHours(activity, expected.officeHours!));
      relations++;
      if (person && hours.some(activity => activity.contactId === person.id)) correctRelations++;
      else if (hours.some(activity => activity.contactId)) confidentWrongLinks++;
    }
  }
  return { expectedEntities: annotations.length, entities, fragments, fields, correctFields, missing, incorrect, relations, correctRelations, confidentWrongLinks };
}

for (const variant of variants) {
  const scores = [];
  for (const sample of samples) {
    const bytes = await readFile(`data/syllabus-corpus/${sample.id}.pdf`);
    if (sample.sha256 && createHash('sha256').update(bytes).digest('hex') !== sample.sha256) throw new Error(`Unexpected copy: ${sample.id}`);
    const state = createSeed();
    const [start, end] = sample.term;
    state.semester = { id: sample.id, label: sample.id, start, end };
    state.courses = [];
    const input = { filename: sample.file ?? sample.id + '.pdf', pdfBase64: bytes.toString('base64') };
    // Warm the runtime and the PDF worker once per variant before taking measurements.
    if (!scores.length) await variant.importSyllabus(input, state);
    const begin = performance.now();
    const { draft } = await variant.importSyllabus(input, state);
    const wallMs = performance.now() - begin;
    const questions = variant.resolutionTasks(draft!, state.semester);
    const termQuestions = questions.filter(task => task.field === sample.ambiguity);
    const blocking = variant.reviewIssues(draft!, state).filter(issue => issue.blocking);
    const extraBlockers = blocking.filter(issue => !termQuestions.some(task => issue.message.startsWith(task.entity + ':'))).length;
    const expectedNotes = sample.notes ?? [];
    const passages = expectedNotes.map(expected => draft!.knowledge?.find(note => note.kind === expected.kind && expected.select.test(note.text)));
    const completeNotes = expectedNotes.filter((expected, i) => {
      const note = passages[i];
      return note && !note.completeness && expected.segments.every(segment => segment.test(note.text)) && !expected.excludes?.test(note.text);
    }).length;
    const contactScore = contacts(draft!, sample.contacts ?? []);
    const invalidAcceptance = contactScore.incorrect + contactScore.confidentWrongLinks +
      Number(!!sample.ambiguity && !termQuestions.length) +
      Number(!!sample.termLabel && !!draft!.details?.term && draft!.details.term !== sample.termLabel);
    const score = { ...contactScore, expectedNotes: expectedNotes.length, completeNotes, locatedNotes: passages.filter(Boolean).length,
      termFields: Number(!!sample.termLabel), correctTerms: Number(!!sample.termLabel && draft!.details?.term === sample.termLabel),
      expectedAmbiguity: Number(!!sample.ambiguity), genuineQuestions: Math.min(termQuestions.length, 1),
      questions: questions.length, unnecessaryQuestions: questions.length - Math.min(termQuestions.length, 1),
      extraBlockers, invalidAcceptance, wallMs };
    scores.push(score);
    if (process.argv.includes('--details')) console.log(JSON.stringify({ version: variant.label, id: sample.id, ...score }));
  }
  const sum = (field: keyof typeof scores[number]) => scores.reduce((count, score) => count + score[field], 0);
  const rate = (count: number, total: number) => Number((count / Math.max(total, 1)).toFixed(3));
  const times = scores.map(score => score.wallMs).sort((a, b) => a - b);
  const median = (times[Math.floor((times.length - 1) / 2)] + times[Math.floor(times.length / 2)]) / 2;
  console.log(JSON.stringify({
    version: variant.label, documents: scores.length,
    correctFields: sum('correctFields') + sum('correctTerms'), expectedFields: sum('fields') + sum('termFields'),
    fieldAccuracy: rate(sum('correctFields') + sum('correctTerms'), sum('fields') + sum('termFields')),
    completeContactEntities: sum('entities'), expectedContactEntities: sum('expectedEntities'),
    officeHoursLinks: sum('correctRelations'), expectedOfficeHoursLinks: sum('relations'),
    duplicateContactFragments: sum('fragments'), duplicateFragmentsPerExpectedEntity: rate(sum('fragments'), sum('expectedEntities')),
    missingContactFields: sum('missing'), missingContactFieldRate: rate(sum('missing'), sum('fields')),
    completePassages: sum('completeNotes'), expectedPassages: sum('expectedNotes'), locatedPassages: sum('locatedNotes'),
    genuineQuestions: sum('genuineQuestions'), expectedAmbiguity: sum('expectedAmbiguity'),
    genuineUnresolvedDocumentsRate: rate(sum('genuineQuestions'), scores.length),
    questions: sum('questions'), questionsPerSyllabus: rate(sum('questions'), scores.length),
    unnecessaryQuestions: sum('unnecessaryQuestions'), unnecessaryQuestionRate: rate(sum('unnecessaryQuestions'), sum('questions')),
    extraBlockers: sum('extraBlockers'), incorrectAutomaticAcceptances: sum('invalidAcceptance'),
    incorrectAutomaticAcceptanceRate: rate(sum('invalidAcceptance'), sum('fields') + sum('termFields') + sum('relations') + sum('expectedAmbiguity')),
    medianImportMs: Math.round(median),
  }, null, 2));
}


if (process.argv.includes('--holdout')) {
  const bytes = await readFile('data/syllabus-corpus/ubc-stat302.pdf');
  if (createHash('sha256').update(bytes).digest('hex') !== 'efc1087f498e1a0ead2433493d51268b5257ef815ca0f5d45fa72742236ffef9') {
    throw new Error('Unexpected copy: ubc-stat302');
  }
  const state = createSeed();
  state.semester = { id:'ubc-stat302', label:'September–December 2025', start:'2025-09-05', end:'2025-12-07' };
  state.courses = [];
  for (const variant of variants) {
    const { draft } = await variant.importSyllabus({ filename:'ubc-stat302.pdf', pdfBase64:bytes.toString('base64') }, state);
    const meetings = draft!.activities?.some(row => row.kind === 'lecture' && row.schedule?.weekdays.join(',') === '1,5' &&
      row.schedule.startTime === '10:30' && row.schedule.endTime === '12:00');
    console.log(JSON.stringify({ version:variant.label, holdout:'ubc-stat302',
      code:draft!.courseCode, name:draft!.courseName, gradingMode:draft!.details?.gradingMode,
      assessments:draft!.assessments.length, rightLectureWindow:meetings,
      contactNamed:draft!.details?.people?.some(person => person.name === 'Matias Salibian Barrera' && person.email === 'matias@stat.ubc.ca') }));
  }
}
