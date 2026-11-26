import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  ArrowLeft,
  Bold,
  Check,
  Code,
  Download,
  Eye,
  FileDown,
  FileText,
  Heading1,
  Heading2,
  Italic,
  Link as LinkIcon,
  List,
  MessageSquareText,
  PenLine,
  Plus,
  Quote,
  Share2,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { PdfPreviewViewer } from './PdfPreviewViewer';
import { extractPdfAttachment, type PdfAttachment } from '../lib/pdfNote';
import {
  CLASS_LEVELS,
  SUBJECT_CATEGORIES,
  toCategoryTag,
} from '../lib/studyCategories';
import {
  BLUEPRINT_LIMITS,
  countWords,
  sanitizeTags,
  type CollaboratorRole,
  type Note,
  type NoteVisibility,
} from '../types';

interface NoteWorkspaceProps {
  note: Note | null; // null when composing a brand new note
  user: User | null;
  memberRole: CollaboratorRole | null;
  isOnline: boolean;
  isOfflineSaved: boolean;
  offlinePdfBuffer?: ArrayBuffer | null;
  isStaleOffline?: boolean;
  isOfflineCopyView?: boolean;
  restoreRequestStatus?: 'pending' | 'fulfilled' | null;
  onRequestRestore?: (note: Note, pdf: PdfAttachment) => Promise<void>;
  onSignIn?: () => void;
  onBack: () => void;
  onSaveOnline: (payload: {
    title: string;
    content: string;
    tags: string[];
    visibility: NoteVisibility;
  }) => Promise<void>;
  onDeleteOnline?: () => Promise<void>;
  onOpenShare?: () => void;
  onToggleOffline: () => Promise<void>;
  onOpenAssistant?: () => void;
  availableTags?: string[];
}

