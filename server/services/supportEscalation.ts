import {
  classifyProviderError,
  createGeminiClientWithKey,
  generateGroqText,
  recordCandidateFailure,
  recordCandidateSuccess,
  resolveExecutionCandidates,
} from '../ai/keyPool.ts';
import { stripMarkerTokensFromText } from '../ai/provider.ts';
import type {
  CompanyProfile,
  CourseRecord,
  MessageRecord,
  SupportChannel,
  SupportPriority,
  SupportTicketRecord,
} from '../types.ts';

async function generateWithFailover(params: {
  prompt: string;
  jsonMode?: boolean;
  timeoutMs?: number;
  imagePart?: { mimeType: string; data: string };
}): Promise<string> {
  const candidates = resolveExecutionCandidates({
    preferredProviders: ['gemini', 'groq'],
  });
  if (candidates.length === 0) {
    throw new Error('No API keys available for support AI.');
  }

  let lastErr: unknown = new Error('Support AI request failed.');
  for (const candidate of candidates) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 9000);
    try {
      if (candidate.provider === 'gemini') {
        const ai = createGeminiClientWithKey(candidate.apiKey);
        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
        if (params.imagePart) {
          parts.push({ inlineData: params.imagePart });
        }
        parts.push({ text: params.prompt });

        const geminiModels = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];
        let geminiSuccessText: string | null = null;
        let lastGeminiErr: unknown = null;
        for (const model of geminiModels) {
          try {
            const response = await ai.models.generateContent({
              model,
              contents: [{ role: 'user', parts }],
              config: {
                ...(params.jsonMode ? { responseMimeType: 'application/json' } : {}),
                abortSignal: controller.signal,
              },
            });
            geminiSuccessText = response.text?.trim() || '';
            break;
          } catch (gErr) {
            lastGeminiErr = gErr;
            const gCls = classifyProviderError(gErr);
            if (gCls.isRateLimit || gCls.isAuthError) {
              throw gErr;
            }
          }
        }
        if (geminiSuccessText === null) {
          throw lastGeminiErr ?? new Error('Gemini support escalation generation failed.');
        }
        clearTimeout(timer);
        recordCandidateSuccess(candidate);
        return geminiSuccessText;
      }

      const text = await generateGroqText({
        apiKey: candidate.apiKey,
        prompt: params.prompt,
        jsonMode: params.jsonMode,
        signal: controller.signal,
        imageDataUrl: params.imagePart
          ? `data:${params.imagePart.mimeType};base64,${params.imagePart.data}`
          : undefined,
      });
      clearTimeout(timer);
      recordCandidateSuccess(candidate);
      return text;
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      const classification = classifyProviderError(err);
      recordCandidateFailure(candidate, err);
      if (classification.shouldRetryNextKey) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export function redactSensitiveText(input: string): string {
  if (!input) return '';
  let out = input;
  // Google / OpenAI / GitHub / Slack / generic API keys & bearer tokens
  out = out.replace(/\bAIza[0-9A-Za-z\-_]{20,}\b/g, '[REDACTED_API_KEY]');
  out = out.replace(/\bsk-[0-9A-Za-z\-_]{16,}\b/g, '[REDACTED_KEY]');
  out = out.replace(/\bgh[pousr]_[0-9A-Za-z]{20,}\b/g, '[REDACTED_TOKEN]');
  out = out.replace(/\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED_TOKEN]');
  // Passwords, OTPs, PINs labeled in text
  out = out.replace(
    /((?:password|passcode|পাসওয়ার্ড|পাসওয়ার্ড|otp|ওটিপি|pin|পিন|api\s*key|token|secret)\s*[:=ঃ-]\s*)([^\s,।\n]{2,})/gi,
    '$1[REDACTED]'
  );
  // Standalone 13-19 digit card-like numbers
  out = out.replace(/\b(?:\d[ -]?){13,19}\b/g, '[REDACTED_NUMBER]');
  return out.trim();
}

export function isLikelyEnglishMessage(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return false;
  const hasBengali = /[\u0980-\u09FF]/.test(cleaned);
  if (hasBengali) return false;
  return /[a-zA-Z]/.test(cleaned);
}

