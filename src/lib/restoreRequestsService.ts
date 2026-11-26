import type { User } from 'firebase/auth';
import {
  collection,
  doc,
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
  type RestoreRequestRecord,
} from '../types';

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function mapRestoreRequest(id: string, data: Record<string, unknown>): RestoreRequestRecord {
  return {
    id,
    targetType: data.targetType === 'video' ? 'video' : 'note',
    targetId: String(data.targetId || ''),
    storedFileId: typeof data.storedFileId === 'string' ? data.storedFileId : undefined,
    fileName: String(data.fileName || 'study-file'),
    title: String(data.title || 'Archived Item'),
    ownerId: String(data.ownerId || ''),
    requesterId: String(data.requesterId || ''),
    requesterName: String(data.requesterName || 'Student'),
    status: data.status === 'fulfilled' ? 'fulfilled' : 'pending',
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

export async function createRestoreRequest(params: {
  targetType: 'note' | 'video';
  targetId: string;
  storedFileId?: string | null;
  fileName: string;
  title: string;
  ownerId: string;
  user: User;
}): Promise<RestoreRequestRecord> {
  const id = generateSafeId('req');
  const requesterName = (params.user.displayName || params.user.email?.split('@')[0] || 'Student')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const fileName = (params.fileName || 'study-file').trim().slice(0, BLUEPRINT_LIMITS.FILE_NAME_MAX);
  const title = (params.title || 'Archived Study File').trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const docPath = `restoreRequests/${id}`;

  try {
    await setDoc(doc(db, 'restoreRequests', id), {
      id,
      targetType: params.targetType,
      targetId: params.targetId,
      ...(params.storedFileId && BLUEPRINT_LIMITS.ID_PATTERN.test(params.storedFileId)
        ? { storedFileId: params.storedFileId }
        : {}),
      fileName,
      title,
      ownerId: params.ownerId,
      requesterId: params.user.uid,
      requesterName,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date();
    return {
      id,
      targetType: params.targetType,
      targetId: params.targetId,
      storedFileId: params.storedFileId || undefined,
      fileName,
      title,
      ownerId: params.ownerId,
      requesterId: params.user.uid,
      requesterName,
      status: 'pending',
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}

export function subscribeIncomingRestoreRequests(
  ownerId: string,
  onData: (requests: RestoreRequestRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'restoreRequests';
  const q = query(collection(db, 'restoreRequests'), where('ownerId', '==', ownerId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapRestoreRequest(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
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

export function subscribeOutgoingRestoreRequests(
  requesterId: string,
  onData: (requests: RestoreRequestRecord[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'restoreRequests';
  const q = query(collection(db, 'restoreRequests'), where('requesterId', '==', requesterId));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapRestoreRequest(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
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

export async function markRestoreRequestFulfilled(requestId: string): Promise<void> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(requestId)) return;
  const path = `restoreRequests/${requestId}`;
  try {
    await updateDoc(doc(db, 'restoreRequests', requestId), {
      status: 'fulfilled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
