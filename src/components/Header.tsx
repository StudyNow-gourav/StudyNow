import type { User } from 'firebase/auth';
import { Menu, Moon, Sun, Upload } from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';

interface HeaderProps {
  user: User | null;
  isOnline: boolean;
  ownerUnlocked: boolean;
  onUploadPdf: () => void;
  onSignIn: () => void;
  onLogoClick: () => void;
  onOpenSidebar: () => void;
  sidebarOpen: boolean;
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
}

export function Header({
  user,
  isOnline,
  ownerUnlocked,
  onUploadPdf,
  onSignIn,
  onLogoClick,
  onOpenSidebar,
  sidebarOpen,
  theme,
  onToggleTheme,
}: HeaderProps) {
  const isDark = theme === 'dark';

  return (
    <header className="sticky top-0 z-30 pt-[env(safe-area-inset-top)] bg-[#FAF9F6]/95 dark:bg-zinc-950/95 backdrop-blur-sm border-b border-zinc-200 dark:border-zinc-800 transition-colors">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Sidebar trigger (3 horizontal lines) + Brand wordmark */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
          <button
            type="button"
            onClick={onOpenSidebar}
            aria-label="Open left sidebar"
            aria-expanded={sidebarOpen}
            className="min-w-[40px] min-h-[40px] -ml-1.5 sm:-ml-2 inline-flex items-center justify-center text-zinc-700 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800 rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <Menu className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={onLogoClick}
            className="inline-flex items-center gap-2 sm:gap-2.5 font-display text-lg sm:text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            <img
              src="/assets/aistudio/IMG-20261004-WA0017_caad568a.jpg"
              alt="StudyNow logo"
              className="w-8 h-8 rounded-lg object-cover bg-white ring-1 ring-zinc-200/80 dark:ring-zinc-700 shrink-0"
            />
            <span>StudyNow</span>
          </button>
        </div>

        {/* Right: Download / Install + Owner Upload PDF / Sign in + Cylindrical Dark/Light Theme Switch */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          <PWAInstallButton variant="compact" />

          {user ? (
            ownerUnlocked && (
              <button
                type="button"
                onClick={onUploadPdf}
                disabled={!isOnline}
                title={!isOnline ? 'Online connection required to upload PDFs' : undefined}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3.5 min-h-[38px] sm:min-h-[40px] text-xs sm:text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950"
              >
                <Upload className="w-4 h-4" />
                <span className="sm:hidden">Upload</span>
                <span className="hidden sm:inline">Upload PDF</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={!isOnline}
              className="px-3 sm:px-4 min-h-[38px] sm:min-h-[40px] text-xs sm:text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-800 disabled:text-zinc-500 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950"
            >
              Sign in
            </button>
          )}

          {/* Cylindrical Dark + Light Theme Toggle */}
          <button
            type="button"
            role="switch"
            aria-checked={isDark}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            onClick={onToggleTheme}
            className={`relative w-14 h-7 rounded-full p-0.5 flex items-center border transition-colors duration-150 cursor-pointer shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${
              isDark
                ? 'bg-zinc-800 border-zinc-700'
                : 'bg-zinc-200 border-zinc-300'
            }`}
          >
            <span className="sr-only">
              {isDark ? 'Dark theme active' : 'Light theme active'}
            </span>
            <span
              className={`w-6 h-6 rounded-full flex items-center justify-center shadow-xs transition-transform duration-150 ${
                isDark
                  ? 'translate-x-7 bg-zinc-950 text-blue-400'
                  : 'translate-x-0 bg-white text-amber-500'
              }`}
            >
              {isDark ? (
                <Moon className="w-3.5 h-3.5" />
              ) : (
                <Sun className="w-3.5 h-3.5" />
              )}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
