import { useEffect } from 'react';
import type { User } from 'firebase/auth';
import {
  BookOpen,
  FileUp,
  Film,
  FolderSync,
  HardDrive,
  Lock,
  LogOut,
  MessageSquareText,
  Plus,
  Settings,
  Unlock,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type { WorkspaceTab } from '../types';

interface SidebarDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenChat: () => void;
  onUploadNote: () => void;
  onUploadVideo: () => void;
  onOpenSettings: () => void;
  onOpenCloudSync?: () => void;
  pendingRestoreCount?: number;
  ownerUnlocked: boolean;
  user: User | null;
  isOnline: boolean;
  onSignOut: () => void;
}

export function SidebarDrawer({
  isOpen,
  onClose,
  activeTab,
  onSelectTab,
  onOpenChat,
  onUploadNote,
  onUploadVideo,
  onOpenSettings,
  onOpenCloudSync,
  pendingRestoreCount = 0,
  ownerUnlocked,
  user,
  isOnline,
  onSignOut,
}: SidebarDrawerProps) {
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  const menuItems: {
    id: WorkspaceTab;
    label: string;
    icon: typeof BookOpen;
    onPlusClick?: () => void;
    plusLabel?: string;
  }[] = [
    {
      id: 'my-notes',
      label: 'My Notes',
      icon: BookOpen,
      onPlusClick: onUploadNote,
      plusLabel: 'Upload PDF Note',
    },
    {
      id: 'animated-videos',
      label: 'Animated videos',
      icon: Film,
      onPlusClick: onUploadVideo,
      plusLabel: 'Upload animated video',
    },
    {
      id: 'offline-vault',
      label: 'Offline Vault',
      icon: HardDrive,
    },
  ];

  return (
    <div
      className={`fixed inset-0 z-50 transition-opacity duration-200 ${
        isOpen ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'
      }`}
      aria-hidden={!isOpen}
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="absolute inset-0 bg-zinc-900/40 dark:bg-black/60 backdrop-blur-[1px]"
      />

      {/* Left Slidebar Panel */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="StudyNow navigation sidebar"
        className={`relative h-full w-72 max-w-[85vw] bg-[#FAF9F6] dark:bg-zinc-900 border-r border-zinc-200 dark:border-zinc-800 flex flex-col justify-between transition-transform duration-200 ease-out ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div className="flex-1 overflow-y-auto">
          {/* Sidebar Header */}
          <div className="h-16 px-5 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/assets/aistudio/IMG-20261004-WA0017_caad568a.jpg"
                alt="StudyNow logo"
                className="w-8 h-8 rounded-lg object-cover bg-white ring-1 ring-zinc-200/80 dark:ring-zinc-700 shrink-0"
              />
              <span className="font-display text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 truncate">
                StudyNow
              </span>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sidebar"
              className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-200/60 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Menu Section */}
          <div className="p-4 space-y-1">
            <p className="px-3 pb-1 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Menu
            </p>
            {menuItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <div
                  key={item.id}
                  className={`w-full min-h-[44px] rounded-lg flex items-center transition-colors ${
                    active
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white border border-zinc-200 dark:border-zinc-700'
                      : 'text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60 hover:text-zinc-900 dark:hover:text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      onClose();
                    }}
                    className="flex-1 min-h-[44px] pl-3 pr-2 py-2 flex items-center justify-between text-sm font-medium cursor-pointer text-left"
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active ? 'text-blue-600 dark:text-blue-400' : 'text-zinc-500 dark:text-zinc-400'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </span>
                  </button>

                  {item.onPlusClick && ownerUnlocked && (
                    <button
                      type="button"
                      onClick={() => {
                        item.onPlusClick?.();
                        onClose();
                      }}
                      aria-label={item.plusLabel}
                      title={item.plusLabel}
                      className="mr-1.5 w-8 h-8 inline-flex items-center justify-center rounded-md text-zinc-500 dark:text-zinc-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-zinc-200/70 dark:hover:bg-zinc-700/70 transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Study Tools & Actions */}
          <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 space-y-1">
            <p className="px-3 pb-1 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Study Tools
            </p>
            <button
              type="button"
              onClick={() => {
                onOpenChat();
                onClose();
              }}
              className="w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center gap-3 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60 transition-colors cursor-pointer"
            >
              <MessageSquareText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <span>StudyTutor Ai</span>
            </button>

            {user && ownerUnlocked && (
              <>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    onUploadNote();
                    onClose();
                  }}
                  className="w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center gap-3 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60 disabled:text-zinc-400 dark:disabled:text-zinc-600 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <FileUp className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                  <span>Upload PDF Note</span>
                </button>

                {onOpenCloudSync && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenCloudSync();
                      onClose();
                    }}
                    className="w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-2 text-sm font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-200/50 dark:hover:bg-zinc-800/60 transition-colors cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-3 truncate">
                      <FolderSync className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="truncate">Cloud &amp; PC Sync</span>
                    </span>
                    {pendingRestoreCount > 0 && (
                      <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300 shrink-0">
                        {pendingRestoreCount} req
                      </span>
                    )}
                  </button>
                )}
              </>
            )}
          </div>

          {/* Connectivity Status */}
          <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 space-y-2">
            <p className="px-3 text-xs font-medium text-zinc-500 dark:text-zinc-400">
              Connection
            </p>
            <div className="px-3 py-1.5 flex items-center gap-2 text-xs font-medium">
              {isOnline ? (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  <span className="text-emerald-700 dark:text-emerald-400">
                    Online
                  </span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span className="text-amber-700 dark:text-amber-400">
                    Offline
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Footer: Account (when signed in) + Bottommost Settings */}
        <div className="border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950">
          {user && (
            <div className="px-4 py-3 border-b border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                  {user.displayName || 'StudyNow User'}
                </p>
                <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                  {user.email}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onSignOut();
                  onClose();
                }}
                aria-label="Sign out"
                className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Small Settings button at the bottommost of the slidebar */}
          <div className="px-3 py-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                onOpenSettings();
                onClose();
              }}
              aria-label="Upload settings"
              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg flex items-center justify-between text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800/80 transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <Settings className="w-4 h-4 text-zinc-500 dark:text-zinc-400" />
                <span>Settings</span>
              </span>
              {ownerUnlocked ? (
                <Unlock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500" />
              )}
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
}
