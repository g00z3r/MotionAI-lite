import type { Assessment, AssessmentKind, Availability, StudyPlanning, StudentContext, StudentProfile, StudyOutcome, StudyPurpose, StudyShortfall, StudyWorkload, WorkloadInputs } from './types';
import { availabilityClock } from './availabilityTime';
import { academicDeadlines, calendarDay } from './academicCalendar';

export type WorkloadCategory = NonNullable<WorkloadInputs['activity']>;

export const defaultCourseStudyMinutes = 90;
export const courseColorPalette = [
  '#6c5ce7', '#2f8a74', '#c97b32', '#3f7cc4',
  '#b85378', '#5b8c42', '#8c5ec2', '#2f8596'
] as const;

export function nextCourseColor(usedColors: readonly string[]): string {
  const counts = new Map(courseColorPalette.map(color => [color.toLowerCase(), 0]));
  for (const color of usedColors) {
    const key = color.toLowerCase();
    if (counts.has(key)) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best: string = courseColorPalette[0];
  let lowest = Infinity;
  for (const color of courseColorPalette) {
    const count = counts.get(color.toLowerCase()) ?? 0;
    if (count < lowest) { lowest = count; best = color; }
  }
  return best;
}
export const defaultStudyWorkload: StudyWorkload = {
  weeklyMinutes: 720, dailyMinutes: 150, latestFinish: '21:00', restDays: [], protectedEvenings: [], minimumBreak: 5
};

export const defaultStudyPlanning: StudyPlanning = {
  mode: 'timed', optionalReview: false, preparationDays: { quiz: 3, test: 7, midterm: 14, final: 21 }
};

export function autoSchedulingEnabled(planning?: StudyPlanning): boolean {
  return !planning || planning.mode !== 'on-request';
}

export function todaySuggestionsEnabled(planning?: StudyPlanning): boolean {
  if (!planning) return false;
  return planning.unscheduledSuggestions ?? planning.mode === 'flexible';
}

export const assessmentKindLabels: Record<AssessmentKind, string> = {
  assignment: 'Assignment', quiz: 'Quiz', test: 'Test', midterm: 'Midterm', final: 'Final exam'
};

export function assessmentKind(item: Pick<Assessment, 'planningKind' | 'title' | 'start'>): AssessmentKind {
  if (item.planningKind) return item.planningKind;
  if (/\bfinal (exam|examination|test)\b/i.test(item.title)) return 'final';
  if (/\bmid[ -]?term\b/i.test(item.title)) return 'midterm';
  if (/\bquiz(?:zes)?\b/i.test(item.title)) return 'quiz';
  if (/\b(exam|examination|test)\b/i.test(item.title) || item.start) return 'test';
  return 'assignment';
}

export function workloadCategory(item: Pick<Assessment, 'planningKind' | 'title' | 'start' | 'workload'>): WorkloadCategory {
  if (item.workload?.activity) return item.workload.activity;
  if (assessmentKind(item) !== 'assignment') return 'exam';
  if (/\b(reading|chapter|read)\b/i.test(item.title)) return 'reading';
  if (/\b(problem set|problems|exercises)\b/i.test(item.title)) return 'problems';
  if (/\b(essay|report|paper|writing|reflection|research)\b/i.test(item.title)) return 'essay';
  if (/\b(project|capstone)\b/i.test(item.title)) return 'project';
  return 'assignment';
}

export function sameStudyPreferences(profile: StudentProfile, availability: Availability[], saved: StudentProfile, windows: Availability[]) {
  const fingerprint = (p: StudentProfile, rows: Availability[]) => {
    const w = p.studyWorkload ?? defaultStudyWorkload;
    const sortDays = (days: number[]) => [...days].sort((a,b)=>a-b);
    const gaps = p.classGapStudy;
    return JSON.stringify([
      p.name.trim(), p.preferredSessionMinutes, p.studyPreference,
      gaps?.enabled ? [true, gaps.weekdays && sortDays(gaps.weekdays)] : [false],
      w.weeklyMinutes, w.dailyMinutes, w.latestFinish, w.minimumBreak, sortDays(w.restDays), sortDays(w.protectedEvenings),!!w.preferWeekends,
      p.studyPlanning ? [p.studyPlanning.mode, p.studyPlanning.optionalReview, !!p.studyPlanning.requireBreaks, !!p.studyPlanning.unscheduledSuggestions, !!p.studyPlanning.availabilityConfirmed,
        ...Object.keys(defaultStudyPlanning.preparationDays).map(kind => p.studyPlanning!.preparationDays[kind as keyof StudyPlanning['preparationDays']])] : null,
      p.workSchedule ? [p.workSchedule.knownThrough,p.workSchedule.reminderOn] : null,
      rows.map(row=>[row.weekday,availabilityClock(row.startTime) ?? row.startTime,availabilityClock(row.endTime,true) ?? row.endTime]).sort()
    ]);
  };
  return fingerprint(profile,availability)===fingerprint(saved,windows);
}

export function provisionalStudy(profile: StudentProfile, date: string) {
  return !!profile.workSchedule && (!profile.workSchedule.knownThrough || date>profile.workSchedule.knownThrough);
}

export function importantShortfalls(state: StudentContext, items: StudyShortfall[], from: string, days = 14) {
  const through = calendarDay(from,days);
  const deadlines = new Map(academicDeadlines(state).map(a=>[a.id,a]));
  return items.flatMap(item=>{
    const assessment = deadlines.get(item.assessmentId);
    if (!assessment || assessment.gradePercent!==null || assessment.dueDate<from || assessment.dueDate>through) return [];
    const size = item.estimateMinutes ?? assessment.estimatedStudyMinutes ?? 100;
    return item.minutes>=Math.max(20,Math.min(45,Math.ceil(size*.2))) ? [{...item,assessment}] : [];
  }).sort((a,b)=>a.assessment.dueDate.localeCompare(b.assessment.dueDate)||b.minutes-a.minutes);
}
export const studyOutcomeLabels: Record<StudyOutcome,string> = {
  finished:'Finished what I needed',
  progress:'Made some progress',
  struggling:'Still struggling',
  skipped:'Didn’t study'
};

export const studyPurpose: Record<StudyPurpose, { label: string; approach: string; minutes: number }> = {
  'lecture-review': { label: 'Course review', approach: 'Summarize the main ideas from memory, then check your notes.', minutes: 20 },
  'active-recall': { label: 'Study session', approach: 'Try active recall: answer a few questions without notes, then check your answers.', minutes: 20 },
  reading: { label: 'Reading', approach: 'Pause after each section to explain the main idea in your own words.', minutes: 40 },
  'problem-solving': { label: 'Practice problems', approach: 'Mix related problem types and review where you went wrong.', minutes: 70 },
  assignment: { label: 'Assignment work', approach: 'Pick the next concrete step and check it against the instructions.', minutes: 65 },
  research: { label: 'Research', approach: 'Collect relevant sources and note what each contributes.', minutes: 80 },
  writing: { label: 'Writing', approach: 'Draft or revise one section of the assignment.', minutes: 90 },
  'exam-preparation': { label: 'Exam preparation', approach: 'Try spaced practice questions from memory and revisit mistakes.', minutes: 65 },
  'cumulative-review': { label: 'Course review', approach: 'Recall material from earlier classes and identify what needs another look.', minutes: 30 }
};
