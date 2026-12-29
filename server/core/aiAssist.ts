import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  AI_ASSIST_PROVIDERS,
  type AiAssistProviderId,
  type AiAssistPublicConfig,
  type AssistSyllabusQuestionInput,
  type AssistSyllabusQuestionResult,
  type SaveAiAssistConfigInput,
} from '../../shared/aiAssist';
import type { ApplicationServices } from '../../shared/services';
import { ServiceError } from './errors';
import type { Store } from './store';

interface StoredAiAssistConfig {
  enabled: boolean;
  provider: AiAssistProviderId;
  baseUrl: string;
  model: string;
  apiKey: string;
}

const DEFAULT_CONFIG: StoredAiAssistConfig = {
  enabled: false,
  provider: 'openai',
  baseUrl: AI_ASSIST_PROVIDERS[0].baseUrl,
  model: AI_ASSIST_PROVIDERS[0].defaultModel,
  apiKey: '',
};

function configPathFor(store: Store) {
  return join(dirname(store.uploadDirectory), 'ai-assist.json');
}

function maskKey(key: string): string | null {
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return '••••' + trimmed.slice(-2);
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
}

function isLocalEndpoint(url: URL): boolean {
  return url.hostname === '127.0.0.1' || url.hostname === 'localhost' || url.hostname === '::1';
}

export function validateBaseUrl(raw: string): string {
  const cleaned = raw.trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new ServiceError('INVALID_INPUT', 'Enter a valid API base URL (for example, https://api.openai.com/v1).');
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalEndpoint(parsed))) {
    throw new ServiceError('INVALID_INPUT', 'API base URL must use HTTPS (or HTTP only for localhost).');
  }
  return cleaned;
}

