import { GoogleGenAI } from '@google/genai';
import { storage } from '../db.ts';
import type {
  ApiKeyProvider,
  ApiKeyScope,
  MessageRecord,
  OwnerType,
  VoiceLanguagePreference,
} from '../types.ts';

export interface ExecutionKeyCandidate {
  source: 'db' | 'env';
  slotId?: string;
  scope: ApiKeyScope | 'env';
  ownerKey?: string;
  provider: ApiKeyProvider;
  apiKey: string;
  inCooldown: boolean;
  isIdleCommunity?: boolean;
}

export function buildStudentOwnerKey(ownerType?: OwnerType, ownerId?: string): string | undefined {
  if (!ownerType || !ownerId) return undefined;
  const candidate = `${ownerType}:${ownerId}`;
  return /^(user|guest):[a-zA-Z0-9_-]{8,128}$/.test(candidate) ? candidate : undefined;
}

export function createGeminiClientWithKey(
  apiKey: string,
  options?: { apiVersion?: string }
): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      ...(options?.apiVersion ? { apiVersion: options.apiVersion } : {}),
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function classifyProviderError(err: unknown): {
  isRateLimit: boolean;
  isQuotaExhausted: boolean;
  isAuthError: boolean;
  isTransient: boolean;
  shouldRetryNextKey: boolean;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown AI provider error');
  const lower = raw.toLowerCase();
  const isQuotaExhausted =
    lower.includes('insufficient_quota') ||
    lower.includes('exceeded your current quota') ||
    lower.includes('quota exceeded') ||
    lower.includes('requests per day') ||
    lower.includes('tokens per day') ||
    lower.includes('free_tier') ||
    lower.includes('limit: 0') ||
    lower.includes('billing') ||
    /\b(rpd|tpd)\b/i.test(raw) ||
    ((raw.includes('RESOURCE_EXHAUSTED') || lower.includes('quota')) &&
      (lower.includes('per day') || lower.includes('daily')));
  const isRateLimit =
    isQuotaExhausted ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('429') ||
    raw.includes('402') ||
    (raw.includes('413') && (lower.includes('limit') || lower.includes('token') || lower.includes('rate'))) ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit_exceeded') ||
    lower.includes('limit reached') ||
    lower.includes('tokens per') ||
    lower.includes('requests per') ||
    lower.includes('quota') ||
    lower.includes('too many requests');
  const isAuthError =
    raw.includes('API_KEY_INVALID') ||
    raw.includes('PERMISSION_DENIED') ||
    raw.includes('401') ||
    raw.includes('403') ||
    lower.includes('invalid api key') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid_api_key') ||
    lower.includes('unauthorized') ||
    lower.includes('api key expired') ||
    lower.includes('permission denied') ||
    lower.includes('organization_restricted');
  const isTransient =
    isRateLimit ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('503') ||
    raw.includes('502') ||
    raw.includes('500') ||
    raw.includes('INTERNAL') ||
    raw.includes('UPSTREAM_STALL_TIMEOUT') ||
    lower.includes('fetch failed') ||
    lower.includes('econnreset') ||
    lower.includes('timeout');

  return {
    isRateLimit,
    isQuotaExhausted,
    isAuthError,
    isTransient,
    shouldRetryNextKey: isRateLimit || isAuthError || isTransient,
    message: raw,
  };
}

