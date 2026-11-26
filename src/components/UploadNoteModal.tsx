import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Cloud, FileText, FileUp, FolderOpen, Plus, Upload, X } from 'lucide-react';
import {
  downloadDriveFileBytes,
  getDriveAccessToken,
  openGoogleDrivePdfPicker,
  setDriveFileAnyoneReadable,
  uploadBlobToGoogleDrive,
  type DriveAccountInfo,
} from '../lib/googleDriveService';
import { isPdfFile } from '../lib/pdfNote';
import {
  CLASS_LEVELS,
  SUBJECT_CATEGORIES,
  toCategoryTag,
} from '../lib/studyCategories';
import { uploadFileToCloud } from '../lib/storedFilesService';
import { BLUEPRINT_LIMITS, sanitizeTags, type NoteVisibility } from '../types';

interface UploadNoteModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  isOnline: boolean;
  availableTags: string[];
  driveAccount?: DriveAccountInfo | null;
  onConnectDrive?: () => Promise<void>;
  onSaveUploadedNote: (payload: {
    title: string;
    content: string;
    description: string;
    tags: string[];
    visibility: NoteVisibility;
    storedFileId?: string;
  }) => Promise<void>;
}

function stripPdfExtension(name: string): string {
  return name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim();
}

export function UploadNoteModal({
  isOpen,
  onClose,
  user,
  isOnline,
  availableTags,
  driveAccount,
  onConnectDrive,
  onSaveUploadedNote,
}: UploadNoteModalProps) {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [pickedDriveFileId, setPickedDriveFileId] = useState<string | null>(null);
  const [importingDrive, setImportingDrive] = useState(false);
  const [saveToDrive, setSaveToDrive] = useState(true);
  const [shareDrivePublic, setShareDrivePublic] = useState(true);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [visibility, setVisibility] = useState<NoteVisibility>('public');
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  function handleFileChosen(file: File, fromDriveId: string | null = null) {
    setErrorMsg(null);
    if (!isPdfFile(file)) {
      setSelectedFile(null);
      setPickedDriveFileId(null);
      setErrorMsg('Only PDF (.pdf) files are supported for uploading notes.');
      return;
    }
    if (file.size > BLUEPRINT_LIMITS.FILE_SIZE_MAX) {
      setSelectedFile(null);
      setPickedDriveFileId(null);
      setErrorMsg('PDF file must be 50 MB or smaller.');
      return;
    }
    setSelectedFile(file);
    setPickedDriveFileId(fromDriveId);
    if (!title.trim()) {
      setTitle(stripPdfExtension(file.name).slice(0, BLUEPRINT_LIMITS.TITLE_MAX) || 'PDF Study Note');
    }
  }

  async function handleImportFromDrive() {
    setErrorMsg(null);
    let token = getDriveAccessToken();
    if (!token && onConnectDrive) {
      try {
        setImportingDrive(true);
        await onConnectDrive();
        token = getDriveAccessToken();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'Could not connect Google Drive.');
        setImportingDrive(false);
        return;
      }
    }
    if (!token) {
      setErrorMsg('Please connect a Google Drive account first.');
      setImportingDrive(false);
      return;
    }

    setImportingDrive(true);
    try {
      const picked = await openGoogleDrivePdfPicker(token);
      if (!picked) {
        setImportingDrive(false);
        return;
      }
      const bytes = await downloadDriveFileBytes(picked.id, token);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const safeName = picked.name.toLowerCase().endsWith('.pdf')
        ? picked.name
        : `${picked.name}.pdf`;
      const file = new File([copy.buffer], safeName, { type: 'application/pdf' });
      handleFileChosen(file, picked.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not import PDF from Google Drive.');
    } finally {
      setImportingDrive(false);
    }
  }

  function addTag(raw: string) {
    if (!raw.trim()) return;
    setTags((prev) => sanitizeTags([...prev, raw]));
    setTagDraft('');
  }

  const activeClass =
    CLASS_LEVELS.find((c) => tags.some((t) => t.toLowerCase() === toCategoryTag(c))) || '';
  const activeSubject =
    SUBJECT_CATEGORIES.find((s) => tags.some((t) => t.toLowerCase() === toCategoryTag(s))) || '';

  function handleSelectClass(nextClass: string) {
    const classTagSet = new Set(CLASS_LEVELS.map((c) => toCategoryTag(c)));
    setTags((prev) => {
      const withoutClass = prev.filter((t) => !classTagSet.has(t.toLowerCase()));
      return nextClass
        ? sanitizeTags([toCategoryTag(nextClass), ...withoutClass])
        : withoutClass;
    });
  }

  function handleSelectSubject(nextSubject: string) {
    const subjectTagSet = new Set(SUBJECT_CATEGORIES.map((s) => toCategoryTag(s)));
    setTags((prev) => {
      const withoutSub = prev.filter((t) => !subjectTagSet.has(t.toLowerCase()));
      return nextSubject
        ? sanitizeTags([toCategoryTag(nextSubject), ...withoutSub])
        : withoutSub;
    });
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !isOnline || submitting) return;

    if (!selectedFile || !isPdfFile(selectedFile)) {
      setErrorMsg('Please select a valid .pdf file to upload.');
      return;
    }

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Please enter a title for your PDF note.');
      return;
    }

    setSubmitting(true);
    setUploadProgress(0);
    setErrorMsg(null);
    try {
      let driveBackup: {
        driveFileId: string;
        driveFolderId: string;
        driveWebViewLink: string;
      } | null = null;

      const driveToken = getDriveAccessToken();
      if (driveToken && driveAccount) {
        if (pickedDriveFileId) {
          if (visibility !== 'private' && shareDrivePublic) {
            await setDriveFileAnyoneReadable(pickedDriveFileId, driveToken).catch(() => undefined);
          }
          driveBackup = {
            driveFileId: pickedDriveFileId,
            driveFolderId: driveAccount.folderId,
            driveWebViewLink: `https://drive.google.com/file/d/${pickedDriveFileId}/view`,
          };
        } else if (saveToDrive) {
          const uploadedDrive = await uploadBlobToGoogleDrive({
            blob: selectedFile,
            fileName: selectedFile.name,
            mimeType: 'application/pdf',
            folderId: driveAccount.folderId,
            accessToken: driveToken,
            makeShareableLink: visibility !== 'private' && shareDrivePublic,
          });
          driveBackup = {
            driveFileId: uploadedDrive.id,
            driveFolderId: uploadedDrive.folderId,
            driveWebViewLink: uploadedDrive.webViewLink,
          };
        }
      }

      const uploaded = await uploadFileToCloud({
        file: selectedFile,
        user,
        visibility,
        uploadKind: 'note-pdf',
        driveBackup,
        onProgress: setUploadProgress,
      });
      const pdfContent = `[PDF: ${selectedFile.name}](${uploaded.url})`;
      const cleanDesc =
        description.trim().slice(0, BLUEPRINT_LIMITS.EXCERPT_MAX) ||
        `PDF Note · ${selectedFile.name}`;

      await onSaveUploadedNote({
        title: cleanTitle.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
        content: pdfContent.slice(0, BLUEPRINT_LIMITS.CONTENT_MAX),
        description: cleanDesc,
        tags: sanitizeTags(tags),
        visibility,
        storedFileId: uploaded.fileId,
      });

      setSelectedFile(null);
      setPickedDriveFileId(null);
      setTitle('');
      setDescription('');
      setTags([]);
      setTagDraft('');
      setVisibility('public');
      setUploadProgress(0);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload PDF note.');
    } finally {
      setSubmitting(false);
    }
  }

  const unusedSuggestions = availableTags
    .filter((c) => !tags.some((t) => t.toLowerCase() === c.toLowerCase()))
    .slice(0, 6);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-zinc-900/45 dark:bg-black/75 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Upload PDF note"
    >
      <div className="w-full max-w-xl bg-white dark:bg-zinc-900 border-t sm:border border-zinc-200 dark:border-zinc-800 rounded-t-2xl sm:rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[92dvh] pb-[env(safe-area-inset-bottom)]">
        <div className="sm:hidden flex justify-center pt-2.5 pb-1">
          <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700" />
        </div>
        <div className="px-5 sm:px-6 py-3.5 sm:py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50 leading-tight">
                Upload PDF Note
              </h2>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                PDF (.pdf) sharing across Android, iOS, Windows, macOS &amp; Web
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload modal"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 sm:p-6 space-y-4 overflow-y-auto">
          {!user ? (
            <div className="p-5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-center text-sm text-zinc-600 dark:text-zinc-400">
              Please sign in using the <strong className="text-zinc-900 dark:text-zinc-100">Sign in</strong> button in the top bar to upload and share PDF notes online.
            </div>
          ) : !isOnline ? (
            <div className="p-5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-center text-sm text-amber-900 dark:text-amber-300">
              An online connection is required to upload PDF notes.
            </div>
          ) : (
            <>
              {/* PDF Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) handleFileChosen(dropped);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                  dragOver
                    ? 'border-blue-500 bg-blue-50/60 dark:bg-blue-950/30'
                    : 'border-zinc-300 dark:border-zinc-700 hover:border-blue-500 bg-[#FAF9F6] dark:bg-zinc-950'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleFileChosen(file);
                  }}
                />
                <FileUp className="w-6 h-6 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
                {selectedFile ? (
                  <div>
                    <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                      {(selectedFile.size / 1024).toFixed(1)} KB · PDF ready
                      {pickedDriveFileId ? ' (from Google Drive)' : ''} · Click to replace
                    </p>
                  </div>
                ) : (
                  <div>
                    <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                      Click or drag a PDF (.pdf) file to upload
                    </p>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                      Only PDF (.pdf) format · Up to 50 MB
                    </p>
                  </div>
                )}
              </div>

              {/* Google Drive Import + Backup Options */}
              <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={importingDrive}
                    onClick={() => void handleImportFromDrive()}
                    className="inline-flex items-center gap-1.5 px-3 min-h-[36px] text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-blue-500 disabled:opacity-50 cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    <span>
                      {importingDrive ? 'Importing from Drive...' : 'Import PDF from Google Drive'}
                    </span>
                  </button>

                  {driveAccount ? (
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
                      <Cloud className="w-3.5 h-3.5" />
                      <span>Drive: {driveAccount.email}</span>
                    </span>
                  ) : onConnectDrive ? (
                    <button
                      type="button"
                      onClick={() => void onConnectDrive()}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Connect Google Drive (15 GB)
                    </button>
                  ) : null}
                </div>

                {driveAccount && !pickedDriveFileId && (
                  <label className="flex items-start gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={saveToDrive}
                      onChange={(e) => setSaveToDrive(e.target.checked)}
                      className="mt-0.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      Also save a backup copy to <strong>StudyNow Library</strong> in Google Drive ({driveAccount.email})
                    </span>
                  </label>
                )}

                {driveAccount && (saveToDrive || pickedDriveFileId) && visibility !== 'private' && (
                  <label className="flex items-start gap-2 text-[11px] text-zinc-500 dark:text-zinc-400 cursor-pointer pl-5">
                    <input
                      type="checkbox"
                      checked={shareDrivePublic}
                      onChange={(e) => setShareDrivePublic(e.target.checked)}
                      className="mt-0.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>
                      Set Drive copy to view-only by link so students can keep reading if Firestore space is offloaded
                    </span>
                  </label>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  PDF Note Title
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g., Class 10 Physics Electricity Notes"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400">
                    Description (Optional)
                  </label>
                  <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 tabular-nums">
                    {description.length}/{BLUEPRINT_LIMITS.EXCERPT_MAX}
                  </span>
                </div>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.EXCERPT_MAX}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Short summary of chapters or topics inside this PDF..."
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600 resize-none"
                />
              </div>

              {/* Class & Subject Category */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Class (Optional)
                  </label>
                  <select
                    value={activeClass}
                    onChange={(e) => handleSelectClass(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
                  >
                    <option value="">All / No Specific Class</option>
                    {CLASS_LEVELS.map((cls) => (
                      <option key={cls} value={cls}>
                        {cls}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Subject Category (Optional)
                  </label>
                  <select
                    value={activeSubject}
                    onChange={(e) => handleSelectSubject(e.target.value)}
                    className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
                  >
                    <option value="">Select category...</option>
                    {SUBJECT_CATEGORIES.map((sub) => (
                      <option key={sub} value={sub}>
                        {sub}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Labels & Visibility */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Labels ({tags.length}/{BLUEPRINT_LIMITS.TAGS_MAX})
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={tagDraft}
                      maxLength={BLUEPRINT_LIMITS.TAG_LEN_MAX}
                      onChange={(e) => setTagDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ',') {
                          e.preventDefault();
                          addTag(tagDraft);
                        }
                      }}
                      placeholder="Add label..."
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
                    />
                    <button
                      type="button"
                      disabled={!tagDraft.trim() || tags.length >= BLUEPRINT_LIMITS.TAGS_MAX}
                      onClick={() => addTag(tagDraft)}
                      className="px-2.5 py-1.5 text-xs font-medium border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-700 dark:text-zinc-200 hover:border-blue-500 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Visibility
                  </label>
                  <select
                    value={visibility}
                    onChange={(e) => setVisibility(e.target.value as NoteVisibility)}
                    className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
                  >
                    <option value="public">Public (Visible to everyone)</option>
                    <option value="unlisted">Unlisted Link</option>
                    <option value="private">Private</option>
                  </select>
                </div>
              </div>

              {(tags.length > 0 || unusedSuggestions.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded-md bg-blue-600 text-white"
                    >
                      #{tag}
                      <button
                        type="button"
                        onClick={() => setTags((prev) => prev.filter((t) => t !== tag))}
                        className="hover:opacity-80 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                  {unusedSuggestions.map((suggested) => (
                    <button
                      key={suggested}
                      type="button"
                      onClick={() => addTag(suggested)}
                      className="font-mono text-[11px] px-2 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-blue-500 cursor-pointer"
                    >
                      +#{suggested}
                    </button>
                  ))}
                </div>
              )}

              {errorMsg && (
                <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                  {errorMsg}
                </div>
              )}

              <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 min-h-[42px] text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || !selectedFile}
                  className="inline-flex items-center gap-1.5 px-4 min-h-[42px] text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>
                    {submitting
                      ? uploadProgress > 0
                        ? `Uploading ${uploadProgress}%...`
                        : 'Publishing...'
                      : visibility === 'public'
                      ? 'Publish Public Note'
                      : 'Save Note'}
                  </span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
