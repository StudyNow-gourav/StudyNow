export type NoteVisibility = 'private' | 'unlisted' | 'public';
export type CollaboratorRole = 'viewer' | 'editor';
export type InviteStatus = 'pending' | 'accepted' | 'revoked';
export type WorkspaceTab =
  | 'my-notes'
  | 'animated-videos'
  | 'shared'
  | 'explore'
  | 'offline-vault';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  createdAt: Date;
}

export interface Note {
  id: string;
  title: string;
  content: string;
  excerpt: string;
  tags: string[];
  visibility: NoteVisibility;
  ownerId: string;
  ownerName: string;
  wordCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface NoteMember {
  uid: string;
  ownerId: string;
  displayName: string;
  role: CollaboratorRole;
  inviteId: string;
  addedAt: Date;
}

export interface NoteInvite {
  id: string;
  noteId: string;
  noteTitle: string;
  ownerId: string;
  ownerName: string;
  recipientEmail: string;
  role: CollaboratorRole;
  status: InviteStatus;
  createdAt: Date;
  updatedAt: Date;
}

export interface OfflineNote {
  id: string;
  title: string;
  content: string;
  excerpt: string;
  tags: string[];
  visibility: NoteVisibility;
  ownerId: string;
  ownerName: string;
  wordCount: number;
  sourceUpdatedAtMs: number;
  downloadedAtMs: number;
  sizeBytes: number;
  pdfBuffer?: ArrayBuffer;
}

export interface AnimatedVideo {
  id: string;
  title: string;
  description: string;
  videoUrl: string;
  mimeType: string;
  sizeBytes: number;
  tags: string[];
  visibility: 'private' | 'public';
  ownerId: string;
  ownerName: string;
  createdAt: Date;
  updatedAt: Date;
}

export type ArchiveState = 'active' | 'drive-only' | 'pc-only';

export interface StoredFileRecord {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  visibility: NoteVisibility;
  archiveState: ArchiveState;
  driveFileId?: string;
  driveFolderId?: string;
  driveWebViewLink?: string;
  contentSha256?: string;
  noteId?: string;
  ownerId: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface RestoreRequestRecord {
  id: string;
  targetType: 'note' | 'video';
  targetId: string;
  storedFileId?: string;
  fileName: string;
  title: string;
  ownerId: string;
  requesterId: string;
  requesterName: string;
  status: 'pending' | 'fulfilled';
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Volumetric & structural boundaries synchronized verbatim with firebase-blueprint.json
 * and firestore.rules.
 */
export const BLUEPRINT_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  SHA256_PATTERN: /^[a-f0-9]{64}$/,
  ID_MAX: 128,
  DISPLAY_NAME_MAX: 80,
  EMAIL_MAX: 160,
  PHOTO_URL_MAX: 500,
  TITLE_MIN: 1,
  TITLE_MAX: 160,
  CONTENT_MAX: 100000,
  DESCRIPTION_MAX: 2000,
  VIDEO_URL_MAX: 500,
  MIME_MAX: 80,
  VIDEO_SIZE_MAX: 104857600,
  EXCERPT_MAX: 280,
  TAGS_MAX: 6,
  TAG_LEN_MAX: 32,
  WORD_COUNT_MAX: 50000,
  FILE_NAME_MAX: 160,
  FILE_SIZE_MAX: 52428800,
  FILE_CHUNK_BYTES: 512000,
  FILE_CHUNK_COUNT_MAX: 120,
  DRIVE_WEB_VIEW_MAX: 500,
} as const;

export function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return Math.min(BLUEPRINT_LIMITS.WORD_COUNT_MAX, trimmed.split(/\s+/).length);
}

export function buildExcerpt(content: string): string {
  const plain = content
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~>-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (plain.length <= BLUEPRINT_LIMITS.EXCERPT_MAX) return plain;
  return plain.slice(0, BLUEPRINT_LIMITS.EXCERPT_MAX - 1).trimEnd() + '…';
}

export function sanitizeTags(rawTags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const clean = raw
      .trim()
      .replace(/^#+/, '')
      .trim()
      .slice(0, BLUEPRINT_LIMITS.TAG_LEN_MAX);
    if (!clean || seen.has(clean.toLowerCase())) continue;
    seen.add(clean.toLowerCase());
    out.push(clean);
    if (out.length >= BLUEPRINT_LIMITS.TAGS_MAX) break;
  }
  return out;
}

export interface TagSummary {
  tag: string;
  count: number;
}

export function collectUniqueTags(
  items: { tags: string[] }[],
  extraTags: string[] = []
): TagSummary[] {
  const map = new Map<string, { tag: string; count: number }>();

  for (const item of items) {
    const seenInItem = new Set<string>();
    for (const raw of item.tags) {
      const clean = raw.trim().replace(/^#+/, '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seenInItem.has(key)) continue;
      seenInItem.add(key);
      const existing = map.get(key);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(key, { tag: clean, count: 1 });
      }
    }
  }

  for (const raw of extraTags) {
    const clean = raw.trim().replace(/^#+/, '').trim().slice(0, BLUEPRINT_LIMITS.TAG_LEN_MAX);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!map.has(key)) {
      map.set(key, { tag: clean, count: 0 });
    }
  }

  return Array.from(map.values()).sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    return a.tag.localeCompare(b.tag);
  });
}

export function generateSafeId(prefix = 'note'): string {
  const random =
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 14) + Date.now().toString(36);
  return `${prefix}_${random}`.slice(0, BLUEPRINT_LIMITS.ID_MAX);
}
