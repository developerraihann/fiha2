import { useState } from 'react';
import {
  Brain,
  Check,
  Pencil,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { MemoryCategory, MemoryItem } from '../types/fiha';

interface MemoryDashboardProps {
  memories: MemoryItem[];
  autoMemoryEnabled: boolean;
  onToggleAutoMemory: (enabled: boolean) => void;
  onAddMemory: (content: string, category: MemoryCategory) => void;
  onUpdateMemory: (id: string, content: string, category: MemoryCategory) => void;
  onDeleteMemory: (id: string) => void;
  onClearAllMemories: () => void;
}

const CATEGORIES: Array<{ value: 'all' | MemoryCategory; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'identity', label: 'Identity' },
  { value: 'projects', label: 'Projects' },
  { value: 'preferences', label: 'Preferences' },
  { value: 'goals', label: 'Goals' },
  { value: 'tools', label: 'Tools' },
  { value: 'instructions', label: 'Instructions' },
  { value: 'decisions', label: 'Decisions' },
  { value: 'other', label: 'Other' },
];

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return '';
  }
}

export function MemoryDashboard({
  memories,
  autoMemoryEnabled,
  onToggleAutoMemory,
  onAddMemory,
  onUpdateMemory,
  onDeleteMemory,
  onClearAllMemories,
}: MemoryDashboardProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | MemoryCategory>('all');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newContent, setNewContent] = useState('');
  const [newCategory, setNewCategory] = useState<MemoryCategory>('projects');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editCategory, setEditCategory] = useState<MemoryCategory>('other');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const filtered = memories.filter((m) => {
    if (categoryFilter !== 'all' && m.category !== categoryFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return m.content.toLowerCase().includes(q) || m.category.toLowerCase().includes(q);
  });

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newContent.trim();
    if (!trimmed) return;
    onAddMemory(trimmed, newCategory);
    setNewContent('');
    setShowAddForm(false);
  };

  const handleStartEdit = (mem: MemoryItem) => {
    setEditingId(mem.id);
    setEditContent(mem.content);
    setEditCategory(mem.category);
  };

  const handleSaveEdit = (id: string) => {
    const trimmed = editContent.trim();
    if (!trimmed) return;
    onUpdateMemory(id, trimmed, editCategory);
    setEditingId(null);
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F8FAFC] dark:bg-[#070A13] px-4 lg:px-8 py-6">
      <div className="max-w-4xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-white">
              Long-Term Memory
            </h1>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              Facts Fiha remembers across conversations. Stored locally in IndexedDB; passwords and secrets are never saved.
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <span>Automatic Memory</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoMemoryEnabled}
                onClick={() => onToggleAutoMemory(!autoMemoryEnabled)}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
                  autoMemoryEnabled ? 'bg-indigo-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    autoMemoryEnabled ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </label>

            <button
              onClick={() => setShowAddForm((s) => !s)}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>Add Memory</span>
            </button>
          </div>
        </div>

        {/* Add Memory Form */}
        {showAddForm && (
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] p-4 space-y-3"
          >
            <div className="text-sm font-medium text-slate-900 dark:text-white">
              Save a new fact for Fiha
            </div>
            <textarea
              rows={2}
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              placeholder="e.g., My website is TechToolIT.com where I publish technology articles and digital resources."
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-indigo-500"
            />
            <div className="flex flex-wrap items-center justify-between gap-3">
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value as MemoryCategory)}
                className="h-9 px-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
              >
                {CATEGORIES.filter((c) => c.value !== 'all').map((c) => (
                  <option key={c.value} value={c.value}>
                    Category: {c.label}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="h-9 px-3 rounded-lg text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!newContent.trim()}
                  className="h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-medium"
                >
                  Save Memory
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Search & Category Filter */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search saved memories..."
              className="w-full h-9 pl-9 pr-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.value}
                onClick={() => setCategoryFilter(cat.value)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  categoryFilter === cat.value
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800/70'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        {/* Memory List */}
        {filtered.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] p-10 text-center">
            <Brain className="w-8 h-8 text-slate-400 mx-auto" />
            <h2 className="mt-3 text-sm font-semibold text-slate-900 dark:text-white">
              {memories.length === 0 ? 'No memories saved yet' : 'No matching memories'}
            </h2>
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
              {memories.length === 0
                ? 'As you chat with Fiha about your websites, ongoing projects, preferred tools, or goals, she automatically saves important long-term facts here.'
                : 'Try adjusting your search query or switching to the All category.'}
            </p>
            {memories.length === 0 && (
              <button
                onClick={() => setShowAddForm(true)}
                className="mt-4 inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
              >
                <Plus className="w-4 h-4" />
                Add First Memory
              </button>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1221] divide-y divide-slate-200 dark:divide-slate-800/80">
            {filtered.map((mem) => {
              const isEditing = editingId === mem.id;
              return (
                <div key={mem.id} className="p-4 flex flex-col gap-2">
                  {isEditing ? (
                    <div className="space-y-2.5">
                      <textarea
                        rows={2}
                        value={editContent}
                        onChange={(e) => setEditContent(e.target.value)}
                        className="w-full rounded-lg border border-indigo-500 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm text-slate-900 dark:text-slate-100 focus:outline-none"
                      />
                      <div className="flex items-center justify-between gap-2">
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value as MemoryCategory)}
                          className="h-8 px-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs text-slate-800 dark:text-slate-200"
                        >
                          {CATEGORIES.filter((c) => c.value !== 'all').map((c) => (
                            <option key={c.value} value={c.value}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => setEditingId(null)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                          >
                            <X className="w-3.5 h-3.5" /> Cancel
                          </button>
                          <button
                            onClick={() => handleSaveEdit(mem.id)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 text-white text-xs font-medium hover:bg-indigo-500"
                          >
                            <Check className="w-3.5 h-3.5" /> Save
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed">
                          {mem.content}
                        </p>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          <span className="capitalize font-medium text-indigo-600 dark:text-indigo-400">
                            {mem.category}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">Created {formatDate(mem.createdAt)}</span>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">Updated {formatDate(mem.updatedAt)}</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => handleStartEdit(mem)}
                          title="Edit memory"
                          className="p-2 rounded-lg text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteMemory(mem.id)}
                          title="Delete memory"
                          className="p-2 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Footer actions */}
        {memories.length > 0 && (
          <div className="flex items-center justify-between pt-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="tabular-nums">
              Showing {filtered.length} of {memories.length} memories
            </span>

            {confirmClearAll ? (
              <div className="flex items-center gap-2">
                <span className="text-rose-600 dark:text-rose-400 font-medium">
                  Delete all saved memories?
                </span>
                <button
                  onClick={() => {
                    onClearAllMemories();
                    setConfirmClearAll(false);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 text-white font-medium hover:bg-rose-500"
                >
                  Confirm Clear All
                </button>
                <button
                  onClick={() => setConfirmClearAll(false)}
                  className="px-2.5 py-1.5 rounded-lg hover:text-slate-900 dark:hover:text-white"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClearAll(true)}
                className="text-rose-600 dark:text-rose-400 hover:underline font-medium"
              >
                Clear All Memories
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
