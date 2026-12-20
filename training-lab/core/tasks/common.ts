import type { Verification } from '../schemas';

export interface Featurized { tokens: string[]; numeric: number[] }
export interface LabelSource { kind: 'derived' | 'explicit'; verification: Verification; actors: string[]; records?: string[] }

/** Lowercase word tokens; digits collapse to 0 and month names to a shared token so features generalise across terms. */
export function words(text: string): string[] {
  return (text.toLowerCase()
    .replace(/[\w.+-]+@[\w.-]+/g, ' xemail ')
    .replace(/\b(?:january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)\b\.?/g, ' xmonth ')
    .replace(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues|tue|wed|thurs|thu|fri|sat|sun)\b\.?/g, ' xweekday ')
    .replace(/\d+(?:\.\d+)?\s*%/g, ' xpercent ')
    .replace(/\d+/g, '0')
    .match(/[a-z]+|0/g) ?? []);
}

export const boxesOverlap = (a?: { x: number; y: number; width: number; height: number }, b?: { x: number; y: number; width: number; height: number }) =>
  !!a && !!b && a.x < b.x + b.width + 1 && b.x < a.x + a.width + 1 && a.y < b.y + b.height + 1 && b.y < a.y + a.height + 1;

export function verificationFromStamps(stamps: { actor: { type: string; id: string } }[]): Verification {
  const distinct = new Set(stamps.map(s => `${s.actor.type}:${s.actor.id}`)).size;
  return distinct >= 2 ? 'independently-validated' : distinct === 1 ? 'verified' : 'proposed';
}
