// Task: classify each heading block of a document into an academic section kind.
// The keyword rule below proposes labels for review and is also the baseline.
import { gradingPolicy } from '../../../server/features/academic/syllabusAssessments';
import type { LayoutFile } from '../interpreters';
import type { SectionKind } from '../schemas';
import { bigrams, words, type Featurized } from './common';

export interface SectionBlock {
  id: string; firstRow: number; lastRow: number; page: number; box?: { x: number; y: number; width: number; height: number };
  heading: string; body: string; position: number; tableFraction: number; emails: number; percents: number; dates: number; rowCount: number;
}
export type SectionInput = Omit<SectionBlock, 'id' | 'box' | 'firstRow' | 'lastRow'>;

const datePattern = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b|\b\d{4}-\d{2}-\d{2}\b/gi;

export function sectionBlocks(layout: LayoutFile): SectionBlock[] {
  const blocks: SectionBlock[] = [];
  const rows = layout.rows;
  let start = -1;
  const close = (end: number) => {
    if (start < 0) return;
    const members = rows.slice(start, end + 1).filter(r => !r.furniture);
    if (!members.length) return;
    const body = members.map(r => r.text).join('\n');
    blocks.push({
      id: `s${start}`, firstRow: start, lastRow: end, page: rows[start].page, box: rows[start].box,
      heading: (rows[start].heading ?? '').slice(0, 200), body: body.slice(0, 1200), position: start / Math.max(1, rows.length),
      tableFraction: members.filter(r => r.method === 'table').length / members.length,
      emails: (body.match(/[\w.+-]+@[\w-]+\.[\w.-]+/g) ?? []).length, percents: (body.match(/\d\s*%/g) ?? []).length,
      dates: (body.match(datePattern) ?? []).length, rowCount: members.length,
    });
  };
  rows.forEach((row, index) => {
    if (start < 0 || (row.heading ?? '') !== (rows[start].heading ?? '')) { close(index - 1); start = index; }
  });
  close(rows.length - 1);
  return blocks.slice(0, 2000);
}

/** Ordered keyword rule over the heading (falling back to the body opening). */
export function ruleSectionKind(block: Pick<SectionInput, 'heading' | 'body' | 'position'>): SectionKind {
  const head = block.heading.toLowerCase();
  const text = head || block.body.slice(0, 160).toLowerCase();
  if (/\b(?:academic integrity|dishonesty|plagiarism|accommodat|accessib|polic(?:y|ies)|statement|copyright|privacy|religious|missed (?:work|academic)|msaf|late (?:work|submission|penalt)|appeal|conduct|extensions?|absence|land acknowledg|courtesy|technology)\b/.test(text)) return 'policies-admin';
  if (/\b(?:instructors?|professors?|teaching assistants?|\btas?\b|contact|office hours?|teaching team|course staff|coordinator)\b/.test(text)) return 'contacts';
  if (gradingPolicy.test(text) || /\b(?:grading|grade(?:s)? (?:breakdown|distribution|scheme|scale)|marking|evaluation scheme|weighting|letter grade)\b/.test(text)) return 'grading-policy';
  if (/\b(?:schedule|calendar|timetable|weekly|week by week|class(?:es)? (?:times|meetings)|lecture (?:times|schedule)|important dates|course outline by week)\b/.test(text)) return 'schedule';
  if (/\b(?:assessments?|assignments?|evaluation|requirements|deliverables|exams?|tests?|quizz?es|projects?|course work|coursework|participation)\b/.test(text)) return 'assessments';
  if (/\b(?:readings?|texts?|textbooks?|materials?|resources?|topics?|content|modules?|bibliography)\b/.test(text)) return 'topics-readings';
  if (/\b(?:course (?:description|information|overview|objectives|details)|description|overview|learning (?:outcomes|objectives)|objectives|prerequisites?|calendar description|welcome|introduction)\b/.test(text)) return 'course-info';
  if (!head && block.position < 0.08) return 'course-info';
  return 'other';
}

export function sectionInput(block: SectionBlock): SectionInput {
  const { id: _id, box: _box, firstRow: _f, lastRow: _l, ...input } = block;
  return input;
}

export const sectionNumeric = ['position', 'tableFraction', 'emails', 'percents', 'dates', 'rowCount', 'headMatchesBody', 'bodyLength'];

export const sectionFieldWeights: Record<string, number> = {
  H: 1.25, H1: 0.9, H2: 1.15,
  BO: 1.2, BO2: 1.0,
  RULE: 1.35, CUE: 1.3,
  B: 0.9, _: 0.8,
};

