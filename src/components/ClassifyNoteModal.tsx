import { useEffect, useState } from 'react';
import { BookOpen, Check, GraduationCap, X } from 'lucide-react';
import {
  CLASS_LEVELS,
  SUBJECT_CATEGORIES,
  toCategoryTag,
} from '../lib/studyCategories';
import { BLUEPRINT_LIMITS, sanitizeTags, type Note } from '../types';

interface ClassifyNoteModalProps {
  note: Note | null;
  onClose: () => void;
  onSaveClassification: (payload: {
    note: Note;
    category: string;
    classLevel: string;
    description: string;
    nextTags: string[];
  }) => Promise<void>;
}

export function ClassifyNoteModal({
  note,
  onClose,
  onSaveClassification,
}: ClassifyNoteModalProps) {
  const [category, setCategory] = useState('');
  const [classLevel, setClassLevel] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!note) return;
    const foundCategory =
      SUBJECT_CATEGORIES.find((s) =>
        note.tags.some((t) => t.toLowerCase() === toCategoryTag(s))
      ) || '';
    const foundClass =
      CLASS_LEVELS.find((c) =>
        note.tags.some((t) => t.toLowerCase() === toCategoryTag(c))
      ) || '';
    setCategory(foundCategory);
    setClassLevel(foundClass);
    setDescription(note.excerpt || '');
    setErrorMsg(null);
  }, [note]);

  useEffect(() => {
    if (!note) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [note, onClose]);

  if (!note) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!note || saving) return;

    if (!category) {
      setErrorMsg('Please choose a subject category for this note.');
      return;
    }
    if (!classLevel) {
      setErrorMsg('Please choose a class (Class 5th to 12th) for this note.');
      return;
    }

    const classSet = new Set(CLASS_LEVELS.map((c) => toCategoryTag(c)));
    const subjectSet = new Set(SUBJECT_CATEGORIES.map((s) => toCategoryTag(s)));
    const otherTags = note.tags.filter(
      (t) => !classSet.has(t.toLowerCase()) && !subjectSet.has(t.toLowerCase())
    );
    const nextTags = sanitizeTags([
      toCategoryTag(category),
      toCategoryTag(classLevel),
      ...otherTags,
    ]);

    setSaving(true);
    setErrorMsg(null);
    try {
      await onSaveClassification({
        note,
        category,
        classLevel,
        description: description.trim().slice(0, BLUEPRINT_LIMITS.EXCERPT_MAX),
        nextTags,
      });
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Failed to save category and description.'
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-zinc-900/45 dark:bg-black/75 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Choose category, class, and description for uploaded note"
    >
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 border-t sm:border border-zinc-200 dark:border-zinc-800 rounded-t-2xl sm:rounded-xl shadow-xl overflow-hidden pb-[env(safe-area-inset-bottom)]">
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5">
          <div className="w-10 h-1 rounded-full bg-zinc-300 dark:bg-zinc-700" />
        </div>
        <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-semibold text-zinc-900 dark:text-zinc-50 truncate">
              Organize Uploaded Note
            </h2>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 truncate mt-0.5">
              {note.title}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Skip organization"
            className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <p className="text-xs text-zinc-600 dark:text-zinc-400">
            Choose a subject category, class, and short description so your note sorts automatically.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Category</span>
              </label>
              <select
                required
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                className="w-full px-2.5 py-2 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
              >
                <option value="">Select category...</option>
                {SUBJECT_CATEGORIES.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                <GraduationCap className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Class</span>
              </label>
              <select
                required
                value={classLevel}
                onChange={(e) => {
                  setClassLevel(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                }}
                className="w-full px-2.5 py-2 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
              >
                <option value="">Select class...</option>
                {CLASS_LEVELS.map((cls) => (
                  <option key={cls} value={cls}>
                    {cls}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300">
                Description
              </label>
              <span className="text-[11px] font-mono text-zinc-400 dark:text-zinc-500 tabular-nums">
                {description.length}/{BLUEPRINT_LIMITS.EXCERPT_MAX}
              </span>
            </div>
            <textarea
              rows={3}
              maxLength={BLUEPRINT_LIMITS.EXCERPT_MAX}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Write a brief description of what this note covers..."
              className="w-full px-3 py-2 text-xs bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600 resize-none"
            />
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-xs font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
            >
              Skip
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Save & Apply'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
