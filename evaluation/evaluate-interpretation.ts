import { readFile, writeFile } from 'node:fs/promises';
import { createSeed } from '../server/core/seed';
import { importSyllabus } from '../server/features/academic/syllabus';
import { evaluateCourseGrade } from '../shared/gradingEngine';
import { reconcileSemesterDraft, type UnifiedDraftSnapshot } from '../shared/semesterDraft';
import { academicTitleKey, reviewIssues } from '../shared/syllabusReview';
import { resolutionTasks } from '../shared/syllabusResolution';
import { interpretationCorpus, type CorpusSplit, type ExpectedInterpretation } from './interpretation-corpus';

const splitArg = process.argv.find(a => a.startsWith('--split='))?.slice(8) as CorpusSplit | 'all' | undefined;
const includeHoldout = process.argv.includes('--include-holdout') || splitArg === 'untouched-holdout';
const saveBaseline = process.argv.includes('--save-baseline');

const selected = interpretationCorpus.filter(item => {
  if (splitArg && splitArg !== 'all') return item.split === splitArg;
  if (!includeHoldout && item.split === 'untouched-holdout') return false;
  return true;
});

async function loadBytes(item: ExpectedInterpretation): Promise<Buffer> {
  if (item.filePath) return readFile(item.filePath);
  return Buffer.from(item.inlineText ?? '', 'utf8');
}

