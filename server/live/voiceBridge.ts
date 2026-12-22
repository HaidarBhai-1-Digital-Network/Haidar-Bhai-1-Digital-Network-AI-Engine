import {
  ActivityHandling,
  EndSensitivity,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
} from '@google/genai';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import {
  classifyProviderError,
  createGeminiClientWithKey,
  recordCandidateFailure,
  recordCandidateSuccess,
  resolveExecutionCandidates,
} from '../ai/keyPool.ts';
import {
  buildOfficialSystemPrompt,
  stripMarkerTokensFromText,
} from '../ai/provider.ts';
import { storage } from '../db.ts';
import {
  ensureFreshExternalWebsiteSync,
  resolveExternalWebsiteContext,
} from '../services/websiteKnowledge.ts';
import { broadcastToStaffLobby, emitAdminStudentActivity } from './liveSupportHub.ts';
import { liveSupportStore } from './liveSupportStore.ts';
import {
  canUserUseSharedAdminKeyPool,
  GUEST_COOKIE_NAME,
  hashSessionToken,
  isPendingOrRejectedPaidStudent,
  USER_COOKIE_NAME,
  verifySignedGuestId,
} from '../security.ts';
import {
  buildStructuredEscalationEvent,
  detectAssistantPromisedOfficer,
  detectPreStreamEscalation,
  generateEscalationSummaryAndSuggestion,
  getStudentEscalationNotice,
  getSupportUnavailableNotice,
  isLikelyEnglishMessage,
  redactSensitiveText,
  type EscalationDecision,
} from '../services/supportEscalation.ts';
import type {
  ConversationRecord,
  MessageRecord,
  OwnerType,
  VoiceLanguagePreference,
} from '../types.ts';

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

interface VoiceAuthContext {
  authorized: boolean;
  subjectId: string;
  ownerType: OwnerType;
  allowSharedFallback: boolean;
  requestedLang?: VoiceLanguagePreference;
  conversationId?: string;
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

function authenticateUpgradeRequest(req: IncomingMessage): VoiceAuthContext {
  const url = safeParseUpgradeUrl(req);
  if (!url) {
    return { authorized: false, subjectId: '', ownerType: 'guest', allowSharedFallback: false };
  }
  const cookies = parseRawCookieHeader(req.headers.cookie);
  const rawLang = url.searchParams.get('lang');
  const requestedLang: VoiceLanguagePreference | undefined =
    rawLang === 'bn' || rawLang === 'en' || rawLang === 'auto' ? rawLang : undefined;
  const rawConvId = url.searchParams.get('conversationId')?.trim() || undefined;

  const sessionToken = url.searchParams.get('sessionToken') || cookies[USER_COOKIE_NAME] || '';
  if (sessionToken) {
    const user = storage.findSessionUser(hashSessionToken(sessionToken));
    if (user) {
      if (!user.isActive || isPendingOrRejectedPaidStudent(user)) {
        return {
          authorized: false,
          subjectId: '',
          ownerType: 'user',
          allowSharedFallback: false,
        };
      }
      return {
        authorized: true,
        subjectId: user.id,
        ownerType: 'user',
        allowSharedFallback: canUserUseSharedAdminKeyPool(user),
        requestedLang,
        conversationId: rawConvId,
      };
    }
  }

  const guestToken = url.searchParams.get('guestToken') || cookies[GUEST_COOKIE_NAME] || '';
  if (guestToken) {
    const guestId = verifySignedGuestId(guestToken);
    if (guestId) {
      return {
        authorized: true,
        subjectId: guestId,
        ownerType: 'guest',
        allowSharedFallback: false,
        requestedLang,
        conversationId: rawConvId,
      };
    }
  }

  return { authorized: false, subjectId: '', ownerType: 'guest', allowSharedFallback: false };
}

function deriveVoiceConversationTitle(prompt: string): string {
  const cleaned = prompt.replace(/\s+/g, ' ').trim();
  if (!cleaned) return 'Voice Conversation';
  if (cleaned.length <= 48) return cleaned;
  const sliced = cleaned.slice(0, 48);
  const lastSpace = sliced.lastIndexOf(' ');
  return (lastSpace > 20 ? sliced.slice(0, lastSpace) : sliced) + '…';
}

function appendTranscriptChunk(existing: string, chunk: string): string {
  if (!chunk) return existing;
  if (!existing) return chunk;
  if (/^\s/.test(chunk) || /\s$/.test(existing) || /^[।,.!?;:)]/.test(chunk)) {
    return existing + chunk;
  }
  return `${existing} ${chunk}`;
}

