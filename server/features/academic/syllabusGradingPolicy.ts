import type { DraftAssessment, GradingPolicy, GradingRule, GradingScheme, SourceEvidence } from '../../../shared/types';
import { rowEvidence, type PdfRow } from './pdfLayout';
import { gradingSelection } from '../../../shared/gradingEngine';
import { assessmentFromEvidence, assessmentLabel, nonAssessmentRow } from './syllabusAssessments';

const WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

function parseNum(token: string): number | undefined {
  const n = Number(token);
  if (Number.isFinite(n) && n > 0) return n;
  return WORDS[token.toLowerCase()];
}

const NUM_TOKEN = '(\\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';

function inferMatchPattern(label: string): string {
  const clean = label
    .replace(/^\s*[-•▪●*]\s*/, '')
    .replace(/\b(?:best|top|lowest|highest)\s+\w+\s+(?:of|out of)\s+\w+\b/gi, '')
    .replace(new RegExp(`^\\s*${NUM_TOKEN}\\s+`, 'i'), '')
    .replace(/\([^)]*\)/g, '')
    .replace(/[:–—].*$/, '')
    .replace(/\b(?:worth|combined|each|apiece|dropped|drop)\b.*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (/mid[- ]?term/i.test(clean)) return 'midterm';
  if (/final/i.test(clean)) return 'final exam';
  if (/assignment/i.test(clean)) return 'assignment';
  if (/quiz/i.test(clean)) return 'quiz';
  if (/lab/i.test(clean)) return 'lab';
  if (/project/i.test(clean)) return 'project';
  if (/essay/i.test(clean)) return 'essay';
  if (/test/i.test(clean)) return 'test';
  return clean || label.slice(0, 60);
}

function parseRuleLine(raw: string): GradingRule | null {
  const text = raw.replace(/^\s*[-•▪●*]\s*/, '').trim();
  if (!text || text.length > 220) return null;
  if (/^[.,;:!?]/.test(text)) return null;
  if (/\b(?:transfers?\s+to|does\s+not\s+create|msaf|approved\s+relief|deferred|policy)\b/i.test(text)) return null;

  // 1. Best N of M: "Assignments: best 5 of 6, worth 10%", "Top 4 of 5 labs (20%)", "Best 8 out of 10 tutorials, 10%"
  const bestOf = text.match(
    new RegExp(`\\b(?:best|top|highest)\\s+${NUM_TOKEN}\\s+(?:of|out of)\\s+${NUM_TOKEN}\\b`, 'i'),
  );
  const weightMatch = text.match(/\b(\d+(?:\.\d+)?)\s*%(?:\s*(each|apiece|combined|total)\b)?/i);
  if (bestOf && weightMatch) {
    const count = parseNum(bestOf[1]);
    const ofCount = parseNum(bestOf[2]);
    const pct = Number(weightMatch[1]);
    const isEach = /^each|apiece$/i.test(weightMatch[2] ?? '');
    if (count && ofCount && count <= ofCount && pct > 0 && pct <= 100) {
      const total = isEach ? pct * count : pct;
      return {
        kind: 'bestOf',
        label: text.slice(0, 140),
        matchPattern: inferMatchPattern(text),
        weightPercent: total,
        count,
        of: ofCount,
        perItemWeight: isEach ? pct : undefined,
      };
    }
  }

  // 2. Drop lowest N of M: "Quizzes (lowest 1 of 4 dropped): 20%", "Drop lowest 2 of 6 labs (20%)", "Lowest quiz dropped: 15%"
  const dropLowest = text.match(
    new RegExp(
      `\\b(?:drop(?:ping|ped)?\\s+(?:the\\s+|your\\s+)?lowest(?:\\s+${NUM_TOKEN})?(?:\\s+(?:of|out of)\\s+${NUM_TOKEN})?|lowest(?:\\s+${NUM_TOKEN})?(?:\\s+(?:of|out of)\\s+${NUM_TOKEN})?\\s+(?:[a-z]+\\s+){0,2}?(?:is\\s+|will\\s+be\\s+)?dropped)\\b`,
      'i',
    ),
  );
  if (dropLowest && weightMatch) {
    const dropCount = parseNum(dropLowest[1] || dropLowest[3] || '1') ?? 1;
    const ofCount = dropLowest[2] ? parseNum(dropLowest[2]) : dropLowest[4] ? parseNum(dropLowest[4]) : undefined;
    const pct = Number(weightMatch[1]);
    if (dropCount && pct > 0 && pct <= 100) {
      return {
        kind: 'dropLowest',
        label: text.slice(0, 140),
        matchPattern: inferMatchPattern(text),
        weightPercent: pct,
        dropCount,
        of: ofCount,
      };
    }
  }

  // 3. Counted each: "Three midterms: 15% each"
  const countedEach = text.match(
    new RegExp(`^${NUM_TOKEN}\\s+([A-Za-z][A-Za-z -]{2,40})\\s*[:–—-]?\\s*(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:each|apiece)\\b`, 'i'),
  );
  if (countedEach) {
    const count = parseNum(countedEach[1]);
    const perItem = Number(countedEach[3]);
    if (count && perItem > 0 && count * perItem <= 100) {
      return {
        kind: 'standard',
        label: text.slice(0, 140),
        matchPattern: inferMatchPattern(countedEach[2]),
        weightPercent: count * perItem,
        count,
        perItemWeight: perItem,
      };
    }
  }

  // 4. Standard single component: "Final exam: 45%" or "Midterm: 30%, October 20"
  if (weightMatch) {
    const pct = Number(weightMatch[1]);
    if (pct > 0 && pct <= 100 && /\b(?:exams?|midterms?|tests?|assignments?|quiz(?:zes)?|labs?|tutorials?|projects?|essays?|papers?|participation|presentations?|reports?|journals?|reflections?)\b/i.test(text)) {
      return {
        kind: 'standard',
        label: text.slice(0, 140),
        matchPattern: inferMatchPattern(text),
        weightPercent: pct,
      };
    }
  }

  return null;
}

