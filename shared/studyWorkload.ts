import type { StudyOutcome, StudyPurpose, StudyWorkload } from './types';

export const defaultCourseStudyMinutes = 90;
export const defaultStudyWorkload: StudyWorkload = {
  weeklyMinutes: 720, dailyMinutes: 150, latestFinish: '21:00', restDays: [], protectedEvenings: [], minimumBreak: 5
};
export const studyOutcomeLabels: Record<StudyOutcome,string> = {
  finished:'Finished what I needed',
  progress:'Made some progress',
  struggling:'Still struggling',
  skipped:'Didn’t study'
};

export const studyPurpose: Record<StudyPurpose, { label: string; approach: string; minutes: number }> = {
  'lecture-review': { label: 'Lecture review', approach: 'Summarize the main ideas from memory, then check your notes.', minutes: 25 },
  'active-recall': { label: 'Active recall', approach: 'Answer a few questions without notes, then check your answers.', minutes: 20 },
  reading: { label: 'Reading and comprehension', approach: 'Pause to explain the main idea in your own words.', minutes: 40 },
  'problem-solving': { label: 'Problem-solving practice', approach: 'Mix related problem types and check where you went wrong.', minutes: 50 },
  assignment: { label: 'Assignment work', approach: 'Choose the next concrete step and check it against the instructions.', minutes: 50 },
  research: { label: 'Essay research', approach: 'Collect relevant sources and record what each contributes.', minutes: 50 },
  writing: { label: 'Writing', approach: 'Draft or revise one part of the assignment.', minutes: 75 },
  'exam-preparation': { label: 'Exam preparation', approach: 'Try practice questions from memory and revisit the errors.', minutes: 65 },
  'cumulative-review': { label: 'Cumulative review', approach: 'Recall material from earlier classes and identify what needs another look.', minutes: 30 }
};
