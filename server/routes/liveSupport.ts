import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { storage } from '../db.ts';
import {
  broadcastSessionSnapshot,
  broadcastToSession,
  broadcastToStaffLobby,
  clearStudentIncomingCall,
  emitAdminStudentActivity,
  emitStudentAdminSignal,
  emitStudentIncomingCall,
  hasConnectedOfficerInSession,
  isStudentOnlineInLobby,
} from '../live/liveSupportHub.ts';
import {
  LIVE_TRANSFERS_DIR,
  liveSupportStore,
  sanitizeLiveAudioAttachment,
} from '../live/liveSupportStore.ts';
import {
  isPendingOrRejectedPaidStudent,
  requireActiveVerifiedAccount,
  requireAdmin,
  requireSupportResponder,
  requireSupportViewer,
} from '../security.ts';
import {
  mintLiveKitParticipantToken,
  verifyLiveKitCredentialsLive,
} from '../services/liveMedia.ts';
import { redactSensitiveText } from '../services/supportEscalation.ts';
import type {
  LiveStudentDirectoryEntry,
  LiveSupportMode,
  OfficerAvailabilityStatus,
  OwnerType,
  PublicUser,
} from '../types.ts';

const ALLOWED_LIVE_FILE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.pdf',
  '.zip',
  '.txt',
  '.csv',
  '.json',
  '.ai',
  '.psd',
  '.eps',
  '.svg',
  '.jsx',
  '.md',
  '.docx',
  '.xlsx',
  '.pptx',
  '.webm',
  '.ogg',
  '.wav',
  '.mp3',
  '.m4a',
]);

const BLOCKED_LIVE_FILE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.msi',
  '.sh',
  '.dll',
  '.scr',
  '.jar',
  '.com',
  '.pif',
  '.js',
]);

const EXT_MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
  '.txt': 'text/plain',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.md': 'text/markdown',
  '.jsx': 'text/plain',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.ai': 'application/postscript',
  '.eps': 'application/postscript',
  '.psd': 'image/vnd.adobe.photoshop',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
};

function inferLiveFileMimeType(ext: string, rawMime: string): string {
  const clean = rawMime.split(';')[0].trim().slice(0, 120);
  if (clean && clean !== 'application/octet-stream') {
    return clean;
  }
  return EXT_MIME_MAP[ext.toLowerCase()] || 'application/octet-stream';
}

function isResponderUser(user: PublicUser | null | undefined): boolean {
  return Boolean(
    user &&
      user.isActive &&
      (user.role === 'admin' ||
        user.supportRole === 'super_admin' ||
        user.supportRole === 'admin' ||
        user.supportRole === 'support_officer')
  );
}

