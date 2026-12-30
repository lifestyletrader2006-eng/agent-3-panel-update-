'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  Bot,
  CheckCircle2,
  Cpu,
  Database,
  Download,
  Eye,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  MessageSquare,
  Plus,
  RefreshCw,
  Route,
  Settings,
  Shield,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  AuditLogRecord,
  BrainTaskRouteRecord,
  GeneralSettingsRecord,
  MemoryRecord,
  ProviderId,
  UsageLogRecord,
  VaultApiKeyPublic,
} from '@/lib/zeva-store';

type AdminSection =
  | 'general'
  | 'providers'
  | 'vault'
  | 'models'
  | 'routing'
  | 'voice'
  | 'robot'
  | 'devices'
  | 'security'
  | 'memory'
  | 'chats'
  | 'tasks'
  | 'diagnostics'
  | 'usage'
  | 'backup';

const ADMIN_SECTIONS: Array<{ id: AdminSection; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'general', label: 'General Settings', icon: Settings },
  { id: 'providers', label: 'AI Providers', icon: Cpu },
  { id: 'vault', label: 'API Key Vault', icon: KeyRound },
  { id: 'models', label: 'Model Manager', icon: Sparkles },
  { id: 'routing', label: 'Task-wise Routing', icon: Route },
  { id: 'voice', label: 'Voice Settings', icon: Volume2 },
  { id: 'robot', label: 'Robot & Personality', icon: Bot },
  { id: 'devices', label: 'Device Manager', icon: Laptop },
  { id: 'security', label: 'Permissions & Security', icon: Shield },
  { id: 'memory', label: 'Memory & Knowledge', icon: Database },
  { id: 'chats', label: 'Chat History', icon: MessageSquare },
  { id: 'tasks', label: 'Task History', icon: Activity },
  { id: 'diagnostics', label: 'System Diagnostics', icon: Eye },
  { id: 'usage', label: 'Usage & Latency', icon: BarChart3 },
  { id: 'backup', label: 'Backup & Restore', icon: Download },
];

const API_HEADERS = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'ZEVA-UI',
};

interface AuthStatus {
  authenticated: boolean;
  username: string | null;
  needsBootstrap: boolean;
  envManaged: boolean;
  usernameHint: string;
  advancePasswordConfigured: boolean;
  recoveryHint: string;
}

interface ProviderSummary {
  id: ProviderId;
  name: string;
  envVarName: string;
  defaultBaseUrl: string;
  requiresBaseUrl?: boolean;
  requiresAccountId?: boolean;
  defaultModels: string[];
  defaultCapabilities: Record<string, boolean>;
  envConfigured: boolean;
  vaultKeyCount: number;
  enabledKeyCount: number;
  healthyKeyCount: number;
  configured: boolean;
  localOffline: boolean;
  note: string;
}

interface AdminOverviewData {
  settings: GeneralSettingsRecord;
  memories: MemoryRecord[];
  knowledgeDocs: Array<{
    id: string;
    title: string;
    sourceType: string;
    enabled: boolean;
    charCount: number;
    chunkCount: number;
    addedAt: string;
  }>;
  conversations: Array<{
    id: string;
    title: string;
    source: string;
    messageCount: number;
    updatedAt: string;
    preview: string;
  }>;
  devices: Array<{
    id: string;
    name: string;
    platform: string;
    online: boolean;
    revoked: boolean;
    activeWindow: string;
    agentState: string;
    currentTask: string;
    lastSeenAt: string;
  }>;
  tasks: Array<{
    id: string;
    deviceId: string;
    actionType: string;
    userText: string;
    status: string;
    resultMessage?: string;
    createdAt: string;
  }>;
  auditLogs: AuditLogRecord[];
  usageSummary: {
    totalCalls: number;
    successCalls: number;
    errorCalls: number;
    fallbackCalls: number;
    avgLatencyMs: number;
    estimatedTokens: number;
    byProvider: Record<string, { calls: number; errors: number; tokens: number }>;
    recent: UsageLogRecord[];
  };
  diagnostics: {
    storageBackend: string;
    storagePath: string;
    encryptionKeyConfigured: boolean;
    nodeVersion: string;
    uptimeSec: number;
    activeSessions: number;
    adminConfigured: boolean;
    envManaged: boolean;
    advancePasswordConfigured: boolean;
  };
}

interface AdminDashboardViewProps {
  onAuthChanged?: (status: { adminAuthenticated: boolean; needsBootstrap: boolean }) => void;
}

