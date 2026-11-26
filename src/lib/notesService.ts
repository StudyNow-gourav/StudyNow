import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  BLUEPRINT_LIMITS,
  buildExcerpt,
  countWords,
  generateSafeId,
  sanitizeTags,
  type CollaboratorRole,
  type Note,
  type NoteInvite,
  type NoteMember,
  type NoteVisibility,
} from '../types';

function toDate(value: unknown): Date {
  if (value instanceof Timestamp) return value.toDate();
  if (value instanceof Date) return value;
  return new Date();
}

function mapNoteDoc(id: string, data: Record<string, unknown>): Note {
  return {
    id,
    title: String(data.title || 'Untitled Note'),
    content: String(data.content || ''),
    excerpt: String(data.excerpt || ''),
    tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
    visibility: (data.visibility as NoteVisibility) || 'private',
    ownerId: String(data.ownerId || ''),
    ownerName: String(data.ownerName || 'Author'),
    wordCount: typeof data.wordCount === 'number' ? data.wordCount : 0,
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

function mapInviteDoc(id: string, data: Record<string, unknown>): NoteInvite {
  return {
    id,
    noteId: String(data.noteId || ''),
    noteTitle: String(data.noteTitle || 'Untitled Note'),
    ownerId: String(data.ownerId || ''),
    ownerName: String(data.ownerName || 'Author'),
    recipientEmail: String(data.recipientEmail || ''),
    role: (data.role as CollaboratorRole) || 'viewer',
    status: (data.status as NoteInvite['status']) || 'pending',
    createdAt: toDate(data.createdAt),
    updatedAt: toDate(data.updatedAt),
  };
}

function mapMemberDoc(id: string, data: Record<string, unknown>): NoteMember {
  return {
    uid: String(data.uid || id),
    ownerId: String(data.ownerId || ''),
    displayName: String(data.displayName || 'Collaborator'),
    role: (data.role as CollaboratorRole) || 'viewer',
    inviteId: String(data.inviteId || ''),
    addedAt: toDate(data.addedAt),
  };
}

export async function syncUserProfile(user: User): Promise<void> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  const displayName = (user.displayName || user.email?.split('@')[0] || 'StudyNow Writer')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const email = (user.email || '').trim().toLowerCase().slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
  const photoURL = (user.photoURL || '').trim().slice(0, BLUEPRINT_LIMITS.PHOTO_URL_MAX);

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      await setDoc(ref, {
        uid: user.uid,
        displayName,
        email,
        ...(photoURL ? { photoURL } : {}),
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        displayName,
        ...(photoURL ? { photoURL } : {}),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export function subscribeMyNotes(
  uid: string,
  onData: (notes: Note[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'notes';
  const q = query(collection(db, 'notes'), where('ownerId', '==', uid), limit(100));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapNoteDoc(d.id, d.data() as Record<string, unknown>))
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

export function subscribePublicNotes(
  onData: (notes: Note[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'notes';
  const q = query(collection(db, 'notes'), where('visibility', '==', 'public'), limit(250));
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapNoteDoc(d.id, d.data() as Record<string, unknown>))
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

export function subscribeIncomingInvites(
  email: string,
  onData: (invites: NoteInvite[]) => void,
  onError: (err: Error) => void
): () => void {
  const normalized = email.trim().toLowerCase();
  const path = 'noteInvites';
  const q = query(
    collection(db, 'noteInvites'),
    where('recipientEmail', '==', normalized),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapInviteDoc(d.id, d.data() as Record<string, unknown>))
        .filter((inv) => inv.status !== 'revoked')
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

export function subscribeNoteInvitesForNote(
  noteId: string,
  ownerId: string,
  onData: (invites: NoteInvite[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = 'noteInvites';
  const q = query(
    collection(db, 'noteInvites'),
    where('ownerId', '==', ownerId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs
        .map((d) => mapInviteDoc(d.id, d.data() as Record<string, unknown>))
        .filter((inv) => inv.noteId === noteId && inv.status !== 'revoked')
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

export function subscribeNoteMembers(
  noteId: string,
  ownerId: string,
  onData: (members: NoteMember[]) => void,
  onError: (err: Error) => void
): () => void {
  const path = `notes/${noteId}/members`;
  const q = query(
    collection(db, 'notes', noteId, 'members'),
    where('ownerId', '==', ownerId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const list = snapshot.docs.map((d) => mapMemberDoc(d.id, d.data() as Record<string, unknown>));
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

export async function fetchNoteOnline(noteId: string): Promise<Note | null> {
  if (!BLUEPRINT_LIMITS.ID_PATTERN.test(noteId) || noteId.length > BLUEPRINT_LIMITS.ID_MAX) {
    return null;
  }
  const path = `notes/${noteId}`;
  try {
    const snap = await getDocFromServer(doc(db, 'notes', noteId));
    if (!snap.exists()) return null;
    return mapNoteDoc(snap.id, snap.data() as Record<string, unknown>);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function fetchMyMemberRole(noteId: string, uid: string): Promise<CollaboratorRole | null> {
  const path = `notes/${noteId}/members/${uid}`;
  try {
    const snap = await getDocFromServer(doc(db, 'notes', noteId, 'members', uid));
    if (!snap.exists()) return null;
    const role = snap.data()?.role;
    return role === 'editor' || role === 'viewer' ? role : null;
  } catch {
    return null;
  }
}

export async function createNoteOnline(params: {
  title: string;
  content: string;
  description?: string;
  tags: string[];
  visibility: NoteVisibility;
  user: User;
}): Promise<Note> {
  const id = generateSafeId('note');
  const title = (params.title.trim() || 'Untitled Note').slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const content = params.content.slice(0, BLUEPRINT_LIMITS.CONTENT_MAX);
  const customDesc = (params.description || '').trim();
  const excerpt = customDesc
    ? customDesc.slice(0, BLUEPRINT_LIMITS.EXCERPT_MAX)
    : buildExcerpt(content);
  const tags = sanitizeTags(params.tags);
  const ownerName = (params.user.displayName || params.user.email?.split('@')[0] || 'Author')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const wordCount = countWords(content);

  const path = `notes/${id}`;
  try {
    await setDoc(doc(db, 'notes', id), {
      id,
      title,
      content,
      excerpt,
      tags,
      visibility: params.visibility,
      ownerId: params.user.uid,
      ownerName,
      wordCount,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date();
    return {
      id,
      title,
      content,
      excerpt,
      tags,
      visibility: params.visibility,
      ownerId: params.user.uid,
      ownerName,
      wordCount,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateNoteOnline(params: {
  noteId: string;
  title: string;
  content: string;
  description?: string;
  tags: string[];
  visibility?: NoteVisibility;
  isOwner: boolean;
  ownerName?: string;
}): Promise<void> {
  const title = (params.title.trim() || 'Untitled Note').slice(0, BLUEPRINT_LIMITS.TITLE_MAX);
  const content = params.content.slice(0, BLUEPRINT_LIMITS.CONTENT_MAX);
  const customDesc = (params.description || '').trim();
  const excerpt = customDesc
    ? customDesc.slice(0, BLUEPRINT_LIMITS.EXCERPT_MAX)
    : buildExcerpt(content);
  const tags = sanitizeTags(params.tags);
  const wordCount = countWords(content);

  const path = `notes/${params.noteId}`;
  const payload: Record<string, unknown> = {
    title,
    content,
    excerpt,
    tags,
    wordCount,
    updatedAt: serverTimestamp(),
  };

  if (params.isOwner) {
    if (params.visibility) {
      payload.visibility = params.visibility;
    }
    if (params.ownerName) {
      payload.ownerName = params.ownerName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    }
  }

  try {
    await updateDoc(doc(db, 'notes', params.noteId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateNoteVisibilityOnline(
  noteId: string,
  visibility: NoteVisibility
): Promise<void> {
  const path = `notes/${noteId}`;
  try {
    await updateDoc(doc(db, 'notes', noteId), {
      visibility,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteNoteOnline(noteId: string): Promise<void> {
  const path = `notes/${noteId}`;
  try {
    await deleteDoc(doc(db, 'notes', noteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createInviteOnline(params: {
  note: Note;
  recipientEmail: string;
  role: CollaboratorRole;
  user: User;
}): Promise<string> {
  const id = generateSafeId('inv');
  const recipientEmail = params.recipientEmail
    .trim()
    .toLowerCase()
    .slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
  const ownerName = (params.user.displayName || params.user.email?.split('@')[0] || 'Author')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const noteTitle = params.note.title.trim().slice(0, BLUEPRINT_LIMITS.TITLE_MAX) || 'Untitled Note';

  const path = `noteInvites/${id}`;
  try {
    await setDoc(doc(db, 'noteInvites', id), {
      id,
      noteId: params.note.id,
      noteTitle,
      ownerId: params.user.uid,
      ownerName,
      recipientEmail,
      role: params.role,
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function acceptInviteOnline(invite: NoteInvite, user: User): Promise<void> {
  const batch = writeBatch(db);
  const memberRef = doc(db, 'notes', invite.noteId, 'members', user.uid);
  const inviteRef = doc(db, 'noteInvites', invite.id);
  const displayName = (user.displayName || user.email?.split('@')[0] || 'Collaborator')
    .trim()
    .slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);

  batch.set(memberRef, {
    uid: user.uid,
    ownerId: invite.ownerId,
    displayName,
    role: invite.role,
    inviteId: invite.id,
    addedAt: serverTimestamp(),
  });

  batch.update(inviteRef, {
    status: 'accepted',
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `noteInvites/${invite.id}`);
  }
}

export async function revokeInviteOnline(inviteId: string, noteId: string, memberUid?: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'noteInvites', inviteId), {
      status: 'revoked',
      updatedAt: serverTimestamp(),
    });
    if (memberUid) {
      batch.delete(doc(db, 'notes', noteId, 'members', memberUid));
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `noteInvites/${inviteId}`);
  }
}

export async function removeMemberOnline(noteId: string, memberUid: string, inviteId?: string): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'notes', noteId, 'members', memberUid));
    if (inviteId) {
      batch.update(doc(db, 'noteInvites', inviteId), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `notes/${noteId}/members/${memberUid}`);
  }
}

export async function updateMemberRoleOnline(
  noteId: string,
  memberUid: string,
  role: CollaboratorRole
): Promise<void> {
  const path = `notes/${noteId}/members/${memberUid}`;
  try {
    await updateDoc(doc(db, 'notes', noteId, 'members', memberUid), {
      role,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateNoteTagsOnline(noteId: string, tags: string[]): Promise<Note['tags']> {
  const nextTags = sanitizeTags(tags);
  const path = `notes/${noteId}`;
  try {
    await updateDoc(doc(db, 'notes', noteId), {
      tags: nextTags,
      updatedAt: serverTimestamp(),
    });
    return nextTags;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameTagAcrossNotesOnline(
  notes: Note[],
  oldTag: string,
  newTag: string
): Promise<Note[]> {
  const oldKey = oldTag.trim().replace(/^#+/, '').toLowerCase();
  const cleanNew = newTag.trim().replace(/^#+/, '').trim().slice(0, BLUEPRINT_LIMITS.TAG_LEN_MAX);
  if (!oldKey || !cleanNew) return [];

  const updatedNotes: Note[] = [];
  const batch = writeBatch(db);
  let writeCount = 0;

  for (const note of notes) {
    const hasOld = note.tags.some((t) => t.toLowerCase() === oldKey);
    if (!hasOld) continue;

    const mapped = note.tags.map((t) => (t.toLowerCase() === oldKey ? cleanNew : t));
    const nextTags = sanitizeTags(mapped);
    batch.update(doc(db, 'notes', note.id), {
      tags: nextTags,
      updatedAt: serverTimestamp(),
    });
    updatedNotes.push({ ...note, tags: nextTags, updatedAt: new Date() });
    writeCount += 1;
  }

  if (writeCount === 0) return [];

  try {
    await batch.commit();
    return updatedNotes;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'notes');
  }
}

export async function deleteTagAcrossNotesOnline(
  notes: Note[],
  targetTag: string
): Promise<Note[]> {
  const targetKey = targetTag.trim().replace(/^#+/, '').toLowerCase();
  if (!targetKey) return [];

  const updatedNotes: Note[] = [];
  const batch = writeBatch(db);
  let writeCount = 0;

  for (const note of notes) {
    const hasTarget = note.tags.some((t) => t.toLowerCase() === targetKey);
    if (!hasTarget) continue;

    const nextTags = sanitizeTags(note.tags.filter((t) => t.toLowerCase() !== targetKey));
    batch.update(doc(db, 'notes', note.id), {
      tags: nextTags,
      updatedAt: serverTimestamp(),
    });
    updatedNotes.push({ ...note, tags: nextTags, updatedAt: new Date() });
    writeCount += 1;
  }

  if (writeCount === 0) return [];

  try {
    await batch.commit();
    return updatedNotes;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'notes');
  }
}
