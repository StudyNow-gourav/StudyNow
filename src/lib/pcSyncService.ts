import type { User } from 'firebase/auth';
import { createNoteOnline } from './notesService';
import {
  getConnectedDriveAccount,
  getDriveAccessToken,
  uploadBlobToGoogleDrive,
} from './googleDriveService';
import { extractPdfAttachment, validatePdfFileHeader } from './pdfNote';
import { markRestoreRequestFulfilled } from './restoreRequestsService';
import {
  computeSha256Hex,
  fetchPdfBytesWithFallback,
  restoreStoredFileChunksFromBytes,
  updateStoredFileMetadata,
  uploadFileToCloud,
} from './storedFilesService';
import {
  CLASS_LEVELS,
  getClassMatchScore,
  getSubjectMatchScore,
  SUBJECT_CATEGORIES,
  toCategoryTag,
} from './studyCategories';
import {
  BLUEPRINT_LIMITS,
  sanitizeTags,
  type AnimatedVideo,
  type Note,
  type NoteVisibility,
  type RestoreRequestRecord,
  type StoredFileRecord,
} from '../types';

export interface PcSyncConfig {
  autoSyncOnReconnect: boolean;
  defaultVisibility: NoteVisibility;
  lastSyncAtMs: number;
  folderName: string;
}

export interface PcSyncLedgerEntry {
  relativePath: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  lastModifiedMs: number;
  noteId?: string;
  storedFileId?: string;
  driveFileId?: string;
  syncedAtMs: number;
}

export interface ScannedLocalFile {
  relativePath: string;
  fileName: string;
  file: File;
  sha256: string;
  detectedClass: string | null;
  detectedSubject: string | null;
  tags: string[];
  confident: boolean;
}

export interface SyncActivityItem {
  id: string;
  direction: 'pc-to-cloud' | 'cloud-to-pc' | 'restore-request' | 'conflict' | 'error';
  fileName: string;
  message: string;
  sizeBytes?: number;
  timestampMs: number;
}

export interface PcSyncConflict {
  relativePath: string;
  fileName: string;
  note: Note;
  cloudBytes: Uint8Array;
}

export interface PcSyncResult {
  uploadedAuto: number;
  queuedForTagging: ScannedLocalFile[];
  downloadedToPc: number;
  restoredRequests: number;
  conflicts: PcSyncConflict[];
  activities: SyncActivityItem[];
  lastSyncAtMs: number;
}

const DB_NAME = 'studynow-pc-sync';
const DB_VERSION = 1;
const STORE_HANDLES = 'handles';
const STORE_CONFIG = 'config';
const STORE_LEDGER = 'ledger';

const DEFAULT_CONFIG: PcSyncConfig = {
  autoSyncOnReconnect: true,
  defaultVisibility: 'public',
  lastSyncAtMs: 0,
  folderName: '',
};

export class PcFolderBlockedError extends Error {
  constructor(
    message = 'Your browser blocked live folder linking in this view (common inside embedded previews or privacy shields). Use "Select PC Folder to Upload" or open StudyNow in a new tab.'
  ) {
    super(message);
    this.name = 'PcFolderBlockedError';
  }
}

export function isCrossOriginIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.self === window.top) return false;
    // Accessing top.location.href throws DOMException when embedded cross-origin
    void window.top?.location.href;
    return false;
  } catch {
    return true;
  }
}

export function isFileSystemSyncSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
  );
}

function openPcSyncDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES);
      }
      if (!db.objectStoreNames.contains(STORE_CONFIG)) {
        db.createObjectStore(STORE_CONFIG);
      }
      if (!db.objectStoreNames.contains(STORE_LEDGER)) {
        db.createObjectStore(STORE_LEDGER, { keyPath: 'relativePath' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open PC sync storage.'));
  });
}

export async function savePcDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  const db = await openPcSyncDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_HANDLES, STORE_CONFIG], 'readwrite');
    tx.objectStore(STORE_HANDLES).put(handle, 'root');
    const cfgReq = tx.objectStore(STORE_CONFIG).get('settings');
    cfgReq.onsuccess = () => {
      const prev = (cfgReq.result as PcSyncConfig | undefined) || DEFAULT_CONFIG;
      tx.objectStore(STORE_CONFIG).put(
        {
          ...prev,
          folderName: handle.name,
        },
        'settings'
      );
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not save folder handle.'));
  });
}

