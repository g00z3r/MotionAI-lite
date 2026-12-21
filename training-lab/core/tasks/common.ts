import type { Verification } from '../schemas';

export interface Featurized { tokens: string[]; numeric: number[] }
export interface LabelSource { kind: 'derived' | 'explicit'; verification: Verification; actors: string[]; records?: string[] }

/** Lowercase word tokens; masks emails, URLs, clock times, months, weekdays, percents, and digits so features generalize across terms. */
export function words(text: string): string[] {
  return (text.toLowerCase()
    .replace(/https?:\/\/\S+|www\.\S+/g, ' xurl ')
    .replace(/[\w.+-]+@[\w.-]+/g, ' xemail ')
    .replace(/\b(?:11:5[059]|23:5[059])\s*(?:[ap]\.?m\.?)?\b|\bmidnight\b/g, ' xeod ')
    .replace(/\b\d{1,2}:\d{2}\s*(?:[ap]\.?m\.?)?\b|\b\d{1,2}\s*[ap]\.?m\.?\b/g, ' xclock ')
    .replace(/\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b\.?/g, ' xmonth ')
    .replace(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thu|fri|sat|sun)\b\.?/g, ' xweekday ')
    .replace(/\d+(?:\.\d+)?\s*%/g, ' xpercent ')
    .replace(/\d+/g, '0')
    .match(/[a-z]+|0/g) ?? []);
}

/** Adjacent word bigrams with a prefix (e.g. `LB:opt_out`, `H2:grading_scheme`). */
export function bigrams(tokens: string[], prefix: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 1 < tokens.length; i++) {
    out.push(`${prefix}${tokens[i]}_${tokens[i + 1]}`);
  }
  return out;
}

export const boxesOverlap = (a?: { x: number; y: number; width: number; height: number }, b?: { x: number; y: number; width: number; height: number }) =>
  !!a && !!b && a.x < b.x + b.width + 1 && b.x < a.x + a.width + 1 && a.y < b.y + b.height + 1 && b.y < a.y + a.height + 1;

export function verificationFromStamps(stamps: { actor: { type: string; id: string } }[]): Verification {
  const distinct = new Set(stamps.map(s => `${s.actor.type}:${s.actor.id}`)).size;
  return distinct >= 2 ? 'independently-validated' : distinct === 1 ? 'verified' : 'proposed';
}
