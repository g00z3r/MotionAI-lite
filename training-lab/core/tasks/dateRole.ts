// Task: classify each date mention in a document as a deadline, a release date,
// a teaching-schedule date, or other. Gold labels derive from verified records
// (or explicit mention labels); the baseline derives from the interpreter's draft.
import type { StudentContext } from '../../../shared/types';
import { academicTitleKey } from '../../../shared/syllabusReview';
import { syllabusDates } from '../../../server/features/academic/syllabusDates';
import type { LayoutFile, LayoutRow, Period } from '../interpreters';
import type { DraftRecord } from '../records';
import type { DateRole, LabEvidence, RecordKind, RecordValue, Verification } from '../schemas';
import { boxesOverlap, words, type Featurized } from './common';

export interface DateMention {
  id: string; rowIndex: number; date: string; page: number; box?: LayoutRow['box'];
  text: string; before: string; after: string; previous: string; heading: string; cellText: string; cellRole: string;
  pageFraction: number; isTable: boolean; datesInRow: number; position: number;
  /** Days the date lies before the period start or after its end (0 inside; absent in v1 datasets). */
  outsideDays?: number;
}
export interface DateRoleInput extends Omit<DateMention, 'id' | 'box'> {}

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Character offset of the date's surface form in the row, or -1. */
export function surfaceIndex(text: string, date: string) {
  const [, m, d] = date.split('-').map(Number);
  const mon = monthNames[m - 1];
  const patterns = [
    new RegExp(`\\b${mon}[a-z]*\\.?\\s+0?${d}(?:st|nd|rd|th)?\\b`, 'i'),
    new RegExp(`\\b0?${d}(?:st|nd|rd|th)?\\s+${mon}[a-z]*\\b`, 'i'),
    new RegExp(`\\b${date}\\b`),
    new RegExp(`\\b0?${m}/0?${d}(?:/\\d{2,4})?\\b`),
    new RegExp(`\\b0?${d}/0?${m}(?:/\\d{2,4})?\\b`),
    new RegExp(`\\b${mon}[a-z]*\\.?\\s+\\d{1,2}\\s*(?:-|–|to)\\s*0?${d}\\b`, 'i'),
  ];
  for (const pattern of patterns) { const match = pattern.exec(text); if (match) return match.index; }
  return -1;
}

function cellRole(row: LayoutRow, cell?: LayoutRow['cells'][number]) {
  if (!cell || !row.tableColumns?.length) return 'none';
  return row.tableColumns.reduce((best, c) => Math.abs(c.x - cell.x) < Math.abs(best.x - cell.x) ? c : best).role;
}

const dayMs = 86_400_000;
export const daysOutside = (date: string, period: Period) => {
  const t = Date.parse(`${date}T00:00:00Z`), start = Date.parse(`${period.start}T00:00:00Z`), end = Date.parse(`${period.end}T00:00:00Z`);
  return t < start ? Math.round((start - t) / dayMs) : t > end ? Math.round((t - end) / dayMs) : 0;
};

export function dateMentions(layout: LayoutFile, period: Period, term: string | null | undefined): DateMention[] {
  const state = { semester: { id: 'lab', label: 'lab', start: period.start, end: period.end } } as StudentContext;
  const out: DateMention[] = [];
  const pages = Math.max(1, layout.pages || 1);
  layout.rows.forEach((row, rowIndex) => {
    if (row.furniture) return;
    const { dates } = syllabusDates(row.text, term ?? null, state, true);
    if (!dates.length) return;
    const previous = layout.rows.slice(Math.max(0, rowIndex - 3), rowIndex).filter(r => !r.furniture && r.page === row.page).map(r => r.text).join(' \n ').slice(-300);
    for (const date of dates) {
      const at = surfaceIndex(row.text, date);
      const before = at < 0 ? '' : row.text.slice(Math.max(0, at - 80), at);
      const after = at < 0 ? '' : row.text.slice(at, at + 80);
      let offset = 0;
      const cell = at < 0 ? undefined : row.cells.find(c => { const start = row.text.indexOf(c.text, offset); offset = Math.max(offset, start); return start >= 0 && start <= at && at < start + c.text.length + 1; });
      out.push({
        id: `${rowIndex}:${date}`, rowIndex, date, page: row.page, box: row.box, text: row.text.slice(0, 600), before, after, previous,
        heading: (row.heading ?? '').slice(0, 200), cellText: (cell?.text ?? '').slice(0, 200), cellRole: cellRole(row, cell),
        pageFraction: layout.pages ? row.page / pages : rowIndex / Math.max(1, layout.rows.length), isTable: row.method === 'table',
        datesInRow: dates.length, position: at < 0 ? -1 : at / Math.max(1, row.text.length), outsideDays: daysOutside(date, period),
      });
    }
  });
  return out;
}