const schemeHeader = /^\s*(?:Grading\s+)?(?:Option|Scheme|Method|Plan)\s+([A-Z1-9])(?:\s*(?:\([^)]{1,40}\)|[–—-]\s*[A-Za-z][^:]{1,40}))?\s*[:–—-]?\s*$/i;
const schemeColHeader = /^(?:Grading\s+)?(?:Option|Scheme|Method|Plan)\s+([A-Z1-9])(?:\s*(?:\([^)]{1,40}\)|[–—-]\s*[A-Za-z][^:]{1,40}))?$/i;
const conditionalPassRule = /\b(?:must\s+(?:pass|achieve|obtain|earn|score)\s+(?:at\s+least\s+\d+%?\s+on\s+)?(?:the\s+)?final|passing\s+(?:grade|mark)\s+on\s+the\s+final\s+(?:exam\s+)?is\s+required|fail(?:ure)?\s+(?:on|of)\s+the\s+final\s+(?:exam\s+)?(?:results\s+in|means)\s+(?:an?\s+automatic\s+)?fail)\b/i;

function splitTableCells(row: PdfRow): string[] {
  const byTab = row.text.split(/\t+/).map(c => c.trim()).filter(Boolean);
  if (byTab.length >= 2) return byTab;
  if (row.cells && row.cells.length >= 2) return row.cells.map(c => c.text.trim()).filter(Boolean);
  return row.text.split(/\s{2,}/).map(c => c.trim()).filter(Boolean);
}

