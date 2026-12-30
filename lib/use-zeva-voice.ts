'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isControlPhrase, matchWakePhrase } from './zeva-emotion';
import {
  detectSpokenLanguage,
  matchOfflineVoiceCommand,
  selectBestBrowserVoice,
  type OfflineVoiceCommandMatch,
  type SpokenLanguageInfo,
} from './zeva-voice-utils';

export type VoiceMicPermission = 'unknown' | 'prompt' | 'granted' | 'denied';
export type ZevaVoiceState = 'IDLE' | 'LISTENING' | 'THINKING' | 'SPEAKING' | 'INTERRUPTED';
export type ZevaTtsMode = 'browser' | 'server';
export type ZevaRecognitionLang = 'auto' | 'en-IN' | 'hi-IN' | 'gu-IN';

export interface ZevaVoiceStatus {
  ok: boolean;
  stt: {
    groqWhisper: boolean;
    openaiWhisper: boolean;
    browserWebSpeechFallback: boolean;
  };
  tts: {
    geminiTts: boolean;
    openaiTts: boolean;
    browserSpeechSynthesisFallback: boolean;
    routedProvider: string;
  };
  live: {
    geminiLiveWs: boolean;
  };
  chat: {
    anyConfigured: boolean;
    routedProvider: string;
    routedModel: string;
    groqReady: boolean;
    openrouterReady: boolean;
    geminiReady: boolean;
    openaiReady: boolean;
  };
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function cleanTextForSpeech(input: string): string {
  return (input || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/#+\s*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface UseZevaVoiceOptions {
  initialSpeechRate?: number;
  initialSpeechVolume?: number;
  initialWakeWordEnabled?: boolean;
  onCommandSubmit: (
    text: string,
    lang: SpokenLanguageInfo
  ) => Promise<string | null | void> | string | null | void;
  onOfflineAction?: (action: OfflineVoiceCommandMatch['action'], reply: string) => void;
  onSpeechRateChange?: (rate: number) => void;
  onSpeechVolumeChange?: (volume: number) => void;
  onExternalStopAudio?: () => void;
  onInterrupt?: () => void;
}

const PREFS_KEY = 'zeva_voice_prefs_v1';

function loadVoicePrefs(): {
  ttsMode?: ZevaTtsMode;
  recLang?: ZevaRecognitionLang;
  wakeWordEnabled?: boolean;
  speechRate?: number;
  speechVolume?: number;
} {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) || {};
  } catch {
    return {};
  }
}

function saveVoicePrefs(patch: Record<string, unknown>) {
  if (typeof window === 'undefined') return;
  try {
    const prev = loadVoicePrefs();
    window.localStorage.setItem(PREFS_KEY, JSON.stringify({ ...prev, ...patch }));
  } catch {
    // ignore storage quota errors
  }
}

function playWakeChime() {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now);
    osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.12);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
    osc.onended = () => {
      void ctx.close().catch(() => {});
    };
  } catch {
    // audio feedback is best-effort
  }
}