async function readStoredConfig(store: Store): Promise<StoredAiAssistConfig> {
  try {
    const raw = await readFile(configPathFor(store), 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAiAssistConfig>;
    const provider = AI_ASSIST_PROVIDERS.some(p => p.id === parsed.provider) ? parsed.provider! : 'openai';
    const preset = AI_ASSIST_PROVIDERS.find(p => p.id === provider)!;
    return {
      enabled: Boolean(parsed.enabled),
      provider,
      baseUrl: typeof parsed.baseUrl === 'string' && parsed.baseUrl.trim() ? parsed.baseUrl.trim() : preset.baseUrl,
      model: typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : preset.defaultModel,
      apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
    };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

function toPublicConfig(stored: StoredAiAssistConfig): AiAssistPublicConfig {
  let local = false;
  try {
    local = !!stored.baseUrl && isLocalEndpoint(new URL(stored.baseUrl));
  } catch {
    local = false;
  }
  const hasKey = stored.apiKey.trim().length > 0;
  const configured = Boolean(stored.baseUrl && stored.model && (hasKey || local));
  return {
    configured,
    enabled: configured && stored.enabled,
    provider: stored.provider,
    baseUrl: stored.baseUrl,
    model: stored.model,
    keyPreview: maskKey(stored.apiKey),
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1].trim() : trimmed;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(body.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function validateAiSuggestion(
  input: AssistSyllabusQuestionInput,
  parsed: Record<string, unknown> | null,
): AssistSyllabusQuestionResult {
  if (!parsed) {
    return { suggestion: null, note: 'The AI response could not be parsed cleanly. Use the syllabus excerpts directly.' };
  }
  const reason = typeof parsed.reason === 'string' ? parsed.reason.trim().slice(0, 220) : 'Based on the supplied syllabus excerpts.';
  if (parsed.leaveUnknown === true || parsed.value === null || parsed.value === '') {
    return { suggestion: { kind: 'unresolved', reason } };
  }
  const value = String(parsed.value).trim();
  const candidateValues = new Set(input.candidates.map(c => c.value));
  const corpus = input.passages.join('\n');

  if (input.field === 'date') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return { suggestion: null, note: 'Suggested date was not in YYYY-MM-DD format and was discarded.' };
    }
    if (!candidateValues.has(value) && (value < input.semester.start || value > input.semester.end)) {
      return { suggestion: null, note: 'Suggested date fell outside the semester and was discarded.' };
    }
    return { suggestion: { kind: 'value', value, reason } };
  }

  if (input.field === 'weight') {
    const num = Number(value.replace(/%$/, ''));
    if (!Number.isFinite(num) || num < 0 || num > 100) {
      return { suggestion: null, note: 'Suggested weight was outside 0–100% and was discarded.' };
    }
    const cleanNum = String(num);
    if (!candidateValues.has(cleanNum) && !corpus.includes(cleanNum)) {
      return { suggestion: null, note: 'Suggested weight was not found in the syllabus excerpts and was discarded.' };
    }
    return { suggestion: { kind: 'value', value: cleanNum, reason } };
  }

  if (input.field === 'courseCode') {
    if (value.length < 2 || value.length > 30) {
      return { suggestion: null, note: 'Suggested course code was invalid and was discarded.' };
    }
    return { suggestion: { kind: 'value', value, reason } };
  }

  if (input.field === 'courseName') {
    if (value.length < 2 || value.length > 100) {
      return { suggestion: null, note: 'Suggested course name was invalid and was discarded.' };
    }
    return { suggestion: { kind: 'value', value, reason } };
  }

  return { suggestion: null };
}

export function aiAssistServices(
  store: Store,
  fetchImpl: typeof fetch = globalThis.fetch,
): Pick<ApplicationServices, 'getAiAssistConfig' | 'saveAiAssistConfig' | 'assistSyllabusQuestion'> {
  return {
    async getAiAssistConfig() {
      return toPublicConfig(await readStoredConfig(store));
    },

    async saveAiAssistConfig(input: SaveAiAssistConfigInput) {
      const existing = await readStoredConfig(store);
      const preset = AI_ASSIST_PROVIDERS.find(p => p.id === input.provider) ?? AI_ASSIST_PROVIDERS[0];
      const nextBaseUrl = input.baseUrl !== undefined
        ? (input.baseUrl.trim() ? validateBaseUrl(input.baseUrl) : preset.baseUrl)
        : (input.provider !== existing.provider ? preset.baseUrl : existing.baseUrl);
      const nextModel = (input.model !== undefined
        ? input.model.trim()
        : (input.provider !== existing.provider ? preset.defaultModel : existing.model)).slice(0, 120);
      const nextKey = input.clearKey
        ? ''
        : (input.apiKey !== undefined && input.apiKey.trim() ? input.apiKey.trim() : existing.apiKey);

      const next: StoredAiAssistConfig = {
        enabled: Boolean(input.enabled),
        provider: input.provider,
        baseUrl: nextBaseUrl,
        model: nextModel,
        apiKey: nextKey,
      };
      const filePath = configPathFor(store);
      await mkdir(dirname(filePath), { recursive: true });
      await writeFile(filePath, JSON.stringify(next, null, 2), 'utf8');
      return toPublicConfig(next);
    },

    async assistSyllabusQuestion(input: AssistSyllabusQuestionInput): Promise<AssistSyllabusQuestionResult> {
      const stored = await readStoredConfig(store);
      const pub = toPublicConfig(stored);
      if (!pub.enabled) {
        throw new ServiceError('INVALID_INPUT', 'Optional AI assist is off. Add an API key in Settings to use it.');
      }

      const passages = input.passages.slice(0, 8).map((p, i) => `[${i + 1}] ${p.slice(0, 600)}`).join('\n');
      const candidates = input.candidates.slice(0, 6).map(c => `- ${c.value} (${c.label})`).join('\n');
      const systemPrompt = [
        'You help a university student resolve ONE specific ambiguous field from syllabus excerpts.',
        'STRICT RULES:',
        '1. Use ONLY the provided syllabus excerpts and candidates. NEVER guess or invent a date, weight, or code.',
        '2. Never borrow a date from a different assignment or exam.',
        '3. If the excerpts do not clearly state the answer for THIS exact item, set "leaveUnknown": true and "value": null.',
        '4. Reply ONLY with a single JSON object: {"value": string | null, "leaveUnknown": boolean, "reason": string}.',
        '5. For date fields, "value" must be YYYY-MM-DD. For weight fields, "value" must be a number like "15". Keep "reason" under 20 words.',
      ].join('\n');
      const userPrompt = [
        `Semester: ${input.semester.label} (${input.semester.start} to ${input.semester.end})`,
        `Field: ${input.field}`,
        `Item: ${input.entity}`,
        `Question: ${input.question}`,
        candidates ? `Candidates:\n${candidates}` : 'Candidates: none',
        `Syllabus excerpts:\n${passages || '(none provided)'}`,
      ].join('\n\n');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 14_000);
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (stored.apiKey.trim()) headers.Authorization = `Bearer ${stored.apiKey.trim()}`;
        const response = await fetchImpl(`${stored.baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          signal: controller.signal,
          body: JSON.stringify({
            model: stored.model,
            temperature: 0,
            max_tokens: 220,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: userPrompt },
            ],
          }),
        });
        if (!response.ok) {
          return { suggestion: null, note: `Provider returned HTTP ${response.status}. Check your API key or model in Settings.` };
        }
        const payload = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
        const content = payload.choices?.[0]?.message?.content ?? '';
        return validateAiSuggestion(input, extractJsonObject(content));
      } catch (err) {
        const msg = err instanceof Error && err.name === 'AbortError'
          ? 'AI request timed out. You can still resolve this manually.'
          : 'Could not reach the configured AI endpoint. You can still resolve this manually.';
        return { suggestion: null, note: msg };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
