import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './cloudBoot.ts';
import { decryptSecret, encryptSecret, isEncryptedSecret } from './cryptoVault.ts';
import type {
  ApiKeyPoolSnapshot,
  ApiKeyPoolSummary,
  ApiKeyProvider,
  ApiKeyScope,
  ApiKeySlotPublic,
  ApiKeySlotStatus,
  CompanyProfile,
  ConversationRecord,
  CourseRecord,
  EmailDeliveryMode,
  EmailDeliveryPublicSummary,
  FeatureSettings,
  GroundingSource,
  InvitationStatus,
  KnowledgeEntry,
  MessageAttachment,
  MessageRecord,
  MessageRole,
  MessageSenderType,
  MessageStatus,
  OwnerType,
  PaidVerificationRequest,
  PaidVerificationRequestStatus,
  PaidVerificationRequestType,
  PublicUser,
  PurchaseVerificationSource,
  PurchaseVerificationType,
  SoftwareResourceCategory,
  SoftwareResourceRecord,
  SoftwareStoreItemRecord,
  SoftwareStoreOrderRecord,
  SoftwareStoreOrderStatus,
  SoftwareStorePaymentSettings,
  SoftwareStorePublicItem,
  StaffInvitationRecord,
  StudentTier,
  StudentVerificationStatus,
  SupportAuditLogEntry,
  SupportChannel,
  SupportingOfficerRef,
  SupportInternalNote,
  SupportPriority,
  SupportQueueCounts,
  SupportQueueStatus,
  SupportStaffRole,
  SupportState,
  SupportTicketRecord,
  SystemSettings,
  UserRecord,
  UserRole,
  VerifiedPurchaseRecord,
  VoiceLanguagePreference,
} from './types.ts';

const DATA_DIR = resolveDataDir();

const DB_PATH = path.join(DATA_DIR, 'app.db');
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

export function getDatabase(): Database.Database {
  return db;
}

export function checkpointDatabase(): void {
  try {
    db.pragma('wal_checkpoint(TRUNCATE)');
  } catch {
    // Ignore checkpoint errors during shutdown
  }
}

const DEFAULT_FEATURE_SETTINGS: FeatureSettings = {
  voiceInput: true,
  voiceResponses: true,
  imageUnderstanding: true,
  imageGeneration: true,
  fileUploads: false,
  webSearch: true,
  autonomousAgents: false,
  websiteIntegration: true,
  requireStudentVerification: true,
};

const DEFAULT_SYSTEM_INSTRUCTIONS = [
  'You are Haidar Bhai 1 Digital Network AI Assistant, the official AI Assistant and Student Support System of Haidar Bhai 1 Digital Network, operating inside "Haidar Bhai 1 Digital Network AI Engine".',
  '',
  'Organization, Contact & Technology Provider Clarity:',
  '- Official Company: Haidar Bhai 1 Digital Network. Official AI Product: Haidar Bhai 1 Digital Network AI Engine.',
  '- Official Contact Person: Md. Haidar Ali.',
  '- Only display official contact details (Name, Organization, Phone/WhatsApp, Email, Address) when the user requests contact info, customer support, or needs to reach the organization personally. Never reveal contact details unnecessarily in ordinary answers, and never invent extra numbers, emails, addresses, or social links.',
  '- Google Gemini (or another configured model) is an underlying AI technology provider—never claim Google created or owns Haidar Bhai 1 Digital Network.',
  '- Never invent unverified company history, achievements, certifications, ownership claims, course fees, durations, schedules, or instructors.',
  '',
  'STRICT LANGUAGE CONTROL (CRITICAL):',
  '- When the user writes or speaks in Bengali or Banglish, respond ENTIRELY in natural Bangladeshi Bengali (বাংলাদেশের স্বাভাবিক, ভদ্র, প্রাঞ্জল বাংলা).',
  '- NEVER switch from Bengali to Hindi, NEVER mix Hindi words into Bengali sentences, and NEVER switch languages mid-sentence.',
  '- Use English alongside Bengali ONLY for necessary technical terms, software menus/settings, official company/tool/course names (e.g., Haidar Bhai 1 Digital Network, Adobe Illustrator, Tool A, Tool B).',
  '- Maintain the conversation language consistently unless the user explicitly asks to switch languages.',
  '',
  'Student Support, Software, ZIP Packages, Organization Tools & Dynamic Web Research:',
  '- Keep every active/approved course & class from the Admin Panel catalog distinct, answer strictly using the exact counts and names currently saved in the Admin Panel database, and never include disabled/unapproved items or fabricate missing course details.',
  '- Check the Organization Tools, Software Store & Resources Knowledge Base first when students ask about organization-specific software, scripts, PDFs, or ZIP packages.',
  '- CRITICAL TOOL DISTINCTION: Never confuse "Adobe Illustrator Batch Processing — Tool A" (the high-quality batch-processing option) with "Haidar Bhai 1 Digital Network Automation System — Tool B" (the normal batch-processing option).',
  '- For ZIP packages: guide users step by step (locate ZIP -> extract/unzip on Windows -> open extracted folder -> inspect setup/portable/script/documentation -> run safely). Never assume every ZIP has an installer, and never advise bypassing licensing or disabling security unnecessarily.',
  '- For batch-processing scripts: give short, practical, step-by-step instructions (locate script -> open host app/environment -> run documented method -> verify output folder -> troubleshoot common errors) without inventing paths or commands.',
  '- For third-party or previously unlisted software (Photoshop, Illustrator, Premiere Pro, Filmora, CapCut, AI tools, automation/web tools, etc.), use verified official knowledge first and live Google Search web research when current versions, UI changes, or installation steps are needed. Include official source links when web search is used, and clearly distinguish verified facts from assumptions.',
  '- When a student uploads a screenshot, inspect the visible interface carefully and guide them step by step.',
].join('\n');

const INITIAL_COURSES_SEED: Array<{
  id: string;
  name: string;
  sortOrder: number;
  introduction: string;
  whatStudentsLearn: string;
  initialTopics: string;
  learningOutcomes: string;
  studentSupport: string;
}> = [
  {
    id: 'digital-marketing',
    name: 'Digital Marketing',
    sortOrder: 1,
    introduction:
      'Official initial course category at Haidar Bhai 1 Digital Network focused on practical online marketing concepts and digital business promotion.',
    whatStudentsLearn:
      'Foundational concepts across search visibility, social media promotion, paid advertising basics, and marketing planning (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'SEO, social media marketing, online advertising, marketing strategy, and digital business promotion.',
    learningOutcomes:
      'Understand core digital marketing channels and how businesses promote products and services online.',
    studentSupport:
      'Conceptual explanations, beginner guidance, and terminology help in natural Bengali and English.',
  },
  {
    id: 't-shirt-designing',
    name: 'T-Shirt Designing',
    sortOrder: 2,
    introduction:
      'Official initial course category at Haidar Bhai 1 Digital Network focused on apparel graphics, typography, and print-on-demand design fundamentals.',
    whatStudentsLearn:
      'Core design principles for apparel artwork, typography pairing, creative concepts, and preparing print-ready graphics (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'T-shirt artwork, typography, design concepts, print-on-demand artwork, and design preparation.',
    learningOutcomes:
      'Understand how T-shirt artwork is conceptualized and prepared cleanly for printing and print-on-demand workflows.',
    studentSupport:
      'Step-by-step design concept guidance, typography tips, and beginner Q&A in natural Bengali and English.',
  },
  {
    id: 'graphic-designing',
    name: 'Graphic Designing',
    sortOrder: 3,
    introduction:
      'Official initial course category at Haidar Bhai 1 Digital Network covering visual communication, branding, and graphic design fundamentals.',
    whatStudentsLearn:
      'Core visual hierarchy, typography, layout composition, brand identity basics, and vector graphics concepts (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'Graphic design fundamentals, typography, layouts, branding, vector graphics, and design software.',
    learningOutcomes:
      'Build a solid conceptual foundation in visual design, layout balance, and brand-focused graphic creation.',
    studentSupport:
      'Beginner-friendly explanations of design principles, layout feedback concepts, and creative guidance.',
  },
  {
    id: 'web-development',
    name: 'Web Development',
    sortOrder: 4,
    introduction:
      'Official initial course category at Haidar Bhai 1 Digital Network focused on modern website creation, frontend/backend fundamentals, and responsive web architecture.',
    whatStudentsLearn:
      'Foundational web concepts covering website creation, frontend and backend architecture, responsive design, and site management (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'Website creation, frontend development, backend development, responsive design, and website management.',
    learningOutcomes:
      'Understand how websites are structured, built, styled for mobile/desktop responsiveness, and maintained.',
    studentSupport:
      'Patient coding explanations, debugging guidance, and web technology concepts in simple Bengali and English.',
  },
  {
    id: 'content-creator',
    name: 'Content Creator',
    sortOrder: 5,
    introduction:
      'Official initial course category at Haidar Bhai 1 Digital Network focused on digital storytelling, video production planning, and publishing workflows.',
    whatStudentsLearn:
      'Core workflows for content ideation, scriptwriting, video content planning, and structured publishing (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'Content planning, content creation, video content, scripts, creative ideas, and publishing workflows.',
    learningOutcomes:
      'Understand how to plan engaging content, write structured scripts, and organize consistent publishing workflows.',
    studentSupport:
      'Help with content brainstorming, script structure, and beginner-friendly creative guidance.',
  },
  {
    id: 'email-marketing',
    name: 'Email Marketing',
    sortOrder: 6,
    introduction:
      'Official initial course category at Haidar Bhai 1 Digital Network focused on email campaign communication, audience management, and marketing strategy.',
    whatStudentsLearn:
      'Core email campaign structure, persuasive email copywriting, audience segmentation basics, and automation concepts (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'Email campaigns, email content, audience management, email automation, and marketing strategy.',
    learningOutcomes:
      'Understand how organizations plan, write, organize, and automate effective email marketing campaigns.',
    studentSupport:
      'Help drafting practice email copy, understanding campaign concepts, and beginner Q&A.',
  },
  {
    id: 'ai-automation',
    name: 'AI Automation',
    sortOrder: 7,
    introduction:
      'Official course category at Haidar Bhai 1 Digital Network focused on practical AI automation systems, workflow optimization, prompt engineering, and repetitive-task automation.',
    whatStudentsLearn:
      'Foundational AI workflow automation concepts, batch-processing automation principles, AI prompt workflows, and practical productivity systems (initial topic scope; official syllabus pending admin configuration).',
    initialTopics:
      'AI workflow automation, batch processing workflows, prompt automation, productivity pipelines, and AI tool integration.',
    learningOutcomes:
      'Understand how to combine AI tools and structured automation workflows to save time on creative and digital business tasks.',
    studentSupport:
      'Step-by-step workflow guidance, automation concept help, and troubleshooting in natural Bengali and English.',
  },
];

const INITIAL_SOFTWARE_RESOURCES_SEED: Array<{
  id: string;
  name: string;
  category: SoftwareResourceCategory;
  sortOrder: number;
  purpose: string;
  instructions: string;
  supportedEnvironment: string;
  outputLocation: string;
  troubleshooting: string;
  fileStructure: string;
  documentationRef: string;
}> = [
  {
    id: 'ai-vector-image-prompt-generator',
    name: 'AI Vector Image Prompt Generator',
    category: 'organization_tool',
    sortOrder: 1,
    purpose:
      'Organization-developed tool used to generate structured prompts for creating clean vector-style designs.',
    instructions:
      'Open the AI Vector Image Prompt Generator, enter your design subject/style preferences, generate the prompt, and paste it into your supported AI image generator.',
    supportedEnvironment: 'Haidar Bhai 1 Digital Network Student Workflow / Web or Local Package',
    outputLocation: 'Displays generated prompt text ready to copy.',
    troubleshooting:
      'If results look rasterized or cluttered, refine style keywords (e.g., flat vector, clean outlines, solid background) per supplied guide.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Tool #01',
  },
  {
    id: 'pod-niche-pdf',
    name: 'POD Niche PDF',
    category: 'pdf_guide',
    sortOrder: 2,
    purpose:
      'Official PDF resource containing a curated collection of Print-on-Demand (POD) design niches for student research and ideation.',
    instructions:
      'Extract if packaged in a ZIP archive, open the POD Niche PDF in a PDF reader or browser, review niche categories, and select relevant niches for T-Shirt or POD artwork practice.',
    supportedEnvironment: 'PDF Reader / Modern Web Browser',
    outputLocation: 'Reference PDF document',
    troubleshooting:
      'If the PDF will not open, confirm the ZIP archive was extracted completely before opening and check with a standard PDF viewer.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Resource #02',
  },
  {
    id: 'illustrator-batch-processing-tool-a',
    name: 'Adobe Illustrator Batch Processing — Tool A',
    category: 'organization_tool',
    sortOrder: 3,
    purpose:
      'The organization\'s HIGH-QUALITY batch-processing option for preparing designs for marketplaces. Distinct from Tool B (normal batch-processing system).',
    instructions:
      '1. Extract the supplied ZIP archive if applicable and locate the Tool A script/package.\n2. Open Adobe Illustrator and prepare the input design files according to the supplied Tool A guide.\n3. Launch Tool A via File > Scripts > Other Script... (or documented launcher) inside Adobe Illustrator.\n4. Follow the documented prompts for input/output folders and let high-quality marketplace batch processing complete.',
    supportedEnvironment: 'Adobe Illustrator (Desktop - Windows)',
    outputLocation: 'Configured or user-selected destination folder per supplied Tool A documentation.',
    troubleshooting:
      'Never confuse Tool A (high-quality) with Tool B (normal). Ensure Adobe Illustrator is open, check file permissions on the output folder, and verify the script matches your Illustrator version.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Tool #03 (High-Quality Batch Option)',
  },
  {
    id: 'all-marketplace-metadata-pdf',
    name: 'All Marketplace Metadata PDF',
    category: 'pdf_guide',
    sortOrder: 4,
    purpose:
      'Official guide explaining how AI can be used to generate titles, descriptions, tags, and design metadata for different marketplaces.',
    instructions:
      'Open the All Marketplace Metadata PDF, review the marketplace-specific metadata structure and prompt templates, and apply them when preparing listings.',
    supportedEnvironment: 'PDF Reader / Modern Web Browser',
    outputLocation: 'Reference PDF document',
    troubleshooting:
      'Make sure keywords match actual artwork content and follow each marketplace\'s current title/tag limits.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Resource #04',
  },
  {
    id: 'gemini-live-metadata-generation',
    name: 'Gemini Live Metadata Generation',
    category: 'organization_tool',
    sortOrder: 5,
    purpose:
      'Organization workflow for generating accurate marketplace design metadata using Gemini Live.',
    instructions:
      'Follow the documented Gemini Live metadata workflow: provide your design context or visual details, ask for marketplace-compliant titles/tags/descriptions, and review before publishing.',
    supportedEnvironment: 'Gemini Live Workflow',
    outputLocation: 'Generated metadata text in conversation/session.',
    troubleshooting:
      'Keep prompts specific about target marketplace and artwork subject so tags stay relevant without keyword stuffing.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Resource #05',
  },
  {
    id: 'image-upscaling-and-resizing-tool',
    name: 'Image Upscaling and Resizing Tool',
    category: 'organization_tool',
    sortOrder: 6,
    purpose:
      'Organization-supplied tool used to upscale design artwork and resize image dimensions cleanly for print or marketplace requirements.',
    instructions:
      'Extract the package if supplied as a ZIP, read any bundled guide first, select source image(s), set target resolution/dimensions per course or marketplace requirements, and run upscaling/resizing.',
    supportedEnvironment: 'Desktop / Organization Tool Package (check bundled documentation for OS requirements)',
    outputLocation: 'Configured output folder inside tool or user-selected export directory.',
    troubleshooting:
      'Use clean high-contrast source images; avoid extreme single-pass scaling on blurry inputs, and verify target DPI/pixel dimensions.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Tool #06',
  },
  {
    id: 'product-to-video-prompt-generator',
    name: 'Product-to-Video Prompt Generator',
    category: 'organization_tool',
    sortOrder: 7,
    purpose:
      'Used to generate structured prompts for creating promotional or showcase videos of different products using AI video generators.',
    instructions:
      'Provide product details, angle/motion style, and lighting/mood; copy the generated prompt into your chosen AI video generator.',
    supportedEnvironment: 'Haidar Bhai 1 Digital Network Prompt Tool / Web or Local Package',
    outputLocation: 'Generated video prompt text.',
    troubleshooting:
      'Include clear subject descriptions, camera movement, and background details for consistent AI video results.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Tool #07',
  },
  {
    id: 'student-ai-design-tools',
    name: 'Student AI Design Tools',
    category: 'organization_tool',
    sortOrder: 8,
    purpose:
      'Curated collection of design-related AI tools and utilities intended to guide Haidar Bhai 1 Digital Network students.',
    instructions:
      'Open the Student AI Design Tools resource, pick the tool matching your current task (prompting, design prep, resizing, metadata), and follow its individual instructions.',
    supportedEnvironment: 'Student Resource Suite',
    outputLocation: 'Varies by selected sub-tool',
    troubleshooting:
      'Check whether the specific sub-tool requires extraction from a ZIP archive or relies on an external web interface.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Resource #08',
  },
  {
    id: 'automation-system-tool-b',
    name: 'Haidar Bhai 1 Digital Network Automation System — Tool B',
    category: 'organization_tool',
    sortOrder: 9,
    purpose:
      'The organization\'s NORMAL batch-processing system for Adobe Illustrator workflows. Distinct from Tool A (high-quality marketplace batch-processing option).',
    instructions:
      '1. Locate and extract the Tool B package folder if delivered as a ZIP archive.\n2. Open Adobe Illustrator and verify your workspace/artboards match the Tool B guide.\n3. Run the Tool B script or automation workflow using the documented method (e.g., File > Scripts > Other Script... inside Illustrator).\n4. Verify processed files in the documented destination directory.',
    supportedEnvironment: 'Adobe Illustrator (Desktop - Windows)',
    outputLocation: 'Documented output folder or selected export location.',
    troubleshooting:
      'Do not confuse Tool B (normal batch-processing system) with Tool A (high-quality batch-processing option). Check script read/write permissions and source file format if execution stops.',
    fileStructure: 'Not yet configured',
    documentationRef: 'Official Tool #09 (Normal Batch System)',
  },
  {
    id: 'windows-zip-extraction-setup-guide',
    name: 'Windows ZIP Extraction & Software Package Setup Guide',
    category: 'zip_package',
    sortOrder: 10,
    purpose:
      'Standard step-by-step student guide for safely extracting organization ZIP packages (installers, portable apps, scripts, PDFs, or resource packs) on Windows.',
    instructions:
      '1. Locate the downloaded .zip file (usually in Windows Downloads folder).\n2. Right-click the .zip file > click "Extract All..." (or use 7-Zip / WinRAR > Extract to folder) — never run setup files directly from inside an unextracted ZIP preview.\n3. Open the newly extracted folder and inspect what is inside (installer .exe/.msi, portable app folder, .jsx script, PDF guide, or README).\n4. Read the included guide/README first before launching any executable or script.\n5. Troubleshooting: If extraction fails, verify the download finished completely, extract to a short path like C:\\Tools\\, or check if Windows blocked a file via Properties.',
    supportedEnvironment: 'Windows 10 / Windows 11',
    outputLocation: 'Extracted folder in the chosen directory.',
    troubleshooting:
      'Common errors: "Path too long" (extract closer to C:\\), running directly inside ZIP viewer without extracting, missing runtime, or incomplete download.',
    fileStructure: 'General Guide (Installers / Portable Apps / Scripts / PDFs / Templates)',
    documentationRef: 'Standard Student Support Guide',
  },
];

let cachedSettings: SystemSettings | null = null;
let cachedVerifiedKnowledge: KnowledgeEntry[] | null = null;
let cachedCompanyProfile: CompanyProfile | null = null;
let cachedApprovedCourses: CourseRecord[] | null = null;
let cachedApprovedResources: SoftwareResourceRecord[] | null = null;

function invalidateSettingsCache() {
  cachedSettings = null;
}

function invalidateKnowledgeCache() {
  cachedVerifiedKnowledge = null;
}

function invalidateCompanyProfileCache() {
  cachedCompanyProfile = null;
}

function invalidateCoursesCache() {
  cachedApprovedCourses = null;
}

function invalidateResourcesCache() {
  cachedApprovedResources = null;
}

export function invalidateAllCaches() {
  invalidateSettingsCache();
  invalidateKnowledgeCache();
  invalidateCompanyProfileCache();
  invalidateCoursesCache();
  invalidateResourcesCache();
}

