import { storage } from '../db.ts';
import type { CapabilityModule } from '../types.ts';

export function getCapabilityCatalog(
  studentOwnerKey?: string,
  allowSharedFallback = true
): CapabilityModule[] {
  const settings = storage.getSystemSettings();
  const flags = settings.featureSettings;
  const keySummary = storage.getOperationalKeySummary(studentOwnerKey, allowSharedFallback);
  const hasGeminiKey =
    keySummary.activeGemini > 0 || (allowSharedFallback && keySummary.hasEnvGeminiFallback);
  const hasGroqKey =
    keySummary.activeGroq > 0 || (allowSharedFallback && Boolean(process.env.GROQ_API_KEY?.trim()));
  const hasAnyAiKey = keySummary.totalOperationalKeys > 0;
  const voiceActive = hasGeminiKey && flags.voiceInput && flags.voiceResponses;

  return [
    {
      id: 'conversational-ai',
      name: 'Bilingual Conversational AI (Bengali & English)',
      description:
        'Low-latency streaming responses with adaptive reasoning, Markdown & code formatting, translation, and writing assistance across Gemini & Groq 24/7 failover.',
      status: hasAnyAiKey ? 'active' : 'pending_configuration',
      requirement: hasAnyAiKey
        ? `Active via ${hasGeminiKey ? 'Gemini' : ''}${hasGeminiKey && hasGroqKey ? ' + ' : ''}${hasGroqKey ? 'Groq' : ''} key pool with automatic failover.`
        : 'Add at least 1 Gemini or Groq API Key in API Keys panel (or server secrets).',
      category: 'core',
    },
    {
      id: 'company-knowledge',
      name: 'Company-First Knowledge Base',
      description:
        'Structured Haidar Bhai 1 Digital Network knowledge repository with 8 official categories and anti-hallucination guardrails.',
      status: 'active',
      requirement: 'Managed by authorized administrators.',
      category: 'core',
    },
    {
      id: 'voice-io',
      name: 'Real-Time Voice Conversation (Gemini Live API)',
      description:
        'Bidirectional low-latency Bengali & English speech input, spoken AI responses, live captions, and interruption support.',
      status: voiceActive ? 'active' : 'pending_configuration',
      requirement: voiceActive
        ? 'Active via server-side Gemini Live WebSocket bridge (gemini-3.8-live) and browser microphone access.'
        : 'Requires at least 1 active Gemini API key and administrator voice feature activation.',
      category: 'multimodal',
    },
    {
      id: 'image-generation',
      name: `AI Image Generation (${settings.dailyImageLimit}/day server quota)`,
      description:
        'Real server-side Gemini image creation and image-to-image editing with daily per-user quota protection.',
      status: flags.imageGeneration && hasGeminiKey ? 'active' : 'pending_configuration',
      requirement:
        flags.imageGeneration && hasGeminiKey
          ? `Active via Gemini image generation models (up to ${settings.dailyImageLimit} images/day per user).`
          : 'Requires at least 1 active Gemini API key and Image Generation enabled in Admin Limits & Features.',
      category: 'multimodal',
    },
    {
      id: 'image-understanding',
      name: 'Image Understanding & Screenshot Inspection',
      description:
        'Analyze uploaded software screenshots, UI errors, and design interfaces visually to guide students step by step.',
      status: hasAnyAiKey && flags.imageUnderstanding ? 'active' : 'pending_configuration',
      requirement:
        hasAnyAiKey && flags.imageUnderstanding
          ? 'Active via multimodal vision in chat (attach or paste screenshots).'
          : 'Requires an active Gemini or Groq API key and Image Understanding feature flag.',
      category: 'multimodal',
    },
    {
      id: 'file-analysis',
      name: 'Expandable Software, ZIP & PDF Knowledge Base',
      description:
        'Structured repository for organization tools, ZIP packages, PDF guides, and batch-processing scripts inspectable by administrators.',
      status: 'active',
      requirement: 'Managed in Admin Console > Tools, ZIPs & PDFs (expandable without rebuilding).',
      category: 'tools',
    },
    {
      id: 'web-search',
      name: 'Dynamic Web Research (Google Search Grounding)',
      description:
        'Live web research for current software versions, official docs, UI changes, installation steps, and source links.',
      status: hasAnyAiKey && flags.webSearch ? 'active' : 'pending_configuration',
      requirement:
        hasAnyAiKey && flags.webSearch
          ? 'Active via live web search & grounding.'
          : 'Requires an active AI API key and Web Search feature flag.',
      category: 'tools',
    },
    {
      id: 'autonomous-agents',
      name: 'Advanced AI Agents',
      description: 'Multi-step background workflows and specialized task orchestration.',
      status: 'pending_configuration',
      requirement: 'Requires background job queue and tool permissions.',
      category: 'tools',
    },
    {
      id: 'website-integration',
      name: 'Company Website & Catalog Auto-Sync',
      description:
        'Automatically feeds every website update (courses, classes, software resources, Software Store offers, and public official website pages) straight into the AI assistant and voice engine.',
      status: flags.websiteIntegration ? 'active' : 'pending_configuration',
      requirement: flags.websiteIntegration
        ? 'Active: live database updates & public official website sync feed the AI automatically.'
        : 'Enable Company Website Integration in Admin Limits & Features.',
      category: 'integration',
    },
  ];
}
