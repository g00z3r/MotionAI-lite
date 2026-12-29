import type { DraftAssessment, SourceEvidence } from '../../../shared/types';
import { rowEvidence, type PdfRow } from './pdfLayout';
import type { syllabusDates } from './syllabusDates';

type ParseDates = (text: string) => ReturnType<typeof syllabusDates>;

const ORDINAL_MARKER = /(?:^|[.!?;]\s+)(?:(?:the\s+)?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|final)\s+(?:phase|part|step|stage|component|deliverable|milestone|section|element|one|is)\b|(?:phase|part|step|stage|component)\s+(1|2|3|4|5|one|two|three|four|five)\b)/gi;

const DELIVERABLE_NOUN = /\b(annotated\s+bibliography|literature\s+review|problem\s+statement|case\s+study|research\s+paper|research\s+proposal|action\s+plan|memorandum|memo|report|proposal|outline|essay|paper|reflection|presentation|poster|portfolio|draft|critique|review|analysis|brief|statement|plan|pitch|prototype|summary)\b/i;

const COMPANION_CUE = /\b(?:accompanied\s+by|along\s+with|plus|followed\s+by|with\s+a\s+(?:brief|short))\s+(?:a\s+|an\s+)?(?:(?:brief|short|written|typed|one-page|1-page|two-page|2-page)\s+)*([a-z][a-z -]{2,35}?)(?=\s*(?:\(|,|;|\.|\babout\b|\bthat\b|\bwhich\b|\bon\b|\bregarding\b|\bdue\b|$))/i;

const RELEASE_OR_POLICY_CUE = /\b(?:releas(?:e|ed|es)|opens?|available|posted|distributed|grace\s+period|late\s+(?:penalt|submission|cutoff|assignment)|extension|reschedul|make[ -]?up|unless|except|optional|alternat(?:e|ive))\b/i;

const DUE_CLAUSES = [
  /\(\s*due(?!\s+to\b)(?:\s+on|\s+by)?\s+([^)]{3,60})\)/gi,
  /\b(?:this\s+(?:[\w-]+\s+){0,2})?(?:is|will\s+be)\s+due(?!\s+to\b)(?:\s+on|\s+by)?\s+([^.!?;)]{3,65})/gi,
  /\b(?:due(?!\s+to\b)(?:\s+date)?|deadline|submit(?:ted)?\s+(?:by|on))\s*[:–—-]?\s*([^.!?;)]{3,65})/gi,
];

