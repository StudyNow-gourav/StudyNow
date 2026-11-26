import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  limit,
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
  BLUEPRINT_LIMITS,
  generateSafeId,
  sanitizeTags,
  type AnimatedVideo,
} from '../types';

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function mapVideoDoc(id: string, data: Record<string, unknown>): AnimatedVideo {
  return {
    id,
    title: String(data.title || 'Untitled Animation'),
    description: String(data.description || ''),
    videoUrl: String(data.videoUrl || ''),
    mimeType: String(data.mimeType || 'video/mp4'),
    sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : 0,
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    visibility: data.visibility === 'private' ? 'private' : 'public',
    ownerId: String(data.ownerId || ''),
    ownerName: String(data.ownerName || 'Creator'),
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

export function inferMimeType(file: File): string {
  const raw = (file.type || '').toLowerCase().trim();
  if (
    raw === 'video/mp4' ||
    raw === 'video/webm' ||
    raw === 'video/quicktime' ||
    raw === 'image/gif' ||
    raw === 'image/webp' ||
    raw === 'image/png' ||
    raw === 'image/jpeg' ||
    raw === 'application/pdf' ||
    raw === 'text/plain' ||
    raw === 'text/markdown'
  ) {
    return raw;
  }
  const lowerName = file.name.toLowerCase();
  if (lowerName.endsWith('.mp4')) return 'video/mp4';
  if (lowerName.endsWith('.webm')) return 'video/webm';
  if (lowerName.endsWith('.mov')) return 'video/quicktime';
  if (lowerName.endsWith('.gif')) return 'image/gif';
  if (lowerName.endsWith('.webp')) return 'image/webp';
  if (lowerName.endsWith('.png')) return 'image/png';
  if (lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) return 'image/jpeg';
  if (lowerName.endsWith('.pdf')) return 'application/pdf';
  if (lowerName.endsWith('.md') || lowerName.endsWith('.markdown')) return 'text/markdown';
  if (lowerName.endsWith('.txt') || lowerName.endsWith('.csv') || lowerName.endsWith('.json')) {
    return 'text/plain';
  }
  return raw || 'application/octet-stream';
}

const OWNER_TOKEN_STORAGE_KEY = 'studynow-owner-token';

export function getStoredOwnerToken(): string | null {
  try {
    return sessionStorage.getItem(OWNER_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredOwnerToken(token: string | null): void {
  try {
    if (token) {
      sessionStorage.setItem(OWNER_TOKEN_STORAGE_KEY, token);
    } else {
      sessionStorage.removeItem(OWNER_TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage failures
  }
}

export async function checkOwnerUploadStatus(): Promise<boolean> {
  const token = getStoredOwnerToken();
  if (!token) return false;
  try {
    const resp = await fetch('/api/owner-status', {
      headers: { 'X-Owner-Token': token },
    });
    if (!resp.ok) return false;
    const data = (await resp.json()) as { unlocked?: boolean };
    if (!data.unlocked) {
      setStoredOwnerToken(null);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function unlockOwnerUpload(password: string): Promise<string> {
  const resp = await fetch('/api/owner-unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await resp.json().catch(() => ({}))) as {
    unlocked?: boolean;
    ownerToken?: string;
    error?: string;
  };
  if (!resp.ok || !data.unlocked || !data.ownerToken) {
    throw new Error(data.error || 'Incorrect password.');
  }
  setStoredOwnerToken(data.ownerToken);
  return data.ownerToken;
}

export async function uploadFileToServer(
  file: File,
  user: User,
  uploadKind?: 'note-pdf' | 'video'
): Promise<{ url: string; mimeType: string; sizeBytes: number }> {
  const token = await user.getIdToken();
  const ownerToken = getStoredOwnerToken() || '';
  const mimeType = inferMimeType(file);
  const resp = await fetch('/api/uploads', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Owner-Token': ownerToken,
      'Content-Type': mimeType,
      ...(uploadKind ? { 'X-Upload-Kind': uploadKind } : {}),
    },
    body: file,
  });

  const data = (await resp.json()) as {
    url?: string;
    mimeType?: string;
    sizeBytes?: number;
    error?: string;
  };

  if (!resp.ok || !data.url) {
    throw new Error(data.error || 'Failed to upload file.');
  }

  return {
    url: data.url,
    mimeType: data.mimeType || mimeType,
    sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : file.size,
  };
}

export interface ApkStatus {
  available: boolean;
  downloadUrl: string | null;
  sizeBytes: number | null;
  source: 'file' | 'external' | null;
}

export async function fetchApkStatus(): Promise<ApkStatus> {
  try {
    const resp = await fetch('/api/apk-status', { cache: 'no-store' });
    if (!resp.ok) {
      return { available: false, downloadUrl: null, sizeBytes: null, source: null };
    }
    const data = (await resp.json()) as Partial<ApkStatus>;
    return {
      available: Boolean(data.available && data.downloadUrl),
      downloadUrl: data.downloadUrl || null,
      sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : null,
      source: data.source === 'file' || data.source === 'external' ? data.source : null,
    };
  } catch {
    return { available: false, downloadUrl: null, sizeBytes: null, source: null };
  }
}

export async function uploadAndroidApk(
  file: File,
  user: User
): Promise<{ downloadUrl: string; sizeBytes: number }> {
  if (!file.name.toLowerCase().endsWith('.apk')) {
    throw new Error('Please choose a valid .apk Android package file.');
  }
  const token = await user.getIdToken();
  const ownerToken = getStoredOwnerToken() || '';
  const resp = await fetch('/api/apk-upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Owner-Token': ownerToken,
      'Content-Type': 'application/vnd.android.package-archive',
    },
    body: file,
  });

  const data = (await resp.json().catch(() => ({}))) as {
    uploaded?: boolean;
    downloadUrl?: string;
    sizeBytes?: number;
    error?: string;
  };

  if (!resp.ok || !data.uploaded || !data.downloadUrl) {
    throw new Error(data.error || 'Failed to upload StudyNow.apk.');
  }

  return {
    downloadUrl: data.downloadUrl,
    sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : file.size,
  };
}

export async function deleteAndroidApk(user: User): Promise<void> {
  const token = await user.getIdToken();
  const ownerToken = getStoredOwnerToken() || '';
  const resp = await fetch('/api/apk-upload', {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      'X-Owner-Token': ownerToken,
    },
  });
  if (!resp.ok) {
    const data = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error || 'Could not remove StudyNow.apk.');
  }
}

export async function deleteUploadedFileFromServer(url: string, user: User): Promise<void> {
  if (!url.startsWith('/uploads/')) return;
  const filename = url.slice('/uploads/'.length);
  if (!filename) return;
  try {
    const token = await user.getIdToken();
    const ownerToken = getStoredOwnerToken() || '';
    await fetch(`/api/uploads/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Owner-Token': ownerToken,
      },
    });
  } catch {
    // Best-effort cleanup of local file
  }
}

export function subscribePublicAnimatedVideos(
  onData: (videos: AnimatedVideo[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'animatedVideos';
  const q = query(
    collection(db, 'animatedVideos'),
    where('visibility', '==', 'public'),
    limit(60)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapVideoDoc(d.id, d.data() as Record<string, unknown>))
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

export function subscribeMyAnimatedVideos(
  uid: string,
  onData: (videos: AnimatedVideo[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'animatedVideos';
  const q = query(
    collection(db, 'animatedVideos'),
    where('ownerId', '==', uid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapVideoDoc(d.id, d.data() as Record<string, unknown>))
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

export async function createAnimatedVideoOnline(params: {
  title: string;
  description: string;
  videoUrl: string;
  mimeType: string;
  sizeBytes: number;
  tags: string[];
  visibility: 'private' | 'public';
  user: User;
}): Promise<AnimatedVideo> {
  const id = generateSafeId('vid');
  const title = (params.title.trim() || 'Untitled Animation').slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const description = params.description.trim().slice(0, BLUEPRINT_LIMITS.DESCRIPTION_MAX);
  const videoUrl = params.videoUrl.trim().slice(0, BLUEPRINT_LIMITS.VIDEO_URL_MAX);
  const mimeType = (params.mimeType || 'video/mp4').slice(0, BLUEPRINT_LIMITS.MIME_MAX);
  const sizeBytes = Math.max(0, Math.min(BLUEPRINT_LIMITS.VIDEO_SIZE_MAX, Math.round(params.sizeBytes)));
  const tags = sanitizeTags(params.tags);
  const ownerName = (params.user.displayName || params.user.email?.split('@')[0] || 'Creator')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

  const path = `animatedVideos/${id}`;
  try {
    await setDoc(doc(db, 'animatedVideos', id), {
      id,
      title,
      description,
      videoUrl,
      mimeType,
      sizeBytes,
      tags,
      visibility: params.visibility,
      ownerId: params.user.uid,
      ownerName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date();
    return {
      id,
      title,
      description,
      videoUrl,
      mimeType,
      sizeBytes,
      tags,
      visibility: params.visibility,
      ownerId: params.user.uid,
      ownerName,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateAnimatedVideoVisibilityOnline(
  videoId: string,
  visibility: 'private' | 'public'
): Promise<void> {
  const path = `animatedVideos/${videoId}`;
  try {
    await updateDoc(doc(db, 'animatedVideos', videoId), {
      visibility,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteAnimatedVideoOnline(
  video: AnimatedVideo,
  user: User
): Promise<void> {
  const path = `animatedVideos/${video.id}`;
  try {
    await deleteDoc(doc(db, 'animatedVideos', video.id));
    await deleteUploadedFileFromServer(video.videoUrl, user);
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
