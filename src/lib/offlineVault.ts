import { extractPdfAttachment } from './pdfNote';
import { fetchPdfBytesWithFallback } from './storedFilesService';
import type { Note, OfflineNote } from '../types';

const DB_NAME = 'studynow-offline-vault';
const DB_VERSION = 1;
const STORE_NAME = 'notes';

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not supported in this browser.'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Failed to open offline vault.'));
  });
}

export async function getAllOfflineNotes(): Promise<OfflineNote[]> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();
    req.onsuccess = () => {
      const items = (req.result as OfflineNote[]) || [];
      items.sort((a, b) => b.downloadedAtMs - a.downloadedAtMs);
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error('Failed to read offline notes.'));
    tx.oncomplete = () => db.close();
  });
}

export async function getOfflineNote(id: string): Promise<OfflineNote | null> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(id);
    req.onsuccess = () => resolve((req.result as OfflineNote) || null);
    req.onerror = () => reject(req.error || new Error('Failed to read offline note.'));
    tx.oncomplete = () => db.close();
  });
}

export async function saveNoteOffline(note: Note): Promise<OfflineNote> {
  let pdfBuffer: ArrayBuffer | undefined;
  const pdf = extractPdfAttachment(note.content);
  if (pdf) {
    const pdfBytes = await fetchPdfBytesWithFallback(pdf);
    pdfBuffer = pdfBytes.buffer.slice(
      pdfBytes.byteOffset,
      pdfBytes.byteOffset + pdfBytes.byteLength
    ) as ArrayBuffer;
  }

  const metaSize = new Blob([JSON.stringify(note)]).size;
  const payload: OfflineNote = {
    id: note.id,
    title: note.title,
    content: note.content,
    excerpt: note.excerpt,
    tags: [...note.tags],
    visibility: note.visibility,
    ownerId: note.ownerId,
    ownerName: note.ownerName,
    wordCount: note.wordCount,
    sourceUpdatedAtMs: note.updatedAt.getTime(),
    downloadedAtMs: Date.now(),
    sizeBytes: metaSize + (pdfBuffer ? pdfBuffer.byteLength : 0),
    ...(pdfBuffer ? { pdfBuffer } : {}),
  };

  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(payload);
    req.onsuccess = () => resolve(payload);
    req.onerror = () => reject(req.error || new Error('Failed to save note offline.'));
    tx.oncomplete = () => db.close();
  });
}

export async function removeOfflineNote(id: string): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('Failed to remove offline note.'));
    tx.oncomplete = () => db.close();
  });
}

export async function clearOfflineVault(): Promise<void> {
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error('Failed to clear offline vault.'));
    tx.oncomplete = () => db.close();
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