export function resolveExecutionCandidates(options?: {
  ownerType?: OwnerType;
  ownerId?: string;
  preferredProviders?: ApiKeyProvider[];
  allowSharedFallback?: boolean;
}): ExecutionKeyCandidate[] {
  const allowSharedFallback = options?.allowSharedFallback !== false;
  const studentOwnerKey = buildStudentOwnerKey(options?.ownerType, options?.ownerId);
  const providers: ApiKeyProvider[] = options?.preferredProviders?.length
    ? options.preferredProviders
    : ['gemini', 'groq'];

  // Defense-in-depth:
  // - Always allow THIS user's personal keys first
  // - Admin Panel & Server Env keys ONLY for Paid Students / Staff / Admins
  // - Idle 12h+ Free Student keys available as anonymous community fallback for everyone
  const dbCandidates = storage
    .listCandidateApiKeys({
      studentOwnerKey,
      includeAdminPool: allowSharedFallback,
      includeIdleCommunityPool: true,
    })
    .filter((c) => {
      if (c.isIdleCommunity) return c.scope === 'student';
      if (c.scope === 'student') {
        return Boolean(studentOwnerKey && c.ownerKey === studentOwnerKey);
      }
      return allowSharedFallback && c.scope === 'admin';
    });

  const envGemini = allowSharedFallback ? process.env.GEMINI_API_KEY?.trim() || '' : '';
  const envGroq = allowSharedFallback ? process.env.GROQ_API_KEY?.trim() || '' : '';

  const nonErroredStudent = dbCandidates.filter(
    (c) => !c.isIdleCommunity && c.scope === 'student' && c.status !== 'error'
  );
  const nonErroredAdmin = allowSharedFallback
    ? dbCandidates.filter((c) => !c.isIdleCommunity && c.scope === 'admin' && c.status !== 'error')
    : [];
  const nonErroredIdleCommunity = dbCandidates.filter(
    (c) => c.isIdleCommunity && c.scope === 'student' && c.status !== 'error'
  );

  const erroredStudent = dbCandidates.filter(
    (c) => !c.isIdleCommunity && c.scope === 'student' && c.status === 'error'
  );
  const erroredAdmin = allowSharedFallback
    ? dbCandidates.filter((c) => !c.isIdleCommunity && c.scope === 'admin' && c.status === 'error')
    : [];
  const erroredIdleCommunity = dbCandidates.filter(
    (c) => c.isIdleCommunity && c.scope === 'student' && c.status === 'error'
  );

  const ordered: ExecutionKeyCandidate[] = [];
  const seen = new Set<string>();

  const pushCandidate = (candidate: ExecutionKeyCandidate) => {
    const dedup = `${candidate.provider}:${candidate.apiKey}`;
    if (!candidate.apiKey || seen.has(dedup)) return;
    seen.add(dedup);
    ordered.push(candidate);
  };

  // Pass 1A: THIS user's OWN active non-cooling personal keys first
  for (const prov of providers) {
    for (const c of nonErroredStudent) {
      if (c.provider === prov && !c.inCooldown) {
        pushCandidate({
          source: 'db',
          slotId: c.id,
          scope: 'student',
          ownerKey: c.ownerKey,
          provider: c.provider,
          apiKey: c.apiKey,
          inCooldown: false,
          isIdleCommunity: false,
        });
      }
    }
  }

  // Pass 1B: Paid Students & Staff/Admins fall back to Admin Panel & Server Env pool
  if (allowSharedFallback) {
    for (const prov of providers) {
      for (const c of nonErroredAdmin) {
        if (c.provider === prov && !c.inCooldown) {
          pushCandidate({
            source: 'db',
            slotId: c.id,
            scope: 'admin',
            ownerKey: c.ownerKey,
            provider: c.provider,
            apiKey: c.apiKey,
            inCooldown: false,
            isIdleCommunity: false,
          });
        }
      }
      if (prov === 'gemini' && envGemini) {
        pushCandidate({
          source: 'env',
          scope: 'env',
          provider: 'gemini',
          apiKey: envGemini,
          inCooldown: false,
          isIdleCommunity: false,
        });
      }
      if (prov === 'groq' && envGroq) {
        pushCandidate({
          source: 'env',
          scope: 'env',
          provider: 'groq',
          apiKey: envGroq,
          inCooldown: false,
          isIdleCommunity: false,
        });
      }
    }
  }

  // Pass 1C: Idle 12h+ Free Student keys as anonymous community fallback
  // (For Free students, this runs right after own keys and never touches Admin/Env pool;
  //  for Paid/Staff/Admin, this is an extra safety net after Admin/Env pool.)
  for (const prov of providers) {
    for (const c of nonErroredIdleCommunity) {
      if (c.provider === prov && !c.inCooldown) {
        pushCandidate({
          source: 'db',
          slotId: c.id,
          scope: 'student',
          ownerKey: c.ownerKey,
          provider: c.provider,
          apiKey: c.apiKey,
          inCooldown: false,
          isIdleCommunity: true,
        });
      }
    }
  }

  // Pass 2A: Own cooling personal keys
  for (const prov of providers) {
    for (const c of nonErroredStudent) {
      if (c.provider === prov && c.inCooldown) {
        pushCandidate({
          source: 'db',
          slotId: c.id,
          scope: 'student',
          ownerKey: c.ownerKey,
          provider: c.provider,
          apiKey: c.apiKey,
          inCooldown: true,
          isIdleCommunity: false,
        });
      }
    }
  }

  // Pass 2B: Admin cooling keys (only if Paid Student / Staff)
  if (allowSharedFallback) {
    for (const prov of providers) {
      for (const c of nonErroredAdmin) {
        if (c.provider === prov && c.inCooldown) {
          pushCandidate({
            source: 'db',
            slotId: c.id,
            scope: 'admin',
            ownerKey: c.ownerKey,
            provider: c.provider,
            apiKey: c.apiKey,
            inCooldown: true,
            isIdleCommunity: false,
          });
        }
      }
    }
  }

  // Pass 2C: Idle 12h+ cooling keys
  for (const prov of providers) {
    for (const c of nonErroredIdleCommunity) {
      if (c.provider === prov && c.inCooldown) {
        pushCandidate({
          source: 'db',
          slotId: c.id,
          scope: 'student',
          ownerKey: c.ownerKey,
          provider: c.provider,
          apiKey: c.apiKey,
          inCooldown: true,
          isIdleCommunity: true,
        });
      }
    }
  }

  // Pass 3: Previously errored keys only if nothing else exists
  if (ordered.length === 0) {
    const erroredList = allowSharedFallback
      ? [...erroredStudent, ...erroredAdmin, ...erroredIdleCommunity]
      : [...erroredStudent, ...erroredIdleCommunity];
    for (const c of erroredList) {
      if (providers.includes(c.provider)) {
        pushCandidate({
          source: 'db',
          slotId: c.id,
          scope: c.scope,
          ownerKey: c.ownerKey,
          provider: c.provider,
          apiKey: c.apiKey,
          inCooldown: false,
          isIdleCommunity: c.isIdleCommunity,
        });
      }
    }
  }

  return ordered;
}

