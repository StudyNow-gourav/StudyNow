import { useMemo, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Archive,
  CheckCircle2,
  Film,
  Globe,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Tag,
  Trash2,
} from 'lucide-react';
import { formatBytes } from '../lib/offlineVault';
import { extractStoredFileIdFromUrl } from '../lib/pdfNote';
import { fetchStoredFileMetadata } from '../lib/storedFilesService';
import {
  collectUniqueTags,
  type AnimatedVideo,
  type RestoreRequestRecord,
} from '../types';

interface AnimatedVideosViewProps {
  videos: AnimatedVideo[];
  user: User | null;
  isOnline: boolean;
  ownerUnlocked: boolean;
  loading: boolean;
  outgoingRestoreRequests?: RestoreRequestRecord[];
  onOpenUpload: () => void;
  onDeleteVideo: (video: AnimatedVideo) => Promise<void>;
  onToggleVisibility: (video: AnimatedVideo) => Promise<void>;
  onRequestRestoreVideo?: (video: AnimatedVideo) => Promise<void>;
  onSignIn?: () => void;
}

export function AnimatedVideosView({
  videos,
  user,
  isOnline,
  ownerUnlocked,
  loading,
  outgoingRestoreRequests = [],
  onOpenUpload,
  onDeleteVideo,
  onToggleVisibility,
  onRequestRestoreVideo,
  onSignIn,
}: AnimatedVideosViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [scopeFilter, setScopeFilter] = useState<'all' | 'mine'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [unavailableStates, setUnavailableStates] = useState<
    Record<string, 'pc-only' | 'missing'>
  >({});
  const [requestingVideoId, setRequestingVideoId] = useState<string | null>(null);
  const [restoreFeedback, setRestoreFeedback] = useState<Record<string, string>>({});
  const [reloadKeys, setReloadKeys] = useState<Record<string, number>>({});

  const tagSummaries = useMemo(() => collectUniqueTags(videos), [videos]);

  const requestStatusByVideoId = useMemo(() => {
    const map = new Map<string, 'pending' | 'fulfilled'>();
    for (const req of outgoingRestoreRequests) {
      if (req.targetType !== 'video') continue;
      if (!map.has(req.targetId)) {
        map.set(req.targetId, req.status);
      }
    }
    return map;
  }, [outgoingRestoreRequests]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return videos.filter((vid) => {
      if (scopeFilter === 'mine' && (!user || vid.ownerId !== user.uid)) {
        return false;
      }
      if (
        selectedTag &&
        !vid.tags.some((t) => t.toLowerCase() === selectedTag.toLowerCase())
      ) {
        return false;
      }
      if (!q) return true;
      return (
        vid.title.toLowerCase().includes(q) ||
        vid.description.toLowerCase().includes(q) ||
        vid.ownerName.toLowerCase().includes(q) ||
        vid.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [videos, scopeFilter, selectedTag, searchQuery, user]);

  async function detectVideoLoadError(vid: AnimatedVideo) {
    const storedFileId = extractStoredFileIdFromUrl(vid.videoUrl);
    if (storedFileId) {
      const meta = await fetchStoredFileMetadata(storedFileId);
      if (meta?.archiveState === 'pc-only') {
        setUnavailableStates((prev) => ({ ...prev, [vid.id]: 'pc-only' }));
        return;
      }
    }
    if (vid.videoUrl.startsWith('/uploads/')) {
      try {
        const resp = await fetch(vid.videoUrl, {
          headers: { Range: 'bytes=0-0' },
        });
        if (resp.status === 410) {
          setUnavailableStates((prev) => ({ ...prev, [vid.id]: 'pc-only' }));
          return;
        }
      } catch {
        // Fall through
      }
    }
    setUnavailableStates((prev) => ({ ...prev, [vid.id]: 'missing' }));
  }

  async function handleRequestRestoreClick(vid: AnimatedVideo) {
    if (!onRequestRestoreVideo || requestingVideoId) return;
    setRequestingVideoId(vid.id);
    try {
      await onRequestRestoreVideo(vid);
      setRestoreFeedback((prev) => ({
        ...prev,
        [vid.id]:
          'Restore requested. Video will re-upload when owner’s PC connects online.',
      }));
    } catch (err) {
      setRestoreFeedback((prev) => ({
        ...prev,
        [vid.id]:
          err instanceof Error ? err.message : 'Could not send restore request.',
      }));
    } finally {
      setRequestingVideoId(null);
    }
  }

  return (
    <section className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-8">
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 pb-5 sm:pb-6 border-b border-zinc-200 dark:border-zinc-800 mb-5 sm:mb-6">
        <div className="flex items-center gap-3">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-zinc-900 dark:text-zinc-50 tracking-tight mb-1 text-balance">
              Animated videos
            </h1>
            <p className="text-xs sm:text-sm text-zinc-600 dark:text-zinc-400">
              Animated study videos
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter videos..."
              className="pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 rounded-lg text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-blue-600 w-40 sm:w-48"
            />
          </div>

          {user && (
            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
              <button
                type="button"
                onClick={() => setScopeFilter('all')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scopeFilter === 'all'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setScopeFilter('mine')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scopeFilter === 'mine'
                    ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                }`}
              >
                My Uploads
              </button>
            </div>
          )}

          {ownerUnlocked && (
            <button
              type="button"
              onClick={onOpenUpload}
              aria-label="Upload animated video"
              title="Upload animated video"
              className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer shrink-0 shadow-xs"
            >
              <Plus className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {tagSummaries.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-6 text-xs">
          <span className="inline-flex items-center gap-1 text-zinc-500 dark:text-zinc-400 mr-1">
            <Tag className="w-3.5 h-3.5" />
            <span>Labels:</span>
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
          {tagSummaries.map((item) => {
            const active = selectedTag?.toLowerCase() === item.tag.toLowerCase();
            return (
              <button
                key={item.tag}
                type="button"
                onClick={() => setSelectedTag(active ? null : item.tag)}
                className={`font-mono px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-blue-500'
                }`}
              >
                #{item.tag}
              </button>
            );
          })}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {[0, 1, 2].map((idx) => (
            <div
              key={idx}
              className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden h-72 animate-pulse"
            >
              <div className="h-44 bg-zinc-200 dark:bg-zinc-800" />
              <div className="p-4 space-y-2">
                <div className="h-4 w-2/3 bg-zinc-200 dark:bg-zinc-800 rounded" />
                <div className="h-3 w-1/2 bg-zinc-100 dark:bg-zinc-800/60 rounded" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredVideos.length === 0 ? (
        <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl p-12 text-center max-w-xl mx-auto">
          <div className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-zinc-100 dark:bg-zinc-800 text-blue-600 dark:text-blue-400 mb-4">
            <Film className="w-5 h-5" />
          </div>
          <h2 className="font-display text-xl font-semibold text-zinc-900 dark:text-zinc-50 mb-2">
            {videos.length === 0 ? 'No Animated Videos Yet' : 'No Matching Videos'}
          </h2>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 mb-6">
            {videos.length === 0
              ? ownerUnlocked
                ? 'Click the + icon at the top to upload an MP4, WebM, MOV, or animated GIF for study.'
                : 'Animated study videos published by the owner will appear here.'
              : 'Try adjusting your search query or label filter.'}
          </p>
          {videos.length === 0 ? (
            ownerUnlocked ? (
              <button
                type="button"
                onClick={onOpenUpload}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Upload Animated Video</span>
              </button>
            ) : null
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedTag(null);
                setScopeFilter('all');
              }}
              className="px-4 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-800 rounded-lg cursor-pointer"
            >
              Reset Filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
          {filteredVideos.map((vid) => {
            const isOwner = Boolean(user && vid.ownerId === user.uid && ownerUnlocked);
            const isImageAnimation =
              vid.mimeType === 'image/gif' || vid.mimeType === 'image/webp';
            const unavailable = unavailableStates[vid.id];
            const reqStatus = requestStatusByVideoId.get(vid.id) || null;
            const feedback = restoreFeedback[vid.id];
            const reloadNonce = reloadKeys[vid.id] || 0;
            const mediaSrc =
              reloadNonce > 0
                ? `${vid.videoUrl}${vid.videoUrl.includes('?') ? '&' : '?'}r=${reloadNonce}`
                : vid.videoUrl;

            return (
              <article
                key={vid.id}
                className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="bg-zinc-950 aspect-video flex items-center justify-center overflow-hidden">
                    {unavailable ? (
                      <div className="p-4 text-center space-y-2.5 max-w-xs">
                        <Archive className="w-6 h-6 text-amber-400 mx-auto" />
                        <p className="text-xs font-semibold text-zinc-100">
                          {unavailable === 'pc-only'
                            ? 'Archived on Owner’s PC'
                            : 'Video Temporarily Unavailable'}
                        </p>
                        <p className="text-[11px] text-zinc-300 leading-relaxed">
                          {unavailable === 'pc-only'
                            ? 'Stored on the owner’s PC to save cloud space. Request a restore to re-upload automatically.'
                            : 'This video file could not be streamed right now.'}
                        </p>

                        {unavailable === 'pc-only' && (
                          <div className="pt-1 space-y-2">
                            {reqStatus === 'pending' ? (
                              <p className="text-[11px] text-amber-300">
                                Restore Requested · Waiting for owner’s PC online
                              </p>
                            ) : reqStatus === 'fulfilled' ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setUnavailableStates((prev) => {
                                    const next = { ...prev };
                                    delete next[vid.id];
                                    return next;
                                  });
                                  setReloadKeys((prev) => ({
                                    ...prev,
                                    [vid.id]: (prev[vid.id] || 0) + 1,
                                  }));
                                }}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 cursor-pointer"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Restored · Play Video</span>
                              </button>
                            ) : !user ? (
                              onSignIn ? (
                                <button
                                  type="button"
                                  onClick={onSignIn}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 cursor-pointer"
                                >
                                  <span>Sign in to Request Restore</span>
                                </button>
                              ) : (
                                <p className="text-[11px] text-zinc-400">
                                  Sign in to request restore
                                </p>
                              )
                            ) : onRequestRestoreVideo ? (
                              <button
                                type="button"
                                disabled={requestingVideoId === vid.id}
                                onClick={() => void handleRequestRestoreClick(vid)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                              >
                                <RefreshCw
                                  className={`w-3.5 h-3.5 ${
                                    requestingVideoId === vid.id ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>
                                  {requestingVideoId === vid.id
                                    ? 'Requesting...'
                                    : 'Request Restore'}
                                </span>
                              </button>
                            ) : null}

                            {feedback && (
                              <p className="text-[11px] text-zinc-300">{feedback}</p>
                            )}
                          </div>
                        )}
                      </div>
                    ) : isImageAnimation ? (
                      <img
                        src={mediaSrc}
                        alt={vid.title}
                        onError={() => void detectVideoLoadError(vid)}
                        className="w-full h-full object-contain"
                      />
                    ) : (
                      <video
                        src={mediaSrc}
                        controls
                        loop
                        playsInline
                        preload="metadata"
                        onError={() => void detectVideoLoadError(vid)}
                        className="w-full h-full object-contain"
                      />
                    )}
                  </div>

                  <div className="p-5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500 dark:text-zinc-400 mb-2 tabular-nums">
                      <span className="inline-flex items-center gap-1 font-medium text-zinc-700 dark:text-zinc-300">
                        {vid.visibility === 'public' ? (
                          <Globe className="w-3 h-3" />
                        ) : (
                          <Lock className="w-3 h-3" />
                        )}
                        {vid.visibility === 'public' ? 'Public' : 'Private'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{vid.ownerName}</span>
                      {vid.sizeBytes > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{formatBytes(vid.sizeBytes)}</span>
                        </>
                      )}
                    </div>

                    <h3 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50 mb-1.5 line-clamp-2">
                      {vid.title}
                    </h3>

                    {vid.description && (
                      <p className="text-sm text-zinc-600 dark:text-zinc-400 line-clamp-2 mb-3">
                        {vid.description}
                      </p>
                    )}

                    {vid.tags.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {vid.tags.map((tag) => {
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
                </div>

                {isOwner && isOnline && (
                  <div className="px-4 sm:px-5 py-3 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => onToggleVisibility(vid)}
                      className="font-medium text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                    >
                      {vid.visibility === 'public' ? 'Make Private' : 'Make Public'}
                    </button>
                    {confirmDeleteId === vid.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await onDeleteVideo(vid);
                            setConfirmDeleteId(null);
                          }}
                          className="px-2 py-1 text-[11px] font-medium text-white bg-red-600 rounded hover:bg-red-700 cursor-pointer"
                        >
                          Delete Permanently
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-1.5 py-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(vid.id)}
                        aria-label={`Delete ${vid.title} permanently`}
                        className="p-1 text-zinc-400 dark:text-zinc-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
