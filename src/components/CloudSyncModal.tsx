import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  ExternalLink,
  FolderOpen,
  FolderSync,
  HardDrive,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { GoogleSignInButton } from './GoogleSignInButton';
import {
  connectGoogleDriveAccount,
  deleteDriveFile,
  disconnectGoogleDriveAccount,
  getDriveAccessToken,
  openGoogleDrivePdfPicker,
  refreshDriveAccountQuota,
  setDriveFileAnyoneReadable,
  uploadBlobToGoogleDrive,
  type DriveAccountInfo,
} from '../lib/googleDriveService';
import { formatBytes } from '../lib/offlineVault';
import {
  isCrossOriginIframe,
  isFileSystemSyncSupported,
  publishLocalPdfToCloudAndDrive,
  type PcSyncConfig,
  type PcSyncConflict,
  type ScannedLocalFile,
  type SyncActivityItem,
} from '../lib/pcSyncService';
import { extractPdfAttachment } from '../lib/pdfNote';
import {
  archiveStoredFileChunks,
  computeSha256Hex,
  fetchPdfBytesWithFallback,
  linkDriveMetadataToStoredFile,
} from '../lib/storedFilesService';
import {
  CLASS_LEVELS,
  SUBJECT_CATEGORIES,
  toCategoryTag,
} from '../lib/studyCategories';
import {
  BLUEPRINT_LIMITS,
  sanitizeTags,
  type Note,
  type NoteVisibility,
  type RestoreRequestRecord,
  type StoredFileRecord,
} from '../types';

interface CloudSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  isOnline: boolean;
  driveAccount: DriveAccountInfo | null;
  pcConfig: PcSyncConfig;
  pcFolderPermission: PermissionState | 'unsupported' | 'none';
  syncingNow: boolean;
  syncError: string | null;
  syncNotice?: string | null;
  queuedFiles: ScannedLocalFile[];
  conflicts: PcSyncConflict[];
  activities: SyncActivityItem[];
  myNotes: Note[];
  storedFiles: StoredFileRecord[];
  incomingRequests: RestoreRequestRecord[];
  onChoosePcFolder: () => Promise<void>;
  onResumePcFolder: () => Promise<void>;
  onDisconnectPcFolder: () => Promise<void>;
  onUpdatePcConfig: (partial: Partial<PcSyncConfig>) => Promise<void>;
  onRunSyncNow: () => Promise<void>;
  onPublishQueuedFile: (
    item: ScannedLocalFile,
    meta: { title: string; description: string; tags: string[]; visibility: NoteVisibility }
  ) => Promise<void>;
  onResolveConflictOverwrite: (conflict: PcSyncConflict) => Promise<void>;
  onBatchUploadFolderFiles: (files: FileList) => Promise<void>;
}

interface PendingTagDraft {
  title: string;
  description: string;
  selectedClass: string;
  selectedSubject: string;
  visibility: NoteVisibility;
}

const FIRESTORE_FREE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1 GB Spark tier

function stripPdfExt(name: string): string {
  return name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Study Note';
}

function formatGb(bytes: number): string {
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb <= 0) return '0.00 GB';
  if (gb < 0.01) return `${gb.toFixed(3)} GB`;
  return `${gb.toFixed(2)} GB`;
}