const results = [];
for (const item of selected) {
  const bytes = await loadBytes(item);
  const state = createSeed();
  state.semester = { id: item.id, label: item.id, start: item.semester.start, end: item.semester.end };
  state.profile.semesterStart = item.semester.start;
  state.profile.semesterEnd = item.semester.end;
  state.today = item.semester.start;

  const t0 = performance.now();
  const imported = await importSyllabus({ filename: item.filename, pdfBase64: bytes.toString('base64') }, state);
  const ms = Math.round((performance.now() - t0) * 10) / 10;
  const draft = imported.draft!;
  const tasks = resolutionTasks(draft, item.semester, [], false);
  const blockingIssues = reviewIssues(draft, state).filter(i => i.blocking);

  // Run the actual production onboarding reconciliation path (reconcileSemesterDraft)
  const unifiedSnapshot: UnifiedDraftSnapshot = {
    semesterId: item.id,
    stage: 'review',
    semesterConfirmed: true,
    useSemesterYear: false,
    timetableSources: [],
    timetableMeetings: item.timetableMeetings ?? [],
    timetableSourceByMeetingId: {},
    useSemesterDatesForTimetable: true,
    syllabusSources: [
      {
        id: `syn-${item.id}`,
        filename: item.filename,
        status: 'ready',
        preview: imported,
        draft,
      },
    ],
    conflictResolutions: {},
  };
  const reconciled = reconcileSemesterDraft(unifiedSnapshot, state.semester, [], []);

  // 1. Assessment precision & recall + 2. Deadline & weight accuracy + 7. Fabricated values
  const matched = new Set<number>();
  let deadlineCorrect = 0;
  let deadlineChecked = 0;
  let weightCorrect = 0;
  let weightChecked = 0;
  let fabricatedValues = 0;

  for (const exp of item.expectedAssessments) {
    const rx = new RegExp(exp.titlePattern, 'i');
    const idx = draft.assessments.findIndex((a, i) => {
      if (matched.has(i)) return false;
      if (!rx.test(a.title)) return false;
      if (exp.aggregate !== undefined && Boolean(a.aggregate) !== exp.aggregate) return false;
      if (exp.dueDate !== undefined && exp.dueDate !== null && a.dueDate !== null && a.dueDate !== exp.dueDate) return false;
      return true;
    });
    if (idx >= 0) {
      matched.add(idx);
      const actual = draft.assessments[idx];
      if (exp.dueDate !== undefined) {
        deadlineChecked++;
        if (actual.dueDate === exp.dueDate) deadlineCorrect++;
      }
      if (exp.weightPercent !== undefined) {
        weightChecked++;
        if (actual.weightPercent === exp.weightPercent) weightCorrect++;
      }
      if (exp.noInventedTime && (actual.start || actual.end)) fabricatedValues++;
      if (exp.noInventedWeight && actual.weightPercent !== null) fabricatedValues++;
    }
  }

  // 3. Assessment relationship accuracy
  let relationshipsExpected = 0;
  let relationshipsCorrect = 0;
  for (const grp of item.expectedGroups ?? []) {
    relationshipsExpected++;
    const rx = new RegExp(grp.titlePattern, 'i');
    const parent = draft.assessments.find(a => a.aggregate && rx.test(a.title) && a.weightPercent === grp.weightPercent);
    const children = parent
      ? draft.assessments.filter(a => !a.aggregate && a.parentTitle && academicTitleKey(a.parentTitle) === academicTitleKey(parent.title))
      : [];
    if (parent && children.length >= grp.childCount) relationshipsCorrect++;
  }

  // 4. Grading policy interpretation + executable scenario verification
  let policyChecked = 0;
  let policyCorrect = 0;
  let gradingScenariosExpected = item.gradingScenarios?.length ?? 0;
  let gradingScenariosCorrect = 0;
  if (item.expectedGradingPolicy) {
    policyChecked = 1;
    const gp = draft.details?.gradingPolicy;
    const passFailMatch =
      item.expectedGradingPolicy.mode === 'passFail' &&
      draft.details?.gradingMode === 'passFail' &&
      !item.expectedGradingPolicy.executable;
    if (
      passFailMatch ||
      (gp &&
        gp.mode === item.expectedGradingPolicy.mode &&
        Boolean(gp.executable) === item.expectedGradingPolicy.executable &&
        (item.expectedGradingPolicy.schemeCount === undefined || (gp.schemes?.length ?? 0) === item.expectedGradingPolicy.schemeCount) &&
        (item.expectedGradingPolicy.selection === undefined || gp.selection === item.expectedGradingPolicy.selection))
    ) {
      policyCorrect = 1;
    }
  }
  for (const scenario of item.gradingScenarios ?? []) {
    const items = Object.entries(scenario.grades).map(([title, gradePercent]) => ({
      title,
      weightPercent: 0,
      gradePercent,
    }));
    const evalRes = evaluateCourseGrade({ details: draft.details }, items);
    const schemeOk =
      !scenario.expectedSchemePattern ||
      (!!evalRes.activeSchemeLabel && new RegExp(scenario.expectedSchemePattern, 'i').test(evalRes.activeSchemeLabel));
    if (evalRes.executable && evalRes.currentGrade === scenario.expectedGrade && schemeOk) {
      gradingScenariosCorrect++;
    }
  }

  // 5. Duplicate record rate
  const seenKeys = new Set<string>();
  let duplicates = 0;
  for (const a of draft.assessments) {
    const k = `${academicTitleKey(a.title)}|${a.dueDate ?? ''}|${a.aggregate ? 'g' : 'i'}`;
    if (seenKeys.has(k)) duplicates++;
    else seenKeys.add(k);
  }
  const seenEmails = new Set<string>();
  for (const p of draft.details?.people ?? []) {
    const e = p.email?.toLowerCase();
    if (e) {
      if (seenEmails.has(e)) duplicates++;
      else seenEmails.add(e);
    }
  }

  // 6. Contact association accuracy + forbidden institutional noise check
  const contactsExpected = item.expectedContacts?.length ?? 0;
  let contactsCorrect = 0;
  for (const c of item.expectedContacts ?? []) {
    const rx = new RegExp(c.namePattern, 'i');
    const found = (draft.details?.people ?? []).some(
      p => p.name && rx.test(p.name) && (!c.email || p.email?.toLowerCase() === c.email.toLowerCase()),
    );
    if (found) contactsCorrect++;
  }
  const forbiddenEmailsFound = (item.forbiddenContactEmails ?? []).filter(email =>
    (draft.details?.people ?? []).some(p => p.email?.toLowerCase() === email.toLowerCase()),
  );

  // 7. Recurrences
  const recurrencesExpected = item.expectedRecurrences?.length ?? 0;
  let recurrencesCorrect = 0;
  for (const rec of item.expectedRecurrences ?? []) {
    const found = (draft.activities ?? []).some(
      a =>
        a.kind === rec.kind &&
        a.schedule &&
        a.schedule.startTime === rec.start &&
        a.schedule.endTime === rec.end &&
        JSON.stringify([...a.schedule.weekdays].sort()) === JSON.stringify([...rec.days].sort()),
    );
    if (found) recurrencesCorrect++;
  }

  // 8. Cross-source course identity resolution check
  const identityChecked = item.expectedIdentityMatch !== undefined ? 1 : 0;
  let identityCorrect = 0;
  if (item.expectedIdentityMatch !== undefined) {
    const countOk =
      item.expectedUnifiedCourseCount === undefined || reconciled.courses.length === item.expectedUnifiedCourseCount;
    const matchKindOk = reconciled.courses.some(c => c.identityResolution === item.expectedIdentityMatch);
    if (countOk && matchKindOk) identityCorrect = 1;
  }

  // 9. Required review questions & unnecessary student onboarding actions (full production path!)
  const requiredQuestions = tasks.filter(t => t.required).length;
  const requiredOnboardingActions = reconciled.requiredItems.length;
  const expectedGenuine = item.expectedGenuineAmbiguities ?? 0;
  const unnecessaryQuestions = Math.max(0, requiredQuestions - expectedGenuine);
  const unnecessaryOnboardingActions = Math.max(0, requiredOnboardingActions - expectedGenuine);
  // Genuine ambiguities must ALSO be surfaced when expected (e.g., genuine conflict control)
  const missedGenuineAmbiguities = Math.max(0, expectedGenuine - requiredOnboardingActions);

  const courseCodeCorrect =
    item.expectedCourseCode !== undefined
      ? academicTitleKey(draft.courseCode ?? '') === academicTitleKey(item.expectedCourseCode)
      : null;

  // 10. COMPLETE DOCUMENT CORRECTNESS (all fields, relationships, policies, contacts, validation & onboarding actions must pass)
  const failureReasons: string[] = [];
  if (courseCodeCorrect === false) failureReasons.push(`courseCode(got=${draft.courseCode ?? 'null'},exp=${item.expectedCourseCode})`);
  if (matched.size < item.expectedAssessments.length) failureReasons.push(`assessments(${matched.size}/${item.expectedAssessments.length})`);
  if (deadlineCorrect < deadlineChecked) failureReasons.push(`deadlines(${deadlineCorrect}/${deadlineChecked})`);
  if (weightCorrect < weightChecked) failureReasons.push(`weights(${weightCorrect}/${weightChecked})`);
  if (relationshipsCorrect < relationshipsExpected) failureReasons.push(`relationships(${relationshipsCorrect}/${relationshipsExpected})`);
  if (policyCorrect < policyChecked) failureReasons.push(`gradingPolicy`);
  if (gradingScenariosCorrect < gradingScenariosExpected) failureReasons.push(`gradingScenarios(${gradingScenariosCorrect}/${gradingScenariosExpected})`);
  if (contactsCorrect < contactsExpected) failureReasons.push(`contacts(${contactsCorrect}/${contactsExpected})`);
  if (forbiddenEmailsFound.length > 0) failureReasons.push(`forbiddenContacts(${forbiddenEmailsFound.join(',')})`);
  if (recurrencesCorrect < recurrencesExpected) failureReasons.push(`recurrences(${recurrencesCorrect}/${recurrencesExpected})`);
  if (identityCorrect < identityChecked) failureReasons.push(`identityResolution(courses=${reconciled.courses.length},kinds=${reconciled.courses.map(c => c.identityResolution).join(',')})`);
  if (duplicates > (item.maxDuplicateRecords ?? 0)) failureReasons.push(`duplicates(${duplicates})`);
  if (fabricatedValues > 0) failureReasons.push(`fabricated(${fabricatedValues})`);
  if (unnecessaryOnboardingActions > (item.maxUnnecessaryQuestions ?? 0)) failureReasons.push(`unnecessaryActions(${unnecessaryOnboardingActions}:${reconciled.requiredItems.map(r => r.kind).join(',')})`);
  if (missedGenuineAmbiguities > 0) failureReasons.push(`missedGenuineAmbiguities(${missedGenuineAmbiguities})`);
  if (expectedGenuine === 0 && blockingIssues.length > 0) failureReasons.push(`blockingReviewIssues(${blockingIssues.map(b => b.message).join('; ')})`);

  const completeDocumentCorrect = failureReasons.length === 0;

  results.push({
    id: item.id,
    split: item.split,
    ms,
    completeDocumentCorrect,
    failureReasons,
    courseCodeCorrect,
    expectedAssessments: item.expectedAssessments.length,
    extractedAssessments: draft.assessments.length,
    matchedAssessments: matched.size,
    deadlineCorrect,
    deadlineChecked,
    weightCorrect,
    weightChecked,
    relationshipsCorrect,
    relationshipsExpected,
    policyCorrect,
    policyChecked,
    gradingScenariosCorrect,
    gradingScenariosExpected,
    duplicates,
    contactsCorrect,
    contactsExpected,
    forbiddenEmailsFound: forbiddenEmailsFound.length,
    recurrencesCorrect,
    recurrencesExpected,
    identityCorrect,
    identityChecked,
    fabricatedValues,
    blockingReviewIssues: blockingIssues.length,
    requiredOnboardingActions,
    unnecessaryQuestions,
    unnecessaryOnboardingActions,
  });
}

