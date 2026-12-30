import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate test storage inside a temporary directory
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zeva-routing-test-'));
process.env.ZEVA_DATA_DIR = tmpDir;
process.env.ZEVA_ENCRYPTION_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

// Ensure GEMINI_API_KEY is NOT set for all routing tests below
delete process.env.GEMINI_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.GROQ_API_KEY;
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

import {
  getStore,
  persistStore,
  resetStoreCache,
} from '../lib/zeva-store';
import {
  getDefaultModelForProvider,
  inferCapabilitiesForModel,
  isOpenRouterFreeModel,
  validateProviderModel,
} from '../lib/zeva-vault';
import {
  classifyBrainTask,
  extractJsonObject,
  runBrainTask,
  runInternetResearch,
} from '../lib/zeva-orchestrator';

test('validateProviderModel rejects cross-provider Gemini model IDs on Groq, OpenRouter, OpenAI, Anthropic', () => {
  assert.equal(validateProviderModel('groq', 'gemini-helium').ok, false);
  assert.equal(validateProviderModel('groq', 'gemini-3.5-flash-lite').ok, false);
  assert.equal(validateProviderModel('openrouter', 'gemini-helium').ok, false);
  assert.equal(validateProviderModel('openrouter', 'gemini-3.5-flash-lite').ok, false);
  assert.equal(validateProviderModel('openrouter', 'google/gemini-helium').ok, false);
  assert.equal(validateProviderModel('openai', 'gemini-helium').ok, false);
  assert.equal(validateProviderModel('anthropic', 'gemini-helium').ok, false);

  // Valid provider/model pairs pass
  assert.equal(validateProviderModel('groq', 'llama-3.3-70b-versatile').ok, true);
  assert.equal(validateProviderModel('openrouter', 'meta-llama/llama-3.3-70b-instruct:free').ok, true);
  assert.equal(validateProviderModel('openai', 'gpt-4.1-mini').ok, true);
  assert.equal(validateProviderModel('anthropic', 'claude-sonnet-4-20250514').ok, true);
  assert.equal(validateProviderModel('gemini', 'gemini-helium').ok, true);
  assert.equal(validateProviderModel('gemini', 'gemini-3.5-flash-lite').ok, true);

  // Paid OpenRouter warning is explicit; free default never switches to paid
  const freeCheck = validateProviderModel('openrouter', 'meta-llama/llama-3.3-70b-instruct:free');
  assert.equal(freeCheck.ok, true);
  assert.equal(freeCheck.warning, undefined);
  const paidCheck = validateProviderModel('openrouter', 'openai/gpt-4.1-mini');
  assert.equal(paidCheck.ok, true);
  assert.match(paidCheck.warning || '', /charges|":free"/i);
  assert.equal(isOpenRouterFreeModel(getDefaultModelForProvider('openrouter')), true);
  assert.equal(isOpenRouterFreeModel(getDefaultModelForProvider('openrouter', { preferVision: true })), true);
  assert.equal(isOpenRouterFreeModel(getDefaultModelForProvider('openrouter', { preferReasoning: true })), true);
});

test('inferCapabilitiesForModel never claims vision on Groq or OpenRouter text-only free models', () => {
  assert.equal(inferCapabilitiesForModel('groq', 'llama-3.3-70b-versatile').vision, false);
  assert.equal(inferCapabilitiesForModel('openrouter', 'meta-llama/llama-3.3-70b-instruct:free').vision, false);
  assert.equal(inferCapabilitiesForModel('openrouter', 'deepseek/deepseek-r1-0528:free').vision, false);
  assert.equal(inferCapabilitiesForModel('openrouter', 'meta-llama/llama-3.2-11b-vision-instruct:free').vision, true);
  assert.equal(inferCapabilitiesForModel('openai', 'gpt-4.1-mini').vision, true);
  assert.equal(inferCapabilitiesForModel('openai', 'gpt-4o-mini-tts').tts, true);
  assert.equal(inferCapabilitiesForModel('groq', 'llama-3.3-70b-versatile').tts, false);
  assert.equal(inferCapabilitiesForModel('openrouter', 'meta-llama/llama-3.3-70b-instruct:free').realtimeVoice, false);
});