export function recordCandidateSuccess(candidate: ExecutionKeyCandidate): void {
  if (candidate.source === 'db' && candidate.slotId) {
    try {
      storage.markApiKeySuccess(candidate.slotId);
    } catch {
      // Non-critical status write
    }
  }
}

export function recordCandidateFailure(
  candidate: ExecutionKeyCandidate,
  err: unknown
): ReturnType<typeof classifyProviderError> {
  const info = classifyProviderError(err);
  if (candidate.source === 'db' && candidate.slotId) {
    try {
      storage.markApiKeyFailure(candidate.slotId, {
        isRateLimit: info.isRateLimit,
        isQuotaExhausted: info.isQuotaExhausted,
        isAuthError: info.isAuthError,
        errorMessage: info.message,
      });
    } catch {
      // Non-critical status write
    }
  }
  return info;
}

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

interface OpenAiChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAiContentPart[];
}

function buildGroqMessages(
  systemInstruction: string,
  history: MessageRecord[],
  stripMarkers: (text: string) => string
): { messages: OpenAiChatMessage[]; hasImages: boolean } {
  const messages: OpenAiChatMessage[] = [];
  if (systemInstruction.trim()) {
    messages.push({ role: 'system', content: systemInstruction });
  }

  // Keep only the most recent 2 user messages containing images so Groq vision payload limits are never exceeded
  const imageMsgIndices: number[] = [];
  history.forEach((msg, idx) => {
    if (
      msg.role === 'user' &&
      Array.isArray(msg.attachments) &&
      msg.attachments.some((a) => a.kind === 'image' && a.dataUrl.startsWith('data:image/'))
    ) {
      imageMsgIndices.push(idx);
    }
  });
  const allowedImageMsgIndices = new Set(imageMsgIndices.slice(-2));

  let hasImages = false;
  for (let msgIdx = 0; msgIdx < history.length; msgIdx++) {
    const msg = history[msgIdx];
    if (msg.senderType === 'system') continue;
    const rawClean =
      msg.role === 'assistant' ? stripMarkers(msg.content) : msg.content.trim();
    const text =
      msg.senderType === 'officer' && rawClean
        ? `[Official Student Support Officer (${msg.officerName || 'Support Team'})]: ${rawClean}`
        : rawClean;

    const images =
      msg.role === 'user' &&
      allowedImageMsgIndices.has(msgIdx) &&
      Array.isArray(msg.attachments)
        ? msg.attachments
            .filter((a) => a.kind === 'image' && a.dataUrl.startsWith('data:image/'))
            .slice(0, 3)
        : [];

    if (images.length > 0) {
      hasImages = true;
      const parts: OpenAiContentPart[] = [];
      for (const img of images) {
        const normalizedUrl = img.dataUrl.replace(/^data:image\/jpg;/i, 'data:image/jpeg;');
        parts.push({ type: 'image_url', image_url: { url: normalizedUrl } });
      }
      parts.push({
        type: 'text',
        text: text || 'Please inspect this screenshot and guide me step by step.',
      });
      messages.push({ role: 'user', content: parts });
    } else if (text) {
      messages.push({
        role: msg.role === 'assistant' ? 'assistant' : 'user',
        content: text,
      });
    }
  }

  return { messages, hasImages };
}

