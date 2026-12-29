import type { DraftAssessment, SourceEvidence } from './types';

const weight = /\b\d+(?:\.\d+)?\s*(?:%|percent\b)/i;
const summaryLine = /\d+(?:\.\d+)?\s*(?:%|percent)\s*[).;]*\s*$/i;
const timing = /\b(?:due(?!\s+to\b)|deadline|scheduled by|to be (?:announced|determined|scheduled)|TBA|TBD|exam(?:ination)? period)\b/i;
const instructions = /\b(?:submit|upload|hand in|instructions?|rubric|you will|you must|word limit)\b/i;

export function syllabusPassageKind(entry: SourceEvidence) {
  const text = entry.text;
  const heading = entry.heading ?? '';
  if (timing.test(text) || instructions.test(text)) return 'detail';
  if (/\b(?:schedule|calendar|weekly|timeline)\b/i.test(heading)) return 'schedule';
  if (summaryLine.test(text) || entry.method === 'table' && weight.test(text)) return 'summary';
  return 'other';
}

export function rankAssessmentEvidence(row: DraftAssessment, entries: SourceEvidence[], supportsDate?: (entry: SourceEvidence) => boolean) {
  return entries.map(entry => {
    const kind = syllabusPassageKind(entry);
    const score = (supportsDate?.(entry) ? 12 : 0) +
      (kind === 'detail' ? 6 : kind === 'schedule' && entry.method === 'table' ? 2 : kind === 'summary' ? -3 : 0) +
      (!row.aggregate && timing.test(entry.text) ? 3 : 0) +
      (instructions.test(entry.text) ? 1 : 0);
    return {entry, score};
  }).sort((a, b) => b.score - a.score).map(item => item.entry);
}
