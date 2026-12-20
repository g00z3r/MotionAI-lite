// Task: classify each heading block of a document into an academic section kind.
// The keyword rule below proposes labels for review and is also the baseline.
import { gradingPolicy } from '../../../server/features/academic/syllabusAssessments';
import type { LayoutFile } from '../interpreters';
import type { SectionKind } from '../schemas';
import { words, type Featurized } from './common';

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

export const sectionNumeric = ['position', 'tableFraction', 'emails', 'percents', 'dates', 'rowCount'];
export function featurizeSection(input: SectionInput): Featurized {
  const head = words(input.heading);
  return {
    tokens: [...head.map(t => `H:${t}`), ...head.slice(0, 1).map(t => `H1:${t}`), ...words(input.body).slice(0, 80).map(t => `B:${t}`), head.length ? 'HAS_HEADING' : 'NO_HEADING'],
    numeric: [input.position, input.tableFraction, Math.log1p(input.emails), Math.log1p(input.percents), Math.log1p(input.dates), Math.log1p(input.rowCount)],
  };
}
