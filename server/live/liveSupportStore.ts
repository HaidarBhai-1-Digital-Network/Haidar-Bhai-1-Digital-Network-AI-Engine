import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getDatabase } from '../db.ts';
import { getLiveKitCredentials, resolveActiveMediaProvider } from '../services/liveMedia.ts';
import type {
  LiveMediaProvider,
  LiveSessionAudioAttachment,
  LiveSessionEventRecord,
  LiveSessionFileRecord,
  LiveSessionMessageRecord,
  LiveSessionParticipantRecord,
  LiveSessionStatus,
  LiveSupportMode,
  LiveSupportSessionRecord,
  LiveSupportSettings,
  OfficerAvailabilityRecord,
  OfficerAvailabilityStatus,
  OwnerType,
  SupportStaffRole,
} from '../types.ts';

const db = getDatabase();

export const LIVE_TRANSFERS_DIR = path.resolve(process.cwd(), 'data', 'live-transfers');
if (!fs.existsSync(LIVE_TRANSFERS_DIR)) {
  fs.mkdirSync(LIVE_TRANSFERS_DIR, { recursive: true });
}

const LIVE_SETTINGS_KEY = 'live_support_settings';


function initLiveSupportSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS officer_availability (
      user_id TEXT PRIMARY KEY,
      status TEXT NOT NULL CHECK(status IN ('ONLINE', 'BUSY', 'AWAY', 'OFFLINE')) DEFAULT 'OFFLINE',
      max_concurrent_sessions INTEGER NOT NULL DEFAULT 1,
      active_sessions_count INTEGER NOT NULL DEFAULT 0,
      accepts_video INTEGER NOT NULL DEFAULT 1,
      accepts_remote_control INTEGER NOT NULL DEFAULT 1,
      last_heartbeat_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS live_support_sessions (
      id TEXT PRIMARY KEY,
      session_code TEXT NOT NULL UNIQUE,
      conversation_id TEXT,
      ticket_id TEXT,
      student_owner_type TEXT NOT NULL CHECK(student_owner_type IN ('user', 'guest')),
      student_owner_id TEXT NOT NULL,
      student_label TEXT NOT NULL,
      assigned_officer_id TEXT,
      assigned_officer_name TEXT,
      status TEXT NOT NULL CHECK(status IN ('REQUESTED', 'ASSIGNED', 'CONNECTING', 'ACTIVE', 'ENDED', 'CANCELLED', 'FAILED')) DEFAULT 'REQUESTED',
      requested_modes_json TEXT NOT NULL,
      active_modes_json TEXT NOT NULL,
      media_provider TEXT NOT NULL CHECK(media_provider IN ('livekit', 'webrtc')) DEFAULT 'webrtc',
      livekit_room_name TEXT NOT NULL,
      issue_summary TEXT NOT NULL DEFAULT '',
      ended_by_role TEXT,
      ended_reason TEXT,
      requested_at TEXT NOT NULL,
      assigned_at TEXT,
      started_at TEXT,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_live_sessions_status
      ON live_support_sessions(status, updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_live_sessions_student
      ON live_support_sessions(student_owner_type, student_owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS live_session_participants (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      participant_type TEXT NOT NULL CHECK(participant_type IN ('student', 'officer', 'admin_monitor', 'viewer_monitor')),
      actor_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      joined_at TEXT NOT NULL,
      left_at TEXT,
      is_connected INTEGER NOT NULL DEFAULT 1,
      FOREIGN KEY (session_id) REFERENCES live_support_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_participants_session
      ON live_session_participants(session_id, joined_at ASC);

    CREATE TABLE IF NOT EXISTS live_session_messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      sender_role TEXT NOT NULL CHECK(sender_role IN ('student', 'officer', 'admin', 'system')),
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message_type TEXT NOT NULL CHECK(message_type IN ('text', 'system', 'remote_event', 'file_notice')) DEFAULT 'text',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES live_support_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_messages_session
      ON live_session_messages(session_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS live_session_files (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      uploader_role TEXT NOT NULL CHECK(uploader_role IN ('student', 'officer', 'admin')),
      uploader_id TEXT NOT NULL,
      uploader_name TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      stored_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256_checksum TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      download_count INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES live_support_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_files_session
      ON live_session_files(session_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS live_remote_control_grants (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      requested_by_officer_id TEXT NOT NULL,
      requested_by_officer_name TEXT NOT NULL,
      remote_tool TEXT NOT NULL DEFAULT 'rustdesk',
      status TEXT NOT NULL CHECK(status IN ('NONE', 'REQUESTED', 'AUTHORIZED', 'ACTIVE', 'REVOKED', 'EXPIRED', 'DENIED')) DEFAULT 'REQUESTED',
      authorization_scope TEXT NOT NULL DEFAULT 'view_and_control',
      rustdesk_session_id_hint TEXT,
      one_time_code_hash TEXT,
      expires_at TEXT,
      authorized_at TEXT,
      revoked_at TEXT,
      revoked_by_role TEXT,
      revoke_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES live_support_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_remote_session
      ON live_remote_control_grants(session_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS live_session_events (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      event_type TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (session_id) REFERENCES live_support_sessions(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_live_events_session
      ON live_session_events(session_id, created_at DESC);
  `);
}

initLiveSupportSchema();

try {
  const cols = db.prepare(`PRAGMA table_info(live_session_messages)`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === 'audio_json')) {
    db.exec(`ALTER TABLE live_session_messages ADD COLUMN audio_json TEXT`);
  }
} catch {
  // Ignore if already migrated
}

export function sanitizeLiveAudioAttachment(raw: unknown): LiveSessionAudioAttachment | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const dataUrl = typeof obj.dataUrl === 'string' ? obj.dataUrl.trim() : '';
  if (!dataUrl.startsWith('data:audio/')) return null;
  const match =
    /^data:(audio\/(?:webm|ogg|mp4|mpeg|mp3|wav|aac|x-m4a|x-wav))(?:\s*;[^,]*)?;base64,([A-Za-z0-9+/=\s]+)$/i.exec(
      dataUrl
    );
  if (!match) return null;
  const base64Body = match[2].replace(/\s+/g, '');
  if (!base64Body || base64Body.length > 8_200_000) return null;
  const cleanMime = match[1].toLowerCase();
  const durationSec =
    typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec)
      ? Math.max(0, Math.min(600, Math.round(obj.durationSec)))
      : undefined;
  return {
    mimeType: cleanMime,
    dataUrl: `data:${cleanMime};base64,${base64Body}`,
    ...(durationSec !== undefined ? { durationSec } : {}),
  };
}

function parseModes(json: string | null | undefined, fallback: LiveSupportMode[] = []): LiveSupportMode[] {
  if (!json) return fallback;
  try {
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return fallback;
    return parsed.filter(
      (item): item is LiveSupportMode =>
        item === 'video' ||
        item === 'audio' ||
        item === 'screen_share' ||
        item === 'file_transfer'
    );
  } catch {
    return fallback;
  }
}

function mapSession(row: any): LiveSupportSessionRecord {
  return {
    id: row.id,
    sessionCode: row.session_code,
    conversationId: row.conversation_id || null,
    ticketId: row.ticket_id || null,
    studentOwnerType: row.student_owner_type as OwnerType,
    studentOwnerId: row.student_owner_id,
    studentLabel: row.student_label,
    assignedOfficerId: row.assigned_officer_id || null,
    assignedOfficerName: row.assigned_officer_name || null,
    status: row.status as LiveSessionStatus,
    requestedModes: parseModes(row.requested_modes_json, ['audio', 'video']),
    activeModes: parseModes(row.active_modes_json, []),
    mediaProvider: (row.media_provider === 'livekit' ? 'livekit' : 'webrtc') as LiveMediaProvider,
    livekitRoomName: row.livekit_room_name,
    issueSummary: row.issue_summary || '',
    endedByRole: row.ended_by_role || null,
    endedReason: row.ended_reason || null,
    requestedAt: row.requested_at,
    assignedAt: row.assigned_at || null,
    startedAt: row.started_at || null,
    endedAt: row.ended_at || null,
    durationSeconds: Number(row.duration_seconds || 0),
    updatedAt: row.updated_at,
  };
}

function mapParticipant(row: any): LiveSessionParticipantRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    participantType: row.participant_type,
    actorId: row.actor_id,
    displayName: row.display_name,
    joinedAt: row.joined_at,
    leftAt: row.left_at || null,
    isConnected: Boolean(row.is_connected),
  };
}

function mapMessage(row: any): LiveSessionMessageRecord {
  let audio: LiveSessionAudioAttachment | null = null;
  if (row.audio_json) {
    try {
      audio = JSON.parse(row.audio_json) as LiveSessionAudioAttachment;
    } catch {
      audio = null;
    }
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    senderRole: row.sender_role,
    senderId: row.sender_id,
    senderName: row.sender_name,
    messageType: row.message_type,
    content: row.content,
    audio,
    createdAt: row.created_at,
  };
}

function mapFile(row: any): LiveSessionFileRecord & { storedFilename: string } {
  return {
    id: row.id,
    sessionId: row.session_id,
    uploaderRole: row.uploader_role,
    uploaderId: row.uploader_id,
    uploaderName: row.uploader_name,
    originalFilename: row.original_filename,
    storedFilename: row.stored_filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes || 0),
    sha256Checksum: row.sha256_checksum,
    expiresAt: row.expires_at,
    downloadCount: Number(row.download_count || 0),
    revokedAt: row.revoked_at || null,
    createdAt: row.created_at,
  };
}

function mapEvent(row: any): LiveSessionEventRecord {
  return {
    id: row.id,
    sessionId: row.session_id,
    actorRole: row.actor_role,
    actorId: row.actor_id,
    actorName: row.actor_name,
    eventType: row.event_type,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

function generateSessionCode(): string {
  const num = crypto.randomInt(1000, 9999);
  const chars = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `LS-${num}-${chars}`;
}

export const liveSupportStore = {
  getSettings(): LiveSupportSettings {
    const row = db
      .prepare(`SELECT value, updated_at FROM system_settings WHERE key = ?`)
      .get(LIVE_SETTINGS_KEY) as { value: string; updated_at: string } | undefined;

    let saved: Partial<LiveSupportSettings> = {};
    if (row?.value) {
      try {
        saved = JSON.parse(row.value) as Partial<LiveSupportSettings>;
      } catch {
        saved = {};
      }
    }

    const lk = getLiveKitCredentials();
    const preferredProvider: LiveMediaProvider =
      saved.preferredMediaProvider === 'webrtc' ? 'webrtc' : resolveActiveMediaProvider();

    return {
      livekitConfigured: lk.configured,
      livekitUrl: lk.url,
      preferredMediaProvider: lk.configured ? preferredProvider : 'webrtc',
      maxFileSizeMb:
        typeof saved.maxFileSizeMb === 'number'
          ? Math.min(50, Math.max(1, Math.floor(saved.maxFileSizeMb)))
          : 25,
      fileExpiryMinutes:
        typeof saved.fileExpiryMinutes === 'number'
          ? Math.min(1440, Math.max(15, Math.floor(saved.fileExpiryMinutes)))
          : 120,
      allowGuestLiveSupport:
        typeof saved.allowGuestLiveSupport === 'boolean' ? saved.allowGuestLiveSupport : true,
      updatedAt: row?.updated_at || new Date().toISOString(),
    };
  },

  updateSettings(patch: Partial<LiveSupportSettings>): LiveSupportSettings {
    const current = this.getSettings();
    const now = new Date().toISOString();
    const next: Omit<LiveSupportSettings, 'livekitConfigured' | 'livekitUrl'> = {
      preferredMediaProvider:
        patch.preferredMediaProvider === 'livekit' || patch.preferredMediaProvider === 'webrtc'
          ? patch.preferredMediaProvider
          : current.preferredMediaProvider,
      maxFileSizeMb:
        typeof patch.maxFileSizeMb === 'number'
          ? Math.min(50, Math.max(1, Math.floor(patch.maxFileSizeMb)))
          : current.maxFileSizeMb,
      fileExpiryMinutes:
        typeof patch.fileExpiryMinutes === 'number'
          ? Math.min(1440, Math.max(15, Math.floor(patch.fileExpiryMinutes)))
          : current.fileExpiryMinutes,
      allowGuestLiveSupport:
        typeof patch.allowGuestLiveSupport === 'boolean'
          ? patch.allowGuestLiveSupport
          : current.allowGuestLiveSupport,
      updatedAt: now,
    };

    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(LIVE_SETTINGS_KEY, JSON.stringify(next), now);

    return this.getSettings();
  },

  getOfficerAvailability(userId: string): OfficerAvailabilityRecord | null {
    const row = db
      .prepare(
        `SELECT u.id as user_id, u.name as user_name, u.designation, u.role as user_role, u.support_role,
                oa.status, oa.max_concurrent_sessions, oa.active_sessions_count,
                oa.accepts_video, oa.last_heartbeat_at, oa.updated_at
         FROM users u
         LEFT JOIN officer_availability oa ON oa.user_id = u.id
         WHERE u.id = ? AND u.is_active = 1`
      )
      .get(userId) as any;

    if (!row) return null;
    const effectiveRole: SupportStaffRole =
      row.user_role === 'admin' ? 'super_admin' : (row.support_role as SupportStaffRole);
    const rawStatus = (row.status || 'OFFLINE') as OfficerAvailabilityStatus;
    const hbMs = row.last_heartbeat_at ? Date.parse(String(row.last_heartbeat_at)) : 0;
    const isStaleOnline =
      rawStatus === 'ONLINE' && (!Number.isFinite(hbMs) || Date.now() - hbMs > 3 * 60 * 1000);
    const effectiveStatus: OfficerAvailabilityStatus = isStaleOnline ? 'OFFLINE' : rawStatus;

    return {
      userId: row.user_id,
      userName: row.user_name,
      designation: row.designation || '',
      supportRole: effectiveRole,
      status: effectiveStatus,
      maxConcurrentSessions: Number(row.max_concurrent_sessions || 1),
      activeSessionsCount: this.countOfficerActiveSessions(row.user_id),
      acceptsVideo: row.accepts_video === undefined || row.accepts_video === null ? true : Boolean(row.accepts_video),
      lastHeartbeatAt: row.last_heartbeat_at || null,
      updatedAt: row.updated_at || new Date().toISOString(),
    };
  },

  countOfficerActiveSessions(officerId: string): number {
    const row = db
      .prepare(
        `SELECT COUNT(*) as c FROM live_support_sessions
         WHERE assigned_officer_id = ? AND status IN ('ASSIGNED', 'CONNECTING', 'ACTIVE')`
      )
      .get(officerId) as { c: number };
    return Number(row?.c || 0);
  },

  setOfficerAvailability(params: {
    userId: string;
    status: OfficerAvailabilityStatus;
    maxConcurrentSessions?: number;
    acceptsVideo?: boolean;
  }): OfficerAvailabilityRecord | null {
    const now = new Date().toISOString();
    const existing = this.getOfficerAvailability(params.userId);
    if (!existing) return null;

    const maxConcurrent =
      typeof params.maxConcurrentSessions === 'number'
        ? Math.min(5, Math.max(1, Math.floor(params.maxConcurrentSessions)))
        : existing.maxConcurrentSessions;
    const acceptsVideo =
      typeof params.acceptsVideo === 'boolean' ? (params.acceptsVideo ? 1 : 0) : existing.acceptsVideo ? 1 : 0;
    const activeCount = this.countOfficerActiveSessions(params.userId);

    db.prepare(
      `INSERT INTO officer_availability (
         user_id, status, max_concurrent_sessions, active_sessions_count,
         accepts_video, accepts_remote_control, last_heartbeat_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         status = excluded.status,
         max_concurrent_sessions = excluded.max_concurrent_sessions,
         active_sessions_count = excluded.active_sessions_count,
         accepts_video = excluded.accepts_video,
         last_heartbeat_at = excluded.last_heartbeat_at,
         updated_at = excluded.updated_at`
    ).run(
      params.userId,
      params.status,
      maxConcurrent,
      activeCount,
      acceptsVideo,
      now,
      now
    );

    return this.getOfficerAvailability(params.userId);
  },

  touchOfficerHeartbeat(userId: string): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE officer_availability SET last_heartbeat_at = ?, updated_at = ? WHERE user_id = ?`
    ).run(now, now, userId);
  },

  listOfficerAvailabilities(): OfficerAvailabilityRecord[] {
    const rows = db
      .prepare(
        `SELECT u.id as user_id, u.name as user_name, u.designation, u.role as user_role, u.support_role,
                oa.status, oa.max_concurrent_sessions, oa.active_sessions_count,
                oa.accepts_video, oa.last_heartbeat_at, oa.updated_at
         FROM users u
         LEFT JOIN officer_availability oa ON oa.user_id = u.id
         WHERE u.is_active = 1
           AND (u.role = 'admin' OR u.support_role IN ('super_admin', 'admin', 'support_officer'))
         ORDER BY CASE COALESCE(oa.status, 'OFFLINE')
           WHEN 'ONLINE' THEN 0
           WHEN 'BUSY' THEN 1
           WHEN 'AWAY' THEN 2
           ELSE 3
         END ASC, u.name ASC`
      )
      .all() as any[];

    const nowMs = Date.now();
    const statusOrder: Record<OfficerAvailabilityStatus, number> = {
      ONLINE: 0,
      BUSY: 1,
      AWAY: 2,
      OFFLINE: 3,
    };

    return rows
      .map((row) => {
        const rawStatus = (row.status || 'OFFLINE') as OfficerAvailabilityStatus;
        const hbMs = row.last_heartbeat_at ? Date.parse(String(row.last_heartbeat_at)) : 0;
        const isStaleOnline =
          rawStatus === 'ONLINE' && (!Number.isFinite(hbMs) || nowMs - hbMs > 3 * 60 * 1000);
        const effectiveStatus: OfficerAvailabilityStatus = isStaleOnline ? 'OFFLINE' : rawStatus;
        return {
          userId: row.user_id,
          userName: row.user_name,
          designation: row.designation || '',
          supportRole: row.user_role === 'admin' ? 'super_admin' : (row.support_role as SupportStaffRole),
          status: effectiveStatus,
          maxConcurrentSessions: Number(row.max_concurrent_sessions || 1),
          activeSessionsCount: this.countOfficerActiveSessions(row.user_id),
          acceptsVideo: row.accepts_video === undefined || row.accepts_video === null ? true : Boolean(row.accepts_video),
          lastHeartbeatAt: row.last_heartbeat_at || null,
          updatedAt: row.updated_at || new Date().toISOString(),
        };
      })
      .sort((a, b) => statusOrder[a.status] - statusOrder[b.status] || a.userName.localeCompare(b.userName));
  },

  getPublicAvailabilitySummary() {
    const officers = this.listOfficerAvailabilities();
    const settings = this.getSettings();
    const online = officers.filter((o) => o.status === 'ONLINE');
    const available = online.filter((o) => o.activeSessionsCount < o.maxConcurrentSessions);
    return {
      onlineOfficersCount: online.length,
      availableOfficersCount: available.length,
      acceptsVideo: online.some((o) => o.acceptsVideo) || available.length > 0,
      livekitConfigured: settings.livekitConfigured,
      mediaProvider: resolveActiveMediaProvider(settings.preferredMediaProvider),
      allowGuestLiveSupport: settings.allowGuestLiveSupport,
    };
  },

  createSession(params: {
    conversationId?: string | null;
    ticketId?: string | null;
    studentOwnerType: OwnerType;
    studentOwnerId: string;
    studentLabel: string;
    requestedModes: LiveSupportMode[];
    issueSummary: string;
  }): LiveSupportSessionRecord {
    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const sessionCode = generateSessionCode();
    const settings = this.getSettings();
    const mediaProvider = resolveActiveMediaProvider(settings.preferredMediaProvider);
    const livekitRoomName = `hb1-live-${id.slice(0, 12)}`;
    const requestedModes: LiveSupportMode[] =
      params.requestedModes.length > 0 ? params.requestedModes : ['audio', 'video'];

    db.prepare(
      `INSERT INTO live_support_sessions (
         id, session_code, conversation_id, ticket_id,
         student_owner_type, student_owner_id, student_label,
         status, requested_modes_json, active_modes_json,
         media_provider, livekit_room_name, issue_summary,
         requested_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'REQUESTED', ?, '[]', ?, ?, ?, ?, ?)`
    ).run(
      id,
      sessionCode,
      params.conversationId || null,
      params.ticketId || null,
      params.studentOwnerType,
      params.studentOwnerId,
      params.studentLabel,
      JSON.stringify(requestedModes),
      mediaProvider,
      livekitRoomName,
      params.issueSummary.trim().slice(0, 1200),
      now,
      now
    );

    const hasLiveCallMode = requestedModes.some(
      (m) => m === 'audio' || m === 'video' || m === 'screen_share'
    );

    this.addEvent({
      sessionId: id,
      actorRole: 'student',
      actorId: params.studentOwnerId,
      actorName: params.studentLabel,
      eventType: hasLiveCallMode ? 'session_requested' : 'chat_session_opened',
      summary: hasLiveCallMode
        ? `Student requested live support (${requestedModes.join(', ')})`
        : 'Student opened support chat / voice messaging',
    });

    if (hasLiveCallMode) {
      this.addMessage({
        sessionId: id,
        senderRole: 'system',
        senderId: 'system',
        senderName: 'Live Support System',
        messageType: 'system',
        content: `Live support session ${sessionCode} requested. Waiting for an available support officer.`,
      });
    }

    return this.getSessionById(id)!;
  },

  upgradeRequestedModes(sessionId: string, modesToAdd: LiveSupportMode[]): LiveSupportSessionRecord | null {
    const current = this.getSessionById(sessionId);
    if (!current || current.status === 'ENDED' || current.status === 'CANCELLED' || current.status === 'FAILED') {
      return current;
    }
    const merged = Array.from(new Set<LiveSupportMode>([...modesToAdd, ...current.requestedModes]));
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE live_support_sessions
       SET requested_modes_json = ?, updated_at = ?
       WHERE id = ?`
    ).run(JSON.stringify(merged), now, sessionId);
    return this.getSessionById(sessionId);
  },

  getSessionById(id: string): LiveSupportSessionRecord | null {
    const row = db.prepare(`SELECT * FROM live_support_sessions WHERE id = ?`).get(id);
    return row ? mapSession(row) : null;
  },

  listStudentSessions(ownerType: OwnerType, ownerId: string, limit = 25): LiveSupportSessionRecord[] {
    const rows = db
      .prepare(
        `SELECT * FROM live_support_sessions
         WHERE student_owner_type = ? AND student_owner_id = ?
         ORDER BY requested_at DESC
         LIMIT ?`
      )
      .all(ownerType, ownerId, Math.min(100, Math.max(1, limit)));
    return rows.map(mapSession);
  },

  getActiveStudentSession(ownerType: OwnerType, ownerId: string): LiveSupportSessionRecord | null {
    const row = db
      .prepare(
        `SELECT * FROM live_support_sessions
         WHERE student_owner_type = ? AND student_owner_id = ?
           AND status IN ('REQUESTED', 'ASSIGNED', 'CONNECTING', 'ACTIVE')
         ORDER BY requested_at DESC
         LIMIT 1`
      )
      .get(ownerType, ownerId);
    return row ? mapSession(row) : null;
  },

  listQueueSessions(): LiveSupportSessionRecord[] {
    const rows = db
      .prepare(
        `SELECT * FROM live_support_sessions
         WHERE status IN ('REQUESTED', 'ASSIGNED', 'CONNECTING', 'ACTIVE')
         ORDER BY CASE status
           WHEN 'REQUESTED' THEN 0
           WHEN 'ASSIGNED' THEN 1
           WHEN 'CONNECTING' THEN 2
           ELSE 3
         END ASC, requested_at ASC`
      )
      .all();
    return rows.map(mapSession);
  },

  listAdminSessions(params?: { statusFilter?: 'active' | 'history' | 'all'; limit?: number }): LiveSupportSessionRecord[] {
    const limit = Math.min(200, Math.max(1, params?.limit ?? 80));
    const filter = params?.statusFilter || 'all';
    const whereClause =
      filter === 'active'
        ? `WHERE status IN ('REQUESTED', 'ASSIGNED', 'CONNECTING', 'ACTIVE')`
        : filter === 'history'
          ? `WHERE status IN ('ENDED', 'CANCELLED', 'FAILED')`
          : '';
    const rows = db
      .prepare(
        `SELECT * FROM live_support_sessions
         ${whereClause}
         ORDER BY updated_at DESC, requested_at DESC
         LIMIT ?`
      )
      .all(limit);
    return rows.map(mapSession);
  },

  acceptSession(params: {
    sessionId: string;
    officerId: string;
    officerName: string;
  }): { ok: true; session: LiveSupportSessionRecord } | { ok: false; reason: string } {
    const tx = db.transaction(() => {
      const current = db
        .prepare(`SELECT * FROM live_support_sessions WHERE id = ?`)
        .get(params.sessionId) as any;
      if (!current) {
        return { ok: false as const, reason: 'Live support session not found.' };
      }
      if (current.status === 'ENDED' || current.status === 'CANCELLED' || current.status === 'FAILED') {
        return { ok: false as const, reason: 'This live support session has already closed.' };
      }
      if (
        current.assigned_officer_id &&
        current.assigned_officer_id !== params.officerId &&
        current.status !== 'REQUESTED'
      ) {
        return {
          ok: false as const,
          reason: `Session already claimed by ${current.assigned_officer_name || 'another officer'}.`,
        };
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE live_support_sessions
         SET status = CASE WHEN status = 'REQUESTED' THEN 'ASSIGNED' ELSE status END,
             assigned_officer_id = ?,
             assigned_officer_name = ?,
             assigned_at = COALESCE(assigned_at, ?),
             updated_at = ?
         WHERE id = ?`
      ).run(params.officerId, params.officerName, now, now, params.sessionId);

      // Update officer active count if officer user still exists
      const officerUserExists = db.prepare(`SELECT 1 FROM users WHERE id = ?`).get(params.officerId);
      if (officerUserExists) {
        const activeCount = this.countOfficerActiveSessions(params.officerId);
        db.prepare(
          `INSERT INTO officer_availability (user_id, status, max_concurrent_sessions, active_sessions_count, last_heartbeat_at, updated_at)
           VALUES (?, 'ONLINE', 1, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET active_sessions_count = excluded.active_sessions_count, updated_at = excluded.updated_at`
        ).run(params.officerId, activeCount, now, now);
      }

      this.addEvent({
        sessionId: params.sessionId,
        actorRole: 'officer',
        actorId: params.officerId,
        actorName: params.officerName,
        eventType: 'officer_assigned',
        summary: `${params.officerName} accepted the live support session`,
      });

      this.addMessage({
        sessionId: params.sessionId,
        senderRole: 'system',
        senderId: 'system',
        senderName: 'Live Support System',
        messageType: 'system',
        content: `${params.officerName} joined as your support officer.`,
      });

      return { ok: true as const, session: this.getSessionById(params.sessionId)! };
    });

    return tx();
  },

  markSessionConnectingOrActive(params: {
    sessionId: string;
    status: 'CONNECTING' | 'ACTIVE';
    activeModes?: LiveSupportMode[];
  }): LiveSupportSessionRecord | null {
    const current = this.getSessionById(params.sessionId);
    if (!current || current.status === 'ENDED' || current.status === 'CANCELLED') return current;

    const now = new Date().toISOString();
    const nextModes = params.activeModes ?? current.activeModes;
    const nextStatus: LiveSessionStatus =
      current.status === 'ACTIVE' && params.status === 'CONNECTING' ? 'ACTIVE' : params.status;

    db.prepare(
      `UPDATE live_support_sessions
       SET status = ?,
           started_at = CASE WHEN ? = 'ACTIVE' THEN COALESCE(started_at, ?) ELSE started_at END,
           active_modes_json = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(nextStatus, nextStatus, now, JSON.stringify(nextModes), now, params.sessionId);

    return this.getSessionById(params.sessionId);
  },

  updateActiveModes(sessionId: string, activeModes: LiveSupportMode[]): LiveSupportSessionRecord | null {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE live_support_sessions SET active_modes_json = ?, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(activeModes), now, sessionId);
    return this.getSessionById(sessionId);
  },

  endSession(params: {
    sessionId: string;
    endedByRole: string;
    actorId: string;
    actorName: string;
    reason?: string;
    cancelIfRequested?: boolean;
  }): LiveSupportSessionRecord | null {
    const current = this.getSessionById(params.sessionId);
    if (!current) return null;
    if (current.status === 'ENDED' || current.status === 'CANCELLED' || current.status === 'FAILED') {
      return current;
    }

    const now = new Date().toISOString();
    const nextStatus: LiveSessionStatus =
      params.cancelIfRequested && current.status === 'REQUESTED' ? 'CANCELLED' : 'ENDED';
    const startTs = current.startedAt ? new Date(current.startedAt).getTime() : 0;
    const durationSeconds =
      startTs > 0 ? Math.max(0, Math.round((Date.now() - startTs) / 1000)) : 0;

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE live_support_sessions
         SET status = ?,
             ended_by_role = ?,
             ended_reason = ?,
             ended_at = ?,
             duration_seconds = ?,
             active_modes_json = '[]',
             updated_at = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        params.endedByRole,
        params.reason || (nextStatus === 'CANCELLED' ? 'Cancelled before pickup' : 'Session ended'),
        now,
        durationSeconds,
        now,
        params.sessionId
      );

      db.prepare(
        `UPDATE live_session_participants
         SET is_connected = 0, left_at = COALESCE(left_at, ?)
         WHERE session_id = ? AND is_connected = 1`
      ).run(now, params.sessionId);

      if (current.assignedOfficerId) {
        const activeCount = this.countOfficerActiveSessions(current.assignedOfficerId);
        db.prepare(
          `UPDATE officer_availability SET active_sessions_count = ?, updated_at = ? WHERE user_id = ?`
        ).run(activeCount, now, current.assignedOfficerId);
      }

      this.addEvent({
        sessionId: params.sessionId,
        actorRole: params.endedByRole,
        actorId: params.actorId,
        actorName: params.actorName,
        eventType: nextStatus === 'CANCELLED' ? 'session_cancelled' : 'session_ended',
        summary: `${params.actorName} (${params.endedByRole}) ${nextStatus === 'CANCELLED' ? 'cancelled' : 'ended'} the session`,
      });

      this.addMessage({
        sessionId: params.sessionId,
        senderRole: 'system',
        senderId: 'system',
        senderName: 'Live Support System',
        messageType: 'system',
        content:
          nextStatus === 'CANCELLED'
            ? 'Live support request was cancelled.'
            : `Live support session ended by ${params.actorName}.`,
      });
    });

    tx();
    return this.getSessionById(params.sessionId);
  },

  deleteSession(sessionId: string): LiveSupportSessionRecord | null {
    const existing = this.getSessionById(sessionId);
    if (!existing) return null;

    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM live_session_events WHERE session_id = ?`).run(sessionId);
      db.prepare(`DELETE FROM live_remote_control_grants WHERE session_id = ?`).run(sessionId);
      db.prepare(`DELETE FROM live_session_files WHERE session_id = ?`).run(sessionId);
      db.prepare(`DELETE FROM live_session_messages WHERE session_id = ?`).run(sessionId);
      db.prepare(`DELETE FROM live_session_participants WHERE session_id = ?`).run(sessionId);
      db.prepare(`DELETE FROM live_support_sessions WHERE id = ?`).run(sessionId);

      if (existing.assignedOfficerId) {
        const now = new Date().toISOString();
        const activeCount = this.countOfficerActiveSessions(existing.assignedOfficerId);
        db.prepare(
          `UPDATE officer_availability SET active_sessions_count = ?, updated_at = ? WHERE user_id = ?`
        ).run(activeCount, now, existing.assignedOfficerId);
      }
    });
    tx();

    const sessionDir = path.join(LIVE_TRANSFERS_DIR, sessionId);
    try {
      if (fs.existsSync(sessionDir)) {
        fs.rmSync(sessionDir, { recursive: true, force: true });
      }
    } catch {
      // Non-critical filesystem cleanup failure
    }

    return existing;
  },

  upsertParticipant(params: {
    sessionId: string;
    participantType: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
    actorId: string;
    displayName: string;
    isConnected: boolean;
  }): LiveSessionParticipantRecord | null {
    const sessionExists = db
      .prepare(`SELECT 1 FROM live_support_sessions WHERE id = ?`)
      .get(params.sessionId);
    if (!sessionExists) {
      return null;
    }

    const now = new Date().toISOString();
    const existing = db
      .prepare(
        `SELECT * FROM live_session_participants
         WHERE session_id = ? AND participant_type = ? AND actor_id = ?`
      )
      .get(params.sessionId, params.participantType, params.actorId) as any;

    if (existing) {
      db.prepare(
        `UPDATE live_session_participants
         SET display_name = ?,
             is_connected = ?,
             left_at = CASE WHEN ? = 1 THEN NULL ELSE ? END
         WHERE id = ?`
      ).run(
        params.displayName,
        params.isConnected ? 1 : 0,
        params.isConnected ? 1 : 0,
        now,
        existing.id
      );
      return mapParticipant(
        db.prepare(`SELECT * FROM live_session_participants WHERE id = ?`).get(existing.id)
      );
    }

    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO live_session_participants (
         id, session_id, participant_type, actor_id, display_name, joined_at, left_at, is_connected
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.sessionId,
      params.participantType,
      params.actorId,
      params.displayName,
      now,
      params.isConnected ? null : now,
      params.isConnected ? 1 : 0
    );
    return mapParticipant(db.prepare(`SELECT * FROM live_session_participants WHERE id = ?`).get(id));
  },

  listParticipants(sessionId: string): LiveSessionParticipantRecord[] {
    return db
      .prepare(`SELECT * FROM live_session_participants WHERE session_id = ? ORDER BY joined_at ASC`)
      .all(sessionId)
      .map(mapParticipant);
  },

  addMessage(params: {
    sessionId: string;
    senderRole: 'student' | 'officer' | 'admin' | 'system';
    senderId: string;
    senderName: string;
    messageType?: 'text' | 'system' | 'remote_event' | 'file_notice';
    content: string;
    audio?: LiveSessionAudioAttachment | null;
  }): LiveSessionMessageRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const type = params.messageType || 'text';
    const audioJson = params.audio ? JSON.stringify(params.audio) : null;
    db.prepare(
      `INSERT INTO live_session_messages (
         id, session_id, sender_role, sender_id, sender_name, message_type, content, audio_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.sessionId,
      params.senderRole,
      params.senderId,
      params.senderName,
      type,
      params.content,
      audioJson,
      now
    );
    if (params.senderRole === 'student' || params.senderRole === 'officer' || params.senderRole === 'admin') {
      const nextSummary =
        params.senderRole === 'student'
          ? (params.content.trim() || (params.audio ? 'শিক্ষার্থী একটি ভয়েস মেসেজ পাঠিয়েছেন।' : '')).slice(0, 1200)
          : '';
      if (nextSummary) {
        db.prepare(
          `UPDATE live_support_sessions
           SET updated_at = ?,
               issue_summary = CASE
                 WHEN issue_summary IN ('', 'Live Student Support Request') THEN ?
                 ELSE issue_summary
               END
           WHERE id = ?`
        ).run(now, nextSummary, params.sessionId);
      } else {
        db.prepare(`UPDATE live_support_sessions SET updated_at = ? WHERE id = ?`).run(
          now,
          params.sessionId
        );
      }
    }
    return mapMessage(db.prepare(`SELECT * FROM live_session_messages WHERE id = ?`).get(id));
  },

  listMessages(sessionId: string, limit = 200): LiveSessionMessageRecord[] {
    return db
      .prepare(
        `SELECT * FROM live_session_messages
         WHERE session_id = ?
         ORDER BY created_at ASC
         LIMIT ?`
      )
      .all(sessionId, Math.min(500, Math.max(1, limit)))
      .map(mapMessage);
  },

  addFileRecord(params: {
    sessionId: string;
    uploaderRole: 'student' | 'officer' | 'admin';
    uploaderId: string;
    uploaderName: string;
    originalFilename: string;
    storedFilename: string;
    mimeType: string;
    sizeBytes: number;
    sha256Checksum: string;
    expiresAt: string;
  }): LiveSessionFileRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO live_session_files (
         id, session_id, uploader_role, uploader_id, uploader_name,
         original_filename, stored_filename, mime_type, size_bytes,
         sha256_checksum, expires_at, download_count, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      params.sessionId,
      params.uploaderRole,
      params.uploaderId,
      params.uploaderName,
      params.originalFilename,
      params.storedFilename,
      params.mimeType,
      params.sizeBytes,
      params.sha256Checksum,
      params.expiresAt,
      now
    );

    const file = mapFile(db.prepare(`SELECT * FROM live_session_files WHERE id = ?`).get(id));
    if (params.uploaderRole === 'student') {
      const fileSummary = `ফাইল/ছবি পাঠিয়েছেন: ${params.originalFilename}`.slice(0, 1200);
      db.prepare(
        `UPDATE live_support_sessions
         SET updated_at = ?,
             issue_summary = CASE
               WHEN issue_summary IN ('', 'Live Student Support Request') THEN ?
               ELSE issue_summary
             END
         WHERE id = ?`
      ).run(now, fileSummary, params.sessionId);
    } else {
      db.prepare(`UPDATE live_support_sessions SET updated_at = ? WHERE id = ?`).run(
        now,
        params.sessionId
      );
    }
    this.addEvent({
      sessionId: params.sessionId,
      actorRole: params.uploaderRole,
      actorId: params.uploaderId,
      actorName: params.uploaderName,
      eventType: 'file_uploaded',
      summary: `Shared file "${params.originalFilename}" (${Math.round(params.sizeBytes / 1024)} KB)`,
    });
    this.addMessage({
      sessionId: params.sessionId,
      senderRole: params.uploaderRole,
      senderId: params.uploaderId,
      senderName: params.uploaderName,
      messageType: 'file_notice',
      content: `${params.uploaderName} shared file: ${params.originalFilename}`,
    });
    const { storedFilename: _omit, ...publicFile } = file;
    return publicFile;
  },

  getFileById(fileId: string): (LiveSessionFileRecord & { storedFilename: string }) | null {
    const row = db.prepare(`SELECT * FROM live_session_files WHERE id = ?`).get(fileId);
    return row ? mapFile(row) : null;
  },

  listFiles(sessionId: string): LiveSessionFileRecord[] {
    return db
      .prepare(`SELECT * FROM live_session_files WHERE session_id = ? ORDER BY created_at DESC`)
      .all(sessionId)
      .map((row) => {
        const { storedFilename: _omit, ...publicFile } = mapFile(row);
        return publicFile;
      });
  },

  incrementFileDownloadCount(fileId: string): void {
    db.prepare(`UPDATE live_session_files SET download_count = download_count + 1 WHERE id = ?`).run(
      fileId
    );
  },

  revokeFile(fileId: string, actorRole: string, actorId: string, actorName: string): LiveSessionFileRecord | null {
    const existing = this.getFileById(fileId);
    if (!existing) return null;
    const now = new Date().toISOString();
    db.prepare(`UPDATE live_session_files SET revoked_at = ? WHERE id = ?`).run(now, fileId);
    const filePath = path.join(LIVE_TRANSFERS_DIR, existing.sessionId, existing.storedFilename);
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch {
      // Ignore file unlink failure
    }
    this.addEvent({
      sessionId: existing.sessionId,
      actorRole,
      actorId,
      actorName,
      eventType: 'file_revoked',
      summary: `Revoked shared file "${existing.originalFilename}"`,
    });
    const updated = this.getFileById(fileId)!;
    const { storedFilename: _omit, ...publicFile } = updated;
    return publicFile;
  },

  addEvent(params: {
    sessionId: string;
    actorRole: string;
    actorId: string;
    actorName: string;
    eventType: string;
    summary: string;
  }): LiveSessionEventRecord | null {
    const sessionExists = db
      .prepare(`SELECT 1 FROM live_support_sessions WHERE id = ?`)
      .get(params.sessionId);
    if (!sessionExists) {
      return null;
    }
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO live_session_events (
         id, session_id, actor_role, actor_id, actor_name, event_type, summary, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.sessionId,
      params.actorRole,
      params.actorId,
      params.actorName,
      params.eventType,
      params.summary,
      now
    );
    return mapEvent(db.prepare(`SELECT * FROM live_session_events WHERE id = ?`).get(id));
  },

  listEvents(sessionId: string, limit = 100): LiveSessionEventRecord[] {
    return db
      .prepare(
        `SELECT * FROM live_session_events
         WHERE session_id = ?
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(sessionId, Math.min(300, Math.max(1, limit)))
      .map(mapEvent);
  },

  getSessionHydratedDetail(sessionId: string) {
    const session = this.getSessionById(sessionId);
    if (!session) return null;
    return {
      session,
      participants: this.listParticipants(sessionId),
      messages: this.listMessages(sessionId),
      files: this.listFiles(sessionId),
      events: this.listEvents(sessionId),
    };
  },
};