export function getStudentEscalationNotice(isEnglish: boolean): string {
  if (isEnglish) {
    return 'Your request has been safely delivered to our official support team. Since our officers are currently assisting other students, there may be a slight delay in replying. Please wait patiently—a support officer will review your message and contact you very soon. Kindly avoid clicking voice or assistant buttons repeatedly while waiting; you can still send extra details or screenshots below.';
  }
  return 'আপনার অনুরোধটি সফলভাবে আমাদের অফিসিয়াল সাপোর্ট টিমের কাছে পৌঁছেছে। অ্যাডমিন প্যানেলে দায়িত্বরত অফিসাররা বর্তমানে অন্যান্য শিক্ষার্থীদের সহায়তায় ব্যস্ত থাকায় উত্তর দিতে কিছুটা সময় লাগতে পারে। অনুগ্রহ করে ধৈর্য ধরে একটু অপেক্ষা করুন—একজন সাপোর্ট অফিসার খুব দ্রুত আপনার সাথে যোগাযোগ করবেন। এই সময়ে অনুগ্রহ করে বারবার ভয়েস বা এআই বাটনে ক্লিক করবেন না; কোনো অতিরিক্ত তথ্য বা ছবি পাঠাতে চাইলে নিচের বক্সে লিখে পাঠাতে পারেন।';
}

export function getSupportUnavailableNotice(isEnglish: boolean): string {
  if (isEnglish) {
    return 'Sorry, your support request could not be sent right now. Please try again in a moment.';
  }
  return 'দুঃখিত, এই মুহূর্তে সাপোর্ট অনুরোধ পাঠানো যাচ্ছে না। অনুগ্রহ করে কিছুক্ষণ পর আবার চেষ্টা করুন।';
}

export interface EscalationDecision {
  shouldEscalate: boolean;
  priority: SupportPriority;
  reasonType:
    | 'explicit_human_request'
    | 'repeated_failure'
    | 'payment_account_sensitive'
    | 'screenshot_unclear'
    | 'complaint_distress'
    | 'ai_flagged'
    | 'none';
  reasonCode:
    | 'student_requested_officer'
    | 'repeated_failure'
    | 'payment_account_sensitive'
    | 'screenshot_unclear'
    | 'complaint_distress'
    | 'ai_flagged'
    | 'none';
  reasonHintBn: string;
  needsScreenshot: boolean;
}

export interface StructuredHumanSupportRequest {
  type: 'human_support_request';
  conversationId: string;
  reason: string;
  priority: SupportPriority;
  status: 'waiting_for_human';
  createdAt: string;
}

export function buildStructuredEscalationEvent(params: {
  conversationId: string;
  reasonCode: string;
  priority: SupportPriority;
  createdAt?: string;
}): StructuredHumanSupportRequest {
  return {
    type: 'human_support_request',
    conversationId: params.conversationId,
    reason: params.reasonCode || 'student_requested_officer',
    priority: params.priority,
    status: 'waiting_for_human',
    createdAt: params.createdAt || new Date().toISOString(),
  };
}

const MIXED_OFFICER_ENTITY_PAT =
  '(?:মানুষ(?:ের)?|লোক(?:ের)?|অফিসার(?:ের)?|অ্যাডমিন(?:ের)?|এডমিন(?:ের)?|স্যার(?:ের)?|হায়দার\\s*ভাই(?:য়ের)?|সাপোর্ট\\s*(?:অফিসার|টিম|স্টাফ|মানুষ|লোক)(?:ের)?|কাউকে|কেউ|officer(?:\\s*এর)?|oficer|ofisar|admin(?:\\s*এর)?|admn|human|real\\s*person|live\\s*agent|agent|representative|staff|support\\s*(?:officer|team|staff|person|agent|rep)|haidar\\s*bhai)';

const MIXED_BENGALI_ACTION_PAT =
  '(?:কথা\\s*(?:বল|বলা|বলাও|বলব|বলতে|বলি|বলিয়ে|বলুন|বলো)|(?:সাথে|সঙ্গে|কাছে)\\s*(?:কথা|যুক্ত|পাঠাও|দিন|দাও)|সাহায্য|হেল্প|সহায়তা|সহযোগিতা|সাপোর্ট|যোগাযোগ|দাও|দিন|চাই|লাগবে|যুক্ত|পাঠাও|জানাও)';