function parseTabularSchemeRule(component: string, cell: string): GradingRule | null {
  const pctMatch = cell.match(/(\d+(?:\.\d+)?)\s*%/);
  if (!pctMatch) return null;
  const pct = Number(pctMatch[1]);
  if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return null;

  const combined = `${component} ${cell}`;
  const matchPattern = inferMatchPattern(component);
  const label = `${component}: ${cell}`.slice(0, 140);

  // Check for best N of M in either the cell or the component label
  const bestOf = combined.match(
    new RegExp(`\\b(?:best|top|highest)\\s+${NUM_TOKEN}\\s+(?:of|out of)\\s+${NUM_TOKEN}\\b`, 'i'),
  );
  if (bestOf) {
    const count = parseNum(bestOf[1]);
    const ofCount = parseNum(bestOf[2]);
    if (count && ofCount && count <= ofCount) {
      return { kind: 'bestOf', label, matchPattern, weightPercent: pct, count, of: ofCount };
    }
  }

  // Check for drop lowest N of M in either the cell or the component label
  const dropLowest = combined.match(
    new RegExp(
      `\\b(?:drop(?:ping|ped)?\\s+(?:the\\s+|your\\s+)?lowest(?:\\s+${NUM_TOKEN})?(?:\\s+(?:of|out of)\\s+${NUM_TOKEN})?|lowest(?:\\s+${NUM_TOKEN})?(?:\\s+(?:of|out of)\\s+${NUM_TOKEN})?\\s+(?:[a-z]+\\s+){0,2}?(?:is\\s+|will\\s+be\\s+)?dropped)\\b`,
      'i',
    ),
  );
  if (dropLowest) {
    const dropCount = parseNum(dropLowest[1] || dropLowest[3] || '1') ?? 1;
    const ofCount = dropLowest[2] ? parseNum(dropLowest[2]) : dropLowest[4] ? parseNum(dropLowest[4]) : undefined;
    return { kind: 'dropLowest', label, matchPattern, weightPercent: pct, dropCount, of: ofCount };
  }

  // Standard component (optionally with per-item weight like "45% (15% each)")
  const perItemMatch = cell.match(/(\d+(?:\.\d+)?)\s*%\s*(?:each|apiece)\b/i);
  const perItemWeight = perItemMatch ? Number(perItemMatch[1]) : undefined;
  const countMatch = component.match(/\((\d{1,2})\)/);
  const count = countMatch ? Number(countMatch[1]) : undefined;
  return {
    kind: 'standard',
    label,
    matchPattern,
    weightPercent: pct,
    ...(count ? { count } : {}),
    ...(perItemWeight ? { perItemWeight } : {}),
  };
}

export interface ExtractedGradingPolicyResult {
  policy: GradingPolicy;
  schemeRowTexts: Set<string>;
}

export function corroboratesBestOfGroup(summary: DraftAssessment, group: DraftAssessment, schemes: GradingScheme[]) {
  const pattern = inferMatchPattern(group.title);
  const rules = schemes.map(scheme => scheme.rules.find(rule => rule.matchPattern === pattern));
  const rule = rules[0];
  if (rule?.kind !== 'bestOf' || !rule.count || !rule.of ||
      rules.some(item => item?.kind !== 'bestOf' || item.count !== rule.count || item.of !== rule.of ||
        item.weightPercent !== group.weightPercent)) return false;
  return summary.evidence?.some(entry => {
    const parts = entry.text.match(new RegExp(`^${NUM_TOKEN}\\s+([a-z ]{2,30})\\b[^.]{0,90}\\.\\s*Best\\s+${NUM_TOKEN}\\s+count\\b`, 'i'));
    return parts && inferMatchPattern(parts[2]) === pattern && parseNum(parts[1]) === rule.of && parseNum(parts[3]) === rule.count;
  }) ?? false;
}