function isViewerUser(user: PublicUser | null | undefined): boolean {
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

function resolveParticipantAccess(
  req: Request,
  sessionId: string
): {
  allowed: boolean;
  role: 'student' | 'officer' | 'admin_monitor' | 'viewer_monitor';
  actorId: string;
  actorName: string;
} {
  const session = liveSupportStore.getSessionById(sessionId);
  if (!session || !req.identity) {
    return { allowed: false, role: 'student', actorId: '', actorName: '' };
  }

  const { user, ownerType, ownerId, guestId } = req.identity;
  if (user && (!user.isActive || isPendingOrRejectedPaidStudent(user))) {
    return { allowed: false, role: 'student', actorId: '', actorName: '' };
  }
  const isStudentOwner =
    session.studentOwnerType === ownerType && session.studentOwnerId === ownerId;
  const isGuestOwner =
    session.studentOwnerType === 'guest' && Boolean(guestId) && session.studentOwnerId === guestId;

  if (isStudentOwner && !isResponderUser(user)) {
    return {
      allowed: true,
      role: 'student',
      actorId: ownerId,
      actorName: user?.name || session.studentLabel || 'Student',
    };
  }

  if ((isStudentOwner || isGuestOwner) && req.query?.as !== 'officer' && req.query?.as !== 'monitor') {
    const actorId = isGuestOwner && !isStudentOwner ? guestId! : ownerId;
    return {
      allowed: true,
      role: 'student',
      actorId,
      actorName:
        isGuestOwner && !isStudentOwner
          ? session.studentLabel || `Guest Student (${actorId.slice(0, 6)})`
          : user?.name || session.studentLabel || 'Student',
    };
  }

  if (isResponderUser(user)) {
    if (
      !session.assignedOfficerId ||
      session.assignedOfficerId === user!.id ||
      user!.role === 'admin' ||
      user!.supportRole === 'super_admin'
    ) {
      return {
        allowed: true,
        role:
          req.query?.as === 'monitor'
            ? 'admin_monitor'
            : 'officer',
        actorId: user!.id,
        actorName: user!.name,
      };
    }
    return {
      allowed: true,
      role: 'admin_monitor',
      actorId: user!.id,
      actorName: user!.name,
    };
  }

  if (isViewerUser(user)) {
    return {
      allowed: true,
      role: 'viewer_monitor',
      actorId: user!.id,
      actorName: user!.name,
    };
  }

  return { allowed: false, role: 'student', actorId: '', actorName: '' };
}

function sanitizeDownloadFilename(name: string): string {
  const base = path.basename(name).replace(/[\r\n"]/g, '_').trim();
  return base || 'shared-file';
}

export function registerLiveSupportRoutes(
  app: Express,
  options: { requestLimiter: express.RequestHandler }
): void {
  // Public / Student live officer availability & capabilities
  app.get('/api/live-support/availability', async (_req, res) => {
    await verifyLiveKitCredentialsLive();
    res.json(liveSupportStore.getPublicAvailabilitySummary());
  });

  // Student Live Support History & Active Session
  app.get('/api/live-support/history', (req, res) => {
    if (!req.identity) {
      res.status(401).json({ error: 'Identity required.' });
      return;
    }
    const sessions = liveSupportStore.listStudentSessions(
      req.identity.ownerType,
      req.identity.ownerId,
      30
    );
    const activeSession = liveSupportStore.getActiveStudentSession(
      req.identity.ownerType,
      req.identity.ownerId
    );
    res.json({ sessions, activeSession });
  });

  // Student initiates a live support request
  app.post(
    '/api/live-support/sessions',
    requireActiveVerifiedAccount,
    options.requestLimiter,
    (req, res) => {
    if (!req.identity) {
      res.status(401).json({ error: 'Identity required.' });
      return;
    }

    const settings = liveSupportStore.getSettings();
    if (!settings.allowGuestLiveSupport && req.identity.ownerType === 'guest') {
      res.status(403).json({
        error: 'অনুগ্রহ করে Live Support ব্যবহার করতে আপনার অ্যাকাউন্টে Sign In করুন।',
      });
      return;
    }

    const rawModes = Array.isArray(req.body?.requestedModes) ? req.body.requestedModes : [];
    const requestedModes: LiveSupportMode[] = rawModes.filter(
      (m: unknown): m is LiveSupportMode =>
        m === 'video' ||
        m === 'audio' ||
        m === 'screen_share' ||
        m === 'file_transfer'
    );
    const effectiveModes: LiveSupportMode[] =
      requestedModes.length > 0 ? requestedModes : ['audio', 'video', 'file_transfer'];
    const isCallRequest = effectiveModes.some(
      (m) => m === 'audio' || m === 'video' || m === 'screen_share'
    );

    const existingActive = liveSupportStore.getActiveStudentSession(
      req.identity.ownerType,
      req.identity.ownerId
    );
    if (existingActive) {
      let returnedSession = existingActive;
      const hadCallMode = existingActive.requestedModes.some(
        (m) => m === 'audio' || m === 'video' || m === 'screen_share'
      );
      const addsNewMode = effectiveModes.some((m) => !existingActive.requestedModes.includes(m));
      const explicitScreenShare = effectiveModes[0] === 'screen_share';
      const addsScreenShare =
        effectiveModes.includes('screen_share') &&
        (!existingActive.requestedModes.includes('screen_share') ||
          !existingActive.activeModes.includes('screen_share'));
      if (addsNewMode || (isCallRequest && !hadCallMode) || (explicitScreenShare && existingActive.requestedModes[0] !== 'screen_share')) {
        returnedSession =
          liveSupportStore.upgradeRequestedModes(existingActive.id, effectiveModes) ?? existingActive;
      }

      const incomingIssueSummary =
        typeof req.body?.issueSummary === 'string'
          ? redactSensitiveText(req.body.issueSummary.trim()).slice(0, 1200)
          : '';
      if (
        isCallRequest ||
        !returnedSession.ticketId ||
        (incomingIssueSummary && incomingIssueSummary !== 'Live Student Support Request')
      ) {
        const synced = storage.syncLiveSessionSupportTicket({
          sessionId: returnedSession.id,
          conversationId: returnedSession.conversationId,
          ticketId: returnedSession.ticketId,
          studentOwnerType: returnedSession.studentOwnerType,
          studentOwnerId: returnedSession.studentOwnerId,
          issueSummary: incomingIssueSummary || returnedSession.issueSummary,
          latestStudentMessage: isCallRequest
            ? effectiveModes[0] === 'video'
              ? 'শিক্ষার্থী ভিডিও কল করছেন'
              : effectiveModes[0] === 'screen_share'
                ? 'শিক্ষার্থী স্ক্রিন শেয়ার শুরু করতে চাচ্ছেন'
                : 'শিক্ষার্থী অডিও কল করছেন'
            : incomingIssueSummary || returnedSession.issueSummary || 'Live Student Support Request',
          channel: isCallRequest ? 'voice' : 'chat',
          priority: isCallRequest ? 'urgent' : 'normal',
          reasonCode: isCallRequest ? 'student_live_call' : 'student_live_support',
          incrementUnread: Boolean(isCallRequest),
        });
        returnedSession = liveSupportStore.getSessionById(returnedSession.id) ?? {
          ...returnedSession,
          conversationId: synced.conversationId,
          ticketId: synced.ticket.id,
        };
      }

      const officerOnlineInRoom = hasConnectedOfficerInSession(existingActive.id);
      if (isCallRequest && (!hadCallMode || !officerOnlineInRoom || addsScreenShare || explicitScreenShare)) {
        const upgradedCallKind =
          effectiveModes[0] === 'video'
            ? 'video_call'
            : effectiveModes[0] === 'screen_share'
              ? 'screen_share'
              : 'audio_call';
        broadcastToStaffLobby({
          type: 'lobby:incoming_request',
          session: returnedSession,
          queue: liveSupportStore.listQueueSessions(),
          officers: liveSupportStore.listOfficerAvailabilities(),
        });
        emitAdminStudentActivity({
          activityKind: upgradedCallKind,
          isCall: true,
          sessionId: returnedSession.id,
          conversationId: returnedSession.conversationId,
          sessionCode: returnedSession.sessionCode,
          studentLabel: returnedSession.studentLabel,
          previewText:
            upgradedCallKind === 'video_call'
              ? 'শিক্ষার্থী ভিডিও কল করছেন'
              : upgradedCallKind === 'screen_share'
                ? 'শিক্ষার্থী স্ক্রিন শেয়ার শুরু করতে চাচ্ছেন'
                : 'শিক্ষার্থী অডিও কল করছেন',
        });
      } else {
        broadcastToStaffLobby({
          type: 'lobby:queue_updated',
          queue: liveSupportStore.listQueueSessions(),
          officers: liveSupportStore.listOfficerAvailabilities(),
        });
      }
      broadcastSessionSnapshot(returnedSession.id);
      res.json({
        session: returnedSession,
        reused: true,
        ...liveSupportStore.getSessionHydratedDetail(returnedSession.id),
      });
      return;
    }

    const conversationId =
      typeof req.body?.conversationId === 'string' && req.body.conversationId.trim()
        ? req.body.conversationId.trim()
        : null;

    let linkedTicketId: string | null = null;
    if (conversationId) {
      const conv = storage.getConversationForOwner(
        conversationId,
        req.identity.ownerId,
        req.identity.ownerType
      );
      if (!conv) {
        res.status(404).json({ error: 'Linked conversation not found.' });
        return;
      }
      const existingTicket = storage.getSupportTicketByConversationId(conversationId);
      if (existingTicket) {
        linkedTicketId = existingTicket.id;
      }
    }

    const issueSummary =
      typeof req.body?.issueSummary === 'string'
        ? redactSensitiveText(req.body.issueSummary.trim()).slice(0, 1200)
        : '';

    const studentLabel = req.identity.user
      ? `${req.identity.user.name} (${req.identity.user.email})`
      : `Guest Student (${req.identity.ownerId.slice(0, 8)})`;

    let session = liveSupportStore.createSession({
      conversationId,
      ticketId: linkedTicketId,
      studentOwnerType: req.identity.ownerType,
      studentOwnerId: req.identity.ownerId,
      studentLabel,
      requestedModes: effectiveModes,
      issueSummary,
    });

    if (isCallRequest || (issueSummary && issueSummary !== 'Live Student Support Request')) {
      const synced = storage.syncLiveSessionSupportTicket({
        sessionId: session.id,
        conversationId: session.conversationId,
        ticketId: session.ticketId,
        studentOwnerType: session.studentOwnerType,
        studentOwnerId: session.studentOwnerId,
        issueSummary: session.issueSummary,
        latestStudentMessage: isCallRequest
          ? effectiveModes[0] === 'video'
            ? 'শিক্ষার্থী ভিডিও কল করছেন'
            : effectiveModes[0] === 'screen_share'
              ? 'শিক্ষার্থী স্ক্রিন শেয়ার শুরু করতে চাচ্ছেন'
              : 'শিক্ষার্থী অডিও কল করছেন'
          : issueSummary,
        channel: isCallRequest ? 'voice' : 'chat',
        priority: isCallRequest ? 'urgent' : 'normal',
        reasonCode: isCallRequest ? 'student_live_call' : 'student_live_support',
        incrementUnread: isCallRequest,
      });
      session = liveSupportStore.getSessionById(session.id) ?? {
        ...session,
        conversationId: synced.conversationId,
        ticketId: synced.ticket.id,
      };
    }

    broadcastToStaffLobby({
      type: isCallRequest ? 'lobby:incoming_request' : 'lobby:queue_updated',
      session,
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    if (isCallRequest) {
      const initialCallKind =
        effectiveModes[0] === 'video'
          ? 'video_call'
          : effectiveModes[0] === 'screen_share'
            ? 'screen_share'
            : 'audio_call';
      emitAdminStudentActivity({
        activityKind: initialCallKind,
        isCall: true,
        sessionId: session.id,
        conversationId: session.conversationId,
        sessionCode: session.sessionCode,
        studentLabel: session.studentLabel,
        previewText:
          initialCallKind === 'video_call'
            ? 'শিক্ষার্থী ভিডিও কল করছেন'
            : initialCallKind === 'screen_share'
              ? 'শিক্ষার্থী স্ক্রিন শেয়ার শুরু করতে চাচ্ছেন'
              : 'শিক্ষার্থী অডিও কল করছেন',
      });
    }

    res.status(201).json({
      session,
      reused: false,
      ...liveSupportStore.getSessionHydratedDetail(session.id),
    });
  });

  // Get hydrated live support session detail
  app.get('/api/live-support/sessions/:id', (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed) {
      res.status(403).json({ error: 'Access denied for this live support session.' });
      return;
    }
    const detail = liveSupportStore.getSessionHydratedDetail(req.params.id);
    if (!detail) {
      res.status(404).json({ error: 'Live support session not found.' });
      return;
    }
    res.json({
      ...detail,
      viewerRole: access.role,
    });
  });

  // Mint LiveKit / WebRTC media connection token
  app.post('/api/live-support/sessions/:id/token', requireActiveVerifiedAccount, async (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed) {
      res.status(403).json({ error: 'Access denied for this live support session.' });
      return;
    }
    const session = liveSupportStore.getSessionById(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Live support session not found.' });
      return;
    }
    if (session.status === 'ENDED' || session.status === 'CANCELLED' || session.status === 'FAILED') {
      res.status(409).json({ error: 'This live support session has already ended.' });
      return;
    }

    const media = await mintLiveKitParticipantToken({
      roomName: session.livekitRoomName,
      identity: `${access.role}:${access.actorId}`,
      displayName: access.actorName,
      role: access.role,
    });

    res.json({
      sessionId: session.id,
      roomName: session.livekitRoomName,
      role: access.role,
      ...media,
    });
  });

  // Send live session chat message via REST fallback
  app.post('/api/live-support/sessions/:id/messages', requireActiveVerifiedAccount, (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed) {
      res.status(403).json({ error: 'Access denied for this live support session.' });
      return;
    }
    if (access.role === 'viewer_monitor') {
      res.status(403).json({ error: 'Read-only viewers cannot send chat messages.' });
      return;
    }
    const content = typeof req.body?.content === 'string' ? req.body.content.trim() : '';
    const audio = sanitizeLiveAudioAttachment(req.body?.audio);
    if ((!content && !audio) || content.length > 4000) {
      res.status(400).json({ error: 'Message content or valid audio is required (max 4000 characters).' });
      return;
    }
    const session = liveSupportStore.getSessionById(req.params.id);
    if (
      !session ||
      session.status === 'ENDED' ||
      session.status === 'CANCELLED' ||
      session.status === 'FAILED'
    ) {
      res.status(409).json({ error: 'Session is not active.' });
      return;
    }
    const senderRole: 'student' | 'officer' | 'admin' =
      access.role === 'student'
        ? 'student'
        : access.role === 'officer'
          ? 'officer'
          : 'admin';

    const message = liveSupportStore.addMessage({
      sessionId: session.id,
      senderRole,
      senderId: access.actorId,
      senderName: access.actorName,
      messageType: 'text',
      content: content ? redactSensitiveText(content) : '',
      audio,
    });

    broadcastToSession(session.id, { type: 'session:chat_message', message });
    if (senderRole === 'student') {
      const previewSummary = audio
        ? 'শিক্ষার্থী একটি ভয়েস মেসেজ পাঠিয়েছেন'
        : message.content || 'নতুন টেক্সট মেসেজ';
      const synced = storage.syncLiveSessionSupportTicket({
        sessionId: session.id,
        conversationId: session.conversationId,
        ticketId: session.ticketId,
        studentOwnerType: session.studentOwnerType,
        studentOwnerId: session.studentOwnerId,
        issueSummary: session.issueSummary,
        latestStudentMessage: previewSummary,
        channel: audio ? 'voice' : 'chat',
        reasonCode: audio ? 'student_live_voice' : 'student_live_message',
        escalationReasonBn: audio
          ? 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে একটি ভয়েস মেসেজ পাঠিয়েছেন।'
          : 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে একটি নতুন বার্তা পাঠিয়েছেন।',
        incrementUnread: true,
      });
      storage.addMessage({
        conversationId: synced.conversationId,
        role: 'user',
        senderType: 'student',
        content: message.content || (audio ? '' : previewSummary),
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
      broadcastSessionSnapshot(session.id);
      emitAdminStudentActivity({
        activityKind: audio ? 'voice_message' : 'text_message',
        isCall: false,
        sessionId: session.id,
        conversationId: synced.conversationId,
        sessionCode: session.sessionCode,
        studentLabel: session.studentLabel || access.actorName,
        previewText: previewSummary,
      });
      broadcastToStaffLobby({
        type: 'lobby:queue_updated',
        queue: liveSupportStore.listQueueSessions(),
        officers: liveSupportStore.listOfficerAvailabilities(),
      });
    } else if (senderRole === 'officer' || senderRole === 'admin') {
      broadcastSessionSnapshot(session.id);
      emitStudentAdminSignal({
        ownerType: session.studentOwnerType,
        ownerId: session.studentOwnerId,
        signalKind: audio ? 'voice_message' : 'text_message',
        sessionId: session.id,
        conversationId: session.conversationId,
        senderName: access.actorName,
        previewText: audio
          ? 'সাপোর্ট অফিসার একটি ভয়েস মেসেজ পাঠিয়েছেন'
          : message.content || 'সাপোর্ট অফিসারের নতুন বার্তা',
      });
      broadcastToStaffLobby({
        type: 'lobby:queue_updated',
        queue: liveSupportStore.listQueueSessions(),
        officers: liveSupportStore.listOfficerAvailabilities(),
      });
    }
    res.status(201).json({ message });
  });

  // Secure File Upload inside a live session (raw binary stream with headers)
  app.post(
    '/api/live-support/sessions/:id/files',
    requireActiveVerifiedAccount,
    express.raw({ type: '*/*', limit: '52mb' }),
    (req: Request, res: Response) => {
      const access = resolveParticipantAccess(req, req.params.id);
      if (!access.allowed) {
        res.status(403).json({ error: 'Access denied for this live support session.' });
        return;
      }
      if (access.role === 'viewer_monitor' || access.role === 'admin_monitor') {
        res.status(403).json({ error: 'Monitor role cannot upload files into active sessions.' });
        return;
      }

      const session = liveSupportStore.getSessionById(req.params.id);
      if (
        !session ||
        session.status === 'ENDED' ||
        session.status === 'CANCELLED' ||
        session.status === 'FAILED'
      ) {
        res.status(409).json({ error: 'Cannot upload files to an ended session.' });
        return;
      }

      const settings = liveSupportStore.getSettings();
      const maxBytes = settings.maxFileSizeMb * 1024 * 1024;
      const bodyBuffer = Buffer.isBuffer(req.body) ? req.body : null;
      if (!bodyBuffer || bodyBuffer.length === 0) {
        res.status(400).json({ error: 'Empty file payload.' });
        return;
      }
      if (bodyBuffer.length > maxBytes) {
        res.status(413).json({
          error: `File exceeds maximum allowed size of ${settings.maxFileSizeMb} MB.`,
        });
        return;
      }

      const rawHeaderName = String(req.headers['x-file-name'] || 'upload.bin');
      let decodedName = rawHeaderName;
      try {
        decodedName = decodeURIComponent(rawHeaderName);
      } catch {
        decodedName = rawHeaderName;
      }
      const originalFilename = sanitizeDownloadFilename(decodedName);
      const ext = path.extname(originalFilename).toLowerCase();

      if (BLOCKED_LIVE_FILE_EXTENSIONS.has(ext) || !ALLOWED_LIVE_FILE_EXTENSIONS.has(ext)) {
        res.status(400).json({
          error: `File type "${ext || 'unknown'}" is blocked for security. Allowed: images, PDF, ZIP, Adobe files (.ai, .psd, .eps, .svg), .jsx, Office docs, and text/CSV.`,
        });
        return;
      }

      const rawMime = String(req.headers['x-file-mime'] || 'application/octet-stream');
      const mimeType = inferLiveFileMimeType(ext, rawMime);

      const sha256Checksum = crypto.createHash('sha256').update(bodyBuffer).digest('hex');
      const baseTransfersDir = path.resolve(LIVE_TRANSFERS_DIR);
      const sessionDir = path.resolve(baseTransfersDir, session.id);
      if (!sessionDir.startsWith(baseTransfersDir + path.sep)) {
        res.status(400).json({ error: 'Invalid session storage path.' });
        return;
      }
      fs.mkdirSync(sessionDir, { recursive: true });
      const storedFilename = `${crypto.randomUUID()}${ext}`;
      const targetPath = path.resolve(sessionDir, storedFilename);
      if (!targetPath.startsWith(sessionDir + path.sep)) {
        res.status(400).json({ error: 'Invalid file storage path.' });
        return;
      }
      fs.writeFileSync(targetPath, bodyBuffer);

      const expiresAt = new Date(
        Date.now() + settings.fileExpiryMinutes * 60 * 1000
      ).toISOString();

      const fileRecord = liveSupportStore.addFileRecord({
        sessionId: session.id,
        uploaderRole: access.role === 'student' ? 'student' : 'officer',
        uploaderId: access.actorId,
        uploaderName: access.actorName,
        originalFilename,
        storedFilename,
        mimeType,
        sizeBytes: bodyBuffer.length,
        sha256Checksum,
        expiresAt,
      });

      const sessionMessages = liveSupportStore.listMessages(session.id);
      const noticeMessage =
        [...sessionMessages].reverse().find((m) => m.messageType === 'file_notice') || null;

      broadcastToSession(session.id, { type: 'session:file_shared', file: fileRecord });
      if (noticeMessage) {
        broadcastToSession(session.id, { type: 'session:chat_message', message: noticeMessage });
      }
      if (access.role === 'student') {
        const isInlineImage =
          /^image\/(png|jpeg|jpg|webp|gif)$/i.test(mimeType) && bodyBuffer.length <= 3_500_000;
        const imageDataUrl = isInlineImage
          ? `data:${mimeType};base64,${bodyBuffer.toString('base64')}`
          : null;
        const previewSummary = imageDataUrl
          ? `স্ক্রিনশট/ছবি পাঠিয়েছেন: ${fileRecord.originalFilename}`
          : `ফাইল পাঠিয়েছেন: ${fileRecord.originalFilename}`;
        const synced = storage.syncLiveSessionSupportTicket({
          sessionId: session.id,
          conversationId: session.conversationId,
          ticketId: session.ticketId,
          studentOwnerType: session.studentOwnerType,
          studentOwnerId: session.studentOwnerId,
          issueSummary: session.issueSummary,
          latestStudentMessage: previewSummary,
          hasScreenshot: Boolean(imageDataUrl),
          latestScreenshotDataUrl: imageDataUrl,
          channel: 'chat',
          reasonCode: imageDataUrl ? 'student_live_screenshot' : 'student_live_file',
          escalationReasonBn: imageDataUrl
            ? 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে একটি স্ক্রিনশট বা ছবি পাঠিয়েছেন।'
            : 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে একটি ফাইল পাঠিয়েছেন।',
          incrementUnread: true,
        });
        storage.addMessage({
          conversationId: synced.conversationId,
          role: 'user',
          senderType: 'student',
          content: previewSummary,
          status: 'complete',
          attachments: imageDataUrl
            ? [
                {
                  kind: 'image',
                  mimeType,
                  dataUrl: imageDataUrl,
                  name: fileRecord.originalFilename,
                },
              ]
            : undefined,
        });
        broadcastSessionSnapshot(session.id);
        emitAdminStudentActivity({
          activityKind: 'file_share',
          isCall: false,
          sessionId: session.id,
          conversationId: synced.conversationId,
          sessionCode: session.sessionCode,
          studentLabel: session.studentLabel || access.actorName,
          previewText: previewSummary,
        });
        broadcastToStaffLobby({
          type: 'lobby:queue_updated',
          queue: liveSupportStore.listQueueSessions(),
          officers: liveSupportStore.listOfficerAvailabilities(),
        });
      } else {
        broadcastSessionSnapshot(session.id);
        emitStudentAdminSignal({
          ownerType: session.studentOwnerType,
          ownerId: session.studentOwnerId,
          signalKind: 'file_share',
          sessionId: session.id,
          conversationId: session.conversationId,
          senderName: access.actorName,
          previewText: `সাপোর্ট অফিসার ফাইল পাঠিয়েছেন: ${fileRecord.originalFilename}`,
        });
        broadcastToStaffLobby({
          type: 'lobby:queue_updated',
          queue: liveSupportStore.listQueueSessions(),
          officers: liveSupportStore.listOfficerAvailabilities(),
        });
      }
      res.status(201).json({ file: fileRecord, message: noticeMessage });
    }
  );

  // Secure File Download / In-App Preview inside a live session
  app.get('/api/live-support/sessions/:id/files/:fileId/download', (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const file = liveSupportStore.getFileById(req.params.fileId);
    if (!file || file.sessionId !== req.params.id) {
      res.status(404).json({ error: 'Shared file not found.' });
      return;
    }
    if (file.revokedAt) {
      res.status(410).json({ error: 'This shared file has been revoked.' });
      return;
    }
    if (Date.now() > new Date(file.expiresAt).getTime()) {
      res.status(410).json({ error: 'This shared file download link has expired.' });
      return;
    }

    const baseTransfersDir = path.resolve(LIVE_TRANSFERS_DIR);
    const fullPath = path.resolve(baseTransfersDir, file.sessionId, file.storedFilename);
    if (!fullPath.startsWith(baseTransfersDir + path.sep) || !fs.existsSync(fullPath)) {
      res.status(404).json({ error: 'File no longer exists on server.' });
      return;
    }

    const isPreview = req.query?.preview === '1' || req.query?.inline === '1';
    if (!isPreview) {
      liveSupportStore.incrementFileDownloadCount(file.id);
      liveSupportStore.addEvent({
        sessionId: file.sessionId,
        actorRole: access.role,
        actorId: access.actorId,
        actorName: access.actorName,
        eventType: 'file_downloaded',
        summary: `${access.actorName} downloaded "${file.originalFilename}"`,
      });
    }

    const ext = path.extname(file.originalFilename).toLowerCase();
    const resolvedMime = inferLiveFileMimeType(ext, file.mimeType || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (ext === '.svg' || resolvedMime === 'image/svg+xml') {
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    }
    res.setHeader(
      'Content-Disposition',
      `${isPreview ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.originalFilename)}`
    );
    res.setHeader('Content-Type', resolvedMime);
    res.sendFile(fullPath);
  });

  // Revoke a shared file
  app.post('/api/live-support/sessions/:id/files/:fileId/revoke', (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed || access.role === 'viewer_monitor') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    const file = liveSupportStore.getFileById(req.params.fileId);
    if (!file || file.sessionId !== req.params.id) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    const canRevokeAsStaff = isResponderUser(req.identity?.user);
    if (file.uploaderId !== access.actorId && !canRevokeAsStaff) {
      res.status(403).json({ error: 'Only the uploader or support staff can revoke this file.' });
      return;
    }

    const updated = liveSupportStore.revokeFile(
      file.id,
      access.role,
      access.actorId,
      access.actorName
    );
    broadcastToSession(req.params.id, { type: 'session:file_revoked', file: updated });
    broadcastSessionSnapshot(req.params.id);
    res.json({ file: updated });
  });

  // Immediate disconnect / end session (Student or Assigned Officer)
  app.post('/api/live-support/sessions/:id/end', (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed || access.role === 'viewer_monitor') {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }

    const session = liveSupportStore.endSession({
      sessionId: req.params.id,
      endedByRole: access.role,
      actorId: access.actorId,
      actorName: access.actorName,
      reason:
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 300)
          : undefined,
      cancelIfRequested: access.role === 'student',
    });

    if (!session) {
      res.status(404).json({ error: 'Live support session not found.' });
      return;
    }

    clearStudentIncomingCall(
      session.studentOwnerType,
      session.studentOwnerId,
      session.id,
      `${access.actorName} ended the call`
    );

    broadcastToSession(session.id, {
      type: 'session:ended',
      session,
      endedBy: access.actorName,
    });
    broadcastSessionSnapshot(session.id);
    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({ session });
  });

  // ==========================================================
  // OFFICER / SUPPORT DESK ROUTES
  // ==========================================================

  app.get('/api/live-support/officer/me', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    liveSupportStore.touchOfficerHeartbeat(user.id);
    const availability = liveSupportStore.getOfficerAvailability(user.id);
    res.json({ availability });
  });

  app.put('/api/live-support/officer/availability', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    const rawStatus = String(req.body?.status || '').toUpperCase();
    const validStatus: OfficerAvailabilityStatus =
      rawStatus === 'ONLINE' ||
      rawStatus === 'BUSY' ||
      rawStatus === 'AWAY' ||
      rawStatus === 'OFFLINE'
        ? rawStatus
        : 'ONLINE';

    const updated = liveSupportStore.setOfficerAvailability({
      userId: user.id,
      status: validStatus,
      maxConcurrentSessions:
        typeof req.body?.maxConcurrentSessions === 'number'
          ? req.body.maxConcurrentSessions
          : undefined,
      acceptsVideo:
        typeof req.body?.acceptsVideo === 'boolean' ? req.body.acceptsVideo : undefined,
    });

    broadcastToStaffLobby({
      type: 'lobby:officers_updated',
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({ availability: updated });
  });

  app.get('/api/live-support/queue', requireSupportViewer, (req, res) => {
    if (isResponderUser(req.identity?.user)) {
      liveSupportStore.touchOfficerHeartbeat(req.identity!.user!.id);
    }
    res.json({
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });
  });

  // Officer accepts / claims a live session atomically
  app.post('/api/live-support/sessions/:id/accept', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    const result = liveSupportStore.acceptSession({
      sessionId: req.params.id,
      officerId: user.id,
      officerName: user.name,
    });
    if (!result.ok) {
      res.status(409).json({ error: result.reason });
      return;
    }

    storage.addSupportAuditLog({
      conversationId: result.session.conversationId,
      ticketId: result.session.ticketId,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role === 'admin' ? 'super_admin' : user.supportRole,
      action: 'accepted_live_session',
      summary: `${user.name} accepted live support session ${result.session.sessionCode}`,
    });

    broadcastToSession(result.session.id, {
      type: 'session:accepted',
      session: result.session,
    });
    broadcastSessionSnapshot(result.session.id);
    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({
      session: result.session,
      ...liveSupportStore.getSessionHydratedDetail(result.session.id),
    });
  });

  // Officer initiates a live invite directly from an existing ticket/conversation
  app.post('/api/live-support/sessions/from-ticket', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    const conversationId =
      typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
    if (!conversationId) {
      res.status(400).json({ error: 'conversationId is required.' });
      return;
    }
    const ticket = storage.getSupportTicketByConversationId(conversationId);
    const conv = storage.getConversationById(conversationId);
    if (!ticket || !conv) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }

    const existing = liveSupportStore.getActiveStudentSession(conv.ownerType, conv.ownerId);
    if (existing) {
      const claimed = liveSupportStore.acceptSession({
        sessionId: existing.id,
        officerId: user.id,
        officerName: user.name,
      });
      if (claimed.ok) {
        broadcastToSession(claimed.session.id, {
          type: 'session:accepted',
          session: claimed.session,
        });
        broadcastSessionSnapshot(claimed.session.id);
        broadcastToStaffLobby({
          type: 'lobby:queue_updated',
          queue: liveSupportStore.listQueueSessions(),
          officers: liveSupportStore.listOfficerAvailabilities(),
        });
      }
      const resulting = claimed.ok ? claimed.session : existing;
      emitStudentIncomingCall({
        ownerType: resulting.studentOwnerType,
        ownerId: resulting.studentOwnerId,
        session: resulting,
        callKind: 'audio_call',
        callerName: user.name,
      });
      res.json({
        session: resulting,
        ...liveSupportStore.getSessionHydratedDetail(existing.id),
      });
      return;
    }

    const session = liveSupportStore.createSession({
      conversationId: conv.id,
      ticketId: ticket.id,
      studentOwnerType: conv.ownerType,
      studentOwnerId: conv.ownerId,
      studentLabel: ticket.studentLabel,
      requestedModes: ['audio', 'video', 'screen_share', 'file_transfer'],
      issueSummary: ticket.summaryProblemBn || ticket.conversationTitle,
    });

    const claimed = liveSupportStore.acceptSession({
      sessionId: session.id,
      officerId: user.id,
      officerName: user.name,
    });

    // Notify student inside the ticket conversation so they see an immediate invite
    storage.addMessage({
      conversationId: conv.id,
      role: 'assistant',
      senderType: 'system',
      content: `অফিসার ${user.name} আপনার জন্য একটি Live Support (Audio/Video/Screen Share) কল শুরু করেছেন (${session.sessionCode})।`,
      status: 'complete',
    });

    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    const finalSession = claimed.ok ? claimed.session : session;
    emitStudentIncomingCall({
      ownerType: finalSession.studentOwnerType,
      ownerId: finalSession.studentOwnerId,
      session: finalSession,
      callKind: 'audio_call',
      callerName: user.name,
    });

    res.status(201).json({
      session: finalSession,
      ...liveSupportStore.getSessionHydratedDetail(finalSession.id),
    });
  });

  // List registered / active / online students for direct Officer -> Student calling
  app.get('/api/live-support/students', requireSupportResponder, (_req, res) => {
    const allUsers = storage.listUsers();
    const recentSessions = liveSupportStore.listAdminSessions({ statusFilter: 'all', limit: 60 });
    const map = new Map<string, LiveStudentDirectoryEntry>();

    for (const u of allUsers) {
      if (!u.isActive) continue;
      const online = isStudentOnlineInLobby('user', u.id);
      const isStudentAccount = u.role !== 'admin' && (!u.supportRole || u.supportRole === 'none');
      // Always include student accounts, and also include any staff account actively viewing the Student Dashboard
      if (!isStudentAccount && !online) continue;
      const activeSess = liveSupportStore.getActiveStudentSession('user', u.id);
      map.set(`user:${u.id}`, {
        ownerType: 'user',
        ownerId: u.id,
        name: u.name,
        email: u.email,
        isOnlineInLobby: online,
        lastActiveAt: u.lastActiveAt || u.createdAt,
        activeSessionId: activeSess?.id ?? null,
      });
    }

    for (const s of recentSessions) {
      const k = `${s.studentOwnerType}:${s.studentOwnerId}`;
      if (map.has(k)) continue;
      const online = isStudentOnlineInLobby(s.studentOwnerType, s.studentOwnerId);
      const activeSess = liveSupportStore.getActiveStudentSession(s.studentOwnerType, s.studentOwnerId);
      map.set(k, {
        ownerType: s.studentOwnerType,
        ownerId: s.studentOwnerId,
        name: s.studentLabel,
        email: '',
        isOnlineInLobby: online,
        lastActiveAt: s.updatedAt,
        activeSessionId: activeSess?.id ?? null,
      });
    }

    const students = Array.from(map.values()).sort((a, b) => {
      if (a.isOnlineInLobby !== b.isOnlineInLobby) return a.isOnlineInLobby ? -1 : 1;
      return (b.lastActiveAt || '').localeCompare(a.lastActiveAt || '');
    });
    res.json({ students });
  });

  // Officer initiates an outgoing call directly to any student (from session, ticket, or student directory)
  app.post('/api/live-support/sessions/call-student', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    const rawKind = String(req.body?.callKind || 'audio_call');
    const callKind: 'audio_call' | 'video_call' | 'screen_share' =
      rawKind === 'video_call'
        ? 'video_call'
        : rawKind === 'screen_share'
          ? 'screen_share'
          : 'audio_call';

    const requestedSessionId =
      typeof req.body?.sessionId === 'string' ? req.body.sessionId.trim() : '';
    const conversationId =
      typeof req.body?.conversationId === 'string' ? req.body.conversationId.trim() : '';
    const rawTargetType = req.body?.targetOwnerType === 'guest' ? 'guest' : 'user';
    const rawTargetId =
      typeof req.body?.targetOwnerId === 'string' ? req.body.targetOwnerId.trim() : '';
    const providedLabel =
      typeof req.body?.studentLabel === 'string' ? req.body.studentLabel.trim() : '';

    let ownerType: OwnerType | null = null;
    let ownerId = '';
    let studentLabel = '';
    let linkedConversationId: string | null = conversationId || null;
    let linkedTicketId: string | null = null;
    let issueSummary = 'সাপোর্ট অফিসারের সরাসরি কল';

    if (requestedSessionId) {
      const refSess = liveSupportStore.getSessionById(requestedSessionId);
      if (refSess) {
        ownerType = refSess.studentOwnerType;
        ownerId = refSess.studentOwnerId;
        studentLabel = refSess.studentLabel;
        linkedConversationId = linkedConversationId || refSess.conversationId;
        linkedTicketId = refSess.ticketId;
        issueSummary = refSess.issueSummary || issueSummary;
      }
    }

    if (!ownerId && linkedConversationId) {
      const conv = storage.getConversationById(linkedConversationId);
      const ticket = storage.getSupportTicketByConversationId(linkedConversationId);
      if (conv) {
        ownerType = conv.ownerType;
        ownerId = conv.ownerId;
        studentLabel = ticket?.studentLabel || providedLabel || 'Student';
        linkedTicketId = ticket?.id || null;
        issueSummary = ticket?.summaryProblemBn || ticket?.conversationTitle || issueSummary;
      }
    }

    if (!ownerId && rawTargetId) {
      if (rawTargetType === 'user') {
        const targetUser = storage.findUserById(rawTargetId);
        if (!targetUser || !targetUser.isActive) {
          res.status(404).json({ error: 'Student account not found.' });
          return;
        }
        ownerType = 'user';
        ownerId = targetUser.id;
        studentLabel = `${targetUser.name} (${targetUser.email})`;
      } else {
        ownerType = 'guest';
        ownerId = rawTargetId;
        studentLabel = providedLabel || `Guest Student (${rawTargetId.slice(0, 8)})`;
      }
    }

    if (!ownerType || !ownerId) {
      res.status(400).json({ error: 'Valid student target, conversationId, or sessionId is required.' });
      return;
    }

    const modesToEnsure: LiveSupportMode[] =
      callKind === 'video_call'
        ? ['video', 'audio', 'screen_share', 'file_transfer']
        : callKind === 'screen_share'
          ? ['screen_share', 'audio', 'video', 'file_transfer']
          : ['audio', 'video', 'screen_share', 'file_transfer'];

    let session = liveSupportStore.getActiveStudentSession(ownerType, ownerId);
    let createdNew = false;
    if (!session) {
      session = liveSupportStore.createSession({
        conversationId: linkedConversationId,
        ticketId: linkedTicketId,
        studentOwnerType: ownerType,
        studentOwnerId: ownerId,
        studentLabel,
        requestedModes: modesToEnsure,
        issueSummary,
      });
      createdNew = true;
    } else {
      session = liveSupportStore.upgradeRequestedModes(session.id, modesToEnsure) ?? session;
    }

    const claimed = liveSupportStore.acceptSession({
      sessionId: session.id,
      officerId: user.id,
      officerName: user.name,
    });
    const finalSession = claimed.ok ? claimed.session : session;

    emitStudentIncomingCall({
      ownerType: finalSession.studentOwnerType,
      ownerId: finalSession.studentOwnerId,
      session: finalSession,
      callKind,
      callerName: user.name,
    });

    broadcastToSession(finalSession.id, {
      type: 'session:accepted',
      session: finalSession,
    });
    broadcastSessionSnapshot(finalSession.id);
    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.status(createdNew ? 201 : 200).json({
      session: finalSession,
      studentOnline: isStudentOnlineInLobby(finalSession.studentOwnerType, finalSession.studentOwnerId),
      ...liveSupportStore.getSessionHydratedDetail(finalSession.id),
    });
  });

  // Officer rings the student on an existing open live session
  app.post('/api/live-support/sessions/:id/ring-student', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    const session = liveSupportStore.getSessionById(req.params.id);
    if (
      !session ||
      session.status === 'ENDED' ||
      session.status === 'CANCELLED' ||
      session.status === 'FAILED'
    ) {
      res.status(404).json({ error: 'Active live support session not found.' });
      return;
    }
    const rawKind = String(req.body?.callKind || 'audio_call');
    const callKind: 'audio_call' | 'video_call' | 'screen_share' =
      rawKind === 'video_call'
        ? 'video_call'
        : rawKind === 'screen_share'
          ? 'screen_share'
          : 'audio_call';

    const modesToEnsure: LiveSupportMode[] =
      callKind === 'video_call'
        ? ['video', 'audio', 'file_transfer']
        : callKind === 'screen_share'
          ? ['screen_share', 'audio', 'file_transfer']
          : ['audio', 'file_transfer'];
    const upgradedSession =
      liveSupportStore.upgradeRequestedModes(session.id, modesToEnsure) ?? session;

    emitStudentIncomingCall({
      ownerType: upgradedSession.studentOwnerType,
      ownerId: upgradedSession.studentOwnerId,
      session: upgradedSession,
      callKind,
      callerName: user.name,
    });
    broadcastSessionSnapshot(upgradedSession.id);
    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });
    res.json({
      ok: true,
      session: upgradedSession,
      studentOnline: isStudentOnlineInLobby(
        upgradedSession.studentOwnerType,
        upgradedSession.studentOwnerId
      ),
    });
  });

  // Student answers an incoming officer call
  app.post('/api/live-support/sessions/:id/answer-student', requireActiveVerifiedAccount, (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed || access.role !== 'student') {
      res.status(403).json({ error: 'Only the student participant can answer this call.' });
      return;
    }
    const session = liveSupportStore.getSessionById(req.params.id);
    if (
      !session ||
      session.status === 'ENDED' ||
      session.status === 'CANCELLED' ||
      session.status === 'FAILED'
    ) {
      res.status(404).json({ error: 'Live session has already ended.' });
      return;
    }
    clearStudentIncomingCall(session.studentOwnerType, session.studentOwnerId, session.id, 'Answered');
    const updated =
      session.status === 'ASSIGNED' || session.status === 'REQUESTED'
        ? liveSupportStore.markSessionConnectingOrActive({
            sessionId: session.id,
            status: 'CONNECTING',
          }) ?? session
        : session;

    broadcastToSession(session.id, {
      type: 'session:student_answered',
      sessionId: session.id,
      studentName: access.actorName,
      session: updated,
    });
    broadcastSessionSnapshot(session.id);
    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });
    res.json({ session: updated });
  });

  // Student declines an incoming officer call
  app.post('/api/live-support/sessions/:id/decline', (req, res) => {
    const access = resolveParticipantAccess(req, req.params.id);
    if (!access.allowed || access.role !== 'student') {
      res.status(403).json({ error: 'Only the student participant can decline this call.' });
      return;
    }
    const session = liveSupportStore.getSessionById(req.params.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }
    clearStudentIncomingCall(session.studentOwnerType, session.studentOwnerId, session.id, 'Declined by student');
    liveSupportStore.addEvent({
      sessionId: session.id,
      actorRole: 'student',
      actorId: access.actorId,
      actorName: access.actorName,
      eventType: 'student_declined_call',
      summary: `${access.actorName} declined the incoming call`,
    });
    broadcastToSession(session.id, {
      type: 'session:student_declined',
      sessionId: session.id,
      studentName: access.actorName,
    });
    res.json({ ok: true });
  });

  // ==========================================================
  // ADMIN MONITORING, FORCE-END & SETTINGS
  // ==========================================================

  app.get('/api/admin/live-support/sessions', requireSupportViewer, (req, res) => {
    const rawFilter = String(req.query?.filter || 'all');
    const statusFilter =
      rawFilter === 'active' || rawFilter === 'history' ? rawFilter : 'all';
    const rawLimit = Number(req.query?.limit || 80);
    const sessions = liveSupportStore.listAdminSessions({
      statusFilter,
      limit: Number.isFinite(rawLimit) ? rawLimit : 80,
    });
    const officers = liveSupportStore.listOfficerAvailabilities();
    res.json({ sessions, officers });
  });

  app.post(
    '/api/admin/live-support/sessions/:id/monitor-token',
    requireSupportViewer,
    async (req, res) => {
      const session = liveSupportStore.getSessionById(req.params.id);
      if (!session) {
        res.status(404).json({ error: 'Live support session not found.' });
        return;
      }
      const user = req.identity!.user!;
      const monitorRole: 'admin_monitor' | 'viewer_monitor' =
        user.role === 'admin' || user.supportRole === 'super_admin' || user.supportRole === 'admin'
          ? 'admin_monitor'
          : 'viewer_monitor';

      const media = await mintLiveKitParticipantToken({
        roomName: session.livekitRoomName,
        identity: `${monitorRole}:${user.id}`,
        displayName: `${user.name} (Supervisor)`,
        role: monitorRole,
      });

      res.json({
        session,
        role: monitorRole,
        ...media,
      });
    }
  );

  app.post('/api/admin/live-support/sessions/:id/force-end', requireAdmin, (req, res) => {
    const user = req.identity!.user!;
    const session = liveSupportStore.endSession({
      sessionId: req.params.id,
      endedByRole: 'admin',
      actorId: user.id,
      actorName: user.name,
      reason:
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim().slice(0, 300)
          : 'Force-terminated by administrator',
    });

    if (!session) {
      res.status(404).json({ error: 'Live support session not found.' });
      return;
    }

    storage.addSupportAuditLog({
      conversationId: session.conversationId,
      ticketId: session.ticketId,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role === 'admin' ? 'super_admin' : user.supportRole,
      action: 'admin_force_ended_live_session',
      summary: `${user.name} force-ended live session ${session.sessionCode}`,
    });

    clearStudentIncomingCall(
      session.studentOwnerType,
      session.studentOwnerId,
      session.id,
      'Force-ended by administrator'
    );

    broadcastToSession(session.id, {
      type: 'session:ended',
      session,
      endedBy: user.name,
      forced: true,
    });
    broadcastSessionSnapshot(session.id);
    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({ session });
  });

  app.delete('/api/admin/live-support/sessions/:id', requireSupportResponder, (req, res) => {
    const user = req.identity!.user!;
    const existing = liveSupportStore.getSessionById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Live support session not found.' });
      return;
    }

    clearStudentIncomingCall(
      existing.studentOwnerType,
      existing.studentOwnerId,
      existing.id,
      'Removed by administrator'
    );

    broadcastToSession(existing.id, {
      type: 'session:ended',
      session: { ...existing, status: 'ENDED' },
      endedBy: user.name,
      forced: true,
    });

    const deleted = liveSupportStore.deleteSession(existing.id);
    if (!deleted) {
      res.status(404).json({ error: 'Live support session not found.' });
      return;
    }

    storage.addSupportAuditLog({
      conversationId: deleted.conversationId,
      ticketId: deleted.ticketId,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role === 'admin' ? 'super_admin' : user.supportRole,
      action: 'deleted_live_support_session',
      summary: `${user.name} removed live session ${deleted.sessionCode} (${deleted.studentLabel})`,
    });

    broadcastToStaffLobby({
      type: 'lobby:queue_updated',
      queue: liveSupportStore.listQueueSessions(),
      officers: liveSupportStore.listOfficerAvailabilities(),
    });

    res.json({ ok: true, id: deleted.id });
  });

  app.get('/api/admin/live-support/settings', requireSupportViewer, (_req, res) => {
    res.json({ settings: liveSupportStore.getSettings() });
  });

  app.put('/api/admin/live-support/settings', requireAdmin, (req, res) => {
    const updated = liveSupportStore.updateSettings(req.body || {});
    const user = req.identity!.user!;
    storage.addSupportAuditLog({
      conversationId: null,
      ticketId: null,
      actorUserId: user.id,
      actorName: user.name,
      actorRole: user.role === 'admin' ? 'super_admin' : user.supportRole,
      action: 'updated_live_support_settings',
      summary: `${user.name} updated Live Support Engine settings`,
    });
    res.json({ settings: updated });
  });
}