const MIXED_OFFICER_FORWARD_RE = new RegExp(
  `${MIXED_OFFICER_ENTITY_PAT}[\\s\\S]{0,40}?${MIXED_BENGALI_ACTION_PAT}`,
  'i'
);

const MIXED_OFFICER_REVERSE_RE = new RegExp(
  `(?:একজন|সরাসরি|সাহায্য|হেল্প|সাপোর্ট|কথা\\s*(?:বল|বলা|বলাও|বলব|বলতে|বলি|বলিয়ে)|দাও|দিন)[\\s\\S]{0,30}?${MIXED_OFFICER_ENTITY_PAT}`,
  'i'
);

const BANGLISH_OFFICER_REQUEST_RE =
  /(?:\b(?:officer|oficer|ofisar|manush|manus|admn|admin|support\s*(?:officer|team|staff)|sir|haidar\s*bhai)\b[\s\S]{0,40}?\b(?:sathe|shathe|songe|shonge|kotha|bolao|bolte|boluk|bolbo|boli|help|sahajjo|sahayota|support|dao|den|chai|lagbe|connect|jogajog|kache)\b|\b(?:kotha\s*(?:bolao|bolte|boluk|boliye)|help\s*chai|support\s*chai|dao\s*ekjon)\b[\s\S]{0,30}?\b(?:officer|oficer|manush|manus|human|admin|staff|support|kew|kauke)\b|\b(?:amake|amk)\b[\s\S]{0,25}?\b(?:officer|manush|human|admin)\b[\s\S]{0,25}?\b(?:sathe|shathe|songe|dao|bolao|connect|help)\b)/i;

const ENGLISH_OFFICER_REQUEST_RE =
  /(?:(?:talk|speak|connect|transfer|forward|escalate|hand\s*over|hand\s*off|pass|put\s*me\s*through|route|switch)\s*(?:me\s*)?(?:to|with)\s*(?:a|an|the|your|any|some|real|live)?\s*(?:human|person|officer|agent|admin|representative|support\s*(?:staff|team|officer|person|agent|rep)|staff|someone|real\s*person|live\s*agent)|(?:need|want|give\s*me|call|get\s*me|ask|send)\s*(?:a|an|the|your|some)?\s*(?:human|real\s*person|officer|live\s*agent|support\s*(?:staff|officer|team|person|agent))|(?:human\s*(?:support|agent|officer|help|assistance|representative)|live\s*(?:support|agent|officer|human)|real\s*person|customer\s*support\s*officer)|(?:ask|tell|have)\s*(?:a|an|your|the)?\s*(?:human|officer|admin|support\s*(?:staff|team|officer))\s*(?:to\s*)?(?:contact|call|message|reply|talk\s*to)\s*me)/i;

