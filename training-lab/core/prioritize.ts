// Review prioritization: uncertain and structurally unusual documents first,
// with seeded random audits of confident documents to catch confident mistakes.
import { listDocIds, loadSettings, saveSettings } from './corpus';
import { loadDocument, mentionViews, type LoadedDocument } from './examples';
import { championOf } from './registry';
import { loadModel } from './train';
import { predict } from './learn/predict';
import { mentionInput } from './tasks/dateRole';
import { words } from './tasks/common';
import { sha256 } from './storage';

interface Candidate { docId: string; status: string; uncertainty: number; unusualness?: number; disagreement?: number; score: number; reasons: string[] }

function termVector(doc: LoadedDocument) {
  const counts = new Map<string, number>();
  for (const w of words(doc.layout?.text.slice(0, 40000) ?? '')) if (w.length > 2) counts.set(w, (counts.get(w) ?? 0) + 1);
  return counts;
}
function cosine(a: Map<string, number>, b: Map<string, number>) {
  let dot = 0, na = 0, nb = 0;
  for (const [k, v] of a) { na += v * v; const w = b.get(k); if (w) dot += v * w; }
  for (const v of b.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export async function rankDocuments() {
  const docs: LoadedDocument[] = [];
  for (const id of await listDocIds()) { const d = await loadDocument(id); if (d.annotation && d.layout) docs.push(d); }
  const reviewed = docs.filter(d => d.annotation!.status === 'complete');
  const champion = await championOf('date-role');
  const model = champion ? await loadModel('date-role', champion).catch(() => undefined) : undefined;
  const useStructure = reviewed.length >= 5;
  const centroid = new Map<string, number>();
  if (useStructure) for (const d of reviewed) for (const [k, v] of termVector(d)) centroid.set(k, (centroid.get(k) ?? 0) + v);
  const candidates: Candidate[] = [];
  for (const doc of docs) {
    const annotation = doc.annotation!;
    if (annotation.status === 'complete') continue;
    const reasons: string[] = [];
    const uncertainRecords = annotation.records.filter(r => r.confidence !== undefined && r.confidence < 0.8).length;
    const issues = (doc.interpretation?.reviewIssues.length ?? 0) + (doc.interpretation?.resolutionTasks.length ?? 0);
    const noRecords = annotation.records.filter(r => r.kind === 'assessment').length === 0;
    const uncertainty = Math.min(1, (uncertainRecords + issues + (noRecords ? 5 : 0)) / 15);
    if (uncertainRecords) reasons.push(`${uncertainRecords} uncertain record(s)`);
    if (issues) reasons.push(`${issues} review question(s)`);
    if (noRecords) reasons.push('no assessments found');
    let unusualness: number | undefined, disagreement: number | undefined;
    if (useStructure) { unusualness = 1 - cosine(termVector(doc), centroid); if (unusualness > 0.5) reasons.push(`unusual structure (${unusualness.toFixed(2)})`); }
    if (model) {
      const mentions = mentionViews(doc);
      const disagreeing = mentions.filter(m => predict(model, mentionInput(m)).label !== m.baseline).length;
      disagreement = mentions.length ? disagreeing / mentions.length : 0;
      if (disagreeing) reasons.push(`model and interpreter disagree on ${disagreeing} date(s)`);
    }
    const resume = annotation.status === 'in-progress' ? 0.5 : 0;
    if (resume) reasons.push('review in progress');
    const score = resume + uncertainty + (unusualness ?? 0) * 0.6 + (disagreement ?? 0);
    candidates.push({ docId: annotation.docId, status: annotation.status, uncertainty, unusualness, disagreement, score: Math.round(score * 1000) / 1000, reasons });
  }
  candidates.sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId));
  return { candidates, signals: { structure: useStructure, model: champion ?? null, reviewedDocuments: reviewed.length } };
}

/** Next document to review. Every `auditEvery`-th pick is a seeded random audit of a low-uncertainty document. */
export async function nextDocument() {
  const settings = await loadSettings();
  const { candidates, signals } = await rankDocuments();
  if (!candidates.length) return { docId: null, reason: 'Every interpreted document is fully reviewed.', signals };
  const pick = settings.reviewPicks + 1;
  let choice = candidates[0], reason = `highest priority: ${choice.reasons.join(', ') || 'unreviewed'}`;
  const confident = candidates.filter(c => c.uncertainty < 0.2 && c.status === 'unreviewed');
  if (pick % settings.auditEvery === 0 && confident.length) {
    const index = parseInt(sha256(`${settings.seed}:${pick}`).slice(0, 8), 16) % confident.length;
    choice = confident[index];
    reason = `random quality audit (pick ${pick}, 1 in ${settings.auditEvery}) of a confident document`;
  }
  await saveSettings({ ...settings, reviewPicks: pick });
  return { docId: choice.docId, reason, score: choice.score, signals, queue: candidates.slice(0, 10).map(c => ({ docId: c.docId, score: c.score, reasons: c.reasons })) };
}