export async function streamGroqChat(params: {
  apiKey: string;
  systemInstruction: string;
  history: MessageRecord[];
  stripMarkers: (text: string) => string;
  signal?: AbortSignal;
  onChunk: (delta: string) => void;
}): Promise<{ fullText: string; ttftMs: number; totalMs: number }> {
  const startTime = performance.now();
  const { messages, hasImages } = buildGroqMessages(
    params.systemInstruction,
    params.history,
    params.stripMarkers
  );

  // Never fall back to a text-only model when screenshots are attached
  const candidateModels = hasImages
    ? ['meta-llama/llama-4-scout-17b-16e-instruct', 'meta-llama/llama-4-maverick-17b-128e-instruct']
    : ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'];

  let lastErr: unknown = null;

  for (const model of candidateModels) {
    try {
      const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          messages,
          stream: true,
          temperature: 0.4,
          max_completion_tokens: 4096,
        }),
        signal: params.signal,
      });

      if (!response.ok) {
        const errBody = await response.text().catch(() => '');
        const errMsg = `Groq HTTP ${response.status}: ${errBody || response.statusText}`;
        if (
          response.status === 401 ||
          response.status === 402 ||
          response.status === 403 ||
          response.status === 429 ||
          response.status === 413
        ) {
          throw new Error(errMsg);
        }
        lastErr = new Error(errMsg);
        continue;
      }

      const reader = response.body?.getReader();
      if (!reader) {
        throw new Error('Groq stream response body is empty.');
      }

      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';
      let ttftMs = 0;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        let newlineIdx = buffer.indexOf('\n');
        while (newlineIdx !== -1) {
          const line = buffer.slice(0, newlineIdx).trim();
          buffer = buffer.slice(newlineIdx + 1);
          if (line.startsWith('data:')) {
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') {
              return {
                fullText,
                ttftMs: ttftMs || Math.round(performance.now() - startTime),
                totalMs: Math.round(performance.now() - startTime),
              };
            }
            try {
              const parsed = JSON.parse(payload) as {
                choices?: Array<{ delta?: { content?: string } }>;
              };
              const delta = parsed.choices?.[0]?.delta?.content ?? '';
              if (delta) {
                if (!ttftMs) ttftMs = Math.round(performance.now() - startTime);
                fullText += delta;
                params.onChunk(delta);
              }
            } catch {
              // Ignore malformed partial SSE frames
            }
          }
          newlineIdx = buffer.indexOf('\n');
        }
      }

      const totalMs = Math.round(performance.now() - startTime);
      return { fullText, ttftMs: ttftMs || totalMs, totalMs };
    } catch (err) {
      if (params.signal?.aborted) throw err;
      lastErr = err;
      const cls = classifyProviderError(err);
      if (cls.isAuthError || cls.isRateLimit) {
        throw err;
      }
    }
  }

  throw lastErr ?? new Error('Groq completion failed.');
}

export async function generateGroqText(params: {
  apiKey: string;
  prompt: string;
  systemInstruction?: string;
  jsonMode?: boolean;
  signal?: AbortSignal;
  imageDataUrl?: string;
}): Promise<string> {
  const messages: Array<{ role: 'system' | 'user'; content: string | OpenAiContentPart[] }> = [];
  if (params.systemInstruction) {
    messages.push({ role: 'system', content: params.systemInstruction });
  }
  if (params.imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: params.imageDataUrl } },
        { type: 'text', text: params.prompt },
      ],
    });
  } else {
    messages.push({ role: 'user', content: params.prompt });
  }

  const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: params.imageDataUrl
        ? 'meta-llama/llama-4-scout-17b-16e-instruct'
        : 'llama-3.3-70b-versatile',
      messages,
      temperature: 0.3,
      max_completion_tokens: 2048,
      ...(params.jsonMode && !params.imageDataUrl ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: params.signal,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq HTTP ${response.status}: ${errText || response.statusText}`);
  }

  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return (data.choices?.[0]?.message?.content ?? '').trim();
}

export async function transcribeAudioWithGroq(params: {
  apiKey: string;
  audioBase64: string;
  mimeType: string;
  language?: VoiceLanguagePreference;
}): Promise<string> {
  const buffer = Buffer.from(params.audioBase64, 'base64');
  const ext = params.mimeType.includes('mp4')
    ? 'm4a'
    : params.mimeType.includes('mpeg') || params.mimeType.includes('mp3')
      ? 'mp3'
      : params.mimeType.includes('ogg')
        ? 'ogg'
        : params.mimeType.includes('wav')
          ? 'wav'
          : 'webm';

  const form = new FormData();
  form.append('file', new Blob([buffer], { type: params.mimeType }), `voice.${ext}`);
  form.append('model', 'whisper-large-v3');
  if (params.language === 'bn') {
    form.append('language', 'bn');
  } else if (params.language === 'en') {
    form.append('language', 'en');
  }

  const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.apiKey}`,
    },
    body: form,
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Groq Whisper HTTP ${response.status}: ${errText || response.statusText}`);
  }

  const data = (await response.json()) as { text?: string };
  return (data.text ?? '').trim();
}