export function isExplicitOfficerRequest(text: string): boolean {
  const normalized = text
    .replace(/[\u2018\u2019\u201C\u201D]/g, "'")
    .replace(/[-–—_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return false;
  return (
    MIXED_OFFICER_FORWARD_RE.test(normalized) ||
    MIXED_OFFICER_REVERSE_RE.test(normalized) ||
    BANGLISH_OFFICER_REQUEST_RE.test(normalized) ||
    ENGLISH_OFFICER_REQUEST_RE.test(normalized)
  );
}

const ASSISTANT_PROMISED_OFFICER_RE =
  /(?:খুব\s*শীঘ্রই\s*(?:একজন\s*)?(?:অফিসার|সাপোর্ট\s*অফিসার|টিম|officer)|(?:অফিসার|সাপোর্ট\s*টিম|support\s*officer)\s*(?:আপনার\s*)?(?:সাথে|সঙ্গে)\s*(?:কথা\s*বলবে|যোগাযোগ\s*করবে|উত্তর\s*দেবে)|support\s*queue[\s-]*তে\s*পাঠানো\s*হয়েছে|সাপোর্ট\s*টিম(?:ের)?\s*কাছে\s*পাঠানো\s*হয়েছে|(?:an\s+)?officer\s+will\s+(?:talk|speak|contact|reach\s*out|reply|respond)\s+(?:to\s+)?you|forwarded\s+(?:your\s+request\s+)?to\s+(?:an\s+)?(?:officer|human\s*support|support\s*queue))/i;

export function detectAssistantPromisedOfficer(text: string): boolean {
  const cleaned = stripMarkerTokensFromText(text).trim();
  if (!cleaned) return false;
  return ASSISTANT_PROMISED_OFFICER_RE.test(cleaned);
}

const URGENT_ACCOUNT_PAYMENT_RE =
  /(payment|bkash|nagad|rocket|বিকাশ|নগদ|রকেট|টাকা\s*পাঠ|পেমেন্ট|টাকা\s*কেটে|refund|রিফান্ড|ভর্তি\s*(?:সমস্যা|হয়নি|হচ্ছে\s*না|কনফার্ম)|admission\s*(?:issue|problem|not\s*confirmed)|account\s*(?:locked|blocked|suspended)|লগইন\s*হচ্ছে\s*না.*অ্যাকাউন্ট|অভিযোগ|complaint|scam|cheat|ফ্রড)/i;

const FAILURE_CONFUSION_RE =
  /(হচ্ছে\s*না|কাজ\s*করছে\s*না|পারছি\s*না|বুঝতে\s*পারছি\s*না|বুঝিনি|মিলছে\s*না|খুঁজে\s*পাচ্ছি\s*না|এখনো\s*(?:সমস্যা|ভুল|error)|আবার\s*(?:error|ভুল|সমস্যা)|কিছুই\s*হচ্ছে\s*না|screen-?এ\s*নেই|not\s*working|still\s*(?:not\s*working|stuck|failing|error|confused)|doesn'?t\s*work|can'?t\s*(?:find|understand|do|fix)|same\s*error|failed\s*again|i\s*am\s*confused|don'?t\s*understand)/i;

const DISTRESS_RE =
  /(বিরক্ত|মাথা\s*নষ্ট|ফালতু|বাজে|কাজ\s*করে\s*না\s*কেন|খুব\s*সমস্যা|জরুরি|urgent|frustrated|useless|angry|please\s*help\s*urgently)/i;

export function detectPreStreamEscalation(
  history: MessageRecord[],
  channel: SupportChannel = 'chat'
): EscalationDecision {
  const userMsgs = history.filter((m) => m.role === 'user');
  const latestUser = userMsgs[userMsgs.length - 1];
  if (!latestUser) {
    return {
      shouldEscalate: false,
      priority: 'normal',
      reasonType: 'none',
      reasonCode: 'none',
      reasonHintBn: '',
      needsScreenshot: false,
    };
  }

  const latestText = latestUser.content.trim();
  const hasLatestScreenshot = Boolean(
    latestUser.attachments?.some((a) => a.kind === 'image')
  );

  // 1. Explicit Officer / Human support request (Bengali, Banglish, English)
  if (isExplicitOfficerRequest(latestText)) {
    return {
      shouldEscalate: true,
      priority: 'urgent',
      reasonType: 'explicit_human_request',
      reasonCode: 'student_requested_officer',
      reasonHintBn: 'ছাত্র সরাসরি সাপোর্ট অফিসার বা মানুষের সাথে কথা বলতে চেয়েছেন।',
      needsScreenshot: false,
    };
  }

  // 2. Payment / admission verification / account block / official complaint
  if (URGENT_ACCOUNT_PAYMENT_RE.test(latestText)) {
    return {
      shouldEscalate: true,
      priority: 'urgent',
      reasonType: 'payment_account_sensitive',
      reasonCode: 'payment_account_sensitive',
      reasonHintBn: 'পেমেন্ট, ভর্তি, অ্যাকাউন্ট অ্যাক্সেস বা গুরুত্বপূর্ণ বিষয়ে মানুষের যাচাই প্রয়োজন।',
      needsScreenshot: false,
    };
  }

  // 3. Repeated failure across >= 2 recent user turns (including when user is confused or stuck repeatedly)
  const recentUsers = userMsgs.slice(-4);
  const failureCount = recentUsers.filter((m) => FAILURE_CONFUSION_RE.test(m.content)).length;
  const latestHasFailure = FAILURE_CONFUSION_RE.test(latestText);

  if (latestHasFailure && failureCount >= 2) {
    const anyScreenshotSoFar = history.some(
      (m) => m.role === 'user' && (m.attachments ?? []).some((a) => a.kind === 'image')
    );
    const isUrgent = DISTRESS_RE.test(latestText) || failureCount >= 3 || channel === 'voice';
    return {
      shouldEscalate: true,
      priority: isUrgent ? 'urgent' : 'normal',
      reasonType: 'repeated_failure',
      reasonCode: 'repeated_failure',
      reasonHintBn:
        channel === 'voice'
          ? 'ভয়েস কথোপকথনে ছাত্র পরপর কয়েকবার একই সমস্যায় পড়েছেন এবং সমাধান হয়নি।'
          : 'ছাত্র পরপর কয়েকবার চেষ্টা করেও সমাধান পাননি বা নির্দেশনা বুঝতে অসুবিধা হচ্ছে।',
      needsScreenshot: channel === 'chat' && !anyScreenshotSoFar && !hasLatestScreenshot,
    };
  }

  // 4. Blurry / unclear screenshot retry loop
  const assistantMsgs = history.filter((m) => m.role === 'assistant');
  const prevAssistant = assistantMsgs[assistantMsgs.length - 1];
  const prevAskedClearerScreenshot = Boolean(
    prevAssistant &&
      /(পরিষ্কার\s*দেখা\s*যাচ্ছে\s*না|close-?up\s*screenshot|অস্পষ্ট|blurry)/i.test(
        prevAssistant.content
      )
  );
  if (prevAskedClearerScreenshot && (latestHasFailure || hasLatestScreenshot)) {
    const totalScreenshots = userMsgs.reduce(
      (sum, m) => sum + (m.attachments ?? []).filter((a) => a.kind === 'image').length,
      0
    );
    if (totalScreenshots >= 2 || latestHasFailure) {
      return {
        shouldEscalate: true,
        priority: 'normal',
        reasonType: 'screenshot_unclear',
        reasonCode: 'screenshot_unclear',
        reasonHintBn: 'স্ক্রিনশট বা স্ক্রিনের অবস্থা দেখে সরাসরি মানুষের সাহায্য প্রয়োজন।',
        needsScreenshot: !hasLatestScreenshot,
      };
    }
  }

  // 5. High distress / complaint even after an AI attempt
  if (DISTRESS_RE.test(latestText) && userMsgs.length >= 2) {
    return {
      shouldEscalate: true,
      priority: 'urgent',
      reasonType: 'complaint_distress',
      reasonCode: 'complaint_distress',
      reasonHintBn: 'ছাত্র বিরক্তি বা জরুরি সহায়তার অনুরোধ জানিয়েছেন।',
      needsScreenshot: false,
    };
  }

  return {
    shouldEscalate: false,
    priority: 'normal',
    reasonType: 'none',
    reasonCode: 'none',
    reasonHintBn: '',
    needsScreenshot: false,
  };
}

export function extractModelEscalationSignal(fullText: string): {
  cleanText: string;
  triggered: boolean;
  priority: SupportPriority;
  reasonHint: string;
  needsScreenshot: boolean;
} {
  const regex = /\[\[HB1_ESCALATE\s+(\{[\s\S]*?\})\]\]/;
  const match = regex.exec(fullText);
  const cleanText = fullText.replace(/\[\[HB1_ESCALATE\s+[\s\S]*?\]\]/g, '').trim();

  if (!match) {
    return {
      cleanText,
      triggered: false,
      priority: 'normal',
      reasonHint: '',
      needsScreenshot: false,
    };
  }

  try {
    const parsed = JSON.parse(match[1]) as {
      priority?: string;
      reason?: string;
      needsScreenshot?: boolean;
    };
    return {
      cleanText,
      triggered: true,
      priority: parsed.priority === 'urgent' ? 'urgent' : 'normal',
      reasonHint: typeof parsed.reason === 'string' ? parsed.reason : '',
      needsScreenshot: Boolean(parsed.needsScreenshot),
    };
  } catch {
    return {
      cleanText,
      triggered: true,
      priority: 'normal',
      reasonHint: '',
      needsScreenshot: false,
    };
  }
}

export interface GeneratedEscalationPayload {
  priority: SupportPriority;
  escalationReasonBn: string;
  summaryProblemBn: string;
  summaryAiTriedBn: string;
  summaryNeededBn: string;
  summaryNextStepBn: string;
  suggestedReply: string;
  needsScreenshot: boolean;
}

function buildDeterministicFallbackSummary(params: {
  history: MessageRecord[];
  decision: EscalationDecision;
}): GeneratedEscalationPayload {
  const userMsgs = params.history.filter((m) => m.role === 'user');
  const aiMsgs = params.history.filter((m) => m.role === 'assistant');
  const latestUserText = redactSensitiveText(userMsgs[userMsgs.length - 1]?.content || '');
  const clippedUser =
    latestUserText.length > 140 ? `${latestUserText.slice(0, 140)}...` : latestUserText;

  const lastAiRaw = stripMarkerTokensFromText(aiMsgs[aiMsgs.length - 1]?.content || '');
  const lastAiClean = redactSensitiveText(lastAiRaw);
  const clippedAi = lastAiClean
    ? lastAiClean.length > 130
      ? `${lastAiClean.slice(0, 130)}...`
      : lastAiClean
    : 'AI প্রাথমিক ব্যাখ্যা ও ধাপ দেওয়ার চেষ্টা করেছে।';

  const hasAnyShot = userMsgs.some((m) =>
    (m.attachments ?? []).some((a) => a.kind === 'image')
  );
  const needsShot = params.decision.needsScreenshot && !hasAnyShot;

  return {
    priority: params.decision.priority,
    escalationReasonBn:
      params.decision.reasonHintBn || 'ছাত্রের সমস্যার জন্য সাপোর্ট অফিসারের সহায়তা প্রয়োজন।',
    summaryProblemBn: clippedUser
      ? `ছাত্র জানিয়েছেন: "${clippedUser}"`
      : 'ছাত্র চলমান একটি কাজে আটকে গেছেন এবং সরাসরি সাহায্য চাচ্ছেন।',
    summaryAiTriedBn: aiMsgs.length > 0 ? `AI এর আগে উত্তর দিয়েছে: ${clippedAi}` : 'কোনো স্বয়ংক্রিয় সমাধান যথেষ্ট হয়নি।',
    summaryNeededBn: needsShot
      ? 'ছাত্রের বর্তমান স্ক্রিনের একটি পরিষ্কার screenshot এবং সহজ নির্দেশনা দরকার।'
      : 'একজন সাপোর্ট অফিসারের সরাসরি ও সহজ ব্যাখ্যা/সিদ্ধান্ত দরকার।',
    summaryNextStepBn: needsShot
      ? 'ছাত্রকে পরিষ্কার screenshot দিতে বলুন এবং তা দেখে ১–২টি সহজ ধাপ লিখে দিন।'
      : 'নিচের Suggested Reply দেখে বা সহজ বাংলায় উত্তর পাঠিয়ে ছাত্রকে পরবর্তী ধাপ বুঝিয়ে দিন।',
    suggestedReply: needsShot
      ? 'আমি আপনার বিষয়টি দেখছি, চিন্তার কিছু নেই। সমস্যাটি একদম ঠিকভাবে বোঝার জন্য অনুগ্রহ করে আপনার বর্তমান স্ক্রিনের একটি পরিষ্কার screenshot এখানে পাঠান (কোনো password বা OTP থাকলে ঢেকে দেবেন)। Screenshot দেখেই আমি আপনাকে সহজ ধাপ বলে দেব।'
      : 'আমি আপনার বিষয়টি দেখেছি এবং আপনার সাথে আছি। অনুগ্রহ করে একটু বলুন ঠিক কোন জায়গায় বা কোন বাটনে এসে আপনি আটকে যাচ্ছেন—সম্ভব হলে একটি screenshot দিলে আমি একদম সহজভাবে ধাপগুলো বলে দিতে পারব।',
    needsScreenshot: needsShot,
  };
}

export async function generateEscalationSummaryAndSuggestion(params: {
  history: MessageRecord[];
  companyProfile: CompanyProfile;
  courses: CourseRecord[];
  decision: EscalationDecision;
}): Promise<GeneratedEscalationPayload> {
  const fallback = buildDeterministicFallbackSummary({
    history: params.history,
    decision: params.decision,
  });

  try {
    const recentTranscript = params.history
      .slice(-10)
      .map((m) => {
        const speaker = m.senderType === 'officer' ? 'Officer' : m.role === 'user' ? 'Student' : 'AI';
        const imgCount = (m.attachments ?? []).filter((a) => a.kind === 'image').length;
        const audioCount = (m.attachments ?? []).filter((a) => a.kind === 'audio').length;
        const attNotes: string[] = [];
        if (imgCount > 0) attNotes.push(`[Attached ${imgCount} screenshot(s)]`);
        if (audioCount > 0) attNotes.push(`[Sent ${audioCount} audio voice message(s)]`);
        const shotNote = attNotes.length > 0 ? `${attNotes.join(' ')} ` : '';
        const clean = redactSensitiveText(stripMarkerTokensFromText(m.content));
        return `${speaker}: ${shotNote}${clean.slice(0, 450)}`;
      })
      .join('\n');

    const prompt = [
      `You are preparing an internal plain-Bengali brief for a non-technical Human Support Officer at "${params.companyProfile.companyName}".`,
      `Escalation hint: ${params.decision.reasonHintBn}`,
      `Available official courses: ${params.courses.map((c) => c.name).join(', ')}`,
      '',
      'Conversation excerpt (secrets redacted):',
      recentTranscript,
      '',
      'Return ONLY valid JSON with these exact keys (all values in simple, polite, everyday Bangladeshi Bengali — NO technical jargon, NO JSON/tokens, NO invented passwords/OTPs/keys/prices):',
      '{',
      '  "priority": "urgent" | "normal",',
      '  "escalationReasonBn": "1 short simple Bengali sentence explaining why escalated",',
      '  "summaryProblemBn": "১–২ লাইনে ছাত্র কী সমস্যায় পড়েছে",',
      '  "summaryAiTriedBn": "১–২ লাইনে AI আগে কী কী চেষ্টা করেছে",',
      '  "summaryNeededBn": "১ লাইনে এখন কী দরকার",',
      '  "summaryNextStepBn": "১ লাইনে Admin এখন কী করবে",',
      '  "suggestedReply": "Ready-to-send polite, encouraging Bangladeshi Bengali reply to the student with 1-2 simple next steps",',
      '  "needsScreenshot": true | false',
      '}',
    ].join('\n');

    const raw = await generateWithFailover({ prompt, jsonMode: true, timeoutMs: 8000 });
    const parsed = JSON.parse(raw) as Partial<GeneratedEscalationPayload>;
    const priority: SupportPriority =
      params.decision.priority === 'urgent' || parsed.priority === 'urgent' ? 'urgent' : 'normal';

    const pick = (val: unknown, fb: string) =>
      typeof val === 'string' && val.trim() ? redactSensitiveText(val.trim()) : fb;

    return {
      priority,
      escalationReasonBn: pick(parsed.escalationReasonBn, fallback.escalationReasonBn),
      summaryProblemBn: pick(parsed.summaryProblemBn, fallback.summaryProblemBn),
      summaryAiTriedBn: pick(parsed.summaryAiTriedBn, fallback.summaryAiTriedBn),
      summaryNeededBn: pick(parsed.summaryNeededBn, fallback.summaryNeededBn),
      summaryNextStepBn: pick(parsed.summaryNextStepBn, fallback.summaryNextStepBn),
      suggestedReply: pick(parsed.suggestedReply, fallback.suggestedReply),
      needsScreenshot:
        typeof parsed.needsScreenshot === 'boolean'
          ? parsed.needsScreenshot
          : fallback.needsScreenshot,
    };
  } catch {
    return fallback;
  }
}

export async function simplifyReplyForAdmin(params: {
  draftText: string;
  studentContext?: string;
}): Promise<string> {
  const cleanDraft = redactSensitiveText(params.draftText.trim());
  if (!cleanDraft) {
    return '';
  }

  const prompt = [
    'Rewrite the following support reply into very simple, warm, clear, beginner-friendly Bangladeshi Bengali (বাংলাদেশের সহজ, ভদ্র ও প্রাঞ্জল বাংলা).',
    'Rules:',
    '- Keep software button/menu names in English if helpful, and explain everything else simply.',
    '- Keep at most 1–2 short actionable steps so a beginner student does not get confused.',
    '- Do NOT include any passwords, OTPs, API keys, links, or technical jargon.',
    '- Return ONLY the final rewritten reply text (no markdown headers or explanations).',
    params.studentContext ? `Student issue context: ${redactSensitiveText(params.studentContext).slice(0, 300)}` : '',
    '',
    'Draft reply to simplify:',
    cleanDraft,
  ]
    .filter(Boolean)
    .join('\n');

  const raw = await generateWithFailover({ prompt, timeoutMs: 12000 });
  const result = redactSensitiveText(raw);
  return result || cleanDraft;
}

export async function askPrivateSupportHelper(params: {
  ticket: SupportTicketRecord;
  messages: MessageRecord[];
  prompt: string;
  companyProfile: CompanyProfile;
  courses: CourseRecord[];
}): Promise<string> {
  const excerpt = params.messages
    .slice(-10)
    .map((m) => {
      const speaker =
        m.senderType === 'officer' ? 'Support Officer' : m.role === 'user' ? 'Student' : 'AI';
      const audioNote = (m.attachments ?? []).some((a) => a.kind === 'audio')
        ? '[Audio voice message] '
        : '';
      return `${speaker}: ${audioNote}${redactSensitiveText(stripMarkerTokensFromText(m.content)).slice(0, 400)}`;
    })
    .join('\n');

  let imagePart: { mimeType: string; data: string } | undefined;
  const latestShotMsg = [...params.messages]
    .reverse()
    .find((m) => m.role === 'user' && (m.attachments ?? []).some((a) => a.kind === 'image'));
  const firstAtt = latestShotMsg?.attachments?.find((a) => a.kind === 'image');
  if (firstAtt?.dataUrl) {
    const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec(firstAtt.dataUrl);
    if (match) {
      imagePart = { mimeType: match[1], data: match[2] };
    }
  }

  const promptText = [
    `You are the PRIVATE Support Helper AI inside "${params.companyProfile.companyName}" Admin Support Desk.`,
    'The student NEVER sees your answer — you are helping a non-technical Support Officer understand the issue quickly and reply clearly.',
    'Rules:',
    '- Always answer in simple, friendly, plain Bangladeshi Bengali (সহজ বাংলা).',
    '- NEVER expose raw JSON, system internals, or repeat any passwords/OTPs/API keys/tokens.',
    '- Keep the explanation practical, concise, and actionable.',
    '',
    `Ticket Priority: ${params.ticket.priority} | Status: ${params.ticket.queueStatus}`,
    `Summary Problem: ${params.ticket.summaryProblemBn}`,
    `Summary Needed: ${params.ticket.summaryNeededBn}`,
    `Official Courses: ${params.courses.map((c) => c.name).join(', ')}`,
    '',
    'Conversation Excerpt:',
    excerpt,
    '',
    `Admin/Officer Private Question: ${redactSensitiveText(params.prompt)}`,
  ].join('\n');

  const raw = await generateWithFailover({
    prompt: promptText,
    timeoutMs: 14000,
    imagePart,
  });
  const answer = redactSensitiveText(raw);
  return (
    answer ||
    'এই মুহূর্তে সংক্ষিপ্ত সহায়তা তৈরি করা যায়নি। অনুগ্রহ করে ছাত্রের সর্বশেষ বার্তা ও স্ক্রিনশট দেখে সহজ ১–২টি ধাপ লিখুন।'
  );
}