export async function loadPcDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemSyncSupported()) return null;
  try {
    const db = await openPcSyncDb();
    return await new Promise<FileSystemDirectoryHandle | null>((resolve) => {
      const tx = db.transaction(STORE_HANDLES, 'readonly');
      const req = tx.objectStore(STORE_HANDLES).get('root');
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function clearPcDirectoryHandle(): Promise<void> {
  try {
    const db = await openPcSyncDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_HANDLES, STORE_CONFIG], 'readwrite');
      tx.objectStore(STORE_HANDLES).delete('root');
      tx.objectStore(STORE_CONFIG).put({ ...DEFAULT_CONFIG }, 'settings');
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IDB clear errors
  }
}

export async function loadPcSyncConfig(): Promise<PcSyncConfig> {
  try {
    const db = await openPcSyncDb();
    return await new Promise<PcSyncConfig>((resolve) => {
      const tx = db.transaction(STORE_CONFIG, 'readonly');
      const req = tx.objectStore(STORE_CONFIG).get('settings');
      req.onsuccess = () =>
        resolve({ ...DEFAULT_CONFIG, ...((req.result as Partial<PcSyncConfig>) || {}) });
      req.onerror = () => resolve({ ...DEFAULT_CONFIG });
    });
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export async function savePcSyncConfig(partial: Partial<PcSyncConfig>): Promise<PcSyncConfig> {
  const current = await loadPcSyncConfig();
  const next: PcSyncConfig = { ...current, ...partial };
  const db = await openPcSyncDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_CONFIG, 'readwrite');
    tx.objectStore(STORE_CONFIG).put(next, 'settings');
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Could not save sync settings.'));
  });
  return next;
}

export async function loadSyncLedger(): Promise<PcSyncLedgerEntry[]> {
  try {
    const db = await openPcSyncDb();
    return await new Promise<PcSyncLedgerEntry[]>((resolve) => {
      const tx = db.transaction(STORE_LEDGER, 'readonly');
      const req = tx.objectStore(STORE_LEDGER).getAll();
      req.onsuccess = () => resolve((req.result as PcSyncLedgerEntry[]) || []);
      req.onerror = () => resolve([]);
    });
  } catch {
    return [];
  }
}

export async function upsertSyncLedgerEntry(entry: PcSyncLedgerEntry): Promise<void> {
  const db = await openPcSyncDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_LEDGER, 'readwrite');
    tx.objectStore(STORE_LEDGER).put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save sync ledger entry.'));
  });
}

type PermissionHandle = FileSystemDirectoryHandle & {
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  values?: () => AsyncIterable<FileSystemHandle>;
};

export async function checkPcFolderPermission(
  handle: FileSystemDirectoryHandle
): Promise<PermissionState> {
  const permHandle = handle as PermissionHandle;
  if (typeof permHandle.queryPermission === 'function') {
    try {
      return await permHandle.queryPermission({ mode: 'readwrite' });
    } catch {
      return 'prompt';
    }
  }
  return 'granted';
}

export async function requestPcFolderPermission(
  handle: FileSystemDirectoryHandle
): Promise<boolean> {
  const permHandle = handle as PermissionHandle;
  if (typeof permHandle.requestPermission === 'function') {
    const state = await permHandle.requestPermission({ mode: 'readwrite' });
    return state === 'granted';
  }
  return true;
}

