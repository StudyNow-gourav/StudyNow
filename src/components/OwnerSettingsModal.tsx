import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  FolderSync,
  Lock,
  Settings,
  Smartphone,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteAndroidApk,
  fetchApkStatus,
  setStoredOwnerToken,
  unlockOwnerUpload,
  uploadAndroidApk,
  type ApkStatus,
} from '../lib/videosService';

interface OwnerSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  ownerUnlocked: boolean;
  onUnlockedChange: (unlocked: boolean) => void;
  user: User | null;
  onOpenCloudSync?: () => void;
  driveEmail?: string | null;
  pcFolderName?: string | null;
  pendingRestoreCount?: number;
}

function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function OwnerSettingsModal({
  isOpen,
  onClose,
  ownerUnlocked,
  onUnlockedChange,
  user,
  onOpenCloudSync,
  driveEmail,
  pcFolderName,
  pendingRestoreCount = 0,
}: OwnerSettingsModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [apkStatus, setApkStatus] = useState<ApkStatus>({
    available: false,
    downloadUrl: null,
    sizeBytes: null,
    source: null,
  });
  const [apkUploading, setApkUploading] = useState(false);
  const [apkFeedback, setApkFeedback] = useState<string | null>(null);
  const [apkError, setApkError] = useState<string | null>(null);

  const loadApkStatus = useCallback(async () => {
    const status = await fetchApkStatus();
    setApkStatus(status);
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setApkError(null);
    setApkFeedback(null);
    if (ownerUnlocked) {
      void loadApkStatus();
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, ownerUnlocked, loadApkStatus, onClose]);

  if (!isOpen) return null;

  async function handleUnlockSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim() || submitting) return;

    setSubmitting(true);
    setErrorMsg(null);
    try {
      await unlockOwnerUpload(password);
      setPassword('');
      onUnlockedChange(true);
      await loadApkStatus();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Incorrect password.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleLock() {
    setStoredOwnerToken(null);
    setPassword('');
    setErrorMsg(null);
    onUnlockedChange(false);
    onClose();
  }

  async function handleApkFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !user) return;

    setApkUploading(true);
    setApkError(null);
    setApkFeedback(null);
    try {
      const result = await uploadAndroidApk(file, user);
      setApkStatus({
        available: true,
        downloadUrl: result.downloadUrl,
        sizeBytes: result.sizeBytes,
        source: 'file',
      });
      setApkFeedback(`StudyNow.apk (${formatBytes(result.sizeBytes)}) is now live for direct mobile downloads.`);
      window.dispatchEvent(new Event('studynow-apk-updated'));
    } catch (err) {
      setApkError(err instanceof Error ? err.message : 'Could not upload APK.');
    } finally {
      setApkUploading(false);
    }
  }

  async function handleRemoveApk() {
    if (!user || apkUploading) return;
    setApkUploading(true);
    setApkError(null);
    setApkFeedback(null);
    try {
      await deleteAndroidApk(user);
      setApkStatus({ available: false, downloadUrl: null, sizeBytes: null, source: null });
      setApkFeedback('Hosted StudyNow.apk removed.');
      window.dispatchEvent(new Event('studynow-apk-updated'));
    } catch (err) {
      setApkError(err instanceof Error ? err.message : 'Could not remove APK.');
    } finally {
      setApkUploading(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-900/40 dark:bg-black/70 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Upload settings"
    >
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
              Upload Settings
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {ownerUnlocked ? (
            <div className="space-y-4">
              <div className="flex items-start gap-3 p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60">
                <Unlock className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                    Upload Access Unlocked
                  </p>
                  <p className="text-xs text-emerald-700 dark:text-emerald-300 mt-0.5">
                    The + upload icons are currently visible in My Notes and Animated videos.
                  </p>
                </div>
              </div>

              {onOpenCloudSync && (
                <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FolderSync className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                      <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                        Cloud &amp; PC Folder Sync
                      </h3>
                    </div>
                    {pendingRestoreCount > 0 && (
                      <span className="text-[11px] font-mono text-amber-700 dark:text-amber-300">
                        {pendingRestoreCount} restore {pendingRestoreCount === 1 ? 'request' : 'requests'}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                    {driveEmail
                      ? `Google Drive: ${driveEmail}`
                      : 'Google Drive: Not connected'}
                    {' · '}
                    {pcFolderName ? `PC Folder: ${pcFolderName}` : 'PC Folder: Not linked'}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenCloudSync();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer"
                  >
                    <FolderSync className="w-3.5 h-3.5" />
                    <span>Open Sync &amp; Storage Center</span>
                  </button>
                </div>
              )}

              {/* Android APK Direct Download Hosting */}
              <div className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/50 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                    <h3 className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                      Android APK Download Hosting
                    </h3>
                  </div>
                  {apkStatus.available && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>
                        Live{apkStatus.sizeBytes ? ` (${formatBytes(apkStatus.sizeBytes)})` : ''}
                      </span>
                    </span>
                  )}
                </div>

                <p className="text-[11px] text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  Upload a compiled <span className="font-mono">StudyNow.apk</span> built from the Android project so mobile visitors get a direct <span className="font-mono">.apk</span> file download from the top bar.
                </p>

                {!user ? (
                  <p className="text-[11px] text-amber-700 dark:text-amber-400">
                    Sign in with Google from the top bar to upload or manage StudyNow.apk.
                  </p>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors cursor-pointer ${
                        apkUploading ? 'opacity-60 pointer-events-none' : ''
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {apkUploading
                          ? 'Uploading APK...'
                          : apkStatus.available
                          ? 'Replace StudyNow.apk'
                          : 'Upload StudyNow.apk'}
                      </span>
                      <input
                        type="file"
                        accept=".apk,application/vnd.android.package-archive"
                        onChange={handleApkFileChange}
                        disabled={apkUploading}
                        className="sr-only"
                      />
                    </label>

                    {apkStatus.available && apkStatus.source === 'file' && (
                      <button
                        type="button"
                        onClick={handleRemoveApk}
                        disabled={apkUploading}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800/70 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    )}
                  </div>
                )}

                {apkFeedback && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-400">{apkFeedback}</p>
                )}
                {apkError && (
                  <p className="text-[11px] text-red-600 dark:text-red-400">{apkError}</p>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Done
                </button>
                <button
                  type="button"
                  onClick={handleLock}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-zinc-900 dark:bg-zinc-700 rounded-lg hover:bg-zinc-800 dark:hover:bg-zinc-600 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Lock Upload (+)</span>
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleUnlockSubmit} className="space-y-4">
              <div className="flex items-start gap-2.5 text-xs text-zinc-600 dark:text-zinc-400">
                <Lock className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0 mt-0.5" />
                <p>
                  Enter the owner password to reveal the <strong>+</strong> upload icon and upload notes, videos, or the Android APK.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoFocus
                    required
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (errorMsg) setErrorMsg(null);
                    }}
                    placeholder="Enter owner password..."
                    className="w-full pl-3 pr-9 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                  {errorMsg}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!password.trim() || submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Unlock className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Verifying...' : 'Unlock'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