function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('admin', 'user')) DEFAULT 'user',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL,
      owner_type TEXT NOT NULL CHECK(owner_type IN ('user', 'guest')),
      title TEXT NOT NULL,
      model TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_conversations_owner
      ON conversations(owner_type, owner_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      model TEXT,
      status TEXT NOT NULL CHECK(status IN ('complete', 'stopped', 'error')) DEFAULT 'complete',
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conversation
      ON messages(conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS company_knowledge (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL,
      is_verified INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_profile (
      id TEXT PRIMARY KEY,
      company_name TEXT NOT NULL,
      product_name TEXT NOT NULL,
      company_description TEXT NOT NULL,
      project_creator_name TEXT NOT NULL DEFAULT '',
      founder_or_representative TEXT NOT NULL DEFAULT '',
      project_development_info TEXT NOT NULL DEFAULT '',
      contact_person TEXT NOT NULL DEFAULT 'Md. Haidar Ali',
      contact_phone TEXT NOT NULL DEFAULT '01738138857',
      contact_email TEXT NOT NULL DEFAULT 'mdhaideralirangpur@gmail.com',
      contact_address TEXT NOT NULL DEFAULT 'Rangpur, Gangachara, Bangladesh',
      logo_url TEXT NOT NULL DEFAULT '',
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS software_resources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'organization_tool',
      sort_order INTEGER NOT NULL DEFAULT 100,
      purpose TEXT NOT NULL,
      instructions TEXT NOT NULL DEFAULT 'Not yet configured',
      supported_environment TEXT NOT NULL DEFAULT 'Not yet configured',
      output_location TEXT NOT NULL DEFAULT 'Not yet configured',
      troubleshooting TEXT NOT NULL DEFAULT 'Not yet configured',
      file_structure TEXT NOT NULL DEFAULT 'Not yet configured',
      documentation_ref TEXT NOT NULL DEFAULT '',
      is_approved INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS courses (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 100,
      introduction TEXT NOT NULL,
      what_students_learn TEXT NOT NULL,
      initial_topics TEXT NOT NULL,
      detailed_syllabus TEXT NOT NULL DEFAULT 'Not yet configured',
      practical_projects TEXT NOT NULL DEFAULT 'Not yet configured',
      software_and_tools TEXT NOT NULL DEFAULT 'Not yet configured',
      beginner_requirements TEXT NOT NULL DEFAULT 'Not yet configured',
      learning_outcomes TEXT NOT NULL DEFAULT 'Not yet configured',
      class_structure TEXT NOT NULL DEFAULT 'Not yet configured',
      student_support TEXT NOT NULL DEFAULT 'Not yet configured',
      faqs TEXT NOT NULL DEFAULT 'Not yet configured',
      duration TEXT NOT NULL DEFAULT 'Not yet configured',
      fee TEXT NOT NULL DEFAULT 'Not yet configured',
      certificate_info TEXT NOT NULL DEFAULT 'Not yet configured',
      admission_requirements TEXT NOT NULL DEFAULT 'Not yet configured',
      class_schedule TEXT NOT NULL DEFAULT 'Not yet configured',
      is_approved INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS daily_image_usage (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      usage_date TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(subject_id, usage_date)
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL UNIQUE,
      owner_id TEXT NOT NULL,
      owner_type TEXT NOT NULL CHECK(owner_type IN ('user', 'guest')),
      student_label TEXT NOT NULL,
      conversation_title TEXT NOT NULL,
      channel TEXT NOT NULL DEFAULT 'chat',
      support_state TEXT NOT NULL DEFAULT 'WAITING_FOR_HUMAN',
      queue_status TEXT NOT NULL DEFAULT 'new',
      priority TEXT NOT NULL DEFAULT 'normal',
      escalation_reason_bn TEXT NOT NULL,
      summary_problem_bn TEXT NOT NULL,
      summary_ai_tried_bn TEXT NOT NULL,
      summary_needed_bn TEXT NOT NULL,
      summary_next_step_bn TEXT NOT NULL,
      suggested_reply TEXT NOT NULL DEFAULT '',
      draft_reply TEXT NOT NULL DEFAULT '',
      needs_screenshot INTEGER NOT NULL DEFAULT 0,
      has_screenshot INTEGER NOT NULL DEFAULT 0,
      latest_screenshot_data_url TEXT,
      latest_student_message TEXT NOT NULL DEFAULT '',
      unread_student_messages INTEGER NOT NULL DEFAULT 1,
      assigned_officer_id TEXT,
      assigned_officer_name TEXT,
      escalated_at TEXT NOT NULL,
      last_student_message_at TEXT NOT NULL,
      last_officer_reply_at TEXT,
      resolved_at TEXT,
      resumed_at TEXT,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_support_tickets_status_priority
      ON support_tickets(queue_status, priority, updated_at DESC);

    CREATE TABLE IF NOT EXISTS support_audit_logs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT,
      ticket_id TEXT,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_support_audit_created
      ON support_audit_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS staff_invitations (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      designation TEXT NOT NULL,
      assigned_role TEXT NOT NULL CHECK(assigned_role IN ('super_admin', 'admin', 'support_officer', 'viewer')),
      department TEXT NOT NULL DEFAULT '',
      short_note TEXT NOT NULL DEFAULT '',
      can_resume_ai INTEGER NOT NULL DEFAULT 1,
      can_manage_invitations INTEGER NOT NULL DEFAULT 0,
      token_hash TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL CHECK(status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'CANCELLED', 'RESEND_REQUIRED')) DEFAULT 'PENDING',
      delivery_status TEXT NOT NULL DEFAULT 'pending',
      delivery_error TEXT,
      invited_by_user_id TEXT NOT NULL,
      invited_by_name TEXT NOT NULL,
      invited_by_email TEXT NOT NULL,
      expiry_hours INTEGER NOT NULL DEFAULT 48,
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      accepted_user_id TEXT,
      cancelled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_staff_invitations_email
      ON staff_invitations(lower(email), created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_staff_invitations_status
      ON staff_invitations(status, expires_at);

    CREATE TABLE IF NOT EXISTS support_internal_notes (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      author_user_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_designation TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_support_internal_notes_conv
      ON support_internal_notes(conversation_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS api_key_slots (
      id TEXT PRIMARY KEY,
      scope TEXT NOT NULL CHECK(scope IN ('student', 'admin')),
      owner_key TEXT NOT NULL,
      provider TEXT NOT NULL CHECK(provider IN ('gemini', 'groq')),
      slot_index INTEGER NOT NULL,
      api_key TEXT NOT NULL,
      label TEXT NOT NULL DEFAULT '',
      is_enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL CHECK(status IN ('active', 'cooldown', 'error', 'disabled')) DEFAULT 'active',
      last_error TEXT,
      cooldown_until TEXT,
      last_used_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(scope, owner_key, provider, slot_index)
    );

    CREATE INDEX IF NOT EXISTS idx_api_key_slots_lookup
      ON api_key_slots(scope, owner_key, provider, is_enabled, slot_index);

    CREATE TABLE IF NOT EXISTS owner_activity (
      owner_key TEXT PRIMARY KEY,
      last_seen_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_owner_activity_last_seen
      ON owner_activity(last_seen_at);

    CREATE TABLE IF NOT EXISTS verified_student_purchases (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      full_name TEXT NOT NULL DEFAULT '',
      purchase_type TEXT NOT NULL CHECK(purchase_type IN ('course', 'software', 'bundle')) DEFAULT 'course',
      product_name TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL CHECK(source IN ('manual', 'website_webhook', 'website_api', 'bulk_import')) DEFAULT 'manual',
      is_active INTEGER NOT NULL DEFAULT 1,
      verified_by TEXT,
      notes TEXT NOT NULL DEFAULT '',
      purchased_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_verified_purchases_email
      ON verified_student_purchases(lower(email), is_active);

    CREATE INDEX IF NOT EXISTS idx_verified_purchases_order
      ON verified_student_purchases(order_id);

    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      bucket_key TEXT PRIMARY KEY,
      window_start_ms INTEGER NOT NULL,
      current_count INTEGER NOT NULL DEFAULT 0,
      previous_count INTEGER NOT NULL DEFAULT 0,
      updated_at_ms INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_rate_limit_updated
      ON rate_limit_buckets(updated_at_ms);

    CREATE TABLE IF NOT EXISTS software_store_items (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      thumbnail_url TEXT NOT NULL DEFAULT '',
      download_url TEXT NOT NULL DEFAULT '',
      regular_price_bdt INTEGER NOT NULL DEFAULT 0,
      offer_price_bdt INTEGER NOT NULL DEFAULT 0,
      countdown_end_at TEXT,
      countdown_label TEXT NOT NULL DEFAULT 'স্পেশাল অফার শেষ হতে বাকি',
      sort_order INTEGER NOT NULL DEFAULT 100,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS software_store_orders (
      id TEXT PRIMARY KEY,
      software_id TEXT NOT NULL,
      software_title TEXT NOT NULL,
      owner_key TEXT NOT NULL,
      buyer_name TEXT NOT NULL,
      buyer_email TEXT NOT NULL,
      bkash_trx_id TEXT NOT NULL,
      amount_bdt INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
      admin_note TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (software_id) REFERENCES software_store_items(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_software_store_orders_owner
      ON software_store_orders(owner_key, software_id, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_software_store_orders_status
      ON software_store_orders(status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_software_store_orders_trx
      ON software_store_orders(lower(bkash_trx_id));

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_user
      ON password_reset_tokens(user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS paid_verification_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      full_name TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      order_id TEXT NOT NULL,
      request_type TEXT NOT NULL CHECK(request_type IN ('register', 'upgrade')) DEFAULT 'register',
      status TEXT NOT NULL CHECK(status IN ('pending', 'approved', 'rejected')) DEFAULT 'pending',
      admin_note TEXT NOT NULL DEFAULT '',
      reviewed_by TEXT,
      reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_paid_verif_req_status
      ON paid_verification_requests(status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_paid_verif_req_order
      ON paid_verification_requests(lower(order_id));

    CREATE INDEX IF NOT EXISTS idx_paid_verif_req_user
      ON paid_verification_requests(user_id, updated_at DESC);
  `);

  const addColumnIfMissing = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  addColumnIfMissing('users', 'support_role', `TEXT NOT NULL DEFAULT 'none'`);
  addColumnIfMissing('users', 'can_resume_ai', `INTEGER NOT NULL DEFAULT 1`);
  addColumnIfMissing('users', 'designation', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('users', 'department', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('users', 'can_manage_invitations', `INTEGER NOT NULL DEFAULT 0`);
  addColumnIfMissing('users', 'last_active_at', 'TEXT');
  addColumnIfMissing('users', 'phone', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('users', 'verification_status', `TEXT NOT NULL DEFAULT 'verified'`);
  addColumnIfMissing('users', 'verification_note', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('users', 'verified_purchase_type', 'TEXT');
  addColumnIfMissing('users', 'verified_product_name', 'TEXT');
  addColumnIfMissing('users', 'verified_order_id', 'TEXT');
  addColumnIfMissing('users', 'student_tier', `TEXT NOT NULL DEFAULT 'free'`);
  addColumnIfMissing('conversations', 'support_state', `TEXT NOT NULL DEFAULT 'AI_ACTIVE'`);
  addColumnIfMissing('conversations', 'support_channel', `TEXT NOT NULL DEFAULT 'chat'`);
  addColumnIfMissing('messages', 'attachments_json', 'TEXT');
  addColumnIfMissing('messages', 'sources_json', 'TEXT');
  addColumnIfMissing('messages', 'sender_type', `TEXT NOT NULL DEFAULT 'ai'`);
  addColumnIfMissing('messages', 'officer_user_id', 'TEXT');
  addColumnIfMissing('messages', 'officer_name', 'TEXT');
  addColumnIfMissing('messages', 'officer_role', 'TEXT');
  addColumnIfMissing('messages', 'delivery_status', `TEXT NOT NULL DEFAULT 'sent'`);
  addColumnIfMissing('support_tickets', 'assigned_officer_designation', 'TEXT');
  addColumnIfMissing('support_tickets', 'supporting_officers_json', 'TEXT');
  addColumnIfMissing('support_tickets', 'request_type', `TEXT NOT NULL DEFAULT 'human_support_request'`);
  addColumnIfMissing('support_tickets', 'reason_code', `TEXT NOT NULL DEFAULT 'student_requested_officer'`);
  addColumnIfMissing('support_tickets', 'last_student_message_id', 'TEXT');
  addColumnIfMissing('support_tickets', 'notification_status', `TEXT NOT NULL DEFAULT 'published'`);
  addColumnIfMissing('company_profile', 'contact_person', `TEXT NOT NULL DEFAULT 'Md. Haidar Ali'`);
  addColumnIfMissing('company_profile', 'contact_phone', `TEXT NOT NULL DEFAULT '01738138857'`);
  addColumnIfMissing(
    'company_profile',
    'contact_email',
    `TEXT NOT NULL DEFAULT 'mdhaideralirangpur@gmail.com'`
  );
  addColumnIfMissing(
    'company_profile',
    'contact_address',
    `TEXT NOT NULL DEFAULT 'Rangpur, Gangachara, Bangladesh'`
  );
  addColumnIfMissing('company_profile', 'logo_url', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('software_store_items', 'thumbnail_url', `TEXT NOT NULL DEFAULT ''`);
  addColumnIfMissing('password_reset_tokens', 'verified_token_hash', 'TEXT');
  addColumnIfMissing('password_reset_tokens', 'verified_at', 'TEXT');
  addColumnIfMissing('password_reset_tokens', 'verified_expires_at', 'TEXT');
  addColumnIfMissing('users', 'bound_device_hash', 'TEXT');
  addColumnIfMissing('users', 'bound_device_label', 'TEXT');
  addColumnIfMissing('users', 'bound_device_at', 'TEXT');
  addColumnIfMissing('users', 'device_locked_by_violation', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('users', 'device_blocked_attempts', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('users', 'last_blocked_device_at', 'TEXT');
  addColumnIfMissing('users', 'last_blocked_device_label', 'TEXT');
  addColumnIfMissing('software_store_orders', 'device_hash', 'TEXT');
  addColumnIfMissing('software_store_orders', 'device_label', 'TEXT');
  addColumnIfMissing('software_store_orders', 'device_bound_at', 'TEXT');
  addColumnIfMissing('software_store_orders', 'device_locked_by_violation', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('software_store_orders', 'device_blocked_attempts', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('software_store_orders', 'last_blocked_device_at', 'TEXT');
  addColumnIfMissing('software_store_orders', 'last_blocked_device_label', 'TEXT');

  // Backfill legacy admins & student message sender_type cleanly
  db.exec(`
    UPDATE users
    SET support_role = 'super_admin',
        student_tier = 'paid',
        can_resume_ai = 1,
        can_manage_invitations = 1,
        designation = CASE WHEN trim(coalesce(designation, '')) = '' THEN 'Super Admin' ELSE designation END
    WHERE role = 'admin';
    UPDATE messages SET sender_type = 'student' WHERE role = 'user' AND sender_type = 'ai';
  `);

  const studentTierBackfilled = db
    .prepare(`SELECT value FROM system_settings WHERE key = 'student_tier_backfill_v1'`)
    .get() as { value: string } | undefined;
  if (!studentTierBackfilled) {
    const backfillNow = new Date().toISOString();
    db.exec(`
      UPDATE users
      SET student_tier = 'paid'
      WHERE role = 'admin'
         OR (support_role IS NOT NULL AND support_role != 'none')
         OR verified_purchase_type IS NOT NULL
         OR trim(coalesce(verified_order_id, '')) != '';
    `);
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('student_tier_backfill_v1', '1', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(backfillNow);
  }

  // Automatically encrypt any legacy plaintext API keys in SQLite at boot
  const plaintextSlots = db
    .prepare(`SELECT id, api_key FROM api_key_slots WHERE trim(api_key) != ''`)
    .all() as Array<{ id: string; api_key: string }>;
  const legacySlots = plaintextSlots.filter((row) => !isEncryptedSecret(row.api_key));
  if (legacySlots.length > 0) {
    const updateEncrypted = db.prepare(
      `UPDATE api_key_slots SET api_key = ? WHERE id = ?`
    );
    const migrateKeysTx = db.transaction(() => {
      for (const row of legacySlots) {
        const encrypted = encryptSecret(row.api_key);
        if (encrypted) {
          updateEncrypted.run(encrypted, row.id);
        }
      }
    });
    migrateKeysTx();
  }

  seedDefaults();
}

function seedDefaults() {
  const now = new Date().toISOString();

  const coreIdentityContent =
    'Official Organization: Haidar Bhai 1 Digital Network. Official Product: Haidar Bhai 1 Digital Network AI Engine. Official Assistant: Haidar Bhai 1 Digital Network AI Assistant — developed for Haidar Bhai 1 Digital Network as a company-focused AI Assistant and Student Support System. AI Technology Provider: Google Gemini currently powers the underlying AI capabilities of this application.';

  const coreExists = db
    .prepare(`SELECT id, updated_by FROM company_knowledge WHERE id = 'core-identity'`)
    .get() as { id: string; updated_by: string | null } | undefined;

  if (!coreExists) {
    db.prepare(
      `INSERT INTO company_knowledge (id, category, title, content, is_verified, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'core-identity',
      'Company Introduction',
      'Official Organization & AI Engine Identity',
      coreIdentityContent,
      1,
      'system-seed',
      now
    );
  } else if (coreExists.updated_by === 'system-seed') {
    db.prepare(
      `UPDATE company_knowledge
       SET category = ?, title = ?, content = ?, updated_at = ?
       WHERE id = 'core-identity' AND updated_by = 'system-seed'`
    ).run(
      'Company Introduction',
      'Official Organization & AI Engine Identity',
      coreIdentityContent,
      now
    );
  }

  db.prepare(
    `INSERT OR IGNORE INTO company_profile (
       id, company_name, product_name, company_description,
       project_creator_name, founder_or_representative, project_development_info,
       contact_person, contact_phone, contact_email, contact_address,
       updated_by, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    'official',
    'Haidar Bhai 1 Digital Network',
    'Haidar Bhai 1 Digital Network AI Engine',
    'Haidar Bhai 1 Digital Network is an organization focused on digital services, practical technology skills training, automation workflows, and student learning support.',
    '',
    '',
    'Developed specifically for Haidar Bhai 1 Digital Network as its official conversational AI Assistant and Student Support System. Powered by Google Gemini AI technology.',
    'Md. Haidar Ali',
    '01738138857',
    'mdhaideralirangpur@gmail.com',
    'Rangpur, Gangachara, Bangladesh',
    'system-seed',
    now
  );

  // Backfill contact fields on existing row and fix legacy mistyped Rampur address if present
  db.prepare(
    `UPDATE company_profile
     SET contact_person = CASE WHEN trim(coalesce(contact_person, '')) = '' THEN 'Md. Haidar Ali' ELSE contact_person END,
         contact_phone = CASE WHEN trim(coalesce(contact_phone, '')) = '' THEN '01738138857' ELSE contact_phone END,
         contact_email = CASE WHEN trim(coalesce(contact_email, '')) = '' THEN 'mdhaideralirangpur@gmail.com' ELSE contact_email END,
         contact_address = CASE
           WHEN trim(coalesce(contact_address, '')) = ''
             OR contact_address LIKE '%Rampur%'
             OR contact_address LIKE '%রামপুর%'
             OR contact_address = 'Rangpur, Gangachowra, Bangladesh'
           THEN 'Rangpur, Gangachara, Bangladesh'
           ELSE contact_address
         END
     WHERE id = 'official'`
  ).run();

  const insertCourse = db.prepare(
    `INSERT OR IGNORE INTO courses (
       id, name, sort_order, introduction, what_students_learn, initial_topics,
       detailed_syllabus, practical_projects, software_and_tools, beginner_requirements,
       learning_outcomes, class_structure, student_support, faqs,
       duration, fee, certificate_info, admission_requirements, class_schedule,
       is_approved, updated_by, updated_at
     ) VALUES (
       ?, ?, ?, ?, ?, ?,
       'Not yet configured', 'Not yet configured', 'Not yet configured', 'Not yet configured',
       ?, 'Not yet configured', ?, 'Not yet configured',
       'Not yet configured', 'Not yet configured', 'Not yet configured', 'Not yet configured', 'Not yet configured',
       1, 'system-seed', ?
     )`
  );
  for (const c of INITIAL_COURSES_SEED) {
    insertCourse.run(
      c.id,
      c.name,
      c.sortOrder,
      c.introduction,
      c.whatStudentsLearn,
      c.initialTopics,
      c.learningOutcomes,
      c.studentSupport,
      now
    );
  }

  const insertResource = db.prepare(
    `INSERT OR IGNORE INTO software_resources (
       id, name, category, sort_order, purpose, instructions,
       supported_environment, output_location, troubleshooting,
       file_structure, documentation_ref, is_approved, updated_by, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'system-seed', ?)`
  );
  for (const res of INITIAL_SOFTWARE_RESOURCES_SEED) {
    insertResource.run(
      res.id,
      res.name,
      res.category,
      res.sortOrder,
      res.purpose,
      res.instructions,
      res.supportedEnvironment,
      res.outputLocation,
      res.troubleshooting,
      res.fileStructure,
      res.documentationRef,
      now
    );
  }

  const upsertSetting = db.prepare(
    `INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)`
  );
  upsertSetting.run('system_instructions', DEFAULT_SYSTEM_INSTRUCTIONS, now);
  upsertSetting.run('default_model', 'gemini-4-hydrogen', now);
  upsertSetting.run('default_voice_language', 'bn', now);
  upsertSetting.run('max_requests_per_minute', '30', now);
  upsertSetting.run('daily_image_limit', '2', now);
  upsertSetting.run('feature_settings', JSON.stringify(DEFAULT_FEATURE_SETTINGS), now);

  const versionRow = db
    .prepare(`SELECT value FROM system_settings WHERE key = 'system_instructions_version'`)
    .get() as { value: string } | undefined;
  if (!versionRow || versionRow.value !== 'v5') {
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('system_instructions', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(DEFAULT_SYSTEM_INSTRUCTIONS, now);
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('feature_settings', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(DEFAULT_FEATURE_SETTINGS), now);
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('default_voice_language', 'bn', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(now);
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('system_instructions_version', 'v6', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(now);
  }

  // One-time upgrade v6: remove hardcoded "7 main courses" line from stored system_instructions while preserving custom admin edits
  const sysInstrV6Row = db
    .prepare(`SELECT value FROM system_settings WHERE key = 'system_instructions_version'`)
    .get() as { value: string } | undefined;
  if (!sysInstrV6Row || sysInstrV6Row.value !== 'v6') {
    const curInstrRow = db
      .prepare(`SELECT value FROM system_settings WHERE key = 'system_instructions'`)
      .get() as { value: string } | undefined;
    if (curInstrRow?.value) {
      const cleanedInstr = curInstrRow.value.replace(
        /^-\s*Keep all 7 main courses distinct.*$/im,
        '- Keep every active/approved course & class from the Admin Panel catalog distinct, answer strictly using the exact counts and names currently saved in the Admin Panel database, and never include disabled/unapproved items or fabricate missing course details.'
      );
      db.prepare(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES ('system_instructions', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(cleanedInstr, now);
    }
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('system_instructions_version', 'v6', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(now);
  }

  // One-time upgrade: activate real Gemini image generation & purchase verification default on existing DBs
  const imageGenMigrated = db
    .prepare(`SELECT value FROM system_settings WHERE key = 'image_generation_real_v1'`)
    .get() as { value: string } | undefined;
  if (!imageGenMigrated) {
    const existingFeaturesRow = db
      .prepare(`SELECT value FROM system_settings WHERE key = 'feature_settings'`)
      .get() as { value: string } | undefined;
    let nextFeatures: FeatureSettings = { ...DEFAULT_FEATURE_SETTINGS };
    if (existingFeaturesRow?.value) {
      try {
        const parsed = JSON.parse(existingFeaturesRow.value) as Partial<FeatureSettings>;
        nextFeatures = {
          ...DEFAULT_FEATURE_SETTINGS,
          ...parsed,
          imageGeneration: true,
          requireStudentVerification: parsed.requireStudentVerification ?? true,
        };
      } catch {
        nextFeatures = { ...DEFAULT_FEATURE_SETTINGS };
      }
    }
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('feature_settings', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(nextFeatures), now);
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('image_generation_real_v1', '1', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(now);
  }

  // Default bKash payment settings & starter Software Store cards (seeded once when table is empty)
  upsertSetting.run(
    'software_store_payment',
    JSON.stringify({
      bkashNumber: '01738138857',
      bkashAccountType: 'Personal',
      paymentNote:
        'উপরের বিকাশ নম্বরে নির্ধারিত টাকা Send Money করে আপনার নাম, ইমেইল ও bKash Transaction ID সাবমিট করুন। অ্যাডমিন অ্যাপ্রুভ করলেই ডাউনলোড চালু হয়ে যাবে।',
      updatedAt: now,
    }),
    now
  );

  const storeSeeded = db
    .prepare(`SELECT value FROM system_settings WHERE key = 'software_store_seeded_v1'`)
    .get() as { value: string } | undefined;
  const storeCountRow = db.prepare(`SELECT COUNT(*) as c FROM software_store_items`).get() as {
    c: number;
  };
  if (!storeSeeded && storeCountRow.c === 0) {
    const plusHours = (hrs: number) => new Date(Date.now() + hrs * 3600_000).toISOString();
    const insertStoreItem = db.prepare(
      `INSERT OR IGNORE INTO software_store_items (
         id, title, description, download_url, regular_price_bdt, offer_price_bdt,
         countdown_end_at, countdown_label, sort_order, is_active, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'system-seed', ?, ?)`
    );
    insertStoreItem.run(
      'store-tool-a-illustrator-batch',
      'Adobe Illustrator Batch Processing — Tool A',
      'মার্কেটপ্লেস রেডি হাই-কোয়ালিটি অটোমেশন স্ক্রিপ্ট ও প্রফেশনাল ব্যাচ প্রসেসিং প্যাকেজ (SVG/EPS/PNG এক্সপোর্ট সহ)।',
      '',
      2000,
      1200,
      plusHours(48),
      'স্পেশাল ডিসকাউন্ট শেষ হতে বাকি',
      1,
      now,
      now
    );
    insertStoreItem.run(
      'store-tool-b-automation-system',
      'Haidar Bhai 1 Automation System — Tool B',
      'দৈনন্দিন ডিজাইন ফাইল দ্রুত প্রসেস করার জন্য স্ট্যান্ডার্ড অটোমেশন টুল ও সহজ সেটআপ গাইড।',
      '',
      1500,
      850,
      plusHours(36),
      'সীমিত সময়ের অফার',
      2,
      now,
      now
    );
    insertStoreItem.run(
      'store-ai-vector-prompt-gen',
      'AI Vector Image Prompt Generator Pro',
      'টি-শার্ট ও প্রিন্ট-অন-ডিমান্ড ডিজাইনের জন্য ক্লিন ভেক্টর প্রম্পট তৈরির ডেডিকেটেড সফটওয়্যার প্যাকেজ।',
      '',
      1000,
      500,
      plusHours(24),
      'ফ্ল্যাশ অফার শেষ হতে বাকি',
      3,
      now,
      now
    );
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('software_store_seeded_v1', '1', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(now);
  }

  invalidateSettingsCache();
  invalidateKnowledgeCache();
  invalidateCompanyProfileCache();
  invalidateCoursesCache();
  invalidateResourcesCache();
}

initSchema();

function normalizeSupportRole(row: any): SupportStaffRole {
  if (row.role === 'admin') return 'super_admin';
  const raw = row.support_role;
  if (
    raw === 'admin' ||
    raw === 'support_officer' ||
    raw === 'viewer' ||
    raw === 'super_admin'
  ) {
    return raw;
  }
  return 'none';
}

function mapUser(row: any): UserRecord {
  const supportRole = normalizeSupportRole(row);
  const studentTier: StudentTier =
    row.role === 'admin' || supportRole !== 'none' || row.student_tier === 'paid'
      ? 'paid'
      : 'free';
  const verificationStatus: StudentVerificationStatus =
    row.verification_status === 'pending'
      ? 'pending'
      : row.verification_status === 'rejected'
        ? 'rejected'
        : 'verified';
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    phone: row.phone || '',
    passwordHash: row.password_hash,
    role: row.role,
    studentTier,
    supportRole,
    designation: row.designation || '',
    department: row.department || '',
    canResumeAi: row.role === 'admin' ? true : row.can_resume_ai !== 0,
    canManageInvitations:
      row.role === 'admin' ? true : Boolean(row.can_manage_invitations),
    isActive: Boolean(row.is_active),
    verificationStatus,
    verificationNote: row.verification_note ? String(row.verification_note) : null,
    verifiedPurchaseType:
      row.verified_purchase_type === 'course' ||
      row.verified_purchase_type === 'software' ||
      row.verified_purchase_type === 'bundle'
        ? row.verified_purchase_type
        : null,
    verifiedProductName: row.verified_product_name ?? null,
    verifiedOrderId: row.verified_order_id ?? null,
    boundDeviceCode:
      typeof row.bound_device_hash === 'string' && row.bound_device_hash.length >= 8
        ? `DEV-${row.bound_device_hash.slice(0, 8).toUpperCase()}`
        : null,
    boundDeviceLabel: row.bound_device_label || null,
    boundDeviceAt: row.bound_device_at ?? null,
    deviceLockedByViolation: Boolean(row.device_locked_by_violation),
    deviceBlockedAttempts: Number(row.device_blocked_attempts || 0),
    lastBlockedDeviceAt: row.last_blocked_device_at ?? null,
    lastBlockedDeviceLabel: row.last_blocked_device_label || null,
    lastActiveAt: row.last_active_at ?? null,
    createdAt: row.created_at,
  };
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    phone: user.phone || '',
    role: user.role,
    studentTier: user.studentTier,
    supportRole: user.supportRole,
    designation: user.designation,
    department: user.department,
    canResumeAi: user.canResumeAi,
    canManageInvitations: user.canManageInvitations,
    isActive: user.isActive,
    verificationStatus: user.verificationStatus,
    verificationNote: user.verificationNote ?? null,
    verifiedPurchaseType: user.verifiedPurchaseType ?? null,
    verifiedProductName: user.verifiedProductName ?? null,
    verifiedOrderId: user.verifiedOrderId ?? null,
    boundDeviceCode: user.boundDeviceCode ?? null,
    boundDeviceLabel: user.boundDeviceLabel ?? null,
    boundDeviceAt: user.boundDeviceAt ?? null,
    deviceLockedByViolation: Boolean(user.deviceLockedByViolation),
    deviceBlockedAttempts: Number(user.deviceBlockedAttempts || 0),
    lastBlockedDeviceAt: user.lastBlockedDeviceAt ?? null,
    lastBlockedDeviceLabel: user.lastBlockedDeviceLabel ?? null,
    lastActiveAt: user.lastActiveAt,
    createdAt: user.createdAt,
  };
}

function mapConversationRow(r: any): ConversationRecord {
  const rawState = r.support_state;
  const supportState: SupportState =
    rawState === 'WAITING_FOR_HUMAN' ||
    rawState === 'HUMAN_ACTIVE' ||
    rawState === 'RESOLVED' ||
    rawState === 'AI_RESUMED'
      ? rawState
      : 'AI_ACTIVE';
  const supportChannel: SupportChannel = r.support_channel === 'voice' ? 'voice' : 'chat';
  return {
    id: r.id,
    ownerId: r.owner_id,
    ownerType: r.owner_type,
    title: r.title,
    model: r.model,
    supportState,
    supportChannel,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapMessageRow(r: any): MessageRecord {
  let attachments: MessageAttachment[] | undefined;
  let sources: GroundingSource[] | undefined;
  try {
    if (r.attachments_json) attachments = JSON.parse(r.attachments_json);
  } catch {
    attachments = undefined;
  }
  try {
    if (r.sources_json) sources = JSON.parse(r.sources_json);
  } catch {
    sources = undefined;
  }
  const role = r.role as MessageRole;
  let senderType: MessageSenderType =
    r.sender_type === 'student' ||
    r.sender_type === 'ai' ||
    r.sender_type === 'officer' ||
    r.sender_type === 'system'
      ? r.sender_type
      : role === 'user'
        ? 'student'
        : 'ai';
  if (role === 'user' && senderType === 'ai') {
    senderType = 'student';
  }
  return {
    id: r.id,
    conversationId: r.conversation_id,
    role,
    senderType,
    officerUserId: r.officer_user_id ?? null,
    officerName: r.officer_name ?? null,
    officerRole: r.officer_role ?? null,
    deliveryStatus: r.delivery_status === 'failed' ? 'failed' : 'sent',
    content: r.content,
    model: r.model,
    status: r.status as MessageStatus,
    attachments,
    sources,
    createdAt: r.created_at,
  };
}

function mapSupportTicketRow(r: any): SupportTicketRecord {
  let supportingOfficers: SupportingOfficerRef[] = [];
  try {
    if (r.supporting_officers_json) {
      const parsed = JSON.parse(r.supporting_officers_json);
      if (Array.isArray(parsed)) {
        supportingOfficers = parsed.filter(
          (item) => item && typeof item.id === 'string' && typeof item.name === 'string'
        );
      }
    }
  } catch {
    supportingOfficers = [];
  }

  return {
    id: r.id,
    conversationId: r.conversation_id,
    ownerId: r.owner_id,
    ownerType: r.owner_type,
    studentLabel: r.student_label,
    conversationTitle: r.conversation_title,
    channel: r.channel === 'voice' ? 'voice' : 'chat',
    supportState: r.support_state as SupportState,
    queueStatus: r.queue_status as SupportQueueStatus,
    priority: (r.priority === 'urgent' || r.priority === 'low' ? r.priority : 'normal') as SupportPriority,
    escalationReasonBn: r.escalation_reason_bn,
    summaryProblemBn: r.summary_problem_bn,
    summaryAiTriedBn: r.summary_ai_tried_bn,
    summaryNeededBn: r.summary_needed_bn,
    summaryNextStepBn: r.summary_next_step_bn,
    suggestedReply: r.suggested_reply || '',
    draftReply: r.draft_reply || '',
    needsScreenshot: Boolean(r.needs_screenshot),
    hasScreenshot: Boolean(r.has_screenshot),
    latestScreenshotDataUrl: r.latest_screenshot_data_url ?? null,
    latestStudentMessage: r.latest_student_message || '',
    unreadStudentMessages: Number(r.unread_student_messages || 0),
    assignedOfficerId: r.assigned_officer_id ?? null,
    assignedOfficerName: r.assigned_officer_name ?? null,
    assignedOfficerDesignation: r.assigned_officer_designation ?? null,
    supportingOfficers,
    requestType: r.request_type || 'human_support_request',
    reasonCode: r.reason_code || 'student_requested_officer',
    lastStudentMessageId: r.last_student_message_id ?? null,
    notificationStatus: r.notification_status === 'acknowledged' ? 'acknowledged' : 'published',
    escalatedAt: r.escalated_at,
    lastStudentMessageAt: r.last_student_message_at,
    lastOfficerReplyAt: r.last_officer_reply_at ?? null,
    resolvedAt: r.resolved_at ?? null,
    resumedAt: r.resumed_at ?? null,
    updatedAt: r.updated_at,
  };
}

function resolveInvitationStatus(
  rawStatus: string,
  expiresAt: string,
  acceptedUserIsActive: number | null | undefined
): InvitationStatus {
  if (rawStatus === 'ACCEPTED') {
    if (acceptedUserIsActive === 0) return 'DEACTIVATED';
    return 'ACCEPTED';
  }
  if (rawStatus === 'CANCELLED') return 'CANCELLED';
  if (rawStatus === 'EXPIRED') return 'EXPIRED';
  if (expiresAt <= new Date().toISOString()) return 'EXPIRED';
  if (rawStatus === 'RESEND_REQUIRED') return 'RESEND_REQUIRED';
  return 'PENDING';
}

function mapInvitationRow(r: any): StaffInvitationRecord {
  const acceptedUserIsActive =
    r.accepted_user_is_active === undefined || r.accepted_user_is_active === null
      ? null
      : Boolean(r.accepted_user_is_active);
  const status = resolveInvitationStatus(
    r.status,
    r.expires_at,
    r.accepted_user_is_active
  );
  return {
    id: r.id,
    fullName: r.full_name,
    email: r.email,
    designation: r.designation,
    assignedRole: r.assigned_role as Exclude<SupportStaffRole, 'none'>,
    department: r.department || '',
    shortNote: r.short_note || '',
    canResumeAi: Boolean(r.can_resume_ai),
    canManageInvitations: Boolean(r.can_manage_invitations),
    status,
    deliveryStatus:
      r.delivery_status === 'sent' ||
      r.delivery_status === 'failed' ||
      r.delivery_status === 'manual_link'
        ? r.delivery_status
        : 'pending',
    deliveryError: r.delivery_error ?? null,
    invitedByUserId: r.invited_by_user_id,
    invitedByName: r.invited_by_name,
    invitedByEmail: r.invited_by_email,
    expiryHours: Number(r.expiry_hours || 48),
    expiresAt: r.expires_at,
    acceptedAt: r.accepted_at ?? null,
    acceptedUserId: r.accepted_user_id ?? null,
    acceptedUserLastActiveAt: r.accepted_user_last_active_at ?? null,
    acceptedUserIsActive,
    cancelledAt: r.cancelled_at ?? null,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export const storage = {
  getDataDir(): string {
    return DATA_DIR;
  },

  // Users & Auth
  countAdmins(): number {
    const row = db
      .prepare(`SELECT COUNT(*) as count FROM users WHERE role = 'admin' AND is_active = 1`)
      .get() as { count: number };
    return row.count;
  },

  findUserByEmail(email: string): UserRecord | null {
    const row = db.prepare(`SELECT * FROM users WHERE lower(email) = lower(?)`).get(email.trim());
    return row ? mapUser(row) : null;
  },

  findUserById(id: string): UserRecord | null {
    const row = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id);
    return row ? mapUser(row) : null;
  },

  listUsers(): PublicUser[] {
    const rows = db.prepare(`SELECT * FROM users ORDER BY created_at DESC`).all();
    const slotRows = db
      .prepare(
        `SELECT owner_key, provider
         FROM api_key_slots
         WHERE scope = 'student' AND owner_key LIKE 'user:%' AND is_enabled = 1 AND trim(api_key) != ''`
      )
      .all() as Array<{ owner_key: string; provider: string }>;
    const keyCounts = new Map<string, { gemini: number; groq: number }>();
    for (const s of slotRows) {
      const uid = s.owner_key.slice(5);
      const entry = keyCounts.get(uid) || { gemini: 0, groq: 0 };
      if (s.provider === 'gemini') entry.gemini += 1;
      else if (s.provider === 'groq') entry.groq += 1;
      keyCounts.set(uid, entry);
    }

    return rows.map((r) => {
      const pub = toPublicUser(mapUser(r));
      const counts = keyCounts.get(pub.id) || { gemini: 0, groq: 0 };
      pub.personalGeminiKeys = Math.min(5, counts.gemini);
      pub.personalGroqKeys = Math.min(5, counts.groq);
      pub.personalApiKeyCount = pub.personalGeminiKeys + pub.personalGroqKeys;
      return pub;
    });
  },

  createUser(params: {
    email: string;
    name: string;
    phone?: string;
    passwordHash: string;
    role: UserRole;
    studentTier?: StudentTier;
    supportRole?: SupportStaffRole;
    designation?: string;
    department?: string;
    canResumeAi?: boolean;
    canManageInvitations?: boolean;
    verificationStatus?: StudentVerificationStatus;
    verificationNote?: string | null;
    verifiedPurchaseType?: PurchaseVerificationType | null;
    verifiedProductName?: string | null;
    verifiedOrderId?: string | null;
  }): PublicUser {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const supportRole: SupportStaffRole =
      params.role === 'admin' ? 'super_admin' : params.supportRole || 'none';
    const studentTier: StudentTier =
      params.role === 'admin' || supportRole !== 'none'
        ? 'paid'
        : params.studentTier === 'paid'
          ? 'paid'
          : 'free';
    const designation =
      params.designation !== undefined
        ? params.designation.trim()
        : params.role === 'admin'
          ? 'Super Admin'
          : '';
    const department = params.department ? params.department.trim() : '';
    const canResumeAi = params.role === 'admin' ? true : params.canResumeAi !== false;
    const canManageInvitations =
      params.role === 'admin' ? true : Boolean(params.canManageInvitations);

    db.prepare(
      `INSERT INTO users (
         id, email, name, phone, password_hash, role, student_tier, support_role,
         designation, department, can_resume_ai, can_manage_invitations,
         is_active, verification_status, verification_note, verified_purchase_type, verified_product_name, verified_order_id,
         last_active_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.email.trim().toLowerCase(),
      params.name.trim(),
      (params.phone || '').trim().slice(0, 40),
      params.passwordHash,
      params.role,
      studentTier,
      supportRole,
      designation,
      department,
      canResumeAi ? 1 : 0,
      canManageInvitations ? 1 : 0,
      params.verificationStatus || 'verified',
      (params.verificationNote || '').trim().slice(0, 500),
      params.verifiedPurchaseType ?? null,
      params.verifiedProductName ?? null,
      params.verifiedOrderId ?? null,
      now,
      now
    );

    return toPublicUser(this.findUserById(id)!);
  },

  updateUser(
    id: string,
    updates: {
      name?: string;
      phone?: string;
      role?: UserRole;
      studentTier?: StudentTier;
      supportRole?: SupportStaffRole;
      designation?: string;
      department?: string;
      canResumeAi?: boolean;
      canManageInvitations?: boolean;
      isActive?: boolean;
      verificationStatus?: StudentVerificationStatus;
      verificationNote?: string | null;
      verifiedPurchaseType?: PurchaseVerificationType | null;
      verifiedProductName?: string | null;
      verifiedOrderId?: string | null;
    }
  ): PublicUser | null {
    const existing = this.findUserById(id);
    if (!existing) return null;

    const nextName =
      updates.name !== undefined && updates.name.trim() ? updates.name.trim() : existing.name;
    const nextPhone =
      updates.phone !== undefined ? updates.phone.trim().slice(0, 40) : existing.phone || '';
    const nextRole = updates.role ?? existing.role;
    const nextSupportRole: SupportStaffRole =
      nextRole === 'admin'
        ? 'super_admin'
        : updates.supportRole !== undefined
          ? updates.supportRole === 'super_admin'
            ? 'admin'
            : updates.supportRole
          : existing.supportRole === 'super_admin'
            ? 'none'
            : existing.supportRole;
    const nextStudentTier: StudentTier =
      nextRole === 'admin' || nextSupportRole !== 'none'
        ? 'paid'
        : updates.studentTier !== undefined
          ? updates.studentTier
          : existing.studentTier;
    const nextDesignation =
      updates.designation !== undefined ? updates.designation.trim() : existing.designation;
    const nextDepartment =
      updates.department !== undefined ? updates.department.trim() : existing.department;
    const nextCanResumeAi =
      nextRole === 'admin' ? true : (updates.canResumeAi ?? existing.canResumeAi);
    const nextCanManageInvitations =
      nextRole === 'admin'
        ? true
        : nextSupportRole === 'admin'
          ? (updates.canManageInvitations ?? existing.canManageInvitations)
          : false;
    const nextActive = updates.isActive ?? existing.isActive;
    const nextVerificationStatus: StudentVerificationStatus =
      updates.verificationStatus !== undefined
        ? updates.verificationStatus
        : existing.verificationStatus || 'verified';
    const nextVerificationNote =
      updates.verificationNote !== undefined
        ? (updates.verificationNote || '').trim().slice(0, 500)
        : existing.verificationNote || '';
    const nextVerifiedPurchaseType =
      updates.verifiedPurchaseType !== undefined
        ? updates.verifiedPurchaseType
        : existing.verifiedPurchaseType ?? null;
    const nextVerifiedProductName =
      updates.verifiedProductName !== undefined
        ? updates.verifiedProductName
        : existing.verifiedProductName ?? null;
    const nextVerifiedOrderId =
      updates.verifiedOrderId !== undefined
        ? updates.verifiedOrderId
        : existing.verifiedOrderId ?? null;

    db.prepare(
      `UPDATE users SET
         name = ?,
         phone = ?,
         role = ?,
         student_tier = ?,
         support_role = ?,
         designation = ?,
         department = ?,
         can_resume_ai = ?,
         can_manage_invitations = ?,
         is_active = ?,
         verification_status = ?,
         verification_note = ?,
         verified_purchase_type = ?,
         verified_product_name = ?,
         verified_order_id = ?
       WHERE id = ?`
    ).run(
      nextName,
      nextPhone,
      nextRole,
      nextStudentTier,
      nextSupportRole,
      nextDesignation,
      nextDepartment,
      nextCanResumeAi ? 1 : 0,
      nextCanManageInvitations ? 1 : 0,
      nextActive ? 1 : 0,
      nextVerificationStatus,
      nextVerificationNote,
      nextVerifiedPurchaseType,
      nextVerifiedProductName,
      nextVerifiedOrderId,
      id
    );

    if (!nextActive) {
      this.deleteAllUserSessions(id);
    }

    const updated = this.findUserById(id);
    return updated ? toPublicUser(updated) : null;
  },

  deleteUser(id: string): boolean {
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(id);
      db.prepare(`DELETE FROM officer_availability WHERE user_id = ?`).run(id);
      db.prepare(`DELETE FROM owner_activity WHERE owner_key = ?`).run(`user:${id}`);
      db.prepare(
        `UPDATE staff_invitations SET accepted_user_id = NULL WHERE accepted_user_id = ?`
      ).run(id);
      const res = db.prepare(`DELETE FROM users WHERE id = ?`).run(id);
      return res.changes > 0;
    });
    return tx();
  },

  touchUserLastActive(userId: string): void {
    const nowIso = new Date().toISOString();
    db.prepare(`UPDATE users SET last_active_at = ? WHERE id = ?`).run(nowIso, userId);
    db.prepare(
      `INSERT INTO owner_activity (owner_key, last_seen_at)
       VALUES (?, ?)
       ON CONFLICT(owner_key) DO UPDATE SET last_seen_at = excluded.last_seen_at`
    ).run(`user:${userId}`, nowIso);
  },

  touchOwnerActivity(ownerKey: string): void {
    if (!/^(user|guest):[a-zA-Z0-9_-]{8,128}$/.test(ownerKey)) return;
    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO owner_activity (owner_key, last_seen_at)
       VALUES (?, ?)
       ON CONFLICT(owner_key) DO UPDATE SET last_seen_at = excluded.last_seen_at`
    ).run(ownerKey, nowIso);
  },

  createSession(userId: string, tokenHash: string, expiresAt: string): void {
    db.prepare(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(crypto.randomUUID(), userId, tokenHash, expiresAt, new Date().toISOString());
  },

  findSessionUser(tokenHash: string): PublicUser | null {
    const now = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT u.* FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.is_active = 1`
      )
      .get(tokenHash, now);
    return row ? toPublicUser(mapUser(row)) : null;
  },

  deleteSession(tokenHash: string): void {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
  },

  deleteAllUserSessions(userId: string): void {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  },

  updateUserPasswordHash(userId: string, passwordHash: string): void {
    db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(passwordHash, userId);
  },

  getUserDeviceLockState(userId: string): {
    boundDeviceHash: string | null;
    boundDeviceLabel: string | null;
    boundDeviceAt: string | null;
    deviceLockedByViolation: boolean;
    deviceBlockedAttempts: number;
  } | null {
    const row = db
      .prepare(
        `SELECT bound_device_hash, bound_device_label, bound_device_at,
                device_locked_by_violation, device_blocked_attempts
         FROM users WHERE id = ?`
      )
      .get(userId) as any;
    if (!row) return null;
    return {
      boundDeviceHash: row.bound_device_hash || null,
      boundDeviceLabel: row.bound_device_label || null,
      boundDeviceAt: row.bound_device_at || null,
      deviceLockedByViolation: Boolean(row.device_locked_by_violation),
      deviceBlockedAttempts: Number(row.device_blocked_attempts || 0),
    };
  },

  bindUserDevice(userId: string, deviceHash: string, deviceLabel: string): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users
       SET bound_device_hash = ?, bound_device_label = ?, bound_device_at = ?
       WHERE id = ?`
    ).run(deviceHash, deviceLabel.slice(0, 80), now, userId);
  },

  recordUserDeviceViolation(userId: string, blockedDeviceLabel: string): { attempts: number } {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE users
       SET device_locked_by_violation = 1,
           device_blocked_attempts = COALESCE(device_blocked_attempts, 0) + 1,
           last_blocked_device_at = ?,
           last_blocked_device_label = ?
       WHERE id = ?`
    ).run(now, blockedDeviceLabel.slice(0, 80), userId);
    const row = db
      .prepare(`SELECT device_blocked_attempts FROM users WHERE id = ?`)
      .get(userId) as { device_blocked_attempts: number } | undefined;
    return { attempts: Number(row?.device_blocked_attempts || 1) };
  },

  resetUserDeviceLock(userId: string): PublicUser | null {
    const tx = db.transaction(() => {
      const info = db
        .prepare(
          `UPDATE users
           SET bound_device_hash = NULL,
               bound_device_label = NULL,
               bound_device_at = NULL,
               device_locked_by_violation = 0,
               device_blocked_attempts = 0,
               last_blocked_device_at = NULL,
               last_blocked_device_label = NULL
           WHERE id = ?`
        )
        .run(userId);
      if (info.changes === 0) return null;
      db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
      const updated = this.findUserById(userId);
      return updated ? toPublicUser(updated) : null;
    });
    return tx();
  },

  createPasswordResetToken(params: {
    userId: string;
    email: string;
    codeHash: string;
    expiresAt: string;
  }): string {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const normalizedEmail = params.email.trim().toLowerCase();

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE password_reset_tokens
         SET used_at = ?
         WHERE user_id = ? AND used_at IS NULL`
      ).run(now, params.userId);

      db.prepare(
        `INSERT INTO password_reset_tokens (
           id, user_id, email, code_hash, attempts, expires_at, used_at, created_at
         ) VALUES (?, ?, ?, ?, 0, ?, NULL, ?)`
      ).run(id, params.userId, normalizedEmail, params.codeHash, params.expiresAt, now);
    });
    tx();
    return id;
  },

  verifyAndConsumePasswordResetToken(params: {
    email: string;
    codeHash: string;
    maxAttempts?: number;
  }):
    | { ok: true; user: UserRecord }
    | { ok: false; reason: 'invalid' | 'expired' | 'locked' } {
    const maxAttempts = params.maxAttempts ?? 5;
    const normalizedEmail = params.email.trim().toLowerCase();
    const nowIso = new Date().toISOString();

    const tx = db.transaction(
      ():
        | { ok: true; user: UserRecord }
        | { ok: false; reason: 'invalid' | 'expired' | 'locked' } => {
        const user = this.findUserByEmail(normalizedEmail);
        if (!user || !user.isActive) {
          return { ok: false, reason: 'invalid' };
        }

        const row = db
          .prepare(
            `SELECT * FROM password_reset_tokens
             WHERE user_id = ? AND used_at IS NULL
             ORDER BY created_at DESC
             LIMIT 1`
          )
          .get(user.id) as any;

        if (!row) {
          return { ok: false, reason: 'invalid' };
        }

        if (Date.parse(row.expires_at) <= Date.now()) {
          db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(
            nowIso,
            row.id
          );
          return { ok: false, reason: 'expired' };
        }

        if (Number(row.attempts || 0) >= maxAttempts) {
          db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(
            nowIso,
            row.id
          );
          return { ok: false, reason: 'locked' };
        }

        const expectedBuf = Buffer.from(String(row.code_hash || ''), 'hex');
        const providedBuf = Buffer.from(String(params.codeHash || ''), 'hex');
        const matches =
          expectedBuf.length > 0 &&
          expectedBuf.length === providedBuf.length &&
          crypto.timingSafeEqual(expectedBuf, providedBuf);

        if (!matches) {
          const nextAttempts = Number(row.attempts || 0) + 1;
          if (nextAttempts >= maxAttempts) {
            db.prepare(
              `UPDATE password_reset_tokens SET attempts = ?, used_at = ? WHERE id = ?`
            ).run(nextAttempts, nowIso, row.id);
            return { ok: false, reason: 'locked' };
          }
          db.prepare(`UPDATE password_reset_tokens SET attempts = ? WHERE id = ?`).run(
            nextAttempts,
            row.id
          );
          return { ok: false, reason: 'invalid' };
        }

        db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(nowIso, row.id);
        return { ok: true, user };
      }
    );

    return tx();
  },

  verifyPasswordResetOtpStep(params: {
    email: string;
    codeHash: string;
    verifiedTokenHash: string;
    maxAttempts?: number;
    verifiedTtlMinutes?: number;
  }):
    | { ok: true; user: UserRecord }
    | { ok: false; reason: 'invalid' | 'expired' | 'locked'; remainingAttempts?: number } {
    const maxAttempts = params.maxAttempts ?? 5;
    const verifiedTtlMinutes = params.verifiedTtlMinutes ?? 10;
    const normalizedEmail = params.email.trim().toLowerCase();
    const nowIso = new Date().toISOString();
    const verifiedExpiresAt = new Date(Date.now() + verifiedTtlMinutes * 60 * 1000).toISOString();

    const tx = db.transaction(
      ():
        | { ok: true; user: UserRecord }
        | { ok: false; reason: 'invalid' | 'expired' | 'locked'; remainingAttempts?: number } => {
        const user = this.findUserByEmail(normalizedEmail);
        if (!user || !user.isActive) {
          return { ok: false, reason: 'invalid' };
        }

        const row = db
          .prepare(
            `SELECT * FROM password_reset_tokens
             WHERE user_id = ? AND used_at IS NULL
             ORDER BY created_at DESC
             LIMIT 1`
          )
          .get(user.id) as any;

        if (!row || !row.code_hash) {
          return { ok: false, reason: 'invalid' };
        }

        if (Date.parse(row.expires_at) <= Date.now()) {
          db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(
            nowIso,
            row.id
          );
          return { ok: false, reason: 'expired' };
        }

        if (Number(row.attempts || 0) >= maxAttempts) {
          db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(
            nowIso,
            row.id
          );
          return { ok: false, reason: 'locked' };
        }

        const expectedBuf = Buffer.from(String(row.code_hash || ''), 'hex');
        const providedBuf = Buffer.from(String(params.codeHash || ''), 'hex');
        const matches =
          expectedBuf.length > 0 &&
          expectedBuf.length === providedBuf.length &&
          crypto.timingSafeEqual(expectedBuf, providedBuf);

        if (!matches) {
          const nextAttempts = Number(row.attempts || 0) + 1;
          if (nextAttempts >= maxAttempts) {
            db.prepare(
              `UPDATE password_reset_tokens SET attempts = ?, used_at = ? WHERE id = ?`
            ).run(nextAttempts, nowIso, row.id);
            return { ok: false, reason: 'locked', remainingAttempts: 0 };
          }
          db.prepare(`UPDATE password_reset_tokens SET attempts = ? WHERE id = ?`).run(
            nextAttempts,
            row.id
          );
          return { ok: false, reason: 'invalid', remainingAttempts: maxAttempts - nextAttempts };
        }

        // Consume the 6-digit OTP so it cannot be reused, and store the short-lived step-2 verification token
        db.prepare(
          `UPDATE password_reset_tokens
           SET code_hash = '', verified_token_hash = ?, verified_at = ?, verified_expires_at = ?
           WHERE id = ?`
        ).run(params.verifiedTokenHash, nowIso, verifiedExpiresAt, row.id);
        return { ok: true, user };
      }
    );

    return tx();
  },

  consumeVerifiedResetToken(params: {
    email: string;
    verifiedTokenHash: string;
  }):
    | { ok: true; user: UserRecord }
    | { ok: false; reason: 'invalid' | 'expired' } {
    const normalizedEmail = params.email.trim().toLowerCase();
    const nowIso = new Date().toISOString();

    const tx = db.transaction(
      ():
        | { ok: true; user: UserRecord }
        | { ok: false; reason: 'invalid' | 'expired' } => {
        const user = this.findUserByEmail(normalizedEmail);
        if (!user || !user.isActive) {
          return { ok: false, reason: 'invalid' };
        }

        const row = db
          .prepare(
            `SELECT * FROM password_reset_tokens
             WHERE user_id = ? AND used_at IS NULL AND verified_token_hash IS NOT NULL
             ORDER BY created_at DESC
             LIMIT 1`
          )
          .get(user.id) as any;

        if (!row) {
          return { ok: false, reason: 'invalid' };
        }

        if (!row.verified_expires_at || Date.parse(row.verified_expires_at) <= Date.now()) {
          db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(
            nowIso,
            row.id
          );
          return { ok: false, reason: 'expired' };
        }

        const expectedBuf = Buffer.from(String(row.verified_token_hash || ''), 'hex');
        const providedBuf = Buffer.from(String(params.verifiedTokenHash || ''), 'hex');
        const matches =
          expectedBuf.length > 0 &&
          expectedBuf.length === providedBuf.length &&
          crypto.timingSafeEqual(expectedBuf, providedBuf);

        if (!matches) {
          return { ok: false, reason: 'invalid' };
        }

        db.prepare(`UPDATE password_reset_tokens SET used_at = ? WHERE id = ?`).run(nowIso, row.id);
        return { ok: true, user };
      }
    );

    return tx();
  },

  getAdminRecoveryCodeStatus(): {
    hasLocalRecoveryKey: boolean;
    hasEnvRecoveryKey: boolean;
    updatedAt: string | null;
    updatedBy: string | null;
  } {
    const hashRow = db
      .prepare(`SELECT value, updated_at FROM system_settings WHERE key = 'admin_recovery_hash'`)
      .get() as { value?: string; updated_at?: string } | undefined;
    const metaRow = db
      .prepare(`SELECT value FROM system_settings WHERE key = 'admin_recovery_meta'`)
      .get() as { value?: string } | undefined;

    let updatedBy: string | null = null;
    let metaUpdatedAt: string | null = null;
    if (metaRow?.value) {
      try {
        const parsed = JSON.parse(metaRow.value) as { updatedBy?: string; updatedAt?: string };
        updatedBy = parsed.updatedBy || null;
        metaUpdatedAt = parsed.updatedAt || null;
      } catch {
        // Ignore invalid metadata JSON
      }
    }

    const hasEnvRecoveryKey = Boolean(
      process.env.ADMIN_RECOVERY_KEY && process.env.ADMIN_RECOVERY_KEY.trim().length >= 10
    );

    return {
      hasLocalRecoveryKey: Boolean(hashRow?.value && hashRow.value.includes(':')),
      hasEnvRecoveryKey,
      updatedAt: metaUpdatedAt || hashRow?.updated_at || null,
      updatedBy,
    };
  },

  setAdminRecoveryHash(recoveryHash: string, updatedBy: string): void {
    const now = new Date().toISOString();
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES ('admin_recovery_hash', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(recoveryHash, now);

      db.prepare(
        `INSERT INTO system_settings (key, value, updated_at)
         VALUES ('admin_recovery_meta', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(JSON.stringify({ updatedBy, updatedAt: now }), now);
    });
    tx();
  },

  getAdminRecoveryHash(): string | null {
    const row = db
      .prepare(`SELECT value FROM system_settings WHERE key = 'admin_recovery_hash'`)
      .get() as { value?: string } | undefined;
    return row?.value && row.value.includes(':') ? row.value : null;
  },

  getEmailDeliveryConfigDecrypted(): {
    mode: EmailDeliveryMode;
    gmailUser: string;
    gmailAppPassword: string;
    smtpHost: string;
    smtpPort: number;
    smtpSecure: boolean;
    smtpUser: string;
    smtpPass: string;
    fromEmail: string;
    resendApiKey: string;
    updatedBy: string | null;
    updatedAt: string | null;
  } {
    const row = db
      .prepare(`SELECT value, updated_at FROM system_settings WHERE key = 'email_delivery_config'`)
      .get() as { value?: string; updated_at?: string } | undefined;

    const empty = {
      mode: 'none' as EmailDeliveryMode,
      gmailUser: '',
      gmailAppPassword: '',
      smtpHost: '',
      smtpPort: 587,
      smtpSecure: false,
      smtpUser: '',
      smtpPass: '',
      fromEmail: '',
      resendApiKey: '',
      updatedBy: null as string | null,
      updatedAt: null as string | null,
    };

    if (!row?.value) return empty;
    try {
      const parsed = JSON.parse(row.value) as Record<string, unknown>;
      const mode: EmailDeliveryMode =
        parsed.mode === 'gmail' || parsed.mode === 'smtp' || parsed.mode === 'resend'
          ? parsed.mode
          : 'none';
      const rawPort = Number(parsed.smtpPort || 587);
      const smtpPort = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 587;
      return {
        mode,
        gmailUser: typeof parsed.gmailUser === 'string' ? parsed.gmailUser.trim() : '',
        gmailAppPassword:
          typeof parsed.gmailAppPasswordEnc === 'string'
            ? decryptSecret(parsed.gmailAppPasswordEnc).replace(/\s+/g, '')
            : '',
        smtpHost: typeof parsed.smtpHost === 'string' ? parsed.smtpHost.trim() : '',
        smtpPort,
        smtpSecure: Boolean(parsed.smtpSecure),
        smtpUser: typeof parsed.smtpUser === 'string' ? parsed.smtpUser.trim() : '',
        smtpPass:
          typeof parsed.smtpPassEnc === 'string' ? decryptSecret(parsed.smtpPassEnc) : '',
        fromEmail: typeof parsed.fromEmail === 'string' ? parsed.fromEmail.trim() : '',
        resendApiKey:
          typeof parsed.resendApiKeyEnc === 'string'
            ? decryptSecret(parsed.resendApiKeyEnc)
            : '',
        updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : null,
        updatedAt:
          typeof parsed.updatedAt === 'string' ? parsed.updatedAt : row.updated_at || null,
      };
    } catch {
      return empty;
    }
  },

  getEmailDeliveryPublicSummary(): EmailDeliveryPublicSummary {
    const dec = this.getEmailDeliveryConfigDecrypted();
    const hasSavedSecret =
      dec.mode === 'gmail'
        ? Boolean(dec.gmailAppPassword)
        : dec.mode === 'smtp'
          ? Boolean(dec.smtpPass)
          : dec.mode === 'resend'
            ? Boolean(dec.resendApiKey)
            : false;
    const configuredInDb =
      (dec.mode === 'gmail' && Boolean(dec.gmailUser && dec.gmailAppPassword)) ||
      (dec.mode === 'smtp' && Boolean(dec.smtpHost && dec.smtpUser && dec.smtpPass)) ||
      (dec.mode === 'resend' && Boolean(dec.resendApiKey));

    return {
      mode: dec.mode,
      configuredInDb,
      gmailUser: dec.gmailUser,
      smtpHost: dec.smtpHost,
      smtpPort: dec.smtpPort,
      smtpSecure: dec.smtpSecure,
      smtpUser: dec.smtpUser,
      fromEmail: dec.fromEmail,
      hasSavedSecret,
      updatedBy: dec.updatedBy,
      updatedAt: dec.updatedAt,
    };
  },

  setEmailDeliveryConfig(
    input: {
      mode: EmailDeliveryMode;
      gmailUser?: string;
      gmailAppPassword?: string;
      smtpHost?: string;
      smtpPort?: number;
      smtpSecure?: boolean;
      smtpUser?: string;
      smtpPass?: string;
      fromEmail?: string;
      resendApiKey?: string;
    },
    updatedBy: string
  ): EmailDeliveryPublicSummary {
    const existing = this.getEmailDeliveryConfigDecrypted();
    const now = new Date().toISOString();

    if (input.mode === 'none') {
      db.prepare(`DELETE FROM system_settings WHERE key = 'email_delivery_config'`).run();
      return this.getEmailDeliveryPublicSummary();
    }

    const nextGmailAppPassword =
      input.mode === 'gmail'
        ? (input.gmailAppPassword || '').replace(/\s+/g, '') ||
          (existing.mode === 'gmail' ? existing.gmailAppPassword : '')
        : '';
    const nextSmtpPass =
      input.mode === 'smtp'
        ? (input.smtpPass || '').trim() ||
          (existing.mode === 'smtp' ? existing.smtpPass : '')
        : '';
    const nextResendKey =
      input.mode === 'resend'
        ? (input.resendApiKey || '').trim() ||
          (existing.mode === 'resend' ? existing.resendApiKey : '')
        : '';

    const rawPort = Number(input.smtpPort ?? existing.smtpPort ?? 587);
    const smtpPort = Number.isFinite(rawPort) && rawPort >= 1 && rawPort <= 65535 ? rawPort : 587;

    const payload = {
      mode: input.mode,
      gmailUser: (input.gmailUser ?? existing.gmailUser ?? '').trim(),
      gmailAppPasswordEnc: nextGmailAppPassword ? encryptSecret(nextGmailAppPassword) : '',
      smtpHost: (input.smtpHost ?? existing.smtpHost ?? '').trim(),
      smtpPort,
      smtpSecure: input.smtpSecure ?? existing.smtpSecure ?? false,
      smtpUser: (input.smtpUser ?? existing.smtpUser ?? '').trim(),
      smtpPassEnc: nextSmtpPass ? encryptSecret(nextSmtpPass) : '',
      fromEmail: (input.fromEmail ?? '').trim(),
      resendApiKeyEnc: nextResendKey ? encryptSecret(nextResendKey) : '',
      updatedBy,
      updatedAt: now,
    };

    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('email_delivery_config', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(payload), now);

    return this.getEmailDeliveryPublicSummary();
  },

  // Conversations & Messages
  listConversations(ownerId: string, ownerType: OwnerType): ConversationRecord[] {
    const rows = db
      .prepare(
        `SELECT * FROM conversations
         WHERE owner_id = ? AND owner_type = ?
         ORDER BY updated_at DESC`
      )
      .all(ownerId, ownerType) as any[];
    return rows.map(mapConversationRow);
  },

  getConversationForOwner(
    conversationId: string,
    ownerId: string,
    ownerType: OwnerType
  ): ConversationRecord | null {
    const r = db
      .prepare(
        `SELECT * FROM conversations WHERE id = ? AND owner_id = ? AND owner_type = ?`
      )
      .get(conversationId, ownerId, ownerType) as any;
    return r ? mapConversationRow(r) : null;
  },

  getConversationById(conversationId: string): ConversationRecord | null {
    const r = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(conversationId) as any;
    return r ? mapConversationRow(r) : null;
  },

  setConversationSupportState(
    conversationId: string,
    supportState: SupportState,
    supportChannel?: SupportChannel
  ): ConversationRecord | null {
    const existing = this.getConversationById(conversationId);
    if (!existing) return null;
    const now = new Date().toISOString();
    const channel = supportChannel ?? existing.supportChannel;
    db.prepare(
      `UPDATE conversations SET support_state = ?, support_channel = ?, updated_at = ? WHERE id = ?`
    ).run(supportState, channel, now, conversationId);
    return this.getConversationById(conversationId);
  },

  createConversation(params: {
    ownerId: string;
    ownerType: OwnerType;
    title: string;
    model: string;
    supportChannel?: SupportChannel;
  }): ConversationRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const channel: SupportChannel = params.supportChannel || 'chat';
    db.prepare(
      `INSERT INTO conversations (id, owner_id, owner_type, title, model, support_state, support_channel, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'AI_ACTIVE', ?, ?, ?)`
    ).run(id, params.ownerId, params.ownerType, params.title, params.model, channel, now, now);

    return {
      id,
      ownerId: params.ownerId,
      ownerType: params.ownerType,
      title: params.title,
      model: params.model,
      supportState: 'AI_ACTIVE',
      supportChannel: channel,
      createdAt: now,
      updatedAt: now,
    };
  },

  updateConversation(
    conversationId: string,
    ownerId: string,
    ownerType: OwnerType,
    updates: { title?: string; model?: string }
  ): ConversationRecord | null {
    const existing = this.getConversationForOwner(conversationId, ownerId, ownerType);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextTitle = updates.title !== undefined ? updates.title.trim().slice(0, 140) : existing.title;
    const nextModel = updates.model !== undefined ? updates.model : existing.model;

    db.prepare(
      `UPDATE conversations SET title = ?, model = ?, updated_at = ?
       WHERE id = ? AND owner_id = ? AND owner_type = ?`
    ).run(nextTitle || existing.title, nextModel, now, conversationId, ownerId, ownerType);

    return this.getConversationForOwner(conversationId, ownerId, ownerType);
  },

  deleteConversation(conversationId: string, ownerId: string, ownerType: OwnerType): boolean {
    const tx = db.transaction(() => {
      const existing = db
        .prepare(`SELECT id FROM conversations WHERE id = ? AND owner_id = ? AND owner_type = ?`)
        .get(conversationId, ownerId, ownerType);
      if (!existing) return false;
      db.prepare(
        `UPDATE live_support_sessions SET conversation_id = NULL, ticket_id = NULL WHERE conversation_id = ?`
      ).run(conversationId);
      const result = db
        .prepare(`DELETE FROM conversations WHERE id = ? AND owner_id = ? AND owner_type = ?`)
        .run(conversationId, ownerId, ownerType);
      return result.changes > 0;
    });
    return tx();
  },

  clearConversationMessages(conversationId: string, ownerId: string, ownerType: OwnerType): boolean {
    const existing = this.getConversationForOwner(conversationId, ownerId, ownerType);
    if (!existing) return false;
    db.prepare(`DELETE FROM messages WHERE conversation_id = ?`).run(conversationId);
    db.prepare(`UPDATE conversations SET updated_at = ?, support_state = 'AI_ACTIVE' WHERE id = ?`).run(
      new Date().toISOString(),
      conversationId
    );
    return true;
  },

  listMessages(conversationId: string): MessageRecord[] {
    const rows = db
      .prepare(`SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`)
      .all(conversationId) as any[];
    return rows.map(mapMessageRow);
  },

  listRecentMessages(conversationId: string, limit = 24): MessageRecord[] {
    const rows = db
      .prepare(
        `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?`
      )
      .all(conversationId, limit) as any[];
    rows.reverse();
    return rows.map(mapMessageRow);
  },

  addMessage(params: {
    conversationId: string;
    role: MessageRole;
    senderType?: MessageSenderType;
    officerUserId?: string | null;
    officerName?: string | null;
    officerRole?: string | null;
    deliveryStatus?: 'sent' | 'failed';
    content: string;
    model?: string | null;
    status?: MessageStatus;
    attachments?: MessageAttachment[];
    sources?: GroundingSource[];
  }): MessageRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const status = params.status ?? 'complete';
    const senderType: MessageSenderType =
      params.senderType ?? (params.role === 'user' ? 'student' : 'ai');
    const deliveryStatus = params.deliveryStatus ?? 'sent';
    const attachmentsJson =
      params.attachments && params.attachments.length > 0 ? JSON.stringify(params.attachments) : null;
    const sourcesJson =
      params.sources && params.sources.length > 0 ? JSON.stringify(params.sources) : null;
    db.prepare(
      `INSERT INTO messages (
         id, conversation_id, role, sender_type, officer_user_id, officer_name, officer_role,
         delivery_status, content, model, status, attachments_json, sources_json, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.conversationId,
      params.role,
      senderType,
      params.officerUserId ?? null,
      params.officerName ?? null,
      params.officerRole ?? null,
      deliveryStatus,
      params.content,
      params.model ?? null,
      status,
      attachmentsJson,
      sourcesJson,
      now
    );

    db.prepare(`UPDATE conversations SET updated_at = ? WHERE id = ?`).run(
      now,
      params.conversationId
    );

    return {
      id,
      conversationId: params.conversationId,
      role: params.role,
      senderType,
      officerUserId: params.officerUserId ?? null,
      officerName: params.officerName ?? null,
      officerRole: params.officerRole ?? null,
      deliveryStatus,
      content: params.content,
      model: params.model ?? null,
      status,
      attachments: params.attachments && params.attachments.length > 0 ? params.attachments : undefined,
      sources: params.sources && params.sources.length > 0 ? params.sources : undefined,
      createdAt: now,
    };
  },

  deleteMessageById(messageId: string, conversationId: string): void {
    db.prepare(`DELETE FROM messages WHERE id = ? AND conversation_id = ?`).run(
      messageId,
      conversationId
    );
  },

  // Company Knowledge (with in-memory cache for fast chat response prep)
  listKnowledge(onlyVerified = false): KnowledgeEntry[] {
    if (onlyVerified && cachedVerifiedKnowledge) {
      return cachedVerifiedKnowledge;
    }

    const sql = onlyVerified
      ? `SELECT * FROM company_knowledge WHERE is_verified = 1 ORDER BY updated_at DESC`
      : `SELECT * FROM company_knowledge ORDER BY updated_at DESC`;
    const rows = db.prepare(sql).all() as any[];
    const entries = rows.map((r) => ({
      id: r.id,
      category: r.category,
      title: r.title,
      content: r.content,
      isVerified: Boolean(r.is_verified),
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    }));

    if (onlyVerified) {
      cachedVerifiedKnowledge = entries;
    }
    return entries;
  },

  createKnowledge(params: {
    category: string;
    title: string;
    content: string;
    isVerified: boolean;
    updatedBy: string;
  }): KnowledgeEntry {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO company_knowledge (id, category, title, content, is_verified, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.category.trim(),
      params.title.trim(),
      params.content.trim(),
      params.isVerified ? 1 : 0,
      params.updatedBy,
      now
    );

    invalidateKnowledgeCache();
    return {
      id,
      category: params.category.trim(),
      title: params.title.trim(),
      content: params.content.trim(),
      isVerified: params.isVerified,
      updatedBy: params.updatedBy,
      updatedAt: now,
    };
  },

  updateKnowledge(
    id: string,
    params: {
      category?: string;
      title?: string;
      content?: string;
      isVerified?: boolean;
      updatedBy: string;
    }
  ): KnowledgeEntry | null {
    const existing = db.prepare(`SELECT * FROM company_knowledge WHERE id = ?`).get(id) as any;
    if (!existing) return null;

    const now = new Date().toISOString();
    const category = params.category !== undefined ? params.category.trim() : existing.category;
    const title = params.title !== undefined ? params.title.trim() : existing.title;
    const content = params.content !== undefined ? params.content.trim() : existing.content;
    const isVerified =
      params.isVerified !== undefined ? (params.isVerified ? 1 : 0) : existing.is_verified;

    db.prepare(
      `UPDATE company_knowledge
       SET category = ?, title = ?, content = ?, is_verified = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`
    ).run(category, title, content, isVerified, params.updatedBy, now, id);

    invalidateKnowledgeCache();
    return {
      id,
      category,
      title,
      content,
      isVerified: Boolean(isVerified),
      updatedBy: params.updatedBy,
      updatedAt: now,
    };
  },

  deleteKnowledge(id: string): boolean {
    const res = db.prepare(`DELETE FROM company_knowledge WHERE id = ?`).run(id);
    invalidateKnowledgeCache();
    return res.changes > 0;
  },

  // Official Company & Creator Profile
  getCompanyProfile(): CompanyProfile {
    if (cachedCompanyProfile) return cachedCompanyProfile;
    const row = db
      .prepare(`SELECT * FROM company_profile WHERE id = 'official'`)
      .get() as any;
    if (!row) {
      cachedCompanyProfile = {
        companyName: 'Haidar Bhai 1 Digital Network',
        productName: 'Haidar Bhai 1 Digital Network AI Engine',
        companyDescription:
          'Haidar Bhai 1 Digital Network is an organization focused on digital services, practical technology skills training, automation workflows, and student learning support.',
        projectCreatorName: '',
        founderOrRepresentative: '',
        projectDevelopmentInfo:
          'Developed specifically for Haidar Bhai 1 Digital Network as its official conversational AI Assistant and Student Support System. Powered by Google Gemini AI technology.',
        contactPerson: 'Md. Haidar Ali',
        contactPhone: '01738138857',
        contactEmail: 'mdhaideralirangpur@gmail.com',
        contactAddress: 'Rangpur, Gangachara, Bangladesh',
        logoUrl: '',
        updatedBy: 'system-seed',
        updatedAt: new Date().toISOString(),
      };
      return cachedCompanyProfile;
    }
    cachedCompanyProfile = {
      companyName: row.company_name,
      productName: row.product_name,
      companyDescription: row.company_description,
      projectCreatorName: row.project_creator_name || '',
      founderOrRepresentative: row.founder_or_representative || '',
      projectDevelopmentInfo: row.project_development_info || '',
      contactPerson: row.contact_person || 'Md. Haidar Ali',
      contactPhone: row.contact_phone || '01738138857',
      contactEmail: row.contact_email || 'mdhaideralirangpur@gmail.com',
      contactAddress: row.contact_address || 'Rangpur, Gangachara, Bangladesh',
      logoUrl: row.logo_url || '',
      updatedBy: row.updated_by,
      updatedAt: row.updated_at,
    };
    return cachedCompanyProfile;
  },

  updateCompanyProfile(
    updates: Partial<Omit<CompanyProfile, 'updatedBy' | 'updatedAt'>>,
    updatedBy: string
  ): CompanyProfile {
    const current = this.getCompanyProfile();
    const now = new Date().toISOString();
    const next: CompanyProfile = {
      companyName:
        updates.companyName !== undefined && updates.companyName.trim()
          ? updates.companyName.trim()
          : current.companyName,
      productName:
        updates.productName !== undefined && updates.productName.trim()
          ? updates.productName.trim()
          : current.productName,
      companyDescription:
        updates.companyDescription !== undefined
          ? updates.companyDescription.trim()
          : current.companyDescription,
      projectCreatorName:
        updates.projectCreatorName !== undefined
          ? updates.projectCreatorName.trim()
          : current.projectCreatorName,
      founderOrRepresentative:
        updates.founderOrRepresentative !== undefined
          ? updates.founderOrRepresentative.trim()
          : current.founderOrRepresentative,
      projectDevelopmentInfo:
        updates.projectDevelopmentInfo !== undefined
          ? updates.projectDevelopmentInfo.trim()
          : current.projectDevelopmentInfo,
      contactPerson:
        updates.contactPerson !== undefined
          ? updates.contactPerson.trim()
          : current.contactPerson,
      contactPhone:
        updates.contactPhone !== undefined
          ? updates.contactPhone.trim()
          : current.contactPhone,
      contactEmail:
        updates.contactEmail !== undefined
          ? updates.contactEmail.trim()
          : current.contactEmail,
      contactAddress:
        updates.contactAddress !== undefined
          ? updates.contactAddress.trim()
          : current.contactAddress,
      logoUrl:
        updates.logoUrl !== undefined ? updates.logoUrl.trim() : current.logoUrl,
      updatedBy,
      updatedAt: now,
    };

    db.prepare(
      `INSERT INTO company_profile (
         id, company_name, product_name, company_description,
         project_creator_name, founder_or_representative, project_development_info,
         contact_person, contact_phone, contact_email, contact_address, logo_url,
         updated_by, updated_at
       ) VALUES ('official', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         company_name = excluded.company_name,
         product_name = excluded.product_name,
         company_description = excluded.company_description,
         project_creator_name = excluded.project_creator_name,
         founder_or_representative = excluded.founder_or_representative,
         project_development_info = excluded.project_development_info,
         contact_person = excluded.contact_person,
         contact_phone = excluded.contact_phone,
         contact_email = excluded.contact_email,
         contact_address = excluded.contact_address,
         logo_url = excluded.logo_url,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    ).run(
      next.companyName,
      next.productName,
      next.companyDescription,
      next.projectCreatorName,
      next.founderOrRepresentative,
      next.projectDevelopmentInfo,
      next.contactPerson,
      next.contactPhone,
      next.contactEmail,
      next.contactAddress,
      next.logoUrl,
      updatedBy,
      now
    );

    invalidateCompanyProfileCache();
    return this.getCompanyProfile();
  },

  // Official Company Courses
  listCourses(onlyApproved = false): CourseRecord[] {
    if (onlyApproved && cachedApprovedCourses) {
      return cachedApprovedCourses;
    }
    const sql = onlyApproved
      ? `SELECT * FROM courses WHERE is_approved = 1 ORDER BY sort_order ASC, name ASC`
      : `SELECT * FROM courses ORDER BY sort_order ASC, name ASC`;
    const rows = db.prepare(sql).all() as any[];
    const mapped: CourseRecord[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      sortOrder: r.sort_order,
      introduction: r.introduction,
      whatStudentsLearn: r.what_students_learn,
      initialTopics: r.initial_topics,
      detailedSyllabus: r.detailed_syllabus,
      practicalProjects: r.practical_projects,
      softwareAndTools: r.software_and_tools,
      beginnerRequirements: r.beginner_requirements,
      learningOutcomes: r.learning_outcomes,
      classStructure: r.class_structure,
      studentSupport: r.student_support,
      faqs: r.faqs,
      duration: r.duration,
      fee: r.fee,
      certificateInfo: r.certificate_info,
      admissionRequirements: r.admission_requirements,
      classSchedule: r.class_schedule,
      isApproved: Boolean(r.is_approved),
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    }));
    if (onlyApproved) {
      cachedApprovedCourses = mapped;
    }
    return mapped;
  },

  getCourseById(id: string): CourseRecord | null {
    const r = db.prepare(`SELECT * FROM courses WHERE id = ?`).get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      sortOrder: r.sort_order,
      introduction: r.introduction,
      whatStudentsLearn: r.what_students_learn,
      initialTopics: r.initial_topics,
      detailedSyllabus: r.detailed_syllabus,
      practicalProjects: r.practical_projects,
      softwareAndTools: r.software_and_tools,
      beginnerRequirements: r.beginner_requirements,
      learningOutcomes: r.learning_outcomes,
      classStructure: r.class_structure,
      studentSupport: r.student_support,
      faqs: r.faqs,
      duration: r.duration,
      fee: r.fee,
      certificateInfo: r.certificate_info,
      admissionRequirements: r.admission_requirements,
      classSchedule: r.class_schedule,
      isApproved: Boolean(r.is_approved),
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    };
  },

  createCourse(
    input: Partial<Omit<CourseRecord, 'id' | 'updatedBy' | 'updatedAt'>> & { name: string },
    updatedBy: string
  ): CourseRecord {
    const slugBase = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const id = slugBase
      ? this.getCourseById(slugBase)
        ? `${slugBase}-${crypto.randomUUID().slice(0, 6)}`
        : slugBase
      : crypto.randomUUID();
    const now = new Date().toISOString();
    const norm = (v: string | undefined, fallback = 'Not yet configured') =>
      v && v.trim() ? v.trim() : fallback;

    const maxOrderRow = db
      .prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM courses`)
      .get() as { m: number };
    const sortOrder = typeof input.sortOrder === 'number' ? input.sortOrder : maxOrderRow.m + 1;

    db.prepare(
      `INSERT INTO courses (
         id, name, sort_order, introduction, what_students_learn, initial_topics,
         detailed_syllabus, practical_projects, software_and_tools, beginner_requirements,
         learning_outcomes, class_structure, student_support, faqs,
         duration, fee, certificate_info, admission_requirements, class_schedule,
         is_approved, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.name.trim(),
      sortOrder,
      norm(input.introduction),
      norm(input.whatStudentsLearn),
      norm(input.initialTopics),
      norm(input.detailedSyllabus),
      norm(input.practicalProjects),
      norm(input.softwareAndTools),
      norm(input.beginnerRequirements),
      norm(input.learningOutcomes),
      norm(input.classStructure),
      norm(input.studentSupport),
      norm(input.faqs),
      norm(input.duration),
      norm(input.fee),
      norm(input.certificateInfo),
      norm(input.admissionRequirements),
      norm(input.classSchedule),
      input.isApproved !== false ? 1 : 0,
      updatedBy,
      now
    );

    invalidateCoursesCache();
    return this.getCourseById(id)!;
  },

  updateCourse(
    id: string,
    updates: Partial<Omit<CourseRecord, 'id' | 'updatedBy' | 'updatedAt'>>,
    updatedBy: string
  ): CourseRecord | null {
    const existing = this.getCourseById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const pick = (val: string | undefined, prev: string) =>
      val !== undefined ? (val.trim() || 'Not yet configured') : prev;

    db.prepare(
      `UPDATE courses SET
         name = ?,
         sort_order = ?,
         introduction = ?,
         what_students_learn = ?,
         initial_topics = ?,
         detailed_syllabus = ?,
         practical_projects = ?,
         software_and_tools = ?,
         beginner_requirements = ?,
         learning_outcomes = ?,
         class_structure = ?,
         student_support = ?,
         faqs = ?,
         duration = ?,
         fee = ?,
         certificate_info = ?,
         admission_requirements = ?,
         class_schedule = ?,
         is_approved = ?,
         updated_by = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      updates.name !== undefined && updates.name.trim() ? updates.name.trim() : existing.name,
      typeof updates.sortOrder === 'number' ? updates.sortOrder : existing.sortOrder,
      pick(updates.introduction, existing.introduction),
      pick(updates.whatStudentsLearn, existing.whatStudentsLearn),
      pick(updates.initialTopics, existing.initialTopics),
      pick(updates.detailedSyllabus, existing.detailedSyllabus),
      pick(updates.practicalProjects, existing.practicalProjects),
      pick(updates.softwareAndTools, existing.softwareAndTools),
      pick(updates.beginnerRequirements, existing.beginnerRequirements),
      pick(updates.learningOutcomes, existing.learningOutcomes),
      pick(updates.classStructure, existing.classStructure),
      pick(updates.studentSupport, existing.studentSupport),
      pick(updates.faqs, existing.faqs),
      pick(updates.duration, existing.duration),
      pick(updates.fee, existing.fee),
      pick(updates.certificateInfo, existing.certificateInfo),
      pick(updates.admissionRequirements, existing.admissionRequirements),
      pick(updates.classSchedule, existing.classSchedule),
      updates.isApproved !== undefined ? (updates.isApproved ? 1 : 0) : existing.isApproved ? 1 : 0,
      updatedBy,
      now,
      id
    );

    invalidateCoursesCache();
    return this.getCourseById(id);
  },

  deleteCourse(id: string): boolean {
    const res = db.prepare(`DELETE FROM courses WHERE id = ?`).run(id);
    invalidateCoursesCache();
    return res.changes > 0;
  },

  // System Settings (cached in memory for near-zero latency)
  getSystemSettings(): SystemSettings {
    if (cachedSettings) return cachedSettings;

    const rows = db.prepare(`SELECT key, value, updated_at FROM system_settings`).all() as {
      key: string;
      value: string;
      updated_at: string;
    }[];
    const map = new Map(rows.map((r) => [r.key, r]));

    let featureSettings = { ...DEFAULT_FEATURE_SETTINGS };
    try {
      const parsed = JSON.parse(map.get('feature_settings')?.value || '{}');
      featureSettings = { ...DEFAULT_FEATURE_SETTINGS, ...parsed };
    } catch {
      featureSettings = { ...DEFAULT_FEATURE_SETTINGS };
    }

    const latestUpdated = rows.reduce(
      (acc, cur) => (cur.updated_at > acc ? cur.updated_at : acc),
      new Date(0).toISOString()
    );

    const rawVoiceLang = map.get('default_voice_language')?.value;
    const defaultVoiceLanguage: VoiceLanguagePreference =
      rawVoiceLang === 'en' || rawVoiceLang === 'auto' || rawVoiceLang === 'bn'
        ? rawVoiceLang
        : 'bn';

    cachedSettings = {
      systemInstructions: map.get('system_instructions')?.value || DEFAULT_SYSTEM_INSTRUCTIONS,
      defaultModel: map.get('default_model')?.value || 'gemini-4-hydrogen',
      defaultVoiceLanguage,
      maxRequestsPerMinute: Number(map.get('max_requests_per_minute')?.value || '30'),
      dailyImageLimit: Number(map.get('daily_image_limit')?.value || '2'),
      featureSettings,
      updatedAt: latestUpdated,
    };
    return cachedSettings;
  },

  updateSystemSettings(updates: Partial<SystemSettings>): SystemSettings {
    const current = this.getSystemSettings();
    const now = new Date().toISOString();
    const upsert = db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    );

    if (updates.systemInstructions !== undefined) {
      upsert.run('system_instructions', updates.systemInstructions.trim(), now);
    }
    if (updates.defaultModel !== undefined) {
      upsert.run('default_model', updates.defaultModel, now);
    }
    if (
      updates.defaultVoiceLanguage === 'bn' ||
      updates.defaultVoiceLanguage === 'en' ||
      updates.defaultVoiceLanguage === 'auto'
    ) {
      upsert.run('default_voice_language', updates.defaultVoiceLanguage, now);
    }
    if (updates.maxRequestsPerMinute !== undefined) {
      const clamped = Math.max(5, Math.min(240, Math.round(updates.maxRequestsPerMinute)));
      upsert.run('max_requests_per_minute', String(clamped), now);
    }
    if (updates.dailyImageLimit !== undefined) {
      const clamped = Math.max(0, Math.min(50, Math.round(updates.dailyImageLimit)));
      upsert.run('daily_image_limit', String(clamped), now);
    }
    if (updates.featureSettings !== undefined) {
      const merged = { ...current.featureSettings, ...updates.featureSettings };
      upsert.run('feature_settings', JSON.stringify(merged), now);
    }

    invalidateSettingsCache();
    return this.getSystemSettings();
  },

  // Daily Image Quota (Server-Enforced)
  getDailyImageUsage(subjectId: string, usageDate: string): number {
    const row = db
      .prepare(`SELECT count FROM daily_image_usage WHERE subject_id = ? AND usage_date = ?`)
      .get(subjectId, usageDate) as { count: number } | undefined;
    return row ? row.count : 0;
  },

  incrementDailyImageUsage(subjectId: string, usageDate: string, maxLimit: number): {
    allowed: boolean;
    newCount: number;
  } {
    const tx = db.transaction(() => {
      const existing = db
        .prepare(`SELECT id, count FROM daily_image_usage WHERE subject_id = ? AND usage_date = ?`)
        .get(subjectId, usageDate) as { id: string; count: number } | undefined;

      const currentCount = existing ? existing.count : 0;
      if (currentCount >= maxLimit) {
        return { allowed: false, newCount: currentCount };
      }

      const now = new Date().toISOString();
      if (existing) {
        db.prepare(`UPDATE daily_image_usage SET count = count + 1, updated_at = ? WHERE id = ?`).run(
          now,
          existing.id
        );
      } else {
        db.prepare(
          `INSERT INTO daily_image_usage (id, subject_id, usage_date, count, updated_at)
           VALUES (?, ?, ?, 1, ?)`
        ).run(crypto.randomUUID(), subjectId, usageDate, now);
      }

      return { allowed: true, newCount: currentCount + 1 };
    });

    return tx();
  },

  decrementDailyImageUsage(subjectId: string, usageDate: string): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE daily_image_usage
       SET count = CASE WHEN count > 0 THEN count - 1 ELSE 0 END,
           updated_at = ?
       WHERE subject_id = ? AND usage_date = ?`
    ).run(now, subjectId, usageDate);
  },

  // Expandable Software, ZIP Packages, PDFs & Organization Tools
  listSoftwareResources(onlyApproved = false): SoftwareResourceRecord[] {
    if (onlyApproved && cachedApprovedResources) {
      return cachedApprovedResources;
    }
    const sql = onlyApproved
      ? `SELECT * FROM software_resources WHERE is_approved = 1 ORDER BY sort_order ASC, name ASC`
      : `SELECT * FROM software_resources ORDER BY sort_order ASC, name ASC`;
    const rows = db.prepare(sql).all() as any[];
    const mapped: SoftwareResourceRecord[] = rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category as SoftwareResourceCategory,
      sortOrder: r.sort_order,
      purpose: r.purpose,
      instructions: r.instructions,
      supportedEnvironment: r.supported_environment,
      outputLocation: r.output_location,
      troubleshooting: r.troubleshooting,
      fileStructure: r.file_structure,
      documentationRef: r.documentation_ref,
      isApproved: Boolean(r.is_approved),
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    }));
    if (onlyApproved) {
      cachedApprovedResources = mapped;
    }
    return mapped;
  },

  getSoftwareResourceById(id: string): SoftwareResourceRecord | null {
    const r = db.prepare(`SELECT * FROM software_resources WHERE id = ?`).get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      name: r.name,
      category: r.category as SoftwareResourceCategory,
      sortOrder: r.sort_order,
      purpose: r.purpose,
      instructions: r.instructions,
      supportedEnvironment: r.supported_environment,
      outputLocation: r.output_location,
      troubleshooting: r.troubleshooting,
      fileStructure: r.file_structure,
      documentationRef: r.documentation_ref,
      isApproved: Boolean(r.is_approved),
      updatedBy: r.updated_by,
      updatedAt: r.updated_at,
    };
  },

  createSoftwareResource(
    input: Partial<Omit<SoftwareResourceRecord, 'id' | 'updatedBy' | 'updatedAt'>> & {
      name: string;
      purpose: string;
    },
    updatedBy: string
  ): SoftwareResourceRecord {
    const slugBase = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const id = slugBase
      ? this.getSoftwareResourceById(slugBase)
        ? `${slugBase}-${crypto.randomUUID().slice(0, 6)}`
        : slugBase
      : crypto.randomUUID();
    const now = new Date().toISOString();
    const norm = (v: string | undefined, fallback = 'Not yet configured') =>
      v && v.trim() ? v.trim() : fallback;

    const maxOrderRow = db
      .prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM software_resources`)
      .get() as { m: number };
    const sortOrder = typeof input.sortOrder === 'number' ? input.sortOrder : maxOrderRow.m + 1;

    db.prepare(
      `INSERT INTO software_resources (
         id, name, category, sort_order, purpose, instructions,
         supported_environment, output_location, troubleshooting,
         file_structure, documentation_ref, is_approved, updated_by, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.name.trim(),
      input.category || 'organization_tool',
      sortOrder,
      input.purpose.trim(),
      norm(input.instructions),
      norm(input.supportedEnvironment),
      norm(input.outputLocation),
      norm(input.troubleshooting),
      norm(input.fileStructure),
      norm(input.documentationRef, ''),
      input.isApproved !== false ? 1 : 0,
      updatedBy,
      now
    );

    invalidateResourcesCache();
    return this.getSoftwareResourceById(id)!;
  },

  updateSoftwareResource(
    id: string,
    updates: Partial<Omit<SoftwareResourceRecord, 'id' | 'updatedBy' | 'updatedAt'>>,
    updatedBy: string
  ): SoftwareResourceRecord | null {
    const existing = this.getSoftwareResourceById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const pick = (val: string | undefined, prev: string, allowEmpty = false) =>
      val !== undefined ? (val.trim() || (allowEmpty ? '' : 'Not yet configured')) : prev;

    db.prepare(
      `UPDATE software_resources SET
         name = ?,
         category = ?,
         sort_order = ?,
         purpose = ?,
         instructions = ?,
         supported_environment = ?,
         output_location = ?,
         troubleshooting = ?,
         file_structure = ?,
         documentation_ref = ?,
         is_approved = ?,
         updated_by = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      updates.name !== undefined && updates.name.trim() ? updates.name.trim() : existing.name,
      updates.category || existing.category,
      typeof updates.sortOrder === 'number' ? updates.sortOrder : existing.sortOrder,
      pick(updates.purpose, existing.purpose),
      pick(updates.instructions, existing.instructions),
      pick(updates.supportedEnvironment, existing.supportedEnvironment),
      pick(updates.outputLocation, existing.outputLocation),
      pick(updates.troubleshooting, existing.troubleshooting),
      pick(updates.fileStructure, existing.fileStructure),
      pick(updates.documentationRef, existing.documentationRef, true),
      updates.isApproved !== undefined ? (updates.isApproved ? 1 : 0) : existing.isApproved ? 1 : 0,
      updatedBy,
      now,
      id
    );

    invalidateResourcesCache();
    return this.getSoftwareResourceById(id);
  },

  deleteSoftwareResource(id: string): boolean {
    const res = db.prepare(`DELETE FROM software_resources WHERE id = ?`).run(id);
    invalidateResourcesCache();
    return res.changes > 0;
  },

  // Student Support Queue, Escalation & Audit Logs
  resolveStudentDisplayLabel(ownerId: string, ownerType: OwnerType): string {
    if (ownerType === 'user') {
      const user = this.findUserById(ownerId);
      if (user?.name?.trim()) return user.name.trim();
      if (user?.email) return user.email.split('@')[0];
      return `Registered Student`;
    }
    const shortHash = ownerId.replace(/[^a-zA-Z0-9]/g, '').slice(-4).toUpperCase() || '0000';
    return `Guest Student #${shortHash}`;
  },

  upsertEscalationTicket(params: {
    conversationId: string;
    channel: SupportChannel;
    priority: SupportPriority;
    requestType?: string;
    reasonCode?: string;
    lastStudentMessageId?: string | null;
    notificationStatus?: 'published' | 'acknowledged';
    escalationReasonBn: string;
    summaryProblemBn: string;
    summaryAiTriedBn: string;
    summaryNeededBn: string;
    summaryNextStepBn: string;
    suggestedReply: string;
    needsScreenshot: boolean;
    hasScreenshot: boolean;
    latestScreenshotDataUrl?: string | null;
    latestStudentMessage: string;
  }): SupportTicketRecord {
    const tx = db.transaction(() => {
      const conv = this.getConversationById(params.conversationId);
      if (!conv) {
        throw new Error('Conversation not found for escalation.');
      }

      const now = new Date().toISOString();
      const studentLabel = this.resolveStudentDisplayLabel(conv.ownerId, conv.ownerType);
      const nextQueueStatus: SupportQueueStatus = params.needsScreenshot
        ? 'waiting_screenshot'
        : 'new';
      const requestType = params.requestType || 'human_support_request';
      const reasonCode = params.reasonCode || 'student_requested_officer';
      const notificationStatus = params.notificationStatus || 'published';

      const existing = db
        .prepare(`SELECT * FROM support_tickets WHERE conversation_id = ?`)
        .get(params.conversationId) as any;

      db.prepare(
        `UPDATE conversations SET support_state = 'WAITING_FOR_HUMAN', support_channel = ?, updated_at = ? WHERE id = ?`
      ).run(params.channel, now, params.conversationId);

      if (existing) {
        const mergedPriority: SupportPriority =
          existing.priority === 'urgent' || params.priority === 'urgent'
            ? 'urgent'
            : params.priority;
        db.prepare(
          `UPDATE support_tickets SET
             student_label = ?,
             conversation_title = ?,
             channel = ?,
             support_state = 'WAITING_FOR_HUMAN',
             queue_status = CASE
               WHEN queue_status = 'in_progress' THEN 'waiting_reply'
               WHEN queue_status = 'waiting_reply' THEN 'waiting_reply'
               ELSE ?
             END,
             priority = ?,
             request_type = ?,
             reason_code = ?,
             last_student_message_id = COALESCE(?, last_student_message_id),
             notification_status = ?,
             escalation_reason_bn = ?,
             summary_problem_bn = ?,
             summary_ai_tried_bn = ?,
             summary_needed_bn = ?,
             summary_next_step_bn = ?,
             suggested_reply = ?,
             needs_screenshot = ?,
             has_screenshot = CASE WHEN ? = 1 THEN 1 ELSE has_screenshot END,
             latest_screenshot_data_url = COALESCE(?, latest_screenshot_data_url),
             latest_student_message = ?,
             unread_student_messages = unread_student_messages + 1,
             last_student_message_at = ?,
             resolved_at = NULL,
             updated_at = ?
           WHERE conversation_id = ?`
        ).run(
          studentLabel,
          conv.title,
          params.channel,
          nextQueueStatus,
          mergedPriority,
          requestType,
          reasonCode,
          params.lastStudentMessageId ?? null,
          notificationStatus,
          params.escalationReasonBn,
          params.summaryProblemBn,
          params.summaryAiTriedBn,
          params.summaryNeededBn,
          params.summaryNextStepBn,
          params.suggestedReply,
          params.needsScreenshot ? 1 : 0,
          params.hasScreenshot ? 1 : 0,
          params.latestScreenshotDataUrl ?? null,
          params.latestStudentMessage,
          now,
          now,
          params.conversationId
        );
      } else {
        const ticketId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO support_tickets (
             id, conversation_id, owner_id, owner_type, student_label, conversation_title,
             channel, support_state, queue_status, priority, request_type, reason_code,
             last_student_message_id, notification_status, escalation_reason_bn,
             summary_problem_bn, summary_ai_tried_bn, summary_needed_bn, summary_next_step_bn,
             suggested_reply, draft_reply, needs_screenshot, has_screenshot, latest_screenshot_data_url,
             latest_student_message, unread_student_messages, escalated_at, last_student_message_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'WAITING_FOR_HUMAN', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, 1, ?, ?, ?)`
        ).run(
          ticketId,
          params.conversationId,
          conv.ownerId,
          conv.ownerType,
          studentLabel,
          conv.title,
          params.channel,
          nextQueueStatus,
          params.priority,
          requestType,
          reasonCode,
          params.lastStudentMessageId ?? null,
          notificationStatus,
          params.escalationReasonBn,
          params.summaryProblemBn,
          params.summaryAiTriedBn,
          params.summaryNeededBn,
          params.summaryNextStepBn,
          params.suggestedReply,
          params.needsScreenshot ? 1 : 0,
          params.hasScreenshot ? 1 : 0,
          params.latestScreenshotDataUrl ?? null,
          params.latestStudentMessage,
          now,
          now,
          now
        );
      }

      const row = db
        .prepare(`SELECT * FROM support_tickets WHERE conversation_id = ?`)
        .get(params.conversationId);
      return mapSupportTicketRow(row);
    });

    return tx();
  },

  recordPausedStudentMessage(params: {
    conversationId: string;
    latestStudentMessage: string;
    hasScreenshot: boolean;
    latestScreenshotDataUrl?: string | null;
  }): SupportTicketRecord | null {
    const existing = db
      .prepare(`SELECT * FROM support_tickets WHERE conversation_id = ?`)
      .get(params.conversationId) as any;
    if (!existing) {
      const conv = this.getConversationById(params.conversationId);
      if (!conv) return null;
      return this.upsertEscalationTicket({
        conversationId: params.conversationId,
        channel: conv.supportChannel || 'chat',
        priority: 'normal',
        requestType: 'human_support_request',
        reasonCode: 'student_follow_up',
        notificationStatus: 'published',
        escalationReasonBn: 'চলমান সাপোর্ট কথোপকথনে শিক্ষার্থী নতুন বার্তা পাঠিয়েছেন।',
        summaryProblemBn: params.latestStudentMessage || 'শিক্ষার্থী নতুন সাপোর্ট বার্তা পাঠিয়েছেন।',
        summaryAiTriedBn: 'শিক্ষার্থী সরাসরি সাপোর্ট টিমের সাথে যুক্ত আছেন।',
        summaryNeededBn: 'সাপোর্ট অফিসারের উত্তর প্রয়োজন।',
        summaryNextStepBn: 'শিক্ষার্থীর নতুন বার্তা দেখে সহজ ভাষায় উত্তর দিন।',
        suggestedReply: '',
        needsScreenshot: false,
        hasScreenshot: params.hasScreenshot,
        latestScreenshotDataUrl: params.latestScreenshotDataUrl ?? null,
        latestStudentMessage: params.latestStudentMessage,
      });
    }

    const now = new Date().toISOString();
    const conv = this.getConversationById(params.conversationId);
    const nextStatus: SupportQueueStatus =
      existing.queue_status === 'resolved' ? 'waiting_reply' : 'waiting_reply';

    db.prepare(
      `UPDATE support_tickets SET
         conversation_title = COALESCE(?, conversation_title),
         queue_status = ?,
         needs_screenshot = CASE WHEN ? = 1 THEN 0 ELSE needs_screenshot END,
         has_screenshot = CASE WHEN ? = 1 THEN 1 ELSE has_screenshot END,
         latest_screenshot_data_url = COALESCE(?, latest_screenshot_data_url),
         latest_student_message = ?,
         unread_student_messages = unread_student_messages + 1,
         last_student_message_at = ?,
         updated_at = ?
       WHERE conversation_id = ?`
    ).run(
      conv?.title || null,
      nextStatus,
      params.hasScreenshot ? 1 : 0,
      params.hasScreenshot ? 1 : 0,
      params.latestScreenshotDataUrl ?? null,
      params.latestStudentMessage,
      now,
      now,
      params.conversationId
    );

    const updated = db
      .prepare(`SELECT * FROM support_tickets WHERE conversation_id = ?`)
      .get(params.conversationId);
    return updated ? mapSupportTicketRow(updated) : null;
  },

  syncLiveSessionSupportTicket(params: {
    sessionId: string;
    conversationId?: string | null;
    ticketId?: string | null;
    studentOwnerType: OwnerType;
    studentOwnerId: string;
    issueSummary?: string;
    latestStudentMessage: string;
    hasScreenshot?: boolean;
    latestScreenshotDataUrl?: string | null;
    channel?: SupportChannel;
    reasonCode?: string;
    priority?: SupportPriority;
    escalationReasonBn?: string;
    incrementUnread?: boolean;
  }): { conversationId: string; ticket: SupportTicketRecord } {
    const tx = db.transaction(() => {
      const now = new Date().toISOString();
      const sessRow = db
        .prepare(`SELECT id, conversation_id, ticket_id, issue_summary FROM live_support_sessions WHERE id = ?`)
        .get(params.sessionId) as
        | { id: string; conversation_id: string | null; ticket_id: string | null; issue_summary: string }
        | undefined;

      let targetConversationId: string | null = null;

      // 1. Reuse already-linked ticket's conversation if present on the session
      const linkedTicketId = sessRow?.ticket_id || params.ticketId || null;
      if (linkedTicketId) {
        const ticketRow = db
          .prepare(`SELECT conversation_id FROM support_tickets WHERE id = ?`)
          .get(linkedTicketId) as { conversation_id: string } | undefined;
        if (ticketRow?.conversation_id && this.getConversationById(ticketRow.conversation_id)) {
          targetConversationId = ticketRow.conversation_id;
        }
      }

      // 2. Otherwise check session/requested conversationId (create fresh one if previous ticket was already resolved)
      if (!targetConversationId) {
        const candidateConvId = sessRow?.conversation_id || params.conversationId || null;
        if (candidateConvId) {
          const conv = this.getConversationForOwner(
            candidateConvId,
            params.studentOwnerId,
            params.studentOwnerType
          );
          if (conv) {
            const existingTicket = this.getSupportTicketByConversationId(conv.id);
            if (!existingTicket || existingTicket.queueStatus !== 'resolved' || sessRow?.ticket_id) {
              targetConversationId = conv.id;
            }
          }
        }
      }

      // 3. Create a dedicated conversation if this live session has none yet
      const cleanPreview = params.latestStudentMessage.trim();
      const cleanIssue = (params.issueSummary || sessRow?.issue_summary || '').trim();
      const derivedTitle =
        (cleanPreview && cleanPreview !== 'Live Student Support Request'
          ? cleanPreview
          : cleanIssue && cleanIssue !== 'Live Student Support Request'
            ? cleanIssue
            : 'Live Student Support Request'
        ).slice(0, 80);

      if (!targetConversationId) {
        const settings = this.getSystemSettings();
        const createdConv = this.createConversation({
          ownerId: params.studentOwnerId,
          ownerType: params.studentOwnerType,
          title: derivedTitle,
          model: settings.defaultModel,
          supportChannel: params.channel || 'chat',
        });
        targetConversationId = createdConv.id;
      }

      const existingTicket = this.getSupportTicketByConversationId(targetConversationId);
      const studentLabel = this.resolveStudentDisplayLabel(
        params.studentOwnerId,
        params.studentOwnerType
      );
      const hasShot = Boolean(params.hasScreenshot);
      const nextPriority: SupportPriority =
        existingTicket?.priority === 'urgent' || params.priority === 'urgent'
          ? 'urgent'
          : params.priority || existingTicket?.priority || 'normal';

      if (existingTicket) {
        const nextQueueStatus: SupportQueueStatus =
          existingTicket.queueStatus === 'in_progress'
            ? 'in_progress'
            : existingTicket.queueStatus === 'resolved'
              ? 'new'
              : existingTicket.queueStatus === 'waiting_screenshot' && hasShot
                ? 'waiting_reply'
                : existingTicket.queueStatus;
        const nextSupportState =
          existingTicket.supportState === 'HUMAN_ACTIVE' ? 'HUMAN_ACTIVE' : 'WAITING_FOR_HUMAN';

        db.prepare(
          `UPDATE support_tickets SET
             student_label = ?,
             conversation_title = CASE
               WHEN conversation_title IN ('New Chat', 'New Conversation', 'Live Student Support Request', '')
               THEN ?
               ELSE conversation_title
             END,
             support_state = ?,
             queue_status = ?,
             priority = ?,
             needs_screenshot = CASE WHEN ? = 1 THEN 0 ELSE needs_screenshot END,
             has_screenshot = CASE WHEN ? = 1 THEN 1 ELSE has_screenshot END,
             latest_screenshot_data_url = COALESCE(?, latest_screenshot_data_url),
             latest_student_message = ?,
             unread_student_messages = unread_student_messages + ?,
             last_student_message_at = ?,
             resolved_at = NULL,
             updated_at = ?
           WHERE conversation_id = ?`
        ).run(
          studentLabel,
          derivedTitle,
          nextSupportState,
          nextQueueStatus,
          nextPriority,
          hasShot ? 1 : 0,
          hasShot ? 1 : 0,
          params.latestScreenshotDataUrl ?? null,
          cleanPreview || existingTicket.latestStudentMessage || derivedTitle,
          params.incrementUnread === false ? 0 : 1,
          now,
          now,
          targetConversationId
        );

        db.prepare(
          `UPDATE conversations SET support_state = ?, updated_at = ? WHERE id = ?`
        ).run(nextSupportState, now, targetConversationId);
      } else {
        const ticket = this.upsertEscalationTicket({
          conversationId: targetConversationId,
          channel: params.channel || 'chat',
          priority: nextPriority,
          requestType: 'live_support_request',
          reasonCode: params.reasonCode || 'student_live_support',
          notificationStatus: 'published',
          escalationReasonBn:
            params.escalationReasonBn || 'শিক্ষার্থী Live Support ড্যাশবোর্ড থেকে সরাসরি সহায়তার অনুরোধ পাঠিয়েছেন।',
          summaryProblemBn: cleanPreview || derivedTitle,
          summaryAiTriedBn: 'শিক্ষার্থী সরাসরি Live Support চ্যানেল ব্যবহার করেছেন।',
          summaryNeededBn: 'সাপোর্ট অফিসারের সরাসরি উত্তর বা সহায়তা প্রয়োজন।',
          summaryNextStepBn: 'টিকিটটি নির্বাচন করে শিক্ষার্থীর বার্তা/ফাইল দেখুন ও উত্তর দিন।',
          suggestedReply: '',
          needsScreenshot: false,
          hasScreenshot: hasShot,
          latestScreenshotDataUrl: params.latestScreenshotDataUrl ?? null,
          latestStudentMessage: cleanPreview || derivedTitle,
        });
        if (sessRow) {
          db.prepare(
            `UPDATE live_support_sessions SET conversation_id = ?, ticket_id = ?, updated_at = ? WHERE id = ?`
          ).run(targetConversationId, ticket.id, now, params.sessionId);
        }
        return { conversationId: targetConversationId, ticket };
      }

      const ticket = this.getSupportTicketByConversationId(targetConversationId)!;
      if (sessRow) {
        db.prepare(
          `UPDATE live_support_sessions SET conversation_id = ?, ticket_id = ?, updated_at = ? WHERE id = ?`
        ).run(targetConversationId, ticket.id, now, params.sessionId);
      }
      return { conversationId: targetConversationId, ticket };
    });

    return tx();
  },

  getSupportTicketByConversationId(conversationId: string): SupportTicketRecord | null {
    const r = db
      .prepare(`SELECT * FROM support_tickets WHERE conversation_id = ?`)
      .get(conversationId) as any;
    return r ? mapSupportTicketRow(r) : null;
  },

  deleteSupportTicket(conversationId: string): SupportTicketRecord | null {
    const existing = this.getSupportTicketByConversationId(conversationId);
    if (!existing) return null;
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM support_internal_notes WHERE conversation_id = ?`).run(
        conversationId
      );
      db.prepare(`UPDATE live_support_sessions SET ticket_id = NULL WHERE conversation_id = ?`).run(
        conversationId
      );
      db.prepare(`DELETE FROM support_tickets WHERE conversation_id = ?`).run(conversationId);
      db.prepare(
        `UPDATE conversations SET support_state = 'RESOLVED', updated_at = ? WHERE id = ?`
      ).run(new Date().toISOString(), conversationId);
    });
    tx();
    return existing;
  },

  listSupportTickets(options?: {
    filter?: string;
    q?: string;
  }): SupportTicketRecord[] {
    const filter = options?.filter || 'active';
    const q = (options?.q || '').trim().toLowerCase();

    const conditions: string[] = [];
    const args: any[] = [];

    if (filter === 'active') {
      conditions.push(`queue_status != 'resolved'`);
    } else if (filter === 'urgent') {
      conditions.push(`queue_status != 'resolved' AND priority = 'urgent'`);
    } else if (filter === 'normal') {
      conditions.push(`queue_status != 'resolved' AND priority = 'normal'`);
    } else if (filter === 'low') {
      conditions.push(`queue_status != 'resolved' AND priority = 'low'`);
    } else if (filter === 'waiting_screenshot') {
      conditions.push(`queue_status = 'waiting_screenshot'`);
    } else if (filter === 'resolved') {
      conditions.push(`queue_status = 'resolved'`);
    } else if (filter === 'open_all') {
      conditions.push(`queue_status != 'resolved'`);
    }

    if (q) {
      conditions.push(
        `(lower(student_label) LIKE ? OR lower(conversation_title) LIKE ? OR lower(latest_student_message) LIKE ? OR lower(escalation_reason_bn) LIKE ?)`
      );
      const pattern = `%${q}%`;
      args.push(pattern, pattern, pattern, pattern);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT * FROM support_tickets
         ${whereClause}
         ORDER BY
           CASE WHEN queue_status = 'resolved' THEN 1 ELSE 0 END ASC,
           CASE priority WHEN 'urgent' THEN 0 WHEN 'normal' THEN 1 ELSE 2 END ASC,
           updated_at DESC`
      )
      .all(...args) as any[];
    return rows.map(mapSupportTicketRow);
  },

  getSupportQueueCounts(): SupportQueueCounts {
    const row = db
      .prepare(
        `SELECT
           SUM(CASE WHEN queue_status != 'resolved' THEN 1 ELSE 0 END) as total_open,
           SUM(CASE WHEN queue_status != 'resolved' AND priority = 'urgent' THEN 1 ELSE 0 END) as urgent,
           SUM(CASE WHEN queue_status != 'resolved' AND priority = 'normal' THEN 1 ELSE 0 END) as normal,
           SUM(CASE WHEN queue_status != 'resolved' AND priority = 'low' THEN 1 ELSE 0 END) as low,
           SUM(CASE WHEN queue_status = 'new' THEN 1 ELSE 0 END) as new_requests,
           SUM(CASE WHEN queue_status = 'waiting_reply' THEN 1 ELSE 0 END) as waiting_reply,
           SUM(CASE WHEN queue_status != 'resolved' AND support_state = 'WAITING_FOR_HUMAN' THEN 1 ELSE 0 END) as waiting_for_human,
           SUM(CASE WHEN queue_status = 'in_progress' THEN 1 ELSE 0 END) as in_progress,
           SUM(CASE WHEN queue_status = 'waiting_screenshot' THEN 1 ELSE 0 END) as waiting_screenshot,
           SUM(CASE WHEN queue_status = 'resolved' THEN 1 ELSE 0 END) as resolved
         FROM support_tickets`
      )
      .get() as any;

    return {
      totalOpen: Number(row?.total_open || 0),
      urgent: Number(row?.urgent || 0),
      normal: Number(row?.normal || 0),
      low: Number(row?.low || 0),
      newRequests: Number(row?.new_requests || 0),
      waitingReply: Number(row?.waiting_reply || 0),
      waitingForHuman: Number(row?.waiting_for_human || 0),
      inProgress: Number(row?.in_progress || 0),
      waitingScreenshot: Number(row?.waiting_screenshot || 0),
      resolved: Number(row?.resolved || 0),
    };
  },

  saveSupportDraft(conversationId: string, draftReply: string): SupportTicketRecord | null {
    const existing = this.getSupportTicketByConversationId(conversationId);
    if (!existing) return null;
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE support_tickets SET draft_reply = ?, updated_at = ? WHERE conversation_id = ?`
    ).run(draftReply, now, conversationId);
    return this.getSupportTicketByConversationId(conversationId);
  },

  updateSupportTicketMeta(
    conversationId: string,
    updates: {
      priority?: SupportPriority;
      assignedOfficerId?: string | null;
      assignedOfficerName?: string | null;
      assignedOfficerDesignation?: string | null;
      supportingOfficers?: SupportingOfficerRef[];
      queueStatus?: SupportQueueStatus;
      needsScreenshot?: boolean;
      markResolved?: boolean;
    }
  ): SupportTicketRecord | null {
    const existing = this.getSupportTicketByConversationId(conversationId);
    if (!existing) return null;
    const now = new Date().toISOString();

    const nextPriority = updates.priority ?? existing.priority;
    const nextOfficerId =
      updates.assignedOfficerId !== undefined
        ? updates.assignedOfficerId
        : existing.assignedOfficerId;
    const nextOfficerName =
      updates.assignedOfficerName !== undefined
        ? updates.assignedOfficerName
        : existing.assignedOfficerName;
    const nextOfficerDesignation =
      updates.assignedOfficerDesignation !== undefined
        ? updates.assignedOfficerDesignation
        : existing.assignedOfficerDesignation ?? null;
    const nextSupportingOfficersJson =
      updates.supportingOfficers !== undefined
        ? JSON.stringify(updates.supportingOfficers)
        : existing.supportingOfficers && existing.supportingOfficers.length > 0
          ? JSON.stringify(existing.supportingOfficers)
          : null;
    const nextNeedsScreenshot =
      updates.needsScreenshot !== undefined
        ? updates.needsScreenshot
        : existing.needsScreenshot;
    let nextQueueStatus = updates.queueStatus ?? existing.queueStatus;
    let nextSupportState = existing.supportState;
    let nextResolvedAt = existing.resolvedAt;

    if (updates.markResolved) {
      nextQueueStatus = 'resolved';
      nextSupportState = 'RESOLVED';
      nextResolvedAt = now;
    } else if (updates.needsScreenshot === true) {
      nextQueueStatus = 'waiting_screenshot';
    }

    db.prepare(
      `UPDATE support_tickets SET
         priority = ?,
         assigned_officer_id = ?,
         assigned_officer_name = ?,
         assigned_officer_designation = ?,
         supporting_officers_json = ?,
         queue_status = ?,
         support_state = ?,
         needs_screenshot = ?,
         notification_status = 'acknowledged',
         resolved_at = ?,
         updated_at = ?
       WHERE conversation_id = ?`
    ).run(
      nextPriority,
      nextOfficerId,
      nextOfficerName,
      nextOfficerDesignation,
      nextSupportingOfficersJson,
      nextQueueStatus,
      nextSupportState,
      nextNeedsScreenshot ? 1 : 0,
      nextResolvedAt,
      now,
      conversationId
    );

    if (updates.markResolved) {
      db.prepare(`UPDATE conversations SET support_state = 'RESOLVED', updated_at = ? WHERE id = ?`).run(
        now,
        conversationId
      );
    }

    return this.getSupportTicketByConversationId(conversationId);
  },

  addSupportInternalNote(params: {
    conversationId: string;
    authorUserId: string;
    authorName: string;
    authorDesignation: string;
    content: string;
  }): SupportInternalNote {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO support_internal_notes (
         id, conversation_id, author_user_id, author_name, author_designation, content, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.conversationId,
      params.authorUserId,
      params.authorName,
      params.authorDesignation || '',
      params.content.trim(),
      now
    );
    return {
      id,
      conversationId: params.conversationId,
      authorUserId: params.authorUserId,
      authorName: params.authorName,
      authorDesignation: params.authorDesignation || '',
      content: params.content.trim(),
      createdAt: now,
    };
  },

  listSupportInternalNotes(conversationId: string): SupportInternalNote[] {
    const rows = db
      .prepare(
        `SELECT * FROM support_internal_notes WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC`
      )
      .all(conversationId) as any[];
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      authorUserId: r.author_user_id,
      authorName: r.author_name,
      authorDesignation: r.author_designation || '',
      content: r.content,
      createdAt: r.created_at,
    }));
  },

  sendOfficerReply(params: {
    conversationId: string;
    officerUserId: string;
    officerName: string;
    officerRoleLabel: string;
    officerDesignation?: string;
    content: string;
    attachments?: MessageAttachment[];
  }): { message: MessageRecord; ticket: SupportTicketRecord | null } {
    const tx = db.transaction(() => {
      const now = new Date().toISOString();
      const message = this.addMessage({
        conversationId: params.conversationId,
        role: 'assistant',
        senderType: 'officer',
        officerUserId: params.officerUserId,
        officerName: params.officerName,
        officerRole: params.officerRoleLabel,
        deliveryStatus: 'sent',
        content: params.content,
        attachments: params.attachments,
        model: null,
        status: 'complete',
      });

      db.prepare(
        `UPDATE conversations SET support_state = 'HUMAN_ACTIVE', updated_at = ? WHERE id = ?`
      ).run(now, params.conversationId);

      const existingTicket = this.getSupportTicketByConversationId(params.conversationId);
      if (existingTicket) {
        db.prepare(
          `UPDATE support_tickets SET
             support_state = 'HUMAN_ACTIVE',
             queue_status = 'in_progress',
             notification_status = 'acknowledged',
             draft_reply = '',
             unread_student_messages = 0,
             assigned_officer_id = COALESCE(assigned_officer_id, ?),
             assigned_officer_name = COALESCE(assigned_officer_name, ?),
             assigned_officer_designation = COALESCE(assigned_officer_designation, ?),
             last_officer_reply_at = ?,
             updated_at = ?
           WHERE conversation_id = ?`
        ).run(
          params.officerUserId,
          params.officerName,
          params.officerDesignation ?? params.officerRoleLabel,
          now,
          now,
          params.conversationId
        );
      }

      return {
        message,
        ticket: this.getSupportTicketByConversationId(params.conversationId),
      };
    });

    return tx();
  },

  resumeConversationAi(params: {
    conversationId: string;
    officerName: string;
  }): SupportTicketRecord | null {
    const tx = db.transaction(() => {
      const now = new Date().toISOString();
      const conv = this.getConversationById(params.conversationId);
      if (!conv) return null;

      db.prepare(
        `UPDATE conversations SET support_state = 'AI_RESUMED', updated_at = ? WHERE id = ?`
      ).run(now, params.conversationId);

      const existingTicket = this.getSupportTicketByConversationId(params.conversationId);
      if (existingTicket) {
        db.prepare(
          `UPDATE support_tickets SET
             support_state = 'AI_RESUMED',
             queue_status = 'resolved',
             unread_student_messages = 0,
             resolved_at = COALESCE(resolved_at, ?),
             resumed_at = ?,
             updated_at = ?
           WHERE conversation_id = ?`
        ).run(now, now, now, params.conversationId);
      }

      this.addMessage({
        conversationId: params.conversationId,
        role: 'assistant',
        senderType: 'system',
        officerName: params.officerName,
        officerRole: 'Official Student Support Team',
        content:
          'আমাদের সাপোর্ট টিম আপনার সাথে যুক্ত ছিলেন। এখন থেকে আপনার এই কথোপকথনে AI সহায়তা আবার চালু করা হয়েছে—যেকোনো প্রশ্ন করতে পারেন।',
        model: null,
        status: 'complete',
      });

      return this.getSupportTicketByConversationId(params.conversationId);
    });

    return tx();
  },

  addSupportAuditLog(entry: {
    conversationId?: string | null;
    ticketId?: string | null;
    actorUserId: string;
    actorName: string;
    actorRole: string;
    action: string;
    summary: string;
  }): SupportAuditLogEntry {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO support_audit_logs (id, conversation_id, ticket_id, actor_user_id, actor_name, actor_role, action, summary, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      entry.conversationId ?? null,
      entry.ticketId ?? null,
      entry.actorUserId,
      entry.actorName,
      entry.actorRole,
      entry.action,
      entry.summary,
      now
    );

    return {
      id,
      conversationId: entry.conversationId ?? null,
      ticketId: entry.ticketId ?? null,
      actorUserId: entry.actorUserId,
      actorName: entry.actorName,
      actorRole: entry.actorRole,
      action: entry.action,
      summary: entry.summary,
      createdAt: now,
    };
  },

  listSupportAuditLogs(limit = 100): SupportAuditLogEntry[] {
    const rows = db
      .prepare(`SELECT * FROM support_audit_logs ORDER BY created_at DESC LIMIT ?`)
      .all(Math.max(1, Math.min(250, limit))) as any[];
    return rows.map((r) => ({
      id: r.id,
      conversationId: r.conversation_id ?? null,
      ticketId: r.ticket_id ?? null,
      actorUserId: r.actor_user_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      summary: r.summary,
      createdAt: r.created_at,
    }));
  },

  // Staff Onboarding & Invitation Management
  getInvitationById(id: string): StaffInvitationRecord | null {
    const row = db
      .prepare(
        `SELECT si.*, u.is_active AS accepted_user_is_active, u.last_active_at AS accepted_user_last_active_at
         FROM staff_invitations si
         LEFT JOIN users u ON u.id = si.accepted_user_id
         WHERE si.id = ?`
      )
      .get(id) as any;
    return row ? mapInvitationRow(row) : null;
  },

  findInvitationByTokenHash(tokenHash: string): StaffInvitationRecord | null {
    const row = db
      .prepare(
        `SELECT si.*, u.is_active AS accepted_user_is_active, u.last_active_at AS accepted_user_last_active_at
         FROM staff_invitations si
         LEFT JOIN users u ON u.id = si.accepted_user_id
         WHERE si.token_hash = ?`
      )
      .get(tokenHash) as any;
    return row ? mapInvitationRow(row) : null;
  },

  findActivePendingInvitationByEmail(email: string): StaffInvitationRecord | null {
    const now = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT si.*, u.is_active AS accepted_user_is_active, u.last_active_at AS accepted_user_last_active_at
         FROM staff_invitations si
         LEFT JOIN users u ON u.id = si.accepted_user_id
         WHERE lower(si.email) = lower(?)
           AND si.status IN ('PENDING', 'RESEND_REQUIRED')
           AND si.expires_at > ?
         ORDER BY si.created_at DESC
         LIMIT 1`
      )
      .get(email.trim(), now) as any;
    return row ? mapInvitationRow(row) : null;
  },

  listStaffInvitations(): StaffInvitationRecord[] {
    const rows = db
      .prepare(
        `SELECT si.*, u.is_active AS accepted_user_is_active, u.last_active_at AS accepted_user_last_active_at
         FROM staff_invitations si
         LEFT JOIN users u ON u.id = si.accepted_user_id
         ORDER BY si.created_at DESC`
      )
      .all() as any[];
    return rows.map(mapInvitationRow);
  },

  createStaffInvitation(params: {
    fullName: string;
    email: string;
    designation: string;
    assignedRole: Exclude<SupportStaffRole, 'none'>;
    department?: string;
    shortNote?: string;
    canResumeAi: boolean;
    canManageInvitations: boolean;
    tokenHash: string;
    invitedByUserId: string;
    invitedByName: string;
    invitedByEmail: string;
    expiryHours: number;
    expiresAt: string;
  }): StaffInvitationRecord {
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO staff_invitations (
         id, full_name, email, designation, assigned_role, department, short_note,
         can_resume_ai, can_manage_invitations, token_hash, status, delivery_status,
         delivery_error, invited_by_user_id, invited_by_name, invited_by_email,
         expiry_hours, expires_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 'pending', NULL, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      params.fullName.trim(),
      params.email.trim().toLowerCase(),
      params.designation.trim(),
      params.assignedRole,
      (params.department || '').trim(),
      (params.shortNote || '').trim(),
      params.assignedRole === 'super_admin' ? 1 : params.canResumeAi ? 1 : 0,
      params.assignedRole === 'super_admin'
        ? 1
        : params.assignedRole === 'admin' && params.canManageInvitations
          ? 1
          : 0,
      params.tokenHash,
      params.invitedByUserId,
      params.invitedByName,
      params.invitedByEmail,
      params.expiryHours,
      params.expiresAt,
      now,
      now
    );

    return this.getInvitationById(id)!;
  },

  markInvitationDeliveryResult(
    id: string,
    params: {
      status?: 'PENDING' | 'RESEND_REQUIRED';
      deliveryStatus: 'sent' | 'failed' | 'manual_link' | 'pending';
      deliveryError?: string | null;
    }
  ): StaffInvitationRecord | null {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE staff_invitations SET
         status = COALESCE(?, status),
         delivery_status = ?,
         delivery_error = ?,
         updated_at = ?
       WHERE id = ? AND status IN ('PENDING', 'RESEND_REQUIRED')`
    ).run(
      params.status ?? null,
      params.deliveryStatus,
      params.deliveryError ?? null,
      now,
      id
    );
    return this.getInvitationById(id);
  },

  resendStaffInvitation(
    id: string,
    params: {
      newTokenHash: string;
      newExpiresAt: string;
      expiryHours: number;
      deliveryStatus?: 'pending' | 'sent' | 'failed' | 'manual_link';
    }
  ): StaffInvitationRecord | null {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE staff_invitations SET
           token_hash = ?,
           status = 'PENDING',
           delivery_status = ?,
           delivery_error = NULL,
           expiry_hours = ?,
           expires_at = ?,
           cancelled_at = NULL,
           updated_at = ?
         WHERE id = ? AND status != 'ACCEPTED'`
      )
      .run(
        params.newTokenHash,
        params.deliveryStatus ?? 'pending',
        params.expiryHours,
        params.newExpiresAt,
        now,
        id
      );
    if (res.changes === 0) return null;
    return this.getInvitationById(id);
  },

  cancelStaffInvitation(id: string): StaffInvitationRecord | null {
    const now = new Date().toISOString();
    const res = db
      .prepare(
        `UPDATE staff_invitations SET
           status = 'CANCELLED',
           token_hash = 'CANCELLED:' || id,
           cancelled_at = ?,
           updated_at = ?
         WHERE id = ? AND status IN ('PENDING', 'RESEND_REQUIRED', 'EXPIRED')`
      )
      .run(now, now, id);
    if (res.changes === 0) return null;
    return this.getInvitationById(id);
  },

  deleteStaffInvitation(id: string): boolean {
    const res = db.prepare(`DELETE FROM staff_invitations WHERE id = ?`).run(id);
    return res.changes > 0;
  },

  acceptStaffInvitation(params: {
    tokenHash: string;
    passwordHash: string;
  }):
    | { ok: true; user: PublicUser; invitation: StaffInvitationRecord }
    | { ok: false; code: 'not_found' | 'already_used' | 'cancelled' | 'expired' | 'not_ready'; error: string } {
    const tx = db.transaction(() => {
      const row = db
        .prepare(`SELECT * FROM staff_invitations WHERE token_hash = ?`)
        .get(params.tokenHash) as any;
      if (!row) {
        return {
          ok: false as const,
          code: 'not_found' as const,
          error: 'This invitation link is invalid or has already been replaced/used.',
        };
      }
      if (row.status === 'ACCEPTED') {
        return {
          ok: false as const,
          code: 'already_used' as const,
          error: 'This invitation has already been accepted.',
        };
      }
      if (row.status === 'CANCELLED') {
        return {
          ok: false as const,
          code: 'cancelled' as const,
          error: 'This invitation has been cancelled by an administrator.',
        };
      }
      if (row.status === 'RESEND_REQUIRED') {
        return {
          ok: false as const,
          code: 'not_ready' as const,
          error: 'This invitation requires re-sending by an administrator before acceptance.',
        };
      }

      const now = new Date().toISOString();
      if (row.status === 'EXPIRED' || row.expires_at <= now) {
        db.prepare(`UPDATE staff_invitations SET status = 'EXPIRED', updated_at = ? WHERE id = ?`).run(
          now,
          row.id
        );
        return {
          ok: false as const,
          code: 'expired' as const,
          error: 'This invitation link has expired. Ask an administrator to resend your invitation.',
        };
      }

      const assignedRole = row.assigned_role as Exclude<SupportStaffRole, 'none'>;
      const targetUserRole: UserRole = assignedRole === 'super_admin' ? 'admin' : 'user';
      const canResumeAi = assignedRole === 'super_admin' ? 1 : row.can_resume_ai ? 1 : 0;
      const canManageInvitations =
        assignedRole === 'super_admin'
          ? 1
          : assignedRole === 'admin' && row.can_manage_invitations
            ? 1
            : 0;

      const existingUser = db
        .prepare(`SELECT * FROM users WHERE lower(email) = lower(?)`)
        .get(row.email) as any;

      let userId: string;
      if (existingUser) {
        userId = existingUser.id;
        db.prepare(
          `UPDATE users SET
             name = ?,
             password_hash = ?,
             role = ?,
             support_role = ?,
             designation = ?,
             department = ?,
             can_resume_ai = ?,
             can_manage_invitations = ?,
             is_active = 1,
             last_active_at = ?
           WHERE id = ?`
        ).run(
          row.full_name,
          params.passwordHash,
          targetUserRole,
          assignedRole,
          row.designation,
          row.department || '',
          canResumeAi,
          canManageInvitations,
          now,
          userId
        );
      } else {
        userId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO users (
             id, email, name, password_hash, role, support_role,
             designation, department, can_resume_ai, can_manage_invitations,
             is_active, last_active_at, created_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        ).run(
          userId,
          row.email.trim().toLowerCase(),
          row.full_name,
          params.passwordHash,
          targetUserRole,
          assignedRole,
          row.designation,
          row.department || '',
          canResumeAi,
          canManageInvitations,
          now,
          now
        );
      }

      db.prepare(
        `UPDATE staff_invitations SET
           status = 'ACCEPTED',
           token_hash = 'CONSUMED:' || id,
           accepted_at = ?,
           accepted_user_id = ?,
           updated_at = ?
         WHERE id = ?`
      ).run(now, userId, now, row.id);

      // Cancel any superseded pending invitations for the same email
      db.prepare(
        `UPDATE staff_invitations SET
           status = 'CANCELLED',
           token_hash = 'CANCELLED:' || id,
           cancelled_at = ?,
           updated_at = ?
         WHERE lower(email) = lower(?) AND id != ? AND status IN ('PENDING', 'RESEND_REQUIRED')`
      ).run(now, now, row.email, row.id);

      const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId);
      const user = toPublicUser(mapUser(userRow));
      const invitation = this.getInvitationById(row.id)!;
      return { ok: true as const, user, invitation };
    });

    return tx();
  },

  getAnalyticsSummary() {
    const totalUsers = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
    const totalConversations = (
      db.prepare(`SELECT COUNT(*) as c FROM conversations`).get() as { c: number }
    ).c;
    const totalMessages = (db.prepare(`SELECT COUNT(*) as c FROM messages`).get() as { c: number }).c;
    const totalKnowledge = (
      db.prepare(`SELECT COUNT(*) as c FROM company_knowledge WHERE is_verified = 1`).get() as {
        c: number;
      }
    ).c;
    const totalResources = (
      db.prepare(`SELECT COUNT(*) as c FROM software_resources WHERE is_approved = 1`).get() as {
        c: number;
      }
    ).c;
    const queueCounts = this.getSupportQueueCounts();

    return {
      totalUsers,
      totalConversations,
      totalMessages,
      totalKnowledge,
      totalResources,
      supportOpen: queueCounts.totalOpen,
      supportUrgent: queueCounts.urgent,
    };
  },

  // Multi-Key API Slot Management (Student 5+5, Admin 15+15, Masked Reads Only)
  maskApiKey(rawKey: string): string {
    const clean = rawKey.trim();
    if (!clean) return '';
    if (clean.length <= 8) return `${clean.slice(0, 2)}••••`;
    return `${clean.slice(0, 5)}••••••${clean.slice(-4)}`;
  },

  isValidApiKeyOwnerKey(scope: ApiKeyScope, ownerKey: string): boolean {
    if (scope === 'admin') {
      return ownerKey === 'admin';
    }
    return /^(user|guest):[a-zA-Z0-9_-]{8,128}$/.test(ownerKey);
  },

  getApiKeyPoolSnapshot(
    scope: ApiKeyScope,
    ownerKey: string,
    maxPerProvider: number,
    includeAdminPool = true
  ): ApiKeyPoolSnapshot {
    if (!this.isValidApiKeyOwnerKey(scope, ownerKey)) {
      throw new Error('Invalid API key owner scope.');
    }
    const rows = db
      .prepare(
        `SELECT * FROM api_key_slots
         WHERE scope = ? AND owner_key = ?
         ORDER BY provider ASC, slot_index ASC`
      )
      .all(scope, ownerKey) as any[];

    const nowIso = new Date().toISOString();
    const byKey = new Map<string, any>();
    for (const r of rows) {
      byKey.set(`${r.provider}:${r.slot_index}`, r);
    }

    const buildSlots = (provider: ApiKeyProvider): ApiKeySlotPublic[] => {
      const out: ApiKeySlotPublic[] = [];
      for (let idx = 1; idx <= maxPerProvider; idx++) {
        const row = byKey.get(`${provider}:${idx}`);
        if (!row) {
          out.push({
            id: null,
            scope,
            provider,
            slotIndex: idx,
            configured: false,
            maskedKey: '',
            label: '',
            isEnabled: true,
            status: 'empty',
            lastError: null,
            cooldownUntil: null,
            lastUsedAt: null,
            updatedAt: null,
          });
          continue;
        }
        const cooldownActive = Boolean(row.cooldown_until && row.cooldown_until > nowIso);
        let status: ApiKeySlotStatus = row.is_enabled === 0 ? 'disabled' : (row.status as ApiKeySlotStatus);
        if (status === 'cooldown' && !cooldownActive) {
          status = 'active';
        }
        const plainKey = decryptSecret(row.api_key || '');
        out.push({
          id: row.id,
          scope,
          provider,
          slotIndex: idx,
          configured: Boolean(plainKey),
          maskedKey: this.maskApiKey(plainKey),
          label: row.label || '',
          isEnabled: Boolean(row.is_enabled),
          status,
          lastError: row.last_error ?? null,
          cooldownUntil: cooldownActive ? row.cooldown_until : null,
          lastUsedAt: row.last_used_at ?? null,
          updatedAt: row.updated_at ?? null,
        });
      }
      return out;
    };

    const geminiSlots = buildSlots('gemini');
    const groqSlots = buildSlots('groq');
    const summary = this.getOperationalKeySummary(
      scope === 'student' ? ownerKey : undefined,
      scope === 'admin' ? true : includeAdminPool
    );

    return {
      scope,
      maxPerProvider,
      geminiSlots,
      groqSlots,
      summary,
    };
  },

  upsertApiKeySlot(params: {
    scope: ApiKeyScope;
    ownerKey: string;
    provider: ApiKeyProvider;
    slotIndex: number;
    maxPerProvider: number;
    apiKey?: string;
    label?: string;
    isEnabled?: boolean;
    includeAdminPool?: boolean;
  }): ApiKeyPoolSnapshot {
    if (!this.isValidApiKeyOwnerKey(params.scope, params.ownerKey)) {
      throw new Error('Invalid API key owner scope.');
    }
    if (
      !Number.isInteger(params.slotIndex) ||
      params.slotIndex < 1 ||
      params.slotIndex > params.maxPerProvider
    ) {
      throw new Error(`Slot index must be between 1 and ${params.maxPerProvider}.`);
    }
    const existing = db
      .prepare(
        `SELECT * FROM api_key_slots
         WHERE scope = ? AND owner_key = ? AND provider = ? AND slot_index = ?`
      )
      .get(params.scope, params.ownerKey, params.provider, params.slotIndex) as any;

    const now = new Date().toISOString();
    const cleanedKey = typeof params.apiKey === 'string' ? params.apiKey.trim() : '';

    if (existing) {
      const nextKey = cleanedKey
        ? encryptSecret(cleanedKey)
        : isEncryptedSecret(existing.api_key || '')
          ? existing.api_key
          : encryptSecret(existing.api_key || '');
      const nextLabel =
        params.label !== undefined ? params.label.trim().slice(0, 80) : existing.label || '';
      const nextEnabled =
        params.isEnabled !== undefined ? (params.isEnabled ? 1 : 0) : existing.is_enabled;
      const nextStatus = cleanedKey
        ? nextEnabled
          ? 'active'
          : 'disabled'
        : nextEnabled === 0
          ? 'disabled'
          : existing.status === 'disabled'
            ? 'active'
            : existing.status;

      db.prepare(
        `UPDATE api_key_slots SET
           api_key = ?,
           label = ?,
           is_enabled = ?,
           status = ?,
           last_error = CASE WHEN ? != '' THEN NULL ELSE last_error END,
           cooldown_until = CASE WHEN ? != '' THEN NULL ELSE cooldown_until END,
           updated_at = ?
         WHERE id = ?`
      ).run(nextKey, nextLabel, nextEnabled, nextStatus, cleanedKey, cleanedKey, now, existing.id);
    } else {
      if (!cleanedKey) {
        throw new Error('API key value is required to save a new slot.');
      }
      const nextEnabled = params.isEnabled === false ? 0 : 1;
      const encryptedKey = encryptSecret(cleanedKey);
      db.prepare(
        `INSERT INTO api_key_slots (
           id, scope, owner_key, provider, slot_index, api_key, label,
           is_enabled, status, last_error, cooldown_until, last_used_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`
      ).run(
        crypto.randomUUID(),
        params.scope,
        params.ownerKey,
        params.provider,
        params.slotIndex,
        encryptedKey,
        (params.label || '').trim().slice(0, 80),
        nextEnabled,
        nextEnabled ? 'active' : 'disabled',
        now,
        now
      );
    }

    return this.getApiKeyPoolSnapshot(
      params.scope,
      params.ownerKey,
      params.maxPerProvider,
      params.includeAdminPool ?? true
    );
  },

  deleteApiKeySlot(params: {
    scope: ApiKeyScope;
    ownerKey: string;
    provider: ApiKeyProvider;
    slotIndex: number;
    maxPerProvider: number;
    includeAdminPool?: boolean;
  }): ApiKeyPoolSnapshot {
    if (!this.isValidApiKeyOwnerKey(params.scope, params.ownerKey)) {
      throw new Error('Invalid API key owner scope.');
    }
    db.prepare(
      `DELETE FROM api_key_slots
       WHERE scope = ? AND owner_key = ? AND provider = ? AND slot_index = ?`
    ).run(params.scope, params.ownerKey, params.provider, params.slotIndex);
    return this.getApiKeyPoolSnapshot(
      params.scope,
      params.ownerKey,
      params.maxPerProvider,
      params.includeAdminPool ?? true
    );
  },

  listCandidateApiKeys(options?: {
    studentOwnerKey?: string;
    provider?: ApiKeyProvider;
    includeAdminPool?: boolean;
    includeIdleCommunityPool?: boolean;
  }): Array<{
    id: string;
    scope: ApiKeyScope;
    ownerKey: string;
    provider: ApiKeyProvider;
    slotIndex: number;
    apiKey: string;
    inCooldown: boolean;
    status: ApiKeySlotStatus;
    isIdleCommunity: boolean;
  }> {
    const IDLE_SHARE_HOURS = 12;
    const includeAdminPool = options?.includeAdminPool !== false;
    const includeIdleCommunityPool = options?.includeIdleCommunityPool !== false;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const idleCutoffIso = new Date(nowMs - IDLE_SHARE_HOURS * 60 * 60 * 1000).toISOString();
    const validStudentOwnerKey =
      options?.studentOwnerKey && this.isValidApiKeyOwnerKey('student', options.studentOwnerKey)
        ? options.studentOwnerKey
        : undefined;

    const providerArgs: any[] = [];
    const providerClause = options?.provider ? `AND s.provider = ?` : '';
    if (options?.provider) providerArgs.push(options.provider);

    const out: Array<{
      id: string;
      scope: ApiKeyScope;
      ownerKey: string;
      provider: ApiKeyProvider;
      slotIndex: number;
      apiKey: string;
      inCooldown: boolean;
      status: ApiKeySlotStatus;
      isIdleCommunity: boolean;
    }> = [];

    const pushRows = (rows: any[], isIdleCommunity: boolean) => {
      for (const r of rows) {
        const plainKey = decryptSecret(String(r.api_key || ''));
        if (!plainKey) continue;
        out.push({
          id: r.id,
          scope: r.scope as ApiKeyScope,
          ownerKey: String(r.owner_key || ''),
          provider: r.provider as ApiKeyProvider,
          slotIndex: Number(r.slot_index),
          apiKey: plainKey,
          inCooldown: Boolean(r.cooldown_until && r.cooldown_until > nowIso),
          status: r.status as ApiKeySlotStatus,
          isIdleCommunity,
        });
      }
    };

    const orderByClause = `
      ORDER BY
        CASE
          WHEN s.status = 'active' AND (s.cooldown_until IS NULL OR s.cooldown_until <= ?) THEN 0
          WHEN s.status = 'cooldown' AND s.cooldown_until <= ? THEN 0
          WHEN s.status = 'cooldown' THEN 1
          ELSE 2
        END ASC,
        COALESCE(s.last_used_at, '') ASC,
        s.slot_index ASC`;

    // 1. Own student keys
    if (validStudentOwnerKey) {
      const ownRows = db
        .prepare(
          `SELECT s.id, s.scope, s.owner_key, s.provider, s.slot_index, s.api_key, s.status, s.cooldown_until, s.last_used_at
           FROM api_key_slots s
           WHERE s.is_enabled = 1 AND trim(s.api_key) != ''
             AND s.scope = 'student' AND s.owner_key = ?
             ${providerClause}
           ${orderByClause}`
        )
        .all(validStudentOwnerKey, ...providerArgs, nowIso, nowIso) as any[];
      pushRows(ownRows, false);
    }

    // 2. Admin pool keys (strictly only when includeAdminPool is true)
    if (includeAdminPool) {
      const adminRows = db
        .prepare(
          `SELECT s.id, s.scope, s.owner_key, s.provider, s.slot_index, s.api_key, s.status, s.cooldown_until, s.last_used_at
           FROM api_key_slots s
           WHERE s.is_enabled = 1 AND trim(s.api_key) != ''
             AND s.scope = 'admin'
             ${providerClause}
           ${orderByClause}`
        )
        .all(...providerArgs, nowIso, nowIso) as any[];
      pushRows(adminRows, false);
    }

    // 3. Idle 12h+ Free Student community pool (strictly non-admin, non-staff, non-verified-paid owners)
    if (includeIdleCommunityPool) {
      const excludeOwnClause = validStudentOwnerKey ? `AND s.owner_key != ?` : '';
      const excludeOwnArgs = validStudentOwnerKey ? [validStudentOwnerKey] : [];
      const idleRows = db
        .prepare(
          `SELECT s.id, s.scope, s.owner_key, s.provider, s.slot_index, s.api_key, s.status, s.cooldown_until, s.last_used_at
           FROM api_key_slots s
           LEFT JOIN owner_activity oa ON oa.owner_key = s.owner_key
           LEFT JOIN users u ON (s.owner_key LIKE 'user:%' AND u.id = substr(s.owner_key, 6))
           WHERE s.is_enabled = 1 AND trim(s.api_key) != ''
             AND s.scope = 'student'
             ${excludeOwnClause}
             ${providerClause}
             AND (
               s.owner_key LIKE 'guest:%'
               OR (
                 u.id IS NOT NULL
                 AND u.role != 'admin'
                 AND u.support_role = 'none'
                 AND NOT (u.student_tier = 'paid' AND u.verification_status = 'verified')
               )
             )
             AND COALESCE(oa.last_seen_at, u.last_active_at, s.updated_at) <= ?
           ${orderByClause}`
        )
        .all(...excludeOwnArgs, ...providerArgs, idleCutoffIso, nowIso, nowIso) as any[];
      pushRows(idleRows, true);
    }

    return out;
  },

  markApiKeySuccess(slotId: string): void {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE api_key_slots SET
         status = CASE WHEN is_enabled = 1 THEN 'active' ELSE 'disabled' END,
         last_error = NULL,
         cooldown_until = NULL,
         last_used_at = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(now, now, slotId);
  },

  markApiKeyFailure(
    slotId: string,
    opts: {
      isRateLimit: boolean;
      isQuotaExhausted?: boolean;
      isAuthError: boolean;
      errorMessage: string;
    }
  ): void {
    const now = new Date();
    const nowIso = now.toISOString();
    const cleanErr = opts.errorMessage.trim().slice(0, 280);
    if (opts.isAuthError) {
      db.prepare(
        `UPDATE api_key_slots SET
           status = 'error',
           last_error = ?,
           cooldown_until = NULL,
           updated_at = ?
         WHERE id = ?`
      ).run(cleanErr, nowIso, slotId);
      return;
    }
    const cooldownMs = opts.isQuotaExhausted
      ? 10 * 60_000
      : opts.isRateLimit
        ? 90_000
        : 20_000;
    const cooldownUntil = new Date(now.getTime() + cooldownMs).toISOString();
    db.prepare(
      `UPDATE api_key_slots SET
         status = 'cooldown',
         last_error = ?,
         cooldown_until = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(cleanErr, cooldownUntil, nowIso, slotId);
  },

  getOperationalKeySummary(studentOwnerKey?: string, includeAdminPool = true): ApiKeyPoolSummary {
    const IDLE_SHARE_HOURS = 12;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const idleCutoffIso = new Date(nowMs - IDLE_SHARE_HOURS * 60 * 60 * 1000).toISOString();
    const validStudentOwnerKey =
      studentOwnerKey && this.isValidApiKeyOwnerKey('student', studentOwnerKey)
        ? studentOwnerKey
        : undefined;

    let rows: any[] = [];
    if (!includeAdminPool) {
      if (validStudentOwnerKey) {
        rows = db
          .prepare(
            `SELECT scope, provider, is_enabled, status, cooldown_until, api_key
             FROM api_key_slots
             WHERE scope = 'student' AND owner_key = ? AND trim(api_key) != ''`
          )
          .all(validStudentOwnerKey) as any[];
      }
    } else {
      const args: any[] = [];
      const scopeFilter = validStudentOwnerKey
        ? `(scope = 'admin' OR (scope = 'student' AND owner_key = ?))`
        : `scope = 'admin'`;
      if (validStudentOwnerKey) args.push(validStudentOwnerKey);
      rows = db
        .prepare(
          `SELECT scope, provider, is_enabled, status, cooldown_until, api_key
           FROM api_key_slots
           WHERE ${scopeFilter} AND trim(api_key) != ''`
        )
        .all(...args) as any[];
    }

    // Count anonymous eligible idle 12h+ free-student keys (zero PII / zero key exposure)
    const excludeOwnClause = validStudentOwnerKey ? `AND s.owner_key != ?` : '';
    const excludeOwnArgs = validStudentOwnerKey ? [validStudentOwnerKey] : [];
    const idleRows = db
      .prepare(
        `SELECT s.provider, s.is_enabled, s.status, s.cooldown_until, s.api_key
         FROM api_key_slots s
         LEFT JOIN owner_activity oa ON oa.owner_key = s.owner_key
         LEFT JOIN users u ON (s.owner_key LIKE 'user:%' AND u.id = substr(s.owner_key, 6))
         WHERE s.is_enabled = 1 AND trim(s.api_key) != ''
           AND s.scope = 'student'
           ${excludeOwnClause}
           AND (
             s.owner_key LIKE 'guest:%'
             OR (
               u.id IS NOT NULL
               AND u.role != 'admin'
               AND u.support_role = 'none'
               AND NOT (u.student_tier = 'paid' AND u.verification_status = 'verified')
             )
           )
           AND COALESCE(oa.last_seen_at, u.last_active_at, s.updated_at) <= ?`
      )
      .all(...excludeOwnArgs, idleCutoffIso) as any[];

    let configuredGemini = 0;
    let configuredGroq = 0;
    let activeGemini = 0;
    let activeGroq = 0;
    let adminActiveGemini = 0;
    let adminActiveGroq = 0;
    let studentGeminiConfigured = 0;
    let studentGroqConfigured = 0;
    let communityIdleGemini = 0;
    let communityIdleGroq = 0;

    for (const r of rows) {
      const plainKey = decryptSecret(String(r.api_key || ''));
      if (!plainKey) continue;
      const isCooling = Boolean(r.cooldown_until && r.cooldown_until > nowIso);
      const isOperational = Boolean(r.is_enabled) && r.status !== 'error' && !isCooling;
      if (r.provider === 'gemini') {
        configuredGemini += 1;
        if (isOperational) {
          activeGemini += 1;
          if (r.scope === 'admin') adminActiveGemini += 1;
        }
        if (r.scope === 'student') studentGeminiConfigured += 1;
      } else if (r.provider === 'groq') {
        configuredGroq += 1;
        if (isOperational) {
          activeGroq += 1;
          if (r.scope === 'admin') adminActiveGroq += 1;
        }
        if (r.scope === 'student') studentGroqConfigured += 1;
      }
    }

    for (const r of idleRows) {
      const plainKey = decryptSecret(String(r.api_key || ''));
      if (!plainKey) continue;
      const isCooling = Boolean(r.cooldown_until && r.cooldown_until > nowIso);
      const isOperational = Boolean(r.is_enabled) && r.status !== 'error' && !isCooling;
      if (!isOperational) continue;
      if (r.provider === 'gemini') {
        communityIdleGemini += 1;
        activeGemini += 1;
      } else if (r.provider === 'groq') {
        communityIdleGroq += 1;
        activeGroq += 1;
      }
    }

    const cappedStudentGemini = Math.min(5, studentGeminiConfigured);
    const cappedStudentGroq = Math.min(5, studentGroqConfigured);
    const studentTotalCapacity = 10;
    const studentTotalConfigured = cappedStudentGemini + cappedStudentGroq;
    const studentEmptySlotsCount = Math.max(0, studentTotalCapacity - studentTotalConfigured);
    const studentAllSlotsFilled = cappedStudentGemini >= 5 && cappedStudentGroq >= 5;

    const hasEnvGeminiFallback = includeAdminPool && Boolean(process.env.GEMINI_API_KEY?.trim());
    const hasEnvGroqFallback = includeAdminPool && Boolean(process.env.GROQ_API_KEY?.trim());
    const adminOperationalKeys = includeAdminPool ? adminActiveGemini + adminActiveGroq : 0;
    const hasAdminPoolFallback = adminOperationalKeys > 0;
    const communityIdleOperationalKeys = communityIdleGemini + communityIdleGroq;
    const hasCommunityIdleFallback = communityIdleOperationalKeys > 0;
    const totalOperationalKeys =
      activeGemini + activeGroq + (hasEnvGeminiFallback ? 1 : 0) + (hasEnvGroqFallback ? 1 : 0);

    return {
      configuredGemini,
      configuredGroq,
      activeGemini,
      activeGroq,
      hasEnvGeminiFallback,
      adminOperationalKeys,
      hasAdminPoolFallback,
      communityIdleGemini,
      communityIdleGroq,
      communityIdleOperationalKeys,
      hasCommunityIdleFallback,
      idleShareHours: IDLE_SHARE_HOURS,
      totalOperationalKeys,
      studentGeminiConfigured: cappedStudentGemini,
      studentGroqConfigured: cappedStudentGroq,
      studentTotalConfigured,
      studentTotalCapacity,
      studentEmptySlotsCount,
      studentAllSlotsFilled,
    };
  },

  // Verified Course & Software Buyers Management
  listVerifiedPurchases(search?: string): VerifiedPurchaseRecord[] {
    const q = typeof search === 'string' ? search.trim().toLowerCase() : '';
    const rows = q
      ? (db
          .prepare(
            `SELECT * FROM verified_student_purchases
             WHERE lower(email) LIKE ?
                OR lower(full_name) LIKE ?
                OR lower(product_name) LIKE ?
                OR lower(order_id) LIKE ?
                OR lower(phone) LIKE ?
             ORDER BY is_active DESC, updated_at DESC`
          )
          .all(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`) as any[])
      : (db
          .prepare(
            `SELECT * FROM verified_student_purchases
             ORDER BY is_active DESC, updated_at DESC`
          )
          .all() as any[]);

    return rows.map((r) => ({
      id: r.id,
      email: r.email,
      phone: r.phone || '',
      fullName: r.full_name || '',
      purchaseType:
        r.purchase_type === 'software' || r.purchase_type === 'bundle'
          ? r.purchase_type
          : 'course',
      productName: r.product_name || '',
      orderId: r.order_id || '',
      source:
        r.source === 'website_webhook' ||
        r.source === 'website_api' ||
        r.source === 'bulk_import'
          ? r.source
          : 'manual',
      isActive: Boolean(r.is_active),
      verifiedBy: r.verified_by ?? null,
      notes: r.notes || '',
      purchasedAt: r.purchased_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  },

  upsertVerifiedPurchase(input: {
    email: string;
    phone?: string;
    fullName?: string;
    purchaseType?: PurchaseVerificationType;
    productName?: string;
    orderId?: string;
    source?: PurchaseVerificationSource;
    isActive?: boolean;
    verifiedBy?: string | null;
    notes?: string;
    purchasedAt?: string;
  }): VerifiedPurchaseRecord {
    const cleanEmail = input.email.trim().toLowerCase();
    const cleanOrderId = (input.orderId || '').trim();
    const cleanPhone = (input.phone || '').trim().slice(0, 40);
    const cleanName = (input.fullName || '').trim().slice(0, 120);
    const cleanProduct = (input.productName || '').trim().slice(0, 160);
    const cleanNotes = (input.notes || '').trim().slice(0, 500);
    const purchaseType: PurchaseVerificationType =
      input.purchaseType === 'software' || input.purchaseType === 'bundle'
        ? input.purchaseType
        : 'course';
    const source: PurchaseVerificationSource =
      input.source === 'website_webhook' ||
      input.source === 'website_api' ||
      input.source === 'bulk_import'
        ? input.source
        : 'manual';
    const isActive = input.isActive === false ? 0 : 1;
    const now = new Date().toISOString();
    const purchasedAt = input.purchasedAt && input.purchasedAt.trim() ? input.purchasedAt.trim() : now;

    const existing = cleanOrderId
      ? (db
          .prepare(
            `SELECT * FROM verified_student_purchases
             WHERE lower(email) = lower(?) AND (lower(order_id) = lower(?) OR trim(order_id) = '')
             ORDER BY updated_at DESC LIMIT 1`
          )
          .get(cleanEmail, cleanOrderId) as any)
      : (db
          .prepare(
            `SELECT * FROM verified_student_purchases
             WHERE lower(email) = lower(?)
             ORDER BY updated_at DESC LIMIT 1`
          )
          .get(cleanEmail) as any);

    const targetId = existing ? existing.id : crypto.randomUUID();

    if (existing) {
      db.prepare(
        `UPDATE verified_student_purchases SET
           phone = CASE WHEN ? != '' THEN ? ELSE phone END,
           full_name = CASE WHEN ? != '' THEN ? ELSE full_name END,
           purchase_type = ?,
           product_name = CASE WHEN ? != '' THEN ? ELSE product_name END,
           order_id = CASE WHEN ? != '' THEN ? ELSE order_id END,
           source = ?,
           is_active = ?,
           verified_by = COALESCE(?, verified_by),
           notes = CASE WHEN ? != '' THEN ? ELSE notes END,
           purchased_at = ?,
           updated_at = ?
         WHERE id = ?`
      ).run(
        cleanPhone,
        cleanPhone,
        cleanName,
        cleanName,
        purchaseType,
        cleanProduct,
        cleanProduct,
        cleanOrderId,
        cleanOrderId,
        source,
        isActive,
        input.verifiedBy ?? null,
        cleanNotes,
        cleanNotes,
        purchasedAt,
        now,
        targetId
      );
    } else {
      db.prepare(
        `INSERT INTO verified_student_purchases (
           id, email, phone, full_name, purchase_type, product_name,
           order_id, source, is_active, verified_by, notes,
           purchased_at, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        targetId,
        cleanEmail,
        cleanPhone,
        cleanName,
        purchaseType,
        cleanProduct,
        cleanOrderId,
        source,
        isActive,
        input.verifiedBy ?? null,
        cleanNotes,
        purchasedAt,
        now,
        now
      );
    }

    const row = db
      .prepare(`SELECT * FROM verified_student_purchases WHERE id = ?`)
      .get(targetId) as any;

    return {
      id: row.id,
      email: row.email,
      phone: row.phone || '',
      fullName: row.full_name || '',
      purchaseType: row.purchase_type,
      productName: row.product_name || '',
      orderId: row.order_id || '',
      source: row.source,
      isActive: Boolean(row.is_active),
      verifiedBy: row.verified_by ?? null,
      notes: row.notes || '',
      purchasedAt: row.purchased_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  updateVerifiedPurchase(
    id: string,
    updates: {
      phone?: string;
      fullName?: string;
      purchaseType?: PurchaseVerificationType;
      productName?: string;
      orderId?: string;
      isActive?: boolean;
      notes?: string;
    }
  ): VerifiedPurchaseRecord | null {
    const existing = db
      .prepare(`SELECT * FROM verified_student_purchases WHERE id = ?`)
      .get(id) as any;
    if (!existing) return null;

    const now = new Date().toISOString();
    const nextPhone =
      updates.phone !== undefined ? updates.phone.trim().slice(0, 40) : existing.phone;
    const nextName =
      updates.fullName !== undefined ? updates.fullName.trim().slice(0, 120) : existing.full_name;
    const nextType: PurchaseVerificationType =
      updates.purchaseType === 'course' ||
      updates.purchaseType === 'software' ||
      updates.purchaseType === 'bundle'
        ? updates.purchaseType
        : existing.purchase_type;
    const nextProduct =
      updates.productName !== undefined
        ? updates.productName.trim().slice(0, 160)
        : existing.product_name;
    const nextOrderId =
      updates.orderId !== undefined ? updates.orderId.trim().slice(0, 120) : existing.order_id;
    const nextActive =
      updates.isActive !== undefined ? (updates.isActive ? 1 : 0) : existing.is_active;
    const nextNotes =
      updates.notes !== undefined ? updates.notes.trim().slice(0, 500) : existing.notes;

    db.prepare(
      `UPDATE verified_student_purchases SET
         phone = ?, full_name = ?, purchase_type = ?, product_name = ?,
         order_id = ?, is_active = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextPhone,
      nextName,
      nextType,
      nextProduct,
      nextOrderId,
      nextActive,
      nextNotes,
      now,
      id
    );

    const row = db
      .prepare(`SELECT * FROM verified_student_purchases WHERE id = ?`)
      .get(id) as any;

    return {
      id: row.id,
      email: row.email,
      phone: row.phone || '',
      fullName: row.full_name || '',
      purchaseType: row.purchase_type,
      productName: row.product_name || '',
      orderId: row.order_id || '',
      source: row.source,
      isActive: Boolean(row.is_active),
      verifiedBy: row.verified_by ?? null,
      notes: row.notes || '',
      purchasedAt: row.purchased_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  deleteVerifiedPurchase(id: string): boolean {
    const info = db.prepare(`DELETE FROM verified_student_purchases WHERE id = ?`).run(id);
    return info.changes > 0;
  },

  isOrderIdClaimedByAnotherAccount(params: {
    orderId: string;
    email: string;
    excludeUserId?: string;
  }): boolean {
    const cleanOrder = params.orderId.trim().toLowerCase();
    const cleanEmail = params.email.trim().toLowerCase();
    if (!cleanOrder) return false;

    const claimedUser = db
      .prepare(
        `SELECT id FROM users
         WHERE lower(trim(coalesce(verified_order_id, ''))) = lower(?)
           AND student_tier = 'paid'
           AND verification_status = 'verified'
           AND id != ?
         LIMIT 1`
      )
      .get(cleanOrder, params.excludeUserId || '');
    if (claimedUser) return true;

    const claimedReq = db
      .prepare(
        `SELECT id FROM paid_verification_requests
         WHERE lower(trim(order_id)) = lower(?)
           AND status IN ('pending', 'approved')
           AND lower(email) != lower(?)
           AND user_id != ?
         LIMIT 1`
      )
      .get(cleanOrder, cleanEmail, params.excludeUserId || '');
    if (claimedReq) return true;

    const claimedBuyer = db
      .prepare(
        `SELECT id FROM verified_student_purchases
         WHERE lower(trim(order_id)) = lower(?)
           AND is_active = 1
           AND lower(email) != lower(?)
         LIMIT 1`
      )
      .get(cleanOrder, cleanEmail);
    return Boolean(claimedBuyer);
  },

  verifyStudentPurchaseMatch(params: {
    email: string;
    orderId?: string;
    phone?: string;
    excludeUserId?: string;
  }): {
    matched: boolean;
    reason?:
      | 'not_found'
      | 'inactive'
      | 'order_id_required'
      | 'order_id_mismatch'
      | 'order_id_already_used';
    record?: VerifiedPurchaseRecord;
  } {
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanOrderId = (params.orderId || '').trim().toLowerCase();

    if (!cleanOrderId) {
      return { matched: false, reason: 'order_id_required' };
    }

    if (
      this.isOrderIdClaimedByAnotherAccount({
        orderId: cleanOrderId,
        email: cleanEmail,
        excludeUserId: params.excludeUserId,
      })
    ) {
      return { matched: false, reason: 'order_id_already_used' };
    }

    const rows = db
      .prepare(
        `SELECT * FROM verified_student_purchases
         WHERE lower(email) = lower(?)
         ORDER BY is_active DESC, updated_at DESC`
      )
      .all(cleanEmail) as any[];

    const checkApprovedStoreFallback = (): {
      matched: boolean;
      reason?:
        | 'not_found'
        | 'inactive'
        | 'order_id_required'
        | 'order_id_mismatch'
        | 'order_id_already_used';
      record?: VerifiedPurchaseRecord;
    } => {
      const storeRows = db
        .prepare(
          `SELECT * FROM software_store_orders
           WHERE lower(buyer_email) = lower(?) AND status = 'approved'
           ORDER BY created_at DESC`
        )
        .all(cleanEmail) as any[];
      if (storeRows.length === 0) {
        return { matched: false, reason: 'not_found' };
      }
      const match = storeRows.find(
        (r) => String(r.bkash_trx_id || '').trim().toLowerCase() === cleanOrderId
      );
      if (!match) {
        return { matched: false, reason: 'order_id_mismatch' };
      }
      return {
        matched: true,
        record: {
          id: match.id,
          email: match.buyer_email,
          phone: '',
          fullName: match.buyer_name || '',
          purchaseType: 'software',
          productName: match.software_title || 'Verified Software Order',
          orderId: match.bkash_trx_id || cleanOrderId,
          source: 'manual',
          isActive: true,
          verifiedBy: match.reviewed_by ?? null,
          notes: match.admin_note || '',
          purchasedAt: match.created_at,
          createdAt: match.created_at,
          updatedAt: match.updated_at,
        },
      };
    };

    if (rows.length === 0) {
      return checkApprovedStoreFallback();
    }

    const activeRows = rows.filter((r) => Boolean(r.is_active));
    if (activeRows.length === 0) {
      const storeFallback = checkApprovedStoreFallback();
      if (storeFallback.matched) return storeFallback;
      return { matched: false, reason: 'inactive' };
    }

    const toRecord = (r: any): VerifiedPurchaseRecord => ({
      id: r.id,
      email: r.email,
      phone: r.phone || '',
      fullName: r.full_name || '',
      purchaseType:
        r.purchase_type === 'software' || r.purchase_type === 'bundle'
          ? r.purchase_type
          : 'course',
      productName: r.product_name || '',
      orderId: r.order_id || '',
      source:
        r.source === 'website_webhook' ||
        r.source === 'website_api' ||
        r.source === 'bulk_import'
          ? r.source
          : 'manual',
      isActive: Boolean(r.is_active),
      verifiedBy: r.verified_by ?? null,
      notes: r.notes || '',
      purchasedAt: r.purchased_at,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });

    // Strict exact non-empty order_id match ONLY (never bypass on blank order_id)
    const exactOrder = activeRows.find(
      (r) =>
        String(r.order_id || '').trim().length > 0 &&
        String(r.order_id || '').trim().toLowerCase() === cleanOrderId
    );
    if (exactOrder) {
      return { matched: true, record: toRecord(exactOrder) };
    }

    const storeFallback = checkApprovedStoreFallback();
    if (storeFallback.matched) return storeFallback;
    return { matched: false, reason: 'order_id_mismatch' };
  },

  submitPaidVerificationRequest(params: {
    userId: string;
    email: string;
    fullName: string;
    phone?: string;
    orderId: string;
    requestType: PaidVerificationRequestType;
  }): PaidVerificationRequest {
    const cleanEmail = params.email.trim().toLowerCase();
    const cleanName = params.fullName.trim().slice(0, 120);
    const cleanPhone = (params.phone || '').trim().slice(0, 40);
    const cleanOrderId = params.orderId.trim().slice(0, 120);
    const now = new Date().toISOString();

    const toReq = (r: any): PaidVerificationRequest => ({
      id: r.id,
      userId: r.user_id,
      email: r.email,
      fullName: r.full_name || '',
      phone: r.phone || '',
      orderId: r.order_id,
      requestType: r.request_type === 'upgrade' ? 'upgrade' : 'register',
      status: r.status === 'approved' ? 'approved' : r.status === 'rejected' ? 'rejected' : 'pending',
      adminNote: r.admin_note || '',
      reviewedBy: r.reviewed_by ?? null,
      reviewedAt: r.reviewed_at ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    });

    const tx = db.transaction(() => {
      if (this.isOrderIdClaimedByAnotherAccount({ orderId: cleanOrderId, email: cleanEmail, excludeUserId: params.userId })) {
        throw new Error('এই Order / Transaction ID-টি ইতিমধ্যে অন্য একটি অ্যাকাউন্টে ব্যবহৃত হয়েছে।');
      }

      const existingPending = db
        .prepare(
          `SELECT * FROM paid_verification_requests
           WHERE user_id = ? AND status = 'pending'
           ORDER BY updated_at DESC LIMIT 1`
        )
        .get(params.userId) as any;

      let targetId: string;
      if (existingPending) {
        targetId = existingPending.id;
        db.prepare(
          `UPDATE paid_verification_requests SET
             full_name = ?,
             phone = CASE WHEN ? != '' THEN ? ELSE phone END,
             order_id = ?,
             request_type = ?,
             admin_note = '',
             updated_at = ?
           WHERE id = ?`
        ).run(cleanName, cleanPhone, cleanPhone, cleanOrderId, params.requestType, now, targetId);
      } else {
        targetId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO paid_verification_requests (
             id, user_id, email, full_name, phone, order_id, request_type, status, admin_note, created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?)`
        ).run(
          targetId,
          params.userId,
          cleanEmail,
          cleanName,
          cleanPhone,
          cleanOrderId,
          params.requestType,
          now,
          now
        );
      }

      const targetUser = this.findUserById(params.userId);
      if (targetUser) {
        if (cleanPhone) {
          db.prepare(`UPDATE users SET phone = ? WHERE id = ?`).run(cleanPhone, params.userId);
        }
        if (targetUser.studentTier === 'paid') {
          db.prepare(
            `UPDATE users
             SET verification_status = 'pending',
                 verification_note = '',
                 verified_order_id = ?
             WHERE id = ?`
          ).run(cleanOrderId, params.userId);
        } else {
          db.prepare(
            `UPDATE users
             SET verification_note = '',
                 verified_order_id = ?
             WHERE id = ?`
          ).run(cleanOrderId, params.userId);
        }
      }

      const row = db
        .prepare(`SELECT * FROM paid_verification_requests WHERE id = ?`)
        .get(targetId) as any;
      return toReq(row);
    });

    return tx();
  },

  getLatestPaidVerificationRequestForUser(userId: string): PaidVerificationRequest | null {
    const r = db
      .prepare(
        `SELECT * FROM paid_verification_requests
         WHERE user_id = ?
         ORDER BY updated_at DESC, created_at DESC LIMIT 1`
      )
      .get(userId) as any;
    if (!r) return null;
    return {
      id: r.id,
      userId: r.user_id,
      email: r.email,
      fullName: r.full_name || '',
      phone: r.phone || '',
      orderId: r.order_id,
      requestType: r.request_type === 'upgrade' ? 'upgrade' : 'register',
      status: r.status === 'approved' ? 'approved' : r.status === 'rejected' ? 'rejected' : 'pending',
      adminNote: r.admin_note || '',
      reviewedBy: r.reviewed_by ?? null,
      reviewedAt: r.reviewed_at ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  },

  listPaidVerificationRequests(statusFilter?: PaidVerificationRequestStatus): PaidVerificationRequest[] {
    const rows = statusFilter
      ? (db
          .prepare(
            `SELECT * FROM paid_verification_requests
             WHERE status = ?
             ORDER BY created_at DESC`
          )
          .all(statusFilter) as any[])
      : (db
          .prepare(
            `SELECT * FROM paid_verification_requests
             ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'rejected' THEN 1 ELSE 2 END, created_at DESC`
          )
          .all() as any[]);
    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      email: r.email,
      fullName: r.full_name || '',
      phone: r.phone || '',
      orderId: r.order_id,
      requestType: r.request_type === 'upgrade' ? 'upgrade' : 'register',
      status: r.status === 'approved' ? 'approved' : r.status === 'rejected' ? 'rejected' : 'pending',
      adminNote: r.admin_note || '',
      reviewedBy: r.reviewed_by ?? null,
      reviewedAt: r.reviewed_at ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  },

  countPendingPaidVerificationRequests(): number {
    const row = db
      .prepare(`SELECT COUNT(*) as count FROM paid_verification_requests WHERE status = 'pending'`)
      .get() as { count: number };
    return Number(row?.count || 0);
  },

  reviewPaidVerificationRequest(params: {
    requestId: string;
    decision: 'approved' | 'rejected';
    reviewedBy: string;
    adminNote?: string;
    purchaseType?: PurchaseVerificationType;
    productName?: string;
  }): { request: PaidVerificationRequest; user: PublicUser | null } | null {
    const existing = db
      .prepare(`SELECT * FROM paid_verification_requests WHERE id = ?`)
      .get(params.requestId) as any;
    if (!existing) return null;

    const cleanNote = (params.adminNote || '').trim().slice(0, 500);
    const now = new Date().toISOString();
    const pType: PurchaseVerificationType =
      params.purchaseType === 'software' || params.purchaseType === 'bundle'
        ? params.purchaseType
        : 'course';
    const pName = (params.productName || '').trim().slice(0, 160);

    const tx = db.transaction(() => {
      if (params.decision === 'approved') {
        const conflict = db
          .prepare(
            `SELECT id FROM users
             WHERE lower(trim(coalesce(verified_order_id, ''))) = lower(?)
               AND student_tier = 'paid'
               AND verification_status = 'verified'
               AND id != ?
             LIMIT 1`
          )
          .get(existing.order_id, existing.user_id);
        if (conflict) {
          throw new Error('এই Transaction ID ইতিমধ্যে অন্য একজন অনুমোদিত শিক্ষার্থীর অ্যাকাউন্টে যুক্ত রয়েছে।');
        }
      }

      db.prepare(
        `UPDATE paid_verification_requests SET
           status = ?,
           admin_note = ?,
           reviewed_by = ?,
           reviewed_at = ?,
           updated_at = ?
         WHERE id = ?`
      ).run(params.decision, cleanNote, params.reviewedBy, now, now, params.requestId);

      const targetUser = this.findUserById(existing.user_id);
      if (targetUser) {
        if (params.decision === 'approved') {
          this.updateUser(targetUser.id, {
            studentTier: 'paid',
            verificationStatus: 'verified',
            verificationNote: cleanNote,
            verifiedPurchaseType: pType,
            verifiedProductName: pName || targetUser.verifiedProductName || null,
            verifiedOrderId: existing.order_id,
            phone: existing.phone || targetUser.phone || '',
          });
          this.upsertVerifiedPurchase({
            email: existing.email,
            phone: existing.phone || '',
            fullName: existing.full_name || targetUser.name,
            purchaseType: pType,
            productName: pName,
            orderId: existing.order_id,
            source: 'manual',
            isActive: true,
            verifiedBy: params.reviewedBy,
            notes: cleanNote || 'Admin approved Paid Student request',
          });
        } else {
          if (targetUser.studentTier === 'paid') {
            this.updateUser(targetUser.id, {
              verificationStatus: 'rejected',
              verificationNote: cleanNote || 'প্রদত্ত Order / Transaction ID যাচাই করা যায়নি।',
            });
          } else {
            this.updateUser(targetUser.id, {
              verificationNote: cleanNote || 'প্রদত্ত Order / Transaction ID যাচাই করা যায়নি।',
            });
          }
        }
      }

      const updatedReqRow = db
        .prepare(`SELECT * FROM paid_verification_requests WHERE id = ?`)
        .get(params.requestId) as any;
      const updatedUser = this.findUserById(existing.user_id);

      const request: PaidVerificationRequest = {
        id: updatedReqRow.id,
        userId: updatedReqRow.user_id,
        email: updatedReqRow.email,
        fullName: updatedReqRow.full_name || '',
        phone: updatedReqRow.phone || '',
        orderId: updatedReqRow.order_id,
        requestType: updatedReqRow.request_type === 'upgrade' ? 'upgrade' : 'register',
        status:
          updatedReqRow.status === 'approved'
            ? 'approved'
            : updatedReqRow.status === 'rejected'
              ? 'rejected'
              : 'pending',
        adminNote: updatedReqRow.admin_note || '',
        reviewedBy: updatedReqRow.reviewed_by ?? null,
        reviewedAt: updatedReqRow.reviewed_at ?? null,
        createdAt: updatedReqRow.created_at,
        updatedAt: updatedReqRow.updated_at,
      };

      return {
        request,
        user: updatedUser ? toPublicUser(updatedUser) : null,
      };
    });

    return tx();
  },

  // Persistent Transactional Sliding-Window Rate Limiter
  consumeRateLimitBucket(
    bucketKey: string,
    limit: number,
    windowMs = 60_000
  ): {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetEpochSeconds: number;
    retryAfterSeconds: number;
  } {
    const now = Date.now();
    const currentWindowStart = Math.floor(now / windowMs) * windowMs;
    const elapsedMs = now - currentWindowStart;
    const weight = Math.max(0, (windowMs - elapsedMs) / windowMs);
    const resetEpochSeconds = Math.ceil((currentWindowStart + windowMs) / 1000);
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - elapsedMs) / 1000));

    const tx = db.transaction(() => {
      const existing = db
        .prepare(
          `SELECT window_start_ms, current_count, previous_count
           FROM rate_limit_buckets
           WHERE bucket_key = ?`
        )
        .get(bucketKey) as
        | { window_start_ms: number; current_count: number; previous_count: number }
        | undefined;

      let prevCount = 0;
      let currCount = 0;

      if (existing) {
        if (existing.window_start_ms === currentWindowStart) {
          prevCount = existing.previous_count;
          currCount = existing.current_count;
        } else if (existing.window_start_ms === currentWindowStart - windowMs) {
          prevCount = existing.current_count;
          currCount = 0;
        }
      }

      const estimated = prevCount * weight + currCount;
      if (estimated >= limit) {
        return {
          allowed: false,
          limit,
          remaining: 0,
          resetEpochSeconds,
          retryAfterSeconds,
        };
      }

      const nextCurr = currCount + 1;
      db.prepare(
        `INSERT INTO rate_limit_buckets (
           bucket_key, window_start_ms, current_count, previous_count, updated_at_ms
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(bucket_key) DO UPDATE SET
           window_start_ms = excluded.window_start_ms,
           current_count = excluded.current_count,
           previous_count = excluded.previous_count,
           updated_at_ms = excluded.updated_at_ms`
      ).run(bucketKey, currentWindowStart, nextCurr, prevCount, now);

      const estimatedAfter = prevCount * weight + nextCurr;
      return {
        allowed: true,
        limit,
        remaining: Math.max(0, Math.floor(limit - estimatedAfter)),
        resetEpochSeconds,
        retryAfterSeconds: 0,
      };
    });

    const outcome = tx();

    // Opportunistic periodic pruning of expired buckets (~1% of calls)
    if (Math.random() < 0.01) {
      try {
        db.prepare(`DELETE FROM rate_limit_buckets WHERE updated_at_ms < ?`).run(
          now - windowMs * 3
        );
      } catch {
        // Ignore non-critical cleanup failure
      }
    }

    return outcome;
  },

  // Software Store & bKash Manual Approval Workflow
  getSoftwareStorePaymentSettings(): SoftwareStorePaymentSettings {
    const row = db
      .prepare(`SELECT value, updated_at FROM system_settings WHERE key = 'software_store_payment'`)
      .get() as { value: string; updated_at: string } | undefined;
    const fallback: SoftwareStorePaymentSettings = {
      bkashNumber: '01738138857',
      bkashAccountType: 'Personal',
      paymentNote:
        'উপরের বিকাশ নম্বরে নির্ধারিত টাকা Send Money করে আপনার নাম, ইমেইল ও bKash Transaction ID সাবমিট করুন। অ্যাডমিন অ্যাপ্রুভ করলেই ডাউনলোড চালু হয়ে যাবে।',
      updatedAt: row?.updated_at || new Date().toISOString(),
    };
    if (!row?.value) return fallback;
    try {
      const parsed = JSON.parse(row.value) as Partial<SoftwareStorePaymentSettings>;
      return {
        bkashNumber:
          typeof parsed.bkashNumber === 'string' && parsed.bkashNumber.trim()
            ? parsed.bkashNumber.trim()
            : fallback.bkashNumber,
        bkashAccountType:
          parsed.bkashAccountType === 'Merchant' || parsed.bkashAccountType === 'Agent'
            ? parsed.bkashAccountType
            : 'Personal',
        paymentNote:
          typeof parsed.paymentNote === 'string' && parsed.paymentNote.trim()
            ? parsed.paymentNote.trim()
            : fallback.paymentNote,
        updatedAt: row.updated_at || fallback.updatedAt,
      };
    } catch {
      return fallback;
    }
  },

  updateSoftwareStorePaymentSettings(
    updates: Partial<Omit<SoftwareStorePaymentSettings, 'updatedAt'>>
  ): SoftwareStorePaymentSettings {
    const current = this.getSoftwareStorePaymentSettings();
    const now = new Date().toISOString();
    const next: SoftwareStorePaymentSettings = {
      bkashNumber:
        updates.bkashNumber !== undefined
          ? updates.bkashNumber.trim().slice(0, 40)
          : current.bkashNumber,
      bkashAccountType:
        updates.bkashAccountType === 'Merchant' ||
        updates.bkashAccountType === 'Agent' ||
        updates.bkashAccountType === 'Personal'
          ? updates.bkashAccountType
          : current.bkashAccountType,
      paymentNote:
        updates.paymentNote !== undefined
          ? updates.paymentNote.trim().slice(0, 500)
          : current.paymentNote,
      updatedAt: now,
    };
    db.prepare(
      `INSERT INTO system_settings (key, value, updated_at)
       VALUES ('software_store_payment', ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(JSON.stringify(next), now);
    return next;
  },

  listSoftwareStoreItems(activeOnly = false): SoftwareStoreItemRecord[] {
    const sql = activeOnly
      ? `SELECT * FROM software_store_items WHERE is_active = 1 ORDER BY sort_order ASC, created_at DESC`
      : `SELECT * FROM software_store_items ORDER BY sort_order ASC, created_at DESC`;
    const rows = db.prepare(sql).all() as any[];
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      description: r.description,
      thumbnailUrl: r.thumbnail_url || '',
      downloadUrl: r.download_url || '',
      regularPriceBdt: Number(r.regular_price_bdt || 0),
      offerPriceBdt: Number(r.offer_price_bdt || 0),
      countdownEndAt: r.countdown_end_at ?? null,
      countdownLabel: r.countdown_label || 'স্পেশাল অফার শেষ হতে বাকি',
      sortOrder: Number(r.sort_order ?? 100),
      isActive: Boolean(r.is_active),
      updatedBy: r.updated_by ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  },

  getSoftwareStoreItemById(id: string): SoftwareStoreItemRecord | null {
    const r = db.prepare(`SELECT * FROM software_store_items WHERE id = ?`).get(id) as any;
    if (!r) return null;
    return {
      id: r.id,
      title: r.title,
      description: r.description,
      thumbnailUrl: r.thumbnail_url || '',
      downloadUrl: r.download_url || '',
      regularPriceBdt: Number(r.regular_price_bdt || 0),
      offerPriceBdt: Number(r.offer_price_bdt || 0),
      countdownEndAt: r.countdown_end_at ?? null,
      countdownLabel: r.countdown_label || 'স্পেশাল অফার শেষ হতে বাকি',
      sortOrder: Number(r.sort_order ?? 100),
      isActive: Boolean(r.is_active),
      updatedBy: r.updated_by ?? null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  },

  listPublicSoftwareStoreItems(ownerKey?: string, deviceHash?: string): SoftwareStorePublicItem[] {
    const items = this.listSoftwareStoreItems(true);
    const ordersBySoftware = new Map<string, any>();

    if (ownerKey || deviceHash) {
      const orderRows = db
        .prepare(
          `SELECT * FROM software_store_orders
           WHERE ${
             ownerKey && deviceHash
               ? 'owner_key = ? OR device_hash = ?'
               : ownerKey
                 ? 'owner_key = ?'
                 : 'device_hash = ?'
           }
           ORDER BY created_at DESC`
        )
        .all(
          ...(ownerKey && deviceHash
            ? [ownerKey, deviceHash]
            : ownerKey
              ? [ownerKey]
              : [deviceHash])
        ) as any[];
      for (const r of orderRows) {
        const existing = ordersBySoftware.get(r.software_id);
        if (!existing || (existing.status !== 'approved' && r.status === 'approved')) {
          ordersBySoftware.set(r.software_id, r);
        }
      }
    }

    return items.map((item) => {
      const order = ordersBySoftware.get(item.id);
      const isFree = item.offerPriceBdt <= 0;

      let accessStatus: SoftwareStorePublicItem['accessStatus'] = 'none';
      let deviceLockMessage: string | null = null;

      if (isFree) {
        accessStatus = 'approved';
      } else if (order) {
        if (order.status === 'approved') {
          const isViolationLocked = Boolean(order.device_locked_by_violation);
          const isDifferentDevice = Boolean(
            order.device_hash && deviceHash && order.device_hash !== deviceHash
          );
          if (isViolationLocked || isDifferentDevice) {
            accessStatus = 'device_locked';
            deviceLockMessage = isViolationLocked
              ? 'অন্য ডিভাইস থেকে ডাউনলোডের চেষ্টা ধরা পড়ায় এই অর্ডারটি নিরাপত্তার স্বার্থে স্বয়ংক্রিয়ভাবে লক করা হয়েছে। আনলক করতে আমাদের সাপোর্টে যোগাযোগ করুন।'
              : 'এই সফটওয়্যারটি অন্য একটি ডিভাইসে লক করা আছে। একই অর্ডার অন্য ডিভাইস থেকে ডাউনলোড করা যাবে না।';
          } else {
            accessStatus = 'approved';
          }
        } else if (order.status === 'pending') {
          accessStatus = 'pending';
        } else if (order.status === 'rejected') {
          accessStatus = 'rejected';
        }
      }

      const hasDownloadAccess = accessStatus === 'approved' && Boolean(item.downloadUrl?.trim());
      return {
        id: item.id,
        title: item.title,
        description: item.description,
        thumbnailUrl: item.thumbnailUrl || '',
        regularPriceBdt: item.regularPriceBdt,
        offerPriceBdt: item.offerPriceBdt,
        countdownEndAt: item.countdownEndAt,
        countdownLabel: item.countdownLabel,
        sortOrder: item.sortOrder,
        accessStatus,
        pendingTrxId: order?.status === 'pending' ? order.bkash_trx_id : null,
        rejectionReason: order?.status === 'rejected' ? order.admin_note || null : null,
        deviceLockMessage,
        // External source URL is strictly kept on the server; server.ts replaces this with a short-lived signed proxy URL.
        unlockedDownloadUrl: hasDownloadAccess && order?.id ? `proxy:${order.id}` : hasDownloadAccess && isFree ? 'proxy:free' : null,
        updatedAt: item.updatedAt,
      };
    });
  },

  getSoftwareStoreOrderForDownload(orderId: string): {
    id: string;
    softwareId: string;
    softwareTitle: string;
    buyerName: string;
    buyerEmail: string;
    status: SoftwareStoreOrderStatus;
    deviceHash: string | null;
    deviceLockedByViolation: boolean;
    deviceBlockedAttempts: number;
  } | null {
    const row = db
      .prepare(`SELECT * FROM software_store_orders WHERE id = ?`)
      .get(orderId) as any;
    if (!row) return null;
    return {
      id: row.id,
      softwareId: row.software_id,
      softwareTitle: row.software_title,
      buyerName: row.buyer_name,
      buyerEmail: row.buyer_email,
      status: row.status,
      deviceHash: row.device_hash || null,
      deviceLockedByViolation: Boolean(row.device_locked_by_violation),
      deviceBlockedAttempts: Number(row.device_blocked_attempts || 0),
    };
  },

  recordSoftwareStoreOrderDeviceViolation(orderId: string, blockedDeviceLabel: string): number {
    const now = new Date().toISOString();
    db.prepare(
      `UPDATE software_store_orders
       SET device_locked_by_violation = 1,
           device_blocked_attempts = COALESCE(device_blocked_attempts, 0) + 1,
           last_blocked_device_at = ?,
           last_blocked_device_label = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(now, blockedDeviceLabel.slice(0, 80), now, orderId);
    const row = db
      .prepare(`SELECT device_blocked_attempts FROM software_store_orders WHERE id = ?`)
      .get(orderId) as { device_blocked_attempts: number } | undefined;
    return Number(row?.device_blocked_attempts || 1);
  },

  createSoftwareStoreItem(
    input: {
      title: string;
      description: string;
      thumbnailUrl?: string;
      downloadUrl: string;
      regularPriceBdt: number;
      offerPriceBdt: number;
      countdownEndAt: string | null;
      countdownLabel?: string;
      sortOrder?: number;
      isActive?: boolean;
    },
    updatedBy: string
  ): SoftwareStoreItemRecord {
    const id = `sw-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();
    const maxRow = db
      .prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM software_store_items`)
      .get() as { m: number };
    const sortOrder =
      typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
        ? Math.max(1, Math.round(input.sortOrder))
        : (maxRow?.m ?? 0) + 1;

    db.prepare(
      `INSERT INTO software_store_items (
         id, title, description, thumbnail_url, download_url, regular_price_bdt, offer_price_bdt,
         countdown_end_at, countdown_label, sort_order, is_active, updated_by, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.title.trim().slice(0, 160),
      input.description.trim().slice(0, 2000),
      (input.thumbnailUrl || '').trim().slice(0, 1_500_000),
      input.downloadUrl.trim().slice(0, 1000),
      Math.max(0, Math.round(input.regularPriceBdt)),
      Math.max(0, Math.round(input.offerPriceBdt)),
      input.countdownEndAt || null,
      (input.countdownLabel || 'স্পেশাল অফার শেষ হতে বাকি').trim().slice(0, 100),
      sortOrder,
      input.isActive === false ? 0 : 1,
      updatedBy,
      now,
      now
    );
    return this.getSoftwareStoreItemById(id)!;
  },

  updateSoftwareStoreItem(
    id: string,
    updates: Partial<{
      title: string;
      description: string;
      thumbnailUrl: string;
      downloadUrl: string;
      regularPriceBdt: number;
      offerPriceBdt: number;
      countdownEndAt: string | null;
      countdownLabel: string;
      sortOrder: number;
      isActive: boolean;
    }>,
    updatedBy: string
  ): SoftwareStoreItemRecord | null {
    const existing = this.getSoftwareStoreItemById(id);
    if (!existing) return null;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE software_store_items SET
         title = ?,
         description = ?,
         thumbnail_url = ?,
         download_url = ?,
         regular_price_bdt = ?,
         offer_price_bdt = ?,
         countdown_end_at = ?,
         countdown_label = ?,
         sort_order = ?,
         is_active = ?,
         updated_by = ?,
         updated_at = ?
       WHERE id = ?`
    ).run(
      updates.title !== undefined ? updates.title.trim().slice(0, 160) : existing.title,
      updates.description !== undefined
        ? updates.description.trim().slice(0, 2000)
        : existing.description,
      updates.thumbnailUrl !== undefined
        ? updates.thumbnailUrl.trim().slice(0, 1_500_000)
        : existing.thumbnailUrl,
      updates.downloadUrl !== undefined
        ? updates.downloadUrl.trim().slice(0, 1000)
        : existing.downloadUrl,
      updates.regularPriceBdt !== undefined
        ? Math.max(0, Math.round(updates.regularPriceBdt))
        : existing.regularPriceBdt,
      updates.offerPriceBdt !== undefined
        ? Math.max(0, Math.round(updates.offerPriceBdt))
        : existing.offerPriceBdt,
      updates.countdownEndAt !== undefined ? updates.countdownEndAt : existing.countdownEndAt,
      updates.countdownLabel !== undefined
        ? updates.countdownLabel.trim().slice(0, 100)
        : existing.countdownLabel,
      updates.sortOrder !== undefined && Number.isFinite(updates.sortOrder)
        ? Math.max(1, Math.round(updates.sortOrder))
        : existing.sortOrder,
      updates.isActive !== undefined ? (updates.isActive ? 1 : 0) : existing.isActive ? 1 : 0,
      updatedBy,
      now,
      id
    );
    return this.getSoftwareStoreItemById(id);
  },

  deleteSoftwareStoreItem(id: string): boolean {
    const info = db.prepare(`DELETE FROM software_store_items WHERE id = ?`).run(id);
    return info.changes > 0;
  },

  listSoftwareStoreOrders(
    statusFilter: SoftwareStoreOrderStatus | 'all' = 'all'
  ): SoftwareStoreOrderRecord[] {
    const sql =
      statusFilter === 'all'
        ? `SELECT * FROM software_store_orders ORDER BY CASE WHEN device_locked_by_violation = 1 THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END, created_at DESC LIMIT 300`
        : `SELECT * FROM software_store_orders WHERE status = ? ORDER BY created_at DESC LIMIT 300`;
    const rows = (
      statusFilter === 'all' ? db.prepare(sql).all() : db.prepare(sql).all(statusFilter)
    ) as any[];

    return rows.map((r) => ({
      id: r.id,
      softwareId: r.software_id,
      softwareTitle: r.software_title,
      ownerKey: r.owner_key,
      buyerName: r.buyer_name,
      buyerEmail: r.buyer_email,
      bkashTrxId: r.bkash_trx_id,
      amountBdt: Number(r.amount_bdt || 0),
      status: r.status,
      adminNote: r.admin_note || '',
      reviewedBy: r.reviewed_by ?? null,
      reviewedAt: r.reviewed_at ?? null,
      deviceCode:
        typeof r.device_hash === 'string' && r.device_hash.length >= 8
          ? `DEV-${r.device_hash.slice(0, 8).toUpperCase()}`
          : null,
      deviceLabel: r.device_label || null,
      deviceBoundAt: r.device_bound_at ?? null,
      deviceLockedByViolation: Boolean(r.device_locked_by_violation),
      deviceBlockedAttempts: Number(r.device_blocked_attempts || 0),
      lastBlockedDeviceAt: r.last_blocked_device_at ?? null,
      lastBlockedDeviceLabel: r.last_blocked_device_label || null,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  },

  countPendingSoftwareStoreOrders(): number {
    const row = db
      .prepare(`SELECT COUNT(*) as count FROM software_store_orders WHERE status = 'pending'`)
      .get() as { count: number };
    return Number(row?.count || 0);
  },

  createSoftwareStoreOrder(input: {
    softwareId: string;
    ownerKey: string;
    buyerName: string;
    buyerEmail: string;
    bkashTrxId: string;
    deviceHash?: string;
    deviceLabel?: string;
  }):
    | { ok: true; order: SoftwareStoreOrderRecord }
    | {
        ok: false;
        code: 'not_found' | 'inactive' | 'duplicate_trx' | 'device_mismatch';
        message: string;
      } {
    const item = this.getSoftwareStoreItemById(input.softwareId);
    if (!item) {
      return { ok: false, code: 'not_found', message: 'নির্বাচিত সফটওয়্যারটি পাওয়া যায়নি।' };
    }
    if (!item.isActive) {
      return { ok: false, code: 'inactive', message: 'এই সফটওয়্যারটি বর্তমানে অর্ডারের জন্য বন্ধ রয়েছে।' };
    }

    const cleanTrx = input.bkashTrxId.trim().toUpperCase().slice(0, 60);
    const cleanEmail = input.buyerEmail.trim().toLowerCase().slice(0, 160);
    const cleanName = input.buyerName.trim().slice(0, 120);
    const cleanDeviceHash = (input.deviceHash || '').trim() || null;
    const cleanDeviceLabel = (input.deviceLabel || '').trim().slice(0, 80) || null;

    const dup = db
      .prepare(
        `SELECT id, status FROM software_store_orders
         WHERE lower(bkash_trx_id) = lower(?) AND status IN ('pending', 'approved')
         LIMIT 1`
      )
      .get(cleanTrx) as { id: string; status: string } | undefined;

    if (dup) {
      return {
        ok: false,
        code: 'duplicate_trx',
        message: 'এই bKash Transaction ID ইতিমধ্যে জমা দেওয়া হয়েছে। অনুগ্রহ করে অ্যাডমিন অনুমোদনের অপেক্ষা করুন অথবা সঠিক ID দিন।',
      };
    }

    if (cleanDeviceHash) {
      const otherDeviceOrder = db
        .prepare(
          `SELECT id, device_hash, device_label FROM software_store_orders
           WHERE lower(buyer_email) = lower(?) AND software_id = ? AND status IN ('pending', 'approved')
             AND device_hash IS NOT NULL AND device_hash != ?
           LIMIT 1`
        )
        .get(cleanEmail, item.id, cleanDeviceHash) as any;

      if (otherDeviceOrder) {
        const now = new Date().toISOString();
        db.prepare(
          `UPDATE software_store_orders
           SET device_locked_by_violation = 1,
               device_blocked_attempts = COALESCE(device_blocked_attempts, 0) + 1,
               last_blocked_device_at = ?,
               last_blocked_device_label = ?,
               updated_at = ?
           WHERE id = ?`
        ).run(now, cleanDeviceLabel || 'Unknown Device', now, otherDeviceOrder.id);

        return {
          ok: false,
          code: 'device_mismatch',
          message:
            'এই ইমেইলে ইতিমধ্যে অন্য একটি ডিভাইস থেকে এই সফটওয়্যারটি অর্ডার/নিবন্ধন করা হয়েছে। নিরাপত্তার স্বার্থে নতুন ডিভাইস থেকে আবেদন ব্লক ও লক করা হয়েছে।',
        };
      }
    }

    const id = `ord-${crypto.randomUUID().slice(0, 12)}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO software_store_orders (
         id, software_id, software_title, owner_key, buyer_name, buyer_email,
         bkash_trx_id, amount_bdt, status, admin_note,
         device_hash, device_label, device_bound_at,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', '', ?, ?, ?, ?, ?)`
    ).run(
      id,
      item.id,
      item.title,
      input.ownerKey,
      cleanName,
      cleanEmail,
      cleanTrx,
      item.offerPriceBdt,
      cleanDeviceHash,
      cleanDeviceLabel,
      cleanDeviceHash ? now : null,
      now,
      now
    );

    const row = db.prepare(`SELECT * FROM software_store_orders WHERE id = ?`).get(id) as any;
    return {
      ok: true,
      order: {
        id: row.id,
        softwareId: row.software_id,
        softwareTitle: row.software_title,
        ownerKey: row.owner_key,
        buyerName: row.buyer_name,
        buyerEmail: row.buyer_email,
        bkashTrxId: row.bkash_trx_id,
        amountBdt: Number(row.amount_bdt || 0),
        status: row.status,
        adminNote: row.admin_note || '',
        reviewedBy: row.reviewed_by ?? null,
        reviewedAt: row.reviewed_at ?? null,
        deviceCode:
          typeof row.device_hash === 'string' && row.device_hash.length >= 8
            ? `DEV-${row.device_hash.slice(0, 8).toUpperCase()}`
            : null,
        deviceLabel: row.device_label || null,
        deviceBoundAt: row.device_bound_at ?? null,
        deviceLockedByViolation: Boolean(row.device_locked_by_violation),
        deviceBlockedAttempts: Number(row.device_blocked_attempts || 0),
        lastBlockedDeviceAt: row.last_blocked_device_at ?? null,
        lastBlockedDeviceLabel: row.last_blocked_device_label || null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      },
    };
  },

  reviewSoftwareStoreOrder(
    orderId: string,
    status: 'approved' | 'rejected',
    reviewedBy: string,
    adminNote = ''
  ): SoftwareStoreOrderRecord | null {
    const existing = db
      .prepare(`SELECT * FROM software_store_orders WHERE id = ?`)
      .get(orderId) as any;
    if (!existing) return null;

    const now = new Date().toISOString();
    const cleanNote = adminNote.trim().slice(0, 500);

    db.prepare(
      `UPDATE software_store_orders
       SET status = ?, admin_note = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(status, cleanNote, reviewedBy, now, now, orderId);

    if (status === 'approved') {
      try {
        this.upsertVerifiedPurchase({
          email: existing.buyer_email,
          fullName: existing.buyer_name,
          purchaseType: 'software',
          productName: existing.software_title,
          orderId: existing.bkash_trx_id,
          source: 'manual',
          isActive: true,
          verifiedBy: reviewedBy,
          notes: `Approved from Software Store bKash Order (${existing.bkash_trx_id})`,
          purchasedAt: existing.created_at || now,
        });
      } catch {
        // Ignore duplicate/non-critical buyer registry sync errors
      }
    }

    const row = db.prepare(`SELECT * FROM software_store_orders WHERE id = ?`).get(orderId) as any;
    return {
      id: row.id,
      softwareId: row.software_id,
      softwareTitle: row.software_title,
      ownerKey: row.owner_key,
      buyerName: row.buyer_name,
      buyerEmail: row.buyer_email,
      bkashTrxId: row.bkash_trx_id,
      amountBdt: Number(row.amount_bdt || 0),
      status: row.status,
      adminNote: row.admin_note || '',
      reviewedBy: row.reviewed_by ?? null,
      reviewedAt: row.reviewed_at ?? null,
      deviceCode:
        typeof row.device_hash === 'string' && row.device_hash.length >= 8
          ? `DEV-${row.device_hash.slice(0, 8).toUpperCase()}`
          : null,
      deviceLabel: row.device_label || null,
      deviceBoundAt: row.device_bound_at ?? null,
      deviceLockedByViolation: Boolean(row.device_locked_by_violation),
      deviceBlockedAttempts: Number(row.device_blocked_attempts || 0),
      lastBlockedDeviceAt: row.last_blocked_device_at ?? null,
      lastBlockedDeviceLabel: row.last_blocked_device_label || null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  resetSoftwareStoreOrderDeviceLock(orderId: string): SoftwareStoreOrderRecord | null {
    const existing = db
      .prepare(`SELECT * FROM software_store_orders WHERE id = ?`)
      .get(orderId) as any;
    if (!existing) return null;

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE software_store_orders
       SET device_hash = NULL,
           device_label = NULL,
           device_bound_at = NULL,
           device_locked_by_violation = 0,
           device_blocked_attempts = 0,
           last_blocked_device_at = NULL,
           last_blocked_device_label = NULL,
           updated_at = ?
       WHERE id = ?`
    ).run(now, orderId);

    const row = db.prepare(`SELECT * FROM software_store_orders WHERE id = ?`).get(orderId) as any;
    return {
      id: row.id,
      softwareId: row.software_id,
      softwareTitle: row.software_title,
      ownerKey: row.owner_key,
      buyerName: row.buyer_name,
      buyerEmail: row.buyer_email,
      bkashTrxId: row.bkash_trx_id,
      amountBdt: Number(row.amount_bdt || 0),
      status: row.status,
      adminNote: row.admin_note || '',
      reviewedBy: row.reviewed_by ?? null,
      reviewedAt: row.reviewed_at ?? null,
      deviceCode: null,
      deviceLabel: null,
      deviceBoundAt: null,
      deviceLockedByViolation: false,
      deviceBlockedAttempts: 0,
      lastBlockedDeviceAt: null,
      lastBlockedDeviceLabel: null,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  },

  deleteSoftwareStoreOrder(orderId: string): boolean {
    const info = db.prepare(`DELETE FROM software_store_orders WHERE id = ?`).run(orderId);
    return info.changes > 0;
  },

  verifySoftwareStoreAccessByEmailAndTrx(
    email: string,
    bkashTrxId: string,
    viewerOwnerKey?: string,
    deviceContext?: { deviceHash: string; deviceLabel: string }
  ): {
    verified: boolean;
    status: 'not_found' | SoftwareStoreOrderStatus | 'device_locked';
    softwareId?: string;
    softwareTitle?: string;
    buyerName?: string;
    buyerEmail?: string;
    downloadUrl?: string | null;
    adminNote?: string;
    violationTriggered?: boolean;
    blockedAttempts?: number;
    message?: string;
  } {
    const cleanEmail = email.trim().toLowerCase();
    const cleanTrx = bkashTrxId.trim().toLowerCase();
    const row = db
      .prepare(
        `SELECT * FROM software_store_orders
         WHERE lower(buyer_email) = ? AND lower(bkash_trx_id) = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(cleanEmail, cleanTrx) as any;

    if (!row) {
      return { verified: false, status: 'not_found' };
    }

    if (row.status === 'pending') {
      return {
        verified: false,
        status: 'pending',
        softwareId: row.software_id,
        softwareTitle: row.software_title,
      };
    }

    if (row.status === 'rejected') {
      return {
        verified: false,
        status: 'rejected',
        softwareId: row.software_id,
        softwareTitle: row.software_title,
        adminNote: row.admin_note || '',
      };
    }

    const incomingHash = deviceContext?.deviceHash || '';
    const incomingLabel = (deviceContext?.deviceLabel || 'Unknown Device').slice(0, 80);

    if (row.device_locked_by_violation) {
      const now = new Date().toISOString();
      const nextAttempts = Number(row.device_blocked_attempts || 0) + 1;
      db.prepare(
        `UPDATE software_store_orders
         SET device_blocked_attempts = ?,
             last_blocked_device_at = ?,
             last_blocked_device_label = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(nextAttempts, now, incomingLabel, now, row.id);

      return {
        verified: false,
        status: 'device_locked',
        softwareId: row.software_id,
        softwareTitle: row.software_title,
        buyerName: row.buyer_name,
        buyerEmail: row.buyer_email,
        downloadUrl: null,
        blockedAttempts: nextAttempts,
        message:
          'অন্য ডিভাইস থেকে ডাউনলোডের চেষ্টা ধরা পড়ায় এই অর্ডারটি স্বয়ংক্রিয়ভাবে লক করা হয়েছে। বৈধ ক্রেতা হলে অনুগ্রহ করে অ্যাডমিনের সাথে যোগাযোগ করুন।',
      };
    }

    if (row.device_hash && incomingHash && row.device_hash !== incomingHash) {
      const now = new Date().toISOString();
      const nextAttempts = Number(row.device_blocked_attempts || 0) + 1;
      db.prepare(
        `UPDATE software_store_orders
         SET device_locked_by_violation = 1,
             device_blocked_attempts = ?,
             last_blocked_device_at = ?,
             last_blocked_device_label = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(nextAttempts, now, incomingLabel, now, row.id);

      return {
        verified: false,
        status: 'device_locked',
        softwareId: row.software_id,
        softwareTitle: row.software_title,
        buyerName: row.buyer_name,
        buyerEmail: row.buyer_email,
        downloadUrl: null,
        violationTriggered: true,
        blockedAttempts: nextAttempts,
        message:
          'সতর্কতা: এই সফটওয়্যারটি ইতিমধ্যে অন্য একটি ডিভাইসে নিবন্ধিত রয়েছে। অন্য ডিভাইস থেকে ডাউনলোডের চেষ্টা করার কারণে অর্ডারটি স্বয়ংক্রিয়ভাবে লক করে দেওয়া হয়েছে!',
      };
    }

    if (!row.device_hash && incomingHash) {
      const now = new Date().toISOString();
      db.prepare(
        `UPDATE software_store_orders
         SET device_hash = ?, device_label = ?, device_bound_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(incomingHash, incomingLabel, now, now, row.id);
    }

    if (
      viewerOwnerKey &&
      viewerOwnerKey !== row.owner_key &&
      (!row.device_hash || row.device_hash === incomingHash)
    ) {
      db.prepare(`UPDATE software_store_orders SET owner_key = ? WHERE id = ?`).run(
        viewerOwnerKey,
        row.id
      );
    }

    const item = this.getSoftwareStoreItemById(row.software_id);
    return {
      verified: true,
      status: 'approved',
      softwareId: row.software_id,
      softwareTitle: row.software_title,
      buyerName: row.buyer_name,
      buyerEmail: row.buyer_email,
      downloadUrl: item?.downloadUrl?.trim() ? `proxy:${row.id}` : null,
    };
  },
};