export function pointsGrading(
  rows: PdfRow[], sections: ReadonlyMap<number, PdfRow>, parseDates: Parameters<typeof assessmentFromEvidence>[3],
) {
  const entries: {title: string; points: number; sources: PdfRow[]; section: PdfRow; aggregate: boolean; each?: number}[] = [];
  const totals: {points: number; row: PdfRow; section: PdfRow}[] = [];
  const label = /^\s*(?:[•▪◦●*]|\d+[.)]|[-–—])?\s*(.{2,100}?)\s*(?:\(\s*|[:–—-]\s*|\t+)(?:(?:worth|total(?: of)?)\s+)?(\d+(?:\.\d+)?)\s*(points?|marks?)\b/i;
  const capped = /\b(?:grade|score|total)\s*[:=]\s*(?:min|max)\s*\(/i;
  const hasCap = [...sections.keys()].some(index => capped.test(rows[index].text));
  for (const [index, row] of rows.entries()) {
    if (nonAssessmentRow(row.text)) continue;
    const lead = rows[index - 1];
    const shortExam = lead && /^(?:mid[- ]?term|final|term test)(?:\s+(?:exam(?:ination)?|test))?\s*$/i.test(lead.text);
    const precedingEntry = entries.at(-1);
    const recentCap = shortExam && hasCap && precedingEntry && row.page - precedingEntry.section.page <= 1 && precedingEntry;
    const section = sections.get(index) ?? (recentCap && recentCap.section);
    if (!section) continue;
    const total = /^\s*(?:(?:course|overall)\s+)?total(?:\s+(?:points|marks)(?:\s+available)?)?\s*(?:[:=–-]|\bis\b)\s*(\d+(?:\.\d+)?)(?:\s*(?:points|marks))?\s*\.?\s*$/i.exec(row.text);
    if (total && !/%/.test(row.text) && (/\b(?:points|marks)\b/i.test(row.text) || total[0].includes(':'))) {
      if (Number(total[1]) > 0) totals.push({points: Number(total[1]), row, section});
      continue;
    }
    const match = label.exec(row.text);
    // A capped scheme can state available points as a range. Its component
    // caps are evidence of grading, but do not imply a course denominator.
    const range = !match && /^\s*[•▪◦●*]?\s*(.{2,100}?)\s*:\s*\[\s*0\s*,\s*(\d+(?:\.\d+)?)\s*\]\s*$/.exec(row.text);
    const standalone = !match && !range && /^\s*(\d+(?:\.\d+)?)\s*(?:points?|marks?)\s*\.?\s*$/i.exec(row.text);
    const separate = standalone && lead && lead.page === row.page && (sections.get(index - 1) === section || shortExam) &&
      lead.box.y - row.box.y <= Math.max(24, lead.box.height * 2.2) && lead.cells.length === 1;
    const title = assessmentLabel(match?.[1] || (range && range[1]) || (separate && lead.text) || '');
    if (!title) continue;
    const points = Number(match?.[2] || (range && range[2]) || (standalone && standalone[1]));
    const aggregate = /\b(?:assignments|quizzes|tests|labs|webwork|homework|participation)\b/i.test(title);
    const each = /\beach\s+(?:worth\s+)?(\d+(?:\.\d+)?)\s*(?:points?|marks?)\b/i.exec(row.text);
    entries.push({title, points, sources: separate ? [lead, row] : [row], section, aggregate, each: each ? Number(each[1]) : undefined});
  }
  if (!entries.length) return undefined;
  const assessments: DraftAssessment[] = entries.map(entry => {
    const denominators = totals.filter(total => total.section === entry.section);
    const total = denominators[0];
    const grounded = !hasCap && total && denominators.every(other => other.points === total.points) &&
      entries.filter(other => other.section === entry.section).reduce((sum, other) => sum + other.points, 0) <= total.points + .001;
    const weight = grounded ? Math.round(entry.points / total.points * 10000) / 100 : null;
    const assessment = assessmentFromEvidence(entry.title, weight, '', parseDates,
      [...entry.sources, ...(grounded ? [total.row] : [])].map(rowEvidence), entry.aggregate);
    const count = entry.each ? entry.points / entry.each : 0;
    if (entry.aggregate && Number.isInteger(count) && count > 1 && count <= 150) {
      assessment.flexible = {count, itemWeight: grounded ? Math.round(entry.each! / total.points * 10000) / 100 : undefined};
    }
    return assessment;
  });
  const policy: GradingPolicy = {
    mode: 'informational', executable: false,
    limitationNote: 'This syllabus states grading in points or marks. Review the source for the grading rules.',
    evidence: [...totals.map(total => total.row), ...entries.flatMap(entry => entry.sources)].slice(0, 20).map(rowEvidence),
  };
  return { assessments, policy };
}

export function extractGradingPolicyWithRows(rows: PdfRow[]): ExtractedGradingPolicyResult | undefined {
  const fullText = rows.map(r => r.text).join('\n');
  const evidence: SourceEvidence[] = [];
  const schemeRowTexts = new Set<string>();
  const hasConditionalPass = conditionalPassRule.test(fullText);
  const selectionEvidence = rows.filter(row => gradingSelection(row.text)).slice(0,3).map(rowEvidence);

  // Pass 0: Tabular multi-scheme grading table (e.g. "Evaluation | Option A | Option B")
  for (let i = 0; i < rows.length; i++) {
    const headerCells = splitTableCells(rows[i]);
    if (headerCells.length < 3) continue;
    const schemeCols: Array<{ colIndex: number; id: string; label: string; rules: GradingRule[] }> = [];
    for (let c = 1; c < headerCells.length; c++) {
      const m = headerCells[c].match(schemeColHeader);
      if (m) {
        schemeCols.push({
          colIndex: c,
          id: `scheme-${m[1].toLowerCase()}`,
          label: headerCells[c],
          rules: [],
        });
      }
    }
    if (schemeCols.length < 2) continue;

    const tableEvidence: SourceEvidence[] = [rowEvidence(rows[i])];
    const tableRowTexts = new Set<string>([rows[i].text]);
    for (let j = i + 1; j < Math.min(rows.length, i + 12); j++) {
      const line = rows[j].text.trim();
      if (!line) break;
      if (/^(?:schedule|course schedule|important dates|policies|readings|topics|your final mark)\b/i.test(line)) break;
      const cells = splitTableCells(rows[j]);
      if (cells.length < schemeCols[schemeCols.length - 1].colIndex + 1) break;
      const component = cells[0];
      if (/^(?:total|sum)\b/i.test(component)) break;
      let matchedAny = false;
      for (const col of schemeCols) {
        const rule = parseTabularSchemeRule(component, cells[col.colIndex]);
        if (rule) {
          col.rules.push(rule);
          matchedAny = true;
        }
      }
      if (!matchedAny) break;
      tableEvidence.push(rowEvidence(rows[j]));
      tableRowTexts.add(rows[j].text);
    }

    if (schemeCols.every(col => col.rules.length >= 2)) {
      const tableSchemes: GradingScheme[] = schemeCols.map(col => ({
        id: col.id,
        label: col.label,
        rules: col.rules,
        totalWeightPercent: col.rules.reduce((sum, r) => sum + r.weightPercent, 0),
      }));
      const allValid = tableSchemes.every(s => Math.abs(s.totalWeightPercent - 100) <= 0.5) && !hasConditionalPass;
      const selection = gradingSelection(fullText);
      return {
        policy: {
          mode: allValid ? 'schemes' : 'informational',
          selection,
          schemes: tableSchemes,
          executable: allValid,
          limitationNote: hasConditionalPass
            ? 'Course has a mandatory final-exam passing condition; check the syllabus for exact grade rules.'
            : allValid
              ? undefined
              : 'Alternative grading schemes do not sum to 100%; verify rules in the syllabus.',
          evidence: [...selectionEvidence,...tableEvidence].slice(0, 20),
        },
        schemeRowTexts: tableRowTexts,
      };
    }
  }

  // Pass 1: Look for explicit multi-scheme blocks (Option A / Option B, Scheme 1 / Scheme 2, Scheme A (Standard))
  const schemes: GradingScheme[] = [];
  for (let i = 0; i < rows.length; i++) {
    const header = rows[i].text.match(schemeHeader);
    if (!header) continue;
    const label = rows[i].text.replace(/[:–—-]\s*$/, '').trim();
    const rules: GradingRule[] = [];
    evidence.push(rowEvidence(rows[i]));
    for (let j = i + 1; j < Math.min(rows.length, i + 12); j++) {
      if (schemeHeader.test(rows[j].text)) break;
      const line = rows[j].text.trim();
      if (!line) continue;
      if (/^(?:schedule|course schedule|important dates|policies|readings|topics)\b/i.test(line)) break;
      const rule = parseRuleLine(line);
      if (rule) {
        rules.push(rule);
        evidence.push(rowEvidence(rows[j]));
        schemeRowTexts.add(rows[j].text);
      }
    }
    if (rules.length >= 2) {
      const totalWeightPercent = rules.reduce((sum, r) => sum + r.weightPercent, 0);
      schemes.push({
        id: `scheme-${header[1].toLowerCase()}`,
        label,
        rules,
        totalWeightPercent,
      });
    }
  }

  if (schemes.length >= 2) {
    const allValid = schemes.every(s => Math.abs(s.totalWeightPercent - 100) <= 0.5) && !hasConditionalPass;
    const selection = gradingSelection(fullText);
    return {
      policy: {
        mode: allValid ? 'schemes' : 'informational',
        selection,
        schemes,
        executable: allValid,
        limitationNote: hasConditionalPass
          ? 'Course has a mandatory final-exam passing condition; check the syllabus for exact grade rules.'
          : allValid
            ? undefined
            : 'Alternative grading schemes do not sum to 100%; verify rules in the syllabus.',
        evidence: [...selectionEvidence,...evidence].slice(0, 20),
      },
      schemeRowTexts,
    };
  }

  // Pass 2: Single scheme with bestOf or dropLowest rules
  const singleRules: GradingRule[] = [];
  const singleEvidence: SourceEvidence[] = [];
  let hasAdvancedRule = false;
  for (const row of rows) {
    const rule = parseRuleLine(row.text);
    if (!rule) continue;
    if (rule.kind === 'bestOf' || rule.kind === 'dropLowest') hasAdvancedRule = true;
    singleRules.push(rule);
    singleEvidence.push(rowEvidence(row));
  }
  if (hasAdvancedRule && singleRules.length >= 2) {
    const total = singleRules.reduce((sum, r) => sum + r.weightPercent, 0);
    const valid = Math.abs(total - 100) <= 0.5 && !hasConditionalPass;
    return {
      policy: {
        mode: valid ? 'schemes' : 'informational',
        selection: 'highest',
        schemes: [{ id: 'scheme-default', label: 'Course Grading Scheme', rules: singleRules, totalWeightPercent: total }],
        executable: valid,
        limitationNote: hasConditionalPass
          ? 'Course has a mandatory final-exam passing condition; check the syllabus for exact grade rules.'
          : valid
            ? undefined
            : 'Grading rules with dropped/best-of components do not sum to 100%; verify in the syllabus.',
        evidence: singleEvidence.slice(0, 20),
      },
      schemeRowTexts: new Set<string>(),
    };
  }

  if (hasConditionalPass) {
    const condRow = rows.find(r => conditionalPassRule.test(r.text));
    return {
      policy: {
        mode: 'informational',
        executable: false,
        limitationNote: 'Course has a mandatory final-exam passing condition; check the syllabus for exact grade rules.',
        evidence: condRow ? [rowEvidence(condRow)] : [],
      },
      schemeRowTexts: new Set<string>(),
    };
  }

  return undefined;
}

export function extractGradingPolicy(rows: PdfRow[]): GradingPolicy | undefined {
  return extractGradingPolicyWithRows(rows)?.policy;
}