export function useZevaVoice(options: UseZevaVoiceOptions) {
  const {
    initialSpeechRate = 1.0,
    initialSpeechVolume = 0.9,
    initialWakeWordEnabled = false,
    onCommandSubmit,
    onOfflineAction,
    onSpeechRateChange,
    onSpeechVolumeChange,
    onExternalStopAudio,
    onInterrupt,
  } = options;

  const [conversationActive, setConversationActive] = useState(false);
  const [micPermission, setMicPermission] = useState<VoiceMicPermission>('unknown');
  const [online, setOnline] = useState(true);
  const [voiceState, setVoiceState] = useState<ZevaVoiceState>('IDLE');
  const [liveTranscript, setLiveTranscript] = useState('');
  const [finalTranscript, setFinalTranscript] = useState('');
  const [detectedLang, setDetectedLang] = useState<SpokenLanguageInfo>({
    code: 'en',
    bcp47: 'en-IN',
    label: 'English',
  });
  const [recLang, setRecLangState] = useState<ZevaRecognitionLang>('auto');
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [muted, setMuted] = useState(false);
  const [paused, setPaused] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [speechRate, setSpeechRateState] = useState<number>(initialSpeechRate);
  const [speechVolume, setSpeechVolumeState] = useState<number>(initialSpeechVolume);
  const [ttsMode, setTtsModeState] = useState<ZevaTtsMode>('browser');
  const [wakeWordEnabled, setWakeWordEnabled] = useState<boolean>(initialWakeWordEnabled);
  const [voiceStatus, setVoiceStatus] = useState<ZevaVoiceStatus | null>(null);
  const [speechApiSupported, setSpeechApiSupported] = useState(true);
  const [lastSttEngine, setLastSttEngine] = useState<'browser' | 'groq' | 'none'>('browser');
  const [lastTtsEngine, setLastTtsEngine] = useState<'browser' | 'server' | 'none'>('browser');
  const [isRecordingClip, setIsRecordingClip] = useState(false);
  const [availableVoicesCount, setAvailableVoicesCount] = useState(0);

  // Refs for smooth 60fps robot avatar lip-sync & waveform visualizers
  const audioLevelRef = useRef<number>(0);
  const outputLevelRef = useRef<number>(0);

  // Mutable refs for event handlers so we avoid stale closures
  const conversationActiveRef = useRef(false);
  const mutedRef = useRef(false);
  const pausedRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const isThinkingRef = useRef(false);
  const wakeWordEnabledRef = useRef(initialWakeWordEnabled);
  const wakeStandbyRef = useRef(false);
  const speechRateRef = useRef(initialSpeechRate);
  const speechVolumeRef = useRef(initialSpeechVolume);
  const ttsModeRef = useRef<ZevaTtsMode>('browser');
  const recLangRef = useRef<ZevaRecognitionLang>('auto');
  const detectedLangRef = useRef<SpokenLanguageInfo>(detectedLang);
  const voiceStatusRef = useRef<ZevaVoiceStatus | null>(null);
  const onlineRef = useRef(true);
  const speakingStartedAtRef = useRef(0);
  const lastCommandTextRef = useRef('');
  const lastCommandAtRef = useRef(0);
  const unmountedRef = useRef(false);

  const onCommandSubmitRef = useRef(onCommandSubmit);
  const onOfflineActionRef = useRef(onOfflineAction);
  const onExternalStopAudioRef = useRef(onExternalStopAudio);
  const onInterruptRef = useRef(onInterrupt);

  useEffect(() => { onCommandSubmitRef.current = onCommandSubmit; }, [onCommandSubmit]);
  useEffect(() => { onOfflineActionRef.current = onOfflineAction; }, [onOfflineAction]);
  useEffect(() => { onExternalStopAudioRef.current = onExternalStopAudio; }, [onExternalStopAudio]);
  useEffect(() => { onInterruptRef.current = onInterrupt; }, [onInterrupt]);

  // Audio/recognition runtime refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const micAudioCtxRef = useRef<AudioContext | null>(null);
  const micAnalyserRef = useRef<AnalyserNode | null>(null);
  const micRafRef = useRef<number | null>(null);
  const bargeInFramesRef = useRef(0);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recorderChunksRef = useRef<Blob[]>([]);
  const recorderTimerRef = useRef<number | null>(null);

  const synthEnvelopeRef = useRef<number | null>(null);
  const synthBoundaryBoostRef = useRef(0);
  const serverAudioRef = useRef<HTMLAudioElement | null>(null);
  const serverAudioAbortRef = useRef<AbortController | null>(null);
  const serverAudioCtxRef = useRef<AudioContext | null>(null);
  const serverAudioRafRef = useRef<number | null>(null);
  const speakSeqRef = useRef(0);
  const utteranceBusyRef = useRef(false);

  const processUserUtteranceRef = useRef<(raw: string) => Promise<void>>(async () => {});
  const startWebSpeechRecognitionRef = useRef<() => boolean>(() => false);

  // Sync external initial speed/volume refs without synchronous setState in effect
  useEffect(() => {
    const clamped = Math.max(0.75, Math.min(1.35, initialSpeechRate));
    speechRateRef.current = clamped;
    if (serverAudioRef.current) {
      serverAudioRef.current.playbackRate = clamped;
    }
  }, [initialSpeechRate]);

  useEffect(() => {
    const clamped = Math.max(0, Math.min(1, initialSpeechVolume));
    speechVolumeRef.current = clamped;
    if (serverAudioRef.current) {
      serverAudioRef.current.volume = clamped;
    }
  }, [initialSpeechVolume]);

  // Load saved prefs + detect SpeechRecognition + SpeechSynthesis voices (deferred to avoid synchronous setState in effect)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const initTimer = window.setTimeout(() => {
      if (unmountedRef.current) return;
      const prefs = loadVoicePrefs();
      if (prefs.ttsMode === 'browser' || prefs.ttsMode === 'server') {
        ttsModeRef.current = prefs.ttsMode;
        setTtsModeState(prefs.ttsMode);
      }
      if (prefs.recLang === 'auto' || prefs.recLang === 'en-IN' || prefs.recLang === 'hi-IN' || prefs.recLang === 'gu-IN') {
        recLangRef.current = prefs.recLang;
        setRecLangState(prefs.recLang);
      }
      if (typeof prefs.wakeWordEnabled === 'boolean') {
        wakeWordEnabledRef.current = prefs.wakeWordEnabled;
        setWakeWordEnabled(prefs.wakeWordEnabled);
      }
      if (typeof prefs.speechRate === 'number' && Number.isFinite(prefs.speechRate)) {
        const r = Math.max(0.75, Math.min(1.35, prefs.speechRate));
        speechRateRef.current = r;
        setSpeechRateState(r);
      }
      if (typeof prefs.speechVolume === 'number' && Number.isFinite(prefs.speechVolume)) {
        const v = Math.max(0, Math.min(1, prefs.speechVolume));
        speechVolumeRef.current = v;
        setSpeechVolumeState(v);
      }

      const supported = Boolean(getSpeechRecognitionCtor());
      setSpeechApiSupported(supported);
      if (!supported) {
        setLastSttEngine('none');
      }

      if ('speechSynthesis' in window) {
        try {
          setAvailableVoicesCount(window.speechSynthesis.getVoices().length);
        } catch {
          setAvailableVoicesCount(0);
        }
      } else {
        setLastTtsEngine('none');
      }

      setOnline(navigator.onLine);
      onlineRef.current = navigator.onLine;
    }, 0);

    if ('speechSynthesis' in window) {
      const updateVoices = () => {
        try {
          setAvailableVoicesCount(window.speechSynthesis.getVoices().length);
        } catch {
          setAvailableVoicesCount(0);
        }
      };
      window.speechSynthesis.onvoiceschanged = updateVoices;
    }

    const onOnline = () => {
      onlineRef.current = true;
      setOnline(true);
    };
    const onOffline = () => {
      onlineRef.current = false;
      setOnline(false);
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
            setMicPermission(status.state);
          }
          status.onchange = () => {
            if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
              setMicPermission(status.state);
            }
          };
        })
        .catch(() => {
          // Permissions API not supported for microphone in some browsers
        });
    }

    return () => {
      window.clearTimeout(initTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const refreshVoiceStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/agent/voice/status', { cache: 'no-store' });
      if (!res.ok) return;
      const data = (await res.json()) as ZevaVoiceStatus;
      voiceStatusRef.current = data;
      setVoiceStatus(data);
      if (!getSpeechRecognitionCtor()) {
        setLastSttEngine(data.stt.groqWhisper ? 'groq' : 'none');
      }
    } catch {
      // offline or unreachable — keep previous status honestly
    }
  }, []);

  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!unmountedRef.current) void refreshVoiceStatus();
    }, 0);
    return () => window.clearTimeout(t);
  }, [refreshVoiceStatus]);

  const clearRestartTimer = useCallback(() => {
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
  }, []);

  const stopSynthEnvelope = useCallback(() => {
    if (synthEnvelopeRef.current !== null) {
      window.cancelAnimationFrame(synthEnvelopeRef.current);
      synthEnvelopeRef.current = null;
    }
    outputLevelRef.current = 0;
  }, []);

  const stopServerAudioAnalyser = useCallback(() => {
    if (serverAudioRafRef.current !== null) {
      window.cancelAnimationFrame(serverAudioRafRef.current);
      serverAudioRafRef.current = null;
    }
    if (serverAudioCtxRef.current) {
      void serverAudioCtxRef.current.close().catch(() => {});
      serverAudioCtxRef.current = null;
    }
    outputLevelRef.current = 0;
  }, []);

  const stopSpeaking = useCallback(
    (reason: 'user' | 'barge_in' | 'internal' = 'user') => {
      speakSeqRef.current += 1;
      stopSynthEnvelope();
      stopServerAudioAnalyser();

      if (serverAudioAbortRef.current) {
        serverAudioAbortRef.current.abort();
        serverAudioAbortRef.current = null;
      }
      if (serverAudioRef.current) {
        try {
          serverAudioRef.current.pause();
          serverAudioRef.current.src = '';
        } catch {
          // ignore
        }
        serverAudioRef.current = null;
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
      }
      if (reason !== 'internal') {
        onExternalStopAudioRef.current?.();
      }
      const wasSpeaking = isSpeakingRef.current;
      isSpeakingRef.current = false;
      setIsSpeaking(false);
      outputLevelRef.current = 0;

      if (wasSpeaking && (reason === 'user' || reason === 'barge_in')) {
        setVoiceState('INTERRUPTED');
        onInterruptRef.current?.();
        window.setTimeout(() => {
          if (unmountedRef.current) return;
          if (!isSpeakingRef.current && !isThinkingRef.current) {
            setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
          }
        }, 320);
      } else if (!isThinkingRef.current) {
        setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
      }
    },
    [stopServerAudioAnalyser, stopSynthEnvelope]
  );

  const stopMicAnalyser = useCallback(() => {
    if (micRafRef.current !== null) {
      window.cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (micAudioCtxRef.current) {
      void micAudioCtxRef.current.close().catch(() => {});
      micAudioCtxRef.current = null;
    }
    micAnalyserRef.current = null;
    bargeInFramesRef.current = 0;
    audioLevelRef.current = 0;
  }, []);

  const releaseMicStream = useCallback(() => {
    stopMicAnalyser();
    if (mediaStreamRef.current) {
      for (const track of mediaStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      mediaStreamRef.current = null;
    }
  }, [stopMicAnalyser]);

  const stopRecognition = useCallback(() => {
    clearRestartTimer();
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      try {
        rec.abort();
      } catch {
        // ignore
      }
    }
    setIsListening(false);
  }, [clearRestartTimer]);

  const ensureMicPermissionAndStream = useCallback(async (): Promise<MediaStream | null> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setMicPermission('denied');
      setError('Microphone API is not available in this browser. Please use Chrome/Edge over HTTPS or type your message.');
      return null;
    }
    if (mediaStreamRef.current && mediaStreamRef.current.active) {
      setMicPermission('granted');
      return mediaStreamRef.current;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;
      setMicPermission('granted');
      setError(null);

      // Start lightweight RMS analyser for avatar glow & automatic barge-in
      stopMicAnalyser();
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.4;
          src.connect(analyser);
          micAudioCtxRef.current = ctx;
          micAnalyserRef.current = analyser;

          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (unmountedRef.current || !micAnalyserRef.current) return;
            micAnalyserRef.current.getByteTimeDomainData(data);
            let sum = 0;
            for (let i = 0; i < data.length; i++) {
              const norm = (data[i] - 128) / 128;
              sum += norm * norm;
            }
            const rms = Math.sqrt(sum / data.length);
            const scaled = Math.min(1, rms * 3.8);
            audioLevelRef.current = mutedRef.current ? 0 : scaled;

            // Automatic barge-in: if user speaks firmly while ZEVA is talking, stop immediately.
            if (
              isSpeakingRef.current &&
              !mutedRef.current &&
              Date.now() - speakingStartedAtRef.current > 450
            ) {
              if (rms > 0.095) {
                bargeInFramesRef.current += 1;
                if (bargeInFramesRef.current >= 4) {
                  bargeInFramesRef.current = 0;
                  stopSpeaking('barge_in');
                }
              } else {
                bargeInFramesRef.current = Math.max(0, bargeInFramesRef.current - 1);
              }
            } else {
              bargeInFramesRef.current = 0;
            }

            micRafRef.current = window.requestAnimationFrame(tick);
          };
          micRafRef.current = window.requestAnimationFrame(tick);
        }
      } catch {
        // Analyser is optional for basic speech recognition
      }

      return stream;
    } catch (err) {
      const domName = err instanceof Error ? err.name : '';
      if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
        setMicPermission('denied');
        setError('Microphone permission denied. Allow microphone access in your browser settings, or type below.');
      } else if (domName === 'NotFoundError' || domName === 'DevicesNotFoundError') {
        setError('No microphone detected on this device. You can still type your message to ZEVA.');
      } else {
        setError('Could not access microphone. You can continue using text chat below.');
      }
      return null;
    }
  }, [stopMicAnalyser, stopSpeaking]);

  const speakWithBrowser = useCallback(
    async (text: string, bcp47: 'hi-IN' | 'en-IN' | 'en-US' | 'gu-IN', seq: number): Promise<boolean> => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        return false;
      }
      return new Promise<boolean>((resolve) => {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // ignore
        }
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = bcp47;
        utterance.rate = Math.max(0.75, Math.min(1.35, speechRateRef.current));
        utterance.volume = Math.max(0, Math.min(1, speechVolumeRef.current));
        utterance.pitch = 1.03;

        const voices = window.speechSynthesis.getVoices();
        const chosen = selectBestBrowserVoice(voices, bcp47);
        if (chosen) utterance.voice = chosen;

        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          stopSynthEnvelope();
          if (seq === speakSeqRef.current) {
            isSpeakingRef.current = false;
            setIsSpeaking(false);
            if (!isThinkingRef.current) {
              setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
            }
          }
          resolve(ok);
        };

        const startEnvelope = () => {
          stopSynthEnvelope();
          const t0 = performance.now();
          const loop = (now: number) => {
            if (seq !== speakSeqRef.current || !isSpeakingRef.current) {
              outputLevelRef.current = 0;
              return;
            }
            const t = (now - t0) / 1000;
            // Smooth natural syllable cadence + real onboundary pulses for robot mouth sync
            const base = 0.28 + 0.24 * Math.abs(Math.sin(t * 7.2)) + 0.18 * Math.abs(Math.sin(t * 11.4 + 0.8));
            synthBoundaryBoostRef.current *= 0.88;
            const level = Math.min(1, (base + synthBoundaryBoostRef.current) * Math.max(0.35, speechVolumeRef.current));
            outputLevelRef.current = level;
            synthEnvelopeRef.current = window.requestAnimationFrame(loop);
          };
          synthEnvelopeRef.current = window.requestAnimationFrame(loop);
        };

        utterance.onstart = () => {
          if (seq !== speakSeqRef.current) {
            finish(false);
            return;
          }
          isSpeakingRef.current = true;
          speakingStartedAtRef.current = Date.now();
          setIsSpeaking(true);
          setVoiceState('SPEAKING');
          setLastTtsEngine('browser');
          startEnvelope();
        };

        utterance.onboundary = () => {
          synthBoundaryBoostRef.current = 0.42;
        };

        utterance.onend = () => finish(true);
        utterance.onerror = (ev) => {
          // 'interrupted' and 'canceled' happen normally on barge-in/stop
          const errCode = (ev as { error?: string })?.error;
          if (errCode === 'interrupted' || errCode === 'canceled') {
            finish(true);
            return;
          }
          finish(false);
        };

        // Safety timeout for stuck SpeechSynthesis engines on some browsers
        const estMs = Math.max(4000, Math.min(60000, text.length * 110));
        window.setTimeout(() => {
          if (!settled && seq === speakSeqRef.current) {
            finish(true);
          }
        }, estMs);

        window.speechSynthesis.speak(utterance);
      });
    },
    [stopSynthEnvelope]
  );

  const speakWithServer = useCallback(
    async (text: string, bcp47: 'hi-IN' | 'en-IN' | 'en-US' | 'gu-IN', seq: number): Promise<boolean> => {
      const controller = new AbortController();
      serverAudioAbortRef.current = controller;
      try {
        const res = await fetch('/api/agent/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            language: bcp47.split('-')[0],
            rate: speechRateRef.current,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          return false;
        }
        const blob = await res.blob();
        if (blob.size <= 0 || seq !== speakSeqRef.current) return false;

        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.volume = Math.max(0, Math.min(1, speechVolumeRef.current));
        audio.playbackRate = Math.max(0.75, Math.min(1.35, speechRateRef.current));
        serverAudioRef.current = audio;

        // Wire real audio amplitude to robot lip-sync
        stopServerAudioAnalyser();
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx) {
            const ctx = new AudioCtx();
            const src = ctx.createMediaElementSource(audio);
            const analyser = ctx.createAnalyser();
            analyser.fftSize = 256;
            src.connect(analyser);
            analyser.connect(ctx.destination);
            serverAudioCtxRef.current = ctx;
            const buf = new Uint8Array(analyser.frequencyBinCount);
            const pump = () => {
              if (seq !== speakSeqRef.current || !isSpeakingRef.current) {
                outputLevelRef.current = 0;
                return;
              }
              analyser.getByteTimeDomainData(buf);
              let sum = 0;
              for (let i = 0; i < buf.length; i++) {
                const n = (buf[i] - 128) / 128;
                sum += n * n;
              }
              outputLevelRef.current = Math.min(1, Math.sqrt(sum / buf.length) * 4.2);
              serverAudioRafRef.current = window.requestAnimationFrame(pump);
            };
            serverAudioRafRef.current = window.requestAnimationFrame(pump);
          }
        } catch {
          // audio still plays cleanly without analyser
        }

        return await new Promise<boolean>((resolve) => {
          const cleanup = (ok: boolean) => {
            URL.revokeObjectURL(url);
            stopServerAudioAnalyser();
            if (serverAudioRef.current === audio) serverAudioRef.current = null;
            if (seq === speakSeqRef.current) {
              isSpeakingRef.current = false;
              setIsSpeaking(false);
              if (!isThinkingRef.current) {
                setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
              }
            }
            resolve(ok);
          };

          audio.onplay = () => {
            if (seq !== speakSeqRef.current) {
              audio.pause();
              cleanup(false);
              return;
            }
            isSpeakingRef.current = true;
            speakingStartedAtRef.current = Date.now();
            setIsSpeaking(true);
            setVoiceState('SPEAKING');
            setLastTtsEngine('server');
          };
          audio.onended = () => cleanup(true);
          audio.onerror = () => cleanup(false);

          void audio.play().catch(() => cleanup(false));
        });
      } catch {
        return false;
      } finally {
        if (serverAudioAbortRef.current === controller) {
          serverAudioAbortRef.current = null;
        }
      }
    },
    [stopServerAudioAnalyser]
  );

  const speakText = useCallback(
    async (rawText: string, langOverride?: 'hi-IN' | 'en-IN' | 'en-US' | 'gu-IN') => {
      const cleaned = cleanTextForSpeech(rawText);
      if (!cleaned) return;
      stopSpeaking('internal');
      const seq = speakSeqRef.current;

      const langInfo = langOverride
        ? { bcp47: langOverride }
        : detectSpokenLanguage(cleaned);

      // Independent TTS routing: never forces Gemini or silently calls paid APIs.
      const st = voiceStatusRef.current;
      const serverTtsReady = Boolean(st?.tts.geminiTts || st?.tts.openaiTts);
      const wantServer = ttsModeRef.current === 'server' && onlineRef.current && serverTtsReady;

      if (wantServer) {
        const ok = await speakWithServer(cleaned, langInfo.bcp47, seq);
        if (ok || seq !== speakSeqRef.current) return;
        setError('Server TTS failed — switched to free browser natural voice.');
      }

      const browserOk = await speakWithBrowser(cleaned, langInfo.bcp47, seq);
      if (!browserOk && seq === speakSeqRef.current) {
        setLastTtsEngine('none');
        setError('Voice output is unavailable on this browser/device. ZEVA’s text response is shown below.');
      }
    },
    [speakWithBrowser, speakWithServer, stopSpeaking]
  );

  const processUserUtterance = useCallback(
    async (rawTranscript: string) => {
      const text = (rawTranscript || '').trim();
      if (!text || utteranceBusyRef.current) return;

      // Deduplicate rapid repeated final results from Web Speech API
      const now = Date.now();
      if (text.toLowerCase() === lastCommandTextRef.current && now - lastCommandAtRef.current < 1500) {
        return;
      }
      lastCommandTextRef.current = text.toLowerCase();
      lastCommandAtRef.current = now;

      // Handle wake-word standby mode when conversation isn't open
      if (wakeStandbyRef.current && !conversationActiveRef.current) {
        const wakeMatch = matchWakePhrase(text);
        if (!wakeMatch.matched) return;
        playWakeChime();
        if (!wakeMatch.remainderCommand) {
          setFinalTranscript('Hey ZEVA');
          setLiveTranscript('');
          setVoiceState('LISTENING');
          const ackLang = detectedLangRef.current.code === 'hi' ? 'hi-IN' : 'en-IN';
          const ackText = ackLang === 'hi-IN' ? 'जी, मैं सुन रही हूँ!' : 'Yes, I am listening!';
          await speakText(ackText, ackLang);
          conversationActiveRef.current = true;
          setConversationActive(true);
          return;
        }
        // Run command immediately after wake phrase
        conversationActiveRef.current = true;
        setConversationActive(true);
        return processUserUtteranceRef.current(wakeMatch.remainderCommand);
      }

      // Detect spoken language automatically (Hindi / Hinglish / Gujarati / English)
      const lang = detectSpokenLanguage(text);
      detectedLangRef.current = lang;
      setDetectedLang(lang);
      setFinalTranscript(text);
      setLiveTranscript('');

      // Check deterministic offline predefined commands FIRST (zero AI, instant, works offline)
      const offlineCmd = matchOfflineVoiceCommand(text);
      if (offlineCmd) {
        if (offlineCmd.action === 'stop_speaking') {
          stopSpeaking('user');
          onOfflineActionRef.current?.(offlineCmd.action, offlineCmd.reply);
          return;
        }
        if (offlineCmd.action === 'pause') {
          pausedRef.current = true;
          setPaused(true);
          stopSpeaking('internal');
          onOfflineActionRef.current?.(offlineCmd.action, offlineCmd.reply);
          await speakText(offlineCmd.reply, offlineCmd.detectedLang.bcp47);
          return;
        }
        if (offlineCmd.action === 'resume') {
          pausedRef.current = false;
          setPaused(false);
          onOfflineActionRef.current?.(offlineCmd.action, offlineCmd.reply);
          await speakText(offlineCmd.reply, offlineCmd.detectedLang.bcp47);
          return;
        }
        if (offlineCmd.action === 'switch_hindi') {
          recLangRef.current = 'hi-IN';
          setRecLangState('hi-IN');
          saveVoicePrefs({ recLang: 'hi-IN' });
        } else if (offlineCmd.action === 'switch_english') {
          recLangRef.current = 'en-IN';
          setRecLangState('en-IN');
          saveVoicePrefs({ recLang: 'en-IN' });
        }
        onOfflineActionRef.current?.(offlineCmd.action, offlineCmd.reply);
        await speakText(offlineCmd.reply, offlineCmd.detectedLang.bcp47);
        return;
      }

      // If user said something non-local while paused, ignore until resumed
      if (pausedRef.current) return;

      // Honest offline handling: never pretend unlimited offline AI chat
      if (!onlineRef.current) {
        const offlineReply =
          lang.code === 'hi'
            ? 'अभी इंटरनेट बंद है। ऑफलाइन मोड में केवल बेसिक कमांड काम करते हैं जैसे समय, तारीख, रुको, पॉज़, सो जाओ, उठ जाओ और चैट साफ़ करो।'
            : lang.code === 'hinglish'
            ? 'Abhi internet offline hai. Offline mode mein sirf basic commands chalte hain: time, date, stop, pause, sleep, wake, aur clear chat.'
            : 'You are offline right now. Offline mode only supports basic local commands (time, date, stop, pause, sleep, wake, clear chat). Connect to the internet for full AI conversation.';
        onOfflineActionRef.current?.('offline_help', offlineReply);
        await speakText(offlineReply, lang.bcp47);
        return;
      }

      // Send to central ZEVA command handler (uses configured Groq / OpenRouter / Gemini independently)
      utteranceBusyRef.current = true;
      isThinkingRef.current = true;
      setIsThinking(true);
      setVoiceState('THINKING');
      setError(null);

      try {
        const reply = await onCommandSubmitRef.current(text, lang);
        isThinkingRef.current = false;
        setIsThinking(false);
        if (typeof reply === 'string' && reply.trim()) {
          const replyLang = detectSpokenLanguage(reply);
          await speakText(reply, replyLang.bcp47);
        } else if (!isSpeakingRef.current) {
          setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
        }
      } catch (err) {
        isThinkingRef.current = false;
        setIsThinking(false);
        const msg = err instanceof Error ? err.message : 'Could not get a response from ZEVA.';
        setError(msg);
        setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
      } finally {
        utteranceBusyRef.current = false;
      }
    },
    [speakText, stopSpeaking]
  );

  useEffect(() => {
    processUserUtteranceRef.current = processUserUtterance;
  }, [processUserUtterance]);

  // Start Web Speech API continuous recognition
  const startWebSpeechRecognition = useCallback(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || unmountedRef.current) return false;
    stopRecognition();

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    // 'hi-IN' handles Hindi + Hinglish; 'en-IN' handles Indian English + Hinglish well
    const chosenLang =
      recLangRef.current === 'auto'
        ? detectedLangRef.current.code === 'hi'
          ? 'hi-IN'
          : detectedLangRef.current.code === 'gu'
          ? 'gu-IN'
          : 'en-IN'
        : recLangRef.current;
    rec.lang = chosenLang;

    rec.onstart = () => {
      if (recognitionRef.current !== rec) return;
      setIsListening(true);
      setLastSttEngine('browser');
      if (!isSpeakingRef.current && !isThinkingRef.current) {
        setVoiceState(conversationActiveRef.current ? 'LISTENING' : 'IDLE');
      }
    };

    rec.onresult = (event) => {
      if (recognitionRef.current !== rec || mutedRef.current) return;
      let interim = '';
      let finalChunk = '';

      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const txt = res[0]?.transcript || '';
        if (res.isFinal) finalChunk += ` ${txt}`;
        else interim += ` ${txt}`;
      }

      const cleanInterim = interim.trim();
      const cleanFinal = finalChunk.trim();

      // Immediate barge-in when user starts speaking over ZEVA
      if (isSpeakingRef.current) {
        const combined = `${cleanInterim} ${cleanFinal}`.trim();
        const graceElapsed = Date.now() - speakingStartedAtRef.current > 500;
        const ctrl = isControlPhrase(combined);
        if (ctrl === 'stop' || ctrl === 'wait' || (graceElapsed && combined.length >= 4)) {
          stopSpeaking('barge_in');
        } else {
          return;
        }
      }

      if (cleanInterim) {
        setLiveTranscript(cleanInterim);
        const interimLang = detectSpokenLanguage(cleanInterim);
        if (interimLang.code !== 'en' || detectedLangRef.current.code === 'en') {
          detectedLangRef.current = interimLang;
          setDetectedLang(interimLang);
        }
      }

      if (cleanFinal) {
        setLiveTranscript('');
        void processUserUtterance(cleanFinal);
      }
    };

    rec.onerror = (ev) => {
      if (recognitionRef.current !== rec) return;
      const err = ev.error;
      if (err === 'no-speech' || err === 'aborted') {
        return;
      }
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        setMicPermission('denied');
        setError('Microphone permission denied. Please allow mic access or use text chat.');
        conversationActiveRef.current = false;
        setConversationActive(false);
        setIsListening(false);
        return;
      }
      if (err === 'network') {
        // Web Speech API needs internet in Chrome; explain offline limitation honestly.
        setError('Live speech recognition needs internet in this browser. Offline predefined commands work via text.');
        return;
      }
      setError(`Speech recognition issue (${err}). You can continue typing below.`);
    };

    rec.onend = () => {
      if (recognitionRef.current !== rec) return;
      setIsListening(false);
      if (unmountedRef.current) return;
      const shouldRestart =
        (conversationActiveRef.current || wakeStandbyRef.current) && !mutedRef.current;
      if (shouldRestart) {
        clearRestartTimer();
        restartTimerRef.current = window.setTimeout(() => {
          if (
            !unmountedRef.current &&
            (conversationActiveRef.current || wakeStandbyRef.current) &&
            !mutedRef.current
          ) {
            startWebSpeechRecognitionRef.current();
          }
        }, 280);
      } else if (!isSpeakingRef.current && !isThinkingRef.current) {
        setVoiceState('IDLE');
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      return true;
    } catch {
      recognitionRef.current = null;
      return false;
    }
  }, [clearRestartTimer, processUserUtterance, stopRecognition, stopSpeaking]);

  useEffect(() => {
    startWebSpeechRecognitionRef.current = startWebSpeechRecognition;
  }, [startWebSpeechRecognition]);

  // Fallback recorder -> POST /api/agent/stt (Groq Whisper only by default, never silent paid OpenAI)
  const stopClipRecording = useCallback(() => {
    if (recorderTimerRef.current !== null) {
      window.clearTimeout(recorderTimerRef.current);
      recorderTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    setIsRecordingClip(false);
    setIsListening(false);
  }, []);

  const recordClipForGroqStt = useCallback(async () => {
    const stream = await ensureMicPermissionAndStream();
    if (!stream) return;
    if (!voiceStatusRef.current?.stt.groqWhisper) {
      setError(
        'Browser speech recognition is unavailable and Groq Whisper STT is not configured. Please use Chrome/Edge or type your message below.'
      );
      setLastSttEngine('none');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setError('Audio recording is not supported in this browser. Please type your message below.');
      return;
    }

    stopSpeaking('internal');
    recorderChunksRef.current = [];
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
    const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
    mediaRecorderRef.current = recorder;

    recorder.ondataavailable = (ev) => {
      if (ev.data.size > 0) recorderChunksRef.current.push(ev.data);
    };

    recorder.onstop = async () => {
      setIsRecordingClip(false);
      setIsListening(false);
      const blob = new Blob(recorderChunksRef.current, { type: mimeType || 'audio/webm' });
      recorderChunksRef.current = [];
      if (blob.size < 1000) return;

      setIsThinking(true);
      setVoiceState('THINKING');
      try {
        const fd = new FormData();
        fd.append('audio', blob, 'speech.webm');
        if (recLangRef.current !== 'auto') {
          fd.append('language', recLangRef.current);
        }
        const res = await fetch('/api/agent/stt', { method: 'POST', body: fd });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; text?: string; error?: string };
        if (!res.ok || !data.ok) {
          setIsThinking(false);
          setVoiceState('IDLE');
          setError(data.error || 'Speech transcription failed. Please type your message below.');
          return;
        }
        setLastSttEngine('groq');
        setIsThinking(false);
        const transcript = (data.text || '').trim();
        if (transcript) {
          await processUserUtterance(transcript);
        } else {
          setVoiceState('IDLE');
        }
      } catch {
        setIsThinking(false);
        setVoiceState('IDLE');
        setError('Could not reach STT service. Please type your message below.');
      }
    };

    recorder.start();
    setIsRecordingClip(true);
    setIsListening(true);
    setVoiceState('LISTENING');
    recorderTimerRef.current = window.setTimeout(() => {
      stopClipRecording();
    }, 8000);
  }, [ensureMicPermissionAndStream, processUserUtterance, stopClipRecording, stopSpeaking]);

  const startConversation = useCallback(async () => {
    setError(null);
    pausedRef.current = false;
    setPaused(false);
    mutedRef.current = false;
    setMuted(false);

    const stream = await ensureMicPermissionAndStream();
    if (!stream) return false;

    conversationActiveRef.current = true;
    setConversationActive(true);
    wakeStandbyRef.current = false;
    setVoiceState('LISTENING');

    if (getSpeechRecognitionCtor()) {
      startWebSpeechRecognition();
      return true;
    }

    // No Web Speech API — use Groq Whisper clip recording if available
    if (voiceStatusRef.current?.stt.groqWhisper) {
      await recordClipForGroqStt();
      return true;
    }

    setError(
      'Live speech recognition requires Chrome/Edge (or a server GROQ_API_KEY for Whisper). You can still chat by typing below.'
    );
    conversationActiveRef.current = false;
    setConversationActive(false);
    setVoiceState('IDLE');
    return false;
  }, [ensureMicPermissionAndStream, recordClipForGroqStt, startWebSpeechRecognition]);

  const stopConversation = useCallback(() => {
    conversationActiveRef.current = false;
    setConversationActive(false);
    pausedRef.current = false;
    setPaused(false);
    stopSpeaking('internal');
    stopClipRecording();
    stopRecognition();
    setLiveTranscript('');
    if (wakeWordEnabledRef.current) {
      wakeStandbyRef.current = true;
      startWebSpeechRecognition();
    } else {
      wakeStandbyRef.current = false;
      releaseMicStream();
    }
    setVoiceState('IDLE');
  }, [releaseMicStream, startWebSpeechRecognition, stopClipRecording, stopRecognition, stopSpeaking]);

  const toggleMic = useCallback(async () => {
    // If ZEVA is currently speaking, pressing Mic immediately interrupts her and listens!
    if (isSpeakingRef.current) {
      stopSpeaking('user');
      mutedRef.current = false;
      setMuted(false);
      if (!conversationActiveRef.current) {
        await startConversation();
      } else if (getSpeechRecognitionCtor() && !recognitionRef.current) {
        startWebSpeechRecognition();
      }
      return;
    }

    if (isRecordingClip) {
      stopClipRecording();
      return;
    }

    if (!conversationActiveRef.current) {
      await startConversation();
      return;
    }

    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMuted(nextMuted);
    if (nextMuted) {
      stopRecognition();
      setVoiceState('IDLE');
    } else {
      if (getSpeechRecognitionCtor()) {
        startWebSpeechRecognition();
      } else {
        await recordClipForGroqStt();
      }
      setVoiceState('LISTENING');
    }
  }, [isRecordingClip, recordClipForGroqStt, startConversation, startWebSpeechRecognition, stopClipRecording, stopRecognition, stopSpeaking]);

  const toggleWakeWord = useCallback(async () => {
    const next = !wakeWordEnabledRef.current;
    wakeWordEnabledRef.current = next;
    setWakeWordEnabled(next);
    saveVoicePrefs({ wakeWordEnabled: next });

    if (next) {
      const stream = await ensureMicPermissionAndStream();
      if (!stream) {
        wakeWordEnabledRef.current = false;
        setWakeWordEnabled(false);
        saveVoicePrefs({ wakeWordEnabled: false });
        return;
      }
      if (!conversationActiveRef.current) {
        wakeStandbyRef.current = true;
        if (getSpeechRecognitionCtor()) {
          startWebSpeechRecognition();
        } else {
          setError('Wake-word "Hey ZEVA" requires browser Web Speech API (Chrome or Edge).');
        }
      }
    } else if (!conversationActiveRef.current) {
      wakeStandbyRef.current = false;
      stopRecognition();
      releaseMicStream();
    }
  }, [ensureMicPermissionAndStream, releaseMicStream, startWebSpeechRecognition, stopRecognition]);

  const setSpeechRate = useCallback(
    (rate: number) => {
      const clamped = Math.max(0.75, Math.min(1.35, Math.round(rate * 100) / 100));
      speechRateRef.current = clamped;
      setSpeechRateState(clamped);
      saveVoicePrefs({ speechRate: clamped });
      if (serverAudioRef.current) {
        serverAudioRef.current.playbackRate = clamped;
      }
      onSpeechRateChange?.(clamped);
    },
    [onSpeechRateChange]
  );

  const setSpeechVolume = useCallback(
    (volume: number) => {
      const clamped = Math.max(0, Math.min(1, Math.round(volume * 100) / 100));
      speechVolumeRef.current = clamped;
      setSpeechVolumeState(clamped);
      saveVoicePrefs({ speechVolume: clamped });
      if (serverAudioRef.current) {
        serverAudioRef.current.volume = clamped;
      }
      onSpeechVolumeChange?.(clamped);
    },
    [onSpeechVolumeChange]
  );

  const setTtsMode = useCallback((mode: ZevaTtsMode) => {
    ttsModeRef.current = mode;
    setTtsModeState(mode);
    saveVoicePrefs({ ttsMode: mode });
  }, []);

  const setRecLang = useCallback(
    (lang: ZevaRecognitionLang) => {
      recLangRef.current = lang;
      setRecLangState(lang);
      saveVoicePrefs({ recLang: lang });
      if (conversationActiveRef.current && getSpeechRecognitionCtor()) {
        startWebSpeechRecognition();
      }
    },
    [startWebSpeechRecognition]
  );

  const setExternalThinking = useCallback((val: boolean) => {
    isThinkingRef.current = val;
    setIsThinking(val);
    if (val) {
      setVoiceState('THINKING');
    } else if (!isSpeakingRef.current) {
      setVoiceState(conversationActiveRef.current && !mutedRef.current && !pausedRef.current ? 'LISTENING' : 'IDLE');
    }
  }, []);

  const clearTranscript = useCallback(() => {
    setLiveTranscript('');
    setFinalTranscript('');
    setError(null);
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      unmountedRef.current = true;
      stopSpeaking('internal');
      stopClipRecording();
      stopRecognition();
      releaseMicStream();
    };
  }, [releaseMicStream, stopClipRecording, stopRecognition, stopSpeaking]);

  const sttLabel = speechApiSupported
    ? 'Browser Live STT'
    : voiceStatus?.stt.groqWhisper
    ? 'Groq Whisper'
    : 'Unavailable';

  const ttsLabel =
    ttsMode === 'server' && (voiceStatus?.tts.geminiTts || voiceStatus?.tts.openaiTts)
      ? `Server TTS (${voiceStatus?.tts.geminiTts ? 'Gemini' : 'OpenAI'})`
      : availableVoicesCount > 0 || (typeof window !== 'undefined' && 'speechSynthesis' in window)
      ? 'Browser Natural (Free)'
      : 'Unavailable';

  const chatLabel = voiceStatus?.chat.anyConfigured
    ? `${voiceStatus.chat.routedProvider.toUpperCase()}`
    : 'Not configured';

  const engineSummary = `Chat: ${chatLabel} · STT: ${sttLabel} · TTS: ${ttsLabel}`;

  return {
    conversationActive,
    micPermission,
    online,
    voiceState,
    liveTranscript,
    finalTranscript,
    detectedLang,
    recLang,
    isSpeaking,
    isListening,
    isThinking,
    muted,
    paused,
    error,
    speechRate,
    speechVolume,
    ttsMode,
    wakeWordEnabled,
    voiceStatus,
    speechApiSupported,
    lastSttEngine,
    lastTtsEngine,
    isRecordingClip,
    engineSummary,
    audioLevelRef,
    outputLevelRef,
    startConversation,
    stopConversation,
    toggleMic,
    toggleWakeWord,
    stopSpeaking,
    speakText,
    setSpeechRate,
    setSpeechVolume,
    setTtsMode,
    setRecLang,
    setThinking: setExternalThinking,
    clearTranscript,
    refreshVoiceStatus,
    setError,
  };
}
