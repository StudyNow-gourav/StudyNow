import { useEffect, useState } from 'react';
import { Check, Pencil, Plus, Tag, Trash2, X } from 'lucide-react';
import { BLUEPRINT_LIMITS, sanitizeTags, type Note, type TagSummary } from '../types';

interface TagManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  notes: Note[];
  tagSummaries: TagSummary[];
  selectedTags: string[];
  onToggleFilterTag: (tag: string) => void;
  onCreateCustomLabel: (label: string) => void;
  onRenameLabel: (oldLabel: string, newLabel: string) => Promise<void>;
  onDeleteLabel: (label: string) => Promise<void>;
  onToggleLabelOnNote: (note: Note, label: string) => Promise<void>;
}

export function TagManagerModal({
  isOpen,
  onClose,
  notes,
  tagSummaries,
  selectedTags,
  onToggleFilterTag,
  onCreateCustomLabel,
  onRenameLabel,
  onDeleteLabel,
  onToggleLabelOnNote,
}: TagManagerModalProps) {
  const [newLabelInput, setNewLabelInput] = useState('');
  const [editingTag, setEditingTag] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [assigningTag, setAssigningTag] = useState<string | null>(null);
  const [confirmDeleteTag, setConfirmDeleteTag] = useState<string | null>(null);
  const [busyTag, setBusyTag] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = sanitizeTags([newLabelInput])[0];
    if (!cleaned) {
      setErrorMsg('Enter a valid label name (1–32 characters).');
      return;
    }
    setErrorMsg(null);
    onCreateCustomLabel(cleaned);
    setNewLabelInput('');
  }

  async function handleRenameSave(oldTag: string) {
    const cleaned = sanitizeTags([renameValue])[0];
    if (!cleaned) {
      setErrorMsg('Label name cannot be empty.');
      return;
    }
    setBusyTag(oldTag);
    setErrorMsg(null);
    try {
      await onRenameLabel(oldTag, cleaned);
      setEditingTag(null);
      setRenameValue('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not rename label.');
    } finally {
      setBusyTag(null);
    }
  }

  async function handleDeleteConfirm(tag: string) {
    setBusyTag(tag);
    setErrorMsg(null);
    try {
      await onDeleteLabel(tag);
      setConfirmDeleteTag(null);
      if (assigningTag === tag) setAssigningTag(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not remove label.');
    } finally {
      setBusyTag(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-900/40 dark:bg-black/70 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Manage custom labels"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl flex flex-col max-h-[85vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <Tag className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <div>
              <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                Manage Custom Labels
              </h2>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Create, rename, remove, or assign tags across your online notes (up to {BLUEPRINT_LIMITS.TAGS_MAX} per note).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close label manager"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Create New Label Form */}
        <form
          onSubmit={handleCreateSubmit}
          className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-950 shrink-0"
        >
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={newLabelInput}
              maxLength={BLUEPRINT_LIMITS.TAG_LEN_MAX}
              onChange={(e) => setNewLabelInput(e.target.value)}
              placeholder="New custom label (e.g. biology, exam-prep)..."
              className="flex-1 min-w-0 px-3 py-2 text-sm bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Label</span>
            </button>
          </div>
          {errorMsg && (
            <p className="mt-2 text-xs text-red-600 dark:text-red-400">{errorMsg}</p>
          )}
        </form>

        {/* Labels List */}
        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
          {tagSummaries.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200 mb-1">
                No custom labels yet
              </p>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Add a label above to organize your notes and filter your workspace by topic.
              </p>
            </div>
          ) : (
            tagSummaries.map((item) => {
              const isEditing = editingTag === item.tag;
              const isAssigning = assigningTag === item.tag;
              const isConfirmingDelete = confirmDeleteTag === item.tag;
              const isBusy = busyTag === item.tag;
              const isFiltered = selectedTags.some(
                (t) => t.toLowerCase() === item.tag.toLowerCase()
              );

              return (
                <div
                  key={item.tag}
                  className="border border-zinc-200 dark:border-zinc-800 rounded-lg bg-white dark:bg-zinc-950/60 overflow-hidden"
                >
                  <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    {isEditing ? (
                      <div className="flex-1 flex items-center gap-2 min-w-[200px]">
                        <input
                          type="text"
                          value={renameValue}
                          maxLength={BLUEPRINT_LIMITS.TAG_LEN_MAX}
                          onChange={(e) => setRenameValue(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              handleRenameSave(item.tag);
                            } else if (e.key === 'Escape') {
                              setEditingTag(null);
                            }
                          }}
                          autoFocus
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-md text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRenameSave(item.tag)}
                          className="px-2.5 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-md hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                        >
                          {isBusy ? 'Saving...' : 'Save'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingTag(null)}
                          className="px-2 py-1.5 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <div className="flex items-center gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => {
                            onToggleFilterTag(item.tag);
                            onClose();
                          }}
                          title="Filter note list by this label"
                          className={`font-mono text-xs px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                            isFiltered
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-zinc-50 dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700 hover:border-blue-500'
                          }`}
                        >
                          #{item.tag}
                        </button>
                        <span className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                          {item.count} {item.count === 1 ? 'note' : 'notes'}
                        </span>
                      </div>
                    )}

                    {!isEditing && (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setAssigningTag(isAssigning ? null : item.tag)}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md border transition-colors cursor-pointer ${
                            isAssigning
                              ? 'border-blue-500 text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40'
                              : 'border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white'
                          }`}
                        >
                          {isAssigning ? 'Done' : 'Assign Notes'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingTag(item.tag);
                            setRenameValue(item.tag);
                            setConfirmDeleteTag(null);
                          }}
                          aria-label={`Rename label ${item.tag}`}
                          title="Rename label"
                          className="p-1.5 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        {isConfirmingDelete ? (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => handleDeleteConfirm(item.tag)}
                              className="px-2 py-1 text-xs font-medium text-white bg-red-600 rounded hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                            >
                              {isBusy ? 'Removing...' : 'Remove'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteTag(null)}
                              className="px-1.5 py-1 text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTag(item.tag)}
                            aria-label={`Delete label ${item.tag}`}
                            title="Delete label from all notes"
                            className="p-1.5 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Assign Notes Sub-panel */}
                  {isAssigning && (
                    <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 bg-[#FAF9F6] dark:bg-zinc-900/60 space-y-1.5 max-h-52 overflow-y-auto">
                      {notes.length === 0 ? (
                        <p className="text-xs text-zinc-500 dark:text-zinc-400">
                          Create a note first to assign labels.
                        </p>
                      ) : (
                        notes.map((note) => {
                          const hasLabel = note.tags.some(
                            (t) => t.toLowerCase() === item.tag.toLowerCase()
                          );
                          const atLimit = !hasLabel && note.tags.length >= BLUEPRINT_LIMITS.TAGS_MAX;
                          return (
                            <button
                              key={note.id}
                              type="button"
                              disabled={atLimit}
                              onClick={() => onToggleLabelOnNote(note, item.tag)}
                              className={`w-full px-3 py-2 rounded-md flex items-center justify-between gap-3 text-left text-xs transition-colors ${
                                atLimit
                                  ? 'opacity-50 cursor-not-allowed text-zinc-400 dark:text-zinc-500'
                                  : 'hover:bg-white dark:hover:bg-zinc-800 cursor-pointer text-zinc-800 dark:text-zinc-200'
                              }`}
                            >
                              <span className="truncate font-medium">{note.title}</span>
                              <span className="inline-flex items-center gap-1.5 shrink-0">
                                {atLimit ? (
                                  <span className="text-[11px] text-amber-600 dark:text-amber-400">
                                    Max 6 labels
                                  </span>
                                ) : hasLabel ? (
                                  <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                                    <Check className="w-3.5 h-3.5" />
                                    Tagged
                                  </span>
                                ) : (
                                  <span className="text-zinc-400 dark:text-zinc-500">+ Assign</span>
                                )}
                              </span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
