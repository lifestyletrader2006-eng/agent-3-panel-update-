'use client';

import { useState } from 'react';
import { Lock, ShieldCheck, X } from 'lucide-react';

interface AdvanceUnlockModalProps {
  open: boolean;
  needsAdminSetup: boolean;
  onClose: () => void;
  onUnlocked: () => void;
  onOpenAdmin: () => void;
}

export function AdvanceUnlockModal({
  open,
  needsAdminSetup,
  onClose,
  onUnlocked,
  onOpenAdmin,
}: AdvanceUnlockModalProps) {
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await fetch('/api/advance/auth', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ZEVA-UI',
        },
        body: JSON.stringify({ action: 'unlock', password }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Incorrect Advance Mode password.');
        return;
      }
      setPassword('');
      onUnlocked();
      onClose();
    } catch {
      setError('Unable to reach server to verify password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="advance-unlock-title"
        className="w-full max-w-md rounded-2xl border border-white/15 bg-[#081226] p-6 shadow-2xl space-y-4"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
              <Lock className="w-4 h-4" />
            </div>
            <div>
              <h2 id="advance-unlock-title" className="text-base font-semibold text-white">
                Enable Advance Mode
              </h2>
              <p className="text-xs text-slate-400">
                Owner password required for Windows computer control.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {needsAdminSetup ? (
          <div className="space-y-3 rounded-xl border border-amber-500/35 bg-amber-950/25 p-4 text-xs text-amber-100">
            <p className="leading-relaxed">
              No owner password has been configured yet. Open the <strong>Admin</strong> panel first
              to complete first-run setup and set your Admin &amp; Advance Mode passwords.
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAdmin();
              }}
              className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold cursor-pointer"
            >
              Go to Admin Setup
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="advance-password-input" className="block text-xs font-medium text-slate-300">
                Advance Mode Password
              </label>
              <input
                id="advance-password-input"
                type="password"
                autoFocus
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter owner password"
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-rose-300 bg-rose-950/35 border border-rose-700/40 rounded-lg px-3 py-2">
                {error}
              </p>
            )}

            <p className="text-[11px] text-slate-400 leading-relaxed flex items-start gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400 shrink-0 mt-0.5" />
              <span>
                Verified server-side with an HTTP-only session cookie. When Advance Mode is OFF, all
                Windows control actions are blocked automatically.
              </span>
            </p>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-xl border border-white/15 text-slate-200 hover:bg-white/5 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || !password}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 cursor-pointer"
              >
                {loading ? 'Verifying…' : 'Unlock Advance'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
