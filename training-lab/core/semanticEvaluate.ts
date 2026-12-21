import { alignRecords, draftRecords, evidenceRowIndex } from './records';
import { readGoldDocuments, latestDataset } from './dataset';
import { loadDocument } from './examples';
import { ratio } from './metrics';
import { saveRun } from './evaluate';
import { semanticCandidates, semanticVersion } from './semanticCandidates';
import { type SplitName } from './schemas';
import { LabError, stableHash } from './storage';

const verified = (level: string) => level === 'verified' || level === 'independently-validated';
const byFact = (object: unknown) => stableHash(JSON.parse(JSON.stringify(object)));
const normalize = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();

/** Compare independent audit cues with previously verified missed records, then report separately verified semantic decisions. */
export async function evaluateSemanticCoverage(options: { dataset?: string; split?: SplitName; allowTest?: boolean } = {}) {
  const split = options.split ?? 'validation';
  if (split === 'test' && !options.allowTest) throw new LabError('TEST_SPLIT', 'Select the locked test split explicitly when ready for final evaluation.');
  const version = options.dataset ?? (await latestDataset()).version;
  const gold = (await readGoldDocuments(version)).filter(doc => doc.split === split && (doc.usable || doc.semantic?.items.length));
  const totals = { missedRecords: 0, baselineFlagged: 0, auditFlagged: 0, auditPrompts: 0,
    verifiedAudit: 0, falseAlarms: 0, confirmedMissing: 0, semanticReviewed: 0, semanticCorrect: 0,
    addedSemanticFacts: 0, rejectedSemanticFacts: 0, completeSemanticReviews: 0, correctSemanticDocuments: 0 };
  const byKind: Record<string,{ reviewed: number; correct: number; added: number; rejected: number }> = {};
  const documents = [];
  const start = performance.now();
  let candidateMs = 0;
  let candidateBytes = 0;
  for (const expected of gold) {
    const doc = await loadDocument(expected.docId);
    if (!doc.layout || !doc.interpretation || !doc.annotation) continue;
    const layout = doc.layout;
    const established = expected.usable ? expected.records.filter(r => !r.deleted) : [];
    const predicted = draftRecords(doc.interpretation.draft, layout.rows);
    const alignment = alignRecords(predicted, established);
    const begin = performance.now();
    const candidates = semanticCandidates(doc.interpretation.draft, layout);
    candidateMs += performance.now() - begin;
    candidateBytes += Buffer.byteLength(JSON.stringify(candidates));
    const candidateMap = new Map(candidates.map(candidate => [candidate.id, candidate.observation]));
    const findings = candidates.filter(c => c.observation.fact.kind === 'audit');
    const verifiedItems = (expected.semantic?.items ?? []).filter(item => verified(item.verification));
    const verifiedIds = new Set(verifiedItems.map(item => item.id));
    const isEqual = (item: typeof verifiedItems[number]) => {
      const candidate = candidateMap.get(item.id);
      return candidate && item.observation && byFact(candidate.fact) === byFact(item.observation.fact) && candidate.state === item.observation.state;
    };
    const covered = verifiedItems.some(item => item.id === 'coverage' &&
      item.observation?.fact.kind === 'coverage' && item.observation.fact.complete);
    if (covered) {
      totals.completeSemanticReviews++;
      if (verifiedItems.every(item => item.id === 'coverage' || isEqual(item)) &&
        candidates.every(item => item.id === 'coverage' || verifiedIds.has(item.id))) totals.correctSemanticDocuments++;
    }
    for (const item of verifiedItems) {
      if (item.id === 'coverage') continue;
      const candidate = candidateMap.get(item.id);
      const kind = (candidate ?? item.observation)?.fact.kind;
      if (!kind) continue;
      const stats = byKind[kind] ??= { reviewed: 0, correct: 0, added: 0, rejected: 0 };
      if (candidate) {
        totals.semanticReviewed++;
        stats.reviewed++;
        if (isEqual(item)) { totals.semanticCorrect++; stats.correct++; }
      } else if (item.observation) { totals.addedSemanticFacts++; stats.added++; }
      if (candidate && !item.observation) { totals.rejectedSemanticFacts++; stats.rejected++; }
      const fact = item.observation?.fact;
      if (candidate?.fact.kind === 'audit') {
        totals.verifiedAudit++;
        if (!fact || fact.kind === 'audit' && fact.decision === 'false-alarm') totals.falseAlarms++;
        if (fact?.kind === 'audit' && fact.decision === 'missing') totals.confirmedMissing++;
      }
    }
    const missed = alignment.unmatchedGold.map(index => {
      const record = established[index];
      const rows = record.evidence.map(e => e.rowIndex ?? evidenceRowIndex(e,layout.rows)).filter((r): r is number => r !== undefined);
      const title = normalize(String(record.value.title ?? record.value.name ?? record.value.email ?? ''));
      const auditFlagged = findings.some(item => item.observation.evidence.some(ref => rows.includes(ref.row)));
      const baselineFlagged = doc.interpretation!.resolutionTasks.some(question => title.length > 4 && normalize(question.question).includes(title));
      return { kind: record.kind, title: record.value.title ?? record.value.name ?? null, evidenceRows: rows, baselineFlagged, auditFlagged };
    });
    totals.missedRecords += missed.length;
    totals.baselineFlagged += missed.filter(m => m.baselineFlagged).length;
    totals.auditFlagged += missed.filter(m => m.auditFlagged).length;
    if (expected.usable) totals.auditPrompts += findings.length;
    documents.push({ id: expected.docId, institution: doc.meta.institution?.value, course: doc.meta.courseCode?.value,
      missed, findings: findings.length, legacyGold: expected.usable, semanticReviewed: verifiedItems.length, semanticComplete: covered,
      annotationRev: expected.semantic?.annotationRev ?? null, interpretationHash: doc.interpretation.hash });
  }
  return saveRun('semantic-audit', {
    split, datasetVersion: version, semanticVersion, documents, totals, byKind, legacyGoldDocuments:documents.filter(doc=>doc.legacyGold).length,
    baselineAuditRecall: ratio(totals.baselineFlagged,totals.missedRecords),
    independentAuditRecall: ratio(totals.auditFlagged,totals.missedRecords),
    auditFalseAlarmRateAmongReviewed: ratio(totals.falseAlarms,totals.verifiedAudit),
    semanticExactAgreementAmongReviewed: ratio(totals.semanticCorrect,totals.semanticReviewed),
    performance: { candidateMs: Math.round(candidateMs*10)/10, candidateBytes, elapsedMs: Math.round(performance.now()-start), rssMb: Math.round(process.memoryUsage().rss/1e6) },
    note: 'Audit recall uses source row overlap with verified unmatched records, including incomplete records. Unreviewed findings have unknown precision. Semantic agreement uses the reviewed items frozen in this dataset.',
  });
}
