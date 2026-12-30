import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { constantTimeEqual, redactSecrets, sha256Hex } from './security';
import {
  appendAuditLog,
  getStore,
  persistStore,
  type PersistedRemoteDevice,
  type PersistedRemoteTask,
  type PersistedSyncEvent,
  type PersistedSyncMessage,
} from './zeva-store';

/**
 * Persistent, authenticated Remote Device Relay store backed by lib/zeva-store.ts.
 *
 * Security model:
 * - Paired Windows PCs connect OUTBOUND via HTTPS using scoped Bearer tokens.
 * - Device tokens and short-lived pairing codes are stored ONLY as SHA-256 hashes.
 * - Browser routes MUST enforce Admin or unlocked Advance Mode auth.
 * - Supports pairing codes, token rotation, device revocation, live heartbeats,
 *   task timelines, Pause/Resume/Cancel, and secret-redacted sync streams.
 */

export type RemoteDeviceRecord = PersistedRemoteDevice;

export interface RemoteDevicePublic {
  id: string;
  name: string;
  platform: string;
  pairedAt: string;
  lastSeenAt: string;
  online: boolean;
  activeWindow: string;
  agentState: string;
  currentTask: string;
  revoked: boolean;
}

export type RemoteTaskStatus = PersistedRemoteTask['status'];
export type RemoteTaskEvent = PersistedRemoteTask['events'][number];
export type RemoteTaskRecord = PersistedRemoteTask;
export type SyncedConversationMessage = PersistedSyncMessage;
export type SyncedActivityEvent = PersistedSyncEvent;

export interface RemoteSyncSnapshot {
  devices: RemoteDevicePublic[];
  tasks: RemoteTaskRecord[];
  conversations: SyncedConversationMessage[];
  events: SyncedActivityEvent[];
  serverTime: string;
}

const ALLOWED_REMOTE_ACTIONS = new Set([
  'open_app',
  'paint_draw',
  'paint_draw_plan',
  'open_google_search',
  'save_document',
  'open_downloads_video',
  'open_official_url',
  'read_screen',
  'computer_use',
  'browser_workflow',
  'pause',
  'resume',
  'emergency_stop',
]);

const ALLOWED_RESULT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'image/png',
  'image/jpeg',
  'image/svg+xml',
]);

const ONLINE_TTL_MS = 45_000;
const PAIRING_CODE_TTL_MS = 10 * 60_000;
const MAX_SYNC_MESSAGES = 150;
const MAX_SYNC_EVENTS = 150;

const globalForEmitter = globalThis as unknown as { __zevaRelayBus?: EventEmitter };
export const relayEventBus = globalForEmitter.__zevaRelayBus ?? new EventEmitter();
relayEventBus.setMaxListeners(50);
globalForEmitter.__zevaRelayBus = relayEventBus;

function generateReadableCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i += 1) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}

export class RemoteRelayStore {
  createPairingCode(name: string, platform = 'Windows 10/11', actor = 'owner'): {
    pairingCode: string;
    expiresAt: string;
  } {
    const store = getStore();
    const now = Date.now();
    // Clean expired codes
    store.pairingCodes = store.pairingCodes.filter(
      (c) => !c.used && Date.parse(c.expiresAt) > now
    );
    const code = generateReadableCode();
    const expiresAt = new Date(now + PAIRING_CODE_TTL_MS).toISOString();
    store.pairingCodes.push({
      id: `pair_${crypto.randomBytes(4).toString('hex')}`,
      codeHash: sha256Hex(code),
      deviceName: (name || 'My Windows PC').trim().slice(0, 60),
      platform: (platform || 'Windows 10/11').trim().slice(0, 40),
      createdAt: new Date(now).toISOString(),
      expiresAt,
      used: false,
    });
    persistStore();
    appendAuditLog({
      actor,
      category: 'device',
      action: 'pairing_code_created',
      detail: `Generated 10-minute pairing code for "${name}".`,
    });
    return { pairingCode: code, expiresAt };
  }

