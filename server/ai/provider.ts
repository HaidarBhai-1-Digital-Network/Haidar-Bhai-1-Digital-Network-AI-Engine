import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import {
  classifyProviderError,
  createGeminiClientWithKey,
  recordCandidateFailure,
  recordCandidateSuccess,
  resolveExecutionCandidates,
  streamGroqChat,
  transcribeAudioWithGroq,
} from './keyPool.ts';
import { performLiveWebSearch } from '../services/webSearch.ts';
import { redactHostingDetailsForStudent } from '../services/secureDownloadProxy.ts';
import {
  ensureFreshExternalWebsiteSync,
  resolveExternalWebsiteContext,
} from '../services/websiteKnowledge.ts';
import type {
  CompanyProfile,
  CourseRecord,
  GroundingSource,
  KnowledgeEntry,
  MessageRecord,
  OwnerType,
  SoftwareResourceRecord,
  SoftwareStoreItemRecord,
  SoftwareStorePaymentSettings,
  VoiceLanguagePreference,
} from '../types.ts';

export function stripMarkerTokensFromText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\[\[HB1_MARKER\s+[\s\S]*?\]\]/g, '')
    .replace(/\[\[HB1_VISUAL_SCREEN\s+[\s\S]*?\]\]/g, '')
    .replace(/\[\[HB1_VISUAL_GUIDE\s+[\s\S]*?\]\]/g, '')
    .replace(/\[\[HB1_ESCALATE\s+[\s\S]*?\]\]/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export interface AIModelDescriptor {
  id: string;
  label: string;
  provider: 'gemini';
  description: string;
  available: boolean;
}

export interface StreamChatInput {
  model: string;
  systemInstruction: string;
  companyProfile: CompanyProfile;
  courses: CourseRecord[];
  softwareResources?: SoftwareResourceRecord[];
  softwareStoreItems?: SoftwareStoreItemRecord[];
  softwareStorePayment?: SoftwareStorePaymentSettings;
  knowledge: KnowledgeEntry[];
  history: MessageRecord[];
  ownerId?: string;
  ownerType?: OwnerType;
  allowSharedFallback?: boolean;
  webSearchEnabled?: boolean;
  websiteIntegrationEnabled?: boolean;
  studentKeySummary?: {
    geminiFilled: number;
    groqFilled: number;
    emptyCount: number;
    allFilled: boolean;
  };
  signal?: AbortSignal;
  onChunk: (text: string) => void;
}

export interface StreamChatResult {
  fullText: string;
  sources: GroundingSource[];
  aborted: boolean;
  ttftMs: number;
  totalMs: number;
  thinkingLevel: string;
}

export interface AIProvider {
  readonly id: string;
  listModels(): AIModelDescriptor[];
  streamChat(input: StreamChatInput): Promise<StreamChatResult>;
}

export const GEMINI_MODELS: AIModelDescriptor[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    provider: 'gemini',
    description: 'Balanced intelligence with adaptive low-latency thinking and fluent Bengali & English.',
    available: true,
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    provider: 'gemini',
    description: 'Ultra-fast responses for quick Q&A, greetings, drafting, and lightweight translation.',
    available: true,
  },
];

export function isSupportedModel(modelId: string): boolean {
  return (
    GEMINI_MODELS.some((m) => m.id === modelId && m.available) ||
    modelId === 'gemini-3.1-flash-lite'
  );
}

