/**
 * Course identity module that explicitly separates:
 *   1. Course-code formatting normalization (case, whitespace, punctuation, section suffixes)
 *   2. Semantic course identity resolution (subject aliases, cross-listed aliases, title fallback)
 *
 * Formatting normalization alone only equates strings like "math-2fm3" and "MATH 2FM3".
 * Semantic identity resolution determines whether two records (e.g. timetable vs. syllabus,
 * or filename vs. cover header) refer to the same real course without falsely merging
 * distinct catalog numbers or unrelated departments.
 */

export interface ParsedCourseCode {
  raw: string;
  subject: string;
  canonicalSubject: string;
  catalogNumber: string;
  sectionSuffix?: string;
  /** Display-normalized code, e.g. "MATH 2FM3" */
  displayCode: string;
  /** Pure formatting-normalized key (alphanumeric uppercase, no section suffix), e.g. "MATH2FM3" */
  formatKey: string;
  /** Semantic key using canonical subject + catalog number, e.g. "MATH:2FM3" */
  semanticKey: string;
}

export type CourseIdentityMatchKind =
  | 'exact-format'
  | 'subject-alias'
  | 'cross-list'
  | 'title-match'
  | 'none';

export interface CourseIdentityCandidate {
  code?: string | null;
  name?: string | null;
  crossListedCodes?: string[];
}

export interface CourseIdentityMatch {
  matched: boolean;
  kind: CourseIdentityMatchKind;
  confidence: 'high' | 'medium' | 'none';
  reason: string;
}

/**
 * Canonical subject alias table mapping common institutional department abbreviations
 * and full names to a shared canonical subject token.
 * Only unambiguous academic discipline equivalents belong here.
 */
const SUBJECT_ALIASES: Record<string, string> = {
  // Computer Science
  CS: 'CS',
  CSC: 'CS',
  COMP: 'CS',
  COMPSCI: 'CS',
  COSC: 'CS',
  CPSC: 'CS',
  COMPUTERSCIENCE: 'CS',
  // Software Engineering
  SE: 'SFWRENG',
  SWE: 'SFWRENG',
  SENG: 'SFWRENG',
  SFWRENG: 'SFWRENG',
  SOFTENG: 'SFWRENG',
  // Mathematics
  MATH: 'MATH',
  MAT: 'MATH',
  MTH: 'MATH',
  MATHEMATICS: 'MATH',
  // Statistics
  STAT: 'STATS',
  STATS: 'STATS',
  STA: 'STATS',
  STATISTICS: 'STATS',
  // Physics
  PHYS: 'PHYS',
  PHY: 'PHYS',
  PHYSICS: 'PHYS',
  // Chemistry
  CHEM: 'CHEM',
  CHM: 'CHEM',
  CHEMISTRY: 'CHEM',
  // Biology
  BIO: 'BIOL',
  BIOL: 'BIOL',
  BIOLOGY: 'BIOL',
  // Economics
  ECON: 'ECON',
  ECO: 'ECON',
  ECONOMICS: 'ECON',
  // History
  HIST: 'HIST',
  HIS: 'HIST',
  HISTORY: 'HIST',
  // Psychology
  PSYC: 'PSYC',
  PSYCH: 'PSYC',
  PSY: 'PSYC',
  PSYCHOLOGY: 'PSYC',
  // Sociology
  SOC: 'SOCIOL',
  SOCI: 'SOCIOL',
  SOCIOL: 'SOCIOL',
  SOCIOLOGY: 'SOCIOL',
  // English
  ENG: 'ENGL',
  ENGL: 'ENGL',
  ENGLISH: 'ENGL',
  // Philosophy
  PHIL: 'PHIL',
  PHI: 'PHIL',
  PHILOSOPHY: 'PHIL',
  // Geography
  GEOG: 'GEOG',
  GEO: 'GEOG',
  GEOGRAPHY: 'GEOG',
  // Political Science
  POLI: 'POLSCI',
  POLS: 'POLSCI',
  POLSCI: 'POLSCI',
  POLITICALSCIENCE: 'POLSCI',
  // Anthropology
  ANTH: 'ANTHRO',
  ANTHRO: 'ANTHRO',
  ANTHROPOLOGY: 'ANTHRO',
  // Classics
  CLAS: 'CLASSICS',
  CLASS: 'CLASSICS',
  CLASSICS: 'CLASSICS',
  // Civil Engineering
  CIV: 'CIVENG',
  CIVE: 'CIVENG',
  CIVENG: 'CIVENG',
  // Mechanical Engineering
  MECH: 'MECHENG',
  MECHE: 'MECHENG',
  MECHENG: 'MECHENG',
  // Electrical Engineering
  ELEC: 'ELECENG',
  ECE: 'ELECENG',
  ELECENG: 'ELECENG',
  // Commerce / Business
  COMM: 'COMMERCE',
  COMMERCE: 'COMMERCE',
  BUS: 'BUSINESS',
  BUSI: 'BUSINESS',
  BUSINESS: 'BUSINESS',
  // Design
  DES: 'DESIGN',
  DESIGN: 'DESIGN',
  // Accounting / Finance
  ACCT: 'ACCT',
  ACCOUNTING: 'ACCT',
  FIN: 'FINANCE',
  FINC: 'FINANCE',
  FINANCE: 'FINANCE',
  // Linguistics
  LING: 'LING',
  LINGUISTICS: 'LING',
  // Music
  MUS: 'MUSIC',
  MUSC: 'MUSIC',
  MUSIC: 'MUSIC',
};