  redeemPairingCode(code: string, deviceNameOverride?: string, platformOverride?: string): {
    ok: true;
    device: RemoteDevicePublic;
    deviceToken: string;
  } | { ok: false; error: string } {
    const clean = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== 6) {
      return { ok: false, error: 'Pairing code must be 6 characters.' };
    }
    const store = getStore();
    const hash = sha256Hex(clean);
    const now = Date.now();
    const match = store.pairingCodes.find(
      (c) => !c.used && Date.parse(c.expiresAt) > now && constantTimeEqual(c.codeHash, hash)
    );
    if (!match) {
      return { ok: false, error: 'Pairing code is invalid or expired.' };
    }
    match.used = true;
    const registered = this.registerDevice(
      deviceNameOverride || match.deviceName,
      platformOverride || match.platform,
      'pairing_code'
    );
    return { ok: true, ...registered };
  }

  registerDevice(name: string, platform = 'Windows 10/11', actor = 'owner'): {
    device: RemoteDevicePublic;
    deviceToken: string;
  } {
    const store = getStore();
    const cleanName = name.trim().slice(0, 60) || 'My Windows PC';
    const id = `dev_${crypto.randomBytes(6).toString('hex')}`;
    const deviceToken = `maia_${crypto.randomBytes(24).toString('base64url')}`;
    const now = new Date().toISOString();

    const record: RemoteDeviceRecord = {
      id,
      name: cleanName,
      platform: platform.trim().slice(0, 40) || 'Windows 10/11',
      tokenHash: sha256Hex(deviceToken),
      pairedAt: now,
      lastSeenAt: now,
      activeWindow: '',
      agentState: 'idle',
      currentTask: '',
      revoked: false,
    };
    store.devices.push(record);
    persistStore();
    appendAuditLog({
      actor,
      category: 'device',
      action: 'device_paired',
      detail: `Paired device "${record.name}" (${record.id}).`,
    });
    const pub = this.toPublic(record);
    relayEventBus.emit('update', { type: 'device', device: pub });
    return { device: pub, deviceToken };
  }

  rotateDeviceToken(deviceId: string, actor = 'owner'): {
    ok: true;
    device: RemoteDevicePublic;
    deviceToken: string;
  } | { ok: false; error: string } {
    const store = getStore();
    const dev = store.devices.find((d) => d.id === deviceId && !d.revoked);
    if (!dev) return { ok: false, error: 'Device not found or revoked.' };
    const newToken = `maia_${crypto.randomBytes(24).toString('base64url')}`;
    dev.tokenHash = sha256Hex(newToken);
    persistStore();
    appendAuditLog({
      actor,
      category: 'device',
      action: 'device_token_rotated',
      detail: `Rotated token for device "${dev.name}" (${dev.id}).`,
      severity: 'warning',
    });
    return { ok: true, device: this.toPublic(dev), deviceToken: newToken };
  }

  authenticateDevice(authHeader: string | null): RemoteDeviceRecord | null {
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length < 16) return null;
    const hash = sha256Hex(token);
    const store = getStore();
    for (const dev of store.devices) {
      if (!dev.revoked && constantTimeEqual(dev.tokenHash, hash)) {
        return dev;
      }
    }
    return null;
  }

  listDevices(): RemoteDevicePublic[] {
    return [...getStore().devices]
      .map((d) => this.toPublic(d))
      .sort((a, b) => b.pairedAt.localeCompare(a.pairedAt));
  }

  revokeDevice(deviceId: string, actor = 'owner'): boolean {
    const store = getStore();
    const dev = store.devices.find((d) => d.id === deviceId);
    if (!dev) return false;
    dev.revoked = true;
    dev.agentState = 'revoked';
    dev.currentTask = '';
    const now = new Date().toISOString();
    for (const task of store.tasks) {
      if (
        task.deviceId === deviceId &&
        (task.status === 'queued' || task.status === 'dispatched' || task.status === 'running' || task.status === 'paused')
      ) {
        task.status = 'cancelled';
        task.resultMessage = 'Device revoked by owner.';
        task.updatedAt = now;
        this.pushEvent(task, 'cancelled', 'Device revoked by owner.');
      }
    }
    persistStore();
    appendAuditLog({
      actor,
      category: 'device',
      action: 'device_revoked',
      detail: `Revoked device "${dev.name}" (${dev.id}) and cancelled pending tasks.`,
      severity: 'warning',
    });
    relayEventBus.emit('update', { type: 'device', device: this.toPublic(dev) });
    return true;
  }

  heartbeat(
    device: RemoteDeviceRecord,
    info: { activeWindow?: string; agentState?: string; currentTask?: string }
  ): RemoteDevicePublic {
    device.lastSeenAt = new Date().toISOString();
    if (typeof info.activeWindow === 'string') {
      device.activeWindow = info.activeWindow.slice(0, 140);
    }
    if (typeof info.agentState === 'string') {
      device.agentState = info.agentState.slice(0, 40);
    }
    if (typeof info.currentTask === 'string') {
      device.currentTask = info.currentTask.slice(0, 140);
    }
    persistStore();
    const pub = this.toPublic(device);
    relayEventBus.emit('update', { type: 'heartbeat', device: pub });
    return pub;
  }

  enqueueTask(input: {
    deviceId: string;
    actionType: string;
    payload: Record<string, unknown>;
    userText: string;
    actor?: string;
  }): { ok: true; task: RemoteTaskRecord } | { ok: false; error: string } {
    const store = getStore();
    const dev = store.devices.find((d) => d.id === input.deviceId);
    if (!dev || dev.revoked) {
      return { ok: false, error: 'Selected device is not paired or has been revoked.' };
    }
    if (!ALLOWED_REMOTE_ACTIONS.has(input.actionType)) {
      return { ok: false, error: `Action '${input.actionType}' is not allowed for remote relay.` };
    }

    const id = `task_${crypto.randomBytes(6).toString('hex')}`;
    const now = new Date().toISOString();
    const record: RemoteTaskRecord = {
      id,
      deviceId: dev.id,
      actionType: input.actionType,
      payload: input.payload,
      userText: redactSecrets(input.userText).slice(0, 300),
      requiresApproval: true,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      events: [{ at: now, status: 'queued', message: 'Task queued for paired Windows PC.' }],
    };
    store.tasks.unshift(record);
    if (store.tasks.length > 200) store.tasks.length = 200;
    persistStore();
    appendAuditLog({
      actor: input.actor || 'advance_user',
      category: 'device',
      action: `task_queued:${input.actionType}`,
      detail: `Queued "${record.userText.slice(0, 80)}" for ${dev.name}.`,
    });
    relayEventBus.emit('update', { type: 'task', task: record });
    return { ok: true, task: record };
  }

  private pushEvent(task: RemoteTaskRecord, status: RemoteTaskStatus, message: string) {
    const cleanMsg = redactSecrets(message).slice(0, 180);
    const last = task.events[task.events.length - 1];
    if (last && last.status === status && last.message === cleanMsg) return;
    task.events.push({ at: new Date().toISOString(), status, message: cleanMsg });
    if (task.events.length > 30) {
      task.events.splice(0, task.events.length - 30);
    }
  }

  pollTasksForDevice(device: RemoteDeviceRecord): {
    tasks: RemoteTaskRecord[];
    cancelIds: string[];
  } {
    const store = getStore();
    device.lastSeenAt = new Date().toISOString();
    const tasks: RemoteTaskRecord[] = [];
    const cancelIds: string[] = [];

    for (const task of store.tasks) {
      if (task.deviceId !== device.id) continue;
      if (task.status === 'queued') {
        task.status = 'dispatched';
        task.updatedAt = new Date().toISOString();
        this.pushEvent(task, 'dispatched', 'Sent to paired Windows companion.');
        tasks.push(task);
      } else if (task.status === 'cancelled') {
        cancelIds.push(task.id);
      }
    }
    persistStore();
    return { tasks, cancelIds };
  }

  listTasks(deviceId?: string): RemoteTaskRecord[] {
    return getStore()
      .tasks.filter((t) => (!deviceId ? true : t.deviceId === deviceId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 80);
  }

  cancelTask(taskId: string, actor = 'owner'): RemoteTaskRecord | null {
    const store = getStore();
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (task.status === 'completed' || task.status === 'failed') return task;
    task.status = 'cancelled';
    task.resultMessage = 'Cancelled from website.';
    task.updatedAt = new Date().toISOString();
    this.pushEvent(task, 'cancelled', 'Cancelled from website.');
    persistStore();
    appendAuditLog({
      actor,
      category: 'device',
      action: 'task_cancelled',
      detail: `Cancelled task ${taskId}.`,
    });
    relayEventBus.emit('update', { type: 'task', task });
    return task;
  }

  updateTaskControl(taskId: string, status: 'paused' | 'running' | 'cancelled', actor = 'owner'): RemoteTaskRecord | null {
    const store = getStore();
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task) return null;
    if (task.status === 'completed' || task.status === 'failed') return task;
    task.status = status;
    task.updatedAt = new Date().toISOString();
    this.pushEvent(task, status, `Task ${status} by ${actor}.`);
    persistStore();
    relayEventBus.emit('update', { type: 'task', task });
    return task;
  }

  reportTaskResult(
    device: RemoteDeviceRecord,
    taskId: string,
    body: {
      ok?: boolean;
      status?: string;
      message?: string;
      verifiedWindow?: string;
      resultFileName?: string;
      resultFileMime?: string;
      resultFileBase64?: string;
    }
  ): RemoteTaskRecord | null {
    const store = getStore();
    const task = store.tasks.find((t) => t.id === taskId);
    if (!task || task.deviceId !== device.id) return null;
    if (task.status === 'cancelled') return task;

    task.status =
      body.status === 'running'
        ? 'running'
        : body.status === 'paused'
        ? 'paused'
        : body.status === 'cancelled'
        ? 'cancelled'
        : body.ok
        ? 'completed'
        : 'failed';
    task.resultMessage = typeof body.message === 'string' ? redactSecrets(body.message).slice(0, 300) : '';
    task.verifiedWindow =
      typeof body.verifiedWindow === 'string' ? body.verifiedWindow.slice(0, 140) : undefined;
    if (task.status === 'running') {
      device.currentTask = task.userText.slice(0, 120);
    } else if (task.status === 'completed' || task.status === 'failed' || task.status === 'cancelled') {
      device.currentTask = '';
    }
    this.pushEvent(task, task.status, task.resultMessage || `Status updated to ${task.status}.`);
    if (
      typeof body.resultFileBase64 === 'string' &&
      body.resultFileBase64.length > 0 &&
      body.resultFileBase64.length <= 700_000 &&
      typeof body.resultFileMime === 'string' &&
      ALLOWED_RESULT_MIMES.has(body.resultFileMime)
    ) {
      task.resultFileName =
        typeof body.resultFileName === 'string'
          ? body.resultFileName.replace(/[^A-Za-z0-9._\- ]+/g, '_').slice(0, 80)
          : 'result';
      task.resultFileMime = body.resultFileMime;
      task.resultFileBase64 = body.resultFileBase64;
    }
    task.updatedAt = new Date().toISOString();
    persistStore();
    relayEventBus.emit('update', { type: 'task', task });
    return task;
  }

  private toPublic(d: RemoteDeviceRecord): RemoteDevicePublic {
    const lastMs = Date.parse(d.lastSeenAt) || 0;
    return {
      id: d.id,
      name: d.name,
      platform: d.platform,
      pairedAt: d.pairedAt,
      lastSeenAt: d.lastSeenAt,
      online: !d.revoked && Date.now() - lastMs < ONLINE_TTL_MS,
      activeWindow: d.activeWindow,
      agentState: d.agentState,
      currentTask: d.currentTask || '',
      revoked: d.revoked,
    };
  }
}

