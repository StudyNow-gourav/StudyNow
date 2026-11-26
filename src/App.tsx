import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  CheckCircle2,
  Plus,
  Tag,
} from 'lucide-react';
import { AnimatedVideosView } from './components/AnimatedVideosView';
import { ClassifyNoteModal } from './components/ClassifyNoteModal';
import { CloudSyncModal } from './components/CloudSyncModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Header } from './components/Header';
import { NoteCard } from './components/NoteCard';
import { NoteWorkspace } from './components/NoteWorkspace';
import { OfflineGate } from './components/OfflineGate';
import { OfflineVaultView } from './components/OfflineVaultView';
import { OwnerSettingsModal } from './components/OwnerSettingsModal';
import { ShareModal } from './components/ShareModal';
import { SidebarDrawer } from './components/SidebarDrawer';
import { CategorySlideBar, ClassSearchInput } from './components/StudyFilterControls';
import { StudyChatDrawer } from './components/StudyChatDrawer';
import { TagManagerModal } from './components/TagManagerModal';
import { UploadNoteModal } from './components/UploadNoteModal';
import { UploadVideoModal } from './components/UploadVideoModal';
import { auth, googleProvider, testConnection } from './lib/firebase';
import {
  connectGoogleDriveAccount,
  getConnectedDriveAccount,
  getDriveAccessToken,
  subscribeDriveConnection,
  uploadBlobToGoogleDrive,
  type DriveAccountInfo,
} from './lib/googleDriveService';
import {
  acceptInviteOnline,
  createNoteOnline,
  deleteNoteOnline,
  deleteTagAcrossNotesOnline,
  fetchMyMemberRole,
  fetchNoteOnline,
  renameTagAcrossNotesOnline,
  subscribeIncomingInvites,
  subscribeMyNotes,
  subscribePublicNotes,
  syncUserProfile,
  updateNoteOnline,
  updateNoteTagsOnline,
} from './lib/notesService';
import {
  clearOfflineVault,
  getAllOfflineNotes,
  removeOfflineNote,
  saveNoteOffline,
} from './lib/offlineVault';
import {
  checkPcFolderPermission,
  clearPcDirectoryHandle,
  detectStudyTagsFromPath,
  isFileSystemSyncSupported,
  loadPcDirectoryHandle,
  loadPcSyncConfig,
  loadSyncLedger,
  pickPcSyncFolder,
  publishLocalPdfToCloudAndDrive,
  requestPcFolderPermission,
  runTwoWayPcSyncCycle,
  savePcSyncConfig,
  upsertSyncLedgerEntry,
  type PcSyncConfig,
  type PcSyncConflict,
  type ScannedLocalFile,
  type SyncActivityItem,
} from './lib/pcSyncService';
import {
  createRestoreRequest,
  markRestoreRequestFulfilled,
  subscribeIncomingRestoreRequests,
  subscribeOutgoingRestoreRequests,
} from './lib/restoreRequestsService';
import {
  checkOwnerUploadStatus,
  deleteAnimatedVideoOnline,
  deleteUploadedFileFromServer,
  subscribeMyAnimatedVideos,
  subscribePublicAnimatedVideos,
  updateAnimatedVideoVisibilityOnline,
} from './lib/videosService';
import {
  computeSha256Hex,
  deleteStoredFileOnline,
  restoreStoredFileChunksFromBytes,
  subscribeMyStoredFiles,
  updateStoredFileMetadata,
} from './lib/storedFilesService';
import {
  extractPdfAttachment,
  extractStoredFileIdFromUrl,
  isPdfFile,
  validatePdfFileHeader,
  type PdfAttachment,
} from './lib/pdfNote';
import {
  CLASS_LEVELS,
  matchesClassLevel,
  matchesSubjectCategory,
  sortByClassAndCategory,
  SUBJECT_CATEGORIES,
  toCategoryTag,
} from './lib/studyCategories';
import {
  collectUniqueTags,
  sanitizeTags,
  type AnimatedVideo,
  type CollaboratorRole,
  type Note,
  type NoteInvite,
  type NoteVisibility,
  type OfflineNote,
  type RestoreRequestRecord,
  type StoredFileRecord,
  type WorkspaceTab,
} from './types';

function offlineNoteToNote(item: OfflineNote): Note {
  return {
    id: item.id,
    title: item.title,
    content: item.content,
    excerpt: item.excerpt,
    tags: item.tags,
    visibility: item.visibility,
    ownerId: item.ownerId,
    ownerName: item.ownerName,
    wordCount: item.wordCount,
    createdAt: new Date(item.sourceUpdatedAtMs),
    updatedAt: new Date(item.sourceUpdatedAtMs),
  };
}

function getNoteIdFromUrl(): string | null {
  const params = new URLSearchParams(window.location.search);
  return params.get('note');
}

