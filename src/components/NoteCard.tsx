import { useState } from 'react';
import { Check, Download, Eye, FileText, Plus, Share2, Tag, Trash2, X } from 'lucide-react';
import { extractPdfAttachment } from '../lib/pdfNote';
import { BLUEPRINT_LIMITS, sanitizeTags, type Note } from '../types';

interface NoteCardProps {
  note: Note;
  isOfflineSaved: boolean;
  isStaleOffline?: boolean;
  isOnline: boolean;
  isOwner: boolean;
  selectedTags?: string[];
  availableTags?: string[];
  onTagClick?: (tag: string) => void;
  onUpdateTags?: (note: Note, nextTags: string[]) => Promise<void>;
  onOpen: (note: Note) => void;
  onShare: (note: Note) => void;
  onToggleOffline: (note: Note) => Promise<void> | void;
  onDelete?: (note: Note) => void;
}

const VISIBILITY_LABEL: Record<Note['visibility'], string> = {
  private: 'Private',
  unlisted: 'Unlisted Link',
  public: 'Public',
};

function formatShortDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function NoteCard({
  note,
  isOfflineSaved,
  isStaleOffline,
  isOnline,
  isOwner,
  selectedTags = [],
  availableTags = [],
  onTagClick,
  onUpdateTags,
  onOpen,
  onShare,
  onToggleOffline,
  onDelete,
}: NoteCardProps) {
  const readMins = Math.max(1, Math.ceil(note.wordCount / 200));
  const pdfAttachment = extractPdfAttachment(note.content);
  const [editingTags, setEditingTags] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [savingTags, setSavingTags] = useState(false);
  const [togglingOffline, setTogglingOffline] = useState(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const canQuickEditTags = isOwner && isOnline && Boolean(onUpdateTags);

  const unusedSuggestions = availableTags
    .filter(
      (candidate) =>
        !note.tags.some((existing) => existing.toLowerCase() === candidate.toLowerCase())
    )
    .slice(0, 5);

  async function applyNextTags(rawNext: string[]) {
    if (!onUpdateTags || savingTags) return;
    const next = sanitizeTags(rawNext);
    setSavingTags(true);
    try {
      await onUpdateTags(note, next);
    } finally {
      setSavingTags(false);
    }
  }

  async function handleAddDraftTag(e: React.FormEvent) {
    e.preventDefault();
    if (!tagDraft.trim()) return;
    const next = sanitizeTags([...note.tags, tagDraft]);
    setTagDraft('');
    await applyNextTags(next);
  }

  return (
    <article className="group bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 sm:p-6 flex flex-col justify-between transition-colors hover:border-zinc-300 dark:hover:border-zinc-700">
      <div>
        {/* Unboxed 1-line metadata kicker with typographic separators */}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 mb-3 tabular-nums">
          <span className="font-medium text-zinc-700 dark:text-zinc-300">
            {VISIBILITY_LABEL[note.visibility]}
          </span>
          <span aria-hidden="true">·</span>
          <span>{note.ownerName}</span>
          <span aria-hidden="true">·</span>
          {pdfAttachment ? (
            <span className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400">
              <FileText className="w-3 h-3" />
              <span>PDF</span>
            </span>
          ) : (
            <span>{readMins} min read</span>
          )}
          <span aria-hidden="true">·</span>
          <span>{formatShortDate(note.updatedAt)}</span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(note)}
          className="text-left w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
        >
          <h3 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 leading-snug group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors mb-2 line-clamp-2">
            {note.title}
          </h3>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed line-clamp-3 mb-4">
            {note.excerpt || (pdfAttachment ? `PDF Document · ${pdfAttachment.fileName}` : 'Study note')}
          </p>
        </button>

        {/* Interactive Tags Display */}
        {(note.tags.length > 0 || editingTags) && (
          <div className="flex flex-wrap items-center gap-1.5 mb-4">
            {note.tags.map((tag) => {
              const isSelected = selectedTags.some(
                (t) => t.toLowerCase() === tag.toLowerCase()
              );
              return (
                <span
                  key={tag}
                  className={`inline-flex items-center gap-1 font-mono text-[11px] px-2 py-0.5 rounded-md border transition-colors ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800'
                  }`}
                >
                  {onTagClick ? (
                    <button
                      type="button"
                      onClick={() => onTagClick(tag)}
                      title={`Filter by #${tag}`}
                      className="cursor-pointer hover:underline"
                    >
                      #{tag}
                    </button>
                  ) : (
                    <span>#{tag}</span>
                  )}
                  {editingTags && canQuickEditTags && (
                    <button
                      type="button"
                      disabled={savingTags}
                      onClick={() =>
                        applyNextTags(
                          note.tags.filter((t) => t.toLowerCase() !== tag.toLowerCase())
                        )
                      }
                      aria-label={`Remove label ${tag}`}
                      className="opacity-75 hover:opacity-100 hover:text-red-500 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              );
            })}
          </div>
        )}

        {/* Inline Quick-Tag Editor */}
        {editingTags && canQuickEditTags && (
          <div className="mb-4 p-2.5 rounded-lg bg-[#FAF9F6] dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-2">
            {note.tags.length < BLUEPRINT_LIMITS.TAGS_MAX ? (
              <form onSubmit={handleAddDraftTag} className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={tagDraft}
                  maxLength={BLUEPRINT_LIMITS.TAG_LEN_MAX}
                  disabled={savingTags}
                  onChange={(e) => setTagDraft(e.target.value)}
                  placeholder="Add custom label..."
                  className="flex-1 min-w-0 px-2 py-1 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 focus:outline-none focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={savingTags || !tagDraft.trim()}
                  aria-label="Add label"
                  className="px-2 py-1 text-xs font-medium text-white bg-blue-600 rounded hover:bg-blue-700 disabled:opacity-40 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </form>
            ) : (
              <p className="text-[11px] text-amber-700 dark:text-amber-400">
                Maximum {BLUEPRINT_LIMITS.TAGS_MAX} labels reached.
              </p>
            )}

            {unusedSuggestions.length > 0 && note.tags.length < BLUEPRINT_LIMITS.TAGS_MAX && (
              <div className="flex flex-wrap items-center gap-1 pt-0.5">
                <span className="text-[10px] text-zinc-500 dark:text-zinc-400 mr-1">
                  Quick add:
                </span>
                {unusedSuggestions.map((suggested) => (
                  <button
                    key={suggested}
                    type="button"
                    disabled={savingTags}
                    onClick={() => applyNextTags([...note.tags, suggested])}
                    className="font-mono text-[10px] px-1.5 py-0.5 rounded border border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                  >
                    +{suggested}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {offlineError && (
        <p className="text-[11px] text-amber-700 dark:text-amber-400 mb-2">
          {offlineError}
        </p>
      )}

      <div className="pt-3.5 sm:pt-4 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => onOpen(note)}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
        >
          {pdfAttachment && <Eye className="w-3.5 h-3.5" />}
          <span>{pdfAttachment ? 'View PDF' : 'Open Note'}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {canQuickEditTags && (
            <button
              type="button"
              onClick={() => setEditingTags((prev) => !prev)}
              title="Add or manage labels on this note"
              className={`inline-flex items-center gap-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                editingTags
                  ? 'text-blue-600 dark:text-blue-400'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              <span>Labels</span>
            </button>
          )}

          <button
            type="button"
            onClick={async () => {
              if (togglingOffline) return;
              setTogglingOffline(true);
              setOfflineError(null);
              try {
                await onToggleOffline(note);
              } catch (err) {
                setOfflineError(
                  err instanceof Error ? err.message : 'Could not save to Offline Vault.'
                );
              } finally {
                setTogglingOffline(false);
              }
            }}
            disabled={togglingOffline || (!isOnline && !isOfflineSaved)}
            title={
              isStaleOffline
                ? 'Cloud version is newer — click to update Offline Vault copy'
                : isOfflineSaved
                ? 'Saved in Offline Vault — click to remove'
                : 'Save into Offline Vault for offline preview'
            }
            className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
              isOfflineSaved
                ? isStaleOffline
                  ? 'text-amber-700 dark:text-amber-400 hover:text-amber-800 dark:hover:text-amber-300'
                  : 'text-emerald-700 dark:text-emerald-400 hover:text-emerald-800 dark:hover:text-emerald-300'
                : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
            }`}
          >
            {isOfflineSaved && !togglingOffline ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>{isStaleOffline ? 'Update Offline' : 'Saved Offline'}</span>
              </>
            ) : (
              <>
                <Download className="w-3.5 h-3.5" />
                <span>{togglingOffline ? 'Saving...' : 'Save Offline'}</span>
              </>
            )}
          </button>

          {isOwner && isOnline && (
            <button
              type="button"
              onClick={() => onShare(note)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Share</span>
            </button>
          )}

          {isOwner && isOnline && onDelete && (
            confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={async () => {
                    if (deleting) return;
                    setDeleting(true);
                    try {
                      await onDelete(note);
                    } finally {
                      setDeleting(false);
                      setConfirmDelete(false);
                    }
                  }}
                  className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 rounded hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? 'Deleting...' : 'Delete Permanently'}
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setConfirmDelete(false)}
                  className="px-1.5 py-1 text-[11px] font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                aria-label={`Delete ${note.title} permanently`}
                title="Delete permanently (Owner only)"
                className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )
          )}
        </div>
      </div>
    </article>
  );
}