interface GoldRecord { id: string; kind: RecordKind; value: RecordValue; evidence: LabEvidence[]; verification?: Verification }

const evidenceTouches = (evidence: LabEvidence[], mention: DateMention) => evidence.some(e =>
  e.rowIndex === mention.rowIndex || (e.page === mention.page && boxesOverlap(e.box, mention.box))
  || (e.text.length > 15 && (mention.text.includes(e.text.slice(0, 60)) || e.text.includes(mention.text.slice(0, 60)))));
/** The record's title appears in the date's row, or (for prose/detail layouts) in the few rows just above it. */
const titleInRow = (title: unknown, mention: DateMention) => {
  const key = academicTitleKey(String(title ?? ''));
  return key.length >= 4 && (academicTitleKey(mention.text).includes(key) || academicTitleKey(mention.previous).includes(key));
};

/**
 * Role implied by a set of records. `complete` means every dated record was reviewed,
 * so an unexplained date is genuinely 'other'; otherwise its role is unknown.
 */
export function deriveDateRole(mention: DateMention, records: GoldRecord[], complete: boolean): { label: DateRole; records: string[] } | undefined {
  const linked = (r: GoldRecord) => evidenceTouches(r.evidence, mention) || titleInRow(r.value.title, mention);
  const deadline = records.filter(r => r.kind === 'assessment' && r.value.dueDate === mention.date && linked(r));
  if (deadline.length) return { label: 'deadline', records: deadline.map(r => r.id) };
  const release = records.filter(r => r.kind === 'assessment' && r.value.releaseDate === mention.date && linked(r));
  if (release.length) return { label: 'release', records: release.map(r => r.id) };
  const schedule = records.filter(r => (r.kind === 'exception' && String(r.value.startDate) <= mention.date && mention.date <= String(r.value.endDate ?? r.value.startDate)
    || r.kind === 'activity' && (r.value.startDate === mention.date || r.value.endDate === mention.date)) && evidenceTouches(r.evidence, mention));
  if (schedule.length) return { label: 'teaching-schedule', records: schedule.map(r => r.id) };
  return complete ? { label: 'other', records: [] } : undefined;
}

export const baselineDateRole = (mention: DateMention, draft: DraftRecord[]) => deriveDateRole(mention, draft, true)!.label;

export function mentionInput(m: DateMention): DateRoleInput {
  const { id: _id, box: _box, ...input } = m;
  return input;
}

const cue = (text: string, prefix: string) => [
  /\b(?:due|deadline|submit(?:ted|ssion)?|hand(?:ed)? in|by)\b/i.test(text) && `${prefix}due`,
  /\b(?:release[ds]?|available|posted|distributed|assigned|opens?|handed out|out)\b/i.test(text) && `${prefix}release`,
  /\b(?:lecture|class(?:es)?|week|tutorial|lab|seminar|holiday|break|recess|no class)\b/i.test(text) && `${prefix}schedule`,
  /\b(?:exam|test|midterm|quiz|final)\b/i.test(text) && `${prefix}exam`,
].filter((v): v is string => !!v);

export const dateRoleNumeric = ['pageFraction', 'isTable', 'datesInRow', 'position', 'rowLength', 'outsidePeriod'];
const outsideBucket = (days: number) => days === 0 ? 'in' : days <= 14 ? 'edge' : days <= 120 ? 'near' : 'far';
export function featurizeDateRole(input: DateRoleInput): Featurized {
  const before = words(input.before).slice(-8), after = words(input.after).slice(1, 9);
  const tokens = [
    ...before.map(t => `L:${t}`), ...after.map(t => `R:${t}`),
    ...before.slice(-2).map(t => `L2:${t}`),
    ...words(input.text).map(t => `W:${t}`), ...words(input.heading).map(t => `H:${t}`), ...words(input.cellText).map(t => `C:${t}`),
    ...words(input.previous).slice(-12).map(t => `P:${t}`), ...cue(input.previous, 'CUEP:'),
    `COL:${input.cellRole}`, ...cue(input.before, 'CUEL:'), ...cue(input.text, 'CUEW:'), ...cue(input.heading, 'CUEH:'),
    `OUT:${outsideBucket(input.outsideDays ?? 0)}`,
  ];
  return { tokens, numeric: [input.pageFraction, input.isTable ? 1 : 0, Math.min(10, input.datesInRow), input.position, Math.log1p(input.text.length), Math.log1p(Math.min(3650, input.outsideDays ?? 0))] };
}
