import crypto from 'node:crypto';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { storage } from '../db.ts';
import {
  GUEST_COOKIE_NAME,
  hashSessionToken,
  isPendingOrRejectedPaidStudent,
  USER_COOKIE_NAME,
  verifySignedGuestId,
} from '../security.ts';
import { redactSensitiveText } from '../services/supportEscalation.ts';
import type {
  AdminLobbyActivityEvent,
  AdminStudentActivityKind,
  LiveSupportMode,
  LiveSupportSessionRecord,
  OwnerType,
  PublicUser,
  StudentIncomingCallEvent,
} from '../types.ts';
import { liveSupportStore, sanitizeLiveAudioAttachment } from './liveSupportStore.ts';

function parseRawCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
  }
  return out;
}

export type LiveSocketRole = 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';

interface LiveAuthContext {
  authorized: boolean;
  ownerType: OwnerType;
  subjectId: string;
  guestId?: string | null;
  user: PublicUser | null;
  mode: 'staff-lobby' | 'student-lobby' | 'session';
  sessionId?: string;
  role?: LiveSocketRole;
  displayName: string;
}

interface ConnectedPeer {
  ws: WebSocket;
  peerId: string;
  role: LiveSocketRole;
  subjectId: string;
  displayName: string;
  sessionId: string;
}

interface StaffLobbySocket {
  ws: WebSocket;
  userId: string;
  userName: string;
}

interface StudentLobbySocket {
  ws: WebSocket;
  ownerType: OwnerType;
  subjectId: string;
  guestId?: string | null;
  displayName: string;
}

interface PendingStudentCall {
  event: StudentIncomingCallEvent;
  timer: NodeJS.Timeout;
}

const sessionRooms = new Map<string, Map<string, ConnectedPeer>>();
const staffLobby = new Map<string, StaffLobbySocket>();
const studentLobby = new Map<string, StudentLobbySocket>();
const pendingStudentCalls = new Map<string, PendingStudentCall>();

function studentKey(ownerType: OwnerType, ownerId: string): string {
  return `${ownerType}:${ownerId}`;
}


function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

export function broadcastToSession(
  sessionId: string,
  payload: unknown,
  options?: { excludePeerId?: string; onlyRoles?: LiveSocketRole[] }
) {
  const room = sessionRooms.get(sessionId);
  if (!room) return;
  for (const peer of room.values()) {
    if (options?.excludePeerId && peer.peerId === options.excludePeerId) continue;
    if (options?.onlyRoles && !options.onlyRoles.includes(peer.role)) continue;
    sendJson(peer.ws, payload);
  }
}

export function broadcastToStaffLobby(payload: unknown) {
  for (const staff of staffLobby.values()) {
    sendJson(staff.ws, payload);
  }
}

export function broadcastCatalogUpdated(
  kind:
    | 'courses'
    | 'software'
    | 'software_store'
    | 'knowledge'
    | 'company_profile'
    | 'website_sync'
    | 'paid_verification'
) {
  const payload = {
    type: 'catalog:updated',
    kind,
    updatedAt: new Date().toISOString(),
  };
  for (const st of studentLobby.values()) {
    sendJson(st.ws, payload);
  }
  broadcastToStaffLobby(payload);
}

export function emitAdminStudentActivity(params: {
  activityKind: AdminStudentActivityKind;
  isCall: boolean;
  sessionId?: string | null;
  conversationId?: string | null;
  sessionCode?: string | null;
  targetTab?: 'desk' | 'verified_students' | 'software_store' | 'users' | null;
  studentLabel: string;
  previewText: string;
}): AdminLobbyActivityEvent {
  const event: AdminLobbyActivityEvent = {
    type: 'lobby:student_activity',
    activityId: crypto.randomUUID(),
    activityKind: params.activityKind,
    isCall: params.isCall,
    sessionId: params.sessionId ?? null,
    conversationId: params.conversationId ?? null,
    sessionCode: params.sessionCode ?? null,
    targetTab: params.targetTab ?? null,
    studentLabel: params.studentLabel || 'Student',
    previewText: params.previewText.slice(0, 140),
    createdAt: new Date().toISOString(),
  };
  broadcastToStaffLobby(event);
  return event;
}

