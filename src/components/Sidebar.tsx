import {
  BookOpen,
  Check,
  MessageSquare,
  Package,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type { Conversation } from '../types';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  conversations: Conversation[];
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  onNewChat: () => void;
  onRenameConversation: (id: string, title: string) => Promise<void>;
  onDeleteConversation: (id: string) => Promise<void>;
  onOpenKnowledge: () => void;
  onOpenCapabilities: () => void;
}

function groupConversationsByDate(conversations: Conversation[]) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const yesterdayStart = todayStart - 86_400_000;
  const weekStart = todayStart - 7 * 86_400_000;

  const groups: { label: string; items: Conversation[] }[] = [
    { label: 'Today', items: [] },
    { label: 'Yesterday', items: [] },
    { label: 'Previous 7 Days', items: [] },
    { label: 'Older', items: [] },
  ];

  for (const conv of conversations) {
    const ts = new Date(conv.updatedAt).getTime();
    if (ts >= todayStart) groups[0].items.push(conv);
    else if (ts >= yesterdayStart) groups[1].items.push(conv);
    else if (ts >= weekStart) groups[2].items.push(conv);
    else groups[3].items.push(conv);
  }

  return groups.filter((g) => g.items.length > 0);
}

export function Sidebar({
  open,
  onClose,
  conversations,
  activeConversationId,
  onSelectConversation,
  onNewChat,
  onRenameConversation,
  onDeleteConversation,
  onOpenKnowledge,
  onOpenCapabilities,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');

  const filtered = useMemo(() => {
    const seen = new Set<string>();
    const unique: Conversation[] = [];
    for (const c of conversations) {
      if (!c || !c.id || seen.has(c.id)) continue;
      seen.add(c.id);
      unique.push(c);
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return unique;
    return unique.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, searchQuery]);

  const groups = useMemo(() => groupConversationsByDate(filtered), [filtered]);

  const startRename = (conv: Conversation) => {
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const commitRename = async (id: string) => {
    const trimmed = editingTitle.trim();
    setEditingId(null);
    if (trimmed) {
      await onRenameConversation(id, trimmed);
    }
  };

  const sidebarContent = (
    <aside className="flex h-full min-h-0 w-[276px] max-w-[85vw] flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
      {/* Brand Block */}
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 px-4 py-3.5 dark:border-slate-800">
        <div className="min-w-0">
          <div className="truncate font-display text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Haidar Bhai 1 Digital Network
          </div>
          <div className="truncate text-xs text-slate-500 dark:text-slate-400">
            Student Support
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="hb-btn-anim inline-flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200/80 bg-rose-50/90 text-rose-700 hover:bg-rose-100 lg:hidden dark:border-rose-800/60 dark:bg-rose-950/50 dark:text-rose-300 dark:hover:bg-rose-900/60"
          aria-label="Close navigation sidebar"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* New Chat & Search */}
      <div className="space-y-2.5 p-3">
        <button
          type="button"
          onClick={onNewChat}
          className="hb-btn-anim flex w-full items-center justify-center gap-2 rounded-lg bg-gradient-to-r from-teal-600 to-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:from-teal-700 hover:to-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 whitespace-nowrap"
        >
          <Plus className="hb-btn-icon h-4 w-4 shrink-0" />
          <span>New Chat</span>
        </button>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search conversations…"
            aria-label="Search conversations"
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:bg-white focus:outline-none dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-100 dark:placeholder:text-slate-500 dark:focus:border-teal-500 dark:focus:bg-slate-900"
          />
        </div>
      </div>

      {/* Conversation List */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
        {groups.length === 0 ? (
          <div className="px-3 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
            {searchQuery.trim()
              ? 'No conversations match your search.'
              : 'Your conversation history will appear here.'}
          </div>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <div key={group.label}>
                <div className="px-2.5 pb-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {group.label}
                </div>
                <ul className="space-y-0.5">
                  {group.items.map((conv) => {
                    const isActive = conv.id === activeConversationId;
                    const isEditing = editingId === conv.id;

                    return (
                      <li key={conv.id} className="group relative">
                        {isEditing ? (
                          <div className="flex items-center gap-1 rounded-lg border border-teal-600 bg-white px-2 py-1.5 dark:border-teal-500 dark:bg-slate-900">
                            <input
                              type="text"
                              value={editingTitle}
                              onChange={(e) => setEditingTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') void commitRename(conv.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              autoFocus
                              className="min-w-0 flex-1 bg-transparent text-xs text-slate-900 focus:outline-none dark:text-slate-100"
                            />
                            <button
                              type="button"
                              onClick={() => void commitRename(conv.id)}
                              className="rounded p-1 text-teal-600 hover:bg-slate-100 dark:text-teal-400 dark:hover:bg-slate-800"
                              aria-label="Save conversation title"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div
                            className={`flex items-center gap-1 rounded-lg transition-colors ${
                              isActive
                                ? 'bg-slate-100 text-slate-900 dark:bg-slate-800/90 dark:text-slate-100'
                                : 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800/50'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => onSelectConversation(conv.id)}
                              className="flex min-w-0 flex-1 items-center gap-2.5 px-2.5 py-2 text-left text-[13px]"
                            >
                              <MessageSquare className="h-3.5 w-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
                              <span className="truncate">{conv.title}</span>
                              {(conv.supportState === 'WAITING_FOR_HUMAN' ||
                                conv.supportState === 'HUMAN_ACTIVE') && (
                                <span
                                  className="ml-auto h-2 w-2 shrink-0 rounded-full bg-amber-500"
                                  title="Student Support Team active"
                                />
                              )}
                            </button>

                            <div className="flex shrink-0 items-center pr-1 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100">
                              <button
                                type="button"
                                onClick={() => startRename(conv)}
                                className="rounded p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 dark:hover:bg-slate-700 dark:hover:text-slate-200"
                                aria-label={`Rename ${conv.title}`}
                              >
                                <Pencil className="h-3 w-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteConversation(conv.id)}
                                className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/50 dark:hover:text-red-400"
                                aria-label={`Delete ${conv.title}`}
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Utility Navigation */}
      <div className="border-t border-slate-200 p-3 space-y-2 dark:border-slate-800">
        <button
          type="button"
          onClick={onOpenKnowledge}
          className="hb-btn-anim flex w-full items-center gap-2.5 rounded-xl border border-sky-600/80 bg-gradient-to-r from-sky-600 to-blue-700 px-3.5 py-2.5 text-left text-[13px] font-semibold leading-snug text-white shadow-sm hover:from-sky-500 hover:to-blue-600 dark:border-sky-500/60 dark:from-sky-700 dark:to-blue-800 dark:hover:from-sky-600 dark:hover:to-blue-700"
        >
          <BookOpen className="hb-btn-icon h-4.5 w-4.5 shrink-0 text-sky-100" />
          <span>সকল কোর্স দেখুন ও কিনুন</span>
        </button>

        <button
          type="button"
          onClick={onOpenCapabilities}
          className="hb-btn-anim flex w-full items-center gap-2.5 rounded-xl border border-indigo-600/80 bg-gradient-to-r from-indigo-600 to-violet-700 px-3.5 py-2.5 text-left text-[13px] font-semibold leading-snug text-white shadow-sm hover:from-indigo-500 hover:to-violet-600 dark:border-indigo-500/60 dark:from-indigo-700 dark:to-violet-800 dark:hover:from-indigo-600 dark:hover:to-violet-700"
        >
          <Package className="hb-btn-icon h-4.5 w-4.5 shrink-0 text-indigo-100" />
          <span>লাইফটাইম এক্সেস প্রিমিয়াম সফটওয়্যার</span>
        </button>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent / collapsible sidebar */}
      <div
        className={`hidden lg:block h-full min-h-0 shrink-0 transition-[width] duration-200 overflow-hidden ${
          open ? 'w-[276px]' : 'w-0'
        }`}
      >
        {sidebarContent}
      </div>

      {/* Mobile slide-over drawer */}
      {open && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={onClose}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}
    </>
  );
}