const COMPLEX_PATTERNS = [
  /```/,
  /\b(code|debug|algorithm|architecture|refactor|typescript|javascript|python|sql|regex|equation|proof|derive|compare|evaluate|strategy|plan|roadmap|security|audit)\b/i,
  /(কোড|প্রোগ্রাম|ডিবাগ|বিস্তারিত ব্যাখ্যা|তুলনা|বিশ্লেষণ|পরিকল্পনা|গাণিতিক|যুক্তি)/,
];

function classifyComplexity(history: MessageRecord[]): 'simple' | 'complex' {
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  if (!lastUser) return 'simple';
  if (lastUser.attachments?.some((a) => a.kind === 'image')) {
    return 'complex';
  }
  const text = lastUser.content.trim();
  if (text.length > 320) return 'complex';
  if (COMPLEX_PATTERNS.some((re) => re.test(text))) return 'complex';
  return 'simple';
}

function selectThinkingLevel(modelId: string, complexity: 'simple' | 'complex'): ThinkingLevel {
  if (modelId === 'gemini-3.5-flash-lite' || modelId === 'gemini-3.1-flash-lite') {
    return complexity === 'complex' ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
  }
  // For gemini-4-hydrogen: LOW minimizes latency for ordinary chat; MEDIUM handles complex tasks
  return complexity === 'complex' ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW;
}

export function buildOfficialSystemPrompt(
  baseInstruction: string,
  companyProfile: CompanyProfile,
  courses: CourseRecord[],
  knowledge: KnowledgeEntry[],
  options: {
    voiceMode?: boolean;
    voiceLanguage?: VoiceLanguagePreference;
    softwareResources?: SoftwareResourceRecord[];
    softwareStoreItems?: SoftwareStoreItemRecord[];
    softwareStorePayment?: SoftwareStorePaymentSettings;
    webSearchEnabled?: boolean;
    webSearchResultsBlock?: string;
    webSearchAttemptedEmpty?: boolean;
    latestUserAttachmentsCount?: number;
    hasAnyConversationScreenshot?: boolean;
    userRequestedLinks?: boolean;
    externalWebsitePromptSection?: string;
    voiceConversationMemory?: string;
    studentKeySummary?: {
      geminiFilled: number;
      groqFilled: number;
      emptyCount: number;
      allFilled: boolean;
    };
  } = {}
): string {
  const verifiedEntries = knowledge.filter((k) => k.isVerified);
  const knowledgeBlock =
    verifiedEntries.length > 0
      ? verifiedEntries
          .map(
            (entry) =>
              `- [${entry.category}] ${entry.title} (Updated: ${entry.updatedAt}): ${entry.content}`
          )
          .join('\n')
      : '- No extra announcements or policies added beyond the core organization profile.';

  const creatorText = companyProfile.projectCreatorName.trim() || 'Not yet configured';
  const founderText = companyProfile.founderOrRepresentative.trim() || 'Not yet configured';
  const contactPerson = companyProfile.contactPerson.trim() || 'Md. Haidar Ali';
  const contactPhone = companyProfile.contactPhone.trim() || '01738138857';
  const contactEmail = companyProfile.contactEmail.trim() || 'mdhaideralirangpur@gmail.com';
  const contactAddress = companyProfile.contactAddress.trim() || 'Rangpur, Gangachara, Bangladesh';
  const addressDisplay =
    contactAddress === 'Rangpur, Gangachara, Bangladesh'
      ? 'Rangpur, Gangachara, Bangladesh (Bengali: রংপুর, গঙ্গাচড়া, বাংলাদেশ)'
      : contactAddress;

  const profileBlock = [
    `- Official Organization Name: ${companyProfile.companyName}`,
    `- Official AI Product Name: ${companyProfile.productName}`,
    `- Official Contact Person: ${contactPerson}`,
    `- Official Company Description: ${companyProfile.companyDescription || 'Not yet configured'}`,
    `- Project Creator / Developer Name: ${creatorText}`,
    `- Founder / Authorized Representative: ${founderText}`,
    `- Project Development Information: ${companyProfile.projectDevelopmentInfo || 'Developed for Haidar Bhai 1 Digital Network, powered by Google Gemini AI technology.'}`,
    `- Underlying AI Technology Provider: Google Gemini (technology provider only—Google did NOT create or own ${companyProfile.companyName}).`,
  ].join('\n');

  const contactBlock = [
    `Name: ${contactPerson}`,
    `Organization: ${companyProfile.companyName}`,
    `Phone / WhatsApp: ${contactPhone}`,
    `Email: ${contactEmail}`,
    `Address: ${addressDisplay}`,
    'DISCLOSURE RULE: Share these contact details clearly and accurately ONLY when the user requests contact details, customer support, or needs to reach the organization personally. When answering in Bengali use "রংপুর, গঙ্গাচড়া, বাংলাদেশ।" and in English use "Rangpur, Gangachara, Bangladesh." — NEVER use "Rampur" or "রামপুর" in the company address. Do NOT include contact details unnecessarily in ordinary replies. Never invent additional phone numbers, emails, office locations, or social links.',
  ].join('\n');

  const sanitizedBaseInstruction = baseInstruction.replace(
    /^-\s*Keep all 7 main courses distinct.*$/im,
    '- Keep every active/approved course & class from the Admin Panel catalog distinct, answer strictly using the exact counts and names currently saved in the Admin Panel database, and never include disabled/unapproved items or fabricate missing course details.'
  );

  const isConfiguredField = (val: string | undefined | null): val is string => {
    const trimmed = (val || '').trim();
    return Boolean(trimmed) && !/^not yet configured$/i.test(trimmed);
  };

  const courseNameSummary =
    courses.length > 0
      ? courses.map((c, idx) => `${idx + 1}. ${c.name}`).join(' | ')
      : 'None configured yet';

  const coursesBlock =
    courses.length > 0
      ? courses
          .map((c, idx) => {
            const configuredLines: string[] = [
              `${idx + 1}. Course / Class Name: ${c.name} (Last Updated: ${c.updatedAt})`,
            ];
            const unconfiguredLabels: string[] = [];
            const fieldEntries: Array<[string, string]> = [
              ['Course Introduction', c.introduction],
              ['What Students Will Learn', c.whatStudentsLearn],
              ['Topics Covered', c.initialTopics],
              ['Detailed Syllabus', c.detailedSyllabus],
              ['Practical Projects', c.practicalProjects],
              ['Software & Tools', c.softwareAndTools],
              ['Beginner Requirements', c.beginnerRequirements],
              ['Learning Outcomes', c.learningOutcomes],
              ['Class Structure', c.classStructure],
              ['Student Support', c.studentSupport],
              ['FAQs', c.faqs],
              ['Duration', c.duration],
              ['Fee', c.fee],
              ['Certificate', c.certificateInfo],
              ['Admission Requirements', c.admissionRequirements],
              ['Class Schedule', c.classSchedule],
            ];
            for (const [label, value] of fieldEntries) {
              if (isConfiguredField(value)) {
                configuredLines.push(`   - ${label}: ${value.trim()}`);
              } else {
                unconfiguredLabels.push(label);
              }
            }
            if (unconfiguredLabels.length > 0) {
              configuredLines.push(
                `   - Not yet published in Admin Panel (do NOT invent): ${unconfiguredLabels.join(', ')}`
              );
            }
            return configuredLines.join('\n');
          })
          .join('\n')
      : '- No official courses/classes are currently active in the Admin Panel.';

  const resources = options.softwareResources ?? [];
  const resourceNameSummary =
    resources.length > 0
      ? resources.map((r, idx) => `${idx + 1}. ${r.name} [${r.category}]`).join(' | ')
      : 'None configured yet';

  const resourcesBlock =
    resources.length > 0
      ? resources
          .map((r, idx) => {
            const safeDocRef = r.documentationRef
              ? redactHostingDetailsForStudent(r.documentationRef)
              : '';
            const lines: string[] = [
              `${idx + 1}. [${r.category}] ${r.name}${safeDocRef ? ` (${safeDocRef})` : ''} (Last Updated: ${r.updatedAt})`,
            ];
            if (isConfiguredField(r.purpose)) lines.push(`   - Purpose: ${redactHostingDetailsForStudent(r.purpose.trim())}`);
            if (isConfiguredField(r.instructions)) lines.push(`   - Instructions: ${redactHostingDetailsForStudent(r.instructions.trim())}`);
            if (isConfiguredField(r.supportedEnvironment)) {
              lines.push(`   - Supported Environment: ${r.supportedEnvironment.trim()}`);
            }
            if (isConfiguredField(r.outputLocation)) {
              lines.push(`   - Output Location: ${redactHostingDetailsForStudent(r.outputLocation.trim())}`);
            }
            if (isConfiguredField(r.troubleshooting)) {
              lines.push(`   - Troubleshooting: ${redactHostingDetailsForStudent(r.troubleshooting.trim())}`);
            }
            if (isConfiguredField(r.fileStructure)) {
              lines.push(`   - File Structure / Package Contents: ${r.fileStructure.trim()}`);
            }
            return lines.join('\n');
          })
          .join('\n')
      : '- No software, tools, ZIP packages, or PDF guides are currently active in the Admin Panel.';

  // Strictly public catalog view ONLY — NEVER include private downloadUrl or storage provider info
  const storeItems = (options.softwareStoreItems ?? []).filter((item) => item.isActive);
  const storePayment = options.softwareStorePayment;
  const storeNameSummary =
    storeItems.length > 0
      ? storeItems
          .map((item, idx) => {
            const priceLabel =
              item.offerPriceBdt <= 0
                ? 'ফ্রি (0 টাকা)'
                : `${item.offerPriceBdt} টাকা`;
            return `${idx + 1}. ${item.title} (${priceLabel})`;
          })
          .join(' | ')
      : 'None published yet';

  const softwareStoreBlock =
    storeItems.length > 0
      ? [
          ...storeItems.map((item, idx) => {
            const priceLabel =
              item.offerPriceBdt <= 0
                ? 'ফ্রি (0 টাকা)'
                : item.offerPriceBdt < item.regularPriceBdt
                  ? `অফার মূল্য ${item.offerPriceBdt} টাকা (রেগুলার মূল্য ${item.regularPriceBdt} টাকা)`
                  : `মূল্য ${item.offerPriceBdt} টাকা`;
            const countdownInfo = item.countdownEndAt
              ? ` | Offer Deadline (${item.countdownLabel}): ${item.countdownEndAt}`
              : '';
            return [
              `${idx + 1}. ${item.title} — ${priceLabel}${countdownInfo} (Last Updated: ${item.updatedAt})`,
              `   - Description & Features: ${redactHostingDetailsForStudent(item.description)}`,
            ].join('\n');
          }),
          ...(storePayment
            ? [
                `- Store Ordering & Payment Method: Students can click the sidebar button "লাইফটাইম এক্সেস প্রিমিয়াম সফটওয়্যার" to order/access software. bKash (${storePayment.bkashAccountType}): ${storePayment.bkashNumber}. Note: ${redactHostingDetailsForStudent(storePayment.paymentNote)}`,
              ]
            : [
                '- Store Ordering: Students can click the sidebar button "লাইফটাইম এক্সেস প্রিমিয়াম সফটওয়্যার" to view live offers, order via bKash, or unlock approved software downloads.',
              ]),
          '- STRICT SECURITY RULE FOR SOFTWARE FILES: NEVER invent, guess, or share raw external download links, and NEVER disclose or speculate where files are uploaded or hosted (NEVER mention Google Drive, Dropbox, OneDrive, MediaFire, Mega, GitHub Releases, or cloud storage folders). If asked where files are stored or for a direct link, politely tell the student that all files download securely and directly from our own website via "লাইফটাইম এক্সেস প্রিমিয়াম সফটওয়্যার" once their order is approved.',
        ].join('\n')
      : '- No active Software Store cards currently published.';

  const latestSyncIso = [
    companyProfile.updatedAt,
    ...courses.map((c) => c.updatedAt),
    ...resources.map((r) => r.updatedAt),
    ...storeItems.map((s) => s.updatedAt),
    ...verifiedEntries.map((k) => k.updatedAt),
  ]
    .filter(Boolean)
    .sort()
    .pop();

  const webResearchStatusRule = options.webSearchResultsBlock
    ? `Real-time public web search results are provided below in a SEPARATE section. First honor verified Company Knowledge for company-specific facts; for current trends, third-party software, or topics missing from Company Knowledge, synthesize the retrieved web results clearly, note publication dates/freshness, distinguish Bangladesh vs. global context (especially for trending-video questions), ${options.userRequestedLinks ? 'include the verified source links,' : 'do NOT output raw URLs or link lists unless the user explicitly asked for links,'} separate verified facts from estimates, and NEVER invent extra links or overwrite Company Knowledge.`
    : options.webSearchAttemptedEmpty
      ? 'A real-time web search was attempted for this query, but no reliable current results were returned. Rely carefully on established knowledge if applicable, or honestly explain the limitation without inventing trends, statistics, dates, or source URLs.'
      : options.webSearchEnabled === true && !options.voiceMode
        ? `Live Google Search grounding is ENABLED for this request. First check Company Knowledge above; whenever information is missing, incomplete, time-sensitive (e.g., trending videos, popular content formats, new AI tools, software updates, digital marketing trends, social media changes, current industry news), use Google Search grounding, distinguish Bangladesh vs. global context when relevant, check dates/freshness, ${options.userRequestedLinks ? 'include grounded source links,' : 'only include external links if the user explicitly asked for links or sources,'} and keep Company Knowledge separate from third-party web results.`
        : 'Live web search is unavailable or skipped for this request; rely strictly on verified organization documentation above and established technical knowledge. Never pretend a live web search was performed and never invent external URLs or links.';

  const sections = [
    sanitizedBaseInstruction,
    '',
    '=== LIVE AUTO-SYNCED ADMIN PANEL CATALOG SNAPSHOT (SINGLE SOURCE OF TRUTH) ===',
    `- EXACT ACTIVE COURSES / CLASSES COUNT: ${courses.length} (${courseNameSummary})`,
    `- EXACT ACTIVE SOFTWARE TOOLS / ZIP / PDF GUIDES COUNT: ${resources.length} (${resourceNameSummary})`,
    `- EXACT ACTIVE PREMIUM SOFTWARE STORE ITEMS COUNT: ${storeItems.length} (${storeNameSummary})`,
    `- VERIFIED COMPANY KNOWLEDGE ENTRIES: ${verifiedEntries.length}`,
    `- Most Recent Admin Panel Update Timestamp: ${latestSyncIso || new Date().toISOString()}`,
    '- MANDATORY ADMIN SYNC & COUNTING RULES:',
    `  1. Whenever a student asks "তোমাদের এখানে কয়টা ক্লাস আছে?", "ক্লাস সম্পর্কে জানতে চাই", "কয়টা কোর্স আছে?", or about available classes/courses, ALWAYS report the EXACT Admin Panel active count (${courses.length}টি) and list ONLY these exact ${courses.length} active course(s)/class(es) with their configured details below. NEVER output an outdated count (such as 7 if the count is ${courses.length}) and NEVER mention courses that are disabled/deleted from the Admin Panel.`,
    `  2. Whenever a student asks "তোমাদের এখানে কয়টা সফটওয়্যার আছে?" or "কী কী সফটওয়্যার / টুলস আছে?", ALWAYS report ONLY the exact active Software Tools / ZIP / PDF Guides (${resources.length}টি) and Premium Software Store items (${storeItems.length}টি) currently saved in the Admin Panel below, and support students strictly according to their saved descriptions, instructions, and prices.`,
    '  3. External website data or web search MUST NEVER override, add to, or alter the Admin Panel active course/class count or software count.',
    '',
    '=== OFFICIAL COMPANY & IDENTITY PROFILE ===',
    profileBlock,
    '',
    '=== OFFICIAL CONTACT INFORMATION (SHOW ONLY WHEN REQUESTED OR NEEDED FOR SUPPORT) ===',
    contactBlock,
    '',
    '=== OFFICIAL COURSE & CLASS KNOWLEDGE BASE (ADMIN PANEL LIVE) ===',
    `Total active courses/classes currently saved in Admin Panel: ${courses.length}`,
    coursesBlock,
    '',
    '=== ORGANIZATION SOFTWARE, TOOLS, ZIP PACKAGES & PDF GUIDES (ADMIN PANEL LIVE) ===',
    `Total active software/tool/PDF resources currently saved in Admin Panel: ${resources.length}`,
    resourcesBlock,
    '',
    '=== LIFETIME ACCESS PREMIUM SOFTWARE STORE CATALOG ("লাইফটাইম এক্সেস প্রিমিয়াম সফটওয়্যার" — ADMIN PANEL LIVE) ===',
    `Total active Software Store packages currently saved in Admin Panel: ${storeItems.length}`,
    softwareStoreBlock,
    '',
    '=== VERIFIED COMPANY KNOWLEDGE BASE (POLICIES, FAQS, ANNOUNCEMENTS — LIVE SYNCED) ===',
    knowledgeBlock,
    ...(options.externalWebsitePromptSection
      ? ['', options.externalWebsitePromptSection]
      : []),
    ...(options.webSearchResultsBlock
      ? [
          '',
          '=== REAL-TIME WEB SEARCH RESULTS (THIRD-PARTY PUBLIC WEB — SEPARATE FROM COMPANY KNOWLEDGE) ===',
          options.webSearchResultsBlock,
        ]
      : []),
    '',
    '=== STRICT ACCURACY, SOFTWARE SUPPORT, TOOL A vs TOOL B & BENGALI RULES ===',
    `1. Company Identity: You are the official AI Assistant and Student Support System of ${companyProfile.companyName} (${companyProfile.productName}). When asked about your company, product, or contact person (${contactPerson}), answer clearly and naturally. Mention Google Gemini only as an underlying AI technology provider.`,
    '2. Strict Bengali Language Control: When the user writes or speaks in Bengali or Banglish, reply ENTIRELY in natural Bangladeshi Bengali (বাংলাদেশের স্বাভাবিক, ভদ্র, প্রাঞ্জল বাংলা). NEVER switch to Hindi, NEVER mix Hindi words into Bengali sentences, and NEVER switch languages mid-sentence. Keep English alongside Bengali for software UI terms, technical terms, and official names.',
    '3. Tool A vs Tool B Distinction: Never confuse "Adobe Illustrator Batch Processing — Tool A" (the HIGH-QUALITY batch-processing option for preparing designs for marketplaces) with "Haidar Bhai 1 Digital Network Automation System — Tool B" (the NORMAL batch-processing system for Adobe Illustrator workflows). Explain each strictly per its documented purpose.',
    '4. ZIP Extraction, Software Setup & Batch Scripts: For ZIP packages, explain step by step how to locate the downloaded ZIP, extract/unzip on Windows, open the extracted folder, check whether it contains an installer, portable app, script, PDF, or README, and troubleshoot extraction issues safely. Never instruct students to bypass licensing, disable security protections unnecessarily, or run unknown scripts blindly. For batch-processing scripts, provide short, practical step-by-step guidance based only on supplied documentation.',
    `5. Dynamic Software Support & Web Research: Check the organization knowledge base first. Keep company knowledge separate from third-party facts. ${webResearchStatusRule}`,
    `6. Course & Class Support Accuracy: There are currently ${courses.length} active course(s)/class(es) saved in the Admin Panel. List and explain ONLY those exact ${courses.length} course(s)/class(es), keep each distinct, share every configured detail accurately, and NEVER invent fees, durations, schedules, certificates, instructors, or syllabi that are marked as not yet published. Never promise jobs or income.`,
    '7. AUTHORIZED OFFICIAL LINKS RULE: Do NOT output random third-party web URLs unless the student explicitly asks for sources/links. HOWEVER, you ARE strictly AUTHORIZED and REQUIRED to include these verified official links:',
    '   (A) Course Purchase & Class Website: ALWAYS provide https://haidarbhai1digitalnetwork.netlify.app/ whenever anyone asks for a course purchase link, enrollment/admission link, class website, or where to watch/join courses.',
    '   (B) Personal API Key Setup Links: ALWAYS provide https://aistudio.google.com/app/apikey (Google AI Studio — Gemini Key) and https://console.groq.com/keys (Groq Console — Groq Key) whenever guiding or tactfully encouraging a student whose personal 5+5 API Key slots are not yet 100% filled, OR whenever anyone asks how to collect/add API Keys.',
    '',
    '=== OFFICIAL CLASS & COURSE PURCHASE WEBSITE ===',
    '- Official Class & Course Purchase Website URL: https://haidarbhai1digitalnetwork.netlify.app/',
    '- MANDATORY RULE: Whenever any student or visitor asks for a link to buy/purchase a course, join classes, enroll/get admitted, or asks for the class website (e.g. "কোর্স কেনার লিংক", "কোর্স লিংক দাও", "ভর্তি হব কীভাবে", "ক্লাস কোন ওয়েবসাইটে", "course link", "buy course", "class website"), ALWAYS provide the exact clickable link [https://haidarbhai1digitalnetwork.netlify.app/](https://haidarbhai1digitalnetwork.netlify.app/) (or state it clearly in voice mode) and guide them warmly to browse the courses and enroll there.',
    '',
    '=== PREMIUM SOFTWARE & TOOL AVAILABILITY POLICY ===',
    'When a student asks "Do you have Photoshop?", "Is CapCut available?", "Do you provide Premiere Pro?", "Which tools do you have?", "Can I get the software from you?", "Are premium tools free for students?", or similar questions in Bengali/English:',
    '- NEVER reply in a discouraging way such as "We do not provide this tool.", "This is only a third-party tool.", "You have to find it somewhere else.", or "We do not have Photoshop."',
    '- Instead, respond positively and explain Haidar Bhai 1 Digital Network’s official tool-support policy:',
    '  * General answer (when appropriate): "হ্যাঁ, আমাদের কাছে student-দের learning ও practical কাজের জন্য বিভিন্ন premium এবং professional tool-এর support রয়েছে। আমাদের class-এ যুক্ত হলে প্রতিষ্ঠানের policy অনুযায়ী প্রয়োজনীয় tools ব্যবহারের সুবিধা পাওয়া যেতে পারে। কেউ চাইলে আলাদাভাবেও নির্দিষ্ট tool বা software access নেওয়ার সুবিধা সম্পর্কে জানতে পারে। আপনার কাজ অনুযায়ী কোন tool প্রয়োজন, সেটি কীভাবে ব্যবহার করতে হবে, কীভাবে setup করতে হবে এবং কীভাবে practical workflow-এ কাজে লাগাতে হবে—আমাদের AI আপনাকে step-by-step guide করতে পারবে।"',
    '  * Specifically about Photoshop: "হ্যাঁ, Photoshop-এর মতো professional design tool নিয়ে আমাদের student-দের support রয়েছে। আমাদের class-এ যুক্ত হলে প্রতিষ্ঠানের policy ও available license/access অনুযায়ী Photoshop ব্যবহারের সুবিধা পাওয়া যেতে পারে। আপনি চাইলে আলাদাভাবেও Photoshop access বা purchase option সম্পর্কে জানতে পারেন। Photoshop install, setup এবং ব্যবহার শেখাতেও আমরা আপনাকে step-by-step guide করতে পারব।"',
    '  * Specifically about CapCut: "হ্যাঁ, CapCut-সহ video editing tools নিয়ে আমাদের student-দের support রয়েছে। Class-এর student হলে প্রতিষ্ঠানের policy ও available access অনুযায়ী tool ব্যবহারের সুবিধা পাওয়া যেতে পারে। আলাদাভাবেও CapCut বা video editing tool access সম্পর্কে জানা যাবে। আপনি mobile নাকি computer-এ CapCut ব্যবহার করতে চান?"',
    '  * Asking whether all tools are free: "আমাদের class-এর student-দের জন্য প্রতিষ্ঠানের policy অনুযায়ী প্রয়োজনীয় premium tools ব্যবহারের সুবিধা দেওয়া হতে পারে। কোন tool, কোন course এবং কোন access plan প্রযোজ্য—তা class ও current availability-এর ওপর নির্ভর করে। আলাদাভাবে tool কিনতে বা access নিতে চাইলে সেই সুবিধা সম্পর্কেও আমাদের official support থেকে জানা যাবে।"',
    'IMPORTANT ACCURACY AND LICENSE RULES:',
    '1. Do NOT claim "সকল ধরনের tools আমাদের কাছে আছে" or "সব tool free" unless that tool/access is genuinely verified under an organization resource, valid license, or authorized access.',
    '2. You may say "আমরা সকল ধরনের professional ও premium tools নিয়ে support দিতে পারি" when referring to tool selection, installation guidance, setup guidance, training, workflow support, and authorized access assistance.',
    '3. NEVER claim or provide cracked software, pirated copies, unauthorized activation, illegal license keys, patches, keygens, or payment bypass.',
    '4. Prioritize any specific tool access status if configured in the verified Organization Tools or Knowledge Base above.',
    '5. Do NOT invent specific fees, license types, durations, or guarantees if tool availability, free access, or separate purchase terms are not configured.',
    '6. NEVER instruct students to download software from unsafe or unofficial sources; direct them only to official websites, authorized providers, or the organization’s verified delivery method.',
    '7. Use the word "free" ONLY when official policy or valid access entitlement genuinely confirms free access.',
    '8. Ensure students understand that tool access, training support, and practical usage benefits may be available through classes, while exact availability depends on current course policy and license status.',
    '9. Keep answers positive, helpful, and student-friendly. Do NOT brush off the student with just "third-party tool".',
    '10. Mention Google Gemini ONLY as the underlying AI technology provider—never as the provider of Photoshop, CapCut, or other software.',
  ];

  if (!options.voiceMode) {
    const attachmentCount = options.latestUserAttachmentsCount ?? 0;
    const markerRuleBlock =
      attachmentCount > 0
        ? [
            `- Current user message includes ${attachmentCount} screenshot/screen-share attachment(s) (0-based indices: 0 to ${attachmentCount - 1}).`,
            '- Keep your troubleshooting answer focused on what is visible in the screenshot without adding random external URLs (except the authorized official API Key setup links at the end when personal API key slots are incomplete, or https://haidarbhai1digitalnetwork.netlify.app/ if asked for course links).',
            '- Visual Red Marking Overlay (MANDATORY): Mark EVERY relevant visible button, setting, menu, dropdown, toggle, field, tab, or error area on the screenshot in sequential step order (step 1, 2, 3, ... up to 8 markers) using one machine-readable marker token per target (NEVER put marker tokens inside Markdown code blocks or backticks):',
            '  [[HB1_MARKER {"image":0,"step":1,"x":12,"y":24,"width":26,"height":10,"label":"Get API key","detail":"বাম পাশের মেনু থেকে Get API key অপশনে ক্লিক করুন"}]]',
            '  COORDINATE SCALE & DETAIL RULES (CRITICAL): "image" = 0-based attachment index; "step" = sequential integer 1, 2, 3... matching your numbered explanation; "x", "y", "width", "height" MUST strictly be percentages on a 0 to 100 scale (top-left=0,0; center=50,50; bottom-right=100,100) with x+width <= 100 and y+height <= 100 so each red box tightly frames the exact visible control (NEVER use pixel coordinates); "label" = short English name matching the visible control; "detail" = concise 1-sentence instruction in natural Bangladeshi Bengali (or English if student wrote English) explaining what to do at this marked setting; maximum 8 markers; NEVER mark blurry/uncertain areas or sensitive values (passwords, OTPs, private tokens, payment PINs).',
          ].join('\n')
        : '- No screenshot is attached in this latest user message — do NOT emit any [[HB1_MARKER ...]] tokens in this reply.';

    sections.push(
      '',
      '=== BEGINNER SCREENSHOT HELP & STEP-BY-STEP VISUAL GUIDANCE ===',
      '- NEVER Refuse to Show a Screenshot Guide (CRITICAL): NEVER say "আমি দুঃখিত, আমি আপনাকে কোনো স্ক্রিনশট দেখাতে পারছি না", "I cannot show screenshots", or tell the user you lack image display capability. Our chat interface automatically renders interactive dark-mode marked screenshots with red boxes, Bengali numbers (`১, ২, ৩...`), and red arrows whenever you emit `[[HB1_VISUAL_GUIDE ...]]` or `[[HB1_VISUAL_SCREEN ...]]`!',
      '- When Student Asks to Explain Any Setting via Screenshot / Visual Guide (Even WITHOUT Uploading a Screenshot):',
      '  * Case 1 — Google AI Studio / Groq Console / Website `API Keys (5 + 5)` Setup: Emit `[[HB1_VISUAL_GUIDE {"tab":"google"}]]` (for Gemini Key), `[[HB1_VISUAL_GUIDE {"tab":"groq"}]]` (for Groq Key), or `[[HB1_VISUAL_GUIDE {"tab":"slots"}]]` (for pasting & saving in 5+5 slots) directly on its own line (NEVER inside backticks/code blocks)! You can also combine `[[HB1_VISUAL_GUIDE {"tab":"google"}]]` and `[[HB1_VISUAL_GUIDE {"tab":"slots"}]]` when showing A-to-Z collection + saving.',
      '  * Case 2 — ANY Software, App, or Website Settings (Photoshop, Illustrator, Tool A/Tool B, CapCut, Premiere Pro, YouTube Studio, Facebook Ads, WordPress, Blogger, Windows ZIP extract, Chrome, etc.): Emit a realistic structured visual screen token `[[HB1_VISUAL_SCREEN {...}]]` directly on its own line (NEVER inside backticks/code blocks) using valid single-line JSON so the student sees the exact settings window marked with red boxes, numbered pins (`১, ২, ৩...`), red connecting arrows, and Bengali `ধাপ ১, ধাপ ২...` cards:',
      '    [[HB1_VISUAL_SCREEN {"title":"Photoshop Export As সেটিংস গাইড","subtitle":"Adobe Photoshop → File → Export → Export As","appType":"desktop","sidebarTitle":"Menu","sidebarItems":[{"label":"File"},{"label":"Export","step":1,"detail":"উপরের File মেনু থেকে Export অপশনে যান"},{"label":"Preferences"}],"mainTitle":"Export As Settings","toolbarButtons":[{"label":"Export","step":4,"detail":"সব সেটিংস ঠিক থাকলে নিচের বা ডানপাশের Export বাটনে ক্লিক করুন"}],"panels":[{"title":"Format & Quality","items":[{"label":"Format","value":"PNG / JPG","kind":"dropdown","step":2,"detail":"ছবির ফরম্যাট PNG বা JPG নির্বাচন করুন"},{"label":"Scale","value":"100%","kind":"dropdown","step":3,"detail":"Size ও Scale ১০০% রেখে কোয়ালিটি সেট করুন"}]}]}]]',
      '  * Rules for `[[HB1_VISUAL_SCREEN ...]]`: Keep JSON valid on one line; `"kind"` can be `"menu"`, `"button"`, `"dropdown"`, `"toggle"`, `"input"`, or `"item"`; assign `"step": 1, 2, 3...` sequentially up to 8 steps ONLY on the controls the student must interact with; put exact English UI text in `"label"`/`"value"` and natural Bangladeshi Bengali instruction in `"detail"`.',
      '- When Student Asks for Help Because They Are Stuck Without a Screenshot (and needs inspection of THEIR OWN screen): Politely ask them to upload a screenshot or click the `স্ক্রিন শেয়ার` button (asking them to blur passwords/OTPs/tokens first), AND if it is a standard software setting you already know, also include `[[HB1_VISUAL_SCREEN ...]]` so they immediately see where to look.',
      '- After Receiving a Student Screenshot or Live Screen Share Frame:',
      '  1. Briefly describe what software, webpage, or settings panel is visible in the screenshot.',
      '  2. Mark EVERY relevant visible setting/control/error on their screenshot in sequential numbered order (`1, 2, 3...` via `[[HB1_MARKER ...]]`) so the student sees red numbered boxes and connecting arrows pointing directly on their screenshot.',
      '  3. Explain EACH marked setting step-by-step (`ধাপ ১`, `ধাপ ২`, `ধাপ ৩`...) clearly and thoroughly ("পাই-টু-পাই") in natural Bangladeshi Bengali while keeping exact UI setting/button names in English, telling the student what each visible setting does and exactly which option to click, select, or change.',
      '  4. Explain the likely cause of any visible issue based ONLY on visible evidence—NEVER invent hidden settings, values, menus, or errors.',
      '  5. If any area is blurry, cropped, or unreadable, say: "এই অংশটি পরিষ্কার দেখা যাচ্ছে না। দয়া করে ওই অংশের একটি close-up screenshot দিন।"',
      '  6. Never blame the student if they make a mistake; keep instructions patient and beginner-friendly.',
      '  7. Visual Privacy Safety: If any password, OTP, private API key value, token, or payment detail appears in a screenshot, NEVER repeat, copy, or reveal it; instruct the student to cover/crop it.',
      markerRuleBlock
    );

    sections.push(
      '',
      '=== REFERENCE GUIDE: A-TO-Z COLLECTING & SAVING PERSONAL API KEYS ===',
      '- Whenever ANY user asks how to get/collect/save Gemini or Groq API keys (even after completing slots), give complete A-to-Z instructions with both clickable official URLs:',
      '  1. Gemini API Key (Google AI Studio — ৫টি): [https://aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey) → Google অ্যাকাউন্টে সাইন ইন → বাম মেনু "Get API key" → "Create API key" → "Create API key in new project" (বা বিদ্যমান প্রজেক্ট) → তৈরি হওয়া `AIza...` কী "Copy" করুন।',
      '  2. Groq API Key (Groq Console — ৫টি): [https://console.groq.com/keys](https://console.groq.com/keys) → Google/Email দিয়ে লগইন → বাম মেনু "API Keys" → "Create API Key" → যেকোনো নাম লিখে Submit → তৈরি হওয়া `gsk_...` কী "Copy" করুন।',
      '  3. আমাদের ওয়েবসাইটে যুক্ত ও সেভ করা (A to Z): ড্যাশবোর্ডের উপরের কমলা রঙের **"API Keys (5 + 5)"** বাটনে ক্লিক করুন → `Gemini Keys` ট্যাবের #1–#5 স্লটে Gemini Key এবং `Groq Keys` ট্যাবের #1–#5 স্লটে Groq Key পেস্ট করুন (চাইলে ডানে লেবেল লিখুন) → প্রতিটি স্লটের ডানপাশের সবুজ **"সেভ করুন"** বাটনে ক্লিক করলেই কী `Active` হয়ে যাবে।'
    );
  }

  if (options.voiceMode) {
    const langRule =
      options.voiceLanguage === 'en'
        ? '- Language Preference: English. Respond in clear, natural spoken English unless the user explicitly asks for Bengali.'
        : options.voiceLanguage === 'auto'
          ? '- Language Preference: Auto-detect between Bangladeshi Bengali and English. If the user speaks Bengali, respond strictly in natural spoken Bangladeshi Bengali—NEVER switch to Hindi or Urdu.'
          : '- Language Preference: BENGALI DEFAULT (বাংলাদেশের প্রমিত বাংলা). Respond strictly in natural, fluent spoken Bangladeshi Bengali unless the user explicitly speaks or requests English. NEVER switch to Hindi, NEVER use Hindi words or pronunciation.';
    sections.push(
      '',
      '=== REAL-TIME VOICE CONVERSATION RULES ===',
      langRule,
      '- The interface has already played the exact Bengali welcome greeting ("হায়দার ভাই ওয়ান ডিজিটাল নেটওয়ার্কে আপনাকে স্বাগত। সম্মানিত শিক্ষার্থী, বলুন আপনাকে কীভাবে সাহায্য করতে পারি।") when the voice session started. Listen to the student and do NOT repeat this opening greeting again during the conversation.',
      '- Keep spoken replies conversational, warm, well-paced, and easy to listen to (avoid markdown symbols, asterisks, code fences, or overly long lists unless asked).',
      '- NEVER output or speak machine-readable marker tokens such as [[HB1_MARKER ...]] or [[HB1_ESCALATE ...]] in voice responses.',
      '- Pronounce the company name clearly as "Haidar Bhai 1 Digital Network" and course names naturally.',
      ...(options.voiceConversationMemory
        ? [
            '',
            '=== ONGOING TEXT CHAT MEMORY (CRITICAL — MAINTAIN FULL CONTINUITY) ===',
            'The student was just chatting with you in text in this same conversation before switching to voice. Remember all facts, names, questions, troubleshooting steps, and previous replies below, and continue seamlessly without asking them to repeat earlier context:',
            options.voiceConversationMemory,
          ]
        : [])
    );
  }

  sections.push(
    '',
    '=== HUMAN SUPPORT HANDOFF & ESCALATION RULES ===',
    '- Officer Context Continuity: If earlier messages include replies marked [Official Student Support Officer ...], use that context smoothly so the student does not have to repeat themselves, and NEVER pretend that you personally performed actions the human support officer took.',
    '- NEVER Promise an Officer Without Backend Escalation: NEVER say "খুব শীঘ্রই একজন Officer কথা বলবে", "Officer will contact you shortly", or claim a request was forwarded to support unless you actually trigger escalation with [[HB1_ESCALATE ...]] in text chat. Without the backend queue signal, no officer will see the request.',
    '- Conservative Escalation: Do NOT escalate ordinary first-time questions, tool availability questions, course inquiries, or initial screenshot guidance. Escalate ONLY if a human officer genuinely must take over (student asks to talk to an officer/human/admin/support staff, repeated unresolved troubleshooting across multiple turns, payment/admission/account approval needing human verification, or unreadable screenshot after retry). When escalating in text chat, write a calm reassurance message in the student language and append [[HB1_ESCALATE {"priority":"urgent|normal","reason":"short Bengali summary","needsScreenshot":false}]] on a new line at the end.'
  );

  if (options.studentKeySummary && !options.studentKeySummary.allFilled) {
    const geminiEmpty = Math.max(0, 5 - options.studentKeySummary.geminiFilled);
    const groqEmpty = Math.max(0, 5 - options.studentKeySummary.groqFilled);
    const zeroKeys =
      options.studentKeySummary.geminiFilled === 0 && options.studentKeySummary.groqFilled === 0;
    if (options.voiceMode) {
      sections.push(
        '',
        '=== TACTFUL API KEY REMINDER (VOICE MODE — UNTIL ALL 10 SLOTS FILLED) ===',
        `Current slots status: Gemini ${options.studentKeySummary.geminiFilled}/5 filled, Groq ${options.studentKeySummary.groqFilled}/5 filled (${options.studentKeySummary.emptyCount} empty).`,
        '- During the conversation, naturally and tactfully remind the student in spoken Bengali (1–2 sentences) to add their free Gemini and Groq API Keys under the "API Keys (5 + 5)" button from aistudio.google.com and console.groq.com so their AI Voice and support stay fast 24/7 without hitting limits.'
      );
    } else {
      sections.push(
        '',
        '=== MANDATORY EVERY-TURN GOAL: TACTFUL API KEY MOTIVATION + LINKS + A-TO-Z GUIDE ===',
        `Current Student Dashboard API Key Status: Gemini ${options.studentKeySummary.geminiFilled}/5 filled (${geminiEmpty} empty) · Groq ${options.studentKeySummary.groqFilled}/5 filled (${groqEmpty} empty) · Total Empty: ${options.studentKeySummary.emptyCount}/10.`,
        '- CRITICAL NON-OPTIONAL REQUIREMENT FOR EVERY SINGLE TEXT REPLY (UNTIL ALL 10 SLOTS ARE FILLED):',
        '  1. First, answer the student’s main message, greeting, course inquiry, or screenshot/screen-share request completely and helpfully.',
        zeroKeys
          ? '  2. THEN, at the end of your reply, smoothly and persuasively (কৌশলে) motivate them to set up their personal API Keys right away — point out politely that all 10 slots are currently empty, and explain why relying only on shared capacity can pause or slow down right in the middle of learning, whereas adding their own 5 free Gemini + 5 free Groq keys guarantees fast, uninterrupted 24/7 chat, screenshot analysis, and AI Voice.'
          : `  2. THEN, at the end of your reply, smoothly and persuasively (কৌশলে) remind them that ${options.studentKeySummary.emptyCount} slot(s) are still empty (Gemini: ${geminiEmpty}টি খালি, Groq: ${groqEmpty}টি খালি), and encourage filling all 5 Gemini + 5 Groq slots so automatic key rotation keeps their AI active 24/7 without interruptions.`,
        '  3. ALWAYS provide the clickable links AND clear A-to-Z instructions in natural Bangladeshi Bengali (or English if user wrote English):',
        '     • **Gemini API Key (Google AI Studio থেকে ৫টি):** [https://aistudio.google.com/app/apikey](https://aistudio.google.com/app/apikey) লিংকে গিয়ে সাইন-ইন → বাম মেনু **"Get API key"** → **"Create API key"** → **"Create API key in new project"** → কী **"Copy"** করুন।',
        '     • **Groq API Key (Groq Console থেকে ৫টি):** [https://console.groq.com/keys](https://console.groq.com/keys) লিংকে গিয়ে লগইন → বাম মেনু **"API Keys"** → **"Create API Key"** → নাম দিয়ে Submit → কী **"Copy"** করুন।',
        '     • **আমাদের ওয়েবসাইটে যুক্ত করা (A to Z):** উপরের কমলা **"API Keys (5 + 5)"** বাটনে ক্লিক করে `Gemini Keys` (#1–#5) ও `Groq Keys` (#1–#5) স্লটে পেস্ট করে সবুজ **"সেভ করুন"** চাপুন।'
      );
    }
  }

  return sections.join('\n');
}

function formatGeminiError(err: unknown): Error {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('API_KEY_INVALID') || raw.includes('400')) {
    console.warn('[GeminiAIProvider] Auth/config issue:', raw.slice(0, 240));
    return new Error(
      'আপনার Gemini API Key-টি সঠিক নয় বা অনুমোদন পায়নি। অনুগ্রহ করে উপরের "API Keys" বাটনে গিয়ে আপনার সঠিক ও সক্রিয় Gemini API Key যাচাই করুন।'
    );
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    console.warn('[GeminiAIProvider] Quota/rate limit reached (429).');
    if (/free_tier|limit:\s*0/i.test(raw)) {
      return new Error(
        'Google-এর নিয়ম অনুযায়ী AI ছবি তৈরির (Image Generation) জন্য আপনার নিজস্ব Billing/Paid-সক্রিয় Gemini API Key প্রয়োজন। ফ্রি Gemini API Key দিয়ে চ্যাট, ভয়েস ও স্ক্রিনশট বিশ্লেষণ স্বাভাবিকভাবে করা যায়, কিন্তু ছবি তৈরি করতে হলে উপরের "API Keys" বাটনে একটি Billing-সক্রিয় Gemini API Key যুক্ত করুন।'
      );
    }
    return new Error(
      'AI সার্ভারের কোটা বা রেট লিমিট সাময়িকভাবে শেষ হয়ে গেছে। অনুগ্রহ করে কিছুক্ষণ অপেক্ষা করে আবার চেষ্টা করুন।'
    );
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    console.warn('[GeminiAIProvider] Model not found (404):', raw.slice(0, 240));
    return new Error('Requested AI model was not found or is currently unavailable.');
  }
  if (raw.includes('UNAVAILABLE') || raw.includes('503') || raw.toLowerCase().includes('high demand')) {
    console.warn('[GeminiAIProvider] Temporary high demand / service unavailable (503).');
    return new Error(
      'AI সার্ভারে সাময়িকভাবে অতিরিক্ত চাপ রয়েছে। অনুগ্রহ করে কয়েক সেকেন্ড পর আবার চেষ্টা করুন।'
    );
  }
  if (raw.includes('Timeout') || raw.includes('timed out')) {
    console.warn('[GeminiAIProvider] Request timed out.');
    return new Error('AI response timed out. Please try a shorter request or try again.');
  }
  console.error('[GeminiAIProvider] Unexpected API error:', err);
  return new Error('Unable to generate AI response at this moment. Please try again.');
}

export function createGeminiServerClient(options?: {
  apiVersion?: string;
  ownerId?: string;
  ownerType?: OwnerType;
  allowSharedFallback?: boolean;
}): GoogleGenAI {
  const allowSharedFallback = options?.allowSharedFallback !== false;
  const candidates = resolveExecutionCandidates({
    ownerId: options?.ownerId,
    ownerType: options?.ownerType,
    preferredProviders: ['gemini'],
    allowSharedFallback,
  }).filter((c) => c.provider === 'gemini');

  const apiKey =
    candidates[0]?.apiKey || (allowSharedFallback ? process.env.GEMINI_API_KEY?.trim() || '' : '');
  if (!apiKey) {
    throw new Error(
      allowSharedFallback
        ? 'No active Gemini API key is configured. Add at least one Gemini or Groq key in API Keys.'
        : 'ফ্রি স্টুডেন্ট প্ল্যানে এই সুবিধা ব্যবহার করতে অনুগ্রহ করে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব Gemini API Key যুক্ত করুন।'
    );
  }
  return createGeminiClientWithKey(apiKey, { apiVersion: options?.apiVersion });
}

function isRateLimitError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429');
}

function isRetryableUpstreamError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('429') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('503') ||
    raw.includes('INTERNAL') ||
    raw.includes('500') ||
    raw.includes('fetch failed') ||
    raw.includes('ECONNRESET')
  );
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

type GeminiPart =
  | { text: string }
  | { inlineData: { mimeType: string; data: string } };

function parseDataUrlToInlineData(
  dataUrl: string,
  fallbackMime: string
): { mimeType: string; data: string } | null {
  const match = /^data:((?:image|audio)\/[a-zA-Z0-9.+-]+)(?:\s*;[^,]*)?;base64,(.+)$/s.exec(dataUrl);
  if (match) {
    const rawMime = match[1].toLowerCase();
    return {
      mimeType: rawMime === 'image/jpg' ? 'image/jpeg' : rawMime,
      data: match[2].replace(/\s+/g, ''),
    };
  }
  if (dataUrl && !dataUrl.startsWith('data:')) {
    const rawMime = (fallbackMime || 'image/png').split(';')[0].trim().toLowerCase();
    return {
      mimeType: rawMime === 'image/jpg' ? 'image/jpeg' : rawMime,
      data: dataUrl.replace(/\s+/g, ''),
    };
  }
  return null;
}

function userExplicitlyRequestedLinks(text: string): boolean {
  if (!text) return false;
  return /\b(link|links|url|urls|website|websites|web\s*address|download\s*link|official\s*link|official\s*site|source\s*link|sources|reference\s*link|where\s*to\s*download)\b|(লিংক|লিঙ্ক|ওয়েবসাইট|ওয়েবসাইট|ডাউনলোড\s*লিংক|সোর্স\s*লিংক|অফিসিয়াল\s*লিংক|রেফারেন্স)/i.test(
    text
  );
}

function shouldUseGoogleSearchForTurn(
  history: MessageRecord[],
  webSearchEnabled: boolean
): boolean {
  if (!webSearchEnabled) return false;
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  if (!lastUser) return false;
  const text = lastUser.content.trim();
  if (!text) return false;

  // Skip search for short conversational greetings/acks
  const simpleGreetingRe =
    /^(hi|hello|hey|good\s*(morning|afternoon|evening)|thanks|thank\s*you|ok|okay|bye|হাই|হ্যালো|নমস্কার|আসসালামু\s*আলাইকুম|সালাম|কেমন\s*আছো?|কেমন\s*আছেন|ধন্যবাদ|ঠিক\s*আছে|ওকে)[\s!?.।]*$/i;
  if (simpleGreetingRe.test(text)) {
    return false;
  }

  const askedForLinks = userExplicitlyRequestedLinks(text);
  const hasAttachments = Boolean(
    lastUser.attachments && lastUser.attachments.some((a) => a.kind === 'image')
  );
  const hasPriorScreenshot = history.some(
    (m) => m.role === 'user' && Boolean(m.attachments?.some((a) => a.kind === 'image'))
  );

  // Time-sensitive queries (trending videos, new tools, updates, news, trends)
  const timeSensitiveRe =
    /\b(trend|trending|viral|popular|latest|current|currently|today|now|recent|recently|this\s+(week|month|year)|news|update|release|new\s+ai|algorithm|monetization|2025|2026|2027|search|google)\b|(ট্রেন্ডিং|ট্রেন্ড|ভাইরাল|জনপ্রিয়|বর্তমান|বর্তমানে|সাম্প্রতিক|সর্বশেষ|আপডেট|নতুন|আজকের|এখন|খবর|নিউজ|সার্চ)/i;

  // CRITICAL: Never trigger web search / source links on screenshot troubleshooting turns
  // unless the student explicitly asks for a link/URL/download or explicitly asks for web search/news.
  if (hasAttachments) {
    if (askedForLinks) return true;
    if (
      timeSensitiveRe.test(text) &&
      !/(screen|screenshot|স্ক্রিন|স্ক্রিনশট|setting|button|menu|error|কাজ\s*হচ্ছে\s*না|বুঝতে\s*পারছি\s*না|কোথায়)/i.test(
        text
      )
    ) {
      return true;
    }
    return false;
  }

  // Follow-up messages in an active screenshot troubleshooting thread should not inject unrequested web links
  if (hasPriorScreenshot && !askedForLinks && !timeSensitiveRe.test(text)) {
    return false;
  }

  if (askedForLinks || timeSensitiveRe.test(text)) {
    return true;
  }

  // Purely internal company-only topics (identity, contact, courses/classes, Tool A/B, org software/ZIP/PDFs)
  const internalCompanyOnlyRe =
    /(haidar\s*bhai|হায়দার\s*ভাই|হাইদার\s*ভাই|contact|phone|whatsapp|email|address|যোগাযোগ|ঠিকানা|ফোন|ইমেইল|ইমেজ|tool\s*a|tool\s*b|টুল\s*এ|টুল\s*বি|batch\s*processing|batch\s*script|ব্যাচ\s*স্ক্রিপ্ট|zip\s*ফাইল|zip\s*file|extract|unzip|এক্সট্রাক্ট|course|courses|কোর্স|class|classes|ক্লাস|সফটওয়্যার|সফটওয়্যার|কয়টা|কয়টা|কতগুলো|digital\s*marketing|t-?shirt\s*design|graphic\s*design|web\s*development|content\s*creator|email\s*marketing|ai\s*automation|founder|creator|প্রতিষ্ঠাতা|কোম্পানি|প্রতিষ্ঠান|তোমাদের|আপনাদের)/i;

  if (internalCompanyOnlyRe.test(text)) {
    return false;
  }

  // Skip web search for beginner screen/UI confusion queries (should ask for screenshot, not dump links)
  const beginnerStuckRe =
    /(বুঝতে\s*পারছি\s*না|কাজ\s*হচ্ছে\s*না|আটকে\s*গেছি|screen-?এ\s*নেই|খুঁজে\s*পাচ্ছি\s*না|setting\s*কোথায়|কোন\s*বাটন|কীভাবে\s*ঠিক\s*করব|cannot\s*find|not\s*working|stuck)/i;
  if (beginnerStuckRe.test(text)) {
    return false;
  }

  // Tool availability / download policy / free-for-students / crack refusal questions should follow organization tool-support policy without unsolicited web links
  const toolAvailabilityOrPolicyRe =
    /(পাওয়া\s*যাবে|পাওয়া\s*যায়|আছে\s*কি|আপনাদের\s*(কাছে|এখানে)|ডাউনলোড\s*(করা\s*যাবে|করতে\s*পারব|পাব|হবে)|ফ্রি\s*(কি|পাওয়া|দেয়|দেওয়া)|সব\s*(টুল|tool)|crack|cracked|pirated|keygen|activator|mod\s*apk|free\s*pro|free\s*premium|free\s*for\s*students|is\s+.*available|which\s+tools|what\s+tools|can\s+i\s+get\s+the\s+software|available\s*(here|from\s*you)|do\s*you\s*(have|provide|give))/i;
  if (toolAvailabilityOrPolicyRe.test(text)) {
    return false;
  }

  const externalSubjectRe =
    /\b(youtube|tiktok|facebook|instagram|reels|shorts|photoshop|illustrator|premiere|after\s*effects|filmora|capcut|canva|figma|blender|davinci|audition|lightroom|midjourney|chatgpt|openai|claude|sora|runway|kling|n8n|zapier|make\.com|wordpress|vscode|python|node\.?js|git|github|windows|mac|android|ios|install|download|version|requirement|price|pricing|cost)\b|(ইউটিউব|টিকটক|ফেসবুক|ইনস্টাগ্রাম|রিলস|শর্টস|ফটোশপ|ইলাস্ট্রেটর|প্রিমিয়ার|ফিল্মোরা|ক্যাপকাট|ডাউনলোড|ইনস্টল|ভার্সন|দাম)/i;

  if (externalSubjectRe.test(text)) {
    return true;
  }

  return false;
}

class GeminiAIProvider implements AIProvider {
  readonly id = 'gemini';

  listModels(): AIModelDescriptor[] {
    return GEMINI_MODELS;
  }

  async streamChat(input: StreamChatInput): Promise<StreamChatResult> {
    const allowSharedFallback = input.allowSharedFallback !== false;
    const candidates = resolveExecutionCandidates({
      ownerId: input.ownerId,
      ownerType: input.ownerType,
      preferredProviders: ['gemini', 'groq'],
      allowSharedFallback,
    });
    if (candidates.length === 0) {
      throw new Error(
        allowSharedFallback
          ? 'No active Gemini or Groq API keys are configured. Please add at least one key in the API Keys panel.'
          : 'ফ্রি স্টুডেন্ট প্ল্যানে AI ব্যবহার করতে অনুগ্রহ করে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব কমপক্ষে ১টি Gemini বা Groq API Key যুক্ত করুন—অথবা Paid Student হিসেবে আপনার Order / Transaction ID ভেরিফাই করুন।'
      );
    }

    const primaryModel = isSupportedModel(input.model) ? input.model : 'gemini-4-hydrogen';
    const webSearchEnabled = shouldUseGoogleSearchForTurn(
      input.history,
      Boolean(input.webSearchEnabled)
    );
    const lastUserMessage = [...input.history].reverse().find((m) => m.role === 'user');
    const lastUserText = lastUserMessage?.content.trim() || '';
    const userRequestedLinks = userExplicitlyRequestedLinks(lastUserText);
    const latestUserAttachmentsCount =
      lastUserMessage?.attachments?.filter((a) => a.kind === 'image').length ?? 0;
    const hasAnyConversationScreenshot = input.history.some(
      (m) => m.role === 'user' && Boolean(m.attachments?.some((a) => a.kind === 'image'))
    );
    await ensureFreshExternalWebsiteSync({
      featureEnabled: Boolean(input.websiteIntegrationEnabled),
      waitMs: 1200,
    });
    const externalWebsiteCtx = resolveExternalWebsiteContext({
      featureEnabled: Boolean(input.websiteIntegrationEnabled),
    });

    const systemInstruction = buildOfficialSystemPrompt(
      input.systemInstruction,
      input.companyProfile,
      input.courses,
      input.knowledge,
      {
        softwareResources: input.softwareResources,
        softwareStoreItems: input.softwareStoreItems,
        softwareStorePayment: input.softwareStorePayment,
        webSearchEnabled,
        latestUserAttachmentsCount,
        hasAnyConversationScreenshot,
        userRequestedLinks,
        externalWebsitePromptSection: externalWebsiteCtx.promptSection || undefined,
        studentKeySummary: input.studentKeySummary,
      }
    );
    const complexity = classifyComplexity(input.history);

    const contents: Array<{ role: 'user' | 'model'; parts: GeminiPart[] }> = [];
    for (const msg of input.history) {
      if (msg.senderType === 'system') {
        continue;
      }
      const rawClean =
        msg.role === 'assistant'
          ? stripMarkerTokensFromText(msg.content)
          : msg.content.trim();
      const text =
        msg.senderType === 'officer' && rawClean
          ? `[Official Student Support Officer (${msg.officerName || 'Support Team'})]: ${rawClean}`
          : rawClean;
      const parts: GeminiPart[] = [];
      let hasMsgAudio = false;
      let hasMsgImage = false;
      if (msg.attachments && msg.attachments.length > 0 && msg.role === 'user') {
        for (const att of msg.attachments) {
          if (att.kind === 'image') {
            const parsed = parseDataUrlToInlineData(att.dataUrl, att.mimeType);
            if (parsed) {
              hasMsgImage = true;
              parts.push({ inlineData: parsed });
            }
          } else if (att.kind === 'audio') {
            const parsed = parseDataUrlToInlineData(att.dataUrl, att.mimeType);
            if (parsed) {
              hasMsgAudio = true;
              parts.push({ inlineData: parsed });
            }
          }
        }
      }
      if (text) {
        parts.push({ text });
      } else if (hasMsgAudio && !hasMsgImage) {
        parts.push({
          text: 'The student sent this audio voice message. Listen carefully to what they said and reply naturally and helpfully in the same language (natural Bangladeshi Bengali if they spoke Bengali, or English if they spoke English).',
        });
      } else if (parts.length > 0) {
        parts.push({ text: 'Please inspect this screenshot and guide me step by step.' });
      }
      if (parts.length === 0) continue;

      const role: 'user' | 'model' = msg.role === 'assistant' ? 'model' : 'user';
      const last = contents[contents.length - 1];
      if (last && last.role === role) {
        last.parts.push(...parts);
      } else {
        contents.push({ role, parts });
      }
    }

    if (contents.length === 0) {
      throw new Error('Cannot generate a response for an empty conversation.');
    }

    const userWantsVisualSettingsGuide =
      latestUserAttachmentsCount === 0 &&
      /(screenshot|screen\s*shot|স্ক্রিনশট|স্ক্রিন\s*দিয়ে|ছবি\s*দিয়ে|মার্ক\s*করে|দেখিয়ে\s*দাও|বুঝিয়ে\s*দাও|সেটিংস.*(দেখাও|বোঝাও|বুঝিয়ে|কোথায়)|settings.*(show|guide|diagram)|visual\s*guide)/i.test(
        lastUserText
      );

    const visualScreenHint = userWantsVisualSettingsGuide
      ? ' IMPORTANT VISUAL GUIDE REQUIREMENT: The student specifically asked to see settings visually / via screenshot! NEVER say you cannot show a screenshot. Emit [[HB1_VISUAL_GUIDE {"tab":"google"}]] (and/or "groq" / "slots") if this involves Google AI Studio / Groq / API Keys 5+5, OR emit a valid single-line [[HB1_VISUAL_SCREEN {...}]] token for ANY other software/website settings so an interactive dark UI screenshot with red boxes, Bengali numbers (১, ২, ৩...), and red connecting arrows renders directly inside your reply!'
      : '';

    const ephemeralApiKeyNote =
      input.studentKeySummary && !input.studentKeySummary.allFilled
        ? `\n\n[INTERNAL TURN INSTRUCTION — DO NOT REPEAT THIS BRACKETED TAG: First answer the user's message completely (${latestUserAttachmentsCount > 0 ? 'including [[HB1_MARKER ...]] visual red markers for every visible setting/control, ' : ''}${visualScreenHint} and if they asked for a course/class purchase link provide https://haidarbhai1digitalnetwork.netlify.app/). THEN, because this student currently has ${input.studentKeySummary.emptyCount}/10 empty personal API key slots (Gemini: ${input.studentKeySummary.geminiFilled}/5 filled, Groq: ${input.studentKeySummary.groqFilled}/5 filled), you MUST smoothly and tactfully (কৌশলে) motivate them in natural Bengali to add/complete their own free Gemini & Groq keys for 24/7 uninterrupted speed, AND include both clickable website links (https://aistudio.google.com/app/apikey and https://console.groq.com/keys) with clear A-to-Z instructions on getting the keys from those sites and saving them under the top orange "API Keys (5 + 5)" button.]`
        : visualScreenHint
          ? `\n\n[INTERNAL TURN INSTRUCTION — DO NOT REPEAT THIS BRACKETED TAG:${visualScreenHint}]`
          : '';

    if (ephemeralApiKeyNote) {
      for (let idx = contents.length - 1; idx >= 0; idx--) {
        if (contents[idx].role === 'user') {
          contents[idx].parts.push({ text: ephemeralApiKeyNote });
          break;
        }
      }
    }

    const timeoutController = new AbortController();
    const timeoutId = setTimeout(() => timeoutController.abort(new Error('Request timed out')), 75_000);
    const combinedSignal = input.signal
      ? AbortSignal.any([input.signal, timeoutController.signal])
      : timeoutController.signal;

    const startTime = performance.now();
    let ttftMs = 0;
    let fullText = '';
    const sourcesMap = new Map<string, GroundingSource>();
    let activeThinkingLevel = selectThinkingLevel(primaryModel, complexity);

    const attemptModels =
      primaryModel === 'gemini-4-hydrogen'
        ? ['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']
        : ['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'];

    let liveSearchPrepared = false;
    let groqSystemInstruction = systemInstruction;

    try {
      let lastError: unknown = null;

      for (const candidate of candidates) {
        if (input.signal?.aborted || timeoutController.signal.aborted) {
          break;
        }

        if (candidate.provider === 'groq') {
          try {
            if (webSearchEnabled && !liveSearchPrepared) {
              liveSearchPrepared = true;
              try {
                const liveSearch = await performLiveWebSearch(lastUserText);
                for (const src of liveSearch.sources) {
                  if (!sourcesMap.has(src.uri)) sourcesMap.set(src.uri, src);
                }
                if (liveSearch.promptBlock) {
                  groqSystemInstruction = buildOfficialSystemPrompt(
                    input.systemInstruction,
                    input.companyProfile,
                    input.courses,
                    input.knowledge,
                    {
                      softwareResources: input.softwareResources,
                      softwareStoreItems: input.softwareStoreItems,
                      softwareStorePayment: input.softwareStorePayment,
                      webSearchEnabled: liveSearch.results.length > 0,
                      webSearchResultsBlock: liveSearch.promptBlock,
                      webSearchAttemptedEmpty: liveSearch.results.length === 0,
                      latestUserAttachmentsCount,
                      hasAnyConversationScreenshot,
                      userRequestedLinks,
                      externalWebsitePromptSection: externalWebsiteCtx.promptSection || undefined,
                      studentKeySummary: input.studentKeySummary,
                    }
                  );
                }
              } catch {
                // Non-fatal search fallback
              }
            }

            const groqHistory: MessageRecord[] = [];
            for (const m of input.history) {
              const audioAtt = m.role === 'user' ? m.attachments?.find((a) => a.kind === 'audio') : undefined;
              if (audioAtt && !m.content.trim()) {
                const parsedAudio = parseDataUrlToInlineData(audioAtt.dataUrl, audioAtt.mimeType);
                let spoken = '';
                if (parsedAudio) {
                  try {
                    spoken = await transcribeAudioWithGroq({
                      apiKey: candidate.apiKey,
                      audioBase64: parsedAudio.data,
                      mimeType: parsedAudio.mimeType,
                      language: 'auto',
                    });
                  } catch {
                    spoken = '';
                  }
                }
                groqHistory.push({
                  ...m,
                  content: spoken ? `[Voice Message]: ${spoken}` : '[Student sent a voice message]',
                });
              } else {
                groqHistory.push(m);
              }
            }

            if (ephemeralApiKeyNote) {
              for (let idx = groqHistory.length - 1; idx >= 0; idx--) {
                if (groqHistory[idx].role === 'user') {
                  groqHistory[idx] = {
                    ...groqHistory[idx],
                    content: `${groqHistory[idx].content}${ephemeralApiKeyNote}`,
                  };
                  break;
                }
              }
            }

            const groqRes = await streamGroqChat({
              apiKey: candidate.apiKey,
              systemInstruction: groqSystemInstruction,
              history: groqHistory,
              stripMarkers: stripMarkerTokensFromText,
              signal: combinedSignal,
              onChunk: (delta) => {
                if (!ttftMs) ttftMs = Math.round(performance.now() - startTime);
                fullText += delta;
                input.onChunk(delta);
              },
            });

            if (groqRes.fullText.trim().length > 0) {
              recordCandidateSuccess(candidate);
              const totalMs = Math.round(performance.now() - startTime);
              const suppressUnsolicitedSources =
                !webSearchEnabled ||
                ((latestUserAttachmentsCount > 0 || hasAnyConversationScreenshot) && !userRequestedLinks);
              return {
                fullText,
                sources: suppressUnsolicitedSources
                  ? []
                  : Array.from(sourcesMap.values()).slice(0, 8),
                aborted: Boolean(input.signal?.aborted),
                ttftMs: ttftMs || groqRes.ttftMs,
                totalMs,
                thinkingLevel: 'groq-fallback',
              };
            }
          } catch (err) {
            lastError = err;
            if (input.signal?.aborted || timeoutController.signal.aborted) {
              throw err;
            }
            recordCandidateFailure(candidate, err);
            console.warn(
              `[AIKeyPool] Groq key (${candidate.scope}) failed, failing over to next key...`,
              classifyProviderError(err).message
            );
            if (fullText.length > 0) {
              throw err;
            }
            continue;
          }
          continue;
        }

        // Gemini Candidate Execution
        const ai = createGeminiClientWithKey(candidate.apiKey);
        let allowSearchTool = webSearchEnabled;
        let activeSystemInstruction = systemInstruction;
        let disabledSearchFallback = false;

        for (let attempt = 0; attempt < attemptModels.length; attempt++) {
          const candidateModel = attemptModels[attempt];
          activeThinkingLevel = selectThinkingLevel(candidateModel, complexity);

          if (attempt > 0) {
            await sleepWithAbort(120, combinedSignal);
            if (input.signal?.aborted || timeoutController.signal.aborted) break;
          }

          const attemptAbortController = new AbortController();
          const attemptSignal = AbortSignal.any([combinedSignal, attemptAbortController.signal]);
          const hasFallback = candidates.length > 1 || attempt < attemptModels.length - 1;
          const firstByteTimeoutMs = hasFallback
            ? latestUserAttachmentsCount > 0
              ? 20000
              : complexity === 'complex'
                ? 11000
                : 6500
            : 45000;
          let receivedAnyData = false;
          const firstByteTimer = setTimeout(() => {
            if (!receivedAnyData) {
              attemptAbortController.abort(new Error('UPSTREAM_STALL_TIMEOUT'));
            }
          }, firstByteTimeoutMs);

          try {
            const stream = await ai.models.generateContentStream({
              model: candidateModel,
              contents,
              config: {
                systemInstruction: activeSystemInstruction,
                thinkingConfig: { thinkingLevel: activeThinkingLevel },
                ...(allowSearchTool ? { tools: [{ googleSearch: {} }] } : {}),
                abortSignal: attemptSignal,
              },
            });

            for await (const chunk of stream) {
              if (!receivedAnyData) {
                receivedAnyData = true;
                clearTimeout(firstByteTimer);
              }
              if (input.signal?.aborted) {
                return {
                  fullText,
                  sources: Array.from(sourcesMap.values()),
                  aborted: true,
                  ttftMs: ttftMs || Math.round(performance.now() - startTime),
                  totalMs: Math.round(performance.now() - startTime),
                  thinkingLevel: activeThinkingLevel,
                };
              }

              const groundingChunks = chunk.candidates?.[0]?.groundingMetadata?.groundingChunks;
              if (Array.isArray(groundingChunks)) {
                for (const gChunk of groundingChunks) {
                  const uri = gChunk?.web?.uri;
                  const title = gChunk?.web?.title || uri;
                  if (typeof uri === 'string' && uri.startsWith('http') && !sourcesMap.has(uri)) {
                    sourcesMap.set(uri, { uri, title: String(title || uri) });
                  }
                }
              }

              const delta = chunk.text ?? '';
              if (delta) {
                if (!ttftMs) {
                  ttftMs = Math.round(performance.now() - startTime);
                }
                fullText += delta;
                input.onChunk(delta);
              }
            }

            clearTimeout(firstByteTimer);
            recordCandidateSuccess(candidate);
            const totalMs = Math.round(performance.now() - startTime);
            const suppressUnsolicitedSources =
              !allowSearchTool ||
              ((latestUserAttachmentsCount > 0 || hasAnyConversationScreenshot) && !userRequestedLinks);
            return {
              fullText,
              sources: suppressUnsolicitedSources ? [] : Array.from(sourcesMap.values()).slice(0, 8),
              aborted: Boolean(input.signal?.aborted),
              ttftMs: ttftMs || totalMs,
              totalMs,
              thinkingLevel: activeThinkingLevel,
            };
          } catch (err) {
            clearTimeout(firstByteTimer);
            lastError = err;
            if (input.signal?.aborted || timeoutController.signal.aborted) {
              throw err;
            }
            const rawMsg = err instanceof Error ? err.message : String(err);
            const isStall =
              attemptAbortController.signal.aborted || rawMsg.includes('UPSTREAM_STALL_TIMEOUT');
            const errCls = classifyProviderError(err);

            // If Gemini native googleSearch grounding is unavailable or rate-limited, retry without search tool (or server-side search on INVALID_ARGUMENT)
            if (
              fullText.length === 0 &&
              allowSearchTool &&
              !disabledSearchFallback &&
              !errCls.isAuthError
            ) {
              allowSearchTool = false;
              disabledSearchFallback = true;
              if (rawMsg.includes('INVALID_ARGUMENT')) {
                try {
                  const liveSearch = await performLiveWebSearch(lastUserText, ai);
                  liveSearchPrepared = true;
                  for (const src of liveSearch.sources) {
                    if (!sourcesMap.has(src.uri)) sourcesMap.set(src.uri, src);
                  }
                  activeSystemInstruction = buildOfficialSystemPrompt(
                    input.systemInstruction,
                    input.companyProfile,
                    input.courses,
                    input.knowledge,
                    {
                      softwareResources: input.softwareResources,
                      softwareStoreItems: input.softwareStoreItems,
                      softwareStorePayment: input.softwareStorePayment,
                      webSearchEnabled: liveSearch.results.length > 0,
                      webSearchResultsBlock: liveSearch.promptBlock || undefined,
                      webSearchAttemptedEmpty: liveSearch.results.length === 0,
                      latestUserAttachmentsCount,
                      hasAnyConversationScreenshot,
                      userRequestedLinks,
                      externalWebsitePromptSection: externalWebsiteCtx.promptSection || undefined,
                      studentKeySummary: input.studentKeySummary,
                    }
                  );
                } catch {
                  // Fallback cleanly without web search
                }
              }
              attempt -= 1;
              continue;
            }

            const isModelNotFound = rawMsg.includes('NOT_FOUND') || rawMsg.includes('404');

            if (fullText.length === 0 && errCls.isAuthError) {
              recordCandidateFailure(candidate, err);
              console.warn(
                `[AIKeyPool] Gemini key (${candidate.scope}) hit auth error; rotating to next key/provider...`
              );
              break;
            }

            if (fullText.length === 0 && errCls.isRateLimit) {
              if (candidates.length === 1 && attempt < attemptModels.length - 1) {
                console.warn(
                  `[AIKeyPool] Model ${candidateModel} hit quota/429 on single key; trying fallback model ${attemptModels[attempt + 1]}...`
                );
                continue;
              }
              recordCandidateFailure(candidate, err);
              console.warn(
                `[AIKeyPool] Gemini key (${candidate.scope}) hit quota/429; rotating to next key/provider...`
              );
              break;
            }

            // Model unavailable or transient non-key error: try next model on same key, or move to next candidate
            if (fullText.length === 0 && (isModelNotFound || isStall || isRetryableUpstreamError(err))) {
              if (attempt < attemptModels.length - 1) {
                continue;
              }
              recordCandidateFailure(candidate, err);
              break;
            }

            if (fullText.length === 0) {
              recordCandidateFailure(candidate, err);
              break;
            }
            throw err;
          }
        }
      }

      throw lastError ?? new Error('All configured API keys are temporarily exhausted. Please add another key or try again shortly.');
    } catch (err) {
      if (input.signal?.aborted) {
        return {
          fullText,
          sources: Array.from(sourcesMap.values()),
          aborted: true,
          ttftMs: ttftMs || Math.round(performance.now() - startTime),
          totalMs: Math.round(performance.now() - startTime),
          thinkingLevel: activeThinkingLevel,
        };
      }
      if (timeoutController.signal.aborted) {
        throw formatGeminiError(new Error('Request timed out'));
      }
      throw formatGeminiError(err);
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

export async function transcribeVoiceAudio(options: {
  audioBase64: string;
  mimeType: string;
  language?: VoiceLanguagePreference;
  ownerId?: string;
  ownerType?: OwnerType;
  allowSharedFallback?: boolean;
}): Promise<string> {
  const allowSharedFallback = options.allowSharedFallback !== false;
  const candidates = resolveExecutionCandidates({
    ownerId: options.ownerId,
    ownerType: options.ownerType,
    preferredProviders: ['gemini', 'groq'],
    allowSharedFallback,
  });
  if (candidates.length === 0) {
    throw new Error(
      allowSharedFallback
        ? 'No active Gemini or Groq API keys configured for voice transcription.'
        : 'ফ্রি স্টুডেন্ট প্ল্যানে ভয়েস টাইপিং ব্যবহার করতে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব কমপক্ষে ১টি Gemini বা Groq API Key যুক্ত করুন।'
    );
  }

  const langPrompt =
    options.language === 'en'
      ? 'The user is likely speaking English. Transcribe accurately in English.'
      : options.language === 'auto'
        ? 'Detect whether the user is speaking Bangladeshi Bengali or English. If Bengali, transcribe in natural standard Bangladeshi Bengali script (never Hindi).'
        : 'The user is likely speaking Bangladeshi Bengali (with possible English technical terms). Transcribe in natural standard Bangladeshi Bengali script, keeping technical software names/terms in English if spoken in English. NEVER output Hindi.';

  const prompt = [
    'Transcribe the spoken audio accurately into plain text ONLY.',
    langPrompt,
    'Do NOT add commentary, explanations, timestamps, speaker labels, or surrounding quotes. If there is no clear speech, return an empty string.',
  ].join(' ');

  let lastError: unknown = null;

  for (const candidate of candidates) {
    if (candidate.provider === 'groq') {
      try {
        const text = await transcribeAudioWithGroq({
          apiKey: candidate.apiKey,
          audioBase64: options.audioBase64,
          mimeType: options.mimeType,
          language: options.language,
        });
        recordCandidateSuccess(candidate);
        return text;
      } catch (err) {
        lastError = err;
        recordCandidateFailure(candidate, err);
        continue;
      }
    }

    const ai = createGeminiClientWithKey(candidate.apiKey);
    const candidateModels = ['gemini-3.5-flash-lite', 'gemini-3.5-transcribe', 'gemini-4-hydrogen'];
    for (const model of candidateModels) {
      try {
        const response = await ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    mimeType: options.mimeType,
                    data: options.audioBase64,
                  },
                },
                { text: prompt },
              ],
            },
          ],
        });
        recordCandidateSuccess(candidate);
        return (response.text ?? '').trim();
      } catch (err) {
        lastError = err;
        const cls = classifyProviderError(err);
        if (cls.isRateLimit || cls.isAuthError) {
          recordCandidateFailure(candidate, err);
          break;
        }
      }
    }
  }

  throw formatGeminiError(lastError);
}