export function featurizeSection(input: SectionInput): Featurized {
  const head = words(input.heading);
  const bodyWords = words(input.body);
  const bodyOpen = bodyWords.slice(0, 18);
  const normHead = input.heading.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const normBodyStart = input.body.slice(0, Math.max(40, input.heading.length + 20)).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const headMatchesBody = normHead.length >= 3 && normBodyStart.startsWith(normHead.slice(0, Math.min(normHead.length, 24))) ? 1 : 0;
  const noisyHead = !normHead || /^[\d.\s–—-]+$/.test(input.heading.trim()) || normHead.length <= 2;

  const ruleHead = ruleSectionKind(input);
  const ruleBodyOpen = ruleSectionKind({ heading: '', body: input.body.slice(0, 220), position: input.position });
  const ruleBodyFull = ruleSectionKind({ heading: '', body: input.body.slice(0, 450), position: input.position });
  const courseCodeOrNoiseHead = noisyHead || /^(?:[A-Z]{2,8}\s*\d{3,4}[A-Z0-9/-]*|\d+\s*(?:of\s*\d+)?|[-_=*•]{3,}|[A-Z]{1,4}\d{1,4}\s*[-–—]?.*)$/.test(input.heading.trim());

  const bodyLower = input.body.toLowerCase();
  const cues: string[] = [
    `RULE:head_${ruleHead}`,
    `RULE:body_${ruleBodyOpen}`,
    `RULE:bodyfull_${ruleBodyFull}`,
    head.length ? 'CUE:has_heading' : 'CUE:no_heading',
    headMatchesBody ? 'CUE:head_matches_body' : 'CUE:head_carried_over',
  ];
  if (noisyHead) cues.push('CUE:noisy_head');
  if (courseCodeOrNoiseHead) cues.push('CUE:course_code_or_noise_head');
  if (/\btotal\b.{0,15}100\s*%/i.test(input.body) || input.percents >= 3) cues.push('CUE:weight_table');
  if (/\b(?:a\+|a-|b\+|c\+|grade point|gpa|letter grade|numerical scale|85\s*[-–]\s*100)\b/i.test(bodyLower)) cues.push('CUE:letter_scale');
  if (/\b(?:academic integrity|plagiarism|accommodat|accessib|missed (?:work|exam)|late (?:submission|penalt|assignment)|copyright|privacy|land acknowledg|religious|senate)\b/i.test(bodyLower)) cues.push('CUE:policy_body');
  if (/\b(?:office hours?|instructor|professor|teaching assistant|@|coordinator)\b/i.test(bodyLower)) cues.push('CUE:contact_body');
  if (/\b(?:week\s*\d+|lecture\s*\d+|tentative schedule|class schedule|classes begin|reading week)\b/i.test(bodyLower)) cues.push('CUE:schedule_body');
  if (/\b(?:textbook|isbn|required (?:text|reading)|edition|chapters?\s+\d|bibliography)\b/i.test(bodyLower)) cues.push('CUE:readings_body');
  if (/\b(?:course description|prerequisite|learning outcome|course objective|calendar description|credit|antirequisite)\b/i.test(bodyLower)) cues.push('CUE:courseinfo_body');
  if (/\b(?:submission|submitted|rubric|will be held|covers content|final exam:|midterm|group assignment|assignment \d|essay|report|presentation)\b/i.test(bodyLower) && input.percents <= 1) {
    cues.push('CUE:assessment_prose');
  }
  if (!headMatchesBody && /\b(?:exam|assignment|project|quiz|lab|essay|presentation|paper|report|submission)\b/i.test(input.body.slice(0, 120))) {
    cues.push('CUE:carried_assessment_subblock');
  }
  if (input.position < 0.12) cues.push('CUE:top_of_doc');
  if (input.position > 0.70) cues.push('CUE:bottom_of_doc');

  return {
    tokens: [
      ...head.map(t => `H:${t}`),
      ...head.slice(0, 1).map(t => `H1:${t}`),
      ...bigrams(head, 'H2:'),
      ...bodyOpen.map(t => `BO:${t}`),
      ...bigrams(bodyOpen.slice(0, 12), 'BO2:'),
      ...bodyWords.slice(0, 80).map(t => `B:${t}`),
      ...cues,
    ],
    numeric: [
      input.position,
      input.tableFraction,
      Math.log1p(input.emails),
      Math.log1p(input.percents),
      Math.log1p(input.dates),
      Math.log1p(input.rowCount),
      headMatchesBody,
      Math.log1p(input.body.length),
    ],
  };
}
