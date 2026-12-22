import { storage } from '../db.ts';
import type { ImageQuotaStatus } from '../types.ts';

function getUtcDateKey(): string {
  return new Date().toISOString().slice(0, 10);
}

function getNextUtcResetIso(): string {
  const now = new Date();
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
  );
  return next.toISOString();
}

function hasConfiguredGeminiImageKey(ownerKey?: string, allowSharedFallback = true): boolean {
  const summary = storage.getOperationalKeySummary(ownerKey, allowSharedFallback);
  return summary.activeGemini > 0 || (allowSharedFallback && summary.hasEnvGeminiFallback);
}

export const imageQuotaService = {
  getStatus(subjectId: string, ownerKey?: string, allowSharedFallback = true): ImageQuotaStatus {
    const settings = storage.getSystemSettings();
    const limit = Math.max(0, Math.min(50, settings.dailyImageLimit));
    const usageDate = getUtcDateKey();
    const used = storage.getDailyImageUsage(subjectId, usageDate);
    const apiConfigured = hasConfiguredGeminiImageKey(ownerKey, allowSharedFallback);

    return {
      limit,
      used,
      remaining: Math.max(0, limit - used),
      resetsAtUtc: getNextUtcResetIso(),
      featureEnabled: settings.featureSettings.imageGeneration,
      apiConfigured,
    };
  },

  attemptReserveQuota(
    subjectId: string,
    ownerKey?: string,
    allowSharedFallback = true
  ): {
    ok: boolean;
    statusCode: number;
    error?: string;
    quota: ImageQuotaStatus;
  } {
    const settings = storage.getSystemSettings();
    const apiConfigured = hasConfiguredGeminiImageKey(ownerKey, allowSharedFallback);
    const currentStatus = this.getStatus(subjectId, ownerKey, allowSharedFallback);

    if (!settings.featureSettings.imageGeneration) {
      return {
        ok: false,
        statusCode: 503,
        error:
          'ছবি তৈরি (AI Image Generation) সুবিধাটি বর্তমানে সাময়িকভাবে বন্ধ রাখা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।',
        quota: currentStatus,
      };
    }

    if (!apiConfigured) {
      return {
        ok: false,
        statusCode: allowSharedFallback ? 503 : 403,
        error: allowSharedFallback
          ? 'AI দিয়ে ছবি তৈরি করতে অন্তত ১টি সক্রিয় Gemini API Key প্রয়োজন (API Keys বাটনে Key যোগ করুন)।'
          : 'ফ্রি স্টুডেন্ট প্ল্যানে AI ছবি তৈরি করতে আপনার নিজস্ব কমপক্ষে ১টি সক্রিয় Gemini API Key যুক্ত করুন (API Keys 5 + 5 বাটনে যান)। বর্তমানে কোনো শেয়ার্ড ফ্রি পুল কী সক্রিয় নেই।',
        quota: currentStatus,
      };
    }

    const limit = Math.max(0, Math.min(50, settings.dailyImageLimit));
    if (limit <= 0) {
      return {
        ok: false,
        statusCode: 429,
        error: 'দৈনিক AI ছবি তৈরির সীমা (Daily Limit) বর্তমানে 0 সেট করা আছে।',
        quota: currentStatus,
      };
    }

    const usageDate = getUtcDateKey();
    const result = storage.incrementDailyImageUsage(subjectId, usageDate, limit);

    if (!result.allowed) {
      return {
        ok: false,
        statusCode: 429,
        error: `আজকের দৈনিক AI ছবি তৈরির সীমা (${limit}টি ছবি/দিন) শেষ হয়েছে। কোটা রিসেট হবে: ${currentStatus.resetsAtUtc}`,
        quota: this.getStatus(subjectId, ownerKey, allowSharedFallback),
      };
    }

    return {
      ok: true,
      statusCode: 200,
      quota: this.getStatus(subjectId, ownerKey, allowSharedFallback),
    };
  },

  refundQuota(subjectId: string): void {
    try {
      storage.decrementDailyImageUsage(subjectId, getUtcDateKey());
    } catch {
      // Non-critical refund
    }
  },
};