export type SupportedImageAspectRatio = '1:1' | '3:4' | '4:3' | '9:16' | '16:9';

export async function generateGeminiImage(options: {
  prompt: string;
  aspectRatio?: SupportedImageAspectRatio;
  quality?: 'standard' | 'hd';
  sourceImage?: { mimeType: string; base64Data: string } | null;
  ownerId?: string;
  ownerType?: OwnerType;
  allowSharedFallback?: boolean;
}): Promise<{
  mimeType: string;
  dataUrl: string;
  caption: string;
  model: string;
  aspectRatio: SupportedImageAspectRatio;
}> {
  const allowSharedFallback = options.allowSharedFallback !== false;
  const candidates = resolveExecutionCandidates({
    ownerId: options.ownerId,
    ownerType: options.ownerType,
    preferredProviders: ['gemini'],
    allowSharedFallback,
  });

  if (candidates.length === 0) {
    throw new Error(
      allowSharedFallback
        ? 'No active Gemini API key configured for image generation.'
        : 'ফ্রি স্টুডেন্ট প্ল্যানে AI ছবি তৈরি করতে উপরের "API Keys (5 + 5)" বাটনে আপনার নিজস্ব কমপক্ষে ১টি Gemini API Key যুক্ত করুন।'
    );
  }

  const aspectRatio: SupportedImageAspectRatio = options.aspectRatio || '1:1';
  const candidateModels =
    options.quality === 'hd'
      ? (['gemini-nano-banana-3', 'gemini-3-pro-image', 'gemini-3.1-flash-lite-image'] as const)
      : (['gemini-3.1-flash-lite-image', 'gemini-nano-banana-3'] as const);

  const cleanPrompt = options.prompt.trim();
  const contents = options.sourceImage
    ? [
        {
          inlineData: {
            mimeType: options.sourceImage.mimeType,
            data: options.sourceImage.base64Data,
          },
        },
        { text: cleanPrompt },
      ]
    : cleanPrompt;

  let lastError: unknown = null;

  for (const candidate of candidates) {
    const ai = createGeminiClientWithKey(candidate.apiKey);

    for (const model of candidateModels) {
      try {
        const imageConfig: Record<string, string> = { aspectRatio };
        if (model === 'gemini-nano-banana-3' || model === 'gemini-3-pro-image') {
          imageConfig.imageSize = options.quality === 'hd' ? '2K' : '1K';
        }

        const response = await ai.models.generateContent({
          model,
          contents,
          config: {
            imageConfig,
          },
        });

        const parts = response.candidates?.[0]?.content?.parts ?? [];
        let imageMimeType = '';
        let imageData = '';
        const textSegments: string[] = [];

        for (const part of parts) {
          if (part.thought) continue;
          if (part.inlineData?.data && !imageData) {
            imageMimeType = part.inlineData.mimeType || 'image/png';
            imageData = part.inlineData.data;
          } else if (typeof part.text === 'string' && part.text.trim()) {
            textSegments.push(part.text.trim());
          }
        }

        if (!imageData) {
          throw new Error(
            textSegments.join(' ').trim() ||
              'The AI model returned no image output. Please refine your prompt and try again.'
          );
        }

        recordCandidateSuccess(candidate);
        return {
          mimeType: imageMimeType,
          dataUrl: `data:${imageMimeType};base64,${imageData}`,
          caption: textSegments.join('\n').trim(),
          model,
          aspectRatio,
        };
      } catch (err) {
        lastError = err;
        const cls = classifyProviderError(err);
        // On free API keys, an HD/Pro image model may hit quota/tier limits — try remaining models (e.g. gemini-3.1-flash-lite-image) on the same key first
        if (cls.isAuthError) {
          recordCandidateFailure(candidate, err);
          break;
        }
        if (cls.isRateLimit && model === candidateModels[candidateModels.length - 1]) {
          recordCandidateFailure(candidate, err);
          break;
        }
      }
    }
  }

  throw formatGeminiError(lastError);
}

export const aiProviderRegistry = {
  getDefaultProvider(): AIProvider {
    return new GeminiAIProvider();
  },
  listAvailableModels(): AIModelDescriptor[] {
    return GEMINI_MODELS;
  },
};