function buildVoiceMemoryContext(messages: MessageRecord[]): {
  memorySummary: string;
  liveTurns: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }>;
} {
  if (messages.length === 0) {
    return { memorySummary: '', liveTurns: [] };
  }

  const recent = messages.slice(-20);
  const summaryLines: string[] = [];
  const liveTurns: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const msg of recent) {
    if (msg.senderType === 'system') continue;
    const cleanedText =
      msg.role === 'assistant' ? stripMarkerTokensFromText(msg.content) : msg.content.trim();
    const imgCount =
      msg.role === 'user' ? (msg.attachments ?? []).filter((a) => a.kind === 'image').length : 0;
    const audioCount =
      msg.role === 'user' ? (msg.attachments ?? []).filter((a) => a.kind === 'audio').length : 0;
    const noteParts: string[] = [];
    if (imgCount > 0) noteParts.push(`[User attached ${imgCount} screenshot(s)]`);
    if (audioCount > 0) noteParts.push(`[User sent ${audioCount} audio voice message(s)]`);
    const attachmentNote = noteParts.length > 0 ? `${noteParts.join(' ')} ` : '';
    const fullEntry = `${attachmentNote}${cleanedText}`.trim();
    if (!fullEntry) continue;

    const speakerLabel =
      msg.senderType === 'officer'
        ? `Official Student Support Officer (${msg.officerName || 'Support Team'})`
        : msg.role === 'assistant'
          ? 'Assistant'
          : 'Student';
    const clippedForSummary = fullEntry.length > 600 ? `${fullEntry.slice(0, 600)}…` : fullEntry;
    summaryLines.push(`${speakerLabel}: ${clippedForSummary}`);

    const turnRole: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';
    const turnText =
      msg.senderType === 'officer'
        ? `[Official Student Support Officer (${msg.officerName || 'Support Team'})]: ${fullEntry.length > 1500 ? `${fullEntry.slice(0, 1500)}…` : fullEntry}`
        : fullEntry.length > 1500
          ? `${fullEntry.slice(0, 1500)}…`
          : fullEntry;
    const lastTurn = liveTurns[liveTurns.length - 1];
    if (lastTurn && lastTurn.role === turnRole) {
      lastTurn.parts.push({ text: turnText });
    } else {
      liveTurns.push({ role: turnRole, parts: [{ text: turnText }] });
    }
  }

  // Keep memorySummary compact (~6000 chars max)
  let memorySummary = summaryLines.join('\n');
  if (memorySummary.length > 6000) {
    memorySummary = memorySummary.slice(memorySummary.length - 6000);
  }

  return { memorySummary, liveTurns };
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function extractErrorText(err: unknown): string {
  if (!err) return '';
  if (typeof err === 'string') return err;
  if (err instanceof Error) return err.message;
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.message === 'string' && obj.message) return obj.message;
    if (obj.error) {
      const nested = extractErrorText(obj.error);
      if (nested) return nested;
    }
    if (typeof obj.reason === 'string' && obj.reason) return obj.reason;
    try {
      const serialized = JSON.stringify(obj);
      if (serialized && serialized !== '{}') return serialized;
    } catch {
      // Ignore JSON serialization error
    }
  }
  return String(err);
}

function formatLiveError(err: unknown): string {
  const raw = extractErrorText(err);
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('API_KEY_INVALID')) {
    return 'Voice service authentication failed. Please check your Gemini API Key in the API Keys panel.';
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return 'Voice API quota or rate limit reached across active Gemini keys. Please try again shortly or add another Gemini key.';
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return `Live voice model unavailable: ${raw}`;
  }
  return raw || 'Unable to establish real-time voice session.';
}

