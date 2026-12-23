import {
  AlertCircle,
  BookOpen,
  Bot,
  Building2,
  Check,
  ClipboardList,
  FileText,
  FolderArchive,
  Headphones,
  Image as ImageIcon,
  KeyRound,
  LifeBuoy,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sliders,
  Trash2,
  Upload,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { api } from '../lib/api';
import { toast } from '../lib/toast';
import {
  KNOWLEDGE_CATEGORIES,
  SOFTWARE_RESOURCE_CATEGORIES,
  type AdminOverview,
  type CourseRecord,
  type FeatureSettings,
  type KnowledgeEntry,
  type SoftwareResourceCategory,
  type SoftwareResourceRecord,
  type SupportAuditLogEntry,
  type SupportQueueCounts,
  type SupportStaffRole,
  type User,
  type VoiceLanguagePreference,
} from '../types';
import { AdminSecurityTab } from './AdminSecurityTab';
import { LiveSupportAdminTab } from './LiveSupportAdminTab';
import { SoftwareStoreAdminTab } from './SoftwareStoreAdminTab';
import { SupportDeskTab } from './SupportDeskTab';
import { TeamInvitationsTab } from './TeamInvitationsTab';
import { VerifiedBuyersTab } from './VerifiedBuyersTab';

export type AdminTab =
  | 'support'
  | 'live_support'
  | 'team'
  | 'courses'
  | 'resources'
  | 'software_store'
  | 'profile'
  | 'knowledge'
  | 'ai'
  | 'users'
  | 'verified_students'
  | 'limits'
  | 'audit'
  | 'security';

interface AdminModalProps {
  open: boolean;
  initialTab?: AdminTab;
  onClose: () => void;
  currentUser: User;
  onSettingsUpdated: () => void;
  onOpenLiveRoom: (sessionId: string, asRole: 'officer' | 'monitor') => void;
  inline?: boolean;
  hideSupportTabs?: boolean;
  requestedTabSignal?: { tab: AdminTab; seq: number } | null;
  externalRefreshPulse?: number;
  externalPendingPaidCount?: number;
  externalPendingStoreCount?: number;
}

const EMPTY_COURSE_DRAFT = {
  name: '',
  introduction: '',
  whatStudentsLearn: '',
  initialTopics: '',
  detailedSyllabus: 'Not yet configured',
  practicalProjects: 'Not yet configured',
  softwareAndTools: 'Not yet configured',
  beginnerRequirements: 'Not yet configured',
  learningOutcomes: '',
  classStructure: 'Not yet configured',
  studentSupport: '',
  faqs: 'Not yet configured',
  duration: 'Not yet configured',
  fee: 'Not yet configured',
  certificateInfo: 'Not yet configured',
  admissionRequirements: 'Not yet configured',
  classSchedule: 'Not yet configured',
  isApproved: true,
};

const EMPTY_RESOURCE_DRAFT = {
  name: '',
  category: 'organization_tool' as SoftwareResourceCategory,
  purpose: '',
  instructions: '',
  supportedEnvironment: '',
  outputLocation: '',
  troubleshooting: '',
  fileStructure: '',
  documentationRef: '',
  isApproved: true,
};

const RESOURCE_CATEGORY_LABELS: Record<SoftwareResourceCategory, string> = {
  organization_tool: 'Organization Tool',
  zip_package: 'ZIP Package',
  pdf_guide: 'PDF Guide',
  software_guide: 'Software Guide',
};

interface AdminTabTheme {
  activeBtn: string;
  inactiveBtn: string;
  iconInactive: string;
  headerIcon: string;
  headerSurface: string;
}

const ADMIN_TAB_THEMES: Record<AdminTab, AdminTabTheme> = {
  support: {
    activeBtn:
      'border-teal-400 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm',
    inactiveBtn:
      'border-teal-200/80 bg-teal-50/75 text-teal-900 hover:border-teal-300 hover:bg-teal-100/80 dark:border-teal-800/60 dark:bg-teal-950/35 dark:text-teal-100 dark:hover:border-teal-600/80 dark:hover:bg-teal-900/50',
    iconInactive: 'bg-teal-100 text-teal-700 dark:bg-teal-900/70 dark:text-teal-300',
    headerIcon: 'bg-gradient-to-br from-teal-600 to-emerald-600 text-white shadow-xs',
    headerSurface:
      'border-teal-200/70 bg-teal-50/55 dark:border-teal-800/50 dark:bg-teal-950/25',
  },
  live_support: {
    activeBtn:
      'border-cyan-400 bg-gradient-to-r from-cyan-600 to-sky-600 text-white shadow-sm',
    inactiveBtn:
      'border-cyan-200/80 bg-cyan-50/75 text-cyan-900 hover:border-cyan-300 hover:bg-cyan-100/80 dark:border-cyan-800/60 dark:bg-cyan-950/35 dark:text-cyan-100 dark:hover:border-cyan-600/80 dark:hover:bg-cyan-900/50',
    iconInactive: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/70 dark:text-cyan-300',
    headerIcon: 'bg-gradient-to-br from-cyan-600 to-sky-600 text-white shadow-xs',
    headerSurface:
      'border-cyan-200/70 bg-cyan-50/55 dark:border-cyan-800/50 dark:bg-cyan-950/25',
  },
  team: {
    activeBtn:
      'border-violet-400 bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm',
    inactiveBtn:
      'border-violet-200/80 bg-violet-50/75 text-violet-900 hover:border-violet-300 hover:bg-violet-100/80 dark:border-violet-800/60 dark:bg-violet-950/35 dark:text-violet-100 dark:hover:border-violet-600/80 dark:hover:bg-violet-900/50',
    iconInactive: 'bg-violet-100 text-violet-700 dark:bg-violet-900/70 dark:text-violet-300',
    headerIcon: 'bg-gradient-to-br from-violet-600 to-purple-600 text-white shadow-xs',
    headerSurface:
      'border-violet-200/70 bg-violet-50/55 dark:border-violet-800/50 dark:bg-violet-950/25',
  },
  courses: {
    activeBtn:
      'border-emerald-400 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm',
    inactiveBtn:
      'border-emerald-200/80 bg-emerald-50/75 text-emerald-900 hover:border-emerald-300 hover:bg-emerald-100/80 dark:border-emerald-800/60 dark:bg-emerald-950/35 dark:text-emerald-100 dark:hover:border-emerald-600/80 dark:hover:bg-emerald-900/50',
    iconInactive:
      'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/70 dark:text-emerald-300',
    headerIcon: 'bg-gradient-to-br from-emerald-600 to-teal-600 text-white shadow-xs',
    headerSurface:
      'border-emerald-200/70 bg-emerald-50/55 dark:border-emerald-800/50 dark:bg-emerald-950/25',
  },
  resources: {
    activeBtn:
      'border-blue-400 bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm',
    inactiveBtn:
      'border-blue-200/80 bg-blue-50/75 text-blue-900 hover:border-blue-300 hover:bg-blue-100/80 dark:border-blue-800/60 dark:bg-blue-950/35 dark:text-blue-100 dark:hover:border-blue-600/80 dark:hover:bg-blue-900/50',
    iconInactive: 'bg-blue-100 text-blue-700 dark:bg-blue-900/70 dark:text-blue-300',
    headerIcon: 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-xs',
    headerSurface:
      'border-blue-200/70 bg-blue-50/55 dark:border-blue-800/50 dark:bg-blue-950/25',
  },
  software_store: {
    activeBtn:
      'border-rose-400 bg-gradient-to-r from-rose-600 to-pink-600 text-white shadow-sm',
    inactiveBtn:
      'border-rose-200/80 bg-rose-50/75 text-rose-900 hover:border-rose-300 hover:bg-rose-100/80 dark:border-rose-800/60 dark:bg-rose-950/35 dark:text-rose-100 dark:hover:border-rose-600/80 dark:hover:bg-rose-900/50',
    iconInactive: 'bg-rose-100 text-rose-700 dark:bg-rose-900/70 dark:text-rose-300',
    headerIcon: 'bg-gradient-to-br from-rose-600 to-pink-600 text-white shadow-xs',
    headerSurface:
      'border-rose-200/70 bg-rose-50/55 dark:border-rose-800/50 dark:bg-rose-950/25',
  },
  profile: {
    activeBtn:
      'border-amber-400 bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm',
    inactiveBtn:
      'border-amber-200/80 bg-amber-50/75 text-amber-900 hover:border-amber-300 hover:bg-amber-100/80 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100 dark:hover:border-amber-600/80 dark:hover:bg-amber-900/50',
    iconInactive: 'bg-amber-100 text-amber-700 dark:bg-amber-900/70 dark:text-amber-300',
    headerIcon: 'bg-gradient-to-br from-amber-600 to-orange-600 text-white shadow-xs',
    headerSurface:
      'border-amber-200/70 bg-amber-50/55 dark:border-amber-800/50 dark:bg-amber-950/25',
  },
  knowledge: {
    activeBtn:
      'border-sky-400 bg-gradient-to-r from-sky-600 to-cyan-600 text-white shadow-sm',
    inactiveBtn:
      'border-sky-200/80 bg-sky-50/75 text-sky-900 hover:border-sky-300 hover:bg-sky-100/80 dark:border-sky-800/60 dark:bg-sky-950/35 dark:text-sky-100 dark:hover:border-sky-600/80 dark:hover:bg-sky-900/50',
    iconInactive: 'bg-sky-100 text-sky-700 dark:bg-sky-900/70 dark:text-sky-300',
    headerIcon: 'bg-gradient-to-br from-sky-600 to-cyan-600 text-white shadow-xs',
    headerSurface:
      'border-sky-200/70 bg-sky-50/55 dark:border-sky-800/50 dark:bg-sky-950/25',
  },
  ai: {
    activeBtn:
      'border-indigo-400 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm',
    inactiveBtn:
      'border-indigo-200/80 bg-indigo-50/75 text-indigo-900 hover:border-indigo-300 hover:bg-indigo-100/80 dark:border-indigo-800/60 dark:bg-indigo-950/35 dark:text-indigo-100 dark:hover:border-indigo-600/80 dark:hover:bg-indigo-900/50',
    iconInactive: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-300',
    headerIcon: 'bg-gradient-to-br from-indigo-600 to-violet-600 text-white shadow-xs',
    headerSurface:
      'border-indigo-200/70 bg-indigo-50/55 dark:border-indigo-800/50 dark:bg-indigo-950/25',
  },
  users: {
    activeBtn:
      'border-teal-400 bg-gradient-to-r from-cyan-600 to-teal-600 text-white shadow-sm',
    inactiveBtn:
      'border-teal-200/80 bg-cyan-50/75 text-cyan-900 hover:border-teal-300 hover:bg-cyan-100/80 dark:border-teal-800/60 dark:bg-cyan-950/35 dark:text-cyan-100 dark:hover:border-teal-600/80 dark:hover:bg-cyan-900/50',
    iconInactive: 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/70 dark:text-cyan-300',
    headerIcon: 'bg-gradient-to-br from-cyan-600 to-teal-600 text-white shadow-xs',
    headerSurface:
      'border-teal-200/70 bg-cyan-50/55 dark:border-teal-800/50 dark:bg-cyan-950/25',
  },
  verified_students: {
    activeBtn:
      'border-emerald-400 bg-gradient-to-r from-green-600 to-emerald-600 text-white shadow-sm',
    inactiveBtn:
      'border-green-200/80 bg-green-50/75 text-green-900 hover:border-green-300 hover:bg-green-100/80 dark:border-green-800/60 dark:bg-green-950/35 dark:text-green-100 dark:hover:border-green-600/80 dark:hover:bg-green-900/50',
    iconInactive: 'bg-green-100 text-green-700 dark:bg-green-900/70 dark:text-green-300',
    headerIcon: 'bg-gradient-to-br from-green-600 to-emerald-600 text-white shadow-xs',
    headerSurface:
      'border-green-200/70 bg-green-50/55 dark:border-green-800/50 dark:bg-green-950/25',
  },
  limits: {
    activeBtn:
      'border-orange-400 bg-gradient-to-r from-orange-600 to-amber-600 text-white shadow-sm',
    inactiveBtn:
      'border-orange-200/80 bg-orange-50/75 text-orange-900 hover:border-orange-300 hover:bg-orange-100/80 dark:border-orange-800/60 dark:bg-orange-950/35 dark:text-orange-100 dark:hover:border-orange-600/80 dark:hover:bg-orange-900/50',
    iconInactive: 'bg-orange-100 text-orange-700 dark:bg-orange-900/70 dark:text-orange-300',
    headerIcon: 'bg-gradient-to-br from-orange-600 to-amber-600 text-white shadow-xs',
    headerSurface:
      'border-orange-200/70 bg-orange-50/55 dark:border-orange-800/50 dark:bg-orange-950/25',
  },
  audit: {
    activeBtn:
      'border-indigo-400 bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm',
    inactiveBtn:
      'border-indigo-200/80 bg-indigo-50/75 text-indigo-900 hover:border-indigo-300 hover:bg-indigo-100/80 dark:border-indigo-800/60 dark:bg-indigo-950/35 dark:text-indigo-100 dark:hover:border-indigo-600/80 dark:hover:bg-indigo-900/50',
    iconInactive: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/70 dark:text-indigo-300',
    headerIcon: 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white shadow-xs',
    headerSurface:
      'border-indigo-200/70 bg-indigo-50/55 dark:border-indigo-800/50 dark:bg-indigo-950/25',
  },
  security: {
    activeBtn:
      'border-amber-400 bg-gradient-to-r from-amber-600 to-rose-600 text-white shadow-sm',
    inactiveBtn:
      'border-amber-200/80 bg-amber-50/75 text-amber-900 hover:border-amber-300 hover:bg-amber-100/80 dark:border-amber-800/60 dark:bg-amber-950/35 dark:text-amber-100 dark:hover:border-amber-600/80 dark:hover:bg-amber-900/50',
    iconInactive: 'bg-amber-100 text-amber-700 dark:bg-amber-900/70 dark:text-amber-300',
    headerIcon: 'bg-gradient-to-br from-amber-600 to-rose-600 text-white shadow-xs',
    headerSurface:
      'border-amber-200/70 bg-amber-50/55 dark:border-amber-800/50 dark:bg-amber-950/25',
  },
};

const ITEM_TAB_PALETTES = [
  {
    active: 'border-emerald-400 bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-sm',
    inactive:
      'border-emerald-200/90 bg-emerald-50/85 text-emerald-900 hover:border-emerald-400 hover:bg-emerald-100 dark:border-emerald-700/70 dark:bg-emerald-950/45 dark:text-emerald-200 dark:hover:border-emerald-500 dark:hover:bg-emerald-900/60',
  },
  {
    active: 'border-sky-400 bg-gradient-to-r from-sky-600 to-blue-600 text-white shadow-sm',
    inactive:
      'border-sky-200/90 bg-sky-50/85 text-sky-900 hover:border-sky-400 hover:bg-sky-100 dark:border-sky-700/70 dark:bg-sky-950/45 dark:text-sky-200 dark:hover:border-sky-500 dark:hover:bg-sky-900/60',
  },
  {
    active: 'border-violet-400 bg-gradient-to-r from-violet-600 to-purple-600 text-white shadow-sm',
    inactive:
      'border-violet-200/90 bg-violet-50/85 text-violet-900 hover:border-violet-400 hover:bg-violet-100 dark:border-violet-700/70 dark:bg-violet-950/45 dark:text-violet-200 dark:hover:border-violet-500 dark:hover:bg-violet-900/60',
  },
  {
    active: 'border-cyan-400 bg-gradient-to-r from-cyan-600 to-teal-600 text-white shadow-sm',
    inactive:
      'border-cyan-200/90 bg-cyan-50/85 text-cyan-900 hover:border-cyan-400 hover:bg-cyan-100 dark:border-cyan-700/70 dark:bg-cyan-950/45 dark:text-cyan-200 dark:hover:border-cyan-500 dark:hover:bg-cyan-900/60',
  },
  {
    active: 'border-amber-400 bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-sm',
    inactive:
      'border-amber-200/90 bg-amber-50/85 text-amber-900 hover:border-amber-400 hover:bg-amber-100 dark:border-amber-700/70 dark:bg-amber-950/45 dark:text-amber-200 dark:hover:border-amber-500 dark:hover:bg-amber-900/60',
  },
  {
    active: 'border-rose-400 bg-gradient-to-r from-rose-600 to-pink-600 text-white shadow-sm',
    inactive:
      'border-rose-200/90 bg-rose-50/85 text-rose-900 hover:border-rose-400 hover:bg-rose-100 dark:border-rose-700/70 dark:bg-rose-950/45 dark:text-rose-200 dark:hover:border-rose-500 dark:hover:bg-rose-900/60',
  },
];

export function AdminModal({
  open,
  initialTab = 'courses',
  onClose,
  currentUser,
  onSettingsUpdated,
  onOpenLiveRoom,
  inline = false,
  hideSupportTabs = false,
  requestedTabSignal = null,
  externalRefreshPulse = 0,
  externalPendingPaidCount,
  externalPendingStoreCount,
}: AdminModalProps) {
  const isSuperAdmin =
    currentUser.role === 'admin' || currentUser.supportRole === 'super_admin';
  const canManageTeam =
    isSuperAdmin ||
    (currentUser.supportRole === 'admin' && Boolean(currentUser.canManageInvitations));
  const [tab, setTab] = useState<AdminTab>(
    isSuperAdmin
      ? hideSupportTabs && (initialTab === 'support' || initialTab === 'live_support')
        ? 'courses'
        : initialTab
      : canManageTeam && initialTab === 'team'
        ? 'team'
        : hideSupportTabs && canManageTeam
          ? 'team'
          : initialTab === 'live_support'
            ? 'live_support'
            : 'support'
  );
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [supportCounts, setSupportCounts] = useState<SupportQueueCounts | null>(null);
  const [pendingStoreOrders, setPendingStoreOrders] = useState<number>(0);
  const [pendingPaidRequests, setPendingPaidRequests] = useState<number>(0);
  const [auditLogs, setAuditLogs] = useState<SupportAuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [websiteSync, setWebsiteSync] = useState<{
    sourceBaseUrl: string;
    lastSyncedAt: string | null;
    recordCount: number;
    lastError: string | null;
  } | null>(null);
  const [websiteSyncing, setWebsiteSyncing] = useState(false);
  const [userTierFilter, setUserTierFilter] = useState<'all' | 'paid' | 'free'>('all');
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    toast.success(msg);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      noticeTimerRef.current = null;
      setNotice(null);
    }, 2800);
  }, []);

  useEffect(() => {
    if (error) {
      toast.error(error);
    }
  }, [error]);

  // Company & Creator profile state
  const [companyName, setCompanyName] = useState('Haidar Bhai 1 Digital Network');
  const [productName, setProductName] = useState('Haidar Bhai 1 Digital Network AI Engine');
  const [companyDescription, setCompanyDescription] = useState('');
  const [projectCreatorName, setProjectCreatorName] = useState('');
  const [founderOrRepresentative, setFounderOrRepresentative] = useState('');
  const [projectDevelopmentInfo, setProjectDevelopmentInfo] = useState('');
  const [contactPerson, setContactPerson] = useState('Md. Haidar Ali');
  const [contactPhone, setContactPhone] = useState('01738138857');
  const [contactEmail, setContactEmail] = useState('mdhaideralirangpur@gmail.com');
  const [contactAddress, setContactAddress] = useState('Rangpur, Gangachara, Bangladesh');
  const [logoUrl, setLogoUrl] = useState('');
  const [logoPreviewError, setLogoPreviewError] = useState(false);

  // Course editor state
  const [selectedCourseId, setSelectedCourseId] = useState<string>('new');
  const [courseDraft, setCourseDraft] = useState({ ...EMPTY_COURSE_DRAFT });

  // Software Resource / ZIP / PDF editor state
  const [selectedResourceId, setSelectedResourceId] = useState<string>('new');
  const [resourceDraft, setResourceDraft] = useState({ ...EMPTY_RESOURCE_DRAFT });
  const [inspectingFile, setInspectingFile] = useState(false);

  // Knowledge form state
  const [editingEntry, setEditingEntry] = useState<KnowledgeEntry | null>(null);
  const [kCategory, setKCategory] = useState<string>(KNOWLEDGE_CATEGORIES[6]);
  const [kTitle, setKTitle] = useState('');
  const [kContent, setKContent] = useState('');
  const [kVerified, setKVerified] = useState(true);

  // Settings form state
  const [systemInstructions, setSystemInstructions] = useState('');
  const [defaultModel, setDefaultModel] = useState('gemini-4-hydrogen');
  const [defaultVoiceLanguage, setDefaultVoiceLanguage] = useState<VoiceLanguagePreference>('bn');
  const [maxRpm, setMaxRpm] = useState(30);
  const [dailyImageLimit, setDailyImageLimit] = useState(2);
  const [featureSettings, setFeatureSettings] = useState<FeatureSettings | null>(null);

  const hydrateCourseForm = (course: CourseRecord | null) => {
    if (!course) {
      setSelectedCourseId('new');
      setCourseDraft({ ...EMPTY_COURSE_DRAFT });
      return;
    }
    setSelectedCourseId(course.id);
    setCourseDraft({
      name: course.name,
      introduction: course.introduction,
      whatStudentsLearn: course.whatStudentsLearn,
      initialTopics: course.initialTopics,
      detailedSyllabus: course.detailedSyllabus,
      practicalProjects: course.practicalProjects,
      softwareAndTools: course.softwareAndTools,
      beginnerRequirements: course.beginnerRequirements,
      learningOutcomes: course.learningOutcomes,
      classStructure: course.classStructure,
      studentSupport: course.studentSupport,
      faqs: course.faqs,
      duration: course.duration,
      fee: course.fee,
      certificateInfo: course.certificateInfo,
      admissionRequirements: course.admissionRequirements,
      classSchedule: course.classSchedule,
      isApproved: course.isApproved,
    });
  };

  const hydrateResourceForm = (resource: SoftwareResourceRecord | null) => {
    if (!resource) {
      setSelectedResourceId('new');
      setResourceDraft({ ...EMPTY_RESOURCE_DRAFT });
      return;
    }
    setSelectedResourceId(resource.id);
    setResourceDraft({
      name: resource.name,
      category: resource.category,
      purpose: resource.purpose,
      instructions: resource.instructions,
      supportedEnvironment: resource.supportedEnvironment,
      outputLocation: resource.outputLocation,
      troubleshooting: resource.troubleshooting,
      fileStructure: resource.fileStructure,
      documentationRef: resource.documentationRef,
      isApproved: resource.isApproved,
    });
  };

  const loadOverview = async (preferredCourseId?: string, preferredResourceId?: string) => {
    if (!isSuperAdmin) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const data = await api.getAdminOverview();
      setOverview(data);
      setPendingPaidRequests(data.pendingPaidRequestsCount ?? 0);
      if (typeof data.pendingStoreOrdersCount === 'number') {
        setPendingStoreOrders(data.pendingStoreOrdersCount);
      }

      // Profile
      setCompanyName(data.companyProfile.companyName);
      setProductName(data.companyProfile.productName);
      setCompanyDescription(data.companyProfile.companyDescription);
      setProjectCreatorName(data.companyProfile.projectCreatorName);
      setFounderOrRepresentative(data.companyProfile.founderOrRepresentative);
      setProjectDevelopmentInfo(data.companyProfile.projectDevelopmentInfo);
      setContactPerson(data.companyProfile.contactPerson || '');
      setContactPhone(data.companyProfile.contactPhone || '');
      setContactEmail(data.companyProfile.contactEmail || '');
      setContactAddress(data.companyProfile.contactAddress || '');
      setLogoUrl(data.companyProfile.logoUrl || '');
      setLogoPreviewError(false);

      // Courses
      if (data.courses.length > 0) {
        const targetId = preferredCourseId || selectedCourseId;
        const match =
          targetId !== 'new' ? data.courses.find((c) => c.id === targetId) : undefined;
        hydrateCourseForm(match || data.courses[0]);
      } else {
        hydrateCourseForm(null);
      }

      // Software Resources
      if (data.softwareResources?.length > 0) {
        const targetResId = preferredResourceId || selectedResourceId;
        const resMatch =
          targetResId !== 'new'
            ? data.softwareResources.find((r) => r.id === targetResId)
            : undefined;
        hydrateResourceForm(resMatch || data.softwareResources[0]);
      } else {
        hydrateResourceForm(null);
      }

      // Settings
      setSystemInstructions(data.settings.systemInstructions);
      setDefaultModel(data.settings.defaultModel);
      setDefaultVoiceLanguage(data.settings.defaultVoiceLanguage || 'bn');
      setMaxRpm(data.settings.maxRequestsPerMinute);
      setDailyImageLimit(data.settings.dailyImageLimit);
      setFeatureSettings(data.settings.featureSettings);

      // Pending software store bKash order count badge
      api
        .getAdminSoftwareStore('pending')
        .then((storeRes) => {
          setPendingStoreOrders((storeRes.orders || []).length);
        })
        .catch(() => {});

      api
        .getWebsiteSyncStatus()
        .then((res) => setWebsiteSync(res.sync))
        .catch(() => {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load administrator data.');
    } finally {
      setLoading(false);
    }
  };

  const loadAuditLogs = useCallback(async () => {
    if (!isSuperAdmin) return;
    setAuditLoading(true);
    setError(null);
    try {
      const res = await api.getSupportAuditLogs(100);
      setAuditLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load support audit logs.');
    } finally {
      setAuditLoading(false);
    }
  }, [isSuperAdmin]);

  const isVisible = open || inline;

  useEffect(() => {
    if (isVisible) {
      if (isSuperAdmin) {
        const nextTab = initialTab === 'knowledge' ? 'courses' : initialTab;
        setTab(
          hideSupportTabs && (nextTab === 'support' || nextTab === 'live_support')
            ? 'courses'
            : nextTab
        );
      } else if (canManageTeam && (initialTab === 'team' || hideSupportTabs)) {
        setTab('team');
      } else if (initialTab === 'live_support' && !hideSupportTabs) {
        setTab('live_support');
      } else {
        setTab('support');
      }
      setNotice(null);
      setError(null);
      if (isSuperAdmin) {
        void loadOverview();
      } else {
        setLoading(false);
      }
    }
  }, [isVisible, initialTab, isSuperAdmin, canManageTeam, hideSupportTabs]);

  useEffect(() => {
    if (isVisible && isSuperAdmin && tab === 'audit') {
      void loadAuditLogs();
    }
  }, [isVisible, isSuperAdmin, tab, loadAuditLogs]);

  useEffect(() => {
    if (!requestedTabSignal || !isVisible) return;
    if (isSuperAdmin) {
      setTab(requestedTabSignal.tab);
    }
  }, [requestedTabSignal, isVisible, isSuperAdmin]);

  useEffect(() => {
    if (typeof externalPendingPaidCount === 'number') {
      setPendingPaidRequests(externalPendingPaidCount);
    }
  }, [externalPendingPaidCount]);

  useEffect(() => {
    if (typeof externalPendingStoreCount === 'number') {
      setPendingStoreOrders(externalPendingStoreCount);
    }
  }, [externalPendingStoreCount]);

  if (!isVisible) return null;

  const handleSaveProfile = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.updateCompanyProfile({
        companyName,
        productName,
        companyDescription,
        projectCreatorName,
        founderOrRepresentative,
        projectDevelopmentInfo,
        contactPerson,
        contactPhone,
        contactEmail,
        contactAddress,
        logoUrl,
      });
      showNotice('Official company, contact & creator profile saved.');
      onSettingsUpdated();
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update company profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveCourse = async () => {
    setError(null);
    setSaving(true);
    try {
      if (selectedCourseId === 'new') {
        const res = await api.createCourse(courseDraft);
        showNotice(`Course "${res.course.name}" added.`);
        onSettingsUpdated();
        await loadOverview(res.course.id);
      } else {
        const res = await api.updateCourse(selectedCourseId, courseDraft);
        showNotice(`Course "${res.course.name}" saved.`);
        onSettingsUpdated();
        await loadOverview(res.course.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save course.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCourse = async (course: CourseRecord) => {
    setError(null);
    setSaving(true);
    try {
      await api.deleteCourse(course.id);
      showNotice(`Course "${course.name}" deleted.`);
      onSettingsUpdated();
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete course.');
    } finally {
      setSaving(false);
    }
  };

  const handleInspectResourceFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 4.5 * 1024 * 1024) {
      setError('Uploaded resource package must be under 4.5 MB.');
      return;
    }
    setError(null);
    setInspectingFile(true);
    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const base64Data = btoa(binary);
      const res = await api.inspectResourceFile({ fileName: file.name, base64Data });
      setResourceDraft((prev) => ({
        ...prev,
        name: prev.name.trim() || file.name.replace(/\.[^.]+$/, ''),
        category:
          prev.category === 'organization_tool' && res.inspected.detectedCategory !== 'organization_tool'
            ? res.inspected.detectedCategory
            : prev.category,
        documentationRef: prev.documentationRef.trim() || res.inspected.fileName,
        fileStructure: res.inspected.fileStructure,
        instructions: prev.instructions.trim()
          ? `${prev.instructions}\n\n[Auto-inspected ${res.inspected.fileName}]\n${res.inspected.extractedSummary}`
          : res.inspected.extractedSummary,
      }));
      showNotice(`Inspected "${res.inspected.fileName}" safely without execution.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to inspect uploaded file.');
    } finally {
      setInspectingFile(false);
    }
  };

  const handleSaveResource = async () => {
    setError(null);
    setSaving(true);
    try {
      if (selectedResourceId === 'new') {
        const res = await api.createResource(resourceDraft);
        showNotice(`Resource "${res.resource.name}" added to knowledge base.`);
        onSettingsUpdated();
        await loadOverview(undefined, res.resource.id);
      } else {
        const res = await api.updateResource(selectedResourceId, resourceDraft);
        showNotice(`Resource "${res.resource.name}" updated.`);
        onSettingsUpdated();
        await loadOverview(undefined, res.resource.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save software resource.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteResource = async (resource: SoftwareResourceRecord) => {
    setError(null);
    setSaving(true);
    try {
      await api.deleteResource(resource.id);
      showNotice(`Resource "${resource.name}" deleted.`);
      onSettingsUpdated();
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete resource.');
    } finally {
      setSaving(false);
    }
  };

  const resetKnowledgeForm = () => {
    setEditingEntry(null);
    setKCategory(KNOWLEDGE_CATEGORIES[6]);
    setKTitle('');
    setKContent('');
    setKVerified(true);
  };

  const handleSaveKnowledge = async () => {
    setError(null);
    setSaving(true);
    try {
      if (editingEntry) {
        await api.updateKnowledge(editingEntry.id, {
          category: kCategory,
          title: kTitle,
          content: kContent,
          isVerified: kVerified,
        });
        showNotice('Company knowledge entry updated.');
      } else {
        await api.createKnowledge({
          category: kCategory,
          title: kTitle,
          content: kContent,
          isVerified: kVerified,
        });
        showNotice('New company knowledge entry added.');
      }
      resetKnowledgeForm();
      onSettingsUpdated();
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save knowledge entry.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteKnowledge = async (id: string) => {
    setError(null);
    try {
      await api.deleteKnowledge(id);
      showNotice('Knowledge entry removed.');
      onSettingsUpdated();
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete entry.');
    }
  };

  const handleSaveSettings = async () => {
    setError(null);
    setSaving(true);
    try {
      await api.updateSettings({
        systemInstructions,
        defaultModel,
        defaultVoiceLanguage,
        maxRequestsPerMinute: Number(maxRpm),
        dailyImageLimit: Number(dailyImageLimit),
        featureSettings: featureSettings || undefined,
      });
      showNotice('System configuration saved.');
      onSettingsUpdated();
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleUserRole = async (u: User) => {
    setError(null);
    try {
      await api.updateUser(u.id, { role: u.role === 'admin' ? 'user' : 'admin' });
      showNotice(`Updated role for ${u.email}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user role.');
    }
  };

  const handleToggleUserActive = async (u: User) => {
    setError(null);
    try {
      await api.updateUser(u.id, { isActive: !u.isActive });
      showNotice(`Updated status for ${u.email}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user status.');
    }
  };

  const handleResetUserDevice = async (u: User) => {
    setError(null);
    try {
      await api.resetUserDeviceLock(u.id);
      showNotice(`${u.email}-এর ডিভাইস লক রিসেট ও আনলক করা হয়েছে।`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ডিভাইস লক রিসেট করা যায়নি।');
    }
  };

  const handleUpdateSupportRole = async (u: User, supportRole: SupportStaffRole) => {
    setError(null);
    try {
      await api.updateUser(u.id, { supportRole });
      showNotice(`Updated support role for ${u.email}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update support role.');
    }
  };

  const handleToggleCanResumeAi = async (u: User) => {
    setError(null);
    try {
      await api.updateUser(u.id, { canResumeAi: !(u.canResumeAi !== false) });
      showNotice(`Updated AI resume permission for ${u.email}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update AI resume permission.');
    }
  };

  const handleToggleStudentTier = async (u: User) => {
    setError(null);
    const nextTier = u.studentTier === 'paid' ? 'free' : 'paid';
    try {
      await api.updateUser(u.id, { studentTier: nextTier });
      showNotice(
        `${u.email} কে ${nextTier === 'paid' ? 'Paid Student' : 'Free Student'} করা হয়েছে।`
      );
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update student plan.');
    }
  };

  const handleDeleteUser = async (u: User) => {
    setError(null);
    try {
      await api.deleteUser(u.id);
      showNotice(`Removed user ${u.email}.`);
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove user.');
    }
  };

  const openSupportBadge =
    supportCounts?.totalOpen ?? overview?.analytics.supportOpen ?? 0;

  const allVisibleTabs = isSuperAdmin
    ? ([
        {
          id: 'support',
          group: 'সাপোর্ট ও কল',
          label: 'ছাত্রদের সাপোর্ট',
          subtitle: 'ছাত্রদের অনুরোধ দেখুন এবং বাংলায় উত্তর বা লাইভ কল শুরু করুন',
          icon: <LifeBuoy className="h-4 w-4 shrink-0" />,
          badge: openSupportBadge,
        },
        {
          id: 'live_support',
          group: 'সাপোর্ট ও কল',
          label: 'লাইভ ভিডিও ও কল',
          subtitle: 'চলমান ও আগের লাইভ কল, অডিও ও স্ক্রিন শেয়ারিং নিয়ন্ত্রণ করুন',
          icon: <Headphones className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'team',
          group: 'সাপোর্ট ও কল',
          label: 'টিম ও ইনভাইটেশন',
          subtitle: 'নতুন সাপোর্ট অফিসার যোগ করুন এবং কাজের ক্ষমতা দিন',
          icon: <UsersRound className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'courses',
          group: 'কোর্স ও তথ্য',
          label: 'কোর্সসমূহ',
          subtitle: 'প্রতিষ্ঠানের কোর্সগুলোর তথ্য, সিলেবাস ও ফি আপডেট করুন',
          icon: <BookOpen className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'resources',
          group: 'কোর্স ও তথ্য',
          label: 'টুলস, ZIP ও PDF',
          subtitle: 'Tool A, Tool B, ZIP প্যাকেজ ও গাইড ফাইল পরিচালনা করুন',
          icon: <FolderArchive className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'software_store',
          group: 'কোর্স ও তথ্য',
          label: 'সফটওয়্যার স্টোর ও পেমেন্ট',
          subtitle: 'সফটওয়্যার কার্ড, লিংক, প্রাইসিং, কাউন্টডাউন ও বিকাশ অর্ডার অনুমোদন করুন',
          icon: <ShoppingBag className="h-4 w-4 shrink-0" />,
          badge: pendingStoreOrders,
        },
        {
          id: 'profile',
          group: 'কোর্স ও তথ্য',
          label: 'প্রতিষ্ঠান ও যোগাযোগ',
          subtitle: 'প্রতিষ্ঠানের নাম, ঠিকানা, ফোন নম্বর ও ইমেইল পরিবর্তন করুন',
          icon: <Building2 className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'knowledge',
          group: 'কোর্স ও তথ্য',
          label: 'নীতিমালা ও FAQ',
          subtitle: 'AI-কে শেখানোর জন্য সাধারণ প্রশ্নোত্তর ও নোটিশ যোগ করুন',
          icon: <FileText className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'ai',
          group: 'সেটিংস ও হিসাব',
          label: 'AI ও ভয়েস সেটিংস',
          subtitle: 'ডিফল্ট AI মডেল, বাংলা/ইংরেজি ভাষা ও নির্দেশনা ঠিক করুন',
          icon: <Bot className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'users',
          group: 'সেটিংস ও হিসাব',
          label: 'ব্যবহারকারী (Users)',
          subtitle: 'নিবন্ধিত ছাত্র ও স্টাফদের তালিকা ও অ্যাক্সেস নিয়ন্ত্রণ করুন',
          icon: <Users className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'verified_students',
          group: 'সেটিংস ও হিসাব',
          label: 'শিক্ষার্থী যাচাই (Buyers)',
          subtitle: 'কোর্স ও সফটওয়্যার ক্রেতাদের তালিকা ও রেজিস্ট্রেশন অনুমোদন পরিচালনা করুন',
          icon: <PackageCheck className="h-4 w-4 shrink-0" />,
          badge: pendingPaidRequests > 0 ? pendingPaidRequests : undefined,
        },
        {
          id: 'limits',
          group: 'সেটিংস ও হিসাব',
          label: 'ফিচার ও লিমিট',
          subtitle: 'ভয়েস, স্ক্রিনশট, ওয়েব সার্চ ও দৈনিক লিমিট চালু/বন্ধ করুন',
          icon: <Sliders className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'audit',
          group: 'সেটিংস ও হিসাব',
          label: 'কাজের রেকর্ড (Audit)',
          subtitle: 'অফিসার ও সাপোর্ট টিমের সকল কাজের ইতিহাস দেখুন',
          icon: <ClipboardList className="h-4 w-4 shrink-0" />,
        },
        {
          id: 'security',
          group: 'সেটিংস ও হিসাব',
          label: 'পাসওয়ার্ড ও নিরাপত্তা',
          subtitle: 'অ্যাডমিন পাসওয়ার্ড পরিবর্তন ও মাস্টার রিকভারি কী পরিচালনা করুন',
          icon: <KeyRound className="h-4 w-4 shrink-0" />,
        },
      ] as Array<{
        id: AdminTab;
        group: string;
        label: string;
        subtitle: string;
        icon: ReactNode;
        badge?: number;
      }>)
    : canManageTeam
      ? ([
          {
            id: 'support',
            group: 'সাপোর্ট ও কল',
            label: 'ছাত্রদের সাপোর্ট',
            subtitle: 'ছাত্রদের অনুরোধ দেখুন এবং উত্তর বা লাইভ কল শুরু করুন',
            icon: <LifeBuoy className="h-4 w-4 shrink-0" />,
            badge: openSupportBadge,
          },
          {
            id: 'live_support',
            group: 'সাপোর্ট ও কল',
            label: 'লাইভ ভিডিও ও কল',
            subtitle: 'চলমান ও আগের লাইভ কল নিয়ন্ত্রণ করুন',
            icon: <Headphones className="h-4 w-4 shrink-0" />,
          },
          {
            id: 'team',
            group: 'সাপোর্ট ও কল',
            label: 'টিম ও ইনভাইটেশন',
            subtitle: 'নতুন সাপোর্ট অফিসার যোগ করুন',
            icon: <UsersRound className="h-4 w-4 shrink-0" />,
          },
          {
            id: 'security',
            group: 'সেটিংস ও হিসাব',
            label: 'পাসওয়ার্ড ও নিরাপত্তা',
            subtitle: 'আপনার অ্যাকাউন্টের পাসওয়ার্ড পরিবর্তন করুন',
            icon: <KeyRound className="h-4 w-4 shrink-0" />,
          },
        ] as Array<{
          id: AdminTab;
          group: string;
          label: string;
          subtitle: string;
          icon: ReactNode;
          badge?: number;
        }>)
      : ([
          {
            id: 'support',
            group: 'সাপোর্ট ও কল',
            label: 'ছাত্রদের সাপোর্ট',
            subtitle: 'ছাত্রদের অনুরোধ দেখুন এবং উত্তর বা লাইভ কল শুরু করুন',
            icon: <LifeBuoy className="h-4 w-4 shrink-0" />,
            badge: openSupportBadge,
          },
          {
            id: 'live_support',
            group: 'সাপোর্ট ও কল',
            label: 'লাইভ ভিডিও ও কল',
            subtitle: 'চলমান ও আগের লাইভ কল নিয়ন্ত্রণ করুন',
            icon: <Headphones className="h-4 w-4 shrink-0" />,
          },
          {
            id: 'security',
            group: 'সেটিংস ও হিসাব',
            label: 'পাসওয়ার্ড ও নিরাপত্তা',
            subtitle: 'আপনার অ্যাকাউন্টের পাসওয়ার্ড পরিবর্তন করুন',
            icon: <KeyRound className="h-4 w-4 shrink-0" />,
          },
        ] as Array<{
          id: AdminTab;
          group: string;
          label: string;
          subtitle: string;
          icon: ReactNode;
          badge?: number;
        }>);

  const visibleTabs = hideSupportTabs
    ? allVisibleTabs.filter((t) => t.id !== 'support' && t.id !== 'live_support')
    : allVisibleTabs;

  const activeTabInfo = visibleTabs.find((t) => t.id === tab) || visibleTabs[0];
  const activeTabTheme = ADMIN_TAB_THEMES[activeTabInfo?.id || 'courses'];
  const tabGroups = Array.from(new Set(visibleTabs.map((t) => t.group)));

  const innerContent = (
    <div
      role={inline ? undefined : 'dialog'}
      aria-modal={inline ? undefined : 'true'}
      aria-labelledby="admin-modal-title"
      className={
        inline
          ? 'flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]'
          : 'flex h-[94dvh] w-full max-w-7xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]'
      }
    >
      {/* Branded Top Header */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-gradient-to-r from-teal-50/90 via-sky-50/70 to-indigo-50/80 px-4 py-3 sm:px-5 dark:border-slate-800 dark:from-teal-950/45 dark:via-slate-900/90 dark:to-indigo-950/45">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-teal-600 to-emerald-600 text-white shadow-xs">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h2
              id="admin-modal-title"
              className="truncate font-display text-sm sm:text-base font-semibold text-slate-900 dark:text-slate-100"
            >
              {isSuperAdmin
                ? 'কোর্স, টিম ও সিস্টেম কন্ট্রোল'
                : currentUser.supportRole === 'admin'
                  ? 'অ্যাডমিন ও স্টুডেন্ট সাপোর্ট ডেস্ক'
                  : 'স্টুডেন্ট সাপোর্ট ডেস্ক'}
            </h2>
            <p className="truncate text-xs text-slate-600 dark:text-slate-300">
              {currentUser.name} ({currentUser.email})
              {currentUser.designation ? ` · ${currentUser.designation}` : ''}
            </p>
          </div>
        </div>

        {!inline && (
          <button
            type="button"
            onClick={onClose}
            className="hb-btn-anim inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

        {/* Mobile Section Switcher */}
        <div className="flex shrink-0 items-center gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-2 md:hidden dark:border-slate-800 dark:bg-slate-900/50">
          <label htmlFor="admin-mobile-section" className="text-xs font-medium text-slate-600 dark:text-slate-400 shrink-0">
            মেনু:
          </label>
          <select
            id="admin-mobile-section"
            value={tab}
            onChange={(e) => setTab(e.target.value as AdminTab)}
            className="h-9 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
          >
            {tabGroups.map((groupName) => (
              <optgroup key={groupName} label={groupName}>
                {visibleTabs
                  .filter((item) => item.group === groupName)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                      {typeof item.badge === 'number' && item.badge > 0 ? ` (${item.badge})` : ''}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>

        {/* Split Layout: Colorful Grouped Left Sidebar + Focused Content Area */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Desktop Left Navigation Sidebar */}
          <nav
            role="tablist"
            aria-label="Admin sections"
            className="hidden md:flex w-64 min-h-0 shrink-0 flex-col gap-4 overflow-y-auto border-r border-slate-200 bg-slate-50/85 p-3 dark:border-slate-800 dark:bg-slate-900/55"
          >
            {tabGroups.map((groupName) => (
              <div key={groupName} className="space-y-1.5">
                <div className="px-2 pb-0.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {groupName}
                </div>
                {visibleTabs
                  .filter((item) => item.group === groupName)
                  .map((item) => {
                    const active = tab === item.id;
                    const theme = ADMIN_TAB_THEMES[item.id];
                    return (
                      <button
                        key={item.id}
                        role="tab"
                        aria-selected={active}
                        type="button"
                        onClick={() => setTab(item.id)}
                        className={`hb-btn-anim flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left text-xs font-semibold transition-all ${
                          active ? theme.activeBtn : theme.inactiveBtn
                        }`}
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md transition-colors ${
                              active ? 'bg-white/20 text-white' : theme.iconInactive
                            }`}
                          >
                            {item.icon}
                          </span>
                          <span className="truncate">{item.label}</span>
                        </span>
                        {typeof item.badge === 'number' && item.badge > 0 && (
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                              active
                                ? 'bg-white/25 text-white'
                                : 'bg-amber-500 text-white shadow-2xs dark:bg-amber-500 dark:text-slate-950'
                            }`}
                          >
                            {item.badge}
                          </span>
                        )}
                      </button>
                    );
                  })}
              </div>
            ))}
          </nav>

          {/* Main Content Pane */}
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
            {/* Dynamic Colored Current Section Title Bar */}
            {activeTabInfo && (
              <div
                className={`flex items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 ${activeTabTheme.headerSurface}`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${activeTabTheme.headerIcon}`}
                  >
                    {activeTabInfo.icon}
                  </div>
                  <div className="min-w-0">
                    <h3 className="truncate font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {activeTabInfo.label}
                    </h3>
                    <p className="truncate text-xs text-slate-600 dark:text-slate-300">
                      {activeTabInfo.subtitle}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-300">
              <Check className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'support' ? (
            <SupportDeskTab
              currentUser={currentUser}
              onNotice={showNotice}
              onError={setError}
              onCountsChange={setSupportCounts}
              onOpenLiveRoom={onOpenLiveRoom}
            />
          ) : tab === 'live_support' ? (
            <LiveSupportAdminTab
              currentUser={currentUser}
              onNotice={showNotice}
              onError={setError}
              onOpenLiveRoom={onOpenLiveRoom}
            />
          ) : tab === 'team' && canManageTeam ? (
            <TeamInvitationsTab
              currentUser={currentUser}
              onNotice={showNotice}
              onError={setError}
              onTeamChanged={() => {
                onSettingsUpdated();
                if (isSuperAdmin) {
                  void loadOverview();
                }
              }}
            />
          ) : tab === 'software_store' && isSuperAdmin ? (
            <SoftwareStoreAdminTab
              onNotice={showNotice}
              onError={setError}
              onPendingCountChange={setPendingStoreOrders}
              refreshPulse={externalRefreshPulse}
            />
          ) : tab === 'verified_students' && isSuperAdmin ? (
            <VerifiedBuyersTab
              courses={overview?.courses || []}
              softwareResources={overview?.softwareResources || []}
              requireStudentVerification={Boolean(
                featureSettings?.requireStudentVerification ?? true
              )}
              onNotice={showNotice}
              onError={setError}
              onPendingCountChange={setPendingPaidRequests}
              onRequestsChanged={() => void loadOverview()}
              refreshPulse={externalRefreshPulse}
            />
          ) : tab === 'security' ? (
            <AdminSecurityTab
              currentUser={currentUser}
              isSuperAdmin={isSuperAdmin}
              onNotice={showNotice}
              onError={setError}
            />
          ) : tab === 'audit' && isSuperAdmin ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Support Escalation & Officer Audit Log
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    All sensitive secrets (passwords, OTPs, keys) are automatically redacted.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void loadAuditLogs()}
                  className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/90 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${auditLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              </div>

              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Time</th>
                      <th className="px-4 py-2.5 font-medium">Actor</th>
                      <th className="px-4 py-2.5 font-medium">Action</th>
                      <th className="px-4 py-2.5 font-medium">Summary</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                        >
                          {auditLoading ? 'Loading audit log…' : 'No support audit events recorded yet.'}
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-500 dark:text-slate-400">
                            {new Date(log.createdAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-900 dark:text-slate-100">
                              {log.actorName}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400">
                              {log.actorRole}
                            </div>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-[11px] text-teal-700 dark:text-teal-400">
                            {log.action}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">
                            {log.summary}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : loading || !overview ? (
            <div className="py-12 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading administrator workspace…
            </div>
          ) : (
            <>
              {/* COURSES TAB */}
              {tab === 'courses' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/70 bg-emerald-50/50 px-3 py-2 text-xs dark:border-emerald-800/50 dark:bg-emerald-950/20">
                    <span className="font-medium text-emerald-900 dark:text-emerald-200">
                      AI ও স্টুডেন্ট ড্যাশবোর্ডে সক্রিয় কোর্স/ক্লাস: {overview.courses.filter((c) => c.isApproved).length}টি
                      {overview.courses.some((c) => !c.isApproved)
                        ? ` · বন্ধ (Hidden): ${overview.courses.filter((c) => !c.isApproved).length}টি`
                        : ''}
                    </span>
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-300">
                      সেভ করা সক্রিয় কোর্সগুলোই সাথে সাথে AI জানতে পারবে
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {overview.courses.map((c, idx) => {
                        const palette = ITEM_TAB_PALETTES[idx % ITEM_TAB_PALETTES.length];
                        const isSelected = selectedCourseId === c.id;
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => hydrateCourseForm(c)}
                            className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                              isSelected ? palette.active : palette.inactive
                            }`}
                          >
                            {c.name}
                            {!c.isApproved ? ' (বন্ধ)' : ''}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => hydrateCourseForm(null)}
                        className={`hb-btn-anim inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                          selectedCourseId === 'new'
                            ? 'border-indigo-400 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm ring-2 ring-indigo-400/40'
                            : 'border-indigo-500/80 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs hover:from-indigo-500 hover:to-violet-500'
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Course</span>
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-800 dark:bg-slate-900/40">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Course Name
                        </label>
                        <input
                          type="text"
                          value={courseDraft.name}
                          onChange={(e) => setCourseDraft({ ...courseDraft, name: e.target.value })}
                          placeholder="e.g. Digital Marketing"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="flex items-end pb-2">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={courseDraft.isApproved}
                            onChange={(e) =>
                              setCourseDraft({ ...courseDraft, isApproved: e.target.checked })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-teal-600"
                          />
                          <span>Approved & active in AI & Student Support</span>
                        </label>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Course Introduction
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.introduction}
                          onChange={(e) =>
                            setCourseDraft({ ...courseDraft, introduction: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Initial Topic Areas (Learning Support Scope)
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.initialTopics}
                          onChange={(e) =>
                            setCourseDraft({ ...courseDraft, initialTopics: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          What Students Will Learn
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.whatStudentsLearn}
                          onChange={(e) =>
                            setCourseDraft({ ...courseDraft, whatStudentsLearn: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Detailed Syllabus (leave &quot;Not yet configured&quot; if pending)
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.detailedSyllabus}
                          onChange={(e) =>
                            setCourseDraft({ ...courseDraft, detailedSyllabus: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      {(
                        [
                          ['fee', 'Course Fee'],
                          ['duration', 'Duration'],
                          ['classSchedule', 'Class Schedule'],
                          ['certificateInfo', 'Certificate Info'],
                          ['admissionRequirements', 'Admission Requirements'],
                          ['beginnerRequirements', 'Beginner Requirements'],
                          ['softwareAndTools', 'Software & Tools Used'],
                          ['classStructure', 'Class Structure'],
                          ['practicalProjects', 'Practical Projects'],
                        ] as const
                      ).map(([field, label]) => (
                        <div key={field}>
                          <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                            {label}
                          </label>
                          <input
                            type="text"
                            value={courseDraft[field]}
                            onChange={(e) =>
                              setCourseDraft({ ...courseDraft, [field]: e.target.value })
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                          />
                        </div>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Learning Outcomes
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.learningOutcomes}
                          onChange={(e) =>
                            setCourseDraft({ ...courseDraft, learningOutcomes: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Student Support Arrangements
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.studentSupport}
                          onChange={(e) =>
                            setCourseDraft({ ...courseDraft, studentSupport: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Course FAQs
                        </label>
                        <textarea
                          rows={2}
                          value={courseDraft.faqs}
                          onChange={(e) => setCourseDraft({ ...courseDraft, faqs: e.target.value })}
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {selectedCourseId !== 'new' ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            const target = overview.courses.find((c) => c.id === selectedCourseId);
                            if (target) void handleDeleteCourse(target);
                          }}
                          className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete Course</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Creating a new official course entry
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={saving || !courseDraft.name.trim()}
                        onClick={() => void handleSaveCourse()}
                        className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>
                          {saving
                            ? 'Saving…'
                            : selectedCourseId === 'new'
                              ? 'Create Course'
                              : 'Save Course Changes'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* TOOLS, ZIPS & PDFS TAB */}
              {tab === 'resources' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200/70 bg-blue-50/50 px-3 py-2 text-xs dark:border-blue-800/50 dark:bg-blue-950/20">
                    <span className="font-medium text-blue-900 dark:text-blue-200">
                      AI ও স্টুডেন্ট ড্যাশবোর্ডে সক্রিয় টুলস/সফটওয়্যার: {(overview.softwareResources || []).filter((r) => r.isApproved).length}টি
                      {(overview.softwareResources || []).some((r) => !r.isApproved)
                        ? ` · বন্ধ (Hidden): ${(overview.softwareResources || []).filter((r) => !r.isApproved).length}টি`
                        : ''}
                    </span>
                    <span className="text-[11px] text-blue-700 dark:text-blue-300">
                      সেভ করা সক্রিয় সফটওয়্যার ও গাইডগুলোই AI সাথে সাথে ব্যবহার করবে
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {(overview.softwareResources || []).map((r, idx) => {
                        const palette = ITEM_TAB_PALETTES[idx % ITEM_TAB_PALETTES.length];
                        const isSelected = selectedResourceId === r.id;
                        return (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => hydrateResourceForm(r)}
                            className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                              isSelected ? palette.active : palette.inactive
                            }`}
                          >
                            {r.name}
                            {!r.isApproved ? ' (বন্ধ)' : ''}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => hydrateResourceForm(null)}
                        className={`hb-btn-anim inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
                          selectedResourceId === 'new'
                            ? 'border-indigo-400 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm ring-2 ring-indigo-400/40'
                            : 'border-indigo-500/80 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-xs hover:from-indigo-500 hover:to-violet-500'
                        }`}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add Tool / ZIP / PDF</span>
                      </button>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4 dark:border-slate-800 dark:bg-slate-900/40">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-sky-300/80 bg-sky-50/50 p-3 dark:border-sky-800/70 dark:bg-sky-950/25">
                      <div className="space-y-0.5">
                        <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                          Inspect `.zip`, `.pdf`, `.jsx`, or documentation file
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Safely lists ZIP contents and reads text previews without executing anything to auto-fill File Structure & Instructions.
                        </p>
                      </div>
                      <label className="hb-btn-anim inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-600 to-blue-600 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:from-sky-500 hover:to-blue-500">
                        <Upload className="h-3.5 w-3.5" />
                        <span>{inspectingFile ? 'Inspecting…' : 'Inspect File'}</span>
                        <input
                          type="file"
                          accept=".zip,.pdf,.txt,.md,.jsx,.js,.json"
                          disabled={inspectingFile}
                          onChange={(e) => void handleInspectResourceFile(e)}
                          className="sr-only"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Tool / Package Name
                        </label>
                        <input
                          type="text"
                          value={resourceDraft.name}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, name: e.target.value })
                          }
                          placeholder="e.g. Adobe Illustrator Batch Processing — Tool A"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Category
                        </label>
                        <select
                          value={resourceDraft.category}
                          onChange={(e) =>
                            setResourceDraft({
                              ...resourceDraft,
                              category: e.target.value as SoftwareResourceCategory,
                            })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        >
                          {SOFTWARE_RESOURCE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {RESOURCE_CATEGORY_LABELS[cat]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Documentation / File Ref
                        </label>
                        <input
                          type="text"
                          value={resourceDraft.documentationRef}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, documentationRef: e.target.value })
                          }
                          placeholder="e.g. Tool-A-Illustrator-Batch.zip"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Purpose & Scope (Required)
                        </label>
                        <textarea
                          rows={2}
                          value={resourceDraft.purpose}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, purpose: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Step-by-Step Instructions
                        </label>
                        <textarea
                          rows={2}
                          value={resourceDraft.instructions}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, instructions: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Troubleshooting & Safety Guidance
                        </label>
                        <textarea
                          rows={2}
                          value={resourceDraft.troubleshooting}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, troubleshooting: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Package / Folder / File Structure
                        </label>
                        <textarea
                          rows={2}
                          value={resourceDraft.fileStructure}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, fileStructure: e.target.value })
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Supported Environment
                        </label>
                        <input
                          type="text"
                          value={resourceDraft.supportedEnvironment}
                          onChange={(e) =>
                            setResourceDraft({
                              ...resourceDraft,
                              supportedEnvironment: e.target.value,
                            })
                          }
                          placeholder="e.g. Windows 10/11 + Illustrator CC"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Output / Save Location
                        </label>
                        <input
                          type="text"
                          value={resourceDraft.outputLocation}
                          onChange={(e) =>
                            setResourceDraft({ ...resourceDraft, outputLocation: e.target.value })
                          }
                          placeholder="e.g. Output/ subfolder"
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <div className="flex items-end pb-1.5">
                        <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                          <input
                            type="checkbox"
                            checked={resourceDraft.isApproved}
                            onChange={(e) =>
                              setResourceDraft({ ...resourceDraft, isApproved: e.target.checked })
                            }
                            className="h-4 w-4 rounded border-slate-300 text-teal-600"
                          />
                          <span>Approved & active in AI context</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      {selectedResourceId !== 'new' ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            const target = (overview.softwareResources || []).find(
                              (r) => r.id === selectedResourceId
                            );
                            if (target) void handleDeleteResource(target);
                          }}
                          className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/90 px-3 py-2 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          <span>Delete Resource</span>
                        </button>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">
                          Adding a new expandable tool, ZIP package, or PDF guide
                        </span>
                      )}

                      <button
                        type="button"
                        disabled={saving || !resourceDraft.name.trim() || !resourceDraft.purpose.trim()}
                        onClick={() => void handleSaveResource()}
                        className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-blue-500 hover:to-indigo-500 disabled:opacity-50"
                      >
                        <Check className="h-3.5 w-3.5" />
                        <span>
                          {saving
                            ? 'Saving…'
                            : selectedResourceId === 'new'
                              ? 'Add Resource'
                              : 'Save Resource Changes'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* COMPANY & CREATOR PROFILE TAB */}
              {tab === 'profile' && (
                <div className="rounded-xl border border-slate-200 p-4 space-y-4 dark:border-slate-800">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Official Organization & Project Creator Identity
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      Leave individual creator/founder fields blank if unverified—the assistant will
                      never invent names and will report them as not yet configured.
                    </p>
                  </div>

                  {/* Company Logo URL Configuration */}
                  <div className="rounded-xl border border-teal-200/80 bg-teal-50/50 p-3.5 dark:border-teal-800/60 dark:bg-teal-950/20">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-white p-1 shadow-2xs dark:border-slate-700 dark:bg-slate-900">
                        {logoUrl.trim() && !logoPreviewError ? (
                          <img
                            src={logoUrl.trim()}
                            alt="Company Logo Preview"
                            referrerPolicy="no-referrer"
                            onError={() => setLogoPreviewError(true)}
                            className="h-full w-full rounded-lg object-contain"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center rounded-lg bg-teal-700 font-display text-xs font-bold text-white dark:bg-teal-600">
                            HB1
                          </div>
                        )}
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                            <ImageIcon className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
                            <span>কোম্পানির লোগো লিংক (উপরের HB1-এর জায়গায় দেখাবে)</span>
                          </label>
                          {logoUrl.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setLogoUrl('');
                                setLogoPreviewError(false);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              <RotateCcw className="h-3 w-3" />
                              <span>ডিফল্ট HB1 রাখুন</span>
                            </button>
                          )}
                        </div>

                        <input
                          type="url"
                          value={logoUrl}
                          onChange={(e) => {
                            setLogoUrl(e.target.value);
                            setLogoPreviewError(false);
                          }}
                          placeholder="https://blogger.googleusercontent.com/img/... (ডাইরেক্ট ইমেজ লিংক বসান)"
                          className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />

                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                          ব্লগার (Blogger) থেকে লোগো নেওয়ার নিয়ম: আপনার ব্লগার সাইটে লোগোর ছবির ওপর Right Click করে{' '}
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            “Copy image address”
                          </span>{' '}
                          (অথবা ব্লগার পোস্টের লিংক) এখানে বসান, এরপর নিচের{' '}
                          <span className="font-semibold text-teal-700 dark:text-teal-400">
                            Save Company & Creator Profile
                          </span>{' '}
                          বাটনে ক্লিক করুন — সেভ করলেই সরাসরি ইমেজ লিংকে রূপান্তর হয়ে উপরের HB1-এর জায়গায় দেখাবে।
                        </p>

                        {logoPreviewError && (
                          <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-[11px] text-amber-900 dark:border-amber-800/70 dark:bg-amber-950/40 dark:text-amber-200">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                            <span>
                              {/\.html?(?:$|[?#])/i.test(logoUrl.trim())
                                ? 'এটি ব্লগার/ওয়েব পেজ লিংক — নিচের "Save Company & Creator Profile" বাটনে ক্লিক করলে সার্ভার স্বয়ংক্রিয়ভাবে ব্লগার পেজ থেকে মূল লোগো ছবিটি নিয়ে নেবে (অথবা সরাসরি ছবির ওপর Right Click → "Copy image address" দিন)।'
                                : 'এই লিংক থেকে প্রিভিউ লোড করা যাচ্ছে না। অনুগ্রহ করে সঠিক Blogger/Direct ইমেজ লিংক ব্যবহার করুন—ছবি লোড না হলে ড্যাশবোর্ডে ডিফল্ট HB1 ব্যাজ দেখাবে।'}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Official Company Name
                      </label>
                      <input
                        type="text"
                        value={companyName}
                        onChange={(e) => setCompanyName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Official AI Product Name
                      </label>
                      <input
                        type="text"
                        value={productName}
                        onChange={(e) => setProductName(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Project Creator / Developer Name
                      </label>
                      <input
                        type="text"
                        value={projectCreatorName}
                        onChange={(e) => setProjectCreatorName(e.target.value)}
                        placeholder="Not yet configured (enter verified name if applicable)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Company Founder / Authorized Representative
                      </label>
                      <input
                        type="text"
                        value={founderOrRepresentative}
                        onChange={(e) => setFounderOrRepresentative(e.target.value)}
                        placeholder="Not yet configured (enter verified name if applicable)"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Official Contact Person
                      </label>
                      <input
                        type="text"
                        value={contactPerson}
                        onChange={(e) => setContactPerson(e.target.value)}
                        placeholder="e.g. Md. Haidar Ali"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Official Phone / WhatsApp
                      </label>
                      <input
                        type="text"
                        value={contactPhone}
                        onChange={(e) => setContactPhone(e.target.value)}
                        placeholder="e.g. 01738138857"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Official Email Address
                      </label>
                      <input
                        type="email"
                        value={contactEmail}
                        onChange={(e) => setContactEmail(e.target.value)}
                        placeholder="e.g. mdhaideralirangpur@gmail.com"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Official Address
                      </label>
                      <input
                        type="text"
                        value={contactAddress}
                        onChange={(e) => setContactAddress(e.target.value)}
                        placeholder="e.g. Rangpur, Gangachara, Bangladesh"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Official Company Description
                    </label>
                    <textarea
                      rows={3}
                      value={companyDescription}
                      onChange={(e) => setCompanyDescription(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      Project Development Information
                    </label>
                    <textarea
                      rows={2}
                      value={projectDevelopmentInfo}
                      onChange={(e) => setProjectDevelopmentInfo(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white p-2.5 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveProfile()}
                      className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-600 to-orange-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-amber-500 hover:to-orange-500 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{saving ? 'Saving…' : 'Save Official Identity'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* GENERAL KNOWLEDGE / FAQS / ANNOUNCEMENTS TAB */}
              {tab === 'knowledge' && (
                <div className="space-y-6">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {editingEntry
                          ? 'Edit Knowledge Entry'
                          : 'Add Policy, FAQ, Contact or Announcement'}
                      </h3>
                      {editingEntry && (
                        <button
                          type="button"
                          onClick={resetKnowledgeForm}
                          className="hb-btn-anim rounded-md border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                        >
                          Cancel edit
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Knowledge Section
                        </label>
                        <select
                          value={kCategory}
                          onChange={(e) => setKCategory(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        >
                          {KNOWLEDGE_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                          Title
                        </label>
                        <input
                          type="text"
                          value={kTitle}
                          onChange={(e) => setKTitle(e.target.value)}
                          placeholder="Short descriptive title"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="mb-1 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Verified Details
                      </label>
                      <textarea
                        rows={3}
                        value={kContent}
                        onChange={(e) => setKContent(e.target.value)}
                        placeholder="Enter verified policy, FAQ, announcement, or contact info…"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
                        <input
                          type="checkbox"
                          checked={kVerified}
                          onChange={(e) => setKVerified(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                        />
                        <span>Verified & active in AI context</span>
                      </label>

                      <button
                        type="button"
                        disabled={saving || !kTitle.trim() || !kContent.trim()}
                        onClick={() => void handleSaveKnowledge()}
                        className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition-all hover:from-teal-500 hover:to-emerald-500 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{editingEntry ? 'Save Changes' : 'Add Entry'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                    {overview.knowledge.map((entry) => (
                      <div key={entry.id} className="flex items-start justify-between gap-4 p-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span className="font-medium text-teal-700 dark:text-teal-400">
                              {entry.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{entry.isVerified ? 'Verified' : 'Draft'}</span>
                            {entry.updatedBy && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>By {entry.updatedBy}</span>
                              </>
                            )}
                          </div>
                          <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                            {entry.title}
                          </h4>
                          <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                            {entry.content}
                          </p>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEntry(entry);
                              setKCategory(entry.category);
                              setKTitle(entry.title);
                              setKContent(entry.content);
                              setKVerified(entry.isVerified);
                            }}
                            className="hb-btn-anim rounded-lg border border-sky-200 bg-sky-50/90 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-300 dark:hover:bg-sky-900/60"
                          >
                            Edit
                          </button>
                          {entry.id !== 'core-identity' && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteKnowledge(entry.id)}
                              className="hb-btn-anim rounded-lg border border-rose-200 bg-rose-50/90 p-1.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                              aria-label={`Delete ${entry.title}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* AI & VOICE TAB */}
              {tab === 'ai' && (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Default AI Model
                      </label>
                      <select
                        value={defaultModel}
                        onChange={(e) => setDefaultModel(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        {overview.models.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label} ({m.id})
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Default Voice Conversation Language
                      </label>
                      <select
                        value={defaultVoiceLanguage}
                        onChange={(e) =>
                          setDefaultVoiceLanguage(e.target.value as VoiceLanguagePreference)
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      >
                        <option value="bn">Bengali (বাংলা Default)</option>
                        <option value="en">English</option>
                        <option value="auto">Auto-detect (Bengali / English)</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                      AI System Instructions
                    </label>
                    <textarea
                      rows={8}
                      value={systemInstructions}
                      onChange={(e) => setSystemInstructions(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white p-3 text-sm leading-relaxed text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                    <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                      Official Company & Creator Profile, Courses, Verified Knowledge, and Strict
                      Bangladeshi Bengali rules are injected automatically after these instructions.
                    </p>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveSettings()}
                      className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-violet-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-indigo-500 hover:to-violet-500 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{saving ? 'Saving…' : 'Save AI & Voice Config'}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* USERS TAB */}
              {tab === 'users' && (() => {
                const paidStudentsCount = overview.users.filter(
                  (u) =>
                    u.role !== 'admin' &&
                    (!u.supportRole || u.supportRole === 'none') &&
                    u.studentTier === 'paid'
                ).length;
                const freeStudentsCount = overview.users.filter(
                  (u) =>
                    u.role !== 'admin' &&
                    (!u.supportRole || u.supportRole === 'none') &&
                    u.studentTier !== 'paid'
                ).length;
                const filteredUsers = overview.users.filter((u) => {
                  const isStaff =
                    u.role === 'admin' || (u.supportRole && u.supportRole !== 'none');
                  if (userTierFilter === 'paid') {
                    return !isStaff && u.studentTier === 'paid';
                  }
                  if (userTierFilter === 'free') {
                    return !isStaff && u.studentTier !== 'paid';
                  }
                  return true;
                });

                return (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setUserTierFilter('all')}
                          className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                            userTierFilter === 'all'
                              ? 'border-teal-500 bg-teal-600 text-white shadow-xs'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300'
                          }`}
                        >
                          All ({overview.users.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setUserTierFilter('paid')}
                          className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                            userTierFilter === 'paid'
                              ? 'border-emerald-500 bg-emerald-600 text-white shadow-xs'
                              : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800/60 dark:bg-emerald-950/40 dark:text-emerald-300'
                          }`}
                        >
                          Paid Students ({paidStudentsCount})
                        </button>
                        <button
                          type="button"
                          onClick={() => setUserTierFilter('free')}
                          className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                            userTierFilter === 'free'
                              ? 'border-amber-500 bg-amber-600 text-white shadow-xs'
                              : 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300'
                          }`}
                        >
                          Free Students ({freeStudentsCount})
                        </button>
                      </div>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        Paid = ২৪/৭ অ্যাডমিন API ব্যাকআপ চালু · Free = কেবল নিজস্ব API Key
                      </span>
                    </div>

                    <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                          <tr>
                            <th className="px-4 py-3 font-medium">User</th>
                            <th className="px-4 py-3 font-medium">Student Plan</th>
                            <th className="px-4 py-3 font-medium">API Keys (5+5)</th>
                            <th className="px-4 py-3 font-medium">Account Role</th>
                            <th className="px-4 py-3 font-medium">Support Desk Role</th>
                            <th className="px-4 py-3 font-medium">Can Resume AI</th>
                            <th className="px-4 py-3 font-medium">Status</th>
                            <th className="px-4 py-3 font-medium text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {filteredUsers.map((u) => {
                            const isStaff =
                              u.role === 'admin' || (u.supportRole && u.supportRole !== 'none');
                            const totalPersonalKeys = u.personalApiKeyCount ?? 0;

                            return (
                              <tr key={u.id}>
                                <td className="px-4 py-3">
                                  <div className="font-medium text-slate-900 dark:text-slate-100">
                                    {u.name}
                                  </div>
                                  <div className="text-slate-500 dark:text-slate-400">{u.email}</div>
                                  {(u.verifiedPurchaseType || u.verifiedOrderId) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                      {u.verifiedPurchaseType && (
                                        <span className="rounded bg-emerald-100 px-1.5 py-0.5 font-semibold uppercase text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                          Verified {u.verifiedPurchaseType}
                                        </span>
                                      )}
                                      {u.verifiedProductName && (
                                        <span className="text-slate-600 dark:text-slate-300">
                                          {u.verifiedProductName}
                                        </span>
                                      )}
                                      {u.verifiedOrderId && (
                                        <span className="font-mono text-slate-500 dark:text-slate-400">
                                          Trx/Order: {u.verifiedOrderId}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                  {(u.designation || u.lastActiveAt) && (
                                    <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                                      {u.designation ? u.designation : ''}
                                      {u.designation && u.lastActiveAt ? ' · ' : ''}
                                      {u.lastActiveAt
                                        ? `Last active: ${new Date(u.lastActiveAt).toLocaleDateString()}`
                                        : ''}
                                    </div>
                                  )}
                                  {!isStaff && (u.boundDeviceCode || u.deviceLockedByViolation) && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                                      {u.deviceLockedByViolation ? (
                                        <span className="rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800 dark:bg-rose-950/70 dark:text-rose-200">
                                          ডিভাইস লকড ({u.deviceBlockedAttempts || 1} বার অন্য ডিভাইস থেকে চেষ্টা · {u.lastBlockedDeviceLabel || 'Unknown'})
                                        </span>
                                      ) : (
                                        <span className="rounded bg-sky-100 px-1.5 py-0.5 font-mono text-sky-800 dark:bg-sky-950/60 dark:text-sky-200">
                                          {u.boundDeviceCode} · {u.boundDeviceLabel || 'Device'}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  {isStaff ? (
                                    <span className="inline-flex rounded bg-teal-100 px-2 py-0.5 text-[11px] font-semibold text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                                      Staff / Admin
                                    </span>
                                  ) : u.studentTier === 'paid' ? (
                                    <div>
                                      {u.verificationStatus === 'pending' ? (
                                        <>
                                          <span className="inline-flex rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                            Paid (Pending)
                                          </span>
                                          <div className="mt-0.5 text-[10px] text-amber-700 dark:text-amber-400">
                                            Locked · Awaiting Approval
                                          </div>
                                        </>
                                      ) : u.verificationStatus === 'rejected' ? (
                                        <>
                                          <span className="inline-flex rounded bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800 dark:bg-rose-950/60 dark:text-rose-300">
                                            Paid (Rejected)
                                          </span>
                                          <div className="mt-0.5 text-[10px] text-rose-700 dark:text-rose-400">
                                            Locked · Invalid TrxID
                                          </div>
                                        </>
                                      ) : (
                                        <>
                                          <span className="inline-flex rounded bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                                            Paid Student
                                          </span>
                                          <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                            24/7 Backup Enabled
                                          </div>
                                        </>
                                      )}
                                    </div>
                                  ) : (
                                    <div>
                                      <span className="inline-flex rounded bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                                        Free Student
                                      </span>
                                      <div className="mt-0.5 text-[10px] text-slate-500 dark:text-slate-400">
                                        Own API Key Only
                                      </div>
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-3 whitespace-nowrap">
                                  <div className="font-mono font-semibold text-slate-800 dark:text-slate-200">
                                    {totalPersonalKeys}/10
                                  </div>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    G:{u.personalGeminiKeys ?? 0} · Q:{u.personalGroqKeys ?? 0}
                                  </div>
                                </td>
                                <td className="px-4 py-3 capitalize text-slate-700 dark:text-slate-300">
                                  {u.role === 'admin' ? 'Super Admin' : 'User'}
                                </td>
                                <td className="px-4 py-3">
                                  {u.role === 'admin' ? (
                                    <span className="font-medium text-teal-700 dark:text-teal-400">
                                      Super Admin (Full)
                                    </span>
                                  ) : (
                                    <select
                                      disabled={u.id === currentUser.id}
                                      value={u.supportRole || 'none'}
                                      onChange={(e) =>
                                        void handleUpdateSupportRole(u, e.target.value as SupportStaffRole)
                                      }
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-800 focus:border-teal-600 focus:outline-none disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                                    >
                                      <option value="none">None (Student)</option>
                                      <option value="admin">Admin</option>
                                      <option value="support_officer">Support Officer</option>
                                      <option value="viewer">Viewer (Read-Only)</option>
                                    </select>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  {u.role === 'admin' ? (
                                    <span className="text-slate-500 dark:text-slate-400">Always</span>
                                  ) : u.supportRole === 'admin' || u.supportRole === 'support_officer' ? (
                                    <label className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
                                      <input
                                        type="checkbox"
                                        checked={u.canResumeAi !== false}
                                        onChange={() => void handleToggleCanResumeAi(u)}
                                        className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600"
                                      />
                                      <span>{u.canResumeAi !== false ? 'Allowed' : 'Restricted'}</span>
                                    </label>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={
                                      u.isActive
                                        ? 'text-emerald-700 dark:text-emerald-400'
                                        : 'text-red-700 dark:text-red-400'
                                    }
                                  >
                                    {u.isActive ? 'Active' : 'Suspended'}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                                  {!isStaff && (
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleStudentTier(u)}
                                      className={`hb-btn-anim rounded border px-2.5 py-1 text-xs font-medium ${
                                        u.studentTier === 'paid'
                                          ? 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300'
                                          : 'border-emerald-200 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                                      }`}
                                    >
                                      {u.studentTier === 'paid' ? 'Set Free' : 'Set Paid'}
                                    </button>
                                  )}
                                  {!isStaff && (u.boundDeviceCode || u.deviceLockedByViolation) && (
                                    <button
                                      type="button"
                                      onClick={() => void handleResetUserDevice(u)}
                                      className={`hb-btn-anim rounded border px-2.5 py-1 text-xs font-medium ${
                                        u.deviceLockedByViolation
                                          ? 'border-rose-400 bg-rose-600 text-white hover:bg-rose-700'
                                          : 'border-sky-200 bg-sky-50/90 text-sky-800 hover:bg-sky-100 dark:border-sky-800/70 dark:bg-sky-950/50 dark:text-sky-200'
                                      }`}
                                    >
                                      {u.deviceLockedByViolation ? 'আনলক/রিসেট ডিভাইস' : 'Reset Device'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={u.id === currentUser.id}
                                    onClick={() => void handleToggleUserRole(u)}
                                    className="hb-btn-anim rounded border border-indigo-200 bg-indigo-50/90 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-40 dark:border-indigo-800/70 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-900/60"
                                  >
                                    {u.role === 'admin' ? 'Set User' : 'Make Admin'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={u.id === currentUser.id}
                                    onClick={() => void handleToggleUserActive(u)}
                                    className={`hb-btn-anim rounded border px-2.5 py-1 text-xs font-medium disabled:opacity-40 ${
                                      u.isActive
                                        ? 'border-amber-200 bg-amber-50/90 text-amber-800 hover:bg-amber-100 dark:border-amber-800/70 dark:bg-amber-950/50 dark:text-amber-300'
                                        : 'border-emerald-200 bg-emerald-50/90 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800/70 dark:bg-emerald-950/50 dark:text-emerald-300'
                                    }`}
                                  >
                                    {u.isActive ? 'Suspend' : 'Activate'}
                                  </button>
                                  <button
                                    type="button"
                                    disabled={u.id === currentUser.id}
                                    onClick={() => void handleDeleteUser(u)}
                                    className="hb-btn-anim inline-flex items-center gap-1 rounded border border-rose-200 bg-rose-50/90 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-40 dark:border-rose-800/70 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
                                    title="Remove user"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                    <span>Remove</span>
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* LIMITS & FEATURES TAB */}
              {tab === 'limits' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    {[
                      { label: 'Registered Users', val: overview.analytics.totalUsers },
                      { label: 'Conversations', val: overview.analytics.totalConversations },
                      { label: 'Stored Messages', val: overview.analytics.totalMessages },
                      { label: 'Official Courses', val: overview.courses.length },
                      {
                        label: 'Tools & Resources',
                        val: overview.analytics.totalResources ?? overview.softwareResources?.length ?? 0,
                      },
                    ].map((stat, idx) => (
                      <div
                        key={stat.label}
                        className={`hb-card-anim hb-stagger-${Math.min(idx + 1, 8)} rounded-xl border border-slate-200 p-3.5 dark:border-slate-800`}
                      >
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {stat.label}
                        </div>
                        <div className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                          {stat.val}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Chat Rate Limit (requests / minute)
                      </label>
                      <input
                        type="number"
                        min={5}
                        max={240}
                        value={maxRpm}
                        onChange={(e) => setMaxRpm(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
                        Daily Image Generation Cap (max 50 / user / day)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={50}
                        value={dailyImageLimit}
                        onChange={(e) => setDailyImageLimit(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm tabular-nums text-slate-900 focus:border-teal-600 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                      />
                    </div>
                  </div>

                  {featureSettings && (
                    <div className="rounded-xl border border-slate-200 p-4 space-y-3 dark:border-slate-800">
                      <div>
                        <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                          Modular Feature Flags
                        </h3>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          External capabilities remain inactive until their required server APIs and
                          credentials are configured.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        {(
                          [
                            ['voiceInput', 'Voice Input (Speech-to-Text)'],
                            ['voiceResponses', 'AI Voice Responses (TTS)'],
                            ['imageUnderstanding', 'Image Understanding'],
                            ['imageGeneration', `AI Image Generation (${dailyImageLimit}/day quota)`],
                            ['requireStudentVerification', 'Student Purchase Verification (কোর্স/সফটওয়্যার যাচাই)'],
                            ['fileUploads', 'File Uploads & Document Analysis'],
                            ['webSearch', 'Web Search & External Tools'],
                            ['autonomousAgents', 'Advanced AI Agents'],
                            ['websiteIntegration', 'Company Website Integration'],
                          ] as const
                        ).map(([key, label]) => (
                          <label
                            key={key}
                            className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:text-slate-300"
                          >
                            <span>{label}</span>
                            <input
                              type="checkbox"
                              checked={featureSettings[key]}
                              onChange={(e) =>
                                setFeatureSettings({
                                  ...featureSettings,
                                  [key]: e.target.checked,
                                })
                              }
                              className="h-4 w-4 rounded border-slate-300 text-teal-600"
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/25">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="font-display text-sm font-semibold text-emerald-900 dark:text-emerald-200">
                          AI Live Auto-Sync Active (ক্লাস ও সফটওয়্যার অটো-আপডেট)
                        </h3>
                        <p className="mt-0.5 text-xs text-emerald-800/90 dark:text-emerald-300/90">
                          অ্যাডমিন প্যানেল থেকে কোনো কোর্স, ক্লাস, সফটওয়্যার রিসোর্স বা প্রিমিয়াম সফটওয়্যার কার্ড যোগ/আপডেট করলেই AI চ্যাট ও AI ভয়েস তাৎক্ষণিকভাবে নতুন তথ্য পেয়ে যায়।
                        </p>
                        {websiteSync && (
                          <p className="mt-1 text-[11px] text-emerald-800/80 dark:text-emerald-300/80">
                            অফিসিয়াল ওয়েবসাইট ({websiteSync.sourceBaseUrl}):{' '}
                            {websiteSync.lastSyncedAt
                              ? `সর্বশেষ সিঙ্ক ${new Date(websiteSync.lastSyncedAt).toLocaleString()} (${websiteSync.recordCount}টি পাবলিক রেকর্ড)`
                              : 'অটো-সিঙ্ক প্রস্তুত রয়েছে'}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        disabled={websiteSyncing}
                        onClick={async () => {
                          setWebsiteSyncing(true);
                          setError(null);
                          try {
                            const res = await api.triggerWebsiteSync();
                            setWebsiteSync(res.sync);
                            onSettingsUpdated();
                            showNotice(
                              `অফিসিয়াল ওয়েবসাইট সিঙ্ক সম্পন্ন হয়েছে (${res.sync.recordCount}টি রেকর্ড)।`
                            );
                          } catch (err) {
                            setError(
                              err instanceof Error ? err.message : 'Website sync failed.'
                            );
                          } finally {
                            setWebsiteSyncing(false);
                          }
                        }}
                        className="hb-btn-anim inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/70 bg-white px-3 py-1.5 text-xs font-semibold text-emerald-800 shadow-2xs hover:bg-emerald-100 disabled:opacity-50 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-200 dark:hover:bg-slate-800"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${websiteSyncing ? 'animate-spin' : ''}`}
                        />
                        <span>{websiteSyncing ? 'Syncing…' : 'Sync Website Now'}</span>
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleSaveSettings()}
                      className="hb-btn-anim inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-orange-600 to-amber-600 px-4 py-2 text-xs font-semibold text-white shadow-sm hover:from-orange-500 hover:to-amber-500 disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" />
                      <span>{saving ? 'Saving…' : 'Save Limits & Features'}</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (inline) {
    return innerContent;
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-2 sm:p-4 backdrop-blur-[1px]">
      {innerContent}
    </div>
  );
}
