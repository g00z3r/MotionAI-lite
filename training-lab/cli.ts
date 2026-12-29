// Training Lab CLI. Every GUI action has a command here; all commands accept
// --json for machine-readable output ({ ok, result } or { ok: false, error }).
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { facets, importPaths, listDocIds, listDocuments, readMeta, setMeta } from './core/corpus';
import { activeFocusQueue, applyReviewBatch, type BatchReviewPatch } from './core/active';
import { analyzeCorpusDuplicates } from './core/dedupe';
import { diagnoseModel } from './core/diagnostics';
import { listExperiments, summarizeExperiments } from './core/experiments';
import { trainingOverview } from './core/overview';
import { buildDataset, exportDataset, importDataset, listDatasets, readManifest } from './core/dataset';
import { evaluateInterpreter, evaluateModel, listRuns } from './core/evaluate';
import { evaluateHybridEndToEnd } from './core/hybridEvaluate';
import { importLegacyFixtures } from './core/legacy';
import { backupStore, migrate } from './core/migrations';
import { nextDocument } from './core/prioritize';
import { enqueue, queueStatus, recoverInterrupted, retryFailed, runQueue } from './core/queue';
import { championOf, compareModels, exportModel, listModels, promote, promotionGate, reproduce, rollback, showModel } from './core/registry';
import { applyPatch, readHistory, type ReviewMode } from './core/review';
import { exportBatch, importBatch } from './core/batch';
import { LAB_SCHEMA_VERSION, parseActor, patchSchema, tasks, type Actor, type SplitName, type TaskName } from './core/schemas';
import { semanticTasks } from './core/semanticSchema';
import { assignSplits, checkSplits, readSplits, reserveInstitution } from './core/splits';
import { LabError, docDir, exists, labDir, labPath, readJson, writeJson } from './core/storage';
import { train } from './core/train';
import { reviewView, semanticGradeView } from './core/view';
import { exportSemanticBatch, importSemanticBatch } from './core/semanticBatch';
import { evaluateSemanticCoverage } from './core/semanticEvaluate';
import { checkHumanContributions, compareHumanCandidate, exportHumanCorrections, prepareHumanPilot, recordHumanRelease } from './core/humanPilot';
import { humanAnswerKey, humanSummary, readHumanPilot } from './core/humanReview';