const SECTION_SUFFIX_RX = /^(.*?)(?:[\s-]+(?:SEC(?:TION)?\s*)?([CLT]\d{1,3}|0?\d{1,2}))$/i;
const COMPACT_TERM_SUFFIX_RX = /^(\d[A-Z]\d{2})[AB]$/i;

/**
 * Pure formatting normalization: strips punctuation/spaces, uppercases, NFKC-normalizes.
 * Does NOT apply subject aliases or cross-list resolution.
 */
export function normalizeCourseCodeFormat(raw: string): string {
  return raw.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

/**
 * Canonicalizes a subject string (e.g. "COMP SCI" -> "CS", "MATHEMATICS" -> "MATH").
 */
export function canonicalizeSubject(rawSubject: string): string {
  const cleaned = rawSubject.normalize('NFKC').toUpperCase().replace(/[^A-Z0-9&]/g, '');
  return SUBJECT_ALIASES[cleaned] ?? cleaned;
}

/**
 * Parses a raw course code into structured formatting and semantic parts.
 * Examples:
 *   "math-2fm3"       -> subject="MATH", canonicalSubject="MATH", catalogNumber="2FM3", displayCode="MATH 2FM3"
 *   "COMP SCI 3DB3"   -> subject="COMPSCI", canonicalSubject="CS", catalogNumber="3DB3", displayCode="COMP SCI 3DB3"
 *   "MATH 2FM3 C01"   -> subject="MATH", canonicalSubject="MATH", catalogNumber="2FM3", sectionSuffix="C01"
 *   "MATH 2FM3A"      -> subject="MATH", canonicalSubject="MATH", catalogNumber="2FM3", sectionSuffix="A"
 */
export function parseCourseCode(raw: string | null | undefined): ParsedCourseCode | null {
  if (!raw) return null;
  let working = raw.normalize('NFKC').trim();
  if (!working) return null;

  let sectionSuffix: string | undefined;
  // Strip trailing section tokens like "C01", "L02", "T01", or "-01" when preceded by a full course code
  const secMatch = working.match(SECTION_SUFFIX_RX);
  if (secMatch) {
    const prefix = secMatch[1].trim();
    if (/[A-Za-z]{2,}[\s-]*\d/.test(prefix)) {
      working = prefix;
      sectionSuffix = secMatch[2].toUpperCase();
    }
  }

  // Match multi-word or single-word subject + catalog number (e.g., "COMP SCI 3DB3", "MATH-2FM3", "HIST 2H03", "CS3DB3")
  const match = working.match(/^([A-Za-z][A-Za-z& ]{0,22}?[A-Za-z&])[\s_-]*(\d[A-Za-z0-9]{1,5})$/);
  if (!match) return null;

  const subjectDisplay = match[1].trim().replace(/\s+/g, ' ').toUpperCase();
  const subjectCompact = subjectDisplay.replace(/[^A-Z0-9&]/g, '');
  let catalogNumber = match[2].toUpperCase();

  // Strip McMaster/Canadian term-split A/B suffix on 4-char codes like 2FM3A -> 2FM3
  const abMatch = catalogNumber.match(COMPACT_TERM_SUFFIX_RX);
  if (abMatch) {
    sectionSuffix = sectionSuffix ?? catalogNumber.slice(-1);
    catalogNumber = abMatch[1];
  }

  const canonicalSubject = canonicalizeSubject(subjectCompact);
  const displayCode = `${subjectDisplay} ${catalogNumber}`;
  const formatKey = `${subjectCompact}${catalogNumber}`;
  const semanticKey = `${canonicalSubject}:${catalogNumber}`;

  return {
    raw,
    subject: subjectCompact,
    canonicalSubject,
    catalogNumber,
    sectionSuffix,
    displayCode,
    formatKey,
    semanticKey,
  };
}

/**
 * Extracts all course codes from a potentially cross-listed string,
 * e.g. "POTH 305 / PSYC 305" -> ["POTH 305", "PSYC 305"]
 */
export function extractCrossListedCodes(raw: string | null | undefined): ParsedCourseCode[] {
  if (!raw) return [];
  const parsed: ParsedCourseCode[] = [];
  const seen = new Set<string>();
  // First try splitting explicit delimiter-separated segments (stripping trailing ": Course Title")
  const head = raw.split(/\s*:\s*/)[0] ?? raw;
  const parts = head.split(/\s*(?:\/|,|;|\band\b|\bcross[- ]?listed(?:\s+with)?\b|\balso\b)\s*/i);
  for (const part of parts) {
    const cleaned = part.replace(/[()[\]]/g, '').trim();
    const p = parseCourseCode(cleaned);
    if (p && !seen.has(p.formatKey)) {
      seen.add(p.formatKey);
      parsed.push(p);
    }
  }
  // Also scan for embedded cross-listed codes like "(cross-listed with SE 3DB3)" anywhere in the header
  const embedded = raw.matchAll(/\b([A-Z]{2,10}(?:\s+[A-Z]{2,8})?[\s-]+\d[A-Z0-9]{1,5})\b/g);
  for (const m of embedded) {
    const p = parseCourseCode(m[1]);
    if (p && !seen.has(p.formatKey)) {
      seen.add(p.formatKey);
      parsed.push(p);
    }
  }
  return parsed;
}

const TITLE_STOPWORDS = new Set([
  'the', 'of', 'and', 'in', 'to', 'for', 'a', 'an', 'on', 'with', 'at', 'by', 'from', 'as', 'into',
  'introduction', 'intro', 'principles', 'fundamentals', 'course', 'outline', 'syllabus',
]);

export function normalizeCourseNameTokens(name: string | null | undefined): string[] {
  if (!name) return [];
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(token => token.length >= 2 && !TITLE_STOPWORDS.has(token));
}

function isPlaceholderCourseName(name: string | null | undefined, code: string | null | undefined): boolean {
  if (!name?.trim()) return true;
  if (!code?.trim()) return false;
  return normalizeCourseCodeFormat(name) === normalizeCourseCodeFormat(code);
}

/**
 * Resolves whether two course records refer to the same semantic course.
 * Explicitly reports the resolution kind so callers and diagnostics can distinguish
 * formatting normalization ('exact-format') from semantic resolution ('subject-alias', 'cross-list', 'title-match').
 */
export function resolveCourseIdentity(
  a: CourseIdentityCandidate,
  b: CourseIdentityCandidate,
): CourseIdentityMatch {
  const aPrimary = parseCourseCode(a.code);
  const bPrimary = parseCourseCode(b.code);

  const aAll = [
    ...(aPrimary ? [aPrimary] : []),
    ...extractCrossListedCodes(a.code),
    ...(a.crossListedCodes ?? []).map(c => parseCourseCode(c)).filter((c): c is ParsedCourseCode => !!c),
  ];
  const bAll = [
    ...(bPrimary ? [bPrimary] : []),
    ...extractCrossListedCodes(b.code),
    ...(b.crossListedCodes ?? []).map(c => parseCourseCode(c)).filter((c): c is ParsedCourseCode => !!c),
  ];

  // 1. Exact formatting-normalized match on primary code
  if (aPrimary && bPrimary && aPrimary.formatKey === bPrimary.formatKey) {
    return {
      matched: true,
      kind: 'exact-format',
      confidence: 'high',
      reason: `Normalized course codes match (${aPrimary.displayCode}).`,
    };
  }
  if (!aPrimary && !bPrimary && a.code?.trim() && b.code?.trim()) {
    if (normalizeCourseCodeFormat(a.code) === normalizeCourseCodeFormat(b.code)) {
      return {
        matched: true,
        kind: 'exact-format',
        confidence: 'high',
        reason: `Normalized course codes match (${a.code.trim()}).`,
      };
    }
  }

  // 2. Semantic subject alias match on primary code (same catalog number, equivalent department)
  if (aPrimary && bPrimary && aPrimary.semanticKey === bPrimary.semanticKey) {
    return {
      matched: true,
      kind: 'subject-alias',
      confidence: 'high',
      reason: `${aPrimary.displayCode} and ${bPrimary.displayCode} share canonical department ${aPrimary.canonicalSubject} and catalog number ${aPrimary.catalogNumber}.`,
    };
  }

  // 3. Cross-listed alias match (any cross-listed code of A matches any code of B by format or subject alias)
  for (const ca of aAll) {
    for (const cb of bAll) {
      if (ca.formatKey === cb.formatKey || ca.semanticKey === cb.semanticKey) {
        return {
          matched: true,
          kind: 'cross-list',
          confidence: 'high',
          reason: `Cross-listed course code match (${ca.displayCode} ↔ ${cb.displayCode}).`,
        };
      }
    }
  }

  // Never merge two courses that BOTH have explicit parsed codes with different catalog numbers or unrelated subjects!
  if (aPrimary && bPrimary) {
    return {
      matched: false,
      kind: 'none',
      confidence: 'none',
      reason: `Distinct course codes (${aPrimary.displayCode} vs ${bPrimary.displayCode}).`,
    };
  }

  // 4. Title-based fallback ONLY when at least one side lacks a parsed course code
  if (!isPlaceholderCourseName(a.name, a.code) && !isPlaceholderCourseName(b.name, b.code)) {
    const aNorm = a.name!.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
    const bNorm = b.name!.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (aNorm.length >= 8 && aNorm === bNorm) {
      return {
        matched: true,
        kind: 'title-match',
        confidence: 'medium',
        reason: `Course titles match exactly ("${a.name!.trim()}").`,
      };
    }
    const aTokens = normalizeCourseNameTokens(a.name);
    const bTokens = normalizeCourseNameTokens(b.name);
    if (aTokens.length >= 2 && bTokens.length >= 2) {
      const bSet = new Set(bTokens);
      const overlap = aTokens.filter(t => bSet.has(t)).length;
      const jaccard = overlap / (aTokens.length + bTokens.length - overlap);
      if (overlap >= 2 && jaccard >= 0.75) {
        return {
          matched: true,
          kind: 'title-match',
          confidence: 'medium',
          reason: `Course titles strongly overlap ("${a.name!.trim()}" ↔ "${b.name!.trim()}").`,
        };
      }
    }
  }

  return {
    matched: false,
    kind: 'none',
    confidence: 'none',
    reason: 'No formatting or semantic course identity match.',
  };
}

/**
 * Returns a canonical bucket key for grouping courses across timetable and syllabus sources.
 * Uses semanticKey when parseable so "COMPSCI 3DB3" and "CS 3DB3" share one bucket.
 */
export function semanticCourseBucketKey(code: string | null | undefined): string {
  const parsed = parseCourseCode(code);
  if (parsed) return parsed.semanticKey;
  return normalizeCourseCodeFormat(code ?? '');
}
