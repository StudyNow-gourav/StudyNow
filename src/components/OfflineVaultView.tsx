import { useMemo, useState } from 'react';
import { BookOpen, HardDrive, Tag, Trash2 } from 'lucide-react';
import { formatBytes } from '../lib/offlineVault';
import { collectUniqueTags, type OfflineNote } from '../types';

interface OfflineVaultViewProps {
  offlineNotes: OfflineNote[];
  isOnline: boolean;
  onOpenOfflineNote: (offlineNote: OfflineNote) => void;
  onRemoveOfflineNote: (id: string) => Promise<void>;
  onClearAll: () => Promise<void>;
}

export function OfflineVaultView({
  offlineNotes,
  isOnline,
  onOpenOfflineNote,
  onRemoveOfflineNote,
  onClearAll,
}: OfflineVaultViewProps) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);

  const totalBytes = offlineNotes.reduce((sum, item) => sum + item.sizeBytes, 0);
  const vaultTags = useMemo(() => collectUniqueTags(offlineNotes), [offlineNotes]);

  const filteredNotes = useMemo(() => {
    if (!selectedTag) return offlineNotes;
    const key = selectedTag.toLowerCase();
    return offlineNotes.filter((item) =>
      item.tags.some((t) => t.toLowerCase() === key)
    );
  }, [offlineNotes, selectedTag]);

  return (
    <section className="max-w-6xl mx-auto px-6 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-6 border-b border-zinc-200 dark:border-zinc-800 mb-6">
        <div>
          <h1 className="font-display text-3xl font-semibold text-zinc-900 dark:text-zinc-50 tracking-tight mb-2 text-balance">
            Pre-Downloaded Offline Vault
          </h1>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-2xl">
            Only notes you explicitly saved for offline reading are stored on this device.{' '}
            {isOnline
              ? 'You are currently online — open any cloud note and click "Save Offline" to add it here.'
              : 'You are currently offline — only these pre-downloaded notes can be opened.'}
          </p>
        </div>

        <div className="flex items-center gap-4 text-xs text-zinc-600 dark:text-zinc-400 tabular-nums">
          {totalBytes > 0 && <span className="font-mono">{formatBytes(totalBytes)}</span>}
          {offlineNotes.length > 0 && (
            confirmClear ? (
              <div className="flex items-center gap-2 ml-2">
                <button
                  type="button"
                  onClick={async () => {
                    await onClearAll();
                    setConfirmClear(false);
                    setSelectedTag(null);
                  }}
                  className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
                >
                  Confirm Clear
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="text-xs text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="text-xs font-medium text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 ml-2 cursor-pointer"
              >
                Clear Vault
              </button>
            )
          )}
        </div>
      </div>

      {vaultTags.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-6 text-xs">
          <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400 mr-1">
            <Tag className="w-3.5 h-3.5" />
            <span>Filter by label:</span>
          </span>
          <button
            type="button"
            onClick={() => setSelectedTag(null)}
            className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
              selectedTag === null
                ? 'bg-blue-600 text-white border-blue-600'
                : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-300 dark:hover:border-zinc-700'
            }`}
          >
            All
          </button>
          {vaultTags.map((t) => {
            const active = selectedTag?.toLowerCase() === t.tag.toLowerCase();
            return (
              <button
                key={t.tag}
                type="button"
                onClick={() => setSelectedTag(active ? null : t.tag)}
                className={`font-mono px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-blue-500'
                }`}
              >
                #{t.tag}
              </button>
            );
          })}
        </div>
      )}

      {offlineNotes.length === 0 ? (
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-12 text-center max-w-xl mx-auto">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 mb-4">
            <HardDrive className="w-5 h-5" />
          </div>
          <h2 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2">
            No Offline Notes Downloaded
          </h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
            StudyNow keeps notes online by default. While connected, click &ldquo;Save Offline&rdquo; on any note in My Notes, Shared, or Explore to store a local copy here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredNotes.map((item) => (
            <article
              key={item.id}
              className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 flex flex-col justify-between hover:border-zinc-300 dark:hover:border-zinc-700 transition-colors"
            >
              <div>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 mb-3 tabular-nums">
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    Downloaded
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{item.ownerName}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{formatBytes(item.sizeBytes)}</span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenOfflineNote(item)}
                  className="text-left w-full cursor-pointer group"
                >
                  <h3 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 group-hover:text-blue-700 dark:group-hover:text-blue-400 transition-colors mb-2 line-clamp-2">
                    {item.title}
                  </h3>
                  <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed line-clamp-3 mb-4">
                    {item.excerpt || 'Empty note'}
                  </p>
                </button>

                {item.tags.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 mb-4">
                    {item.tags.map((tag) => {
                      const active = selectedTag?.toLowerCase() === tag.toLowerCase();
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => setSelectedTag(active ? null : tag)}
                          className={`font-mono text-[11px] px-2 py-0.5 rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'bg-blue-600 text-white border-blue-600'
                              : 'bg-zinc-50 dark:bg-zinc-950 text-zinc-600 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-blue-500'
                          }`}
                        >
                          #{tag}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="pt-4 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onOpenOfflineNote(item)}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span>Read Offline</span>
                </button>

                <div className="flex items-center gap-3">
                  <span className="text-[11px] text-zinc-400 dark:text-zinc-500 tabular-nums">
                    {new Date(item.downloadedAtMs).toLocaleDateString()}
                  </span>
                  <button
                    type="button"
                    onClick={() => onRemoveOfflineNote(item.id)}
                    aria-label={`Remove ${item.title} from offline vault`}
                    className="p-1 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