const HELP = `Motion Training Lab CLI  (npm run lab -- <command> [options] [--json])

Corpus
  status                                   Overview of corpus, queue, datasets and models
  overview                                 Full training progress, champions, gate rejections, class gaps & AI next steps
  import <files|folders...>                Import PDF/DOCX/TXT files (folders recursively)
      [--institution X] [--region Y] [--url U] [--permission "note"] [--no-queue]
  list [--institution X] [--discipline D] [--status S] [--format F] [--search Q]
  dedupe [--write] [--near-threshold 0.85] Audit duplicates, near-duplicates, revisions and clones
  show <docId>                             Metadata, status and history size
  meta set <docId> [--institution X] [--region Y] [--course-code C] [--discipline D]
      [--term T] [--period YYYY-MM-DD..YYYY-MM-DD] [--tags a,b] [--permission "note"]
Queue
  queue status | run [--limit N] | retry-failed | recover | enqueue <docId...> [--force]
Review
  next                                     Next document by priority (with audit picks)
  focus --task T [--split train|validation|both] [--institution X] [--limit N] [--max-per-doc N] [--target a,b] [--disagreements]
                                           AI-native active learning queue with compact source packets
  review-batch <patches.json> --actor TYPE:ID [--mode verify|propose] [--dry-run]
                                           Validate and apply verified patches across multiple docs
  review show <docId> [--history] [--no-rows]
  annotate <docId> --patch ops.json --actor TYPE:ID [--mode propose|verify]
  approve <docId> (--document | --record ID [--field F]) --actor TYPE:ID [--mode verify]
  flag <docId> --note "..." --actor TYPE:ID
  legacy import                            Add earlier evaluation fixtures as legacy checks
  batch export --out DIR [--limit N] [--docs a,b]
  batch import <responses.jsonl> --actor external-ai:NAME
  semantic export <docId> --out DIR [--whole | --kind KIND] [--offset N] [--limit N]
  semantic import <responses.jsonl> --actor external-ai:NAME
  semantic grade <docId> --scenario FILE.json
  semantic evaluate [--dataset V] [--split validation|test]
Datasets and splits
  dataset build [--min verified|independently-validated] [--require-human] [--human-deadlines]
  dataset list | show <version> | export <version> --out FILE.zip | import FILE.zip
  splits assign | check | show
  splits reserve-institution "Institution Name"
Human Workspace
  human prepare --dataset VERSION [--limit 100] [--refresh]
  human pilot | status --actor human:NAME
  human key DOC --actor human:NAME
  human export [--limit N] [--validated] [--include-consumed] [--out FILE]
  human validate --ids ID,ID --actor TYPE:NAME --note "Source check" [--dispute]
  human compare --control [--interpreter NAME]
  human compare --ids ID,ID --details "Parser change" [--interpreter NAME] [--ai-only RUN]
  human incorporate RUN --reference "Revision and change"
  human deploy RUN --reference "Live verification receipt"
Models
  train --task TASK [--dataset V] [--arch auto|logistic|linear-svm] [--grid 0.3,1,3,10] [--epochs 250]
      [--lr 0.05] [--min-df 2] [--class-weight auto|sqrt-balanced|balanced|none] [--numeric-weight 0.5]
      [--selection auto|grouped-cv|validation] [--no-calibrate]
  train-all [--dataset V] [--semantic-only]
  evaluate --interpreter [--split validation|test|all] [--allow-test] [--no-rerun]
  evaluate --task T [--model VERSION|champion] [--split validation|test] [--dataset V]
  evaluate --hybrid [--date-role-model VERSION] [--split validation|test] [--dataset V] [--no-rerun]
  diagnose --task T [--model VERSION|champion] [--split validation|test] [--dataset V]
                                           Per-class, institution/structure slices, calibration, abstention & critical errors
  experiment [summary | list [--limit N]]  Inspect persistent experiment history and best models
  runs list | show <runId>
  models list [--task T] | show T V | compare T A B | gate T V
  models promote T V [--force --reason "..."] | rollback T [--reason "..."] | export T V --out FILE.zip
  reproduce T V                            Retrain from recorded inputs; verify identical weights
Maintenance
  migrate [--check]                        Upgrade stored files to schema v${LAB_SCHEMA_VERSION} (backs up first)

Actors: human:NAME, agent:NAME, automatic:NAME, external-ai:NAME, legacy-fixture:NAME.
Set LAB_ACTOR to avoid repeating --actor. Agents propose by default; pass --mode verify to verify.
Store: ${'${LAB_DIR:-data/training-lab-2026}'}`;

interface Args { positional: string[]; flags: Record<string, string | true> }
function parseArgs(argv: string[]): Args {
  const positional: string[] = [], flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [key, inline] = a.slice(2).split(/=(.*)/s, 2);
      if (inline !== undefined) flags[key] = inline;
      else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) flags[key] = argv[++i];
      else flags[key] = true;
    } else positional.push(a);
  }
  return { positional, flags };
}

const str = (args: Args, key: string) => typeof args.flags[key] === 'string' ? args.flags[key] as string : undefined;
const num = (args: Args, key: string) => { const v = str(args, key); return v === undefined ? undefined : Number(v); };
const list = (args: Args, key: string) => str(args, key)?.split(',').map(s => s.trim()).filter(Boolean);
function need(value: string | undefined, usage: string): string { if (!value) throw new LabError('USAGE', `Usage: ${usage}`); return value; }
function task(value: string | undefined): TaskName {
  if (!value || !(tasks as readonly string[]).includes(value)) throw new LabError('USAGE', `Task must be one of: ${tasks.join(', ')}`);
  return value as TaskName;
}
function actor(args: Args, required = true): Actor {
  const value = str(args, 'actor') ?? process.env.LAB_ACTOR;
  if (!value) {
    if (required) throw new LabError('USAGE', 'Pass --actor TYPE:ID (for example human:alex or agent:claude) or set LAB_ACTOR, so provenance is recorded.');
    return { type: 'automatic', id: 'cli' };
  }
  return parseActor(value);
}
const mode = (args: Args) => str(args, 'mode') as ReviewMode | undefined;
const split = (args: Args, fallback: SplitName = 'validation') => (str(args, 'split') ?? fallback) as SplitName;

async function status() {
  const documents = await listDocuments();
  const datasets = await listDatasets();
  return {
    store: labDir(), documents: documents.length, byStatus: facets(documents).status, queue: await queueStatus(),
    latestDataset: datasets[0] ? { version: datasets[0].version, createdAt: datasets[0].createdAt, counts: datasets[0].counts } : null,
    champions: Object.fromEntries(await Promise.all(tasks.map(async t => [t, await championOf(t)]))),
  };
}

