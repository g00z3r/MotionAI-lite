export type AiAssistProviderId = 'openai' | 'gemini' | 'openrouter' | 'clod' | 'custom';

export interface AiAssistProviderPreset {
  id: AiAssistProviderId;
  label: string;
  baseUrl: string;
  defaultModel: string;
  keyHint: string;
}

export const AI_ASSIST_PROVIDERS: readonly AiAssistProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    keyHint: 'sk-…',
  },
  {
    id: 'gemini',
    label: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    keyHint: 'AIza…',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'google/gemini-2.5-flash',
    keyHint: 'sk-or-…',
  },
  {
    id: 'clod',
    label: 'CLōD',
    baseUrl: 'https://api.clod.io/v1',
    defaultModel: 'clod/gemma-4-31b-it',
    keyHint: 'clod_…',
  },
  {
    id: 'custom',
    label: 'Custom (OpenAI-compatible)',
    baseUrl: '',
    defaultModel: '',
    keyHint: 'API key (optional for local endpoints)',
  },
];

export interface AiAssistPublicConfig {
  configured: boolean;
  enabled: boolean;
  provider: AiAssistProviderId;
  baseUrl: string;
  model: string;
  keyPreview: string | null;
}

export interface SaveAiAssistConfigInput {
  enabled: boolean;
  provider: AiAssistProviderId;
  baseUrl?: string;
  model?: string;
  apiKey?: string;
  clearKey?: boolean;
}

export interface AssistSyllabusQuestionInput {
  field: 'date' | 'weight' | 'courseCode' | 'courseName';
  question: string;
  entity: string;
  semester: { label: string; start: string; end: string };
  candidates: Array<{ value: string; label: string }>;
  passages: string[];
}

export interface AssistSyllabusQuestionResult {
  suggestion: {
    kind: 'value' | 'unresolved';
    value?: string;
    reason: string;
  } | null;
  note?: string;
}
