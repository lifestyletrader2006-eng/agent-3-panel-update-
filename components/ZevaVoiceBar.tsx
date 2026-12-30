'use client';

import React, { useState } from 'react';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  SlidersHorizontal,
  Square,
  Volume2,
  WifiOff,
  Sparkles,
  AlertCircle,
} from 'lucide-react';
import type {
  ZevaRecognitionLang,
  ZevaTtsMode,
  ZevaVoiceState,
  ZevaVoiceStatus,
  VoiceMicPermission,
} from '@/lib/use-zeva-voice';
import type { SpokenLanguageInfo } from '@/lib/zeva-voice-utils';

export interface ZevaVoiceBarProps {
  conversationActive: boolean;
  micPermission: VoiceMicPermission;
  online: boolean;
  voiceState: ZevaVoiceState;
  liveTranscript: string;
  finalTranscript: string;
  detectedLang: SpokenLanguageInfo;
  recLang: ZevaRecognitionLang;
  isSpeaking: boolean;
  isListening: boolean;
  isThinking: boolean;
  muted: boolean;
  paused: boolean;
  error: string | null;
  speechRate: number;
  speechVolume: number;
  ttsMode: ZevaTtsMode;
  wakeWordEnabled: boolean;
  voiceStatus: ZevaVoiceStatus | null;
  engineSummary: string;
  compact?: boolean;
  onStartConversation: () => void;
  onStopConversation: () => void;
  onToggleMic: () => void;
  onStopSpeaking: () => void;
  onToggleWakeWord: () => void;
  onSpeechRateChange: (rate: number) => void;
  onSpeechVolumeChange: (vol: number) => void;
  onTtsModeChange: (mode: ZevaTtsMode) => void;
  onRecLangChange: (lang: ZevaRecognitionLang) => void;
  onClearError?: () => void;
}

