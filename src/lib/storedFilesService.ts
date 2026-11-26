import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  downloadDriveFileBytes,
  getDriveAccessToken,
} from './googleDriveService';
import {
  extractStoredFileIdFromUrl,
  validatePdfFileHeader,
  type PdfAttachment,
} from './pdfNote';
import { getStoredOwnerToken, inferMimeType } from './videosService';
import {
  BLUEPRINT_LIMITS,
  generateSafeId,
  type ArchiveState,
  type NoteVisibility,
  type StoredFileRecord,
} from '../types';

export class FileMissingError extends Error {
  constructor(message = 'This PDF file is no longer available on the server.') {
    super(message);
    this.name = 'FileMissingError';
  }
}

export class FileArchivedOnPcError extends Error {
  fileId: string | null;
  fileName: string;

  constructor(
    fileId: string | null,
    fileName: string,
    message = 'This file is currently archived on the owner’s PC storage to save cloud space.'
  ) {
    super(message);
    this.name = 'FileArchivedOnPcError';
    this.fileId = fileId;
    this.fileName = fileName;
  }
}

const MIME_TO_EXT: Record<string, string> = {
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/png': 'png',
  'image/jpeg': 'jpg',
};

function uint8ToBase64(bytes: Uint8Array): string {
  const blockSize = 8192;
  let binary = '';
  for (let i = 0; i < bytes.length; i += blockSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + blockSize));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  const arr = new Uint8Array(digest);
  let hex = '';
  for (const b of arr) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function mapStoredFileRecord(id: string, data: Record<string, unknown>): StoredFileRecord {
  const rawState = String(data.archiveState || 'active');
  const archiveState: ArchiveState =
    rawState === 'drive-only' || rawState === 'pc-only' ? rawState : 'active';
  const rawVis = String(data.visibility || 'private');
  const visibility: NoteVisibility =
    rawVis === 'public' || rawVis === 'unlisted' ? rawVis : 'private';

  return {
    id,
    fileName: String(data.fileName || 'study-file'),
    mimeType: String(data.mimeType || 'application/octet-stream'),
    sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
    chunkCount: typeof data.chunkCount === 'number' ? data.chunkCount : 0,
    visibility,
    archiveState,
    driveFileId: typeof data.driveFileId === 'string' ? data.driveFileId : undefined,
    driveFolderId: typeof data.driveFolderId === 'string' ? data.driveFolderId : undefined,
    driveWebViewLink: typeof data.driveWebViewLink === 'string' ? data.driveWebViewLink : undefined,
    contentSha256: typeof data.contentSha256 === 'string' ? data.contentSha256 : undefined,
    noteId: typeof data.noteId === 'string' ? data.noteId : undefined,
    ownerId: String(data.ownerId || ''),
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

export function subscribeMyStoredFiles(
  ownerId: string,
  onData: (files: StoredFileRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'storedFiles';
  const q = query(collection(db, 'storedFiles'), where('ownerId', '==', ownerId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapStoredFileRecord(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      onData(list);
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, path);
      } catch (wrapped) {
        onError(wrapped as Error);
      }
    }
  );
}

export async function fetchStoredFileMetadata(fileId: string): Promise<StoredFileRecord | null> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) {
    return null;
  }
  try {
    const snap = await getDocFromServer(doc(db, 'storedFiles', fileId));
    if (!snap.exists()) return null;
    return mapStoredFileRecord(snap.id, snap.data() as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function uploadFileToCloud(params: {
  file: File;
  user: User;
  visibility: NoteVisibility;
  uploadKind: 'note-pdf' | 'video';
  noteId?: string;
  driveBackup?: {
    driveFileId: string;
    driveFolderId: string;
    driveWebViewLink: string;
  } | null;
  onProgress?: (percent: number) => void;
}): Promise<{
  fileId: string;
  url: string;
  mimeType: string;
  sizeBytes: number;
  contentSha256: string;
}> {
  const { file, user, visibility, uploadKind, noteId, driveBackup, onProgress } = params;
  const mimeType = (
    uploadKind === 'note-pdf' ? 'application/pdf' : inferMimeType(file)
  ).slice(0, BLUEPRINT_LIMITS.MIME_MAX);

  if (file.size <= 0) {
    throw new Error('Selected file is empty.');
  }
  if (file.size > BLUEPRINT_LIMITS.FILE_SIZE_MAX) {
    throw new Error('File must be 50 MB or smaller.');
  }

  if (uploadKind === 'note-pdf') {
    const validPdf = await validatePdfFileHeader(file);
    if (!validPdf) {
      throw new Error('Invalid PDF file. Please choose a valid .pdf document.');
    }
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const contentSha256 = await computeSha256Hex(bytes);
  const chunkSize = BLUEPRINT_LIMITS.FILE_CHUNK_BYTES;
  const chunkCount = Math.ceil(bytes.length / chunkSize);

  if (chunkCount > BLUEPRINT_LIMITS.FILE_CHUNK_COUNT_MAX) {
    throw new Error('File exceeds maximum cloud storage chunk limit.');
  }

  const prefix = uploadKind === 'note-pdf' ? 'pdf' : 'vidf';
  const fileId = generateSafeId(prefix);
  const safeExt = MIME_TO_EXT[mimeType] || (uploadKind === 'note-pdf' ? 'pdf' : 'mp4');
  const fileName =
    (file.name || `study.${safeExt}`).trim().slice(0, BLUEPRINT_LIMITS.FILE_NAME_MAX) ||
    `study.${safeExt}`;

  const docPath = `storedFiles/${fileId}`;
  onProgress?.(5);

  try {
    await setDoc(doc(db, 'storedFiles', fileId), {
      id: fileId,
      fileName,
      mimeType,
      sizeBytes: bytes.length,
      chunkCount,
      visibility,
      archiveState: 'active',
      contentSha256,
      ...(driveBackup?.driveFileId && BLUEPRINT_LIMITS.ID_PATTERN.test(driveBackup.driveFileId)
        ? { driveFileId: driveBackup.driveFileId }
        : {}),
      ...(driveBackup?.driveFolderId && BLUEPRINT_LIMITS.ID_PATTERN.test(driveBackup.driveFolderId)
        ? { driveFolderId: driveBackup.driveFolderId }
        : {}),
      ...(driveBackup?.driveWebViewLink
        ? { driveWebViewLink: driveBackup.driveWebViewLink.slice(0, BLUEPRINT_LIMITS.DRIVE_WEB_VIEW_MAX) }
        : {}),
      ...(noteId && BLUEPRINT_LIMITS.ID_PATTERN.test(noteId) ? { noteId } : {}),
      ownerId: user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }

  let completed = 0;
  const concurrency = 4;
  try {
    for (let start = 0; start < chunkCount; start += concurrency) {
      const indices: number[] = [];
      for (let i = start; i < Math.min(chunkCount, start + concurrency); i++) {
        indices.push(i);
      }
      await Promise.all(
        indices.map(async (index) => {
          const slice = bytes.subarray(
            index * chunkSize,
            Math.min(bytes.length, (index + 1) * chunkSize)
          );
          const dataBase64 = uint8ToBase64(slice);
          await setDoc(doc(db, 'storedFiles', fileId, 'chunks', `c${index}`), {
            index,
            ownerId: user.uid,
            dataBase64,
          });
          completed += 1;
          onProgress?.(Math.min(95, 10 + Math.round((completed / chunkCount) * 85)));
        })
      );
    }
  } catch (error) {
    void deleteStoredFileOnline(fileId);
    handleFirestoreError(error, OperationType.CREATE, `${docPath}/chunks`);
  }

  // Best-effort warm cache to Express /uploads/ so direct URL / video streaming is immediate
  try {
    const idToken = await user.getIdToken();
    const ownerToken = getStoredOwnerToken() || '';
    if (ownerToken) {
      await fetch('/api/uploads', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'X-Owner-Token': ownerToken,
          'X-File-Id': fileId,
          'X-Upload-Kind': uploadKind,
          'Content-Type': mimeType,
        },
        body: file,
      });
    }
  } catch {
    // Non-fatal: Firestore storedFiles already holds the permanent durable copy
  }

  onProgress?.(100);
  return {
    fileId,
    url: `/uploads/${fileId}.${safeExt}`,
    mimeType,
    sizeBytes: bytes.length,
    contentSha256,
  };
}

export async function restoreStoredFileChunksFromBytes(params: {
  fileId: string;
  bytes: Uint8Array;
  user: User;
  driveBackup?: {
    driveFileId: string;
    driveFolderId: string;
    driveWebViewLink: string;
  } | null;
}): Promise<void> {
  const { fileId, bytes, user, driveBackup } = params;
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) {
    throw new Error('Invalid file identifier.');
  }

  const contentSha256 = await computeSha256Hex(bytes);
  const chunkSize = BLUEPRINT_LIMITS.FILE_CHUNK_BYTES;
  const chunkCount = Math.ceil(bytes.length / chunkSize);
  if (chunkCount <= 0 || chunkCount > BLUEPRINT_LIMITS.FILE_CHUNK_COUNT_MAX) {
    throw new Error('File exceeds maximum cloud chunk count.');
  }

  const docPath = `storedFiles/${fileId}`;
  const concurrency = 4;
  for (let start = 0; start < chunkCount; start += concurrency) {
    const indices: number[] = [];
    for (let i = start; i < Math.min(chunkCount, start + concurrency); i++) {
      indices.push(i);
    }
    await Promise.all(
      indices.map(async (index) => {
        const slice = bytes.subarray(
          index * chunkSize,
          Math.min(bytes.length, (index + 1) * chunkSize)
        );
        await setDoc(doc(db, 'storedFiles', fileId, 'chunks', `c${index}`), {
          index,
          ownerId: user.uid,
          dataBase64: uint8ToBase64(slice),
        });
      })
    );
  }

  try {
    await updateDoc(doc(db, 'storedFiles', fileId), {
      chunkCount,
      archiveState: 'active',
      contentSha256,
      ...(driveBackup?.driveFileId && BLUEPRINT_LIMITS.ID_PATTERN.test(driveBackup.driveFileId)
        ? { driveFileId: driveBackup.driveFileId }
        : {}),
      ...(driveBackup?.driveFolderId && BLUEPRINT_LIMITS.ID_PATTERN.test(driveBackup.driveFolderId)
        ? { driveFolderId: driveBackup.driveFolderId }
        : {}),
      ...(driveBackup?.driveWebViewLink
        ? { driveWebViewLink: driveBackup.driveWebViewLink.slice(0, BLUEPRINT_LIMITS.DRIVE_WEB_VIEW_MAX) }
        : {}),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}

export async function linkDriveMetadataToStoredFile(
  fileId: string,
  driveMeta: {
    driveFileId: string;
    driveFolderId: string;
    driveWebViewLink: string;
    contentSha256?: string;
  }
): Promise<void> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) return;
  const payload: Record<string, unknown> = {
    driveFileId: driveMeta.driveFileId,
    driveFolderId: driveMeta.driveFolderId,
    driveWebViewLink: driveMeta.driveWebViewLink.slice(0, BLUEPRINT_LIMITS.DRIVE_WEB_VIEW_MAX),
    updatedAt: serverTimestamp(),
  };
  if (driveMeta.contentSha256 && BLUEPRINT_LIMITS.SHA256_PATTERN.test(driveMeta.contentSha256)) {
    payload.contentSha256 = driveMeta.contentSha256;
  }
  await updateDoc(doc(db, 'storedFiles', fileId), payload);
}

export async function archiveStoredFileChunks(
  fileId: string,
  targetArchiveState: 'drive-only' | 'pc-only',
  user: User
): Promise<void> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) return;
  const path = `storedFiles/${fileId}`;
  const metaSnap = await getDocFromServer(doc(db, 'storedFiles', fileId));
  if (!metaSnap.exists()) return;
  const data = metaSnap.data() as { chunkCount?: unknown; mimeType?: unknown };
  const chunkCount = typeof data.chunkCount === 'number' ? data.chunkCount : 0;

  if (chunkCount > 0 && chunkCount <= BLUEPRINT_LIMITS.FILE_CHUNK_COUNT_MAX) {
    const concurrency = 6;
    for (let start = 0; start < chunkCount; start += concurrency) {
      const batch: Promise<void>[] = [];
      for (let i = start; i < Math.min(chunkCount, start + concurrency); i++) {
        batch.push(
          deleteDoc(doc(db, 'storedFiles', fileId, 'chunks', `c${i}`)).catch(() => undefined)
        );
      }
      await Promise.all(batch);
    }
  }

  try {
    await updateDoc(doc(db, 'storedFiles', fileId), {
      chunkCount: 0,
      archiveState: targetArchiveState,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  // Also evict ephemeral server disk cache if archived to pc-only
  if (targetArchiveState === 'pc-only') {
    const mime = String(data.mimeType || 'application/pdf');
    const ext = MIME_TO_EXT[mime] || 'pdf';
    try {
      const token = await user.getIdToken();
      const ownerToken = getStoredOwnerToken() || '';
      if (ownerToken) {
        await fetch(`/api/uploads/${encodeURIComponent(`${fileId}.${ext}`)}`, {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
            'X-Owner-Token': ownerToken,
          },
        });
      }
    } catch {
      // Ignore server cache deletion error
    }
  }
}

export async function fetchStoredFileBytes(fileId: string): Promise<Uint8Array | null> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) {
    return null;
  }
  const path = `storedFiles/${fileId}`;
  try {
    const metaSnap = await getDocFromServer(doc(db, 'storedFiles', fileId));
    if (!metaSnap.exists()) return null;
    const record = mapStoredFileRecord(metaSnap.id, metaSnap.data() as Record<string, unknown>);

    if (record.chunkCount === 0) {
      if (record.archiveState === 'drive-only' && record.driveFileId) {
        const driveToken = getDriveAccessToken();
        if (driveToken) {
          try {
            return await downloadDriveFileBytes(record.driveFileId, driveToken);
          } catch {
            // Fall through to server Drive proxy
          }
        }
        return null;
      }
      if (record.archiveState === 'pc-only') {
        throw new FileArchivedOnPcError(record.id, record.fileName);
      }
      return null;
    }

    if (record.chunkCount < 0 || record.chunkCount > BLUEPRINT_LIMITS.FILE_CHUNK_COUNT_MAX) {
      return null;
    }

    const decodedChunks: Uint8Array[] = new Array(record.chunkCount);
    const concurrency = 6;
    for (let start = 0; start < record.chunkCount; start += concurrency) {
      const indices: number[] = [];
      for (let i = start; i < Math.min(record.chunkCount, start + concurrency); i++) {
        indices.push(i);
      }
      await Promise.all(
        indices.map(async (index) => {
          const chunkSnap = await getDocFromServer(
            doc(db, 'storedFiles', fileId, 'chunks', `c${index}`)
          );
          if (!chunkSnap.exists()) {
            throw new Error(`Missing chunk ${index}`);
          }
          const b64 = String(chunkSnap.data()?.dataBase64 || '');
          if (!b64) {
            throw new Error(`Empty chunk ${index}`);
          }
          decodedChunks[index] = base64ToUint8(b64);
        })
      );
    }

    const totalLen = decodedChunks.reduce((sum, arr) => sum + arr.length, 0);
    const merged = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of decodedChunks) {
      merged.set(chunk, offset);
      offset += chunk.length;
    }
    return merged;
  } catch (error) {
    if (error instanceof FileArchivedOnPcError) {
      throw error;
    }
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchPdfBytesWithFallback(pdf: PdfAttachment): Promise<Uint8Array> {
  const fileId = pdf.storedFileId || extractStoredFileIdFromUrl(pdf.url);

  if (fileId) {
    try {
      const cloudBytes = await fetchStoredFileBytes(fileId);
      if (cloudBytes && cloudBytes.length > 0) {
        return cloudBytes;
      }
    } catch (err) {
      if (err instanceof FileArchivedOnPcError) {
        throw err;
      }
      // Fall through to server URL / Drive proxy attempt if Firestore read errored
    }
  }

  const resp = await fetch(pdf.resolvedUrl, { credentials: 'include' });
  if (!resp.ok) {
    if (resp.status === 410) {
      throw new FileArchivedOnPcError(fileId, pdf.fileName);
    }
    if (resp.status === 404) {
      throw new FileMissingError(
        'This PDF file is no longer available on the server. Please ask the owner to re-upload or restore this PDF.'
      );
    }
    throw new Error(`Unable to load PDF (HTTP ${resp.status}).`);
  }

  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const body = (await resp.json().catch(() => ({}))) as { archived?: boolean; error?: string };
    if (body.archived) {
      throw new FileArchivedOnPcError(fileId, pdf.fileName, body.error);
    }
    throw new FileMissingError(
      body.error || 'This PDF file is no longer available on the server.'
    );
  }

  const buf = await resp.arrayBuffer();
  if (buf.byteLength === 0) {
    throw new FileMissingError('The PDF file is empty or unavailable.');
  }
  return new Uint8Array(buf);
}

export async function updateStoredFileMetadata(
  fileId: string,
  updates: { visibility?: NoteVisibility; noteId?: string }
): Promise<void> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) return;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.visibility) {
    payload.visibility = updates.visibility;
  }
  if (updates.noteId && BLUEPRINT_LIMITS.ID_PATTERN.test(updates.noteId)) {
    payload.noteId = updates.noteId;
  }
  try {
    await updateDoc(doc(db, 'storedFiles', fileId), payload);
  } catch {
    // Ignore if legacy note without storedFiles doc
  }
}

export async function deleteStoredFileOnline(fileId: string): Promise<void> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(fileId) || fileId.length > BLUEPRINT_LIMITS.ID_MAX) return;
  try {
    const metaSnap = await getDocFromServer(doc(db, 'storedFiles', fileId));
    if (metaSnap.exists()) {
      const chunkCount = Number(metaSnap.data()?.chunkCount || 0);
      if (chunkCount > 0 && chunkCount <= BLUEPRINT_LIMITS.FILE_CHUNK_COUNT_MAX) {
        const concurrency = 6;
        for (let start = 0; start < chunkCount; start += concurrency) {
          const batch: Promise<void>[] = [];
          for (let i = start; i < Math.min(chunkCount, start + concurrency); i++) {
            batch.push(
              deleteDoc(doc(db, 'storedFiles', fileId, 'chunks', `c${i}`)).catch(() => undefined)
            );
          }
          await Promise.all(batch);
        }
      }
      await deleteDoc(doc(db, 'storedFiles', fileId));
    }
  } catch {
    // Best-effort cleanup
  }
}
