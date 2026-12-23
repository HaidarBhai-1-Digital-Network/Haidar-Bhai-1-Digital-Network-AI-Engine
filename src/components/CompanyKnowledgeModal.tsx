import { BookOpen, Building2, GraduationCap, ShieldCheck, Wrench, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import {
  KNOWLEDGE_CATEGORIES,
  SOFTWARE_RESOURCE_CATEGORIES,
  type CompanyProfile,
  type CourseRecord,
  type KnowledgeEntry,
  type SoftwareResourceCategory,
  type SoftwareResourceRecord,
  type User,
} from '../types';

interface CompanyKnowledgeModalProps {
  open: boolean;
  onClose: () => void;
  user: User | null;
  allowAdminManage?: boolean;
  onOpenAdminKnowledge: () => void;
}

type KnowledgeSectionTab = 'courses' | 'tools' | 'identity' | 'policies';

const RESOURCE_CATEGORY_LABELS: Record<SoftwareResourceCategory, string> = {
  organization_tool: 'Organization Tool',
  zip_package: 'ZIP Package',
  pdf_guide: 'PDF Guide',
  software_guide: 'Software Guide',
};

export function CompanyKnowledgeModal({
  open,
  onClose,
  user,
  allowAdminManage = false,
  onOpenAdminKnowledge,
}: CompanyKnowledgeModalProps) {
  const [sectionTab, setSectionTab] = useState<KnowledgeSectionTab>('courses');
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('');
  const [resources, setResources] = useState<SoftwareResourceRecord[]>([]);
  const [selectedResourceCategory, setSelectedResourceCategory] = useState<string>('All');
  const [selectedResourceId, setSelectedResourceId] = useState<string>('');
  const [entries, setEntries] = useState<KnowledgeEntry[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    setError(null);
    api
      .getKnowledge()
      .then((res) => {
        setProfile(res.companyProfile);
        setCourses(res.courses || []);
        setResources(res.softwareResources || []);
        setEntries(res.entries || []);
        if (res.courses?.length > 0) {
          setSelectedCourseId((prev) =>
            res.courses.some((c) => c.id === prev) ? prev : res.courses[0].id
          );
        }
        if (res.softwareResources?.length > 0) {
          setSelectedResourceId((prev) =>
            res.softwareResources.some((r) => r.id === prev) ? prev : res.softwareResources[0].id
          );
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load company knowledge.'))
      .finally(() => setLoading(false));
  }, [open]);

  const filteredEntries = useMemo(() => {
    if (selectedCategory === 'All') return entries;
    return entries.filter((e) => e.category === selectedCategory);
  }, [entries, selectedCategory]);

  const filteredResources = useMemo(() => {
    if (selectedResourceCategory === 'All') return resources;
    return resources.filter((r) => r.category === selectedResourceCategory);
  }, [resources, selectedResourceCategory]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) || courses[0] || null,
    [courses, selectedCourseId]
  );

  const activeResource = useMemo(
    () =>
      filteredResources.find((r) => r.id === selectedResourceId) ||
      filteredResources[0] ||
      null,
    [filteredResources, selectedResourceId]
  );

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="knowledge-modal-title"
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]"
      >
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <BookOpen className="h-5 w-5 text-teal-700 dark:text-teal-400" />
            <div>
              <h2
                id="knowledge-modal-title"
                className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
              >
                Company & Course Knowledge Base
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Haidar Bhai 1 Digital Network · Official Grounded Source
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="hb-btn-anim rounded-lg border border-rose-200/80 bg-rose-50/90 p-1.5 text-rose-700 hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section Tabs */}
        <div className="flex flex-wrap gap-1.5 border-b border-slate-200 bg-slate-50/70 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
          <button
            type="button"
            onClick={() => setSectionTab('courses')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
              sectionTab === 'courses'
                ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-slate-200 bg-white/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <GraduationCap className="h-3.5 w-3.5" />
            <span>Courses ({courses.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSectionTab('tools')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
              sectionTab === 'tools'
                ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-slate-200 bg-white/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Wrench className="h-3.5 w-3.5" />
            <span>Tools & Resources ({resources.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSectionTab('identity')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
              sectionTab === 'identity'
                ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-slate-200 bg-white/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <Building2 className="h-3.5 w-3.5" />
            <span>Company & Contact</span>
          </button>
          <button
            type="button"
            onClick={() => setSectionTab('policies')}
            className={`hb-btn-anim inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
              sectionTab === 'policies'
                ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                : 'border-slate-200 bg-white/90 text-slate-700 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="h-3.5 w-3.5" />
            <span>Policies, FAQs & Updates ({entries.length})</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">
              Loading official knowledge base…
            </div>
          ) : error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {error}
            </div>
          ) : sectionTab === 'courses' ? (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Official course categories at Haidar Bhai 1 Digital Network. Initial topic areas
                organize student learning support; unconfigured details (such as syllabus, fee,
                duration, certificate, and schedule) remain honestly marked{' '}
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Not yet configured
                </span>{' '}
                until updated by an administrator.
              </p>

              {/* Course Pills */}
              <div className="flex flex-wrap gap-1.5">
                {courses.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedCourseId(c.id)}
                    className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                      activeCourse?.id === c.id
                        ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                        : 'border-slate-200 bg-slate-100/80 text-slate-700 hover:border-teal-400 hover:bg-teal-50/70 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>

              {activeCourse && (
                <div className="hb-card-anim rounded-xl border border-slate-200 divide-y divide-slate-200 dark:border-slate-800 dark:divide-slate-800">
                  <div className="p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {activeCourse.name}
                      </h3>
                      <span className="text-xs text-teal-700 font-medium dark:text-teal-400">
                        Official Course Category
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {activeCourse.introduction}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Initial Topic Areas (Learning Support Scope)
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                        {activeCourse.initialTopics}
                      </p>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        What Students Will Learn
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                        {activeCourse.whatStudentsLearn}
                      </p>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Learning Outcomes
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                        {activeCourse.learningOutcomes}
                      </p>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Student Support Arrangements
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                        {activeCourse.studentSupport}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 bg-slate-50/70 p-4 sm:grid-cols-3 dark:bg-slate-900/40">
                    {(
                      [
                        ['Detailed Syllabus', activeCourse.detailedSyllabus],
                        ['Duration', activeCourse.duration],
                        ['Course Fee', activeCourse.fee],
                        ['Class Schedule', activeCourse.classSchedule],
                        ['Certificate', activeCourse.certificateInfo],
                        ['Admission Requirements', activeCourse.admissionRequirements],
                        ['Practical Projects', activeCourse.practicalProjects],
                        ['Software & Tools', activeCourse.softwareAndTools],
                        ['Beginner Requirements', activeCourse.beginnerRequirements],
                        ['Class Structure', activeCourse.classStructure],
                        ['FAQs', activeCourse.faqs],
                      ] as const
                    ).map(([label, value]) => {
                      const pending = value === 'Not yet configured';
                      return (
                        <div key={label} className="space-y-0.5">
                          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                            {label}
                          </div>
                          <div
                            className={`text-xs leading-snug ${
                              pending
                                ? 'italic text-amber-700 dark:text-amber-400'
                                : 'text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            {value}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : sectionTab === 'tools' ? (
            <div className="space-y-4">
              <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                Verified software tools, batch automation systems, PDF guides, and ZIP setup
                resources maintained by Haidar Bhai 1 Digital Network. Tool A (high-quality Adobe
                Illustrator batch processing) and Tool B (normal automation batch system) serve
                distinct workflows.
              </p>

              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setSelectedResourceCategory('All')}
                  className={`hb-btn-anim rounded-md border px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                    selectedResourceCategory === 'All'
                      ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                      : 'bg-slate-100/80 text-slate-700 border-slate-200 hover:bg-teal-50/70 dark:bg-slate-800/80 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                  }`}
                >
                  All ({resources.length})
                </button>
                {SOFTWARE_RESOURCE_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedResourceCategory(cat)}
                    className={`hb-btn-anim rounded-md border px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                      selectedResourceCategory === cat
                        ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                        : 'bg-slate-100/80 text-slate-700 border-slate-200 hover:bg-teal-50/70 dark:bg-slate-800/80 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {RESOURCE_CATEGORY_LABELS[cat]}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {filteredResources.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedResourceId(r.id)}
                    className={`hb-btn-anim rounded-lg border px-3 py-1.5 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                      activeResource?.id === r.id
                        ? 'border-indigo-500 bg-gradient-to-r from-indigo-600 to-violet-600 text-white shadow-sm'
                        : 'border-slate-200 bg-slate-100/80 text-slate-700 hover:border-indigo-400 hover:bg-indigo-50/70 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {r.name}
                  </button>
                ))}
              </div>

              {activeResource ? (
                <div className="hb-card-anim rounded-xl border border-slate-200 divide-y divide-slate-200 dark:border-slate-800 dark:divide-slate-800">
                  <div className="p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-base font-semibold text-slate-900 dark:text-slate-100">
                        {activeResource.name}
                      </h3>
                      <span className="rounded-md bg-teal-50 px-2.5 py-0.5 text-[11px] font-medium text-teal-800 dark:bg-teal-950/60 dark:text-teal-300">
                        {RESOURCE_CATEGORY_LABELS[activeResource.category]}
                      </span>
                    </div>
                    <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                      {activeResource.purpose}
                    </p>
                    {activeResource.documentationRef && (
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Reference: <span className="font-mono">{activeResource.documentationRef}</span>
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2">
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Usage & Setup Instructions
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                        {activeResource.instructions || 'Not yet configured'}
                      </p>
                    </div>
                    <div>
                      <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        Troubleshooting & Safety Notes
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-xs leading-relaxed text-slate-800 dark:text-slate-200">
                        {activeResource.troubleshooting || 'Not yet configured'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-4 bg-slate-50/70 p-4 sm:grid-cols-3 dark:bg-slate-900/40">
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Supported Environment
                      </div>
                      <p className="mt-0.5 text-xs leading-snug text-slate-800 dark:text-slate-200">
                        {activeResource.supportedEnvironment || 'Not yet configured'}
                      </p>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Output / Location
                      </div>
                      <p className="mt-0.5 text-xs leading-snug text-slate-800 dark:text-slate-200">
                        {activeResource.outputLocation || 'Not yet configured'}
                      </p>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Package / File Structure
                      </div>
                      <p className="mt-0.5 whitespace-pre-wrap font-mono text-[11px] leading-snug text-slate-800 dark:text-slate-200">
                        {activeResource.fileStructure || 'Not yet configured'}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  No tools or resources found under this category yet.
                </div>
              )}
            </div>
          ) : sectionTab === 'identity' && profile ? (
            <div className="hb-card-anim divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {(
                [
                  ['Official Organization Name', profile.companyName],
                  ['Official AI Product', profile.productName],
                  ['Official Contact Person', profile.contactPerson || 'Not yet configured'],
                  ['Official Phone / WhatsApp', profile.contactPhone || 'Not yet configured'],
                  ['Official Email', profile.contactEmail || 'Not yet configured'],
                  ['Official Address', profile.contactAddress || 'Not yet configured'],
                  ['Underlying AI Technology Provider', 'Google Gemini'],
                  ['Official Company Description', profile.companyDescription || 'Not yet configured'],
                  [
                    'Project Creator / Developer Name',
                    profile.projectCreatorName || 'Not yet configured',
                  ],
                  [
                    'Founder / Authorized Representative',
                    profile.founderOrRepresentative || 'Not yet configured',
                  ],
                  [
                    'Project Development Information',
                    profile.projectDevelopmentInfo || 'Not yet configured',
                  ],
                ] as const
              ).map(([label, val]) => (
                <div key={label} className="p-4 space-y-1">
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {label}
                  </div>
                  <div
                    className={`text-sm leading-relaxed ${
                      val === 'Not yet configured'
                        ? 'italic text-amber-700 dark:text-amber-400'
                        : 'text-slate-900 dark:text-slate-100'
                    }`}
                  >
                    {val}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap gap-1.5">
                {['All', ...KNOWLEDGE_CATEGORIES].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setSelectedCategory(cat)}
                    className={`hb-btn-anim rounded-md border px-2.5 py-1 text-xs font-medium transition-all whitespace-nowrap shrink-0 ${
                      selectedCategory === cat
                        ? 'border-teal-500 bg-gradient-to-r from-teal-600 to-emerald-600 text-white shadow-sm'
                        : 'bg-slate-100/80 text-slate-700 border-slate-200 hover:bg-teal-50/70 dark:bg-slate-800/80 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              {filteredEntries.length === 0 ? (
                <div className="rounded-xl border border-slate-200 p-6 text-center text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  {selectedCategory === 'All'
                    ? 'No verified company knowledge entries published yet.'
                    : `No official details have been added under "${selectedCategory}" yet.`}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
                  {filteredEntries.map((entry) => (
                    <div key={entry.id} className="p-4 space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-teal-700 dark:text-teal-400">
                          {entry.category}
                        </span>
                        <span className="tabular-nums">
                          Updated {new Date(entry.updatedAt).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {entry.title}
                      </h3>
                      <p className="whitespace-pre-wrap text-sm leading-relaxed text-slate-700 dark:text-slate-300">
                        {entry.content}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 px-5 py-3.5 dark:border-slate-800">
          {allowAdminManage && user?.role === 'admin' ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAdminKnowledge();
              }}
              className="hb-btn-anim inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition-all hover:from-teal-500 hover:to-emerald-500 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Manage in Admin Console</span>
            </button>
          ) : (
            <span className="text-xs text-slate-500 dark:text-slate-400">
              Authorized administrators can edit courses, creator details, and company knowledge.
            </span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="hb-btn-anim rounded-lg border border-slate-200 bg-slate-100/90 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-200/80 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 whitespace-nowrap shrink-0"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