function setNoteIdInUrl(noteId: string | null) {
  const url = new URL(window.location.href);
  if (noteId) {
    url.searchParams.set('note', noteId);
  } else {
    url.searchParams.delete('note');
  }
  window.history.replaceState({}, '', url.toString());
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [browserOnline, setBrowserOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const isOnline = browserOnline;

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('explore');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClass, setSelectedClass] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [visibilityFilter, setVisibilityFilter] = useState<'all' | NoteVisibility>('all');
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [customLabels, setCustomLabels] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('studynow-custom-labels');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.map(String) : [];
    } catch {
      return [];
    }
  });
  const [tagManagerOpen, setTagManagerOpen] = useState(false);

  const [myNotes, setMyNotes] = useState<Note[]>([]);
  const [publicNotes, setPublicNotes] = useState<Note[]>([]);
  const [incomingInvites, setIncomingInvites] = useState<NoteInvite[]>([]);
  const [loadingCloud, setLoadingCloud] = useState(true);
  const [cloudError, setCloudError] = useState<string | null>(null);

  const [publicVideos, setPublicVideos] = useState<AnimatedVideo[]>([]);
  const [myVideos, setMyVideos] = useState<AnimatedVideo[]>([]);
  const [loadingVideos, setLoadingVideos] = useState(true);

  const [offlineNotes, setOfflineNotes] = useState<OfflineNote[]>([]);

  // Active opened note or composing new note
  const [viewMode, setViewMode] = useState<'list' | 'note' | 'new'>('list');
  const [openedNote, setOpenedNote] = useState<Note | null>(null);
  const [openedMemberRole, setOpenedMemberRole] = useState<CollaboratorRole | null>(null);
  const [isOpenedOfflineCopy, setIsOpenedOfflineCopy] = useState(false);
  const [deepLinkLoading, setDeepLinkLoading] = useState(false);
  const [deepLinkError, setDeepLinkError] = useState<string | null>(null);

  const [shareTarget, setShareTarget] = useState<Note | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [uploadNoteOpen, setUploadNoteOpen] = useState(false);
  const [uploadVideoOpen, setUploadVideoOpen] = useState(false);
  const [classifyTarget, setClassifyTarget] = useState<Note | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);
  const [ownerUnlocked, setOwnerUnlocked] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);

  const [driveAccount, setDriveAccount] = useState<DriveAccountInfo | null>(() =>
    getConnectedDriveAccount()
  );
  const [storedFiles, setStoredFiles] = useState<StoredFileRecord[]>([]);
  const [incomingRestoreRequests, setIncomingRestoreRequests] = useState<RestoreRequestRecord[]>([]);
  const [outgoingRestoreRequests, setOutgoingRestoreRequests] = useState<RestoreRequestRecord[]>([]);

  const [pcConfig, setPcConfig] = useState<PcSyncConfig>({
    autoSyncOnReconnect: true,
    defaultVisibility: 'public',
    lastSyncAtMs: 0,
    folderName: '',
  });
  const [pcFolderPermission, setPcFolderPermission] = useState<
    PermissionState | 'unsupported' | 'none'
  >(isFileSystemSyncSupported() ? 'none' : 'unsupported');
  const [syncingNow, setSyncingNow] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [queuedFiles, setQueuedFiles] = useState<ScannedLocalFile[]>([]);
  const [conflicts, setConflicts] = useState<PcSyncConflict[]>([]);
  const [activities, setActivities] = useState<SyncActivityItem[]>([]);

  const pcHandleRef = useRef<FileSystemDirectoryHandle | null>(null);
  const autoConfirmPathsRef = useRef<Set<string>>(new Set());
  const syncInFlightRef = useRef(false);

  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof document !== 'undefined') {
      return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
    }
    return 'light';
  });

  useEffect(() => {
    void checkOwnerUploadStatus().then((ok) => setOwnerUnlocked(ok));
  }, []);

  useEffect(() => {
    return subscribeDriveConnection(() => {
      setDriveAccount(getConnectedDriveAccount());
    });
  }, []);

  useEffect(() => {
    let active = true;
    async function initPcSync() {
      const cfg = await loadPcSyncConfig();
      if (!active) return;
      setPcConfig(cfg);
      if (!isFileSystemSyncSupported()) {
        setPcFolderPermission('unsupported');
        return;
      }
      const handle = await loadPcDirectoryHandle();
      if (!active) return;
      pcHandleRef.current = handle;
      if (handle) {
        const perm = await checkPcFolderPermission(handle);
        if (active) setPcFolderPermission(perm);
      } else {
        setPcFolderPermission('none');
      }
    }
    void initPcSync();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('studynow-custom-labels', JSON.stringify(customLabels));
    } catch {
      // Ignore storage failures
    }
  }, [customLabels]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('studynow-theme', theme);
    } catch {
      // Ignore storage failures
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const refreshOfflineVault = useCallback(async () => {
    try {
      const items = await getAllOfflineNotes();
      setOfflineNotes(items);
    } catch {
      setOfflineNotes([]);
    }
  }, []);

  // Boot: test Firestore connection & load IndexedDB offline vault
  useEffect(() => {
    refreshOfflineVault();
    if (navigator.onLine) {
      testConnection();
    }
  }, [refreshOfflineVault]);

  // Monitor browser online/offline transitions
  useEffect(() => {
    const handleOnline = () => setBrowserOnline(true);
    const handleOffline = () => setBrowserOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (nextUser && navigator.onLine) {
        try {
          await syncUserProfile(nextUser);
        } catch {
          // Logged by handleFirestoreError
        }
      }
    });
    return () => unsub();
  }, []);

  // Online-only Firestore subscriptions (strictly detached when offline)
  useEffect(() => {
    if (!authReady) return;
    if (!isOnline) {
      setMyNotes([]);
      setPublicNotes([]);
      setIncomingInvites([]);
      setPublicVideos([]);
      setMyVideos([]);
      setLoadingCloud(false);
      setLoadingVideos(false);
      return;
    }

    setLoadingCloud(true);
    setLoadingVideos(true);
    setCloudError(null);

    const unsubs: (() => void)[] = [];

    unsubs.push(
      subscribePublicNotes(
        (notes) => {
          setPublicNotes(notes);
          setLoadingCloud(false);
        },
        (err) => {
          setCloudError(err.message);
          setLoadingCloud(false);
        }
      )
    );

    unsubs.push(
      subscribePublicAnimatedVideos(
        (videos) => {
          setPublicVideos(videos);
          setLoadingVideos(false);
        },
        (err) => {
          setCloudError(err.message);
          setLoadingVideos(false);
        }
      )
    );

    if (user) {
      unsubs.push(
        subscribeMyNotes(
          user.uid,
          (notes) => {
            setMyNotes(notes);
            setLoadingCloud(false);
          },
          (err) => {
            setCloudError(err.message);
            setLoadingCloud(false);
          }
        )
      );

      unsubs.push(
        subscribeMyAnimatedVideos(
          user.uid,
          (videos) => {
            setMyVideos(videos);
            setLoadingVideos(false);
          },
          (err) => {
            setCloudError(err.message);
            setLoadingVideos(false);
          }
        )
      );

      if (user.email && user.emailVerified) {
        unsubs.push(
          subscribeIncomingInvites(
            user.email,
            (invites) => setIncomingInvites(invites),
            (err) => setCloudError(err.message)
          )
        );
      }

      unsubs.push(
        subscribeMyStoredFiles(
          user.uid,
          (files) => setStoredFiles(files),
          () => undefined
        )
      );

      unsubs.push(
        subscribeIncomingRestoreRequests(
          user.uid,
          (reqs) => setIncomingRestoreRequests(reqs),
          () => undefined
        )
      );

      unsubs.push(
        subscribeOutgoingRestoreRequests(
          user.uid,
          (reqs) => setOutgoingRestoreRequests(reqs),
          () => undefined
        )
      );
    } else {
      setMyNotes([]);
      setMyVideos([]);
      setIncomingInvites([]);
      setStoredFiles([]);
      setIncomingRestoreRequests([]);
      setOutgoingRestoreRequests([]);
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, user, isOnline]);

  const pendingIncomingRestoreCount = useMemo(
    () => incomingRestoreRequests.filter((r) => r.status === 'pending').length,
    [incomingRestoreRequests]
  );

  const runSyncNow = useCallback(
    async (explicitHandle?: FileSystemDirectoryHandle | null) => {
      const handle = explicitHandle ?? pcHandleRef.current;
      if (!handle || !user || !isOnline || syncInFlightRef.current) return;

      syncInFlightRef.current = true;
      setSyncingNow(true);
      setSyncError(null);
      try {
        const perm = await checkPcFolderPermission(handle);
        setPcFolderPermission(perm);
        if (perm !== 'granted') {
          throw new Error('Folder permission needed. Click "Resume Folder Sync" to grant access.');
        }

        const result = await runTwoWayPcSyncCycle({
          rootHandle: handle,
          user,
          myNotes,
          myVideos,
          storedFiles,
          pendingRestoreRequests: incomingRestoreRequests.filter((r) => r.status === 'pending'),
          defaultVisibility: pcConfig.defaultVisibility,
          autoConfirmOverwritePaths: autoConfirmPathsRef.current,
        });

        setQueuedFiles(result.queuedForTagging);
        setConflicts(result.conflicts);
        if (result.activities.length > 0) {
          setActivities((prev) => [...result.activities, ...prev].slice(0, 40));
        }
        setPcConfig((prev) => ({ ...prev, lastSyncAtMs: result.lastSyncAtMs }));

        if (result.uploadedAuto > 0 || result.restoredRequests > 0) {
          const parts: string[] = [];
          if (result.uploadedAuto > 0) {
            parts.push(`${result.uploadedAuto} new PDF${result.uploadedAuto === 1 ? '' : 's'} synced`);
          }
          if (result.restoredRequests > 0) {
            parts.push(`${result.restoredRequests} archived request${result.restoredRequests === 1 ? '' : 's'} restored`);
          }
          setUploadNotice(`PC Sync: ${parts.join(' · ')}.`);
          setTimeout(() => setUploadNotice(null), 5000);
        }
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Folder sync failed.');
      } finally {
        syncInFlightRef.current = false;
        setSyncingNow(false);
      }
    },
    [
      user,
      isOnline,
      myNotes,
      myVideos,
      storedFiles,
      incomingRestoreRequests,
      pcConfig.defaultVisibility,
    ]
  );

  // Automatic reconnect-aware PC folder sync (when online event fires or while open with pending requests)
  useEffect(() => {
    if (!isOnline || !user || !ownerUnlocked || !pcConfig.autoSyncOnReconnect) return;
    if (pcFolderPermission !== 'granted' || !pcHandleRef.current) return;

    const onBrowserOnline = () => {
      void runSyncNow();
    };
    window.addEventListener('online', onBrowserOnline);

    const interval = window.setInterval(() => {
      if (navigator.onLine) {
        void runSyncNow();
      }
    }, 30000);

    return () => {
      window.removeEventListener('online', onBrowserOnline);
      window.clearInterval(interval);
    };
  }, [isOnline, user, ownerUnlocked, pcConfig.autoSyncOnReconnect, pcFolderPermission, runSyncNow]);

  // Immediately fulfill incoming student restore requests if PC folder is active & online
  useEffect(() => {
    if (
      pendingIncomingRestoreCount > 0 &&
      isOnline &&
      user &&
      ownerUnlocked &&
      pcConfig.autoSyncOnReconnect &&
      pcFolderPermission === 'granted' &&
      pcHandleRef.current
    ) {
      void runSyncNow();
    }
  }, [
    pendingIncomingRestoreCount,
    isOnline,
    user,
    ownerUnlocked,
    pcConfig.autoSyncOnReconnect,
    pcFolderPermission,
    runSyncNow,
  ]);

  async function handleChoosePcFolder() {
    setSyncError(null);
    setSyncNotice(null);
    try {
      const handle = await pickPcSyncFolder();
      if (!handle) return;
      pcHandleRef.current = handle;
      const perm = await checkPcFolderPermission(handle);
      setPcFolderPermission(perm);
      const cfg = await loadPcSyncConfig();
      setPcConfig(cfg);
      if (perm === 'granted' && user && isOnline) {
        await runSyncNow(handle);
      } else {
        setSyncNotice(`Linked folder "${handle.name}".`);
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not link PC folder.');
    }
  }

  async function handleResumePcFolder() {
    if (!pcHandleRef.current) return;
    setSyncError(null);
    setSyncNotice(null);
    try {
      const ok = await requestPcFolderPermission(pcHandleRef.current);
      setPcFolderPermission(ok ? 'granted' : 'prompt');
      if (ok && user && isOnline) {
        await runSyncNow(pcHandleRef.current);
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Could not resume folder access.');
    }
  }

  async function handleDisconnectPcFolder() {
    await clearPcDirectoryHandle();
    pcHandleRef.current = null;
    setPcFolderPermission(isFileSystemSyncSupported() ? 'none' : 'unsupported');
    setQueuedFiles([]);
    setConflicts([]);
    setSyncError(null);
    setSyncNotice(null);
    const cfg = await loadPcSyncConfig();
    setPcConfig(cfg);
  }

  async function handleUpdatePcConfig(partial: Partial<PcSyncConfig>) {
    const next = await savePcSyncConfig(partial);
    setPcConfig(next);
  }

  async function handlePublishQueuedFile(
    item: ScannedLocalFile,
    meta: { title: string; description: string; tags: string[]; visibility: NoteVisibility }
  ) {
    if (!user || !isOnline) return;
    const res = await publishLocalPdfToCloudAndDrive({
      file: item.file,
      relativePath: item.relativePath,
      title: meta.title,
      description: meta.description,
      tags: meta.tags,
      visibility: meta.visibility,
      user,
      makeDrivePublicReadable: meta.visibility !== 'private',
    });
    setQueuedFiles((prev) => prev.filter((q) => q.relativePath !== item.relativePath));
    setActivities((prev) => [
      {
        id: `pub_${res.storedFileId}`,
        direction: 'pc-to-cloud',
        fileName: item.fileName,
        message: res.driveFileId
          ? 'Published to Google Drive & StudyNow Cloud'
          : 'Published to StudyNow Cloud',
        sizeBytes: item.file.size,
        timestampMs: Date.now(),
      },
      ...prev.slice(0, 39),
    ]);
  }

  async function handleResolveConflictOverwrite(conflict: PcSyncConflict) {
    autoConfirmPathsRef.current.add(conflict.relativePath);
    await runSyncNow();
  }

  async function handleBatchUploadFolderFiles(files: FileList) {
    if (!user) {
      setSyncError('Sign in with Google from the top bar first to sync PDFs from your PC folder.');
      return;
    }
    if (!isOnline) {
      setSyncError('You are offline. Connect to the internet to upload PDFs from your PC folder.');
      return;
    }
    if (files.length === 0) return;

    setSyncingNow(true);
    setSyncError(null);
    setSyncNotice(null);

    const newQueued: ScannedLocalFile[] = [];
    const batchActivities: SyncActivityItem[] = [];
    let uploadedCount = 0;
    let skippedCount = 0;
    let restoredCount = 0;

    try {
      const fileList = Array.from(files);
      const firstRel = (fileList[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
      const rootFolderName = firstRel.includes('/') ? firstRel.split('/')[0].trim() : '';

      const ledger = await loadSyncLedger();
      const ledgerBySha = new Map(ledger.map((e) => [e.sha256, e]));
      const storedBySha = new Map(
        storedFiles.filter((f) => f.contentSha256).map((f) => [f.contentSha256!, f])
      );

      // Fulfill matching pending student restore requests from the picked folder
      const pendingRestores = incomingRestoreRequests.filter((r) => r.status === 'pending');
      if (pendingRestores.length > 0) {
        const filesByName = new Map(fileList.map((f) => [f.name.toLowerCase(), f]));
        const driveToken = getDriveAccessToken();
        const driveInfo = getConnectedDriveAccount();

        for (const req of pendingRestores) {
          const match = filesByName.get(req.fileName.toLowerCase());
          if (!match || !req.storedFileId) continue;
          try {
            const bytes = new Uint8Array(await match.arrayBuffer());
            let driveMeta: {
              driveFileId: string;
              driveFolderId: string;
              driveWebViewLink: string;
            } | null = null;
            if (driveToken) {
              const upDrive = await uploadBlobToGoogleDrive({
                blob: match,
                fileName: match.name,
                mimeType: match.type || 'application/pdf',
                folderId: driveInfo?.folderId,
                accessToken: driveToken,
                makeShareableLink: true,
              });
              driveMeta = {
                driveFileId: upDrive.id,
                driveFolderId: upDrive.folderId,
                driveWebViewLink: upDrive.webViewLink,
              };
            }
            await restoreStoredFileChunksFromBytes({
              fileId: req.storedFileId,
              bytes,
              user,
              driveBackup: driveMeta,
            });
            await markRestoreRequestFulfilled(req.id);
            restoredCount += 1;
            batchActivities.push({
              id: `restore_${req.id}`,
              direction: 'restore-request',
              fileName: req.fileName,
              message: `Restored for ${req.requesterName}`,
              sizeBytes: bytes.length,
              timestampMs: Date.now(),
            });
          } catch {
            // Continue processing remaining files
          }
        }
      }

      for (const file of fileList) {
        if (file.name.startsWith('.')) continue;
        if (!isPdfFile(file)) continue;
        if (file.size <= 0 || file.size > 52428800) continue;
        const valid = await validatePdfFileHeader(file);
        if (!valid) continue;

        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha256 = await computeSha256Hex(bytes);

        const existingCloud = storedBySha.get(sha256);
        if (existingCloud && existingCloud.noteId) {
          if (existingCloud.archiveState === 'pc-only') {
            await restoreStoredFileChunksFromBytes({
              fileId: existingCloud.id,
              bytes,
              user,
            });
            restoredCount += 1;
            batchActivities.push({
              id: `reactivate_${existingCloud.id}`,
              direction: 'pc-to-cloud',
              fileName: file.name,
              message: 'Restored archived copy back to cloud',
              sizeBytes: file.size,
              timestampMs: Date.now(),
            });
          } else {
            skippedCount += 1;
          }
          await upsertSyncLedgerEntry({
            relativePath: rel,
            fileName: file.name,
            sha256,
            sizeBytes: file.size,
            lastModifiedMs: file.lastModified || Date.now(),
            noteId: existingCloud.noteId,
            storedFileId: existingCloud.id,
            driveFileId: existingCloud.driveFileId,
            syncedAtMs: Date.now(),
          });
          continue;
        }

        const existingLedger = ledgerBySha.get(sha256);
        if (existingLedger && existingLedger.noteId) {
          skippedCount += 1;
          continue;
        }

        const detected = detectStudyTagsFromPath(rel, file.name);
        if (detected.confident) {
          const res = await publishLocalPdfToCloudAndDrive({
            file,
            relativePath: rel,
            title: file.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim(),
            description: `Uploaded from PC folder (${rel})`,
            tags: detected.tags,
            visibility: pcConfig.defaultVisibility,
            user,
            makeDrivePublicReadable: pcConfig.defaultVisibility !== 'private',
          });
          uploadedCount += 1;
          batchActivities.push({
            id: `batch_${res.storedFileId}`,
            direction: 'pc-to-cloud',
            fileName: file.name,
            message: res.driveFileId
              ? 'Synced to Google Drive & StudyNow Cloud'
              : 'Synced to StudyNow Cloud',
            sizeBytes: file.size,
            timestampMs: Date.now(),
          });
        } else {
          newQueued.push({
            relativePath: rel,
            fileName: file.name,
            file,
            sha256,
            ...detected,
          });
        }
      }

      const now = Date.now();
      const updatedCfg = await savePcSyncConfig({
        ...(rootFolderName ? { folderName: rootFolderName } : {}),
        lastSyncAtMs: now,
      });
      setPcConfig(updatedCfg);

      if (newQueued.length > 0) {
        setQueuedFiles((prev) => {
          const seen = new Set(prev.map((p) => p.sha256 || p.relativePath));
          const uniqueNew = newQueued.filter((n) => !seen.has(n.sha256 || n.relativePath));
          return [...uniqueNew, ...prev];
        });
      }
      if (batchActivities.length > 0) {
        setActivities((prev) => [...batchActivities, ...prev].slice(0, 40));
      }

      const summaryParts: string[] = [];
      if (uploadedCount > 0) {
        summaryParts.push(`${uploadedCount} PDF${uploadedCount === 1 ? '' : 's'} synced`);
      }
      if (newQueued.length > 0) {
        summaryParts.push(`${newQueued.length} queued below for Class/Subject tagging`);
      }
      if (restoredCount > 0) {
        summaryParts.push(`${restoredCount} archived file${restoredCount === 1 ? '' : 's'} restored`);
      }
      if (skippedCount > 0) {
        summaryParts.push(`${skippedCount} already synced (skipped)`);
      }
      const summary =
        summaryParts.length > 0
          ? summaryParts.join(' · ')
          : 'No valid PDF files found inside that folder.';
      setSyncNotice(summary);
      if (uploadedCount > 0 || restoredCount > 0) {
        setUploadNotice(`PC Folder: ${summary}.`);
        setTimeout(() => setUploadNotice(null), 5000);
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Folder upload failed.');
    } finally {
      setSyncingNow(false);
    }
  }

  async function handleRequestRestoreNote(note: Note, pdf: PdfAttachment) {
    if (!user || !isOnline) return;
    const storedFileId = pdf.storedFileId || extractStoredFileIdFromUrl(pdf.url);
    await createRestoreRequest({
      targetType: 'note',
      targetId: note.id,
      storedFileId,
      fileName: pdf.fileName,
      title: note.title,
      ownerId: note.ownerId,
      user,
    });
  }

  async function handleRequestRestoreVideo(video: AnimatedVideo) {
    if (!user || !isOnline) return;
    const storedFileId = extractStoredFileIdFromUrl(video.videoUrl);
    const fileName = video.videoUrl.split('/').pop()?.split('?')[0] || `${video.title}.mp4`;
    await createRestoreRequest({
      targetType: 'video',
      targetId: video.id,
      storedFileId,
      fileName,
      title: video.title,
      ownerId: video.ownerId,
      user,
    });
  }

  // Deep-link note loader (?note=...)
  const openNoteById = useCallback(
    async (noteId: string) => {
      setDeepLinkLoading(true);
      setDeepLinkError(null);

      if (!isOnline) {
        const local = offlineNotes.find((n) => n.id === noteId);
        if (local) {
          setOpenedNote(offlineNoteToNote(local));
          setOpenedMemberRole(null);
          setIsOpenedOfflineCopy(true);
          setViewMode('note');
        } else {
          setViewMode('list');
          setDeepLinkError(
            'This note is not pre-downloaded. Connect to the internet to view it online.'
          );
        }
        setDeepLinkLoading(false);
        return;
      }

      try {
        const note = await fetchNoteOnline(noteId);
        if (!note) {
          setDeepLinkError('Note not found or no longer available.');
          setViewMode('list');
          setNoteIdInUrl(null);
        } else {
          let role: CollaboratorRole | null = null;
          if (user && note.ownerId !== user.uid) {
            role = await fetchMyMemberRole(note.id, user.uid);
          }
          setOpenedNote(note);
          setOpenedMemberRole(role);
          setIsOpenedOfflineCopy(false);
          setViewMode('note');
          setNoteIdInUrl(note.id);
        }
      } catch {
        setDeepLinkError(
          'You do not have permission to view this private note. Sign in with an invited account or ask the author to share a link.'
        );
        setViewMode('list');
      } finally {
        setDeepLinkLoading(false);
      }
    },
    [isOnline, offlineNotes, user]
  );

  useEffect(() => {
    if (!authReady) return;
    const urlNoteId = getNoteIdFromUrl();
    if (urlNoteId) {
      openNoteById(urlNoteId);
    }
    // Only trigger on initial authReady or when switching online state with a URL param
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady]);

  const offlineMap = useMemo(() => {
    const map = new Map<string, OfflineNote>();
    for (const item of offlineNotes) {
      map.set(item.id, item);
    }
    return map;
  }, [offlineNotes]);

  async function handleSignIn() {
    if (!isOnline) return;
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in failed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    }
  }

  async function handleSignOut() {
    await signOut(auth);
    setOpenedNote(null);
    setViewMode('list');
    setNoteIdInUrl(null);
    setActiveTab('explore');
  }

  function handleSelectTab(tab: WorkspaceTab) {
    setActiveTab(tab);
    setViewMode('list');
    setOpenedNote(null);
    setDeepLinkError(null);
    setNoteIdInUrl(null);
  }

  async function handleOpenCloudNote(note: Note) {
    if (!isOnline) {
      const local = offlineMap.get(note.id);
      if (local) {
        setOpenedNote(offlineNoteToNote(local));
        setOpenedMemberRole(null);
        setIsOpenedOfflineCopy(true);
        setViewMode('note');
        setNoteIdInUrl(note.id);
      }
      return;
    }

    let role: CollaboratorRole | null = null;
    if (user && note.ownerId !== user.uid) {
      role = await fetchMyMemberRole(note.id, user.uid);
    }
    setOpenedNote(note);
    setOpenedMemberRole(role);
    setIsOpenedOfflineCopy(false);
    setViewMode('note');
    setNoteIdInUrl(note.id);
  }

  function handleOpenOfflineNote(item: OfflineNote) {
    setOpenedNote(offlineNoteToNote(item));
    setOpenedMemberRole(null);
    setIsOpenedOfflineCopy(true);
    setViewMode('note');
    setNoteIdInUrl(item.id);
  }

  async function handleToggleOffline(note: Note) {
    const existingOffline = offlineMap.get(note.id);
    const isStale =
      existingOffline && note.updatedAt.getTime() > existingOffline.sourceUpdatedAtMs;

    if (existingOffline && !isStale) {
      await removeOfflineNote(note.id);
      await refreshOfflineVault();
      if (isOpenedOfflineCopy && !isOnline && openedNote?.id === note.id) {
        setViewMode('list');
        setOpenedNote(null);
        setNoteIdInUrl(null);
      }
    } else if (isOnline) {
      await saveNoteOffline(note);
      await refreshOfflineVault();
    }
  }

  async function handleDeleteNote(note: Note) {
    if (!isOnline || !user || !ownerUnlocked || note.ownerId !== user.uid) return;
    const pdfAttachment = extractPdfAttachment(note.content);
    await deleteNoteOnline(note.id);
    if (pdfAttachment?.storedFileId) {
      await deleteStoredFileOnline(pdfAttachment.storedFileId);
    }
    if (pdfAttachment?.url) {
      await deleteUploadedFileFromServer(pdfAttachment.url, user);
    }
    if (offlineMap.has(note.id)) {
      await removeOfflineNote(note.id);
      await refreshOfflineVault();
    }
    if (openedNote?.id === note.id) {
      setViewMode('list');
      setOpenedNote(null);
      setNoteIdInUrl(null);
    }
  }

  async function handleAcceptAndOpenInvite(invite: NoteInvite) {
    if (!isOnline || !user) return;
    if (invite.status === 'pending') {
      await acceptInviteOnline(invite, user);
    }
    await openNoteById(invite.noteId);
  }

  const myTagSummaries = useMemo(
    () => collectUniqueTags(myNotes, customLabels),
    [myNotes, customLabels]
  );

  const availableMyTagNames = useMemo(
    () => myTagSummaries.map((item) => item.tag),
    [myTagSummaries]
  );

  const publicTagSummaries = useMemo(
    () => collectUniqueTags(publicNotes),
    [publicNotes]
  );

  function toggleFilterTag(tag: string) {
    const key = tag.toLowerCase();
    setSelectedTags((prev) =>
      prev.some((t) => t.toLowerCase() === key)
        ? prev.filter((t) => t.toLowerCase() !== key)
        : [...prev, tag]
    );
  }

  async function handleUpdateNoteTags(note: Note, nextTags: string[]) {
    if (!isOnline || !user || note.ownerId !== user.uid) return;
    const saved = await updateNoteTagsOnline(note.id, nextTags);
    if (offlineMap.has(note.id)) {
      await saveNoteOffline({ ...note, tags: saved, updatedAt: new Date() });
      await refreshOfflineVault();
    }
    if (openedNote?.id === note.id) {
      setOpenedNote((prev) => (prev ? { ...prev, tags: saved } : null));
    }
  }

  function handleCreateCustomLabel(label: string) {
    const clean = sanitizeTags([label])[0];
    if (!clean) return;
    setCustomLabels((prev) =>
      prev.some((t) => t.toLowerCase() === clean.toLowerCase()) ? prev : [...prev, clean]
    );
  }

  async function handleRenameLabel(oldLabel: string, newLabel: string) {
    if (!isOnline || !user) return;
    const cleanNew = sanitizeTags([newLabel])[0];
    if (!cleanNew) return;
    const oldKey = oldLabel.toLowerCase();

    const updatedNotes = await renameTagAcrossNotesOnline(myNotes, oldLabel, cleanNew);
    for (const updated of updatedNotes) {
      if (offlineMap.has(updated.id)) {
        await saveNoteOffline(updated);
      }
    }
    if (updatedNotes.length > 0) {
      await refreshOfflineVault();
    }

    setCustomLabels((prev) => {
      const next = prev.map((t) => (t.toLowerCase() === oldKey ? cleanNew : t));
      const seen = new Set<string>();
      return next.filter((t) => {
        const k = t.toLowerCase();
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    });

    setSelectedTags((prev) =>
      prev.map((t) => (t.toLowerCase() === oldKey ? cleanNew : t))
    );
  }

  async function handleDeleteLabel(label: string) {
    if (!isOnline || !user) return;
    const targetKey = label.toLowerCase();

    const updatedNotes = await deleteTagAcrossNotesOnline(myNotes, label);
    for (const updated of updatedNotes) {
      if (offlineMap.has(updated.id)) {
        await saveNoteOffline(updated);
      }
    }
    if (updatedNotes.length > 0) {
      await refreshOfflineVault();
    }

    setCustomLabels((prev) => prev.filter((t) => t.toLowerCase() !== targetKey));
    setSelectedTags((prev) => prev.filter((t) => t.toLowerCase() !== targetKey));
  }

  async function handleToggleLabelOnNote(note: Note, label: string) {
    const key = label.toLowerCase();
    const hasLabel = note.tags.some((t) => t.toLowerCase() === key);
    const nextTags = hasLabel
      ? note.tags.filter((t) => t.toLowerCase() !== key)
      : [...note.tags, label];
    await handleUpdateNoteTags(note, nextTags);
  }

  const filteredMyNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = myNotes.filter((n) => {
      if (visibilityFilter !== 'all' && n.visibility !== visibilityFilter) return false;
      if (!matchesClassLevel(n, selectedClass)) return false;
      if (!matchesSubjectCategory(n, selectedCategory)) return false;
      if (
        selectedTags.length > 0 &&
        !selectedTags.every((sel) =>
          n.tags.some((t) => t.toLowerCase() === sel.toLowerCase())
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.excerpt.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    return sortByClassAndCategory(filtered, selectedClass, selectedCategory);
  }, [myNotes, searchQuery, selectedClass, selectedCategory, visibilityFilter, selectedTags]);

  const accessibleVideos = useMemo(() => {
    const map = new Map<string, AnimatedVideo>();
    for (const v of myVideos) map.set(v.id, v);
    for (const v of publicVideos) {
      if (!map.has(v.id)) map.set(v.id, v);
    }
    return Array.from(map.values()).sort(
      (a, b) => b.createdAt.getTime() - a.createdAt.getTime()
    );
  }, [myVideos, publicVideos]);

  async function handleDeleteVideo(video: AnimatedVideo) {
    if (!isOnline || !user || !ownerUnlocked || video.ownerId !== user.uid) return;
    await deleteAnimatedVideoOnline(video, user);
    const storedFileId = extractStoredFileIdFromUrl(video.videoUrl);
    if (storedFileId) {
      await deleteStoredFileOnline(storedFileId);
    }
  }

  async function handleToggleVideoVisibility(video: AnimatedVideo) {
    if (!isOnline || !user || video.ownerId !== user.uid) return;
    const nextVis = video.visibility === 'public' ? 'private' : 'public';
    await updateAnimatedVideoVisibilityOnline(video.id, nextVis);
  }

  const filteredPublicNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = publicNotes.filter((n) => {
      if (!matchesClassLevel(n, selectedClass)) return false;
      if (!matchesSubjectCategory(n, selectedCategory)) return false;
      if (
        selectedTags.length > 0 &&
        !selectedTags.every((sel) =>
          n.tags.some((t) => t.toLowerCase() === sel.toLowerCase())
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.excerpt.toLowerCase().includes(q) ||
        n.ownerName.toLowerCase().includes(q) ||
        n.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
    return sortByClassAndCategory(filtered, selectedClass, selectedCategory);
  }, [publicNotes, searchQuery, selectedClass, selectedCategory, selectedTags]);

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#FAF9F6] dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 transition-colors">
        <Header
          user={user}
          isOnline={isOnline}
          ownerUnlocked={ownerUnlocked}
          onUploadPdf={() => {
            if (!isOnline || !user || !ownerUnlocked) return;
            setUploadNoteOpen(true);
          }}
          onSignIn={handleSignIn}
          onLogoClick={() => handleSelectTab('explore')}
          onOpenSidebar={() => setSidebarOpen(true)}
          sidebarOpen={sidebarOpen}
          theme={theme}
          onToggleTheme={toggleTheme}
        />

        <main className="flex-1">
          {uploadNotice && (
            <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4">
              <div className="px-4 py-3 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 rounded-lg text-xs sm:text-sm text-emerald-800 dark:text-emerald-200 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{uploadNotice}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setUploadNotice(null)}
                  className="text-xs font-medium underline cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {authError && (
            <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6">
              <div className="px-4 py-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-lg text-sm text-red-800 dark:text-red-300">
                {authError}
              </div>
            </div>
          )}

          {deepLinkError && (
            <div className="max-w-6xl mx-auto px-6 pt-6">
              <div className="px-4 py-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 rounded-lg text-sm text-amber-900 dark:text-amber-300 flex items-center justify-between gap-4">
                <span>{deepLinkError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setDeepLinkError(null);
                    setNoteIdInUrl(null);
                  }}
                  className="text-xs font-medium underline cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {deepLinkLoading ? (
            <div className="max-w-6xl mx-auto px-6 py-16 text-center text-sm text-zinc-500 dark:text-zinc-400">
              Loading shared note from server...
            </div>
          ) : viewMode === 'new' ? (
            !isOnline ? (
              <div className="max-w-6xl mx-auto px-6 py-8">
                <OfflineGate
                  contextMessage="Creating and publishing new notes requires an active online connection."
                  onOpenVault={() => handleSelectTab('offline-vault')}
                />
              </div>
            ) : (
              <NoteWorkspace
                note={null}
                user={user}
                memberRole={null}
                isOnline={isOnline}
                isOfflineSaved={false}
                availableTags={availableMyTagNames}
                onBack={() => handleSelectTab(activeTab)}
                onSaveOnline={async (payload) => {
                  if (!user) return;
                  const created = await createNoteOnline({
                    ...payload,
                    user,
                  });
                  setActiveTab(payload.visibility === 'public' ? 'explore' : 'my-notes');
                  setOpenedNote(null);
                  setOpenedMemberRole(null);
                  setIsOpenedOfflineCopy(false);
                  setViewMode('list');
                  setNoteIdInUrl(null);
                  setClassifyTarget(created);
                }}
                onToggleOffline={async () => undefined}
                onOpenAssistant={() => setChatOpen(true)}
              />
            )
          ) : viewMode === 'note' && openedNote ? (
            <NoteWorkspace
              note={openedNote}
              user={user}
              memberRole={openedMemberRole}
              isOnline={isOnline}
              isOfflineSaved={offlineMap.has(openedNote.id)}
              offlinePdfBuffer={offlineMap.get(openedNote.id)?.pdfBuffer || null}
              availableTags={availableMyTagNames}
              isStaleOffline={
                Boolean(offlineMap.get(openedNote.id)) &&
                openedNote.updatedAt.getTime() >
                  (offlineMap.get(openedNote.id)?.sourceUpdatedAtMs || 0)
              }
              isOfflineCopyView={isOpenedOfflineCopy}
              restoreRequestStatus={
                outgoingRestoreRequests.find(
                  (r) => r.targetType === 'note' && r.targetId === openedNote.id
                )?.status || null
              }
              onRequestRestore={handleRequestRestoreNote}
              onSignIn={handleSignIn}
              onBack={() => {
                setViewMode('list');
                setOpenedNote(null);
                setNoteIdInUrl(null);
              }}
              onSaveOnline={async (payload) => {
                if (!user) return;
                const isOwner = openedNote.ownerId === user.uid;
                await updateNoteOnline({
                  noteId: openedNote.id,
                  title: payload.title,
                  content: payload.content,
                  description: openedNote.excerpt,
                  tags: payload.tags,
                  visibility: isOwner ? payload.visibility : undefined,
                  isOwner,
                  ownerName: isOwner ? user.displayName || undefined : undefined,
                });
                const pdf = extractPdfAttachment(payload.content);
                if (isOwner && pdf?.storedFileId) {
                  await updateStoredFileMetadata(pdf.storedFileId, {
                    visibility: payload.visibility,
                    noteId: openedNote.id,
                  });
                }
                const fresh = await fetchNoteOnline(openedNote.id);
                if (fresh) {
                  setOpenedNote(fresh);
                }
              }}
              onDeleteOnline={
                user && ownerUnlocked && openedNote.ownerId === user.uid
                  ? async () => {
                      await handleDeleteNote(openedNote);
                    }
                  : undefined
              }
              onOpenShare={() => setShareTarget(openedNote)}
              onToggleOffline={() => handleToggleOffline(openedNote)}
              onOpenAssistant={() => setChatOpen(true)}
            />
          ) : activeTab === 'offline-vault' ? (
            <OfflineVaultView
              offlineNotes={offlineNotes}
              isOnline={isOnline}
              onOpenOfflineNote={handleOpenOfflineNote}
              onRemoveOfflineNote={async (id) => {
                await removeOfflineNote(id);
                await refreshOfflineVault();
              }}
              onClearAll={async () => {
                await clearOfflineVault();
                await refreshOfflineVault();
              }}
            />
          ) : !isOnline ? (
            <div className="max-w-6xl mx-auto px-6 py-8">
              <OfflineGate
                onOpenVault={() => handleSelectTab('offline-vault')}
              />
            </div>
          ) : activeTab === 'animated-videos' ? (
            <AnimatedVideosView
              videos={accessibleVideos}
              user={user}
              isOnline={isOnline}
              ownerUnlocked={ownerUnlocked}
              loading={loadingVideos}
              outgoingRestoreRequests={outgoingRestoreRequests}
              onOpenUpload={() => {
                if (ownerUnlocked) setUploadVideoOpen(true);
              }}
              onDeleteVideo={handleDeleteVideo}
              onToggleVisibility={handleToggleVideoVisibility}
              onRequestRestoreVideo={handleRequestRestoreVideo}
              onSignIn={handleSignIn}
            />
          ) : activeTab === 'my-notes' ? (
            <section className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8">
              <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-4 border-b border-zinc-200 dark:border-zinc-800 mb-4">
                <div>
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-900 dark:text-zinc-50 tracking-tight mb-1 text-balance">
                    My Notes
                  </h1>
                  <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400">
                    {user
                      ? 'Notes synced to your cloud workspace'
                      : 'Sign in from the top bar to upload and sync your online notes'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {user && (
                    <>
                      <ClassSearchInput
                        selectedClass={selectedClass}
                        onSelectClass={setSelectedClass}
                        searchQuery={searchQuery}
                        onSearchChange={setSearchQuery}
                      />

                      <button
                        type="button"
                        onClick={() => setTagManagerOpen(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 rounded-lg hover:border-blue-500 transition-colors cursor-pointer"
                      >
                        <Tag className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Manage Labels</span>
                      </button>

                      <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
                        {(['all', 'private', 'unlisted', 'public'] as const).map((filterKey) => (
                          <button
                            key={filterKey}
                            type="button"
                            onClick={() => setVisibilityFilter(filterKey)}
                            className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize transition-colors cursor-pointer ${
                              visibilityFilter === filterKey
                                ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                            }`}
                          >
                            {filterKey}
                          </button>
                        ))}
                      </div>
                    </>
                  )}

                  {ownerUnlocked && (
                    <button
                      type="button"
                      onClick={() => setUploadNoteOpen(true)}
                      aria-label="Upload note or file to My Notes"
                      title="Upload note or file"
                      className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer shrink-0 shadow-xs"
                    >
                      <Plus className="w-5 h-5" />
                    </button>
                  )}
                </div>
              </div>

              {user && (
                <CategorySlideBar
                  selectedCategory={selectedCategory}
                  onSelectCategory={setSelectedCategory}
                />
              )}

              {!user ? (
                <HeroWelcome
                  heroImgFailed={heroImgFailed}
                  onImgError={() => setHeroImgFailed(true)}
                />
              ) : (
                <>

                  {/* Custom Label Filter Bar */}
                  {myTagSummaries.length > 0 && (
                    <div className="flex flex-wrap items-center gap-2 mb-6 text-xs">
                      <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400 mr-1">
                        <Tag className="w-3.5 h-3.5" />
                        <span>Labels:</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedTags([])}
                        className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                          selectedTags.length === 0
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                        }`}
                      >
                        All
                      </button>
                      {myTagSummaries.map((item) => {
                        const active = selectedTags.some(
                          (t) => t.toLowerCase() === item.tag.toLowerCase()
                        );
                        return (
                          <button
                            key={item.tag}
                            type="button"
                            onClick={() => toggleFilterTag(item.tag)}
                            className={`font-mono px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                              active
                                ? 'bg-blue-600 text-white border-blue-600'
                                : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-blue-500'
                            }`}
                          >
                            #{item.tag}
                          </button>
                        );
                      })}
                      {selectedTags.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setSelectedTags([])}
                          className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white underline underline-offset-2 ml-1 cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  )}

                  {cloudError && (
                    <div className="mb-6 px-4 py-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-lg text-sm text-red-800 dark:text-red-300">
                      {cloudError}
                    </div>
                  )}

                  {loadingCloud ? (
                    <LoadingGrid />
                  ) : filteredMyNotes.length === 0 ? (
                    <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-12 text-center max-w-xl mx-auto">
                      <h2 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2">
                        {myNotes.length === 0 ? 'No Uploaded PDF Notes Yet' : 'No Matching Notes'}
                      </h2>
                      <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6">
                        {myNotes.length === 0
                          ? ownerUnlocked
                            ? 'Upload a PDF (.pdf) note and share it live across Android, iOS, Windows, macOS, and Web.'
                            : 'Browse all shared PDF notes on the home feed or unlock upload Settings if you are the owner.'
                          : 'Try adjusting your class, category, search query, label filter, or visibility filter.'}
                      </p>
                      {myNotes.length === 0 ? (
                        ownerUnlocked ? (
                          <button
                            type="button"
                            onClick={() => setUploadNoteOpen(true)}
                            className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
                          >
                            Upload First PDF Note
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleSelectTab('explore')}
                            className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
                          >
                            Browse All Public PDFs
                          </button>
                        )
                      ) : (
                        (selectedTags.length > 0 ||
                          visibilityFilter !== 'all' ||
                          searchQuery ||
                          selectedClass ||
                          selectedCategory) && (
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTags([]);
                              setVisibilityFilter('all');
                              setSearchQuery('');
                              setSelectedClass('');
                              setSelectedCategory('');
                            }}
                            className="px-4 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                          >
                            Reset All Filters
                          </button>
                        )
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                      {filteredMyNotes.map((note) => {
                        const off = offlineMap.get(note.id);
                        const stale =
                          Boolean(off) && note.updatedAt.getTime() > (off?.sourceUpdatedAtMs || 0);
                        return (
                          <NoteCard
                            key={note.id}
                            note={note}
                            isOfflineSaved={Boolean(off)}
                            isStaleOffline={stale}
                            isOnline={isOnline}
                            isOwner={true}
                            selectedTags={selectedTags}
                            availableTags={availableMyTagNames}
                            onTagClick={toggleFilterTag}
                            onUpdateTags={handleUpdateNoteTags}
                            onOpen={handleOpenCloudNote}
                            onShare={(n) => setShareTarget(n)}
                            onToggleOffline={handleToggleOffline}
                            onDelete={
                              ownerUnlocked && user && note.ownerId === user.uid
                                ? handleDeleteNote
                                : undefined
                            }
                          />
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </section>
          ) : activeTab === 'shared' ? (
            <section className="max-w-6xl mx-auto px-6 py-8">
              {!user ? (
                <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-12 text-center max-w-xl mx-auto my-6">
                  <h1 className="font-display text-2xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2">
                    Shared With Me
                  </h1>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400">
                    Notes shared directly with your Google account email appear here once you sign in using the top bar.
                  </p>
                </div>
              ) : (
                <>
                  <div className="pb-6 border-b border-zinc-200 dark:border-zinc-800 mb-8">
                    <h1 className="font-display text-3xl font-semibold text-zinc-900 dark:text-zinc-50 tracking-tight mb-1">
                      Shared With Me
                    </h1>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400">
                      Private notes and invitations sent to {user.email}
                    </p>
                  </div>

                  {incomingInvites.length === 0 ? (
                    <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-12 text-center max-w-xl mx-auto">
                      <h2 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2">
                        No Shared Notes Yet
                      </h2>
                      <p className="text-sm text-zinc-600 dark:text-zinc-400">
                        When someone shares a note with {user.email}, or sends you a direct share link, you can access it here.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-zinc-200 dark:divide-zinc-800 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl">
                      {incomingInvites.map((inv) => (
                        <div
                          key={inv.id}
                          className="p-5 flex flex-wrap items-center justify-between gap-4"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 text-xs text-zinc-500 dark:text-zinc-400 mb-1 tabular-nums">
                              <span className="font-medium text-zinc-700 dark:text-zinc-300 capitalize">
                                {inv.role} access
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>From {inv.ownerName}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {inv.status === 'pending' ? 'Pending invitation' : 'Accepted'}
                              </span>
                            </div>
                            <h3 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50 truncate">
                              {inv.noteTitle}
                            </h3>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleAcceptAndOpenInvite(inv)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            {inv.status === 'pending' && <CheckCircle2 className="w-3.5 h-3.5" />}
                            <span>
                              {inv.status === 'pending' ? 'Accept & Open' : 'Open Note'}
                            </span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </section>
          ) : (
            /* Explore Public Tab (Home Screen) */
            <section className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8">
              {!user && (
                <div className="mb-8 sm:mb-12">
                  <HeroWelcome
                    heroImgFailed={heroImgFailed}
                    onImgError={() => setHeroImgFailed(true)}
                  />
                </div>
              )}

              <div
                id="public-notes-feed"
                className="flex flex-wrap items-end justify-between gap-3 sm:gap-4 pb-4 border-b border-zinc-200 dark:border-zinc-800 mb-4"
              >
                <div>
                  <h2 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-900 dark:text-zinc-50 tracking-tight mb-1">
                    Study PDFs
                  </h2>
                  <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400">
                    All uploaded PDF notes — synced live online across Android, iOS, Windows, macOS &amp; Web.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 sm:gap-4 w-full sm:w-auto">
                  <ClassSearchInput
                    selectedClass={selectedClass}
                    onSelectClass={setSelectedClass}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                  />
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                    {filteredPublicNotes.length} public {filteredPublicNotes.length === 1 ? 'note' : 'notes'}
                  </span>
                </div>
              </div>

              <CategorySlideBar
                selectedCategory={selectedCategory}
                onSelectCategory={setSelectedCategory}
              />

              {publicTagSummaries.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 mb-6 text-xs">
                  <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400 mr-1">
                    <Tag className="w-3.5 h-3.5" />
                    <span>Labels:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedTags([])}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                      selectedTags.length === 0
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
                    }`}
                  >
                    All ({publicNotes.length})
                  </button>
                  {publicTagSummaries.map((item) => {
                    const active = selectedTags.some(
                      (t) => t.toLowerCase() === item.tag.toLowerCase()
                    );
                    return (
                      <button
                        key={item.tag}
                        type="button"
                        onClick={() => toggleFilterTag(item.tag)}
                        className={`font-mono px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                          active
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-blue-500'
                        }`}
                      >
                        #{item.tag} ({item.count})
                      </button>
                    );
                  })}
                  {selectedTags.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedTags([])}
                      className="text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white underline underline-offset-2 ml-1 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              )}

              {loadingCloud ? (
                <LoadingGrid />
              ) : filteredPublicNotes.length === 0 ? (
                <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-12 text-center max-w-xl mx-auto">
                  <h3 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2">
                    {publicNotes.length === 0 ? 'No Public Notes Published Yet' : 'No Matching Public Notes'}
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6">
                    {publicNotes.length === 0
                      ? 'Public notes published by StudyNow authors will appear here.'
                      : 'Try clearing your class, category, or label filter, or adjusting your search query.'}
                  </p>
                  {publicNotes.length === 0 && user && ownerUnlocked ? (
                    <button
                      type="button"
                      onClick={() => setUploadNoteOpen(true)}
                      className="px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
                    >
                      Upload a PDF Note
                    </button>
                  ) : publicNotes.length > 0 &&
                    (selectedTags.length > 0 || searchQuery || selectedClass || selectedCategory) ? (
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedTags([]);
                        setSearchQuery('');
                        setSelectedClass('');
                        setSelectedCategory('');
                      }}
                      className="px-4 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-950/40 cursor-pointer"
                    >
                      Reset Filters
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
                  {filteredPublicNotes.map((note) => {
                    const off = offlineMap.get(note.id);
                    const stale =
                      Boolean(off) && note.updatedAt.getTime() > (off?.sourceUpdatedAtMs || 0);
                    const ownerFlag = Boolean(user && note.ownerId === user.uid);
                    return (
                      <NoteCard
                        key={note.id}
                        note={note}
                        isOfflineSaved={Boolean(off)}
                        isStaleOffline={stale}
                        isOnline={isOnline}
                        isOwner={ownerFlag}
                        selectedTags={selectedTags}
                        availableTags={ownerFlag ? availableMyTagNames : []}
                        onTagClick={toggleFilterTag}
                        onUpdateTags={ownerFlag ? handleUpdateNoteTags : undefined}
                        onOpen={handleOpenCloudNote}
                        onShare={(n) => setShareTarget(n)}
                        onToggleOffline={handleToggleOffline}
                        onDelete={ownerFlag && ownerUnlocked ? handleDeleteNote : undefined}
                      />
                    );
                  })}
                </div>
              )}
            </section>
          )}
        </main>

        <SidebarDrawer
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          activeTab={activeTab}
          onSelectTab={handleSelectTab}
          onOpenChat={() => setChatOpen(true)}
          onUploadNote={() => {
            if (!ownerUnlocked) return;
            handleSelectTab('my-notes');
            setUploadNoteOpen(true);
          }}
          onUploadVideo={() => {
            if (!ownerUnlocked) return;
            handleSelectTab('animated-videos');
            setUploadVideoOpen(true);
          }}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenCloudSync={() => setCloudSyncOpen(true)}
          pendingRestoreCount={pendingIncomingRestoreCount}
          ownerUnlocked={ownerUnlocked}
          user={user}
          isOnline={isOnline}
          onSignOut={handleSignOut}
        />

        <StudyChatDrawer
          isOpen={chatOpen}
          onClose={() => setChatOpen(false)}
          isOnline={isOnline}
          activeNote={viewMode === 'note' ? openedNote : null}
        />

        <OwnerSettingsModal
          isOpen={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          ownerUnlocked={ownerUnlocked}
          user={user}
          onOpenCloudSync={() => setCloudSyncOpen(true)}
          driveEmail={driveAccount?.email || null}
          pcFolderName={pcConfig.folderName || null}
          pendingRestoreCount={pendingIncomingRestoreCount}
          onUnlockedChange={(unlocked) => {
            setOwnerUnlocked(unlocked);
            if (!unlocked) {
              setUploadNoteOpen(false);
              setUploadVideoOpen(false);
              setCloudSyncOpen(false);
            }
          }}
        />

        <CloudSyncModal
          isOpen={cloudSyncOpen && ownerUnlocked}
          onClose={() => setCloudSyncOpen(false)}
          user={user}
          isOnline={isOnline}
          driveAccount={driveAccount}
          pcConfig={pcConfig}
          pcFolderPermission={pcFolderPermission}
          syncingNow={syncingNow}
          syncError={syncError}
          syncNotice={syncNotice}
          queuedFiles={queuedFiles}
          conflicts={conflicts}
          activities={activities}
          myNotes={myNotes}
          storedFiles={storedFiles}
          incomingRequests={incomingRestoreRequests}
          onChoosePcFolder={handleChoosePcFolder}
          onResumePcFolder={handleResumePcFolder}
          onDisconnectPcFolder={handleDisconnectPcFolder}
          onUpdatePcConfig={handleUpdatePcConfig}
          onRunSyncNow={() => runSyncNow()}
          onPublishQueuedFile={handlePublishQueuedFile}
          onResolveConflictOverwrite={handleResolveConflictOverwrite}
          onBatchUploadFolderFiles={handleBatchUploadFolderFiles}
        />

        <UploadNoteModal
          isOpen={uploadNoteOpen && ownerUnlocked}
          onClose={() => setUploadNoteOpen(false)}
          user={user}
          isOnline={isOnline}
          availableTags={availableMyTagNames}
          driveAccount={driveAccount}
          onConnectDrive={async () => {
            await connectGoogleDriveAccount();
          }}
          onSaveUploadedNote={async (payload) => {
            if (!user || !ownerUnlocked) return;
            const created = await createNoteOnline({
              title: payload.title,
              content: payload.content,
              description: payload.description,
              tags: payload.tags,
              visibility: payload.visibility,
              user,
            });
            if (payload.storedFileId) {
              await updateStoredFileMetadata(payload.storedFileId, {
                noteId: created.id,
                visibility: payload.visibility,
              });
            }
            // Return immediately back to the home screen (or My Notes for non-public notes)
            setActiveTab(payload.visibility === 'public' ? 'explore' : 'my-notes');
            setOpenedNote(null);
            setOpenedMemberRole(null);
            setIsOpenedOfflineCopy(false);
            setViewMode('list');
            setNoteIdInUrl(null);
            setUploadNotice(
              payload.visibility === 'public'
                ? `"${created.title}" published to public notes on the home screen.`
                : `"${created.title}" saved to My Notes.`
            );
            setTimeout(() => setUploadNotice(null), 5000);

            const hasCategory = SUBJECT_CATEGORIES.some((s) =>
              created.tags.some((t) => t.toLowerCase() === toCategoryTag(s))
            );
            const hasClass = CLASS_LEVELS.some((c) =>
              created.tags.some((t) => t.toLowerCase() === toCategoryTag(c))
            );
            if (!hasCategory || !hasClass) {
              setClassifyTarget(created);
            }
          }}
        />

        <ClassifyNoteModal
          note={classifyTarget}
          onClose={() => setClassifyTarget(null)}
          onSaveClassification={async ({ note, description, nextTags }) => {
            if (!user || !isOnline) return;
            await updateNoteOnline({
              noteId: note.id,
              title: note.title,
              content: note.content,
              description,
              tags: nextTags,
              visibility: note.visibility,
              isOwner: note.ownerId === user.uid,
              ownerName: note.ownerId === user.uid ? user.displayName || undefined : undefined,
            });
            const updatedLocal: Note = {
              ...note,
              tags: nextTags,
              excerpt: description || note.excerpt,
              updatedAt: new Date(),
            };
            if (openedNote?.id === note.id) {
              setOpenedNote(updatedLocal);
            }
            if (offlineMap.has(note.id)) {
              await saveNoteOffline(updatedLocal);
              await refreshOfflineVault();
            }
          }}
        />

        <UploadVideoModal
          isOpen={uploadVideoOpen && ownerUnlocked}
          onClose={() => setUploadVideoOpen(false)}
          user={user}
          isOnline={isOnline}
          availableTags={availableMyTagNames}
          driveAccount={driveAccount}
          onConnectDrive={async () => {
            await connectGoogleDriveAccount();
          }}
          onVideoCreated={() => {
            setActiveTab('animated-videos');
          }}
        />

        {user && isOnline && (
          <TagManagerModal
            isOpen={tagManagerOpen}
            onClose={() => setTagManagerOpen(false)}
            notes={myNotes}
            tagSummaries={myTagSummaries}
            selectedTags={selectedTags}
            onToggleFilterTag={toggleFilterTag}
            onCreateCustomLabel={handleCreateCustomLabel}
            onRenameLabel={handleRenameLabel}
            onDeleteLabel={handleDeleteLabel}
            onToggleLabelOnNote={handleToggleLabelOnNote}
          />
        )}

        {shareTarget && user && isOnline && (
          <ShareModal
            note={shareTarget}
            user={user}
            onClose={() => setShareTarget(null)}
            onVisibilityUpdated={(nextVis) => {
              const targetId = shareTarget.id;
              const pdf = extractPdfAttachment(shareTarget.content);
              if (pdf?.storedFileId) {
                void updateStoredFileMetadata(pdf.storedFileId, {
                  visibility: nextVis,
                  noteId: targetId,
                }).catch(() => {
                  // Ignore metadata sync error; note visibility already saved
                });
              }
              setShareTarget((prev) => (prev ? { ...prev, visibility: nextVis } : null));
              if (openedNote?.id === targetId) {
                setOpenedNote((prev) => (prev ? { ...prev, visibility: nextVis } : null));
              }
            }}
          />
        )}
      </div>
    </ErrorBoundary>
  );
}

function HeroWelcome({
  heroImgFailed,
  onImgError,
}: {
  heroImgFailed: boolean;
  onImgError: () => void;
}) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 sm:gap-8 items-center">
      <div className="lg:col-span-6 flex flex-col justify-center py-1 sm:py-4">
        <h1 className="font-display text-3xl sm:text-5xl font-semibold text-zinc-900 dark:text-zinc-50 tracking-tight leading-[1.12] text-balance mb-2 sm:mb-3">
          Find Anything
        </h1>
        <p className="text-base sm:text-xl text-zinc-600 dark:text-zinc-400 leading-relaxed">
          Find Thousands of Notes for Free!
        </p>
      </div>

      <div className="lg:col-span-6 min-h-[180px] sm:min-h-[260px]">
        {heroImgFailed ? (
          <div className="w-full h-full min-h-[180px] sm:min-h-[280px] rounded-xl border border-zinc-200 dark:border-zinc-800 bg-gradient-to-br from-zinc-100 to-zinc-200/70 dark:from-zinc-900 dark:to-zinc-800 flex items-center justify-center p-6 sm:p-8 text-center">
            <p className="font-display text-xl text-zinc-700 dark:text-zinc-200">StudyNow</p>
          </div>
        ) : (
          <img
            src="/src/assets/images/hero_notes_studio_1795190755659.jpg"
            alt="Open linen notebook and fountain pen on a sunlit stone desk"
            referrerPolicy="no-referrer"
            onError={onImgError}
            className="w-full h-full max-h-[210px] sm:max-h-[380px] object-cover rounded-xl border border-zinc-200 dark:border-zinc-800"
          />
        )}
      </div>
    </div>
  );
}

function LoadingGrid() {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
      {[0, 1, 2].map((idx) => (
        <div
          key={idx}
          className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 h-52 flex flex-col justify-between animate-pulse"
        >
          <div>
            <div className="h-3 w-36 bg-zinc-200 dark:bg-zinc-800 rounded mb-4" />
            <div className="h-5 w-3/4 bg-zinc-200 dark:bg-zinc-800 rounded mb-3" />
            <div className="h-3 w-full bg-zinc-100 dark:bg-zinc-800/70 rounded mb-2" />
            <div className="h-3 w-2/3 bg-zinc-100 dark:bg-zinc-800/70 rounded" />
          </div>
          <div className="h-3 w-24 bg-zinc-200 dark:bg-zinc-800 rounded" />
        </div>
      ))}
    </div>
  );
}