export default function ZevaVoiceBar({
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
  engineSummary,
  compact = false,
  onStartConversation,
  onStopConversation,
  onToggleMic,
  onStopSpeaking,
  onToggleWakeWord,
  onSpeechRateChange,
  onSpeechVolumeChange,
  onTtsModeChange,
  onRecLangChange,
  onClearError,
}: ZevaVoiceBarProps) {
  const [showControls, setShowControls] = useState(!compact);
  const serverTtsAvailable = Boolean(voiceStatus?.tts.geminiTts || voiceStatus?.tts.openaiTts);

  const stateLabel =
    voiceState === 'SPEAKING'
      ? 'Speaking — speak or tap Stop to interrupt'
      : voiceState === 'THINKING'
      ? 'Thinking...'
      : voiceState === 'INTERRUPTED'
      ? 'Interrupted'
      : paused
      ? 'Paused — say "Resume"'
      : conversationActive && muted
      ? 'Mic muted'
      : isListening
      ? 'Listening...'
      : wakeWordEnabled
      ? 'Standby — say "Hey ZEVA"'
      : 'Voice ready';

  return (
    <div className="w-full rounded-2xl border border-cyan-500/20 bg-slate-950/70 backdrop-blur-md p-3.5 shadow-[0_8px_30px_rgba(0,0,0,0.35)]">
      {/* Primary Voice Controls Row */}
      <div className="flex flex-wrap items-center gap-2">
        {!conversationActive ? (
          <button
            type="button"
            onClick={onStartConversation}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-cyan-500 to-blue-600 px-4 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(6,182,212,0.3)] hover:from-cyan-400 hover:to-blue-500 transition cursor-pointer"
          >
            <Phone className="h-3.5 w-3.5" />
            <span>Start Conversation</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={onStopConversation}
            className="flex items-center gap-2 rounded-xl bg-rose-500/90 hover:bg-rose-500 px-4 py-2 text-xs font-semibold text-white shadow-[0_0_18px_rgba(244,63,94,0.3)] transition cursor-pointer"
          >
            <PhoneOff className="h-3.5 w-3.5" />
            <span>Stop Conversation</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleMic}
          title={
            isSpeaking
              ? 'Interrupt ZEVA and speak'
              : conversationActive && !muted
              ? 'Mute microphone'
              : 'Turn microphone on'
          }
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer ${
            isListening && !muted
              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
              : muted && conversationActive
              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
              : 'border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
          }`}
        >
          {muted && conversationActive ? (
            <MicOff className="h-3.5 w-3.5" />
          ) : (
            <Mic className="h-3.5 w-3.5" />
          )}
          <span>{isSpeaking ? 'Interrupt' : muted && conversationActive ? 'Unmute' : 'Mic'}</span>
        </button>

        {isSpeaking && (
          <button
            type="button"
            onClick={onStopSpeaking}
            className="flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-2 text-xs font-medium text-amber-100 hover:bg-amber-500/30 transition cursor-pointer"
          >
            <Square className="h-3 w-3 fill-current" />
            <span>Stop Speaking</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleWakeWord}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition cursor-pointer ${
            wakeWordEnabled
              ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
              : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
          }`}
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Hey ZEVA {wakeWordEnabled ? 'On' : 'Off'}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowControls((v) => !v)}
          className="ml-auto flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-2.5 py-2 text-xs text-slate-300 hover:bg-white/10 transition cursor-pointer"
          aria-expanded={showControls}
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Voice Settings</span>
        </button>
      </div>

      {/* Live Speech Transcription & Language Detection */}
      <div className="mt-2.5 flex flex-col gap-1 rounded-xl border border-white/5 bg-black/30 px-3 py-2">
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <span
            className={`font-medium ${
              isSpeaking
                ? 'text-cyan-300'
                : isThinking
                ? 'text-violet-300'
                : isListening
                ? 'text-emerald-300'
                : 'text-slate-400'
            }`}
          >
            {stateLabel}
          </span>
          <span className="text-slate-400">
            Language: <strong className="text-slate-200">{detectedLang.label}</strong>
          </span>
        </div>
        <div className="min-h-[1.25rem] text-xs text-slate-200">
          {liveTranscript ? (
            <span className="italic text-emerald-200">{liveTranscript}</span>
          ) : finalTranscript ? (
            <span className="text-slate-300">You: {finalTranscript}</span>
          ) : (
            <span className="text-slate-500">
              Speak in Hindi, Hinglish, English, or Gujarati — live transcript appears here.
            </span>
          )}
        </div>
      </div>

      {/* Honest Offline Banner */}
      {!online && (
        <div className="mt-2 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
          <WifiOff className="h-3.5 w-3.5 shrink-0 mt-0.5 text-amber-300" />
          <span>
            Offline mode active: only basic predefined commands work (time, date, stop, pause, sleep, wake, clear chat). Full AI conversation requires internet and a configured AI provider.
          </span>
        </div>
      )}

      {/* Honest Error + Text Fallback Notice */}
      {error && (
        <div className="mt-2 flex items-start justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-100">
          <div className="flex items-start gap-2">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-rose-300" />
            <span>{error}</span>
          </div>
          {onClearError && (
            <button
              type="button"
              onClick={onClearError}
              className="text-rose-200 hover:text-white underline text-[10px] shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Adjustable Speed, Volume, Recognition Language & Voice Engine */}
      {showControls && (
        <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl border border-white/5 bg-white/[0.02] p-3">
          <label className="flex flex-col gap-1 text-[11px] text-slate-300">
            <span className="flex items-center justify-between">
              <span>Speech Speed</span>
              <span className="font-mono text-cyan-300">{speechRate.toFixed(2)}x</span>
            </span>
            <input
              type="range"
              min={0.75}
              max={1.35}
              step={0.05}
              value={speechRate}
              onChange={(e) => onSpeechRateChange(parseFloat(e.target.value))}
              className="accent-cyan-400 cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1 text-[11px] text-slate-300">
            <span className="flex items-center justify-between">
              <span className="flex items-center gap-1">
                <Volume2 className="h-3 w-3" /> Volume
              </span>
              <span className="font-mono text-cyan-300">{Math.round(speechVolume * 100)}%</span>
            </span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={speechVolume}
              onChange={(e) => onSpeechVolumeChange(parseFloat(e.target.value))}
              className="accent-cyan-400 cursor-pointer"
            />
          </label>

          <label className="flex flex-col gap-1 text-[11px] text-slate-300">
            <span>Input Language</span>
            <select
              value={recLang}
              onChange={(e) => onRecLangChange(e.target.value as ZevaRecognitionLang)}
              className="rounded-lg border border-white/10 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400/50"
            >
              <option value="auto">Auto (Hindi / Hinglish / EN)</option>
              <option value="en-IN">English (India) / Hinglish</option>
              <option value="hi-IN">Hindi (हिन्दी)</option>
              <option value="gu-IN">Gujarati (ગુજરાતી)</option>
            </select>
          </label>

          <label className="flex flex-col gap-1 text-[11px] text-slate-300">
            <span>Voice Output</span>
            <select
              value={ttsMode}
              onChange={(e) => onTtsModeChange(e.target.value as ZevaTtsMode)}
              className="rounded-lg border border-white/10 bg-slate-900 px-2 py-1 text-xs text-slate-100 outline-none focus:border-cyan-400/50"
            >
              <option value="browser">Browser Natural (Free)</option>
              <option value="server" disabled={!serverTtsAvailable}>
                {serverTtsAvailable ? 'Server AI Voice' : 'Server AI Voice (Key not set)'}
              </option>
            </select>
          </label>

          <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/5 pt-2 text-[10px] text-slate-400">
            <span>{engineSummary}</span>
            <span>
              Mic: {micPermission === 'granted' ? 'Allowed' : micPermission === 'denied' ? 'Blocked' : 'Ask on start'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
}
