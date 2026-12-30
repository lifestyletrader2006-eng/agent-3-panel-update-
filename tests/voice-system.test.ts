import test from 'node:test';
import assert from 'node:assert/strict';
import { NextRequest } from 'next/server';
import {
  detectSpokenLanguage,
  matchOfflineVoiceCommand,
  selectBestBrowserVoice,
} from '../lib/zeva-voice-utils';
import { POST as sttPost } from '../app/api/agent/stt/route';
import { GET as voiceStatusGet } from '../app/api/agent/voice/status/route';

test('detectSpokenLanguage identifies Hindi, Hinglish, Gujarati, and English', () => {
  assert.equal(detectSpokenLanguage('नमस्ते ज़ेवा, आज का समय क्या है?').code, 'hi');
  assert.equal(detectSpokenLanguage('नमस्ते').bcp47, 'hi-IN');

  assert.equal(detectSpokenLanguage('નમસ્તે ઝેવા, કેમ છો?').code, 'gu');
  assert.equal(detectSpokenLanguage('નમસ્તે').bcp47, 'gu-IN');

  assert.equal(detectSpokenLanguage('time kya hai abhi').code, 'hinglish');
  assert.equal(detectSpokenLanguage('mera kaam kaise karein batao').code, 'hinglish');
  assert.equal(detectSpokenLanguage('ruko').code, 'hinglish');

  assert.equal(detectSpokenLanguage('What is the weather forecast today?').code, 'en');
  assert.equal(detectSpokenLanguage('Explain quantum computing simply').code, 'en');
});

test('matchOfflineVoiceCommand handles basic local commands and returns null for open AI prompts', () => {
  assert.equal(matchOfflineVoiceCommand('stop')?.action, 'stop_speaking');
  assert.equal(matchOfflineVoiceCommand('Hey ZEVA, ruko')?.action, 'stop_speaking');
  assert.equal(matchOfflineVoiceCommand('pause')?.action, 'pause');
  assert.equal(matchOfflineVoiceCommand('resume')?.action, 'resume');
  assert.equal(matchOfflineVoiceCommand('so jao')?.action, 'sleep');
  assert.equal(matchOfflineVoiceCommand('wake up')?.action, 'wake');
  assert.equal(matchOfflineVoiceCommand('clear chat')?.action, 'clear_chat');
  assert.equal(matchOfflineVoiceCommand('switch to hindi')?.action, 'switch_hindi');
  assert.equal(matchOfflineVoiceCommand('switch to english')?.action, 'switch_english');
  assert.equal(matchOfflineVoiceCommand('what is the time')?.action, 'time');
  assert.equal(matchOfflineVoiceCommand('time kya hai')?.action, 'time');
  assert.equal(matchOfflineVoiceCommand('today date')?.action, 'date');
  assert.equal(matchOfflineVoiceCommand('who are you')?.action, 'identity');
  assert.equal(matchOfflineVoiceCommand('offline help')?.action, 'offline_help');
  assert.equal(matchOfflineVoiceCommand('namaste')?.action, 'greeting');

  // Must NOT pretend to answer open-ended intelligent questions offline
  assert.equal(matchOfflineVoiceCommand('Explain photosynthesis in detail'), null);
  assert.equal(matchOfflineVoiceCommand('Write a Python script for sorting a list'), null);
  assert.equal(matchOfflineVoiceCommand('Mujhe machine learning ke baare mein samjhao'), null);
});

test('selectBestBrowserVoice prefers matching natural voices for Hindi and English', () => {
  const voices = [
    { name: 'Generic US', lang: 'en-US' },
    { name: 'Microsoft Neerja Online (Natural) - English (India)', lang: 'en-IN' },
    { name: 'Google हिन्दी', lang: 'hi-IN' },
    { name: 'Microsoft Swara Online (Natural) - Hindi (India)', lang: 'hi-IN' },
  ] as unknown as SpeechSynthesisVoice[];

  const bestHi = selectBestBrowserVoice(voices, 'hi-IN');
  assert.equal(bestHi?.name, 'Microsoft Swara Online (Natural) - Hindi (India)');

  const bestEnIn = selectBestBrowserVoice(voices, 'en-IN');
  assert.equal(bestEnIn?.name, 'Microsoft Neerja Online (Natural) - English (India)');

  assert.equal(selectBestBrowserVoice([], 'en-IN'), null);
});

test('/api/agent/stt honestly returns 503 with browser fallback when no STT key is configured', async () => {
  const origGroq = process.env.GROQ_API_KEY;
  const origOpenAi = process.env.OPENAI_API_KEY;
  delete process.env.GROQ_API_KEY;
  delete process.env.OPENAI_API_KEY;

  try {
    const fd = new FormData();
    fd.append('audio', new Blob(['fake-audio'], { type: 'audio/webm' }), 'test.webm');
    const req = new NextRequest('http://localhost:3000/api/agent/stt', {
      method: 'POST',
      body: fd,
    });
    const res = await sttPost(req);
    assert.equal(res.status, 503);
    const body = (await res.json()) as { ok: boolean; fallback: string; error: string };
    assert.equal(body.ok, false);
    assert.equal(body.fallback, 'browser_speech_recognition');
    assert.ok(body.error.length > 0);
  } finally {
    if (origGroq !== undefined) process.env.GROQ_API_KEY = origGroq;
    if (origOpenAi !== undefined) process.env.OPENAI_API_KEY = origOpenAi;
  }
});

test('/api/agent/voice/status exposes non-secret capabilities independently of Gemini', async () => {
  const res = await voiceStatusGet();
  assert.equal(res.status, 200);
  const body = (await res.json()) as {
    ok: boolean;
    stt: { browserWebSpeechFallback: boolean; groqWhisper: boolean; openaiWhisper: boolean };
    tts: { browserSpeechSynthesisFallback: boolean; geminiTts: boolean; openaiTts: boolean };
    chat: { routedProvider: string };
  };
  assert.equal(body.ok, true);
  assert.equal(body.stt.browserWebSpeechFallback, true);
  assert.equal(body.tts.browserSpeechSynthesisFallback, true);
  assert.equal(typeof body.stt.groqWhisper, 'boolean');
  assert.equal(typeof body.tts.geminiTts, 'boolean');
  assert.equal(typeof body.chat.routedProvider, 'string');
});