export function NoteWorkspace({
  note,
  user,
  memberRole,
  isOnline,
  isOfflineSaved,
  offlinePdfBuffer,
  isStaleOffline,
  isOfflineCopyView,
  restoreRequestStatus = null,
  onRequestRestore,
  onSignIn,
  onBack,
  onSaveOnline,
  onDeleteOnline,
  onOpenShare,
  onToggleOffline,
  onOpenAssistant,
  availableTags = [],
}: NoteWorkspaceProps) {
  const isNew = note === null;
  const isOwner = isNew || (Boolean(user) && note.ownerId === user?.uid);
  const canEdit =
    isOnline &&
    !isOfflineCopyView &&
    Boolean(user) &&
    (isOwner || memberRole === 'editor');

  const [mode, setMode] = useState<'write' | 'split' | 'preview'>(
    isNew ? 'write' : canEdit ? 'split' : 'preview'
  );
  const [title, setTitle] = useState(note?.title || '');
  const [content, setContent] = useState(note?.content || '');
  const [visibility, setVisibility] = useState<NoteVisibility>(
    note?.visibility || 'unlisted'
  );
  const [tagInput, setTagInput] = useState('');
  const [tags, setTags] = useState<string[]>(note?.tags || []);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pdfShareNotice, setPdfShareNotice] = useState(false);
  const [togglingOffline, setTogglingOffline] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pdfAttachment = useMemo(() => extractPdfAttachment(content), [content]);
  const isPdfNote = Boolean(pdfAttachment);

  useEffect(() => {
    setTitle(note?.title || '');
    setContent(note?.content || '');
    setVisibility(note?.visibility || 'unlisted');
    setTags(note?.tags || []);
    setSaveNotice(null);
    setErrorMsg(null);
    setConfirmDelete(false);
    setPdfShareNotice(false);
  }, [note?.id]);

  const wordCount = useMemo(() => countWords(content), [content]);
  const readMins = Math.max(1, Math.ceil(wordCount / 200));

  async function handleSharePdfLink() {
    if (!pdfAttachment) return;
    const shareUrl = note
      ? `${window.location.origin}${window.location.pathname}?note=${encodeURIComponent(note.id)}`
      : pdfAttachment.resolvedUrl;
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: title || pdfAttachment.fileName,
          text: note?.excerpt || 'StudyNow PDF Note',
          url: shareUrl,
        });
        return;
      } catch {
        // Fallback to clipboard if dismissed or unsupported
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setPdfShareNotice(true);
      setTimeout(() => setPdfShareNotice(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  }

  async function handleToggleOfflineClick() {
    if (togglingOffline) return;
    setTogglingOffline(true);
    setErrorMsg(null);
    try {
      await onToggleOffline();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update Offline Vault.');
    } finally {
      setTogglingOffline(false);
    }
  }

  const isDirty = isNew
    ? title.trim().length > 0 || content.trim().length > 0
    : title !== note.title ||
      content !== note.content ||
      visibility !== note.visibility ||
      JSON.stringify(tags) !== JSON.stringify(note.tags);

  function insertMarkdown(before: string, after = '', placeholder = '') {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    const selected = content.slice(start, end) || placeholder;
    const next = content.slice(0, start) + before + selected + after + content.slice(end);
    setContent(next.slice(0, BLUEPRINT_LIMITS.CONTENT_MAX));
    requestAnimationFrame(() => {
      el.focus();
      const cursorPos = start + before.length + selected.length + after.length;
      el.setSelectionRange(cursorPos, cursorPos);
    });
  }

  function commitTagValue(raw: string) {
    if (!raw.trim()) return;
    const next = sanitizeTags([...tags, raw]);
    setTags(next);
    setTagInput('');
  }

  function handleAddTag(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key !== 'Enter' && e.key !== ',') return;
    e.preventDefault();
    commitTagValue(tagInput);
  }

  function handleRemoveTag(target: string) {
    setTags((prev) => prev.filter((t) => t !== target));
  }

  const unusedSuggestions = useMemo(
    () =>
      availableTags.filter(
        (candidate) => !tags.some((t) => t.toLowerCase() === candidate.toLowerCase())
      ),
    [availableTags, tags]
  );

  async function handleSave() {
    if (!canEdit || saving) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Please enter a note title before saving.');
      return;
    }
    setSaving(true);
    setErrorMsg(null);
    setSaveNotice(null);
    try {
      await onSaveOnline({
        title: cleanTitle.slice(0, BLUEPRINT_LIMITS.TITLE_MAX),
        content: content.slice(0, BLUEPRINT_LIMITS.CONTENT_MAX),
        tags: sanitizeTags(tags),
        visibility,
      });
      setSaveNotice('Saved online');
      setTimeout(() => setSaveNotice(null), 2500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save note online.');
    } finally {
      setSaving(false);
    }
  }

  function handleExportMarkdown() {
    const slug = (title || 'untitled-note')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const blob = new Blob([`# ${title || 'Untitled Note'}\n\n${content}`], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug || 'note'}.md`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-4 sm:pb-5 border-b border-zinc-200 dark:border-zinc-800 mb-5 sm:mb-6">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-sm font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back</span>
        </button>

        <div className="flex flex-wrap items-center gap-2.5">
          {canEdit && !isPdfNote && (
            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg mr-1">
              <button
                type="button"
                onClick={() => setMode('write')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'write'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <PenLine className="w-3.5 h-3.5" />
                <span>Write</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('split')}
                className={`hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'split'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <span>Split</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('preview')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  mode === 'preview'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Preview</span>
              </button>
            </div>
          )}

          {!isNew && (
            <button
              type="button"
              onClick={handleToggleOfflineClick}
              disabled={togglingOffline || (!isOnline && !isOfflineSaved)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                isOfflineSaved
                  ? isStaleOffline
                    ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-950'
                    : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950'
                  : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 hover:border-zinc-300 dark:hover:border-zinc-600'
              }`}
            >
              {isOfflineSaved && !togglingOffline ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {isStaleOffline
                      ? 'Update Offline Copy'
                      : isOfflineCopyView
                      ? 'Remove Offline Copy'
                      : 'Saved Offline'}
                  </span>
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  <span>{togglingOffline ? 'Saving to Vault...' : 'Save Offline'}</span>
                </>
              )}
            </button>
          )}

          {!pdfAttachment && (
            <button
              type="button"
              onClick={handleExportMarkdown}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 rounded-lg hover:border-zinc-300 dark:hover:border-zinc-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Export .md</span>
            </button>
          )}

          {onOpenAssistant && (
            <button
              type="button"
              onClick={onOpenAssistant}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-blue-200 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 rounded-lg hover:bg-blue-100/70 dark:hover:bg-blue-950 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <MessageSquareText className="w-3.5 h-3.5" />
              <span>StudyTutor Ai</span>
            </button>
          )}

          {!isNew && isOwner && isOnline && onOpenShare && (
            <button
              type="button"
              onClick={onOpenShare}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 rounded-lg hover:border-zinc-300 dark:hover:border-zinc-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              onClick={handleSave}
              disabled={saving || (!isDirty && !isNew)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-zinc-300 dark:disabled:bg-zinc-800 disabled:text-zinc-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>
                {saving
                  ? 'Saving...'
                  : saveNotice
                  ? saveNotice
                  : isNew
                  ? 'Publish Online'
                  : 'Save Changes'}
              </span>
            </button>
          )}

          {!isNew && isOwner && isOnline && onDeleteOnline && (
            confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onDeleteOnline}
                  className="px-3 py-2 text-xs font-medium text-white bg-red-600 rounded-lg hover:bg-red-700 cursor-pointer"
                >
                  Delete Permanently
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="px-2.5 py-2 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label="Delete note"
                className="p-2 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 rounded-lg transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )
          )}
        </div>
      </div>

      {errorMsg && (
        <div className="mb-5 px-4 py-3 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 rounded-lg text-sm text-red-800 dark:text-red-300">
          {errorMsg}
        </div>
      )}

      {isOfflineCopyView && (
        <div className="mb-5 px-4 py-3 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 rounded-lg text-xs text-amber-900 dark:text-amber-300 flex flex-wrap items-center justify-between gap-2">
          <span>
            Viewing pre-downloaded offline snapshot. Editing and online link sharing require an active connection.
          </span>
        </div>
      )}

      {/* Main Sheet */}
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 sm:p-10">
        {/* Metadata Strip (Zero Pills) */}
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 text-xs text-zinc-500 dark:text-zinc-400 mb-5 sm:mb-6 pb-4 border-b border-zinc-100 dark:border-zinc-800 tabular-nums">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{isNew ? 'New Online Note' : `By ${note.ownerName}`}</span>
            <span aria-hidden="true">·</span>
            {isPdfNote ? (
              <span className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400">
                <FileText className="w-3.5 h-3.5" />
                <span>PDF Document</span>
              </span>
            ) : (
              <>
                <span>{wordCount.toLocaleString()} words</span>
                <span aria-hidden="true">·</span>
                <span>{readMins} min read</span>
              </>
            )}
            {!isNew && (
              <>
                <span aria-hidden="true">·</span>
                <span>Updated {note.updatedAt.toLocaleDateString()}</span>
              </>
            )}
          </div>

          {canEdit && isOwner && (
            <label className="inline-flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400">
              <span>Visibility:</span>
              <select
                value={visibility}
                onChange={(e) => setVisibility(e.target.value as NoteVisibility)}
                className="px-2 py-1 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-700 rounded-md text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
              >
                <option value="private">Private</option>
                <option value="unlisted">Unlisted Link</option>
                <option value="public">Public Explore</option>
              </select>
            </label>
          )}
        </div>

        {/* Title */}
        {canEdit && mode !== 'preview' ? (
          <input
            type="text"
            value={title}
            maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Note title..."
            className="w-full font-display text-2xl sm:text-4xl font-semibold text-zinc-900 dark:text-zinc-50 bg-transparent placeholder:text-zinc-300 dark:placeholder:text-zinc-600 focus:outline-none mb-4"
          />
        ) : (
          <h1 className="font-display text-2xl sm:text-4xl font-semibold text-zinc-900 dark:text-zinc-50 leading-tight text-balance mb-4">
            {title || 'Untitled Note'}
          </h1>
        )}

        {/* Tags / Custom Labels */}
        <div className="mb-6 space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400 mr-1">
              <Tag className="w-3.5 h-3.5" />
              <span>Labels</span>
              {canEdit && mode !== 'preview' && (
                <span className="font-mono text-[11px] text-zinc-400 dark:text-zinc-500">
                  ({tags.length}/{BLUEPRINT_LIMITS.TAGS_MAX})
                </span>
              )}
            </span>

            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 font-mono px-2 py-0.5 rounded-md bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-zinc-700 dark:text-zinc-300"
              >
                <span>#{tag}</span>
                {canEdit && mode !== 'preview' && (
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    aria-label={`Remove label ${tag}`}
                    className="text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}

            {tags.length === 0 && (!canEdit || mode === 'preview') && (
              <span className="text-zinc-400 dark:text-zinc-500 italic">None</span>
            )}

            {canEdit && mode !== 'preview' && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Set class level"
                  value={
                    CLASS_LEVELS.find((c) =>
                      tags.some((t) => t.toLowerCase() === toCategoryTag(c))
                    ) || ''
                  }
                  onChange={(e) => {
                    const nextClass = e.target.value;
                    const classSet = new Set(CLASS_LEVELS.map((c) => toCategoryTag(c)));
                    setTags((prev) => {
                      const base = prev.filter((t) => !classSet.has(t.toLowerCase()));
                      return nextClass
                        ? sanitizeTags([toCategoryTag(nextClass), ...base])
                        : base;
                    });
                  }}
                  className="px-2 py-1 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-700 dark:text-zinc-300 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  <option value="">Class...</option>
                  {CLASS_LEVELS.map((cls) => (
                    <option key={cls} value={cls}>
                      {cls}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Set subject category"
                  value={
                    SUBJECT_CATEGORIES.find((s) =>
                      tags.some((t) => t.toLowerCase() === toCategoryTag(s))
                    ) || ''
                  }
                  onChange={(e) => {
                    const nextSub = e.target.value;
                    const subSet = new Set(SUBJECT_CATEGORIES.map((s) => toCategoryTag(s)));
                    setTags((prev) => {
                      const base = prev.filter((t) => !subSet.has(t.toLowerCase()));
                      return nextSub
                        ? sanitizeTags([toCategoryTag(nextSub), ...base])
                        : base;
                    });
                  }}
                  className="px-2 py-1 text-xs font-medium bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-700 dark:text-zinc-300 focus:outline-none focus:border-blue-600 cursor-pointer"
                >
                  <option value="">Select category...</option>
                  {SUBJECT_CATEGORIES.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>

                {tags.length < BLUEPRINT_LIMITS.TAGS_MAX && (
                  <>
                    <input
                      type="text"
                      value={tagInput}
                      maxLength={BLUEPRINT_LIMITS.TAG_LEN_MAX}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={handleAddTag}
                      placeholder="Add label..."
                      className="px-2.5 py-1 text-xs font-mono bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-md text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600 w-32"
                    />
                    <button
                      type="button"
                      disabled={!tagInput.trim()}
                      onClick={() => commitTagValue(tagInput)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-200 rounded-md hover:border-blue-500 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>
                  </>
                )}
              </div>
            )}
          </div>

          {canEdit &&
            mode !== 'preview' &&
            unusedSuggestions.length > 0 &&
            tags.length < BLUEPRINT_LIMITS.TAGS_MAX && (
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-zinc-500 dark:text-zinc-400 mr-1">
                  Existing labels:
                </span>
                {unusedSuggestions.slice(0, 8).map((suggested) => (
                  <button
                    key={suggested}
                    type="button"
                    onClick={() => commitTagValue(suggested)}
                    className="font-mono px-2 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                  >
                    +#{suggested}
                  </button>
                ))}
              </div>
            )}
        </div>

        {/* Markdown Formatting Toolbar (hidden for PDF-only notes) */}
        {canEdit && mode !== 'preview' && !isPdfNote && (
          <div className="flex flex-wrap items-center gap-1 pb-3 mb-4 border-b border-zinc-100 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => insertMarkdown('# ', '', 'Heading')}
              title="Heading 1"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <Heading1 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('## ', '', 'Section')}
              title="Heading 2"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <Heading2 className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('**', '**', 'bold text')}
              title="Bold"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <Bold className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('*', '*', 'italic text')}
              title="Italic"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <Italic className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('`', '`', 'code')}
              title="Inline Code"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <Code className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('- ', '', 'List item')}
              title="Bullet List"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <List className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('> ', '', 'Quoted insight')}
              title="Blockquote"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <Quote className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => insertMarkdown('[', '](https://example.com)', 'link text')}
              title="Insert Link"
              className="p-1.5 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 rounded cursor-pointer"
            >
              <LinkIcon className="w-4 h-4" />
            </button>
            <span className="ml-auto text-[11px] font-mono text-zinc-400 dark:text-zinc-500 tabular-nums">
              {content.length.toLocaleString()} / {BLUEPRINT_LIMITS.CONTENT_MAX.toLocaleString()}
            </span>
          </div>
        )}

        {/* PDF Viewer OR Editor / Preview Area */}
        {pdfAttachment ? (
          <div className="space-y-4">
            {note?.excerpt && (
              <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
                {note.excerpt}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl bg-[#FAF9F6] dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5 text-blue-600 dark:text-blue-400" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {pdfAttachment.fileName}
                  </p>
                  <p className="text-xs text-zinc-500 dark:text-zinc-400">
                    In-app preview across Android, iOS &amp; Windows
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!isNew && (
                  <button
                    type="button"
                    onClick={handleToggleOfflineClick}
                    disabled={togglingOffline || (!isOnline && !isOfflineSaved)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                      isOfflineSaved
                        ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300'
                        : 'text-white bg-blue-600 border-blue-600 hover:bg-blue-700'
                    }`}
                  >
                    {isOfflineSaved && !togglingOffline ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{isOfflineCopyView ? 'Remove from Vault' : 'Saved in Offline Vault'}</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5" />
                        <span>{togglingOffline ? 'Saving...' : 'Save Offline'}</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleSharePdfLink}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 rounded-lg hover:border-blue-500 transition-colors cursor-pointer"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>{pdfShareNotice ? 'Link Copied' : 'Share Link'}</span>
                </button>
              </div>
            </div>

            <PdfPreviewViewer
              pdf={pdfAttachment}
              offlinePdfBuffer={offlinePdfBuffer}
              isOnline={isOnline}
              user={user}
              restoreRequestStatus={restoreRequestStatus}
              onRequestRestore={
                note && onRequestRestore
                  ? () => onRequestRestore(note, pdfAttachment)
                  : undefined
              }
              onSignIn={onSignIn}
            />
          </div>
        ) : (
          <div
            className={
              canEdit && mode === 'split'
                ? 'grid grid-cols-1 lg:grid-cols-2 gap-8 items-start'
                : 'block'
            }
          >
            {canEdit && mode !== 'preview' && (
              <textarea
                ref={textareaRef}
                value={content}
                maxLength={BLUEPRINT_LIMITS.CONTENT_MAX}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Write your note in Markdown..."
                className="w-full min-h-[440px] resize-y font-mono text-sm leading-relaxed text-zinc-800 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none bg-zinc-50/50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg p-4"
              />
            )}

            {(!canEdit || mode !== 'write') && (
              <div
                className={`studynow-prose min-h-[320px] ${
                  canEdit && mode === 'split'
                    ? 'lg:border-l lg:border-zinc-100 dark:lg:border-zinc-800 lg:pl-8'
                    : ''
                }`}
              >
                {content.trim() ? (
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
                ) : (
                  <p className="text-zinc-400 dark:text-zinc-500 italic">Nothing written yet.</p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