export async function pickPcSyncFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (!isFileSystemSyncSupported()) {
    throw new PcFolderBlockedError(
      'Live folder selection requires Chrome, Edge, or a Chromium desktop browser.'
    );
  }
  if (isCrossOriginIframe()) {
    throw new PcFolderBlockedError();
  }
  const pickerFn = (
    window as unknown as {
      showDirectoryPicker: (opts?: { mode?: 'read' | 'readwrite'; id?: string }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;
  try {
    const handle = await pickerFn({ mode: 'readwrite', id: 'studynow-sync-folder' });
    await savePcDirectoryHandle(handle);
    return handle;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return null;
    }
    if (
      err instanceof DOMException &&
      (err.name === 'SecurityError' || err.name === 'NotAllowedError')
    ) {
      throw new PcFolderBlockedError();
    }
    throw err;
  }
}

export function detectStudyTagsFromPath(
  relativePath: string,
  fileName: string
): {
  detectedClass: string | null;
  detectedSubject: string | null;
  tags: string[];
  confident: boolean;
} {
  const segments = relativePath
    .split('/')
    .slice(0, -1) // prioritize folder segments
    .map((s) => s.replace(/[_-]+/g, ' ').trim())
    .filter(Boolean);

  const probeItem = {
    title: segments.join(' '),
    excerpt: fileName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
    tags: segments.map((s) => toCategoryTag(s)),
  };

  let bestClass: string | null = null;
  let bestClassScore = 0;
  for (const cls of CLASS_LEVELS) {
    const score = getClassMatchScore(probeItem, cls);
    if (score > bestClassScore) {
      bestClassScore = score;
      bestClass = cls;
    }
  }

  let bestSubject: string | null = null;
  let bestSubjectScore = 0;
  for (const sub of SUBJECT_CATEGORIES) {
    const score = getSubjectMatchScore(probeItem, sub);
    if (score > bestSubjectScore) {
      bestSubjectScore = score;
      bestSubject = sub;
    }
  }

  const tags: string[] = [];
  if (bestClass) tags.push(toCategoryTag(bestClass));
  if (bestSubject) tags.push(toCategoryTag(bestSubject));

  // Confident auto-classification when folder path explicitly identifies at least Subject or Class+Subject
  const confident =
    Boolean(bestSubject && bestSubjectScore >= 2) ||
    Boolean(bestClass && bestSubject);

  return {
    detectedClass: bestClass,
    detectedSubject: bestSubject,
    tags: sanitizeTags(tags),
    confident,
  };
}

function stripPdfExt(name: string): string {
  return name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Study PDF Note';
}

function sanitizeLocalFilename(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
  if (!cleaned) return 'study-note.pdf';
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export async function scanPcFolderFiles(
  rootHandle: FileSystemDirectoryHandle,
  opts: { includeMediaForRestore?: boolean } = {}
): Promise<{
  pdfs: ScannedLocalFile[];
  allFilesByName: Map<string, { relativePath: string; file: File }>;
}> {
  const pdfs: ScannedLocalFile[] = [];
  const allFilesByName = new Map<string, { relativePath: string; file: File }>();

  async function walk(dir: FileSystemDirectoryHandle, prefix: string) {
    const iterable = (dir as PermissionHandle).values?.();
    if (!iterable) return;
    for await (const entry of iterable) {
      if (entry.name.startsWith('.')) continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.kind === 'directory') {
        await walk(entry as FileSystemDirectoryHandle, rel);
      } else if (entry.kind === 'file') {
        const fileHandle = entry as FileSystemFileHandle;
        const file = await fileHandle.getFile();
        allFilesByName.set(file.name.toLowerCase(), { relativePath: rel, file });

        const isPdf =
          file.name.toLowerCase().endsWith('.pdf') ||
          file.type.toLowerCase() === 'application/pdf';
        if (!isPdf && !opts.includeMediaForRestore) continue;
        if (!isPdf) continue;
        if (file.size <= 0 || file.size > BLUEPRINT_LIMITS.FILE_SIZE_MAX) continue;

        const validHeader = await validatePdfFileHeader(file);
        if (!validHeader) continue;

        const bytes = new Uint8Array(await file.arrayBuffer());
        const sha256 = await computeSha256Hex(bytes);
        const detected = detectStudyTagsFromPath(rel, file.name);
        pdfs.push({
          relativePath: rel,
          fileName: file.name,
          file,
          sha256,
          ...detected,
        });
      }
    }
  }

  await walk(rootHandle, '');
  return { pdfs, allFilesByName };
}

export async function writePdfToPcFolder(params: {
  rootHandle: FileSystemDirectoryHandle;
  subfolderSegments: string[];
  fileName: string;
  bytes: Uint8Array;
}): Promise<string> {
  const { rootHandle, subfolderSegments, fileName, bytes } = params;
  let currentDir = rootHandle;
  const cleanSegments: string[] = [];

  for (const rawSeg of subfolderSegments) {
    const cleanSeg = rawSeg.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').trim();
    if (!cleanSeg) continue;
    currentDir = await currentDir.getDirectoryHandle(cleanSeg, { create: true });
    cleanSegments.push(cleanSeg);
  }

  const safeName = sanitizeLocalFilename(fileName);
  const fileHandle = await currentDir.getFileHandle(safeName, { create: true });
  const writable = await fileHandle.createWritable();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  await writable.write(copy.buffer);
  await writable.close();

  return cleanSegments.length > 0 ? `${cleanSegments.join('/')}/${safeName}` : safeName;
}

export async function publishLocalPdfToCloudAndDrive(params: {
  file: File;
  relativePath: string;
  title: string;
  description: string;
  tags: string[];
  visibility: NoteVisibility;
  user: User;
  makeDrivePublicReadable?: boolean;
}): Promise<{
  note: Note;
  storedFileId: string;
  driveFileId?: string;
  sha256: string;
}> {
  const {
    file,
    relativePath,
    title,
    description,
    tags,
    visibility,
    user,
    makeDrivePublicReadable = visibility !== 'private',
  } = params;

  let driveBackup: {
    driveFileId: string;
    driveFolderId: string;
    driveWebViewLink: string;
  } | null = null;

  const driveToken = getDriveAccessToken();
  const driveAccount = getConnectedDriveAccount();
  if (driveToken) {
    const uploadedDrive = await uploadBlobToGoogleDrive({
      blob: file,
      fileName: file.name,
      mimeType: 'application/pdf',
      folderId: driveAccount?.folderId,
      accessToken: driveToken,
      makeShareableLink: makeDrivePublicReadable,
    });
    driveBackup = {
      driveFileId: uploadedDrive.id,
      driveFolderId: uploadedDrive.folderId,
      driveWebViewLink: uploadedDrive.webViewLink,
    };
  }

  const uploadedCloud = await uploadFileToCloud({
    file,
    user,
    visibility,
    uploadKind: 'note-pdf',
    driveBackup,
  });

  const cleanTags = sanitizeTags(tags);
  const pdfContent = `[PDF: ${file.name}](${uploadedCloud.url})`;
  const createdNote = await createNoteOnline({
    title: (title || stripPdfExt(file.name)).slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
    content: pdfContent,
    description:
      description.trim().slice(0, BLUEPRINT_LIMITS.EXCERPT_MAX) ||
      `PDF Note · ${file.name}`,
    tags: cleanTags,
    visibility,
    user,
  });

  await updateStoredFileMetadata(uploadedCloud.fileId, {
    visibility,
    noteId: createdNote.id,
  });

  await upsertSyncLedgerEntry({
    relativePath,
    fileName: file.name,
    sha256: uploadedCloud.contentSha256,
    sizeBytes: file.size,
    lastModifiedMs: file.lastModified || Date.now(),
    noteId: createdNote.id,
    storedFileId: uploadedCloud.fileId,
    driveFileId: driveBackup?.driveFileId,
    syncedAtMs: Date.now(),
  });

  return {
    note: createdNote,
    storedFileId: uploadedCloud.fileId,
    driveFileId: driveBackup?.driveFileId,
    sha256: uploadedCloud.contentSha256,
  };
}

function resolveLocalSubfoldersForNote(note: Note): string[] {
  const cls = CLASS_LEVELS.find((c) =>
    note.tags.some((t) => t.toLowerCase() === toCategoryTag(c))
  );
  const sub = SUBJECT_CATEGORIES.find((s) =>
    note.tags.some((t) => t.toLowerCase() === toCategoryTag(s))
  );
  const out: string[] = [];
  if (cls) out.push(cls);
  if (sub) out.push(sub);
  return out;
}

export async function runTwoWayPcSyncCycle(params: {
  rootHandle: FileSystemDirectoryHandle;
  user: User;
  myNotes: Note[];
  myVideos: AnimatedVideo[];
  storedFiles: StoredFileRecord[];
  pendingRestoreRequests: RestoreRequestRecord[];
  defaultVisibility: NoteVisibility;
  autoConfirmOverwritePaths?: Set<string>;
}): Promise<PcSyncResult> {
  const {
    rootHandle,
    user,
    myNotes,
    storedFiles,
    pendingRestoreRequests,
    defaultVisibility,
    autoConfirmOverwritePaths,
  } = params;

  const granted = await checkPcFolderPermission(rootHandle);
  if (granted !== 'granted') {
    throw new Error('Folder permission is required. Click "Resume Folder Sync" to continue.');
  }

  const activities: SyncActivityItem[] = [];
  const conflicts: PcSyncConflict[] = [];
  const queuedForTagging: ScannedLocalFile[] = [];
  let uploadedAuto = 0;
  let downloadedToPc = 0;
  let restoredRequests = 0;

  const ledger = await loadSyncLedger();
  const ledgerByPath = new Map(ledger.map((e) => [e.relativePath, e]));
  const ledgerBySha = new Map(ledger.map((e) => [e.sha256, e]));
  const ledgerByNoteId = new Map(
    ledger.filter((e) => e.noteId).map((e) => [e.noteId!, e])
  );

  const storedBySha = new Map(
    storedFiles.filter((f) => f.contentSha256).map((f) => [f.contentSha256!, f])
  );
  const storedById = new Map(storedFiles.map((f) => [f.id, f]));

  // Scan local PC folder recursively
  const { pdfs: localPdfs, allFilesByName } = await scanPcFolderFiles(rootHandle, {
    includeMediaForRestore: pendingRestoreRequests.length > 0,
  });

  // 1. Auto-fulfill any pending student Restore Requests from PC storage
  const driveToken = getDriveAccessToken();
  const driveAccount = getConnectedDriveAccount();

  for (const req of pendingRestoreRequests) {
    if (req.status !== 'pending') continue;
    const matchedLocal =
      allFilesByName.get(req.fileName.toLowerCase()) ||
      localPdfs.find(
        (p) => p.fileName.toLowerCase() === req.fileName.toLowerCase()
      );
    if (!matchedLocal || !req.storedFileId) continue;

    try {
      const bytes = new Uint8Array(await matchedLocal.file.arrayBuffer());
      let driveMeta: {
        driveFileId: string;
        driveFolderId: string;
        driveWebViewLink: string;
      } | null = null;

      if (driveToken) {
        const upDrive = await uploadBlobToGoogleDrive({
          blob: matchedLocal.file,
          fileName: matchedLocal.file.name,
          mimeType: matchedLocal.file.type || 'application/pdf',
          folderId: driveAccount?.folderId,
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
      restoredRequests += 1;
      activities.push({
        id: `restore_${req.id}`,
        direction: 'restore-request',
        fileName: req.fileName,
        message: `Auto-restored for ${req.requesterName}`,
        sizeBytes: bytes.length,
        timestampMs: Date.now(),
      });
    } catch (err) {
      activities.push({
        id: `err_restore_${req.id}`,
        direction: 'error',
        fileName: req.fileName,
        message: err instanceof Error ? err.message : 'Restore failed',
        timestampMs: Date.now(),
      });
    }
  }

  // 2. PC -> Cloud & Drive (upload newly discovered or archived local PDFs)
  for (const localPdf of localPdfs) {
    const existingByPath = ledgerByPath.get(localPdf.relativePath);
    const existingBySha = ledgerBySha.get(localPdf.sha256);

    if (existingByPath && existingByPath.sha256 === localPdf.sha256 && existingByPath.noteId) {
      const cloudRecord = existingByPath.storedFileId
        ? storedById.get(existingByPath.storedFileId)
        : undefined;
      if (!cloudRecord || cloudRecord.archiveState === 'active') {
        continue;
      }
      // Re-activate archived file from PC if present locally
      if (cloudRecord.archiveState === 'pc-only') {
        try {
          const bytes = new Uint8Array(await localPdf.file.arrayBuffer());
          await restoreStoredFileChunksFromBytes({
            fileId: cloudRecord.id,
            bytes,
            user,
          });
          activities.push({
            id: `reactivate_${cloudRecord.id}`,
            direction: 'pc-to-cloud',
            fileName: localPdf.fileName,
            message: 'Restored archived copy back to cloud',
            sizeBytes: localPdf.file.size,
            timestampMs: Date.now(),
          });
        } catch {
          // Continue safely
        }
      }
      continue;
    }

    if (existingBySha && existingBySha.noteId) {
      await upsertSyncLedgerEntry({
        ...existingBySha,
        relativePath: localPdf.relativePath,
        syncedAtMs: Date.now(),
      });
      continue;
    }

    const existingCloudBySha = storedBySha.get(localPdf.sha256);
    if (existingCloudBySha && existingCloudBySha.noteId) {
      await upsertSyncLedgerEntry({
        relativePath: localPdf.relativePath,
        fileName: localPdf.fileName,
        sha256: localPdf.sha256,
        sizeBytes: localPdf.file.size,
        lastModifiedMs: localPdf.file.lastModified || Date.now(),
        noteId: existingCloudBySha.noteId,
        storedFileId: existingCloudBySha.id,
        driveFileId: existingCloudBySha.driveFileId,
        syncedAtMs: Date.now(),
      });
      continue;
    }

    if (localPdf.confident) {
      try {
        const res = await publishLocalPdfToCloudAndDrive({
          file: localPdf.file,
          relativePath: localPdf.relativePath,
          title: stripPdfExt(localPdf.fileName),
          description: `Synced from PC folder (${localPdf.relativePath})`,
          tags: localPdf.tags,
          visibility: defaultVisibility,
          user,
          makeDrivePublicReadable: defaultVisibility !== 'private',
        });
        uploadedAuto += 1;
        activities.push({
          id: `up_${res.storedFileId}`,
          direction: 'pc-to-cloud',
          fileName: localPdf.fileName,
          message: res.driveFileId
            ? 'Synced to Google Drive & StudyNow Cloud'
            : 'Synced to StudyNow Cloud',
          sizeBytes: localPdf.file.size,
          timestampMs: Date.now(),
        });
      } catch (err) {
        activities.push({
          id: `err_up_${localPdf.relativePath}`,
          direction: 'error',
          fileName: localPdf.fileName,
          message: err instanceof Error ? err.message : 'Upload failed',
          timestampMs: Date.now(),
        });
      }
    } else {
      queuedForTagging.push(localPdf);
    }
  }

  // 3. Cloud -> PC (mirror missing cloud PDF notes down to PC folder)
  const localByName = new Map(localPdfs.map((p) => [p.fileName.toLowerCase(), p]));
  const localShas = new Set(localPdfs.map((p) => p.sha256));

  for (const note of myNotes) {
    if (note.ownerId !== user.uid) continue;
    const pdf = extractPdfAttachment(note.content);
    if (!pdf) continue;

    const alreadyLinked = ledgerByNoteId.get(note.id);
    if (alreadyLinked && localShas.has(alreadyLinked.sha256)) continue;

    const storedRecord = pdf.storedFileId ? storedById.get(pdf.storedFileId) : undefined;
    if (storedRecord?.contentSha256 && localShas.has(storedRecord.contentSha256)) {
      continue;
    }
    if (storedRecord?.archiveState === 'pc-only') {
      continue;
    }

    let bytes: Uint8Array;
    try {
      bytes = await fetchPdfBytesWithFallback(pdf);
    } catch {
      continue;
    }
    const cloudSha = await computeSha256Hex(bytes);
    if (localShas.has(cloudSha)) continue;

    const subdirs = resolveLocalSubfoldersForNote(note);
    const safeName = sanitizeLocalFilename(pdf.fileName);
    const targetRelPath =
      subdirs.length > 0 ? `${subdirs.join('/')}/${safeName}` : safeName;

    const collidingLocal = localByName.get(safeName.toLowerCase());
    if (
      collidingLocal &&
      collidingLocal.sha256 !== cloudSha &&
      !autoConfirmOverwritePaths?.has(collidingLocal.relativePath)
    ) {
      conflicts.push({
        relativePath: collidingLocal.relativePath,
        fileName: safeName,
        note,
        cloudBytes: bytes,
      });
      activities.push({
        id: `conflict_${note.id}`,
        direction: 'conflict',
        fileName: safeName,
        message: 'Different local file exists with same name (confirm overwrite)',
        sizeBytes: bytes.length,
        timestampMs: Date.now(),
      });
      continue;
    }

    const writtenPath = await writePdfToPcFolder({
      rootHandle,
      subfolderSegments: subdirs,
      fileName: safeName,
      bytes,
    });

    await upsertSyncLedgerEntry({
      relativePath: writtenPath || targetRelPath,
      fileName: safeName,
      sha256: cloudSha,
      sizeBytes: bytes.length,
      lastModifiedMs: Date.now(),
      noteId: note.id,
      storedFileId: pdf.storedFileId || undefined,
      driveFileId: storedRecord?.driveFileId,
      syncedAtMs: Date.now(),
    });
    downloadedToPc += 1;
    activities.push({
      id: `down_${note.id}`,
      direction: 'cloud-to-pc',
      fileName: safeName,
      message: `Saved to PC folder (${writtenPath})`,
      sizeBytes: bytes.length,
      timestampMs: Date.now(),
    });
  }

  const now = Date.now();
  await savePcSyncConfig({ lastSyncAtMs: now });

  return {
    uploadedAuto,
    queuedForTagging,
    downloadedToPc,
    restoredRequests,
    conflicts,
    activities,
    lastSyncAtMs: now,
  };
}