export function broadcastPendingRequestsUpdated(): {
  pendingPaidRequestsCount: number;
  pendingStoreOrdersCount: number;
} {
  const pendingPaidRequestsCount = storage.countPendingPaidVerificationRequests();
  const pendingStoreOrdersCount = storage.countPendingSoftwareStoreOrders();
  broadcastToStaffLobby({
    type: 'lobby:pending_requests_updated',
    pendingPaidRequestsCount,
    pendingStoreOrdersCount,
    updatedAt: new Date().toISOString(),
  });
  return { pendingPaidRequestsCount, pendingStoreOrdersCount };
}

export function hasActiveStaffLobbyConnection(userId: string): boolean {
  for (const staff of staffLobby.values()) {
    if (staff.userId === userId && staff.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

function matchesStudentSocket(
  st: StudentLobbySocket,
  ownerType: OwnerType,
  ownerId: string
): boolean {
  if (st.ownerType === ownerType && st.subjectId === ownerId) return true;
  if (ownerType === 'guest' && st.guestId && st.guestId === ownerId) return true;
  return false;
}

export function isStudentOnlineInLobby(ownerType: OwnerType, ownerId: string): boolean {
  for (const st of studentLobby.values()) {
    if (matchesStudentSocket(st, ownerType, ownerId) && st.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

export function hasConnectedOfficerInSession(sessionId: string): boolean {
  const room = sessionRooms.get(sessionId);
  if (!room) return false;
  for (const peer of room.values()) {
    if (peer.role === 'officer' && peer.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

export function hasConnectedStudentInSession(sessionId: string): boolean {
  const room = sessionRooms.get(sessionId);
  if (!room) return false;
  for (const peer of room.values()) {
    if (peer.role === 'student' && peer.ws.readyState === WebSocket.OPEN) {
      return true;
    }
  }
  return false;
}

export function clearStudentIncomingCall(
  ownerType: OwnerType,
  ownerId: string,
  sessionId?: string,
  reason?: string
): void {
  const key = studentKey(ownerType, ownerId);
  const existing = pendingStudentCalls.get(key);
  if (existing && (!sessionId || existing.event.session.id === sessionId)) {
    clearTimeout(existing.timer);
    pendingStudentCalls.delete(key);
  }
  for (const st of studentLobby.values()) {
    if (matchesStudentSocket(st, ownerType, ownerId)) {
      sendJson(st.ws, {
        type: 'student:call_cancelled',
        sessionId: sessionId || existing?.event.session.id || null,
        reason: reason || 'Call cancelled',
      });
    }
  }
}

export function emitStudentIncomingCall(params: {
  ownerType: OwnerType;
  ownerId: string;
  session: LiveSupportSessionRecord;
  callKind: 'audio_call' | 'video_call' | 'screen_share';
  callerName: string;
}): StudentIncomingCallEvent {
  const key = studentKey(params.ownerType, params.ownerId);
  const prev = pendingStudentCalls.get(key);
  if (prev) {
    clearTimeout(prev.timer);
    pendingStudentCalls.delete(key);
  }

  const event: StudentIncomingCallEvent = {
    type: 'student:incoming_call',
    callId: crypto.randomUUID(),
    callKind: params.callKind,
    session: params.session,
    callerName: params.callerName || 'Support Officer',
    createdAt: new Date().toISOString(),
  };

  const timer = setTimeout(() => {
    const curr = pendingStudentCalls.get(key);
    if (curr && curr.event.callId === event.callId) {
      pendingStudentCalls.delete(key);
    }
  }, 65000);

  pendingStudentCalls.set(key, { event, timer });

  for (const st of studentLobby.values()) {
    if (matchesStudentSocket(st, params.ownerType, params.ownerId)) {
      sendJson(st.ws, event);
    }
  }

  return event;
}

export function emitStudentAdminSignal(params: {
  ownerType: OwnerType;
  ownerId: string;
  signalKind: 'text_message' | 'voice_message' | 'file_share';
  sessionId?: string | null;
  conversationId?: string | null;
  senderName: string;
  previewText: string;
}): void {
  const payload = {
    type: 'student:admin_signal',
    signalId: crypto.randomUUID(),
    signalKind: params.signalKind,
    sessionId: params.sessionId ?? null,
    conversationId: params.conversationId ?? null,
    senderName: params.senderName || 'Support Officer',
    previewText: params.previewText.slice(0, 140),
    createdAt: new Date().toISOString(),
  };
  for (const st of studentLobby.values()) {
    if (matchesStudentSocket(st, params.ownerType, params.ownerId)) {
      sendJson(st.ws, payload);
    }
  }
}

export function broadcastSessionSnapshot(sessionId: string) {
  const detail = liveSupportStore.getSessionHydratedDetail(sessionId);
  if (!detail) return;
  broadcastToSession(sessionId, {
    type: 'session:snapshot',
    ...detail,
  });
}

function isStaffResponderUser(user: PublicUser | null): boolean {
  return Boolean(
    user &&
      user.isActive &&
      (user.role === 'admin' ||
        user.supportRole === 'super_admin' ||
        user.supportRole === 'admin' ||
        user.supportRole === 'support_officer')
  );
}

function isStaffViewerUser(user: PublicUser | null): boolean {
  return Boolean(
    user &&
      user.isActive &&
      (user.role === 'admin' ||
        user.supportRole === 'super_admin' ||
        user.supportRole === 'admin' ||
        user.supportRole === 'support_officer' ||
        user.supportRole === 'viewer')
  );
}

function safeParseUpgradeUrl(req: IncomingMessage): URL | null {
  try {
    const rawHost = (req.headers.host || 'localhost').trim();
    const safeHost = /^[a-zA-Z0-9.-]+(:\d+)?$/.test(rawHost) ? rawHost : 'localhost';
    return new URL(req.url || '/', `http://${safeHost}`);
  } catch {
    return null;
  }
}

function authenticateUpgradeRequest(req: IncomingMessage): LiveAuthContext {
  const url = safeParseUpgradeUrl(req);
  if (!url) {
    return {
      authorized: false,
      ownerType: 'guest',
      subjectId: '',
      guestId: null,
      user: null,
      mode: 'session',
      displayName: '',
    };
  }
  const cookies = parseRawCookieHeader(req.headers.cookie);
  const rawMode = url.searchParams.get('mode');
  const modeParam: 'staff-lobby' | 'student-lobby' | 'session' =
    rawMode === 'staff-lobby'
      ? 'staff-lobby'
      : rawMode === 'student-lobby'
        ? 'student-lobby'
        : 'session';
  const sessionId = url.searchParams.get('sessionId')?.trim() || undefined;
  const monitorRequested = url.searchParams.get('monitor') === '1';
  const asParam = url.searchParams.get('as');

  let user: PublicUser | null = null;
  let ownerType: OwnerType = 'guest';
  let subjectId = '';

  const sessionToken = url.searchParams.get('sessionToken') || cookies[USER_COOKIE_NAME] || '';
  if (sessionToken) {
    const found = storage.findSessionUser(hashSessionToken(sessionToken));
    if (found) {
      if (!found.isActive || isPendingOrRejectedPaidStudent(found)) {
        return {
          authorized: false,
          ownerType: 'user',
          subjectId: '',
          guestId: null,
          user: null,
          mode: modeParam,
          displayName: '',
        };
      }
      user = found;
      ownerType = 'user';
      subjectId = found.id;
    }
  }

  const guestToken = url.searchParams.get('guestToken') || cookies[GUEST_COOKIE_NAME] || '';
  const verifiedGuestId = guestToken ? verifySignedGuestId(guestToken) : null;

  if (!user && verifiedGuestId) {
    ownerType = 'guest';
    subjectId = verifiedGuestId;
  }

  if (!subjectId) {
    return {
      authorized: false,
      ownerType: 'guest',
      subjectId: '',
      guestId: null,
      user: null,
      mode: modeParam,
      displayName: '',
    };
  }

  if (modeParam === 'student-lobby') {
    return {
      authorized: true,
      ownerType,
      subjectId,
      guestId: verifiedGuestId,
      user,
      mode: 'student-lobby',
      displayName: user?.name || `Guest Student (${subjectId.slice(0, 6)})`,
    };
  }

  if (modeParam === 'staff-lobby') {
    if (!isStaffViewerUser(user)) {
      return {
        authorized: false,
        ownerType,
        subjectId,
        guestId: verifiedGuestId,
        user,
        mode: 'staff-lobby',
        displayName: '',
      };
    }
    return {
      authorized: true,
      ownerType,
      subjectId,
      guestId: verifiedGuestId,
      user,
      mode: 'staff-lobby',
      displayName: user!.name,
    };
  }

  if (!sessionId) {
    return {
      authorized: false,
      ownerType,
      subjectId,
      guestId: verifiedGuestId,
      user,
      mode: 'session',
      displayName: '',
    };
  }

  const session = liveSupportStore.getSessionById(sessionId);
  if (!session) {
    return {
      authorized: false,
      ownerType,
      subjectId,
      guestId: verifiedGuestId,
      user,
      mode: 'session',
      displayName: '',
    };
  }

  const isStudentOwner =
    session.studentOwnerType === ownerType && session.studentOwnerId === subjectId;
  const isGuestOwner =
    session.studentOwnerType === 'guest' &&
    Boolean(verifiedGuestId) &&
    session.studentOwnerId === verifiedGuestId;

  if ((isStudentOwner || isGuestOwner) && !monitorRequested && asParam !== 'officer') {
    const actorId = isGuestOwner && !isStudentOwner ? verifiedGuestId! : subjectId;
    return {
      authorized: true,
      ownerType: isGuestOwner && !isStudentOwner ? 'guest' : ownerType,
      subjectId: actorId,
      guestId: verifiedGuestId,
      user,
      mode: 'session',
      sessionId,
      role: 'student',
      displayName:
        isGuestOwner && !isStudentOwner
          ? session.studentLabel || `Guest Student (${actorId.slice(0, 6)})`
          : user?.name || session.studentLabel || 'Student',
    };
  }

  if (monitorRequested && isStaffViewerUser(user)) {
    const monitorRole: LiveSocketRole =
      user!.role === 'admin' || user!.supportRole === 'super_admin' || user!.supportRole === 'admin'
        ? 'admin_monitor'
        : 'viewer_monitor';
    return {
      authorized: true,
      ownerType,
      subjectId,
      user,
      mode: 'session',
      sessionId,
      role: monitorRole,
      displayName: `${user!.name} (Monitor)`,
    };
  }

  if (isStaffResponderUser(user)) {
    const canJoinAsOfficer =
      !session.assignedOfficerId ||
      session.assignedOfficerId === user!.id ||
      user!.role === 'admin' ||
      user!.supportRole === 'super_admin';
    if (canJoinAsOfficer) {
      return {
        authorized: true,
        ownerType,
        subjectId,
        user,
        mode: 'session',
        sessionId,
        role: 'officer',
        displayName: user!.name,
      };
    }
    return {
      authorized: true,
      ownerType,
      subjectId,
      user,
      mode: 'session',
      sessionId,
      role: 'admin_monitor',
      displayName: `${user!.name} (Monitor)`,
    };
  }

  return {
    authorized: false,
    ownerType,
    subjectId,
    user,
    mode: 'session',
    displayName: '',
  };
}

export function attachLiveSupportWebSocketServer(httpServer: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = safeParseUpgradeUrl(req);
    if (!url || url.pathname !== '/ws/live-support') {
      return;
    }

    const auth = authenticateUpgradeRequest(req);
    if (!auth.authorized) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }

    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, auth);
    });
  });

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage, auth: LiveAuthContext) => {
    if (auth.mode === 'student-lobby') {
      const stKey = `${auth.ownerType}:${auth.subjectId}:${Math.random().toString(36).slice(2, 8)}`;
      studentLobby.set(stKey, {
        ws,
        ownerType: auth.ownerType,
        subjectId: auth.subjectId,
        guestId: auth.guestId,
        displayName: auth.displayName,
      });

      const pending =
        pendingStudentCalls.get(studentKey(auth.ownerType, auth.subjectId)) ||
        (auth.guestId ? pendingStudentCalls.get(studentKey('guest', auth.guestId)) : undefined);
      const validPending =
        pending &&
        liveSupportStore.getSessionById(pending.event.session.id)?.status !== 'ENDED' &&
        liveSupportStore.getSessionById(pending.event.session.id)?.status !== 'CANCELLED'
          ? pending.event
          : null;

      sendJson(ws, {
        type: 'student_lobby:init',
        pendingCall: validPending,
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg?.type === 'ping') {
            sendJson(ws, { type: 'pong', ts: Date.now() });
          }
        } catch {
          // Ignore malformed ping
        }
      });

      ws.on('close', () => {
        studentLobby.delete(stKey);
      });
      return;
    }

    if (auth.mode === 'staff-lobby' && auth.user) {
      const lobbyKey = `${auth.user.id}:${Math.random().toString(36).slice(2, 8)}`;
      staffLobby.set(lobbyKey, {
        ws,
        userId: auth.user.id,
        userName: auth.user.name,
      });

      if (isStaffResponderUser(auth.user)) {
        liveSupportStore.touchOfficerHeartbeat(auth.user.id);
      }

      sendJson(ws, {
        type: 'lobby:init',
        queue: liveSupportStore.listQueueSessions(),
        officers: liveSupportStore.listOfficerAvailabilities(),
        pendingPaidRequestsCount: storage.countPendingPaidVerificationRequests(),
        pendingStoreOrdersCount: storage.countPendingSoftwareStoreOrders(),
      });

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg?.type === 'presence:heartbeat' && auth.user) {
            liveSupportStore.touchOfficerHeartbeat(auth.user.id);
          }
        } catch {
          // Ignore malformed heartbeat
        }
      });

      ws.on('close', () => {
        staffLobby.delete(lobbyKey);
      });
      return;
    }

    const sessionId = auth.sessionId!;
    const role = auth.role!;
    const peerId = `${role}:${auth.subjectId}:${Math.random().toString(36).slice(2, 8)}`;

    const existingSession = liveSupportStore.getSessionById(sessionId);
    if (!existingSession) {
      ws.close(4404, 'Live support session not found');
      return;
    }

    if (!sessionRooms.has(sessionId)) {
      sessionRooms.set(sessionId, new Map());
    }
    const room = sessionRooms.get(sessionId)!;
    const peer: ConnectedPeer = {
      ws,
      peerId,
      role,
      subjectId: auth.subjectId,
      displayName: auth.displayName,
      sessionId,
    };
    room.set(peerId, peer);

    liveSupportStore.upsertParticipant({
      sessionId,
      participantType: role,
      actorId: auth.subjectId,
      displayName: auth.displayName,
      isConnected: true,
    });

    if (role === 'student') {
      const curr = liveSupportStore.getSessionById(sessionId);
      if (curr) {
        const key = studentKey(curr.studentOwnerType, curr.studentOwnerId);
        const pending = pendingStudentCalls.get(key);
        if (pending && pending.event.session.id === sessionId) {
          clearTimeout(pending.timer);
          pendingStudentCalls.delete(key);
        }
      }
    }

    if (role === 'admin_monitor' || role === 'viewer_monitor') {
      liveSupportStore.addEvent({
        sessionId,
        actorRole: role,
        actorId: auth.subjectId,
        actorName: auth.displayName,
        eventType: 'admin_monitor_joined',
        summary: `${auth.displayName} started supervising live session`,
      });
    }

    // Hydrate joining peer with full authoritative session snapshot
    const initialDetail = liveSupportStore.getSessionHydratedDetail(sessionId);
    if (initialDetail) {
      sendJson(ws, {
        type: 'session:welcome',
        peerId,
        role,
        peers: Array.from(room.values()).map((p) => ({
          peerId: p.peerId,
          role: p.role,
          displayName: p.displayName,
        })),
        ...initialDetail,
      });
    }

    broadcastToSession(
      sessionId,
      {
        type: 'peer:joined',
        peerId,
        role,
        displayName: auth.displayName,
        peers: Array.from(room.values()).map((p) => ({
          peerId: p.peerId,
          role: p.role,
          displayName: p.displayName,
        })),
      },
      { excludePeerId: peerId }
    );
    const joinedSession = liveSupportStore.getSessionById(sessionId);
    const hasCallModeInSession = Boolean(
      joinedSession &&
        (joinedSession.activeModes.some(
          (m) => m === 'audio' || m === 'video' || m === 'screen_share'
        ) ||
          joinedSession.requestedModes.some(
            (m) => m === 'audio' || m === 'video' || m === 'screen_share'
          ))
    );
    if (
      joinedSession &&
      hasCallModeInSession &&
      (joinedSession.status === 'REQUESTED' ||
        joinedSession.status === 'ASSIGNED' ||
        joinedSession.status === 'CONNECTING') &&
      hasConnectedStudentInSession(sessionId) &&
      hasConnectedOfficerInSession(sessionId)
    ) {
      liveSupportStore.markSessionConnectingOrActive({
        sessionId,
        status: 'ACTIVE',
      });
      broadcastToStaffLobby({
        type: 'lobby:queue_updated',
        queue: liveSupportStore.listQueueSessions(),
        officers: liveSupportStore.listOfficerAvailabilities(),
      });
    }
    broadcastSessionSnapshot(sessionId);

    ws.on('message', (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }

      if (!msg || typeof msg.type !== 'string') return;

      // 1. WebRTC Signaling Relay (Offer / Answer / ICE / Negotiate)
      if (
        msg.type === 'webrtc:offer' ||
        msg.type === 'webrtc:answer' ||
        msg.type === 'webrtc:ice-candidate' ||
        msg.type === 'webrtc:ready'
      ) {
        const currentSession = liveSupportStore.getSessionById(sessionId);
        if (
          !currentSession ||
          currentSession.status === 'ENDED' ||
          currentSession.status === 'CANCELLED' ||
          currentSession.status === 'FAILED'
        ) {
          return;
        }

        // Prevent read-only monitors from publishing offers that inject tracks
        if (
          (role === 'admin_monitor' || role === 'viewer_monitor') &&
          msg.type === 'webrtc:offer'
        ) {
          return;
        }

        if (msg.targetPeerId && room.has(String(msg.targetPeerId))) {
          const target = room.get(String(msg.targetPeerId))!;
          sendJson(target.ws, {
            type: msg.type,
            fromPeerId: peerId,
            fromRole: role,
            fromName: auth.displayName,
            sdp: msg.sdp,
            candidate: msg.candidate,
            mediaState: msg.mediaState,
          });
        } else {
          broadcastToSession(
            sessionId,
            {
              type: msg.type,
              fromPeerId: peerId,
              fromRole: role,
              fromName: auth.displayName,
              sdp: msg.sdp,
              candidate: msg.candidate,
              mediaState: msg.mediaState,
            },
            { excludePeerId: peerId }
          );
        }

        if (msg.type === 'webrtc:answer') {
          const currentSession = liveSupportStore.getSessionById(sessionId);
          const hasCallModes = Boolean(
            currentSession &&
              (currentSession.activeModes.some(
                (m) => m === 'audio' || m === 'video' || m === 'screen_share'
              ) ||
                currentSession.requestedModes.some(
                  (m) => m === 'audio' || m === 'video' || m === 'screen_share'
                ))
          );
          const hasAnswerMedia = Boolean(
            msg.mediaState &&
              (msg.mediaState.hasLiveCallMedia || msg.mediaState.screenTrackId)
          );
          if (hasCallModes || hasAnswerMedia) {
            liveSupportStore.markSessionConnectingOrActive({
              sessionId,
              status: 'ACTIVE',
            });
            broadcastSessionSnapshot(sessionId);
            broadcastToStaffLobby({
              type: 'lobby:queue_updated',
              queue: liveSupportStore.listQueueSessions(),
            });
          }
        }
        return;
      }

      // 2. Active Media Modes Update (video / audio / screen_share)
      if (msg.type === 'session:modes') {
        if (role === 'admin_monitor' || role === 'viewer_monitor') return;
        const allowedModes: LiveSupportMode[] = Array.isArray(msg.activeModes)
          ? msg.activeModes.filter(
              (m: unknown): m is LiveSupportMode =>
                m === 'video' ||
                m === 'audio' ||
                m === 'screen_share' ||
                m === 'file_transfer'
            )
          : [];
        const previousSession = liveSupportStore.getSessionById(sessionId);
        const prevModes = new Set(previousSession?.activeModes || []);
        const updated = liveSupportStore.updateActiveModes(sessionId, allowedModes);
        const hasCallModesInUpdate = allowedModes.some(
          (m) => m === 'audio' || m === 'video' || m === 'screen_share'
        );
        if (hasCallModesInUpdate && updated && (updated.assignedOfficerId || room.size > 1)) {
          liveSupportStore.markSessionConnectingOrActive({
            sessionId,
            status: 'ACTIVE',
            activeModes: allowedModes,
          });
        }
        broadcastSessionSnapshot(sessionId);
        broadcastToStaffLobby({
          type: 'lobby:queue_updated',
          queue: liveSupportStore.listQueueSessions(),
        });

        if (role === 'student' && updated) {
          const addedVideo = allowedModes.includes('video') && !prevModes.has('video');
          const addedAudio = allowedModes.includes('audio') && !prevModes.has('audio');
          const addedScreen =
            allowedModes.includes('screen_share') && !prevModes.has('screen_share');
          const officerOnlineInRoom = hasConnectedOfficerInSession(sessionId);

          if (addedScreen) {
            const upgradedSession =
              liveSupportStore.upgradeRequestedModes(sessionId, ['screen_share']) ?? updated;
            broadcastSessionSnapshot(sessionId);
            broadcastToStaffLobby({
              type: 'lobby:incoming_request',
              session: upgradedSession,
              queue: liveSupportStore.listQueueSessions(),
              officers: liveSupportStore.listOfficerAvailabilities(),
            });
            emitAdminStudentActivity({
              activityKind: 'screen_share',
              isCall: true,
              sessionId: upgradedSession.id,
              conversationId: upgradedSession.conversationId,
              sessionCode: upgradedSession.sessionCode,
              studentLabel: upgradedSession.studentLabel || auth.displayName,
              previewText: 'শিক্ষার্থী স্ক্রিন শেয়ার শুরু করেছেন',
            });
          } else if (addedVideo || addedAudio) {
            emitAdminStudentActivity({
              activityKind: addedVideo ? 'video_call' : 'audio_call',
              isCall: !officerOnlineInRoom,
              sessionId: updated.id,
              conversationId: updated.conversationId,
              sessionCode: updated.sessionCode,
              studentLabel: updated.studentLabel || auth.displayName,
              previewText: addedVideo
                ? 'শিক্ষার্থী ভিডিও কল চালু করেছেন'
                : 'শিক্ষার্থী অডিও কল চালু করেছেন',
            });
          }
        } else if (role === 'officer' && updated) {
          const addedVideo = allowedModes.includes('video') && !prevModes.has('video');
          const addedAudio = allowedModes.includes('audio') && !prevModes.has('audio');
          const addedScreen =
            allowedModes.includes('screen_share') && !prevModes.has('screen_share');
          if ((addedVideo || addedAudio || addedScreen) && !hasConnectedStudentInSession(sessionId)) {
            emitStudentIncomingCall({
              ownerType: updated.studentOwnerType,
              ownerId: updated.studentOwnerId,
              session: updated,
              callKind: addedVideo ? 'video_call' : addedScreen ? 'screen_share' : 'audio_call',
              callerName: auth.displayName,
            });
          }
        }
        return;
      }

      // 3. Live Session Chat Message
      if (msg.type === 'session:chat') {
        if (role === 'viewer_monitor') {
          sendJson(ws, {
            type: 'error',
            error: 'Viewer monitors have read-only access and cannot send messages.',
          });
          return;
        }
        const rawText = typeof msg.content === 'string' ? msg.content.trim() : '';
        const audio = sanitizeLiveAudioAttachment(msg.audio);
        if ((!rawText && !audio) || rawText.length > 4000) return;

        const cleanText = rawText ? redactSensitiveText(rawText) : '';
        const senderRole: 'student' | 'officer' | 'admin' =
          role === 'student' ? 'student' : role === 'officer' ? 'officer' : 'admin';

        const activeSession = liveSupportStore.getSessionById(sessionId);
        if (
          !activeSession ||
          activeSession.status === 'ENDED' ||
          activeSession.status === 'CANCELLED' ||
          activeSession.status === 'FAILED'
        ) {
          return;
        }

        const savedMsg = liveSupportStore.addMessage({
          sessionId,
          senderRole,
          senderId: auth.subjectId,
          senderName: auth.displayName,
          messageType: 'text',
          content: cleanText,
          audio,
        });

        broadcastToSession(sessionId, {
          type: 'session:chat_message',
          message: savedMsg,
        });

        if (senderRole === 'student') {
          const sess = liveSupportStore.getSessionById(sessionId);
          const previewSummary = audio
            ? 'শিক্ষার্থী একটি ভয়েস মেসেজ পাঠিয়েছেন'
            : cleanText || 'নতুন টেক্সট মেসেজ';
          let syncedConversationId = sess?.conversationId ?? null;
          if (sess) {
            const synced = storage.syncLiveSessionSupportTicket({
              sessionId: sess.id,
              conversationId: sess.conversationId,
              ticketId: sess.ticketId,
              studentOwnerType: sess.studentOwnerType,
              studentOwnerId: sess.studentOwnerId,
              issueSummary: sess.issueSummary,
              latestStudentMessage: previewSummary,
              channel: audio ? 'voice' : 'chat',
              reasonCode: audio ? 'student_live_voice' : 'student_live_message',
              escalationReasonBn: audio
                ? 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে একটি ভয়েস মেসেজ পাঠিয়েছেন।'
                : 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে একটি নতুন বার্তা পাঠিয়েছেন।',
              incrementUnread: true,
            });
            syncedConversationId = synced.conversationId;
            storage.addMessage({
              conversationId: synced.conversationId,
              role: 'user',
              senderType: 'student',
              content: cleanText || (audio ? '' : previewSummary),
              status: 'complete',
              attachments: audio
                ? [
                    {
                      kind: 'audio',
                      mimeType: audio.mimeType,
                      dataUrl: audio.dataUrl,
                      name: `student-voice-${Date.now()}.webm`,
                      durationSec: audio.durationSec,
                    },
                  ]
                : undefined,
            });
          }
          broadcastSessionSnapshot(sessionId);
          emitAdminStudentActivity({
            activityKind: audio ? 'voice_message' : 'text_message',
            isCall: false,
            sessionId,
            conversationId: syncedConversationId,
            sessionCode: sess?.sessionCode ?? null,
            studentLabel: sess?.studentLabel || auth.displayName,
            previewText: previewSummary,
          });
          broadcastToStaffLobby({
            type: 'lobby:queue_updated',
            queue: liveSupportStore.listQueueSessions(),
            officers: liveSupportStore.listOfficerAvailabilities(),
          });
        } else if (senderRole === 'officer' || senderRole === 'admin') {
          const sess = liveSupportStore.getSessionById(sessionId);
          broadcastSessionSnapshot(sessionId);
          if (sess) {
            emitStudentAdminSignal({
              ownerType: sess.studentOwnerType,
              ownerId: sess.studentOwnerId,
              signalKind: audio ? 'voice_message' : 'text_message',
              sessionId: sess.id,
              conversationId: sess.conversationId,
              senderName: auth.displayName,
              previewText: audio
                ? 'সাপোর্ট অফিসার একটি ভয়েস মেসেজ পাঠিয়েছেন'
                : cleanText || 'সাপোর্ট অফিসারের নতুন বার্তা',
            });
            broadcastToStaffLobby({
              type: 'lobby:queue_updated',
              queue: liveSupportStore.listQueueSessions(),
              officers: liveSupportStore.listOfficerAvailabilities(),
            });
          }
        }
        return;
      }

      // 4. Ephemeral Heartbeat
      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
      }
    });

    ws.on('close', () => {
      room.delete(peerId);
      if (room.size === 0) {
        sessionRooms.delete(sessionId);
      }
      try {
        if (liveSupportStore.getSessionById(sessionId)) {
          liveSupportStore.upsertParticipant({
            sessionId,
            participantType: role,
            actorId: auth.subjectId,
            displayName: auth.displayName,
            isConnected: false,
          });
        }
      } catch {
        // Ignore if session was already deleted concurrently
      }
      broadcastToSession(sessionId, {
        type: 'peer:left',
        peerId,
        role,
        displayName: auth.displayName,
        peers: Array.from(room.values()).map((p) => ({
          peerId: p.peerId,
          role: p.role,
          displayName: p.displayName,
        })),
      });
      broadcastSessionSnapshot(sessionId);
    });
  });
}