export function AdminDashboardView({ onAuthChanged }: AdminDashboardViewProps) {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [section, setSection] = useState<AdminSection>('providers');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  // Login / Bootstrap form state
  const [loginUser, setLoginUser] = useState('DM');
  const [loginPass, setLoginPass] = useState('');
  const [bootUser, setBootUser] = useState('DM');
  const [bootPass, setBootPass] = useState('');
  const [bootAdvancePass, setBootAdvancePass] = useState('');
  const [bootHint, setBootHint] = useState('');

  // Admin Data
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [providers, setProviders] = useState<ProviderSummary[]>([]);
  const [vaultKeys, setVaultKeys] = useState<VaultApiKeyPublic[]>([]);
  const [routing, setRouting] = useState<BrainTaskRouteRecord[]>([]);
  const [encryptionConfigured, setEncryptionConfigured] = useState(false);

  // Add API Key Form
  const [newKeyProvider, setNewKeyProvider] = useState<ProviderId>('openrouter');
  const [newKeyLabel, setNewKeyLabel] = useState('');
  const [newKeySecret, setNewKeySecret] = useState('');
  const [newKeyBaseUrl, setNewKeyBaseUrl] = useState('');
  const [newKeyAccountId, setNewKeyAccountId] = useState('');
  const [newKeyModel, setNewKeyModel] = useState('');
  const [newKeyPriority, setNewKeyPriority] = useState(10);
  const [detectNote, setDetectNote] = useState('');
  const [testingKeyId, setTestingKeyId] = useState<string | null>(null);

  // Security Password Change Forms
  const [newAdminPass, setNewAdminPass] = useState('');
  const [newAdvancePass, setNewAdvancePass] = useState('');

  // Memory form
  const [memContent, setMemContent] = useState('');
  const [memCat, setMemCat] = useState<MemoryRecord['category']>('preference');

  // Pairing code state
  const [pairDeviceName, setPairDeviceName] = useState('DM Windows PC');
  const [issuedPairCode, setIssuedPairCode] = useState<{ code: string; expiresAt: string } | null>(null);

  // Editable settings snapshot
  const [draftSettings, setDraftSettings] = useState<GeneralSettingsRecord | null>(null);

  const loadAuth = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/auth', { cache: 'no-store', credentials: 'include' });
      const data = (await res.json()) as AuthStatus;
      setAuth(data);
      if (data.usernameHint) setLoginUser(data.usernameHint);
      onAuthChanged?.({
        adminAuthenticated: data.authenticated,
        needsBootstrap: data.needsBootstrap,
      });
      return data;
    } catch {
      setError('Failed to check Admin authentication state.');
      return null;
    }
  }, [onAuthChanged]);

  const loadAdminData = useCallback(async () => {
    try {
      const [ovRes, vRes, rRes] = await Promise.all([
        fetch('/api/admin/console', { cache: 'no-store', credentials: 'include', headers: { 'X-Requested-With': 'ZEVA-UI' } }),
        fetch('/api/admin/vault', { cache: 'no-store', credentials: 'include', headers: { 'X-Requested-With': 'ZEVA-UI' } }),
        fetch('/api/admin/routing', { cache: 'no-store', credentials: 'include', headers: { 'X-Requested-With': 'ZEVA-UI' } }),
      ]);
      if (ovRes.status === 401 || vRes.status === 401) {
        await loadAuth();
        return;
      }
      if (ovRes.ok) {
        const ov = (await ovRes.json()) as AdminOverviewData;
        setOverview(ov);
        setDraftSettings(ov.settings);
      }
      if (vRes.ok) {
        const v = (await vRes.json()) as {
          providers: ProviderSummary[];
          keys: VaultApiKeyPublic[];
          encryptionKeyConfigured: boolean;
        };
        setProviders(v.providers || []);
        setVaultKeys(v.keys || []);
        setEncryptionConfigured(Boolean(v.encryptionKeyConfigured));
      }
      if (rRes.ok) {
        const r = (await rRes.json()) as { routing: BrainTaskRouteRecord[] };
        setRouting(r.routing || []);
      }
    } catch {
      setError('Failed to load Admin Console data.');
    }
  }, [loadAuth]);

  useEffect(() => {
    let active = true;
    (async () => {
      const status = await loadAuth();
      if (active && status?.authenticated) {
        await loadAdminData();
      }
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [loadAuth, loadAdminData]);

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({
        action: 'bootstrap',
        username: bootUser,
        password: bootPass,
        advancePassword: bootAdvancePass || undefined,
        recoveryHint: bootHint,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      setError(data.error || 'Setup failed.');
      return;
    }
    setBootPass('');
    setBootAdvancePass('');
    setNotice('Owner account created and signed in securely.');
    await loadAuth();
    await loadAdminData();
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/auth', {
      method: 'POST',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({ action: 'login', username: loginUser, password: loginPass }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
    if (!res.ok || !data.ok) {
      setError(data.error || 'Invalid credentials.');
      return;
    }
    setLoginPass('');
    await loadAuth();
    await loadAdminData();
  };

  const handleLogout = async (all = false) => {
    await fetch('/api/admin/auth', {
      method: 'POST',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({ action: all ? 'logout_all' : 'logout' }),
    });
    setOverview(null);
    await loadAuth();
    setNotice(all ? 'Signed out from all active sessions.' : 'Signed out.');
  };

  const handleDetectKey = async () => {
    if (!newKeySecret.trim() && !newKeyBaseUrl.trim()) return;
    const res = await fetch('/api/admin/vault', {
      method: 'POST',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({ mode: 'detect', apiKey: newKeySecret, baseUrl: newKeyBaseUrl }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      suggestedProvider?: ProviderId | null;
      confidence?: string;
      note?: string;
    };
    if (data.suggestedProvider) setNewKeyProvider(data.suggestedProvider);
    setDetectNote(`${data.confidence ? `[${data.confidence}] ` : ''}${data.note || ''}`);
  };

  const handleAddKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/vault', {
      method: 'POST',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({
        providerId: newKeyProvider,
        label: newKeyLabel || `${newKeyProvider} Key`,
        apiKey: newKeySecret,
        baseUrl: newKeyBaseUrl || undefined,
        accountId: newKeyAccountId || undefined,
        defaultModel: newKeyModel || undefined,
        priority: Number(newKeyPriority) || 10,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; key?: VaultApiKeyPublic };
    if (!res.ok || !data.ok) {
      setError(data.error || 'Could not add API key.');
      return;
    }
    setNewKeySecret('');
    setNewKeyLabel('');
    setDetectNote('');
    setNotice(`Encrypted and stored "${data.key?.label}" (${data.key?.maskedKey}).`);
    await loadAdminData();
  };

  const handleTestKey = async (keyId: string) => {
    setTestingKeyId(keyId);
    setError('');
    setNotice('');
    try {
      const res = await fetch('/api/admin/vault/test', {
        method: 'POST',
        credentials: 'include',
        headers: API_HEADERS,
        body: JSON.stringify({ keyId }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        latencyMs?: number;
        discoveredModels?: string[];
        error?: string;
      };
      if (data.ok) {
        setNotice(`Connection healthy (${data.latencyMs}ms · ${data.discoveredModels?.length || 0} models discovered).`);
      } else {
        setError(data.error || 'Connection test failed.');
      }
      await loadAdminData();
    } finally {
      setTestingKeyId(null);
    }
  };

  const handleToggleKey = async (k: VaultApiKeyPublic) => {
    await fetch('/api/admin/vault', {
      method: 'PATCH',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({ id: k.id, enabled: !k.enabled }),
    });
    await loadAdminData();
  };

  const handleDeleteKey = async (id: string) => {
    await fetch(`/api/admin/vault?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers: { 'X-Requested-With': 'ZEVA-UI' },
    });
    await loadAdminData();
  };

  const handleSaveSettings = async () => {
    if (!draftSettings) return;
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/console', {
      method: 'PUT',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify(draftSettings),
    });
    if (!res.ok) {
      setError('Failed to save settings.');
      return;
    }
    setNotice('Settings saved.');
    await loadAdminData();
  };

  const handleSaveRouting = async () => {
    setError('');
    setNotice('');
    const res = await fetch('/api/admin/routing', {
      method: 'PUT',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({ routing }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      error?: string;
      warnings?: string[];
    };
    if (!res.ok || !data.ok) {
      setError(data.error || 'Failed to save routing rules.');
      return;
    }
    const warnSuffix =
      Array.isArray(data.warnings) && data.warnings.length > 0
        ? ` (Warnings: ${data.warnings.slice(0, 2).join(' | ')})`
        : '';
    setNotice(`Task-wise AI routing rules saved.${warnSuffix}`);
    await loadAdminData();
  };

  const handleDownloadBackup = async () => {
    const res = await fetch('/api/admin/console?mode=backup', {
      credentials: 'include',
      headers: { 'X-Requested-With': 'ZEVA-UI' },
    });
    if (!res.ok) {
      setError('Failed to export backup.');
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zeva-safe-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setNotice('Safe backup downloaded (all API keys & password hashes excluded).');
  };

  const handleRestoreBackup = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const res = await fetch('/api/admin/console', {
        method: 'POST',
        credentials: 'include',
        headers: API_HEADERS,
        body: JSON.stringify({ action: 'restore_backup', backup: parsed }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Backup restore failed.');
        return;
      }
      setNotice('Safe backup restored.');
      await loadAdminData();
    } catch {
      setError('Invalid backup JSON file.');
    }
  };

  const handleGeneratePairingCode = async () => {
    setError('');
    const res = await fetch('/api/remote/devices', {
      method: 'POST',
      credentials: 'include',
      headers: API_HEADERS,
      body: JSON.stringify({ mode: 'pairing_code', name: pairDeviceName }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      pairingCode?: string;
      expiresAt?: string;
      error?: string;
    };
    if (!res.ok || !data.pairingCode) {
      setError(data.error || 'Failed to generate pairing code.');
      return;
    }
    setIssuedPairCode({ code: data.pairingCode, expiresAt: data.expiresAt || '' });
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#081226] p-12 text-center text-sm text-slate-400">
        Checking Admin security session…
      </div>
    );
  }

  // Unauthenticated: First-Run Setup or Login
  if (!auth?.authenticated) {
    return (
      <div className="max-w-lg mx-auto py-8 space-y-5">
        <div className="rounded-2xl border border-white/10 bg-[#081226] p-6 sm:p-8 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-cyan-500/20 to-blue-600/25 border border-cyan-400/30 flex items-center justify-center text-cyan-300">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-white">
                {auth?.needsBootstrap ? 'First-Run Owner Setup' : 'ZEVA Admin Sign In'}
              </h1>
              <p className="text-xs text-slate-400">
                {auth?.needsBootstrap
                  ? 'Claim your owner account once to protect API keys and system settings.'
                  : 'Protected with scrypt password hashing, rate limiting, and HTTP-only cookies.'}
              </p>
            </div>
          </div>

          {error && (
            <p role="alert" className="text-xs text-rose-200 bg-rose-950/35 border border-rose-700/40 rounded-lg px-3 py-2">
              {error}
            </p>
          )}
          {notice && (
            <p className="text-xs text-emerald-200 bg-emerald-950/30 border border-emerald-700/40 rounded-lg px-3 py-2">
              {notice}
            </p>
          )}

          {auth?.needsBootstrap ? (
            <form onSubmit={handleBootstrap} className="space-y-3.5">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Owner Username</label>
                <input
                  type="text"
                  required
                  value={bootUser}
                  onChange={(e) => setBootUser(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Admin Password (min 8 chars)</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={bootPass}
                  onChange={(e) => setBootPass(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">
                  Advance Mode Password (min 6 chars, optional)
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={bootAdvancePass}
                  onChange={(e) => setBootAdvancePass(e.target.value)}
                  placeholder="Leave blank to use Admin password"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white placeholder:text-slate-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Recovery Hint (optional)</label>
                <input
                  type="text"
                  value={bootHint}
                  onChange={(e) => setBootHint(e.target.value)}
                  placeholder="Private hint shown on login screen"
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white placeholder:text-slate-500"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm cursor-pointer"
              >
                Create Owner Account
              </button>
            </form>
          ) : (
            <form onSubmit={handleLogin} className="space-y-3.5">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Admin Username</label>
                <input
                  type="text"
                  required
                  value={loginUser}
                  onChange={(e) => setLoginUser(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Admin Password</label>
                <input
                  type="password"
                  required
                  value={loginPass}
                  onChange={(e) => setLoginPass(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#040916] border border-white/15 text-sm text-white"
                />
              </div>
              {auth?.recoveryHint && (
                <p className="text-[11px] text-slate-400">Hint: {auth.recoveryHint}</p>
              )}
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-sm cursor-pointer"
              >
                Sign In to Admin
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const activeProviderEntry = providers.find((p) => p.id === newKeyProvider);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-semibold text-white">ZEVA Admin Console</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Signed in as <strong className="text-cyan-300">{auth.username}</strong> · All API keys encrypted with AES-256-GCM.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadAdminData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 text-xs text-slate-200 hover:bg-white/5 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleLogout(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-white/15 text-xs text-slate-200 hover:bg-white/5 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>

      {!encryptionConfigured && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-2.5 text-xs text-amber-100">
          <strong>Heads up:</strong> Set <code className="font-mono">ZEVA_ENCRYPTION_KEY</code> in
          Railway / server environment variables so encrypted vault keys survive container restarts.
        </div>
      )}
      {error && (
        <div role="alert" className="rounded-xl border border-rose-700/45 bg-rose-950/35 px-4 py-2.5 text-xs text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-700/40 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-5 items-start">
        {/* 15-section Admin Nav */}
        <nav className="rounded-2xl border border-white/10 bg-[#081226] p-2 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-1 gap-1">
          {ADMIN_SECTIONS.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-left transition-colors cursor-pointer whitespace-nowrap ${
                  active
                    ? 'bg-cyan-500/20 text-white border border-cyan-400/35'
                    : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Section Content */}
        <div className="rounded-2xl border border-white/10 bg-[#081226] p-5 sm:p-6 space-y-5 min-w-0">
          {/* 1. General Settings */}
          {section === 'general' && draftSettings && (
            <div className="space-y-4">
              <h2 className="text-base font-semibold text-white">General Settings</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <label className="space-y-1">
                  <span className="text-slate-300">Assistant Name</span>
                  <input
                    value={draftSettings.assistantName}
                    onChange={(e) => setDraftSettings({ ...draftSettings, assistantName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Owner Identity</span>
                  <input
                    value={draftSettings.ownerName}
                    onChange={(e) => setDraftSettings({ ...draftSettings, ownerName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Default Spoken Language</span>
                  <select
                    value={draftSettings.defaultLanguage}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        defaultLanguage: e.target.value as GeneralSettingsRecord['defaultLanguage'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    <option value="hi-IN">Hindi &amp; Hinglish</option>
                    <option value="gu-IN">Gujarati</option>
                    <option value="en-IN">English (India)</option>
                    <option value="en-US">English (US)</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Max Admin Session Hours</span>
                  <input
                    type="number"
                    min={1}
                    max={72}
                    value={draftSettings.maxSessionHours}
                    onChange={(e) =>
                      setDraftSettings({ ...draftSettings, maxSessionHours: Number(e.target.value) || 12 })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-300">Welcome Message (Hindi)</span>
                  <input
                    value={draftSettings.welcomeMessageHi}
                    onChange={(e) => setDraftSettings({ ...draftSettings, welcomeMessageHi: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-300">Welcome Message (English)</span>
                  <input
                    value={draftSettings.welcomeMessageEn}
                    onChange={(e) => setDraftSettings({ ...draftSettings, welcomeMessageEn: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveSettings()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                Save General Settings
              </button>
            </div>
          )}

          {/* 2. AI Provider Manager */}
          {section === 'providers' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">AI Provider Manager (10 Providers)</h2>
                <button
                  type="button"
                  onClick={() => setSection('vault')}
                  className="text-xs text-cyan-300 hover:underline cursor-pointer"
                >
                  Open API Key Vault
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {providers.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-xl border border-white/10 bg-[#050C1D] p-4 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">{p.name}</span>
                      <span className={`text-[11px] font-medium ${p.configured ? 'text-emerald-300' : 'text-slate-500'}`}>
                        {p.configured ? 'Ready' : 'Not Configured'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">{p.note}</p>
                    <div className="text-[11px] text-slate-300 pt-1">
                      Env: <span className="font-mono text-cyan-300">{p.envConfigured ? 'Set' : 'Unset'}</span> ·
                      Vault Keys: <span className="tabular-nums">{p.enabledKeyCount}/{p.vaultKeyCount}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 3. API Key Vault */}
          {section === 'vault' && (
            <div className="space-y-5">
              <div>
                <h2 className="text-base font-semibold text-white">Encrypted Multi-API Key Vault</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Store multiple keys per provider with priority rotation. Raw keys are encrypted immediately and never returned to the browser.
                </p>
              </div>

              <form onSubmit={handleAddKey} className="rounded-xl border border-white/10 bg-[#050C1D] p-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-slate-300">Provider</span>
                    <select
                      value={newKeyProvider}
                      onChange={(e) => setNewKeyProvider(e.target.value as ProviderId)}
                      className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                    >
                      {providers.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300">Label</span>
                    <input
                      value={newKeyLabel}
                      onChange={(e) => setNewKeyLabel(e.target.value)}
                      placeholder="e.g. Primary OpenRouter Key"
                      className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                    />
                  </label>
                  <label className="sm:col-span-2 space-y-1">
                    <span className="text-slate-300">API Key {newKeyProvider === 'ollama' ? '(optional for local Ollama)' : ''}</span>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        value={newKeySecret}
                        onChange={(e) => setNewKeySecret(e.target.value)}
                        placeholder="Paste secret key (encrypted server-side)"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white font-mono"
                      />
                      <button
                        type="button"
                        onClick={() => void handleDetectKey()}
                        className="px-3 py-2 rounded-lg border border-white/15 text-slate-200 hover:bg-white/5 whitespace-nowrap cursor-pointer"
                      >
                        Auto-Detect
                      </button>
                    </div>
                    {detectNote && <p className="text-[11px] text-cyan-300">{detectNote}</p>}
                  </label>
                  {(activeProviderEntry?.requiresBaseUrl || newKeyProvider === 'custom_openai') && (
                    <label className="space-y-1">
                      <span className="text-slate-300">Base URL</span>
                      <input
                        value={newKeyBaseUrl}
                        onChange={(e) => setNewKeyBaseUrl(e.target.value)}
                        placeholder={activeProviderEntry?.defaultBaseUrl}
                        className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white font-mono"
                      />
                    </label>
                  )}
                  {activeProviderEntry?.requiresAccountId && (
                    <label className="space-y-1">
                      <span className="text-slate-300">Cloudflare Account ID</span>
                      <input
                        value={newKeyAccountId}
                        onChange={(e) => setNewKeyAccountId(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white font-mono"
                      />
                    </label>
                  )}
                  <label className="space-y-1">
                    <span className="text-slate-300">Default Model</span>
                    <input
                      value={newKeyModel}
                      onChange={(e) => setNewKeyModel(e.target.value)}
                      placeholder={activeProviderEntry?.defaultModels[0] || 'model-id'}
                      className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white font-mono"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-slate-300">Priority (1 = highest)</span>
                    <input
                      type="number"
                      min={1}
                      max={100}
                      value={newKeyPriority}
                      onChange={(e) => setNewKeyPriority(Number(e.target.value) || 10)}
                      className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                    />
                  </label>
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Encrypt &amp; Save Key
                </button>
              </form>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/10 text-slate-400">
                      <th className="py-2 pr-3">Provider</th>
                      <th className="py-2 pr-3">Label / Mask</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Latency</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/5">
                    {vaultKeys.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-6 text-center text-slate-500">
                          No vault keys added yet. Environment secrets remain active as fallback.
                        </td>
                      </tr>
                    ) : (
                      vaultKeys.map((k) => (
                        <tr key={k.id}>
                          <td className="py-2.5 pr-3 font-medium text-white">{k.providerId}</td>
                          <td className="py-2.5 pr-3">
                            <div className="text-slate-200">{k.label}</div>
                            <div className="font-mono text-[11px] text-slate-400">{k.maskedKey}</div>
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={
                                k.status === 'healthy'
                                  ? 'text-emerald-300'
                                  : k.status === 'rate_limited'
                                  ? 'text-amber-300'
                                  : k.status === 'error'
                                  ? 'text-rose-300'
                                  : 'text-slate-400'
                              }
                            >
                              {k.enabled ? k.status : 'disabled'}
                            </span>
                            {k.lastError && <div className="text-[10px] text-rose-300 max-w-xs truncate">{k.lastError}</div>}
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums text-slate-300">
                            {k.lastLatencyMs !== null ? `${k.lastLatencyMs} ms` : '—'}
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                            <button
                              type="button"
                              onClick={() => void handleTestKey(k.id)}
                              disabled={testingKeyId === k.id}
                              className="px-2.5 py-1 rounded-md border border-white/15 text-cyan-300 hover:bg-white/5 cursor-pointer"
                            >
                              {testingKeyId === k.id ? 'Testing…' : 'Test'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleKey(k)}
                              className="px-2.5 py-1 rounded-md border border-white/15 text-slate-200 hover:bg-white/5 cursor-pointer"
                            >
                              {k.enabled ? 'Disable' : 'Enable'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteKey(k.id)}
                              className="p-1.5 rounded-md border border-rose-700/40 text-rose-300 hover:bg-rose-950/35 cursor-pointer"
                              aria-label="Delete key"
                            >
                              <Trash2 className="w-3 h-3 inline" />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* 4. Model Manager */}
          {section === 'models' && (
            <div className="space-y-4">
              <h2 className="text-base font-semibold text-white">Model Manager &amp; Capabilities</h2>
              <div className="space-y-3">
                {providers.map((p) => (
                  <div key={p.id} className="rounded-xl border border-white/10 bg-[#050C1D] p-4 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-white">{p.name}</span>
                      <span className="text-slate-400">{p.defaultModels.length} default model(s)</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {Array.from(
                        new Set([
                          ...p.defaultModels,
                          ...vaultKeys.filter((k) => k.providerId === p.id).flatMap((k) => k.discoveredModels),
                        ])
                      )
                        .slice(0, 12)
                        .map((m) => (
                          <span key={m} className="font-mono text-[11px] px-2 py-0.5 rounded bg-white/5 text-slate-300">
                            {m}
                          </span>
                        ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 5. Task-wise Routing */}
          {section === 'routing' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="text-base font-semibold text-white">Task-wise AI Routing (13 Tasks)</h2>
                  <p className="text-xs text-slate-400">
                    Capability-checked primary &amp; backup routing with automatic key rotation.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveRouting()}
                  className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  Save Routing
                </button>
              </div>
              <div className="space-y-2.5">
                {routing.map((rule, idx) => (
                  <div
                    key={rule.task}
                    className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5 grid grid-cols-1 md:grid-cols-[180px_1fr_1fr_90px] gap-2.5 items-center text-xs"
                  >
                    <div>
                      <div className="font-semibold text-white">{rule.label}</div>
                      <div className="text-[10px] text-slate-400">
                        Req: {rule.requiredCapabilities.join(', ')}
                      </div>
                    </div>
                    <div className="flex gap-1.5">
                      <select
                        value={rule.primaryProvider}
                        onChange={(e) => {
                          const newProv = e.target.value as ProviderId;
                          const provMeta = providers.find((p) => p.id === newProv);
                          const defaultModel = provMeta?.defaultModels?.[0] || '';
                          const next = [...routing];
                          next[idx] = {
                            ...rule,
                            primaryProvider: newProv,
                            primaryModel: defaultModel,
                          };
                          setRouting(next);
                        }}
                        className="w-28 px-2 py-1.5 rounded bg-[#040916] border border-white/15 text-white"
                      >
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>{p.id}</option>
                        ))}
                      </select>
                      <input
                        value={rule.primaryModel}
                        onChange={(e) => {
                          const next = [...routing];
                          next[idx] = { ...rule, primaryModel: e.target.value };
                          setRouting(next);
                        }}
                        className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#040916] border border-white/15 text-white font-mono text-[11px]"
                        placeholder="Primary model"
                      />
                    </div>
                    <div className="flex gap-1.5">
                      <select
                        value={rule.backupProvider}
                        onChange={(e) => {
                          const newProv = e.target.value as ProviderId | 'none';
                          const provMeta = newProv === 'none' ? undefined : providers.find((p) => p.id === newProv);
                          const defaultModel = newProv === 'none' ? '' : provMeta?.defaultModels?.[0] || '';
                          const next = [...routing];
                          next[idx] = {
                            ...rule,
                            backupProvider: newProv,
                            backupModel: defaultModel,
                          };
                          setRouting(next);
                        }}
                        className="w-28 px-2 py-1.5 rounded bg-[#040916] border border-white/15 text-white"
                      >
                        <option value="none">No backup</option>
                        {providers.map((p) => (
                          <option key={p.id} value={p.id}>{p.id}</option>
                        ))}
                      </select>
                      <input
                        value={rule.backupModel}
                        onChange={(e) => {
                          const next = [...routing];
                          next[idx] = { ...rule, backupModel: e.target.value };
                          setRouting(next);
                        }}
                        className="flex-1 min-w-0 px-2 py-1.5 rounded bg-[#040916] border border-white/15 text-white font-mono text-[11px]"
                        placeholder="Backup model"
                      />
                    </div>
                    <label className="flex items-center gap-1.5 text-slate-300 justify-end cursor-pointer">
                      <input
                        type="checkbox"
                        checked={rule.enabled}
                        onChange={(e) => {
                          const next = [...routing];
                          next[idx] = { ...rule, enabled: e.target.checked };
                          setRouting(next);
                        }}
                      />
                      On
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 6. Voice Settings */}
          {section === 'voice' && draftSettings && (
            <div className="space-y-4 text-xs">
              <h2 className="text-base font-semibold text-white">Voice Settings</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1">
                  <span className="text-slate-300">Voice Name</span>
                  <select
                    value={draftSettings.voiceName}
                    onChange={(e) => setDraftSettings({ ...draftSettings, voiceName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    {['Kore', 'Aoede', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].map((v) => (
                      <option key={v} value={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Voice Style</span>
                  <select
                    value={draftSettings.voiceStyle}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        voiceStyle: e.target.value as GeneralSettingsRecord['voiceStyle'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    <option value="Friendly">Friendly</option>
                    <option value="Professional">Professional</option>
                    <option value="Relaxed">Relaxed</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Speech Rate ({draftSettings.speechRate}x)</span>
                  <input
                    type="range"
                    min={0.7}
                    max={1.4}
                    step={0.05}
                    value={draftSettings.speechRate}
                    onChange={(e) => setDraftSettings({ ...draftSettings, speechRate: Number(e.target.value) })}
                    className="w-full"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Default Reply Length</span>
                  <select
                    value={draftSettings.answerLength}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        answerLength: e.target.value as GeneralSettingsRecord['answerLength'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    <option value="short">Short (Fast Voice)</option>
                    <option value="detailed">Detailed</option>
                  </select>
                </label>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveSettings()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
              >
                Save Voice Settings
              </button>
            </div>
          )}

          {/* 7. Robot Appearance & Personality */}
          {section === 'robot' && draftSettings && (
            <div className="space-y-4 text-xs">
              <h2 className="text-base font-semibold text-white">Robot Appearance &amp; Personality</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="space-y-1">
                  <span className="text-slate-300">Eye Color</span>
                  <select
                    value={draftSettings.robotEyeColor}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        robotEyeColor: e.target.value as GeneralSettingsRecord['robotEyeColor'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    {['cyan', 'blue', 'purple', 'mint', 'rose'].map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Personality Mode</span>
                  <select
                    value={draftSettings.robotPersonality}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        robotPersonality: e.target.value as GeneralSettingsRecord['robotPersonality'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    {['friendly', 'professional', 'creative', 'study', 'coding', 'calm', 'playful', 'minimal'].map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Motion Mode</span>
                  <select
                    value={draftSettings.robotMotionMode}
                    onChange={(e) =>
                      setDraftSettings({
                        ...draftSettings,
                        robotMotionMode: e.target.value as GeneralSettingsRecord['robotMotionMode'],
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  >
                    {['calm', 'normal', 'playful', 'energetic', 'work', 'focus', 'stationary'].map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-slate-300">Glow Intensity ({draftSettings.robotGlow})</span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={draftSettings.robotGlow}
                    onChange={(e) => setDraftSettings({ ...draftSettings, robotGlow: Number(e.target.value) })}
                    className="w-full"
                  />
                </label>
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-slate-300">Custom Instructions</span>
                  <textarea
                    rows={3}
                    value={draftSettings.customInstructions}
                    onChange={(e) => setDraftSettings({ ...draftSettings, customInstructions: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                </label>
              </div>
              <button
                type="button"
                onClick={() => void handleSaveSettings()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
              >
                Save Robot Settings
              </button>
            </div>
          )}

          {/* 8. Device Manager */}
          {section === 'devices' && overview && (
            <div className="space-y-4 text-xs">
              <h2 className="text-base font-semibold text-white">Device Manager</h2>
              <div className="flex flex-wrap gap-2">
                <input
                  value={pairDeviceName}
                  onChange={(e) => setPairDeviceName(e.target.value)}
                  placeholder="Windows PC name"
                  className="px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                />
                <button
                  type="button"
                  onClick={() => void handleGeneratePairingCode()}
                  className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold cursor-pointer"
                >
                  Generate 6-Char Pairing Code
                </button>
              </div>
              {issuedPairCode && (
                <div className="rounded-xl border border-emerald-600/45 bg-emerald-950/25 p-4 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-emerald-200 font-semibold">One-Time Pairing Code (valid 10 min)</p>
                    <p className="font-mono text-2xl tracking-[0.25em] text-white mt-1">{issuedPairCode.code}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void navigator.clipboard.writeText(issuedPairCode.code)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-semibold cursor-pointer"
                  >
                    Copy
                  </button>
                </div>
              )}
              <div className="space-y-2">
                {overview.devices.length === 0 ? (
                  <p className="text-slate-400">No Windows PCs paired yet.</p>
                ) : (
                  overview.devices.map((d) => (
                    <div key={d.id} className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="text-sm font-medium text-white">
                          {d.name} <span className="text-[11px] font-mono text-slate-400">{d.id}</span>
                        </p>
                        <p className="text-slate-400">
                          {d.revoked ? 'Revoked' : d.online ? 'Online' : 'Offline'} · {d.activeWindow || 'No window reported'}
                          {d.currentTask ? ` · Running: ${d.currentTask}` : ''}
                        </p>
                      </div>
                      {!d.revoked && (
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch(`/api/remote/devices/${d.id}`, {
                              method: 'DELETE',
                              credentials: 'include',
                              headers: { 'X-Requested-With': 'ZEVA-UI' },
                            });
                            await loadAdminData();
                          }}
                          className="px-3 py-1.5 rounded-lg border border-rose-700/50 text-rose-300 cursor-pointer"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 9. Permissions & Security */}
          {section === 'security' && draftSettings && (
            <div className="space-y-5 text-xs">
              <h2 className="text-base font-semibold text-white">Permissions &amp; Security</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {(Object.keys(draftSettings.permissions) as Array<keyof GeneralSettingsRecord['permissions']>).map((key) => (
                  <label key={key} className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#050C1D] px-3.5 py-2.5 cursor-pointer">
                    <span className="text-slate-200">{key}</span>
                    <input
                      type="checkbox"
                      checked={draftSettings.permissions[key]}
                      onChange={(e) =>
                        setDraftSettings({
                          ...draftSettings,
                          permissions: { ...draftSettings.permissions, [key]: e.target.checked },
                        })
                      }
                    />
                  </label>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void handleSaveSettings()}
                className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
              >
                Save Permission Policy
              </button>

              <div className="border-t border-white/10 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <label className="block text-slate-300 font-medium">Update Advance Mode Password</label>
                  <input
                    type="password"
                    value={newAdvancePass}
                    onChange={(e) => setNewAdvancePass(e.target.value)}
                    placeholder="New Advance password (min 6 chars)"
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/admin/auth', {
                        method: 'POST',
                        credentials: 'include',
                        headers: API_HEADERS,
                        body: JSON.stringify({ action: 'set_advance_password', newPassword: newAdvancePass }),
                      });
                      const data = (await res.json()) as { ok?: boolean; error?: string };
                      if (data.ok) {
                        setNewAdvancePass('');
                        setNotice('Advance Mode password updated.');
                      } else setError(data.error || 'Failed.');
                    }}
                    className="px-3.5 py-1.5 rounded-lg border border-cyan-400/40 text-cyan-200 cursor-pointer"
                  >
                    Save Advance Password
                  </button>
                </div>

                <div className="space-y-2">
                  <label className="block text-slate-300 font-medium">Change Admin Password</label>
                  <input
                    type="password"
                    value={newAdminPass}
                    onChange={(e) => setNewAdminPass(e.target.value)}
                    placeholder="New Admin password (min 8 chars)"
                    className="w-full px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await fetch('/api/admin/auth', {
                        method: 'POST',
                        credentials: 'include',
                        headers: API_HEADERS,
                        body: JSON.stringify({ action: 'change_password', newPassword: newAdminPass }),
                      });
                      const data = (await res.json()) as { ok?: boolean; error?: string };
                      if (data.ok) {
                        setNewAdminPass('');
                        setNotice('Admin password changed. All sessions revoked — please sign in again.');
                        await loadAuth();
                      } else setError(data.error || 'Failed.');
                    }}
                    className="px-3.5 py-1.5 rounded-lg border border-amber-500/40 text-amber-200 cursor-pointer"
                  >
                    Change Password
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => void handleLogout(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-rose-700/50 text-rose-300 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                Logout From All Sessions
              </button>
            </div>
          )}

          {/* 10. Memory & Knowledge */}
          {section === 'memory' && overview && (
            <div className="space-y-5 text-xs">
              <h2 className="text-base font-semibold text-white">Approved Long-Term Memory &amp; Knowledge</h2>
              <div className="flex flex-wrap gap-2">
                <select
                  value={memCat}
                  onChange={(e) => setMemCat(e.target.value as MemoryRecord['category'])}
                  className="px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                >
                  <option value="preference">Preference</option>
                  <option value="fact">Fact</option>
                  <option value="instruction">Instruction</option>
                  <option value="summary">Summary</option>
                </select>
                <input
                  value={memContent}
                  onChange={(e) => setMemContent(e.target.value)}
                  placeholder="Add an approved memory note for ZEVA..."
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-[#040916] border border-white/15 text-white"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!memContent.trim()) return;
                    await fetch('/api/admin/console', {
                      method: 'POST',
                      credentials: 'include',
                      headers: API_HEADERS,
                      body: JSON.stringify({ action: 'add_memory', category: memCat, content: memContent }),
                    });
                    setMemContent('');
                    await loadAdminData();
                  }}
                  className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-950 font-semibold cursor-pointer"
                >
                  Add
                </button>
              </div>
              <div className="space-y-2">
                {overview.memories.map((m) => (
                  <div key={m.id} className="rounded-xl border border-white/10 bg-[#050C1D] px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <span className="text-cyan-300 font-medium capitalize">{m.category}:</span>{' '}
                      <span className="text-slate-200">{m.content}</span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch('/api/admin/console', {
                          method: 'POST',
                          credentials: 'include',
                          headers: API_HEADERS,
                          body: JSON.stringify({ action: 'delete_memory', id: m.id }),
                        });
                        await loadAdminData();
                      }}
                      className="text-rose-300 hover:underline cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
              <div className="border-t border-white/10 pt-4 space-y-2">
                <h3 className="font-semibold text-white">Server Knowledge Documents ({overview.knowledgeDocs.length})</h3>
                {overview.knowledgeDocs.length === 0 ? (
                  <p className="text-slate-400">No documents ingested on the server yet.</p>
                ) : (
                  overview.knowledgeDocs.map((doc) => (
                    <div key={doc.id} className="rounded-xl border border-white/10 bg-[#050C1D] px-3.5 py-2.5 flex items-center justify-between gap-2">
                      <div>
                        <span className="text-white font-medium">{doc.title}</span>{' '}
                        <span className="text-slate-400">({doc.sourceType} · {doc.chunkCount} chunks)</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/console', {
                              method: 'POST',
                              credentials: 'include',
                              headers: API_HEADERS,
                              body: JSON.stringify({ action: 'toggle_knowledge', id: doc.id, enabled: !doc.enabled }),
                            });
                            await loadAdminData();
                          }}
                          className="text-cyan-300 cursor-pointer"
                        >
                          {doc.enabled ? 'Disable' : 'Enable'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await fetch('/api/admin/console', {
                              method: 'POST',
                              credentials: 'include',
                              headers: API_HEADERS,
                              body: JSON.stringify({ action: 'delete_knowledge', id: doc.id }),
                            });
                            await loadAdminData();
                          }}
                          className="text-rose-300 cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* 11. Chat History */}
          {section === 'chats' && overview && (
            <div className="space-y-4 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white">Stored Chat History</h2>
                <button
                  type="button"
                  onClick={async () => {
                    await fetch('/api/admin/console', {
                      method: 'POST',
                      credentials: 'include',
                      headers: API_HEADERS,
                      body: JSON.stringify({ action: 'clear_conversations' }),
                    });
                    await loadAdminData();
                  }}
                  className="px-3 py-1.5 rounded-lg border border-rose-700/50 text-rose-300 cursor-pointer"
                >
                  Clear All
                </button>
              </div>
              {overview.conversations.length === 0 ? (
                <p className="text-slate-400">No conversations recorded yet.</p>
              ) : (
                <div className="space-y-2">
                  {overview.conversations.map((c) => (
                    <div key={c.id} className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">{c.title}</span>
                        <span className="text-slate-400">{c.messageCount} messages</span>
                      </div>
                      <p className="text-slate-300 truncate">{c.preview}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 12. Task History */}
          {section === 'tasks' && overview && (
            <div className="space-y-3 text-xs">
              <h2 className="text-base font-semibold text-white">Remote Task History</h2>
              {overview.tasks.length === 0 ? (
                <p className="text-slate-400">No remote Windows tasks executed yet.</p>
              ) : (
                overview.tasks.map((t) => (
                  <div key={t.id} className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-white font-medium truncate">{t.userText}</p>
                      <p className="text-slate-400">{t.actionType} · {t.status} {t.resultMessage ? `— ${t.resultMessage}` : ''}</p>
                    </div>
                    <span className="text-slate-500 tabular-nums shrink-0">{new Date(t.createdAt).toLocaleString()}</span>
                  </div>
                ))
              )}
            </div>
          )}

          {/* 13. System Diagnostics */}
          {section === 'diagnostics' && overview && (
            <div className="space-y-4 text-xs">
              <h2 className="text-base font-semibold text-white">System Diagnostics &amp; Audit Log</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Storage Backend</div>
                  <div className="text-sm font-semibold text-white mt-0.5">{overview.diagnostics.storageBackend}</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Encryption Key</div>
                  <div className={`text-sm font-semibold mt-0.5 ${overview.diagnostics.encryptionKeyConfigured ? 'text-emerald-300' : 'text-amber-300'}`}>
                    {overview.diagnostics.encryptionKeyConfigured ? 'Env Configured' : 'Ephemeral'}
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Active Sessions</div>
                  <div className="text-sm font-semibold text-white mt-0.5 tabular-nums">{overview.diagnostics.activeSessions}</div>
                </div>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-[#050C1D]">
                {overview.auditLogs.map((log) => (
                  <div key={log.id} className="px-3.5 py-2 flex items-start justify-between gap-3">
                    <div>
                      <span className="text-cyan-300 font-medium">{log.action}</span>{' '}
                      <span className="text-slate-300">{log.detail}</span>
                    </div>
                    <span className="text-slate-500 tabular-nums shrink-0">{new Date(log.at).toLocaleTimeString()}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 14. Usage & API Cost Monitoring */}
          {section === 'usage' && overview && (
            <div className="space-y-4 text-xs">
              <h2 className="text-base font-semibold text-white">Usage &amp; Latency Monitoring</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Total Requests</div>
                  <div className="text-lg font-semibold text-white tabular-nums">{overview.usageSummary.totalCalls}</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Success / Errors</div>
                  <div className="text-lg font-semibold text-white tabular-nums">
                    <span className="text-emerald-300">{overview.usageSummary.successCalls}</span> /{' '}
                    <span className="text-rose-300">{overview.usageSummary.errorCalls}</span>
                  </div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Avg Latency</div>
                  <div className="text-lg font-semibold text-white tabular-nums">{overview.usageSummary.avgLatencyMs} ms</div>
                </div>
                <div className="rounded-xl border border-white/10 bg-[#050C1D] p-3.5">
                  <div className="text-slate-400">Est. Tokens</div>
                  <div className="text-lg font-semibold text-white tabular-nums">{overview.usageSummary.estimatedTokens}</div>
                </div>
              </div>
              <div className="max-h-60 overflow-y-auto divide-y divide-white/5 rounded-xl border border-white/10 bg-[#050C1D]">
                {overview.usageSummary.recent.map((u) => (
                  <div key={u.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      {u.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                      )}
                      <span className="text-white font-medium truncate">{u.providerId}:{u.model}</span>
                      <span className="text-slate-400">({u.task})</span>
                    </div>
                    <span className="text-slate-300 tabular-nums shrink-0">{u.latencyMs} ms</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 15. Backup & Restore */}
          {section === 'backup' && (
            <div className="space-y-4 text-xs">
              <h2 className="text-base font-semibold text-white">Safe Backup &amp; Restore</h2>
              <p className="text-slate-400 leading-relaxed">
                Exports settings, task routing rules, memories, and knowledge metadata as JSON. API keys,
                encrypted vault blobs, password hashes, and session tokens are automatically excluded.
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => void handleDownloadBackup()}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Download Safe Backup
                </button>
                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-white/15 text-slate-200 hover:bg-white/5 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  Restore Backup JSON
                  <input
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleRestoreBackup(file);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