export function CloudSyncModal({
  isOpen,
  onClose,
  user,
  isOnline,
  driveAccount,
  pcConfig,
  pcFolderPermission,
  syncingNow,
  syncError,
  syncNotice,
  queuedFiles,
  conflicts,
  activities,
  myNotes,
  storedFiles,
  incomingRequests,
  onChoosePcFolder,
  onResumePcFolder,
  onDisconnectPcFolder,
  onUpdatePcConfig,
  onRunSyncNow,
  onPublishQueuedFile,
  onResolveConflictOverwrite,
  onBatchUploadFolderFiles,
}: CloudSyncModalProps) {
  const [activeTab, setActiveTab] = useState<'sync' | 'stats' | 'storage'>('sync');
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [refreshingQuota, setRefreshingQuota] = useState(false);
  const [driveActionMsg, setDriveActionMsg] = useState<string | null>(null);
  const [driveActionErr, setDriveActionErr] = useState<string | null>(null);
  const [pcSectionNotice, setPcSectionNotice] = useState<string | null>(null);
  const [backingUpAll, setBackingUpAll] = useState(false);
  const [backupProgress, setBackupProgress] = useState<{ done: number; total: number } | null>(null);
  const [publishingPath, setPublishingPath] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PendingTagDraft>>({});
  const [confirmArchiveTarget, setConfirmArchiveTarget] = useState<{
    file: StoredFileRecord;
    mode: 'drive-only' | 'pc-only';
  } | null>(null);
  const [confirmDeleteDriveTarget, setConfirmDeleteDriveTarget] = useState<StoredFileRecord | null>(null);
  const [confirmShareAllDrive, setConfirmShareAllDrive] = useState(false);
  const [archivingId, setArchivingId] = useState<string | null>(null);

  const fallbackFolderInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      for (const item of queuedFiles) {
        if (!next[item.relativePath]) {
          next[item.relativePath] = {
            title: stripPdfExt(item.fileName),
            description: '',
            selectedClass: item.detectedClass || '',
            selectedSubject: item.detectedSubject || '',
            visibility: pcConfig.defaultVisibility,
          };
        }
      }
      return next;
    });
  }, [queuedFiles, pcConfig.defaultVisibility]);

  const fsSupported = isFileSystemSyncSupported();
  const embeddedCrossOrigin = isCrossOriginIframe();
  const canUseLiveDirectoryPicker = fsSupported && !embeddedCrossOrigin;
  const pendingRequests = useMemo(
    () => incomingRequests.filter((r) => r.status === 'pending'),
    [incomingRequests]
  );

  const activeFirestoreBytes = useMemo(
    () =>
      storedFiles
        .filter((f) => f.chunkCount > 0)
        .reduce((sum, f) => sum + f.sizeBytes, 0),
    [storedFiles]
  );

  const cloudPdfStats = useMemo(() => {
    const pdfFiles = storedFiles.filter(
      (f) => f.mimeType === 'application/pdf' || f.fileName.toLowerCase().endsWith('.pdf')
    );
    const activePdfs = pdfFiles.filter((f) => f.chunkCount > 0);
    const drivePdfs = pdfFiles.filter((f) => Boolean(f.driveFileId));
    return {
      activePdfBytes: activePdfs.reduce((sum, f) => sum + f.sizeBytes, 0),
      activePdfCount: activePdfs.length,
      drivePdfBytes: drivePdfs.reduce((sum, f) => sum + f.sizeBytes, 0),
      drivePdfCount: drivePdfs.length,
      totalPdfBytes: pdfFiles.reduce((sum, f) => sum + f.sizeBytes, 0),
      totalPdfCount: pdfFiles.length,
    };
  }, [storedFiles]);

  const notesWithoutDrive = useMemo(() => {
    const fileMap = new Map(storedFiles.map((f) => [f.id, f]));
    return myNotes.filter((note) => {
      const pdf = extractPdfAttachment(note.content);
      if (!pdf?.storedFileId) return false;
      const sf = fileMap.get(pdf.storedFileId);
      return sf && !sf.driveFileId && sf.chunkCount > 0;
    });
  }, [myNotes, storedFiles]);

  if (!isOpen) return null;

  function triggerFallbackFolderPicker() {
    setPcSectionNotice(null);
    if (!user) {
      setPcSectionNotice('Sign in with Google from the top bar first to upload PDFs from your PC folder.');
      return;
    }
    if (!isOnline) {
      setPcSectionNotice('You are offline. Connect to the internet to upload PDFs from your PC folder.');
      return;
    }
    fallbackFolderInputRef.current?.click();
  }

  async function handleConnectDrive() {
    setDriveConnecting(true);
    setDriveActionErr(null);
    setDriveActionMsg(null);
    try {
      const info = await connectGoogleDriveAccount();
      setDriveActionMsg(`Connected Google Drive (${info.email}) · StudyNow Library folder ready.`);
    } catch (err) {
      setDriveActionErr(err instanceof Error ? err.message : 'Failed to connect Google Drive.');
    } finally {
      setDriveConnecting(false);
    }
  }

  async function handleRefreshQuota() {
    if (!driveAccount || refreshingQuota) return;
    setRefreshingQuota(true);
    setDriveActionErr(null);
    try {
      await refreshDriveAccountQuota();
    } catch (err) {
      setDriveActionErr(err instanceof Error ? err.message : 'Could not refresh Google Drive quota.');
    } finally {
      setRefreshingQuota(false);
    }
  }

  async function handleBackUpAllToDrive(makePublicShareable: boolean) {
    const token = getDriveAccessToken();
    if (!token || !driveAccount || !user || backingUpAll) return;

    setConfirmShareAllDrive(false);
    setBackingUpAll(true);
    setDriveActionErr(null);
    setDriveActionMsg(null);

    const total = notesWithoutDrive.length;
    setBackupProgress({ done: 0, total });
    let uploadedCount = 0;

    try {
      for (const note of notesWithoutDrive) {
        const pdf = extractPdfAttachment(note.content);
        if (!pdf?.storedFileId) continue;

        const bytes = await fetchPdfBytesWithFallback(pdf);
        const sha = await computeSha256Hex(bytes);
        const copyBytes = new Uint8Array(bytes.byteLength);
        copyBytes.set(bytes);
        const blob = new Blob([copyBytes.buffer], { type: 'application/pdf' });

        const uploadedDrive = await uploadBlobToGoogleDrive({
          blob,
          fileName: pdf.fileName,
          mimeType: 'application/pdf',
          folderId: driveAccount.folderId,
          accessToken: token,
          makeShareableLink: makePublicShareable && note.visibility !== 'private',
        });

        await linkDriveMetadataToStoredFile(pdf.storedFileId, {
          driveFileId: uploadedDrive.id,
          driveFolderId: uploadedDrive.folderId,
          driveWebViewLink: uploadedDrive.webViewLink,
          contentSha256: sha,
        });

        uploadedCount += 1;
        setBackupProgress({ done: uploadedCount, total });
      }
      setDriveActionMsg(
        `Backed up ${uploadedCount} PDF ${uploadedCount === 1 ? 'note' : 'notes'} to Google Drive (${driveAccount.email}).`
      );
    } catch (err) {
      setDriveActionErr(err instanceof Error ? err.message : 'Backup to Google Drive stopped.');
    } finally {
      setBackingUpAll(false);
      setBackupProgress(null);
    }
  }

  async function handleImportFromDrivePicker() {
    const token = getDriveAccessToken();
    if (!token || !driveAccount || !user) return;
    setDriveActionErr(null);
    setDriveActionMsg(null);
    try {
      const picked = await openGoogleDrivePdfPicker(token);
      if (!picked) return;

      const resp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(picked.id)}?alt=media`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!resp.ok) {
        throw new Error(`Could not download "${picked.name}" from Google Drive.`);
      }
      const buf = await resp.arrayBuffer();
      const file = new File([buf], picked.name.endsWith('.pdf') ? picked.name : `${picked.name}.pdf`, {
        type: 'application/pdf',
      });

      await setDriveFileAnyoneReadable(picked.id, token).catch(() => undefined);
      await publishLocalPdfToCloudAndDrive({
        file,
        relativePath: `drive-import/${file.name}`,
        title: stripPdfExt(file.name),
        description: `Imported from Google Drive (${driveAccount.email})`,
        tags: [],
        visibility: pcConfig.defaultVisibility,
        user,
        makeDrivePublicReadable: false,
      });
      setDriveActionMsg(`Imported "${file.name}" from Google Drive into StudyNow.`);
    } catch (err) {
      setDriveActionErr(err instanceof Error ? err.message : 'Could not import PDF from Drive.');
    }
  }

  async function handleConfirmArchive() {
    if (!confirmArchiveTarget || !user) return;
    const { file, mode } = confirmArchiveTarget;
    setConfirmArchiveTarget(null);
    setArchivingId(file.id);
    setDriveActionErr(null);
    setDriveActionMsg(null);
    try {
      await archiveStoredFileChunks(file.id, mode, user);
      setDriveActionMsg(
        mode === 'drive-only'
          ? `Offloaded "${file.fileName}" from StudyNow database — students can still view it from Google Drive.`
          : `Archived "${file.fileName}" to PC-only storage — database space freed.`
      );
    } catch (err) {
      setDriveActionErr(err instanceof Error ? err.message : 'Could not archive file.');
    } finally {
      setArchivingId(null);
    }
  }

  async function handleConfirmDeleteDriveCopy() {
    if (!confirmDeleteDriveTarget?.driveFileId) return;
    const token = getDriveAccessToken();
    if (!token) {
      setDriveActionErr('Please connect the Google Drive account first to remove the Drive copy.');
      setConfirmDeleteDriveTarget(null);
      return;
    }
    const target = confirmDeleteDriveTarget;
    setConfirmDeleteDriveTarget(null);
    try {
      await deleteDriveFile(target.driveFileId!, token);
      setDriveActionMsg(`Removed "${target.fileName}" from Google Drive.`);
    } catch (err) {
      setDriveActionErr(err instanceof Error ? err.message : 'Could not delete file from Google Drive.');
    }
  }

  const drivePct = driveAccount?.quotaLimitBytes
    ? Math.min(100, Math.round((driveAccount.quotaUsageBytes / driveAccount.quotaLimitBytes) * 100))
    : 0;
  const firestorePct = Math.min(
    100,
    Math.round((activeFirestoreBytes / FIRESTORE_FREE_LIMIT_BYTES) * 100)
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-zinc-900/45 dark:bg-black/75 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Cloud and PC Folder Sync"
    >
      <div className="w-full max-w-3xl bg-white dark:bg-zinc-900 border-t sm:border border-zinc-200 dark:border-zinc-800 rounded-t-2xl sm:rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[92dvh] pb-[env(safe-area-inset-bottom)]">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <FolderSync className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50 truncate">
                Cloud &amp; PC Folder Sync
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate">
                Google Drive (15 GB) · StudyNow Cloud · Two-Way PC Folder
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close sync center"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="px-5 sm:px-6 pt-3 pb-0 border-b border-zinc-200 dark:border-zinc-800 flex items-center gap-2 overflow-x-auto bg-[#FAF9F6] dark:bg-zinc-950">
          <button
            type="button"
            onClick={() => setActiveTab('sync')}
            className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'sync'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            Drive &amp; PC Sync
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stats')}
            className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'stats'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            Storage Stats
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('storage')}
            className={`px-3.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'storage'
                ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                : 'border-transparent text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            <span>Cloud Space &amp; Archive</span>
            {pendingRequests.length > 0 && (
              <span className="font-mono text-[11px] text-amber-700 dark:text-amber-400 tabular-nums">
                ({pendingRequests.length})
              </span>
            )}
          </button>
        </div>

        {/* Content Body */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-6">
          {!user && (
            <div className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs sm:text-sm text-amber-900 dark:text-amber-200">
              Sign in with Google from the top bar first to manage cloud and PC folder syncing.
            </div>
          )}

          {driveActionMsg && (
            <div className="px-4 py-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{driveActionMsg}</span>
            </div>
          )}

          {(driveActionErr || (activeTab === 'storage' && syncError)) && (() => {
            const errText = driveActionErr || syncError || '';
            const consoleUrlMatch = errText.match(/https:\/\/console\.[^\s),]+/);
            return (
              <div className="px-4 py-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 space-y-2">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errText}</span>
                </div>
                {consoleUrlMatch?.[0] && (
                  <div className="pl-6">
                    <a
                      href={consoleUrlMatch[0]}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg text-white bg-blue-600 hover:bg-blue-700"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Enable Google Drive API</span>
                    </a>
                  </div>
                )}
              </div>
            );
          })()}

          {activeTab === 'sync' ? (
            <>
              {/* Section 1: Google Drive (15 GB) with Switch Gmail Support */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-950 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
                        Google Drive Storage
                      </h3>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">
                      Connect any Gmail account with available 15 GB storage. Switching Drive Gmail keeps your StudyNow notes intact.
                    </p>
                  </div>

                  {driveAccount ? (
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-400">
                      Connected
                    </span>
                  ) : (
                    <span className="text-xs text-zinc-500 dark:text-zinc-400">
                      Not connected
                    </span>
                  )}
                </div>

                {driveAccount ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100">
                          {driveAccount.email}
                        </p>
                        <p className="text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                          {formatBytes(driveAccount.quotaUsageBytes)} /{' '}
                          {formatBytes(driveAccount.quotaLimitBytes)} used ({drivePct}%)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={driveAccount.folderUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open StudyNow Library</span>
                        </a>
                        <GoogleSignInButton
                          label={driveConnecting ? 'Switching...' : 'Switch Drive Gmail'}
                          onClick={handleConnectDrive}
                          disabled={driveConnecting || !isOnline}
                        />
                        <button
                          type="button"
                          onClick={() => void disconnectGoogleDriveAccount()}
                          className="min-h-[40px] px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer whitespace-nowrap"
                        >
                          Disconnect
                        </button>
                      </div>
                    </div>

                    {/* Quota bar */}
                    <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div
                        className={`h-full transition-all ${
                          drivePct >= 90 ? 'bg-amber-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${drivePct}%` }}
                      />
                    </div>

                    {drivePct >= 88 && (
                      <p className="text-xs text-amber-800 dark:text-amber-300">
                        This Gmail Drive is almost full. Click <strong>Switch Drive Gmail</strong> above to point new uploads to another Gmail account with free space.
                      </p>
                    )}

                    {/* Drive Actions */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => void handleImportFromDrivePicker()}
                        disabled={!user || !isOnline || backingUpAll}
                        className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-100 hover:border-blue-500 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Import PDF from Drive</span>
                      </button>

                      {notesWithoutDrive.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setConfirmShareAllDrive(true)}
                          disabled={!user || !isOnline || backingUpAll}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium rounded-lg text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <Cloud className="w-3.5 h-3.5" />
                          <span className="tabular-nums">
                            {backingUpAll && backupProgress
                              ? `Backing up ${backupProgress.done}/${backupProgress.total}...`
                              : `Back Up ${notesWithoutDrive.length} Existing Notes to Drive`}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="pt-1">
                    <GoogleSignInButton
                      label={driveConnecting ? 'Connecting...' : 'Sign in with Google to Connect Drive'}
                      onClick={handleConnectDrive}
                      disabled={driveConnecting || !isOnline}
                    />
                  </div>
                )}

                {confirmShareAllDrive && (
                  <div className="p-3.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-white dark:bg-zinc-900 space-y-2.5 text-xs">
                    <p className="font-medium text-zinc-900 dark:text-zinc-100">
                      Back up {notesWithoutDrive.length} PDF notes to {driveAccount?.email}?
                    </p>
                    <p className="text-zinc-600 dark:text-zinc-400">
                      Public/unlisted notes can also be marked view-only with link on Google Drive so students can still stream them if you archive database chunks later.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleBackUpAllToDrive(true)}
                        className="min-h-[38px] px-3.5 py-1.5 font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
                      >
                        Back Up &amp; Allow Public Link View
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleBackUpAllToDrive(false)}
                        className="min-h-[38px] px-3.5 py-1.5 font-medium border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-700 dark:text-zinc-200 cursor-pointer"
                      >
                        Back Up Privately Only
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmShareAllDrive(false)}
                        className="px-2.5 py-1.5 text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Section 2: Two-Way PC Folder Sync */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <HardDrive className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
                        Two-Way PC Folder Sync
                      </h3>
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400">
                      Link or select a folder on your PC (for example <span className="font-mono">Class 10th/Physics/</span>). New PDFs upload automatically to Google Drive &amp; StudyNow Cloud, and subfolder names auto-tag Class and Subject.
                    </p>
                  </div>

                  {pcConfig.lastSyncAtMs > 0 && (
                    <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                      Last sync: {new Date(pcConfig.lastSyncAtMs).toLocaleTimeString()}
                    </span>
                  )}
                </div>

                {/* Always mounted so folder selection works synchronously inside embedded iframes and all browsers */}
                <input
                  ref={fallbackFolderInputRef}
                  type="file"
                  multiple
                  // @ts-expect-error non-standard folder upload attribute supported in desktop browsers
                  webkitdirectory=""
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      void onBatchUploadFolderFiles(e.target.files);
                    }
                    e.target.value = '';
                  }}
                />

                {canUseLiveDirectoryPicker ? (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs space-y-0.5">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100">
                          {pcConfig.folderName
                            ? `Linked folder: ${pcConfig.folderName}`
                            : 'No PC folder linked yet'}
                        </p>
                        <p className="text-zinc-500 dark:text-zinc-400">
                          {pcFolderPermission === 'granted'
                            ? 'Folder read/write access active'
                            : pcFolderPermission === 'prompt'
                            ? 'Permission paused after browser restart — click Resume Folder Sync'
                            : 'Select any folder on your 4 TB PC drive'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {pcFolderPermission === 'prompt' && (
                          <button
                            type="button"
                            onClick={() => void onResumePcFolder()}
                            disabled={syncingNow || !user || !isOnline}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                            <span>Resume Folder Sync</span>
                          </button>
                        )}

                        {pcFolderPermission === 'granted' && (
                          <button
                            type="button"
                            onClick={() => void onRunSyncNow()}
                            disabled={syncingNow || !user || !isOnline}
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${syncingNow ? 'animate-spin' : ''}`} />
                            <span>{syncingNow ? 'Syncing...' : 'Sync Now'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void onChoosePcFolder()}
                          disabled={syncingNow}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-medium border border-zinc-200 dark:border-zinc-700 rounded-lg bg-zinc-50 dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200 hover:border-blue-500 cursor-pointer whitespace-nowrap"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>{pcConfig.folderName ? 'Change Folder' : 'Choose PC Folder'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={triggerFallbackFolderPicker}
                          disabled={syncingNow}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-medium border border-zinc-200 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 cursor-pointer whitespace-nowrap"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>Upload Folder PDFs</span>
                        </button>

                        {pcConfig.folderName && (
                          <button
                            type="button"
                            onClick={() => void onDisconnectPcFolder()}
                            className="min-h-[40px] px-2.5 py-1.5 text-xs text-zinc-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          >
                            Unlink
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Sync Preferences */}
                    <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                      <label className="flex items-center gap-2.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={pcConfig.autoSyncOnReconnect}
                          onChange={(e) =>
                            void onUpdatePcConfig({ autoSyncOnReconnect: e.target.checked })
                          }
                          className="w-4 h-4 accent-blue-600 rounded"
                        />
                        <span className="text-zinc-700 dark:text-zinc-300">
                          Auto-sync when PC connects to the internet
                        </span>
                      </label>

                      <label className="flex items-center justify-between sm:justify-end gap-2">
                        <span className="text-zinc-600 dark:text-zinc-400">
                          Auto-detected PDF visibility:
                        </span>
                        <select
                          value={pcConfig.defaultVisibility}
                          onChange={(e) =>
                            void onUpdatePcConfig({
                              defaultVisibility: e.target.value as NoteVisibility,
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-200"
                        >
                          <option value="public">Public</option>
                          <option value="unlisted">Unlisted Link</option>
                          <option value="private">Private</option>
                        </select>
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="space-y-0.5">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100">
                          {pcConfig.folderName
                            ? `Last synced folder: ${pcConfig.folderName}`
                            : 'Select a PC folder to upload & sync PDFs'}
                        </p>
                        <p className="text-zinc-500 dark:text-zinc-400">
                          {embeddedCrossOrigin
                            ? 'Embedded preview uses direct folder upload. Open a full browser tab for background live two-way sync.'
                            : 'Select any folder on your 4 TB PC drive to scan and upload PDFs with automatic Class/Subject tagging.'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={triggerFallbackFolderPicker}
                          disabled={syncingNow}
                          className="inline-flex items-center gap-1.5 min-h-[44px] px-4 py-2 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <FolderOpen className="w-4 h-4" />
                          <span>
                            {syncingNow
                              ? 'Scanning Folder...'
                              : pcConfig.folderName
                              ? 'Choose PC Folder Again'
                              : 'Choose PC Folder'}
                          </span>
                        </button>

                        {embeddedCrossOrigin && typeof window !== 'undefined' && (
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 min-h-[44px] px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-zinc-50 dark:bg-zinc-950 text-zinc-800 dark:text-zinc-200 hover:border-blue-500 whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open Full Tab for Live Auto-Sync</span>
                          </a>
                        )}
                      </div>
                    </div>

                    <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                      <span className="text-zinc-500 dark:text-zinc-400">
                        Duplicates already in StudyNow Cloud are skipped automatically.
                      </span>

                      <label className="flex items-center gap-2">
                        <span className="text-zinc-600 dark:text-zinc-400">
                          Auto-detected PDF visibility:
                        </span>
                        <select
                          value={pcConfig.defaultVisibility}
                          onChange={(e) =>
                            void onUpdatePcConfig({
                              defaultVisibility: e.target.value as NoteVisibility,
                            })
                          }
                          className="px-2.5 py-1.5 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-200"
                        >
                          <option value="public">Public</option>
                          <option value="unlisted">Unlisted Link</option>
                          <option value="private">Private</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                {/* Inline Feedback Directly Inside Section 2 */}
                {syncingNow && (
                  <div className="px-3.5 py-2.5 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/30 text-xs text-blue-900 dark:text-blue-200 flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>Scanning folder PDFs and syncing with Google Drive &amp; StudyNow Cloud...</span>
                  </div>
                )}

                {syncNotice && !syncingNow && (
                  <div className="px-3.5 py-2.5 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{syncNotice}</span>
                  </div>
                )}

                {(syncError || pcSectionNotice) && (
                  <div className="px-3.5 py-3 rounded-lg border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{pcSectionNotice || syncError}</span>
                    </div>
                    {canUseLiveDirectoryPicker && syncError && (
                      <div className="flex flex-wrap items-center gap-2 pl-6">
                        <button
                          type="button"
                          onClick={triggerFallbackFolderPicker}
                          className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                        >
                          <FolderOpen className="w-3.5 h-3.5" />
                          <span>Select PC Folder to Upload</span>
                        </button>
                        {typeof window !== 'undefined' && (
                          <a
                            href={window.location.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border border-red-200 dark:border-red-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Open Full Tab</span>
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Conflicts Requiring Explicit Confirmation */}
              {conflicts.length > 0 && (
                <section className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-3">
                  <h4 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                    Local File Conflicts ({conflicts.length})
                  </h4>
                  <div className="space-y-2">
                    {conflicts.map((conflict) => (
                      <div
                        key={conflict.relativePath}
                        className="p-3 rounded-lg bg-white dark:bg-zinc-900 border border-amber-200 dark:border-amber-800/70 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {conflict.fileName}
                          </p>
                          <p className="text-zinc-500 dark:text-zinc-400">
                            A different file already exists at {conflict.relativePath}.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void onResolveConflictOverwrite(conflict)}
                          className="min-h-[38px] px-3 py-1.5 font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer whitespace-nowrap"
                        >
                          Confirm Overwrite Local File
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Needs Classification Queue */}
              {queuedFiles.length > 0 && (
                <section className="space-y-3">
                  <div>
                    <h4 className="font-display text-sm font-semibold text-zinc-900 dark:text-zinc-50">
                      Needs Class &amp; Subject ({queuedFiles.length})
                    </h4>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      These PDFs were not inside a recognized Class/Subject subfolder. Pick their category below to publish to Google Drive &amp; StudyNow Cloud.
                    </p>
                  </div>

                  <div className="space-y-3">
                    {queuedFiles.map((item) => {
                      const draft = drafts[item.relativePath] || {
                        title: stripPdfExt(item.fileName),
                        description: '',
                        selectedClass: '',
                        selectedSubject: '',
                        visibility: pcConfig.defaultVisibility,
                      };
                      const isPub = publishingPath === item.relativePath;

                      return (
                        <div
                          key={item.relativePath}
                          className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-950 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                              {item.fileName}
                            </span>
                            <span className="font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                              {formatBytes(item.file.size)} · {item.relativePath}
                            </span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <input
                              type="text"
                              value={draft.title}
                              maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.relativePath]: { ...draft, title: e.target.value },
                                }))
                              }
                              placeholder="Note title..."
                              className="px-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                            />
                            <input
                              type="text"
                              value={draft.description}
                              maxLength={BLUEPRINT_LIMITS.EXCERPT_MAX}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.relativePath]: { ...draft, description: e.target.value },
                                }))
                              }
                              placeholder="Description (optional)..."
                              className="px-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100"
                            />
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                            <select
                              value={draft.selectedClass}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.relativePath]: { ...draft, selectedClass: e.target.value },
                                }))
                              }
                              className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200"
                            >
                              <option value="">All Classes</option>
                              {CLASS_LEVELS.map((cls) => (
                                <option key={cls} value={cls}>
                                  {cls}
                                </option>
                              ))}
                            </select>

                            <select
                              value={draft.selectedSubject}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.relativePath]: { ...draft, selectedSubject: e.target.value },
                                }))
                              }
                              className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200"
                            >
                              <option value="">Select category...</option>
                              {SUBJECT_CATEGORIES.map((sub) => (
                                <option key={sub} value={sub}>
                                  {sub}
                                </option>
                              ))}
                            </select>

                            <select
                              value={draft.visibility}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [item.relativePath]: {
                                    ...draft,
                                    visibility: e.target.value as NoteVisibility,
                                  },
                                }))
                              }
                              className="px-2.5 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200"
                            >
                              <option value="public">Public</option>
                              <option value="unlisted">Unlisted</option>
                              <option value="private">Private</option>
                            </select>

                            <button
                              type="button"
                              disabled={isPub || !user || !isOnline}
                              onClick={async () => {
                                setPublishingPath(item.relativePath);
                                try {
                                  const nextTags = sanitizeTags([
                                    ...(draft.selectedClass
                                      ? [toCategoryTag(draft.selectedClass)]
                                      : []),
                                    ...(draft.selectedSubject
                                      ? [toCategoryTag(draft.selectedSubject)]
                                      : []),
                                  ]);
                                  await onPublishQueuedFile(item, {
                                    title: draft.title || stripPdfExt(item.fileName),
                                    description: draft.description,
                                    tags: nextTags,
                                    visibility: draft.visibility,
                                  });
                                } finally {
                                  setPublishingPath(null);
                                }
                              }}
                              className="min-h-[38px] px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              {isPub ? 'Uploading...' : 'Publish PDF'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Activity Log */}
              {activities.length > 0 && (
                <section className="space-y-2">
                  <h4 className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                    Recent Sync Activity
                  </h4>
                  <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                    {activities.slice(0, 12).map((act) => (
                      <div
                        key={act.id}
                        className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-white dark:bg-zinc-900"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {act.fileName}
                          </p>
                          <p className="text-zinc-500 dark:text-zinc-400">
                            {act.message}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums whitespace-nowrap">
                          {act.sizeBytes ? `${formatBytes(act.sizeBytes)} · ` : ''}
                          {new Date(act.timestampMs).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}
            </>
          ) : activeTab === 'stats' ? (
            /* Tab 2: Storage Stats */
            <div className="space-y-5">
              {/* Google Drive Quota Progress Bar */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-950 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex items-center gap-2">
                      <Cloud className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
                        Google Drive Quota
                      </h3>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      {driveAccount ? driveAccount.email : 'No Google Drive account connected'}
                    </p>
                  </div>

                  {driveAccount ? (
                    <button
                      type="button"
                      onClick={() => void handleRefreshQuota()}
                      disabled={refreshingQuota || !isOnline}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${refreshingQuota ? 'animate-spin' : ''}`} />
                      <span>{refreshingQuota ? 'Refreshing...' : 'Refresh Quota'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveTab('sync')}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg text-white bg-blue-600 hover:bg-blue-700 cursor-pointer whitespace-nowrap"
                    >
                      <span>Connect Drive</span>
                    </button>
                  )}
                </div>

                {driveAccount ? (
                  <div className="space-y-2.5">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <span className="font-mono text-sm font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                        {formatGb(driveAccount.quotaUsageBytes)} used
                      </span>
                      <span className="font-mono text-zinc-500 dark:text-zinc-400 tabular-nums">
                        {formatGb(driveAccount.quotaLimitBytes)} total ({drivePct}%)
                      </span>
                    </div>

                    <div
                      className="w-full h-3 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden"
                      role="progressbar"
                      aria-valuenow={drivePct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label="Google Drive quota used"
                    >
                      <div
                        className={`h-full transition-all duration-300 ${
                          drivePct >= 90
                            ? 'bg-red-600'
                            : drivePct >= 75
                            ? 'bg-amber-500'
                            : 'bg-blue-600'
                        }`}
                        style={{ width: `${drivePct}%` }}
                      />
                    </div>

                    <p className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                      {formatGb(
                        Math.max(0, driveAccount.quotaLimitBytes - driveAccount.quotaUsageBytes)
                      )}{' '}
                      available on {driveAccount.email}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="w-full h-3 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                      <div className="h-full w-0 bg-blue-600" />
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Connect your Google Drive account in Drive &amp; PC Sync to monitor your 15 GB quota here.
                    </p>
                  </div>
                )}
              </section>

              {/* PDFs Currently Stored in the Cloud (GBs) */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="space-y-0.5">
                    <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
                      PDFs Stored in the Cloud
                    </h3>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">
                      Total size of PDF study notes currently hosted in StudyNow Cloud
                    </p>
                  </div>
                  <span className="font-mono text-lg font-semibold text-zinc-900 dark:text-zinc-50 tabular-nums">
                    {formatGb(cloudPdfStats.activePdfBytes)}
                  </span>
                </div>

                {(() => {
                  const cloudPdfPct = Math.min(
                    100,
                    Math.round((cloudPdfStats.activePdfBytes / FIRESTORE_FREE_LIMIT_BYTES) * 100)
                  );
                  return (
                    <div className="space-y-2">
                      <div
                        className="w-full h-3 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden"
                        role="progressbar"
                        aria-valuenow={cloudPdfPct}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-label="StudyNow cloud PDF storage used"
                      >
                        <div
                          className={`h-full transition-all duration-300 ${
                            cloudPdfPct >= 85 ? 'bg-amber-500' : 'bg-emerald-600'
                          }`}
                          style={{ width: `${cloudPdfPct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                        <span>
                          {formatBytes(cloudPdfStats.activePdfBytes)} across{' '}
                          {cloudPdfStats.activePdfCount}{' '}
                          {cloudPdfStats.activePdfCount === 1 ? 'PDF' : 'PDFs'}
                        </span>
                        <span>1.00 GB free cloud tier ({cloudPdfPct}%)</span>
                      </div>
                    </div>
                  );
                })()}

                <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
                    <p className="text-zinc-500 dark:text-zinc-400">Backed Up in Google Drive</p>
                    <p className="mt-0.5 font-mono font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {formatGb(cloudPdfStats.drivePdfBytes)} ({cloudPdfStats.drivePdfCount}{' '}
                      {cloudPdfStats.drivePdfCount === 1 ? 'PDF' : 'PDFs'})
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-[#FAF9F6] dark:bg-zinc-950 border border-zinc-200/80 dark:border-zinc-800">
                    <p className="text-zinc-500 dark:text-zinc-400">Total Library PDFs Tracked</p>
                    <p className="mt-0.5 font-mono font-semibold text-zinc-900 dark:text-zinc-100 tabular-nums">
                      {formatGb(cloudPdfStats.totalPdfBytes)} ({cloudPdfStats.totalPdfCount}{' '}
                      {cloudPdfStats.totalPdfCount === 1 ? 'PDF' : 'PDFs'})
                    </p>
                  </div>
                </div>
              </section>
            </div>
          ) : (
            /* Tab 3: Cloud Space & Archive Manager */
            <div className="space-y-6">
              {/* Firestore 1 GB Usage Card */}
              <section className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-950 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50">
                    StudyNow Free Cloud Usage
                  </h3>
                  <span className="font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums">
                    {formatBytes(activeFirestoreBytes)} / 1.0 GB ({firestorePct}%)
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-zinc-200 dark:bg-zinc-800 overflow-hidden">
                  <div
                    className={`h-full transition-all ${
                      firestorePct >= 85 ? 'bg-amber-500' : 'bg-blue-600'
                    }`}
                    style={{ width: `${firestorePct}%` }}
                  />
                </div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                  If StudyNow cloud approaches 1 GB, offload files backed up to Google Drive (<span className="font-medium">Drive-Only</span> — students still view them seamlessly 24/7) or archive to your 4 TB PC (<span className="font-medium">PC-Only</span> — students can click Request Restore).
                </p>
              </section>

              {/* Pending Student Restore Requests */}
              {pendingRequests.length > 0 && (
                <section className="p-4 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-amber-900 dark:text-amber-200">
                      Student Restore Requests ({pendingRequests.length})
                    </h4>
                    {pcFolderPermission === 'granted' && (
                      <button
                        type="button"
                        onClick={() => void onRunSyncNow()}
                        disabled={syncingNow}
                        className="min-h-[36px] px-3 py-1 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
                      >
                        {syncingNow ? 'Restoring...' : 'Fulfill From PC Folder'}
                      </button>
                    )}
                  </div>
                  <div className="divide-y divide-amber-200/70 dark:divide-amber-800/60">
                    {pendingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                            {req.title}
                          </p>
                          <p className="text-zinc-600 dark:text-zinc-400 truncate">
                            Requested by {req.requesterName} · {req.fileName}
                          </p>
                        </div>
                        <span className="font-mono text-[11px] text-amber-800 dark:text-amber-300 shrink-0">
                          Pending
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {/* Confirmation Dialogs */}
              {confirmArchiveTarget && (
                <div className="p-4 rounded-xl border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30 space-y-2.5 text-xs">
                  <p className="font-semibold text-zinc-900 dark:text-zinc-100">
                    {confirmArchiveTarget.mode === 'drive-only'
                      ? `Offload "${confirmArchiveTarget.file.fileName}" to Google Drive only?`
                      : `Archive "${confirmArchiveTarget.file.fileName}" to PC-only storage?`}
                  </p>
                  <p className="text-zinc-600 dark:text-zinc-400">
                    {confirmArchiveTarget.mode === 'drive-only'
                      ? 'This deletes the database chunks to free StudyNow space while keeping your Google Drive copy live for previews.'
                      : 'This removes database chunks to free StudyNow space. Make sure the file is saved on your PC folder so student Restore Requests can re-upload it automatically.'}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleConfirmArchive()}
                      className="min-h-[38px] px-3.5 py-1.5 font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg cursor-pointer"
                    >
                      Confirm Archive
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmArchiveTarget(null)}
                      className="px-3 py-1.5 text-zinc-600 dark:text-zinc-400 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {confirmDeleteDriveTarget && (
                <div className="p-4 rounded-xl border border-red-200 dark:border-red-800 bg-red-50/70 dark:bg-red-950/30 space-y-2.5 text-xs">
                  <p className="font-semibold text-red-900 dark:text-red-200">
                    Delete "{confirmDeleteDriveTarget.fileName}" from Google Drive?
                  </p>
                  <p className="text-red-800 dark:text-red-300">
                    This removes the file from your connected Google Drive account. This action cannot be undone.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleConfirmDeleteDriveCopy()}
                      className="min-h-[38px] px-3.5 py-1.5 font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg cursor-pointer"
                    >
                      Delete from Google Drive
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDriveTarget(null)}
                      className="px-3 py-1.5 text-zinc-600 dark:text-zinc-400 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {/* Stored Files List */}
              {storedFiles.length === 0 ? (
                <div className="p-8 text-center rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
                  No uploaded cloud PDFs or videos yet.
                </div>
              ) : (
                <div className="divide-y divide-zinc-100 dark:divide-zinc-800 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden">
                  {storedFiles.map((file) => (
                    <div
                      key={file.id}
                      className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs bg-white dark:bg-zinc-900"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <p className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                          {file.fileName}
                        </p>
                        <p className="text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                          {formatBytes(file.sizeBytes)} ·{' '}
                          {file.archiveState === 'drive-only'
                            ? 'Drive-Only'
                            : file.archiveState === 'pc-only'
                            ? 'PC-Only Archived'
                            : 'Active in Cloud'}
                          {file.driveFileId ? ' · Google Drive Backed Up' : ''}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {file.chunkCount > 0 && file.driveFileId && (
                          <button
                            type="button"
                            disabled={archivingId === file.id}
                            onClick={() =>
                              setConfirmArchiveTarget({ file, mode: 'drive-only' })
                            }
                            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-blue-500 cursor-pointer whitespace-nowrap"
                          >
                            <Archive className="w-3.5 h-3.5" />
                            <span>Offload to Drive</span>
                          </button>
                        )}

                        {file.chunkCount > 0 && (
                          <button
                            type="button"
                            disabled={archivingId === file.id}
                            onClick={() =>
                              setConfirmArchiveTarget({ file, mode: 'pc-only' })
                            }
                            className="inline-flex items-center gap-1 min-h-[36px] px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 text-zinc-700 dark:text-zinc-200 hover:border-amber-500 cursor-pointer whitespace-nowrap"
                          >
                            <HardDrive className="w-3.5 h-3.5" />
                            <span>Archive to PC</span>
                          </button>
                        )}

                        {file.driveFileId && driveAccount && (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteDriveTarget(file)}
                            aria-label={`Remove ${file.fileName} from Google Drive`}
                            className="p-2 text-zinc-400 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