async function migrateStore(check: boolean) {
  const pending: string[] = [];
  for (const docId of await listDocIds()) for (const name of ['annotation.json', 'meta.json']) {
    const path = join(docDir(docId), name);
    if (!await exists(path)) continue;
    const raw = await readJson<{ schemaVersion?: number }>(path);
    if ((raw.schemaVersion ?? 0) < LAB_SCHEMA_VERSION) pending.push(path);
  }
  if (check || !pending.length) return { pending, migrated: 0 };
  const backup = await backupStore('migrate');
  for (const path of pending) await writeJson(path, migrate(path.endsWith('annotation.json') ? 'annotation' : 'meta', await readJson(path)));
  return { pending, migrated: pending.length, backup, recovery: `If anything looks wrong, stop all Lab processes and copy ${backup} back over ${labDir()}.` };
}

export async function run(argv: string[], emit: (line: string) => void = console.log): Promise<unknown> {
  const args = parseArgs(argv);
  const [command, sub, ...rest] = args.positional;
  const json = args.flags.json === true;
  const progress = (event: object) => json ? emit(JSON.stringify({ event: 'progress', ...event })) : process.stderr.write(`${Object.values(event).join(' ')}\n`);
  switch (command) {
    case undefined: case 'help': return HELP;
    case 'status': return status();
    case 'overview': case 'briefing': return trainingOverview();
    case 'human': {
      if (sub === 'prepare') return prepareHumanPilot(need(str(args, 'dataset'), 'human prepare --dataset VERSION'), num(args, 'limit'), args.flags.refresh === true);
      if (sub === 'pilot') {
        const pilot = await readHumanPilot();
        return pilot && { ...pilot, jobs: pilot.jobs.length };
      }
      if (sub === 'status') return humanSummary(actor(args));
      if (sub === 'key') return humanAnswerKey(actor(args), need(rest[0], 'human key DOC --actor human:NAME'));
      if (sub === 'export') {
        const bundle = await exportHumanCorrections({ limit: num(args, 'limit'), validated: args.flags.validated === true,
          includeConsumed: args.flags['include-consumed'] === true });
        const out = str(args, 'out');
        if (!out) return bundle;
        await writeJson(resolve(out), bundle);
        return { out: resolve(out), available: bundle.available, exported: bundle.contributions.length, patterns: bundle.patterns };
      }
      if (sub === 'validate') return checkHumanContributions(list(args, 'ids') ?? [], actor(args),
        need(str(args, 'note'), 'human validate --ids ID,ID --actor TYPE:NAME --note "Source check"'), args.flags.dispute === true);
      if (sub === 'compare') return compareHumanCandidate({ interpreter: str(args, 'interpreter'), ids: list(args, 'ids') ?? [],
        details: str(args, 'details'), aiOnly: str(args, 'ai-only'), control: args.flags.control === true });
      if (sub === 'incorporate' || sub === 'deploy') return recordHumanRelease(need(rest[0], 'human ' + sub + ' RUN --reference NOTE'),
        need(str(args, 'reference'), 'human ' + sub + ' RUN --reference NOTE'), sub === 'deploy');
      throw new LabError('USAGE', 'Usage: human prepare|pilot|status|export|validate|compare|incorporate|deploy');
    }
    case 'import': {
      const paths = [sub, ...rest].filter(Boolean);
      if (!paths.length) throw new LabError('USAGE', 'Usage: import <files|folders...>');
      const url = str(args, 'url');
      return importPaths(paths, { actor: actor(args, false), institution: str(args, 'institution'), region: str(args, 'region'), permissionNote: str(args, 'permission'),
        enqueue: args.flags['no-queue'] !== true, ...(url ? { source: { kind: 'upload' as const, url } } : {}) });
    }
    case 'list': {
      const documents = await listDocuments({ institution: str(args, 'institution'), discipline: str(args, 'discipline'), status: str(args, 'status'), format: str(args, 'format'), search: str(args, 'search') });
      return { count: documents.length, facets: facets(documents), documents };
    }
    case 'dedupe':
      return analyzeCorpusDuplicates({ write: args.flags.write === true, nearDuplicateThreshold: num(args, 'near-threshold') });
    case 'focus':
      return activeFocusQueue({
        task: task(str(args, 'task')),
        split: (str(args, 'split') ?? 'both') as 'train' | 'validation' | 'both',
        limit: num(args, 'limit'),
        maxPerDoc: num(args, 'max-per-doc'),
        targetClasses: list(args, 'target'),
        modelVersion: str(args, 'model'),
        institution: str(args, 'institution'),
        onlyDisagreements: args.flags.disagreements === true,
      });
    case 'review-batch': {
      const file = resolve(need(sub, 'review-batch <patches.json> --actor TYPE:ID'));
      const patches = JSON.parse(await readFile(file, 'utf8')) as BatchReviewPatch[];
      return applyReviewBatch(patches, actor(args), mode(args) ?? 'verify', { dryRun: args.flags['dry-run'] === true });
    }
    case 'diagnose': {
      const t = task(str(args, 'task'));
      const requested = str(args, 'model') ?? 'champion';
      const version = requested === 'champion' ? await championOf(t) : requested;
      if (!version) throw new LabError('NO_MODEL', `No champion for ${t}; pass --model VERSION.`);
      return diagnoseModel({ task: t, version, datasetVersion: str(args, 'dataset'), split: split(args), allowTest: str(args, 'split') === 'test' });
    }
    case 'experiment':
      if (sub === 'list') return listExperiments(num(args, 'limit'));
      return summarizeExperiments();
    case 'show': {
      const docId = need(sub, 'show <docId>');
      return { meta: await readMeta(docId), history: (await readHistory(docId)).length, splits: (await readSplits()).docGroup[docId] ?? null };
    }
    case 'meta': {
      if (sub !== 'set') throw new LabError('USAGE', 'Usage: meta set <docId> [--institution X] ...');
      const docId = need(rest[0], 'meta set <docId>');
      return setMeta(docId, { institution: str(args, 'institution'), region: str(args, 'region'), courseCode: str(args, 'course-code'), courseName: str(args, 'course-name'),
        term: str(args, 'term'), discipline: str(args, 'discipline'), academicPeriod: str(args, 'period'), tags: str(args, 'tags'), permissionNote: str(args, 'permission') });
    }
    case 'queue':
      if (sub === 'status' || !sub) return queueStatus();
      if (sub === 'run') return runQueue({ limit: num(args, 'limit'), onProgress: e => progress(e) });
      if (sub === 'retry-failed') return retryFailed();
      if (sub === 'recover') return { recovered: await recoverInterrupted() };
      if (sub === 'enqueue') return enqueue(rest.length ? rest : await listDocIds(), { force: args.flags.force === true });
      throw new LabError('USAGE', 'Usage: queue status|run|retry-failed|recover|enqueue');
    case 'next': return nextDocument();
    case 'review': {
      if (sub !== 'show') throw new LabError('USAGE', 'Usage: review show <docId>');
      return reviewView(need(rest[0], 'review show <docId>'), { rows: args.flags['no-rows'] !== true, history: args.flags.history === true });
    }
    case 'annotate': {
      const docId = need(sub, 'annotate <docId> --patch ops.json --actor TYPE:ID');
      const patch = patchSchema.parse(JSON.parse(await readFile(resolve(need(str(args, 'patch'), 'annotate <docId> --patch ops.json')), 'utf8')));
      return applyPatch(docId, patch, actor(args), mode(args));
    }
    case 'approve': {
      const docId = need(sub, 'approve <docId> (--document | --record ID [--field F])');
      const record = str(args, 'record'), field = str(args, 'field');
      const op = args.flags.document === true ? { op: 'approveDocument' } : record ? field ? { op: 'approveField', recordId: record, field } : { op: 'approveRecord', recordId: record } : undefined;
      if (!op) throw new LabError('USAGE', 'Usage: approve <docId> (--document | --record ID [--field F])');
      return applyPatch(docId, { ops: [op] }, actor(args), mode(args) ?? (args.flags.document === true ? 'verify' : undefined));
    }
    case 'flag': return applyPatch(need(sub, 'flag <docId> --note "..."'), { ops: [{ op: 'flagDocument', note: need(str(args, 'note'), 'flag <docId> --note "..."') }] }, actor(args));
    case 'legacy': return importLegacyFixtures();
    case 'batch':
      if (sub === 'export') return exportBatch({ out: resolve(need(str(args, 'out'), 'batch export --out DIR')), limit: num(args, 'limit'), docIds: list(args, 'docs') });
      if (sub === 'import') return importBatch(resolve(need(rest[0], 'batch import <responses.jsonl> --actor external-ai:NAME')), actor(args), mode(args));
      throw new LabError('USAGE', 'Usage: batch export|import');
    case 'semantic': {
      if (sub === 'import') return importSemanticBatch(resolve(need(rest[0], 'semantic import <responses.jsonl> --actor external-ai:NAME')), actor(args));
      if (sub === 'evaluate') return evaluateSemanticCoverage({ dataset: str(args, 'dataset'), split: split(args), allowTest: str(args, 'split') === 'test' });
      const docId = need(rest[0], 'semantic export|grade <docId>');
      if (sub === 'export') return exportSemanticBatch(resolve(need(str(args, 'out'), 'semantic export <docId> --out DIR')), {
        docId, whole: args.flags.whole === true, kind: str(args, 'kind'), offset: num(args, 'offset'), limit: num(args, 'limit'),
      });
      if (sub === 'grade') return semanticGradeView(docId, JSON.parse(await readFile(resolve(need(str(args, 'scenario'), 'semantic grade <docId> --scenario FILE.json')), 'utf8')));
      throw new LabError('USAGE', 'Usage: semantic export|import|grade');
    }
    case 'dataset':
      if (sub === 'build') {
        const min = str(args, 'min') ?? 'verified';
        if (min !== 'verified' && min !== 'independently-validated') throw new LabError('USAGE', '--min must be verified or independently-validated');
        return buildDataset({ minVerification: min, requireHuman: args.flags['require-human'] === true }, { humanDeadlines: args.flags['human-deadlines'] === true });
      }
      if (sub === 'list' || !sub) return (await listDatasets()).map(d => ({ version: d.version, createdAt: d.createdAt, policy: d.policy, documents: d.documents.length, counts: d.counts }));
      if (sub === 'show') return readManifest(need(rest[0], 'dataset show <version>'));
      if (sub === 'export') { const v = need(rest[0], 'dataset export <version> --out FILE.zip'); return exportDataset(v, resolve(str(args, 'out') ?? `${v}.zip`)); }
      if (sub === 'import') return importDataset(resolve(need(rest[0], 'dataset import FILE.zip')));
      throw new LabError('USAGE', 'Usage: dataset build|list|show|export|import');
    case 'splits':
      if (sub === 'reserve-institution') return reserveInstitution(need(rest[0], 'splits reserve-institution "Institution Name"'));
      if (sub === 'assign') return assignSplits();
      if (sub === 'check') return checkSplits();
      if (sub === 'show' || !sub) return readSplits();
      throw new LabError('USAGE', 'Usage: splits assign|check|show');
    case 'train': {
      const result = await train({
        task: task(str(args, 'task')),
        datasetVersion: str(args, 'dataset'),
        grid: list(args, 'grid')?.map(Number),
        epochs: num(args, 'epochs'),
        learningRate: num(args, 'lr'),
        minDf: num(args, 'min-df'),
        classWeight: str(args, 'class-weight') as 'auto' | 'sqrt-balanced' | 'balanced' | 'none' | undefined,
        architecture: str(args, 'arch') as 'auto' | 'logistic' | 'linear-svm' | undefined,
        selection: str(args, 'selection') as 'auto' | 'grouped-cv' | 'validation' | undefined,
        calibrate: args.flags['no-calibrate'] !== true,
        numericWeight: num(args, 'numeric-weight'),
        onProgress: e => progress(e),
      });
      return {
        modelVersion: result.artifact.modelVersion, reused: result.reused, path: result.path,
        datasetVersion: result.artifact.datasetVersion, architecture: result.artifact.architecture,
        classWeight: result.artifact.hyperparameters.classWeight, C: result.artifact.hyperparameters.C,
        calibration: result.artifact.calibration, selection: result.artifact.selection,
        metrics: result.metrics, promoted: false, note: 'Training never promotes. Use `models gate` and `models promote`.',
      };
    }
    case 'train-all': {
      const datasetVersion = str(args,'dataset') ?? (await buildDataset()).manifest.version;
      const selected = args.flags['semantic-only'] === true ? semanticTasks : tasks;
      const results = [];
      for (const [index, target] of selected.entries()) {
        const event = (stage: string, detail: string, percent: number) => progress({ stage, detail:`${target} · ${detail}`, percent:Math.round((index+percent/100)*100/selected.length) });
        try {
          const result = await train({ task:target,datasetVersion,onProgress:e=>event(e.stage,e.detail ?? '',e.percent) });
          const evaluation = result.metrics.validation ? await evaluateModel({ task:target,version:result.artifact.modelVersion,datasetVersion }) : null;
          results.push({task:target,status:'trained',version:result.artifact.modelVersion,evaluation,validation:result.metrics.validation});
        } catch (error) {
          if (!(error instanceof LabError) || error.code !== 'INSUFFICIENT_DATA') throw error;
          results.push({task:target,status:'needs-labels',reason:error.message});
          event('skipped',error.message,100);
        }
      }
      return { datasetVersion, results };
    }
    case 'evaluate': {
      if (args.flags.interpreter) return evaluateInterpreter({ split: (str(args, 'split') ?? 'validation') as SplitName | 'all', datasetVersion: str(args, 'dataset'), allowTest: args.flags['allow-test'] === true || str(args, 'split') === 'test', rerun: args.flags['no-rerun'] !== true, interpreter: typeof args.flags.interpreter === 'string' ? args.flags.interpreter : undefined });
      if (args.flags.hybrid) return evaluateHybridEndToEnd({
        split: split(args), datasetVersion: str(args, 'dataset'), models: { 'date-role': str(args, 'date-role-model') },
        rerun: args.flags['no-rerun'] !== true, allowTest: str(args, 'split') === 'test',
      });
      const t = task(str(args, 'task'));
      const requested = str(args, 'model') ?? 'champion';
      const version = requested === 'champion' ? await championOf(t) : requested;
      if (!version) throw new LabError('NO_MODEL', `No champion for ${t}; pass --model VERSION.`);
      return evaluateModel({ task: t, version, datasetVersion: str(args, 'dataset'), split: split(args), allowTest: str(args, 'split') === 'test' });
    }
    case 'runs':
      if (sub === 'show') { const id = need(rest[0], 'runs show <runId>'); return readJson(labPath('evaluations', `${id}.json`)); }
      return (await listRuns()).map(r => ({ id: r.id, kind: r.kind, split: r.split, at: (r as { at?: string }).at }));
    case 'models':
      if (sub === 'list' || !sub) return listModels(str(args, 'task') ? task(str(args, 'task')) : undefined);
      if (sub === 'show') return showModel(task(rest[0]), need(rest[1], 'models show T V'));
      if (sub === 'compare') return compareModels(task(rest[0]), need(rest[1], 'models compare T A B'), need(rest[2], 'models compare T A B'), str(args, 'dataset'));
      if (sub === 'gate') return promotionGate(task(rest[0]), need(rest[1], 'models gate T V'), str(args, 'dataset'));
      if (sub === 'promote') return promote(task(rest[0]), need(rest[1], 'models promote T V'), actor(args, false), { force: args.flags.force === true, reason: str(args, 'reason') });
      if (sub === 'rollback') return rollback(task(rest[0]), actor(args, false), str(args, 'reason'));
      if (sub === 'export') { const t = task(rest[0]), v = need(rest[1], 'models export T V --out FILE.zip'); return exportModel(t, v, resolve(str(args, 'out') ?? `${v}.zip`)); }
      throw new LabError('USAGE', 'Usage: models list|show|compare|gate|promote|rollback|export');
    case 'reproduce': return reproduce(task(sub), need(rest[0], 'reproduce T V'));
    case 'migrate': return migrateStore(args.flags.check === true);
    default: throw new LabError('USAGE', `Unknown command ${command}. Run \`npm run lab -- help\`.`);
  }
}

function printHuman(result: unknown) {
  if (typeof result === 'string') console.log(result);
  else console.log(JSON.stringify(result, null, 2));
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]).replace(/\\/g, '/').endsWith('training-lab/cli.ts');
if (invokedDirectly) {
  const argv = process.argv.slice(2);
  const json = argv.includes('--json');
  run(argv).then(result => {
    if (json) console.log(JSON.stringify({ ok: true, result }));
    else printHuman(result);
  }, (error: unknown) => {
    const e = error as LabError & { issues?: unknown };
    const payload = { ok: false, error: { code: e.code ?? (e.issues ? 'INVALID_INPUT' : 'ERROR'), message: e.message, details: e.details ?? e.issues } };
    if (json) console.log(JSON.stringify(payload));
    else console.error(`Error (${payload.error.code}): ${payload.error.message}`);
    process.exitCode = e.code === 'USAGE' ? 2 : 1;
  });
}