export function attachVoiceWebSocketServer(httpServer: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const url = safeParseUpgradeUrl(req);
    if (!url || url.pathname !== '/ws/live-voice') {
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

  wss.on(
    'connection',
    async (clientWs: WebSocket, _req: IncomingMessage, auth: VoiceAuthContext) => {
      const settings = storage.getSystemSettings();
      const voiceLanguage: VoiceLanguagePreference =
        auth.requestedLang || settings.defaultVoiceLanguage || 'bn';

      if (!settings.featureSettings.voiceInput || !settings.featureSettings.voiceResponses) {
        sendJson(clientWs, {
          type: 'error',
          error: 'Real-time voice conversation is currently disabled by an administrator.',
        });
        clientWs.close();
        return;
      }

      let activeConversation: ConversationRecord | null = auth.conversationId
        ? storage.getConversationForOwner(auth.conversationId, auth.subjectId, auth.ownerType)
        : null;

      // Enforce conversation-level human support pause in voice mode
      if (
        activeConversation &&
        (activeConversation.supportState === 'WAITING_FOR_HUMAN' ||
          activeConversation.supportState === 'HUMAN_ACTIVE')
      ) {
        const pausedMessage =
          voiceLanguage === 'en'
            ? 'Your request has already reached our support officers and is waiting for a reply. Please wait patiently—an officer will reach out to you very soon, and voice assistance is temporarily paused while your ticket is with the team.'
            : 'আপনার অনুরোধটি ইতিমধ্যে আমাদের সাপোর্ট অফিসারদের কাছে পৌঁছে গেছে। অ্যাডমিন প্যানেলে অফিসাররা ব্যস্ত থাকায় উত্তর দিতে সামান্য সময় লাগতে পারে—অনুগ্রহ করে ধৈর্য ধরে অপেক্ষা করুন। একজন অফিসার খুব দ্রুত আপনার সাথে যোগাযোগ করবেন, তাই এই সময়ে ভয়েস সহায়তা সাময়িকভাবে বন্ধ রাখা হয়েছে।';
        sendJson(clientWs, {
          type: 'paused',
          supportState: activeConversation.supportState,
          conversationId: activeConversation.id,
          message: pausedMessage,
        });
        clientWs.close();
        return;
      }

      const priorMessages = activeConversation
        ? storage.listRecentMessages(activeConversation.id, 24)
        : [];
      const { memorySummary, liveTurns } = buildVoiceMemoryContext(priorMessages);

      let turnInputBuf = '';
      let turnOutputBuf = '';
      let isEscalatingVoice = false;

      const flushCompletedVoiceTurn = () => {
        const userText = turnInputBuf.trim();
        const assistantText = turnOutputBuf.trim();
        if (!userText && !assistantText) return;

        turnInputBuf = '';
        turnOutputBuf = '';

        try {
          if (!activeConversation) {
            activeConversation = storage.createConversation({
              ownerId: auth.subjectId,
              ownerType: auth.ownerType,
              title: deriveVoiceConversationTitle(userText || 'Voice Conversation'),
              model: settings.defaultModel,
            });
          } else if (
            userText &&
            (activeConversation.title === 'New Chat' ||
              activeConversation.title === 'New Conversation')
          ) {
            activeConversation =
              storage.updateConversation(
                activeConversation.id,
                auth.subjectId,
                auth.ownerType,
                { title: deriveVoiceConversationTitle(userText) }
              ) ?? activeConversation;
          }

          if (userText) {
            storage.addMessage({
              conversationId: activeConversation.id,
              role: 'user',
              content: redactSensitiveText(userText),
              model: null,
              status: 'complete',
            });
          }

          if (assistantText) {
            storage.addMessage({
              conversationId: activeConversation.id,
              role: 'assistant',
              content: redactSensitiveText(assistantText),
              model: 'gemini-3.8-live',
              status: 'complete',
            });
          }

          sendJson(clientWs, {
            type: 'conversationSync',
            conversationId: activeConversation.id,
          });
        } catch (persistErr) {
          console.error('[VoiceBridge] Failed to persist voice turn:', persistErr);
        }
      };

      let liveSession: Awaited<ReturnType<ReturnType<typeof createGeminiClientWithKey>['live']['connect']>> | null =
        null;
      let isClosed = false;
      let receivedError = false;

      const executeVoiceEscalation = async (
        spokenStudentText: string,
        assistantSpokenText: string,
        closeAfter: boolean
      ) => {
        if (!activeConversation || isEscalatingVoice) return;
        const freshMessages = storage.listRecentMessages(activeConversation.id, 20);
        let decision: EscalationDecision = spokenStudentText
          ? detectPreStreamEscalation(freshMessages, 'voice')
          : {
              shouldEscalate: false,
              priority: 'normal',
              reasonType: 'none',
              reasonCode: 'none',
              reasonHintBn: '',
              needsScreenshot: false,
            };

        if (!decision.shouldEscalate && assistantSpokenText && detectAssistantPromisedOfficer(assistantSpokenText)) {
          decision = {
            shouldEscalate: true,
            priority: 'urgent',
            reasonType: 'explicit_human_request',
            reasonCode: 'student_requested_officer',
            reasonHintBn: 'ভয়েস কথোপকথনে ছাত্র সাপোর্ট অফিসারের সহায়তা চেয়েছেন।',
            needsScreenshot: false,
          };
        }

        if (!decision.shouldEscalate) return;
        isEscalatingVoice = true;
        const latestUserMsg = [...freshMessages].reverse().find((m) => m.role === 'user');
        const effectiveStudentText = spokenStudentText || latestUserMsg?.content || 'Voice Officer Request';
        const isEn = isLikelyEnglishMessage(effectiveStudentText);

        try {
          const payload = await generateEscalationSummaryAndSuggestion({
            history: freshMessages,
            companyProfile: storage.getCompanyProfile(),
            courses: storage.listCourses(true),
            decision,
          });
          const ticket = storage.upsertEscalationTicket({
            conversationId: activeConversation.id,
            channel: 'voice',
            priority: payload.priority,
            requestType: 'human_support_request',
            reasonCode: decision.reasonCode,
            lastStudentMessageId: latestUserMsg?.id ?? null,
            notificationStatus: 'published',
            escalationReasonBn: payload.escalationReasonBn,
            summaryProblemBn: payload.summaryProblemBn,
            summaryAiTriedBn: payload.summaryAiTriedBn,
            summaryNeededBn: payload.summaryNeededBn,
            summaryNextStepBn: payload.summaryNextStepBn,
            suggestedReply: payload.suggestedReply,
            needsScreenshot: payload.needsScreenshot,
            hasScreenshot: freshMessages.some(
              (m) => m.role === 'user' && (m.attachments ?? []).some((a) => a.kind === 'image')
            ),
            latestStudentMessage: redactSensitiveText(effectiveStudentText),
          });
          const structuredEvent = buildStructuredEscalationEvent({
            conversationId: activeConversation.id,
            reasonCode: decision.reasonCode,
            priority: ticket.priority,
            createdAt: ticket.escalatedAt,
          });
          storage.addSupportAuditLog({
            conversationId: activeConversation.id,
            ticketId: ticket.id,
            actorUserId: auth.subjectId,
            actorName: ticket.studentLabel,
            actorRole: 'system_escalation',
            action:
              decision.reasonCode === 'student_requested_officer'
                ? 'student_requested_officer'
                : 'escalated_to_human',
            summary: `Voice escalation [${structuredEvent.type}] (${ticket.priority}): ${ticket.escalationReasonBn}`,
          });
          emitAdminStudentActivity({
            activityKind: 'support_ticket',
            isCall: false,
            conversationId: activeConversation.id,
            studentLabel: ticket.studentLabel,
            previewText: ticket.summaryProblemBn || ticket.latestStudentMessage || 'নতুন ভয়েস সাপোর্ট অনুরোধ',
          });
          broadcastToStaffLobby({
            type: 'lobby:queue_updated',
            queue: liveSupportStore.listQueueSessions(),
          });

          const noticeText = getStudentEscalationNotice(isEn);
          storage.addMessage({
            conversationId: activeConversation.id,
            role: 'assistant',
            senderType: 'system',
            content: noticeText,
            model: null,
            status: 'complete',
          });

          if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
            sendJson(clientWs, {
              type: 'escalated',
              supportState: 'WAITING_FOR_HUMAN',
              conversationId: activeConversation.id,
              supportRequestId: ticket.id,
              message: noticeText,
              speakConfirmation: true,
            });
          }
          if (closeAfter) {
            closeAll();
          }
        } catch (escErr) {
          console.error('[VoiceBridge] Voice escalation failed:', escErr);
          const failMsg = getSupportUnavailableNotice(isEn);
          if (!isClosed && clientWs.readyState === WebSocket.OPEN) {
            sendJson(clientWs, {
              type: 'escalationError',
              conversationId: activeConversation.id,
              message: failMsg,
            });
          }
        }
      };

      const closeAll = () => {
        if (isClosed) return;
        const pendingStudentText = turnInputBuf.trim();
        const pendingAssistantText = turnOutputBuf.trim();
        flushCompletedVoiceTurn();
        if ((pendingStudentText || pendingAssistantText) && activeConversation && !isEscalatingVoice) {
          void executeVoiceEscalation(pendingStudentText, pendingAssistantText, false);
        }
        isClosed = true;
        try {
          liveSession?.close();
        } catch {
          // Ignore close errors
        }
        liveSession = null;
        if (clientWs.readyState === WebSocket.OPEN || clientWs.readyState === WebSocket.CONNECTING) {
          clientWs.close();
        }
      };

      clientWs.on('close', closeAll);
      clientWs.on('error', closeAll);

      clientWs.on('message', (rawData) => {
        if (!liveSession || isClosed) return;
        try {
          const msg = JSON.parse(rawData.toString());
          if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
            liveSession.sendRealtimeInput({
              audio: { data: msg.data, mimeType: 'audio/pcm;rate=16000' },
            });
          } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
            const trimmed = msg.text.trim();
            turnInputBuf = appendTranscriptChunk(turnInputBuf, trimmed);
            liveSession.sendClientContent({
              turns: [{ role: 'user', parts: [{ text: trimmed }] }],
              turnComplete: true,
            });
          } else if (msg.type === 'end') {
            closeAll();
          }
        } catch (err) {
          console.error('[VoiceBridge] Client message error:', err);
        }
      });

      try {
        const geminiCandidates = resolveExecutionCandidates({
          ownerId: auth.subjectId,
          ownerType: auth.ownerType,
          preferredProviders: ['gemini'],
          allowSharedFallback: auth.allowSharedFallback,
        }).filter((c) => c.provider === 'gemini');

        if (geminiCandidates.length === 0) {
          throw new Error(
            auth.allowSharedFallback
              ? 'কোনো Gemini API Key পাওয়া যায়নি। API Keys প্যানেল থেকে অন্তত একটি Gemini Key যুক্ত করুন।'
              : 'ফ্রি স্টুডেন্ট প্ল্যানে AI Voice ব্যবহার করতে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব কমপক্ষে ১টি Gemini API Key যুক্ত করুন—অথবা Paid Student হিসেবে আপনার Order / Transaction ID ভেরিফাই করুন।'
          );
        }

        const companyProfile = storage.getCompanyProfile();
        const courses = storage.listCourses(true);
        const softwareResources = storage.listSoftwareResources(true);
        const softwareStoreItems = storage.listSoftwareStoreItems(true);
        const softwareStorePayment = storage.getSoftwareStorePaymentSettings();
        const knowledge = storage.listKnowledge(true);
        await ensureFreshExternalWebsiteSync({
          featureEnabled: settings.featureSettings.websiteIntegration,
          waitMs: 900,
        });
        const externalWebsiteCtx = resolveExternalWebsiteContext({
          featureEnabled: settings.featureSettings.websiteIntegration,
        });
        const voiceOwnerKey = `${auth.ownerType}:${auth.subjectId}`;
        const voiceKeySummary = storage.getOperationalKeySummary(
          voiceOwnerKey,
          auth.allowSharedFallback
        );
        const systemInstruction = buildOfficialSystemPrompt(
          settings.systemInstructions,
          companyProfile,
          courses,
          knowledge,
          {
            voiceMode: true,
            voiceLanguage,
            softwareResources,
            softwareStoreItems,
            softwareStorePayment,
            externalWebsitePromptSection: externalWebsiteCtx.promptSection || undefined,
            voiceConversationMemory: memorySummary || undefined,
            studentKeySummary: {
              geminiFilled: voiceKeySummary.studentGeminiConfigured,
              groqFilled: voiceKeySummary.studentGroqConfigured,
              emptyCount: voiceKeySummary.studentEmptySlotsCount,
              allFilled: voiceKeySummary.studentAllSlotsFilled,
            },
          }
        );

        const languageHints =
          voiceLanguage === 'bn'
            ? ['bn-BD']
            : voiceLanguage === 'en'
              ? ['en-US']
              : ['bn-BD', 'en-US'];

        let connectedCandidate = geminiCandidates[0];
        let lastConnectErr: unknown = null;

        for (const candidate of geminiCandidates) {
          if (isClosed) return;
          try {
            const ai = createGeminiClientWithKey(candidate.apiKey, { apiVersion: 'v1beta' });
            liveSession = await ai.live.connect({
              model: 'gemini-3.8-live',
              config: {
                responseModalities: [Modality.AUDIO],
                speechConfig: {
                  voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Zephyr' } },
                  ...(voiceLanguage === 'bn' ? { languageCode: 'bn' } : voiceLanguage === 'en' ? { languageCode: 'en' } : {}),
                },
                inputAudioTranscription: {
                  languageCodes: languageHints,
                },
                outputAudioTranscription: {},
                realtimeInputConfig: {
                  automaticActivityDetection: {
                    startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                    endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                    prefixPaddingMs: 120,
                    silenceDurationMs: 280,
                  },
                  activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
                },
                systemInstruction,
              },
              callbacks: {
                onmessage: (message: LiveServerMessage) => {
                  const content = message.serverContent;
                  if (!content) return;

                  if (content.inputTranscription?.text) {
                    turnInputBuf = appendTranscriptChunk(turnInputBuf, content.inputTranscription.text);
                    sendJson(clientWs, {
                      type: 'inputTranscript',
                      text: content.inputTranscription.text,
                    });
                  }

                  if (content.outputTranscription?.text) {
                    const cleanedTranscript = stripMarkerTokensFromText(
                      content.outputTranscription.text
                    );
                    if (cleanedTranscript) {
                      turnOutputBuf = appendTranscriptChunk(turnOutputBuf, cleanedTranscript);
                      sendJson(clientWs, {
                        type: 'outputTranscript',
                        text: cleanedTranscript,
                      });
                    }
                  }

                  for (const part of content.modelTurn?.parts ?? []) {
                    if (part.inlineData?.data) {
                      sendJson(clientWs, {
                        type: 'audio',
                        data: part.inlineData.data,
                      });
                    }
                  }

                  if (content.interrupted) {
                    flushCompletedVoiceTurn();
                    sendJson(clientWs, { type: 'interrupted' });
                  }

                  if (content.turnComplete) {
                    const spokenStudentText = turnInputBuf.trim();
                    const spokenAssistantText = turnOutputBuf.trim();
                    flushCompletedVoiceTurn();
                    sendJson(clientWs, { type: 'turnComplete' });

                    if (activeConversation && (spokenStudentText || spokenAssistantText) && !isEscalatingVoice) {
                      void executeVoiceEscalation(spokenStudentText, spokenAssistantText, true);
                    }
                  }
                },
                onerror: (errEvent: unknown) => {
                  receivedError = true;
                  const detail = extractErrorText(errEvent);
                  console.error('[VoiceBridge] Gemini Live error:', detail);
                  recordCandidateFailure(candidate, detail);
                  sendJson(clientWs, {
                    type: 'error',
                    error: formatLiveError(errEvent),
                  });
                },
                onclose: (closeEvent: unknown) => {
                  const evt = closeEvent as { code?: number; reason?: string; wasClean?: boolean } | undefined;
                  console.warn('[VoiceBridge] Gemini Live closed:', evt?.code, evt?.reason);
                  if (!isClosed) {
                    if (evt?.reason && !receivedError && evt.code !== 1000) {
                      recordCandidateFailure(candidate, evt.reason);
                      sendJson(clientWs, {
                        type: 'error',
                        error: formatLiveError(evt.reason),
                      });
                    } else {
                      sendJson(clientWs, { type: 'closed', code: evt?.code, reason: evt?.reason });
                    }
                    closeAll();
                  }
                },
              },
            });
            connectedCandidate = candidate;
            recordCandidateSuccess(candidate);
            break;
          } catch (connectErr) {
            lastConnectErr = connectErr;
            recordCandidateFailure(candidate, connectErr);
            const cls = classifyProviderError(connectErr);
            if (!cls.shouldRetryNextKey) {
              throw connectErr;
            }
          }
        }

        if (!liveSession) {
          throw lastConnectErr || new Error('Unable to establish real-time voice session.');
        }

        void connectedCandidate;

        if (isClosed) {
          try {
            liveSession.close();
          } catch {
            // Ignore close errors
          }
          liveSession = null;
          return;
        }

        // Prefill recent text chat turns into the Gemini Live session context without triggering a premature turn
        if (liveTurns.length > 0) {
          try {
            liveSession.sendClientContent({
              turns: liveTurns,
              turnComplete: false,
            });
          } catch (prefillErr) {
            console.warn(
              '[VoiceBridge] Non-fatal: sendClientContent prefill skipped; using systemInstruction memory:',
              prefillErr
            );
          }
        }

        sendJson(clientWs, {
          type: 'ready',
          model: 'gemini-3.8-live',
          language: voiceLanguage,
          conversationId: activeConversation?.id ?? null,
          loadedHistoryCount: priorMessages.length,
        });
      } catch (err) {
        console.error('[VoiceBridge] Failed to connect Gemini Live:', err);
        sendJson(clientWs, { type: 'error', error: formatLiveError(err) });
        closeAll();
      }
    }
  );
}