function uniqueEvidence(entries: SourceEvidence[]): SourceEvidence[] {
  const seen = new Set<string>();
  const out: SourceEvidence[] = [];
  for (const e of entries) {
    const k = `${e.page}|${e.locator ?? ''}|${e.box?.x ?? ''}|${e.box?.y ?? ''}|${e.text}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(e);
  }
  return out;
}

function capitalize(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').replace(/^[\s,.:;–—-]+|[\s,.:;–—-]+$/g, '').trim();
  if (!trimmed) return '';
  return trimmed.replace(/^\p{L}/u, c => c.toUpperCase()).slice(0, 120);
}

function cleanModifier(raw: string): string {
  return raw
    .replace(/\b(?:potential|possible|proposed|various|different|your|their|our|the|a|an)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractDeliverableTitle(slice: string): string | undefined {
  const firstSentence = slice.split(/[.!?](?:\s+|$)/)[0] ?? slice;
  // 1. Explicit quoted deliverable name in the opening sentence (e.g. “problem statement”)
  const quoted = firstSentence.match(/[“"]([^”"]{3,75})[”"]/);
  if (quoted) {
    const q = capitalize(quoted[1]);
    if (q.length >= 4 && !/^(?:memo|paper|report|essay|project|assignment)$/i.test(q)) {
      return q;
    }
  }

  // 2. Named deliverable noun phrase in the opening sentence
  const bodyMatch = firstSentence.match(
    /(?:is(?:\s+to\s+(?:write|submit|create|prepare|develop|complete|produce|deliver|present|draft|design))?|consists\s+of|involves(?:\s+writing|\s+creating|\s+submitting)?|requires(?:\s+a|\s+an)?|[:–—-])\s+(?:a\s+|an\s+|the\s+)?([^.!?]{3,160})/i,
  );
  const candidateClause = (bodyMatch?.[1] ?? firstSentence)
    .replace(/^(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ]?(?:page|word|minute|paragraph|part)\s+|(?:short|brief|written|typed|formal|individual|group|final)\s+)+/i, '')
    .trim();

  const nounMatch = DELIVERABLE_NOUN.exec(candidateClause);
  if (!nounMatch) return undefined;

  const noun = nounMatch[1].replace(/\s+/g, ' ').trim();
  const beforeNoun = candidateClause.slice(0, nounMatch.index).trim();
  const afterNoun = candidateClause.slice(nounMatch.index + nounMatch[0].length);

  let baseTitle = noun;
  // Leading adjectives before the noun (e.g., "analytical essay", "final report")
  const leadWords = beforeNoun
    .replace(/^(?:a|an|the|your|our|to\s+\w+\s+(?:a|an|the)?)\s+/i, '')
    .replace(/(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)[- ]?(?:page|word|minute)\s+/gi, '')
    .trim();
  if (leadWords && leadWords.split(/\s+/).length <= 3 && /^[\p{L}\d -]+$/u.test(leadWords)) {
    baseTitle = `${leadWords} ${noun}`;
  } else {
    // Trailing "of <topic>" modifier (e.g., "memo of potential action pathways" -> "Action pathways memo")
    const ofMatch = afterNoun.match(/^\s+of\s+([\p{L}\d -]{3,48}?)(?=\s*(?:,|;|\(|\bin\s+light\b|\bthat\b|\bwhich\b|\babout\b|\bfor\b|\bdue\b|\baccompanied\b|\balong\b|\band\b|$))/iu);
    if (ofMatch) {
      const mod = cleanModifier(ofMatch[1]);
      if (mod && mod.split(/\s+/).length <= 4) {
        baseTitle = `${mod} ${noun}`;
      }
    }
  }

  // Companion deliverable in the same sentence (e.g., "accompanied by a brief reflection")
  const companion = firstSentence.match(COMPANION_CUE);
  if (companion) {
    const compNoun = DELIVERABLE_NOUN.exec(companion[1])?.[1];
    if (compNoun && !baseTitle.toLowerCase().includes(compNoun.toLowerCase())) {
      baseTitle = `${baseTitle} & ${compNoun.toLowerCase()}`;
    }
  }

  return capitalize(baseTitle);
}

interface ExtractedPhase {
  ordinalIndex: number;
  title: string;
  explicitTitle: boolean;
  rows: PdfRow[];
  proseDates: { date: string; evidence: SourceEvidence[] }[];
  explicitWeight: number | null;
}

function extractPhaseWeight(slice: string, parentWeight: number | null): number | null {
  const matches = [...slice.matchAll(/(?:\bworth\s+(\d{1,3}(?:\.\d+)?)\s*%|\(\s*(\d{1,3}(?:\.\d+)?)\s*%\s*\)|\b(\d{1,3}(?:\.\d+)?)\s*%\s+of\s+(?:the\s+)?(?:final|course|total)\s+grade\b)/gi)];
  const valid = [...new Set(matches.map(m => Number(m[1] ?? m[2] ?? m[3])).filter(n =>
    Number.isFinite(n) && n > 0 && n <= 100 && (parentWeight == null || n < parentWeight - 0.01)
  ))];
  return valid.length === 1 ? valid[0] : null;
}

export function extractPhasedDeliverables(
  block: PdfRow[],
  parentTitle: string,
  parentWeight: number | null,
  summaryDates: string[],
  summaryEvidence: SourceEvidence[],
  parseDates: ParseDates,
): DraftAssessment[] | null {
  if (block.length < 2) return null;

  // Build joined prose with exact character ranges for each PdfRow
  const spans: { row: PdfRow; start: number; end: number }[] = [];
  let cursor = 0;
  for (const row of block) {
    const text = row.text;
    const start = cursor;
    const end = start + text.length;
    spans.push({ row, start, end });
    cursor = end + 1;
  }
  const prose = block.map(r => r.text).join(' ');
  const rowsForSpan = (start: number, end: number): PdfRow[] =>
    spans.filter(s => s.end > start && s.start < end).map(s => s.row);

  // Skip the opening summary sentence when looking for phase/part markers
  const summaryEnd = prose.search(/[.!?]\s+(?=[A-Z])/);
  const searchOffset = summaryEnd > 0 ? summaryEnd : 0;
  const body = prose.slice(searchOffset);

  const markers: { index: number }[] = [];
  for (const m of body.matchAll(ORDINAL_MARKER)) {
    if (m.index !== undefined) {
      markers.push({ index: searchOffset + m.index });
    }
  }
  if (markers.length < 2) return null;

  const phases: ExtractedPhase[] = [];
  for (let k = 0; k < markers.length; k++) {
    const sliceStart = markers[k].index;
    const sliceEnd = k + 1 < markers.length ? markers[k + 1].index : prose.length;
    const slice = prose.slice(sliceStart, sliceEnd).replace(/^[.!?;]\s+/, '');
    const sliceActualStart = sliceEnd - slice.length;
    const sliceRows = rowsForSpan(sliceActualStart, sliceEnd);

    const extractedName = extractDeliverableTitle(slice);
    const title = extractedName ?? `${parentTitle.slice(0, 140)} (Part ${k + 1})`;

    // Extract explicit due dates mentioned inside this phase's own slice
    const foundByDate = new Map<string, SourceEvidence[]>();
    for (const pattern of DUE_CLAUSES) {
      for (const m of slice.matchAll(pattern)) {
        const clause = m[1] ?? '';
        if (!clause || RELEASE_OR_POLICY_CUE.test(clause)) continue;
        if (/\b(?:or|either)\b/i.test(clause)) continue;
        const parsed = parseDates(clause);
        if (parsed.dates.length !== 1 || parsed.options.length > 0) continue;
        const date = parsed.dates[0];
        const matchStart = sliceActualStart + (m.index ?? 0);
        const matchEnd = matchStart + m[0].length;
        const ev = rowsForSpan(matchStart, matchEnd).map(rowEvidence);
        const existing = foundByDate.get(date) ?? [];
        foundByDate.set(date, uniqueEvidence([...existing, ...ev]));
      }
    }

    phases.push({
      ordinalIndex: k,
      title,
      explicitTitle: !!extractedName,
      rows: sliceRows,
      proseDates: [...foundByDate.entries()].map(([date, evidence]) => ({ date, evidence })),
      explicitWeight: extractPhaseWeight(slice, parentWeight),
    });
  }

  // Require at least one source-backed deliverable title (not all generic fallbacks)
  if (!phases.some(p => p.explicitTitle)) return null;

  // Reconcile summary dates with per-phase prose dates
  const claimedSummary = new Set<number>();
  const results: (DraftAssessment | null)[] = phases.map(() => null);

  // Pass 1: Corroborated dates (phase's own description matches a summary date)
  for (let k = 0; k < phases.length; k++) {
    const phase = phases[k];
    if (phase.proseDates.length !== 1) continue;
    const pd = phase.proseDates[0];
    const sumIdx = summaryDates.findIndex((d, idx) => d === pd.date && !claimedSummary.has(idx));
    if (sumIdx >= 0) {
      claimedSummary.add(sumIdx);
      const evidence = uniqueEvidence([...phase.rows.map(rowEvidence), ...summaryEvidence]);
      results[k] = {
        title: phase.title,
        dueDate: pd.date,
        weightPercent: phase.explicitWeight,
        aggregate: false,
        parentTitle,
        deadlineStatus: 'stated',
        evidence,
        quality: { status: 'confident', reasons: [] },
      };
    }
  }

  // Pass 2: Phase has its own prose date that disagrees with its corresponding unclaimed summary date
  for (let k = 0; k < phases.length; k++) {
    if (results[k]) continue;
    const phase = phases[k];
    if (phase.proseDates.length !== 1) continue;
    const pd = phase.proseDates[0];
    const hasPositionalSummary = summaryDates.length === phases.length && !claimedSummary.has(k);
    if (hasPositionalSummary && summaryDates[k] !== pd.date) {
      claimedSummary.add(k);
      const evidence = uniqueEvidence([...phase.rows.map(rowEvidence), ...summaryEvidence]);
      results[k] = {
        title: phase.title,
        dueDate: null,
        weightPercent: phase.explicitWeight,
        aggregate: false,
        parentTitle,
        deadlineStatus: 'conflicting',
        dateOptions: [pd.date, summaryDates[k]],
        evidence,
        quality: {
          status: 'conflicting',
          reasons: ['The grading summary and detailed instructions give different deadlines.'],
        },
      };
    } else {
      const evidence = uniqueEvidence(phase.rows.map(rowEvidence));
      results[k] = {
        title: phase.title,
        dueDate: pd.date,
        weightPercent: phase.explicitWeight,
        aggregate: false,
        parentTitle,
        deadlineStatus: 'stated',
        evidence,
        quality: { status: 'confident', reasons: [] },
      };
    }
  }

  // Pass 3: Remaining undated phases vs remaining unclaimed summary dates
  // Equal count alone NEVER auto-assigns a final dueDate — surface proposed pairing for review.
  const remainingSummary = summaryDates.filter((_, idx) => !claimedSummary.has(idx));
  for (let k = 0; k < phases.length; k++) {
    if (results[k]) continue;
    const phase = phases[k];
    if (phase.proseDates.length > 1) {
      const opts = phase.proseDates.map(p => p.date);
      results[k] = {
        title: phase.title,
        dueDate: null,
        weightPercent: phase.explicitWeight,
        aggregate: false,
        parentTitle,
        deadlineStatus: 'conflicting',
        dateOptions: opts,
        evidence: uniqueEvidence([...phase.rows.map(rowEvidence), ...summaryEvidence]),
        quality: { status: 'conflicting', reasons: ['Multiple deadlines are stated in this deliverable description.'] },
      };
    } else if (remainingSummary.length > 0) {
      const positional = summaryDates.length === phases.length && !claimedSummary.has(k) ? summaryDates[k] : undefined;
      const ordered = positional
        ? [positional, ...remainingSummary.filter(d => d !== positional)]
        : [...remainingSummary];
      results[k] = {
        title: phase.title,
        dueDate: null,
        weightPercent: phase.explicitWeight,
        aggregate: false,
        parentTitle,
        deadlineStatus: 'ambiguous',
        dateOptions: ordered,
        evidence: uniqueEvidence([...phase.rows.map(rowEvidence), ...summaryEvidence]),
        quality: {
          status: 'uncertain',
          reasons: [
            remainingSummary.length > 1
              ? 'Multiple dates are listed for this group; confirm which date belongs to this deliverable.'
              : 'The grading summary lists a date for this group; confirm that it belongs to this deliverable.',
          ],
        },
      };
    } else {
      results[k] = {
        title: phase.title,
        dueDate: null,
        weightPercent: phase.explicitWeight,
        aggregate: false,
        parentTitle,
        deadlineStatus: 'unknown',
        evidence: uniqueEvidence(phase.rows.map(rowEvidence)),
        quality: { status: 'missing', reasons: [] },
      };
    }
  }

  return results.filter((item): item is DraftAssessment => item !== null);
}