const sum = (fn: (r: (typeof results)[number]) => number) => results.reduce((n, r) => n + fn(r), 0);
const tp = sum(r => r.matchedAssessments);
const exp = sum(r => r.expectedAssessments);
const pred = sum(r => r.extractedAssessments);
const completeCount = results.filter(r => r.completeDocumentCorrect).length;
const summary = {
  documents: results.length,
  completeDocumentCorrectness: `${completeCount}/${results.length} (${Math.round((completeCount / results.length) * 100)}%)`,
  courseCodeAccuracy:
    results.filter(r => r.courseCodeCorrect !== null).length > 0
      ? `${results.filter(r => r.courseCodeCorrect === true).length}/${results.filter(r => r.courseCodeCorrect !== null).length}`
      : 'n/a',
  assessmentRecall: exp ? `${tp}/${exp} (${Math.round((tp / exp) * 100)}%)` : 'n/a',
  assessmentPrecision: pred ? `${tp}/${pred} (${Math.round((tp / pred) * 100)}%)` : 'n/a',
  deadlineAccuracy: sum(r => r.deadlineChecked) ? `${sum(r => r.deadlineCorrect)}/${sum(r => r.deadlineChecked)}` : 'n/a',
  weightAccuracy: sum(r => r.weightChecked) ? `${sum(r => r.weightCorrect)}/${sum(r => r.weightChecked)}` : 'n/a',
  relationshipAccuracy: sum(r => r.relationshipsExpected) ? `${sum(r => r.relationshipsCorrect)}/${sum(r => r.relationshipsExpected)}` : 'n/a',
  gradingPolicyAccuracy: sum(r => r.policyChecked) ? `${sum(r => r.policyCorrect)}/${sum(r => r.policyChecked)}` : 'n/a',
  gradingScenarioAccuracy: sum(r => r.gradingScenariosExpected) ? `${sum(r => r.gradingScenariosCorrect)}/${sum(r => r.gradingScenariosExpected)}` : 'n/a',
  contactAccuracy: sum(r => r.contactsExpected) ? `${sum(r => r.contactsCorrect)}/${sum(r => r.contactsExpected)}` : 'n/a',
  forbiddenContactsLeaked: sum(r => r.forbiddenEmailsFound),
  recurrenceAccuracy: sum(r => r.recurrencesExpected) ? `${sum(r => r.recurrencesCorrect)}/${sum(r => r.recurrencesExpected)}` : 'n/a',
  identityResolutionAccuracy: sum(r => r.identityChecked) ? `${sum(r => r.identityCorrect)}/${sum(r => r.identityChecked)}` : 'n/a',
  duplicateRecords: sum(r => r.duplicates),
  fabricatedValues: sum(r => r.fabricatedValues),
  unnecessaryQuestions: sum(r => r.unnecessaryQuestions),
  unnecessaryOnboardingActions: sum(r => r.unnecessaryOnboardingActions),
};

console.log(JSON.stringify({ summary, results }, null, 2));
if (saveBaseline) {
  await writeFile('data/syllabus-corpus/pass13b-baseline.json', JSON.stringify({ summary, results }, null, 2));
}
