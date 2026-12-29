import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../server/core/store';
import { aiAssistServices, validateAiSuggestion } from '../server/core/aiAssist';

test('optional AI assist config stores locally, masks API keys, validates URLs, and clears cleanly', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'motion-ai-assist-'));
  try {
    const store = await openStore(join(temp, 'db.json'));
    const svc = aiAssistServices(store);

    const initial = await svc.getAiAssistConfig({});
    assert.equal(initial.configured, false);
    assert.equal(initial.enabled, false);
    assert.equal(initial.keyPreview, null);

    // Non-HTTPS remote URL rejected
    await assert.rejects(
      svc.saveAiAssistConfig({ enabled: true, provider: 'custom', baseUrl: 'http://evil.example.com/v1', model: 'm', apiKey: 'sk-1234567890' }),
      /HTTPS/,
    );

    // Save with OpenAI preset and key
    const saved = await svc.saveAiAssistConfig({
      enabled: true,
      provider: 'openai',
      apiKey: 'sk-test-secret-key-9999',
    });
    assert.equal(saved.configured, true);
    assert.equal(saved.enabled, true);
    assert.equal(saved.keyPreview, 'sk-t…9999');
    assert.ok(!JSON.stringify(saved).includes('sk-test-secret-key-9999'));

    // Clearing key disables assist cleanly
    const cleared = await svc.saveAiAssistConfig({
      enabled: false,
      provider: 'openai',
      clearKey: true,
    });
    assert.equal(cleared.configured, false);
    assert.equal(cleared.enabled, false);
    assert.equal(cleared.keyPreview, null);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test('assistSyllabusQuestion stays grounded and discards out-of-term or ungrounded AI hallucinations', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'motion-ai-assist-mock-'));
  try {
    const store = await openStore(join(temp, 'db.json'));
    let mockContent = '';
    const mockFetch = (async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: mockContent } }] }),
    })) as unknown as typeof fetch;

    const svc = aiAssistServices(store, mockFetch);

    // Refused while off
    await assert.rejects(
      svc.assistSyllabusQuestion({
        field: 'date',
        question: 'When is Midterm 1 due?',
        entity: 'Midterm 1',
        semester: { label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' },
        candidates: [{ value: '2026-10-15', label: 'Oct 15, 2026' }],
        passages: ['Midterm 1 will be held on October 15, 2026.'],
      }),
      /off/,
    );

    await svc.saveAiAssistConfig({ enabled: true, provider: 'openai', apiKey: 'sk-valid-test-key-1234' });

    // Valid grounded date
    mockContent = '{"value":"2026-10-15","leaveUnknown":false,"reason":"Syllabus states October 15, 2026."}';
    const good = await svc.assistSyllabusQuestion({
      field: 'date',
      question: 'When is Midterm 1 due?',
      entity: 'Midterm 1',
      semester: { label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' },
      candidates: [{ value: '2026-10-15', label: 'Oct 15, 2026' }],
      passages: ['Midterm 1 will be held on October 15, 2026.'],
    });
    assert.deepEqual(good.suggestion, { kind: 'value', value: '2026-10-15', reason: 'Syllabus states October 15, 2026.' });

    // Hallucinated out-of-term date rejected
    const badDate = validateAiSuggestion(
      {
        field: 'date',
        question: 'When is Final Project due?',
        entity: 'Final Project',
        semester: { label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' },
        candidates: [],
        passages: ['Final project due date will be announced in class.'],
      },
      { value: '2027-04-10', leaveUnknown: false, reason: 'Guessed.' },
    );
    assert.equal(badDate.suggestion, null);

    // Hallucinated ungrounded weight rejected
    const badWeight = validateAiSuggestion(
      {
        field: 'weight',
        question: 'What is the weight of Essay?',
        entity: 'Essay',
        semester: { label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' },
        candidates: [{ value: '20', label: '20%' }],
        passages: ['Essay is worth 20% of your grade.'],
      },
      { value: '45', leaveUnknown: false, reason: 'Invented.' },
    );
    assert.equal(badWeight.suggestion, null);

    // Honest leaveUnknown passes through cleanly
    mockContent = '{"value":null,"leaveUnknown":true,"reason":"The excerpt says the date will be announced later."}';
    const unknown = await svc.assistSyllabusQuestion({
      field: 'date',
      question: 'When is Lab 3 due?',
      entity: 'Lab 3',
      semester: { label: 'Fall 2026', start: '2026-09-01', end: '2026-12-20' },
      candidates: [],
      passages: ['Lab 3 due date will be posted on Avenue.'],
    });
    assert.equal(unknown.suggestion?.kind, 'unresolved');
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
