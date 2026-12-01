import nlp from 'compromise';
import { fuzzy } from 'fast-fuzzy';
import { parse } from 'chrono-node';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import type { StudentContext } from '../../../../shared/types';
import { normalizeTypos } from './entities';
import {recordMatches} from './matching';
import { aiStatus, localAIEnabled } from '../../../ai/runtime';
// Examples describe meanings, not accepted command spellings. No model output is an action.
export const examples: Record<string, string[]> = {
    cancel: ['Cancel the appointment', 'Remove my meeting', 'The dentist visit is cancelled', 'Drop the event from my calendar', 'Rob called off our meeting', 'I am not going to the party anymore'],
    add: ['I have a meeting tomorrow', 'Book time for a party', 'Add a work shift', 'Put a commitment on Friday', 'I will be at soccer practice'],
    move: ['Move my appointment to Friday', 'My meeting has been pushed back an hour', 'Rename the event', 'Make my work shift longer'],
    query: ['What is on my calendar', 'Show my schedule', 'Am I working tomorrow', 'When is my next meeting', 'What have I got coming up', 'What does the rest of my week look like', 'Give me an agenda', 'Summarize my upcoming days'],
    grade: ['I got 60 percent on the exam', 'Record my assessment score', 'My midterm mark was 85', 'I failed my math test', 'The test went badly', 'I did really poorly on my exam'],
    goal: ['Reduce my weekly study target', 'Five hours is too much', 'Change my study goal', 'Can I study on weekends instead', 'My study workload is not working for me', 'This study goal is exhausting', 'I cannot make this timetable work', 'The workload is unrealistic'],
    course: ['Add a new course', 'Edit my course details', 'I am taking Biology BIO101', 'Change the difficulty of calculus'],
    assessment: ['Add an assessment', 'My chemistry assignment is due on Friday worth 20 percent', 'Change the deadline of my exam', 'Rename my quiz'],
    semester: ['Create a semester', 'Switch to the winter term', 'Edit the semester dates', 'List my semesters'],
    profile: ['Call me Alex', 'Change my name', 'I prefer shorter study sessions', 'I study best in the morning', 'Set my study preferences'],
    document: ['Show my course documents', 'Rename a document', 'Delete my syllabus file', 'Upload a syllabus for review', 'Replace the lecture notes file'],
    availability: ['I can study weekends from 10 to 2', 'I am unavailable on Mondays', 'Change my weekly study hours', 'I am free every Thursday evening'],
    study: ['I studied calculus for 30 minutes', 'I missed my physics session', 'I only managed twenty minutes', 'Record my study time'],
    checkin: ['I am finished studying for today', 'Evening check in', 'Let us review how my day went'],
    briefing: ['What should I focus on', 'Give me my morning briefing', 'Help prioritize my courses'],
    progress: ['How much have I studied', 'Show my study statistics', 'How am I doing with my progress'],
    plan: ['Generate my semester plan', 'Rebalance my schedule', 'Reschedule my study sessions', 'Move calculus study to tomorrow'],
    clarify: ['The other one', 'I do not know', 'I am overwhelmed', 'That is not what I meant'],
    unsupported: ['What is the weather', 'Write an essay for me', 'Tell me a joke', 'Order a pizza', 'Explain quantum mechanics']
};
type Encoder = (text: string | string[], options: Record<string, unknown>) => Promise<{
    tolist(): number[][];
}>;
let ready: Promise<{
    embed: Encoder;
    rows: {
        intent: string;
        text: string;
        vector: number[];
    }[];
} | null> | undefined;
export let modelStatus = 'not loaded';
async function load() {
    // The generative interpreter owns semantics when it is healthy. Keep the
    // measured encoder only as an outage/explicit-off fallback, not a second brain.
    if (localAIEnabled() && aiStatus.state !== 'unavailable') return null;
    return ready ||= (async () => {
        try {
            const cache = resolve(process.env.NLP_MODEL_CACHE || 'data/evaluation-models');
            const assets = JSON.parse(await readFile(new URL('../../../../evaluation/model-assets.json', import.meta.url), 'utf8')) as {
                file: string;
                sha256: string;
            }[];
            for (const asset of assets) {
                const bytes = await readFile(resolve(cache, ...asset.file.split('\\')));
                if (createHash('sha256').update(bytes).digest('hex').toUpperCase() !== asset.sha256)
                    throw new Error('Encoder asset mismatch');
            }
            const { pipeline, env } = await import('@huggingface/transformers');
            env.allowRemoteModels=false;
            const embed = await pipeline('feature-extraction', resolve(cache,'Xenova','all-MiniLM-L6-v2'), { dtype: 'q8', local_files_only: true }) as unknown as Encoder;
            const rows = Object.entries(examples).flatMap(([intent, texts]) => texts.map(text => ({ intent, text })));
            const vectors = (await embed(rows.map(r => r.text), { pooling: 'mean', normalize: true })).tolist();
            modelStatus = 'MiniLM q8 local';
            return { embed, rows: rows.map((r, i) => ({ ...r, vector: vectors[i] })) };
        }
        catch {
            modelStatus = 'unavailable; conservative lexical fallback';
            return null;
        }
    })();
}
export interface Meaning {
    intent: string;
    score: number;
    margin: number;
    source: string;
    candidates: {
        intent: string;
        score: number;
    }[];
    people: string[];
    dates: string[];
    negative: boolean;
    negatedPredicates: string[];
    uncertain: boolean;
    hypothetical: boolean;
    dissatisfied: boolean;
    urgent: boolean;
    actionAuthorized: boolean;
    question: boolean;
}
export async function understand(text: string, ctx: StudentContext): Promise<Meaning> {
    text = normalizeTypos(text.replace(/[‘’]/g, "'"));
    const doc = nlp(text);
    const expanded=nlp(text);expanded.contractions().expand();
    const grammaticalText=expanded.text();
    const model = await load();
    let scores: {
        intent: string;
        score: number;
    }[];
    if (model) {
        const v = (await model.embed(text, { pooling: 'mean', normalize: true })).tolist()[0];
        scores = model.rows.map(r => ({ intent: r.intent, score: v.reduce((s, x, i) => s + x * r.vector[i], 0) }));
    }
    else
        scores = Object.entries(examples).flatMap(([intent, texts]) => texts.map(t => ({ intent, score: fuzzy(text, t) })));
    const grouped = new Map<string, number>();
    for (const row of scores)
        grouped.set(row.intent, Math.max(grouped.get(row.intent) || 0, row.score));
    const ranked = [...grouped].map(([intent, score]) => ({ intent, score })).sort((a, b) => b.score - a.score);
    const best = ranked[0];
    const negatives = doc.verbs().isNegative().out('array') as string[];
    type VerbShape = {
        text?: string;
        verb?: {
            infinitive?: string;
            grammar?: {
                tense?: string;
            };
        };
    };
    const negativeRoots = (doc.verbs().isNegative().json() as VerbShape[]).map(row => row.verb?.infinitive || row.text).join(' ');
    const allVerbs = doc.verbs().json() as VerbShape[];
    const allRoots = allVerbs.map(row => row.verb?.infinitive || row.text).join(' ');
    const primary = allVerbs[0]?.verb?.infinitive?.toLowerCase() || '', desired = allVerbs[1]?.verb?.infinitive?.toLowerCase() || '';
    const preserve = ['keep', 'retain'].includes(primary) || ['want', 'like', 'need'].includes(primary) && ['keep', 'retain'].includes(desired);
    const effect = /\b(?:cancel|remove|delete|move|change|add|save|record|log|switch|apply)\b/i;
    const deniedAction = effect.test(negativeRoots) || /\bdo\b/i.test(negativeRoots) && effect.test(allRoots);
    const caughtUp = /\b(?:caught up|ahead of schedule|finished early)\b/i.test(text) && !effect.test(allRoots);
    const deniedDesire = !caughtUp && /\b(?:want|need|intend|mean|going|plan|suppose|think|believe|ask|expect|allow|permit|agree|authorize)\b/i.test(negativeRoots);
    const question = /^(?:what|which|where|when|how|who|did|do i|is|are|was|were|has|have i|can i|could i)\b/i.test(text) || /\b(?:tell|show|know|check|ask|see|find out|remember)\b.{0,30}\b(?:if|whether|when|what|who|why)\b/i.test(text);
    const past = allVerbs.some(row => row.verb?.grammar?.tense === 'PastTense');
    // A small authorization vocabulary complements imperfect imperative tagging;
    // it neither selects an intent nor supplies a target or any missing fields.
    const explicitRequest = /^(?:(?:actually|okay|well|no|yeah|hey)[, ]+)*(?:please\s+)?(?:get rid of|cancel|delete|remove|move|reschedule|shift|push|add|book|schedule|set|update|change|record|log|generate|build|make|rename|extend|shorten|replan|reduce|raise|approve|accept|put|drop|clear|take)\b/i.test(text);
    const reportedMove = /\b(?:is now|has been moved|was moved|has moved|got moved|was rescheduled)\b/i.test(text) && recordMatches(text, ctx.commitments, c => [c.title]).length === 1;
    const actionAuthorized = !question && (explicitRequest || reportedMove || doc.verbs().isImperative().out('array').length > 0 || past || /\b(?:can|could|would|will)\s+(?:you|we)\b|\b(?:i have|i've got|i got|i am|i'm|i will|i'll|i want|i need|i'd like|i would like|my name is)\b|\bi\s+(?:wanna|gotta|prefer|study|aim|(?:can|cannot|can't) study)\b|\b(?:is|'s|has been)\s+(?:cancelled|canceled|called off)\b|\b(?:no longer|anymore|not going|won't be happening)\b/i.test(text));
    const dates = parse(text, { instant: new Date(`${ctx.today}T12:00:00Z`), timezone: 0 }, { forwardDate: true }).filter(r => r.start.isCertain('day') || r.start.isCertain('weekday') || /\b(?:today|tomorrow|yesterday|weeks?|months?)\b/i.test(r.text)).flatMap(r => [r.start, ...(r.end ? [r.end] : [])]).map(c => `${c.get('year')}-${String(c.get('month')).padStart(2, '0')}-${String(c.get('day')).padStart(2, '0')}`);
    return { intent: best.intent, score: best.score, margin: best.score - ranked[1].score, source: model ? 'embedding' : 'fuzzy', candidates: ranked.slice(0, 3), people: doc.people().out('array'), dates, negatedPredicates: negatives, urgent: /\b(?:urgent|asap|right away|immediately)\b/i.test(text), actionAuthorized, question,
        negative: preserve || deniedAction || deniedDesire || /\bleave\b.{0,80}\balone\b/i.test(text) || /\b(?:do not|don't|dont|never|not|wouldn't|shouldn't|can't|won't|will not|cannot|should not|no need to)\s+(?:please\s+)?(?:cancel|remove|delete|move|change|add|save|record|log|switch|apply)\b/i.test(text) || (/\b(?:cancel|delete|remove|move|save|record|apply|add)\b/i.test(text) && /\b(?:actually (?:no|don't)|but (?:no|don't|do not)|not to)\b/i.test(text)),
        uncertain: /\b(?:maybe|might|perhaps|not sure|possibly|may have|thinking about|considering|contemplating|haven't decided|have not decided)\b/i.test(text) || /\bdecide\b/.test(negativeRoots),
        hypothetical: /\b(?:what if|suppose|hypothetically|simulate|imagine|if (?:i|we|you) (?:were|was)|would happen if)\b/i.test(text),
        dissatisfied: /\b(?:too much|too long|(?:isn't|ain't|is not|won't) (?:gonna |going to )?work(?:ing)?|not work(?:ing)?|can't (?:manage|keep up)|overwhelmed|unsustainable|exhausting|brutal|unmanageable|unrealistic)\b/i.test(grammaticalText) };
}
export {recordMatches} from './matching';
