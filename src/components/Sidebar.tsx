import { useState } from 'react';
import {
  Brain,
  Check,
  Globe,
  MessageSquare,
  Mic,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import type { Conversation, ExtensionConnectionState } from '../types/fiha';
import { FihaAvatar } from './FihaOrb';

export type ActiveSection = 'chat' | 'memory' | 'browser' | 'voice' | 'settings';

interface SidebarProps {
  assistantName: string;
  collapsed: boolean;
  mobileOpen: boolean;
  activeSection: ActiveSection;
  conversations: Conversation[];
  activeConversationId: string | null;
  memoryCount: number;
  extensionState: ExtensionConnectionState;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
  onSelectSection: (section: ActiveSection) => void;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onRenameConversation: (id: string, title: string) => void;
  onDeleteConversation: (id: string) => void;
  onClearCurrentChat: () => void;
}

export function Sidebar({
  assistantName,
  collapsed,
  mobileOpen,
  activeSection,
  conversations,
  activeConversationId,
  memoryCount,
  extensionState,
  onToggleCollapse,
  onCloseMobile,
  onSelectSection,
  onNewChat,
  onSelectConversation,
  onRenameConversation,
  onDeleteConversation,
  onClearCurrentChat,
}: SidebarProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);

  const filteredConversations = conversations.filter((c) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      c.title.toLowerCase().includes(q) ||
      c.messages.some((m) => m.content.toLowerCase().includes(q))
    );
  });

  const handleStartRename = (conv: Conversation) => {
    setEditingId(conv.id);
    setEditingTitle(conv.title);
  };

  const handleCommitRename = (id: string) => {
    const trimmed = editingTitle.trim();
    if (trimmed) {
      onRenameConversation(id, trimmed);
    }
    setEditingId(null);
  };

  const extStatusText =
    extensionState === 'connected'
      ? 'Connected'
      : extensionState === 'working'
        ? 'Working'
        : extensionState === 'waiting_permission'
          ? 'Permission'
          : 'Offline';

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#0B0F1C] border-r border-slate-200 dark:border-slate-800/80 text-slate-800 dark:text-slate-200 select-none">
      {/* Brand header */}
      <div className={`flex items-center ${collapsed ? 'justify-center px-2' : 'justify-between px-4'} h-14 border-b border-slate-200 dark:border-slate-800/80 shrink-0`}>
        <button
          onClick={() => {
            onSelectSection('chat');
            onCloseMobile();
          }}
          className="flex items-center gap-2.5 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 rounded-lg"
        >
          <FihaAvatar size="md" />
          {!collapsed && (
            <span className="text-base font-semibold tracking-tight text-slate-900 dark:text-white truncate">
              {assistantName}
            </span>
          )}
        </button>

        {!collapsed && (
          <div className="flex items-center gap-1">
            <button
              onClick={onToggleCollapse}
              title="Collapse sidebar"
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
            <button
              onClick={onCloseMobile}
              title="Close menu"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Expand button when collapsed on desktop */}
      {collapsed && (
        <div className="hidden lg:flex justify-center pt-3">
          <button
            onClick={onToggleCollapse}
            title="Expand sidebar"
            className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* New Chat Button */}
      <div className={`${collapsed ? 'px-2 pt-3' : 'px-3 pt-3'} shrink-0`}>
        <button
          onClick={() => {
            onNewChat();
            onSelectSection('chat');
            onCloseMobile();
          }}
          title="New Chat"
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'justify-start gap-2.5 px-3.5'
          } h-10 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400`}
        >
          <Plus className="w-4 h-4 shrink-0" />
          {!collapsed && <span>New Chat</span>}
        </button>
      </div>

      {/* Search Conversations */}
      {!collapsed && (
        <div className="px-3 pt-3 pb-2 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search conversations..."
              className="w-full h-9 pl-8.5 pr-3 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-indigo-500 transition-colors"
            />
          </div>
        </div>
      )}

      {/* Recent Conversations */}
      <div className="flex-1 overflow-y-auto px-2.5 py-2 space-y-0.5 min-h-0">
        {!collapsed && (
          <div className="px-2 pb-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            Recent conversations
          </div>
        )}

        {!collapsed && filteredConversations.length === 0 && (
          <p className="px-2 py-4 text-xs text-slate-400 dark:text-slate-500">
            {searchQuery ? 'No matching conversations.' : 'Start a conversation with Fiha.'}
          </p>
        )}

        {!collapsed &&
          filteredConversations.map((conv) => {
            const isActive = activeSection === 'chat' && conv.id === activeConversationId;
            const isEditing = editingId === conv.id;

            return (
              <div
                key={conv.id}
                className={`group flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm transition-colors ${
                  isActive
                    ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white font-medium'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100/70 dark:hover:bg-slate-800/40 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-60" />

                {isEditing ? (
                  <div className="flex-1 flex items-center gap-1 min-w-0">
                    <input
                      autoFocus
                      value={editingTitle}
                      onChange={(e) => setEditingTitle(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitRename(conv.id);
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                      className="flex-1 min-w-0 bg-white dark:bg-slate-950 border border-indigo-500 rounded px-1.5 py-0.5 text-xs text-slate-900 dark:text-white focus:outline-none"
                    />
                    <button
                      onClick={() => handleCommitRename(conv.id)}
                      className="p-1 text-emerald-500 hover:text-emerald-400"
                      title="Save title"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      onClick={() => {
                        onSelectConversation(conv.id);
                        onSelectSection('chat');
                        onCloseMobile();
                      }}
                      className="flex-1 text-left truncate text-xs leading-5"
                      title={conv.title}
                    >
                      {conv.title}
                    </button>
                    <div className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleStartRename(conv);
                        }}
                        title="Rename conversation"
                        className="p-1 rounded text-slate-400 hover:text-slate-900 dark:hover:text-white"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteConversation(conv.id);
                        }}
                        title="Delete conversation"
                        className="p-1 rounded text-slate-400 hover:text-rose-500"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
      </div>

      {/* Primary workspace navigation */}
      <div className="border-t border-slate-200 dark:border-slate-800/80 p-2.5 space-y-1 shrink-0">
        <button
          onClick={() => {
            onSelectSection('memory');
            onCloseMobile();
          }}
          title="Memory"
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'justify-between px-3'
          } h-10 rounded-lg text-sm transition-colors whitespace-nowrap ${
            activeSection === 'memory'
              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Brain className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Memory</span>}
          </span>
          {!collapsed && (
            <span className="text-xs text-slate-400 dark:text-slate-500 tabular-nums">
              {memoryCount}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            onSelectSection('browser');
            onCloseMobile();
          }}
          title="Browser Activity"
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'justify-between px-3'
          } h-10 rounded-lg text-sm transition-colors whitespace-nowrap ${
            activeSection === 'browser'
              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2.5">
            <Globe className="w-4 h-4 shrink-0" />
            {!collapsed && <span>Browser Activity</span>}
          </span>
          {!collapsed && (
            <span
              className={`text-xs ${
                extensionState === 'connected' || extensionState === 'working'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-400 dark:text-slate-500'
              }`}
            >
              {extStatusText}
            </span>
          )}
        </button>

        <button
          onClick={() => {
            onSelectSection('voice');
            onCloseMobile();
          }}
          title="Voice Settings"
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'justify-start gap-2.5 px-3'
          } h-10 rounded-lg text-sm transition-colors whitespace-nowrap ${
            activeSection === 'voice'
              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Mic className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Voice Settings</span>}
        </button>

        <button
          onClick={() => {
            onSelectSection('settings');
            onCloseMobile();
          }}
          title="Settings"
          className={`w-full flex items-center ${
            collapsed ? 'justify-center px-0' : 'justify-start gap-2.5 px-3'
          } h-10 rounded-lg text-sm transition-colors whitespace-nowrap ${
            activeSection === 'settings'
              ? 'bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 font-medium'
              : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          {!collapsed && <span>Settings</span>}
        </button>

        {/* Clear Chat option with safe inline confirmation */}
        {!collapsed && (
          <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800/60">
            {confirmClear ? (
              <div className="flex items-center justify-between px-2 py-1.5 text-xs">
                <span className="text-rose-600 dark:text-rose-400 font-medium">Clear current chat?</span>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => {
                      onClearCurrentChat();
                      setConfirmClear(false);
                    }}
                    className="px-2 py-1 rounded bg-rose-600 text-white hover:bg-rose-500"
                  >
                    Clear
                  </button>
                  <button
                    onClick={() => setConfirmClear(false)}
                    className="px-2 py-1 rounded text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white"
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setConfirmClear(true)}
                className="w-full flex items-center gap-2.5 px-3 h-9 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-500/5 transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>Clear Chat</span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside
        className={`hidden lg:block shrink-0 h-full transition-all duration-200 ${
          collapsed ? 'w-[68px]' : 'w-[268px]'
        }`}
      >
        {sidebarContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-xs"
            onClick={onCloseMobile}
          />
          <div className="relative w-[280px] max-w-[85vw] h-full z-10">
            {sidebarContent}
          </div>
        </div>
      )}
    </>
  );
}