export function pushSyncedConversation(input: {
  deviceId: string;
  deviceName: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  source?: string;
}): SyncedConversationMessage {
  const store = getStore();
  const msg: SyncedConversationMessage = {
    id: `msg_${crypto.randomBytes(5).toString('hex')}`,
    deviceId: input.deviceId,
    deviceName: input.deviceName.slice(0, 60),
    role: input.role,
    text: redactSecrets(input.text).slice(0, 1200),
    source: (input.source || 'Windows Companion').slice(0, 40),
    at: new Date().toISOString(),
  };
  store.syncMessages.unshift(msg);
  if (store.syncMessages.length > MAX_SYNC_MESSAGES) {
    store.syncMessages.length = MAX_SYNC_MESSAGES;
  }
  persistStore();
  relayEventBus.emit('update', { type: 'conversation', message: msg });
  return msg;
}

export function pushSyncedEvent(input: {
  deviceId: string;
  deviceName: string;
  kind: SyncedActivityEvent['kind'];
  severity?: SyncedActivityEvent['severity'];
  title: string;
  detail?: string;
}): SyncedActivityEvent {
  const store = getStore();
  const evt: SyncedActivityEvent = {
    id: `evt_${crypto.randomBytes(5).toString('hex')}`,
    deviceId: input.deviceId,
    deviceName: input.deviceName.slice(0, 60),
    kind: input.kind,
    severity: input.severity || 'info',
    title: redactSecrets(input.title || 'Event').slice(0, 120),
    detail: redactSecrets(input.detail || '').slice(0, 500),
    at: new Date().toISOString(),
  };
  store.syncEvents.unshift(evt);
  if (store.syncEvents.length > MAX_SYNC_EVENTS) {
    store.syncEvents.length = MAX_SYNC_EVENTS;
  }
  persistStore();
  relayEventBus.emit('update', { type: 'event', event: evt });
  return evt;
}

export function getRemoteSyncSnapshot(store: RemoteRelayStore): RemoteSyncSnapshot {
  const data = getStore();
  return {
    devices: store.listDevices(),
    tasks: store.listTasks(),
    conversations: [...data.syncMessages],
    events: [...data.syncEvents],
    serverTime: new Date().toISOString(),
  };
}

export const remoteRelay = new RemoteRelayStore();