test('classifyBrainTask maps every requested category distinctly', () => {
  assert.equal(classifyBrainTask('Hello ZEVA, how are you?'), 'general_chat');
  assert.equal(classifyBrainTask('Compare microservices vs monolith architecture and plan a migration', 'detailed'), 'complex_reasoning');
  assert.equal(classifyBrainTask('Explain photosynthesis simply for my exam notes'), 'education');
  assert.equal(classifyBrainTask('Solve the quadratic equation x^2 - 5x + 6 = 0'), 'mathematics');
  assert.equal(classifyBrainTask('Google par search karo latest news today'), 'internet_research');
  assert.equal(classifyBrainTask('Fix this TypeError stack trace in my server'), 'error_analysis');
  assert.equal(classifyBrainTask('Write a Python function to reverse a linked list'), 'coding');
  assert.equal(classifyBrainTask('Proofread this English essay for grammar'), 'english');
});

test('extractJsonObject parses fenced and prose-wrapped JSON cleanly', () => {
  assert.deepEqual(extractJsonObject('```json\n{"action_type":"answer_question","response_hi":"नमस्ते"}\n```'), {
    action_type: 'answer_question',
    response_hi: 'नमस्ते',
  });
  assert.deepEqual(extractJsonObject('Sure! Here is the JSON: {"ok":true,"count":2} Hope it helps.'), {
    ok: true,
    count: 2,
  });
  assert.equal(extractJsonObject('no json here'), null);
});

test('persistent store saves OpenRouter/Groq routing and sanitizes stale cross-provider gemini models on reload', () => {
  const store = getStore();
  const chat = store.taskRouting.find((r) => r.task === 'general_chat')!;
  const edu = store.taskRouting.find((r) => r.task === 'education')!;
  chat.primaryProvider = 'openrouter';
  chat.primaryModel = 'meta-llama/llama-3.3-70b-instruct:free';
  edu.primaryProvider = 'groq';
  // Simulate a stale/corrupted saved model ID from before the fix
  edu.primaryModel = 'gemini-helium';
  persistStore();

  // Simulate server restart
  resetStoreCache();
  const reloaded = getStore();
  const reloadedChat = reloaded.taskRouting.find((r) => r.task === 'general_chat')!;
  const reloadedEdu = reloaded.taskRouting.find((r) => r.task === 'education')!;
  assert.equal(reloadedChat.primaryProvider, 'openrouter');
  assert.equal(reloadedChat.primaryModel, 'meta-llama/llama-3.3-70b-instruct:free');
  assert.equal(reloadedEdu.primaryProvider, 'groq');
  assert.equal(reloadedEdu.primaryModel, 'llama-3.3-70b-versatile');
});

test('without GEMINI_API_KEY, non-Gemini routes never fail with "GEMINI_API_KEY is not configured"', async () => {
  const store = getStore();
  for (const r of store.taskRouting) {
    if (['general_chat', 'complex_reasoning', 'education', 'mathematics', 'internet_research'].includes(r.task)) {
      r.primaryProvider = r.task === 'mathematics' ? 'groq' : 'openrouter';
      r.primaryModel = r.task === 'mathematics' ? 'llama-3.3-70b-versatile' : 'meta-llama/llama-3.3-70b-instruct:free';
      r.backupProvider = 'none';
      r.backupModel = '';
    }
  }
  persistStore();

  const tasks = [
    'general_chat',
    'complex_reasoning',
    'education',
    'mathematics',
    'internet_research',
    'screen_understanding',
  ] as const;

  for (const task of tasks) {
    const res = await runBrainTask({
      task,
      systemInstruction: 'You are ZEVA.',
      userPrompt: 'Test routing without Gemini key.',
    });
    assert.equal(res.ok, false);
    assert.equal(
      res.error?.includes('GEMINI_API_KEY is not configured'),
      false,
      `Task ${task} should NOT blame GEMINI_API_KEY (got: ${res.error})`
    );
  }

  const research = await runInternetResearch('test query');
  assert.equal(research.ok, false);
  assert.equal(research.error?.includes('GEMINI_API_KEY is not configured'), false);
});

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
