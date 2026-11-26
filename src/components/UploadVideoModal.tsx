import { useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { Cloud, Film, Link as LinkIcon, Plus, Upload, X } from 'lucide-react';
import {
  getDriveAccessToken,
  uploadBlobToGoogleDrive,
  type DriveAccountInfo,
} from '../lib/googleDriveService';
import {
  createAnimatedVideoOnline,
  inferMimeType,
} from '../lib/videosService';
import { uploadFileToCloud } from '../lib/storedFilesService';
import { BLUEPRINT_LIMITS, sanitizeTags, type AnimatedVideo } from '../types';

interface UploadVideoModalProps {
  isOpen: boolean;
  onClose: () => void;
  user: User | null;
  isOnline: boolean;
  availableTags: string[];
  driveAccount?: DriveAccountInfo | null;
  onConnectDrive?: () => Promise<void>;
  onVideoCreated?: (video: AnimatedVideo) => void;
}

function stripExtension(name: string): string {
  return name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

export function UploadVideoModal({
  isOpen,
  onClose,
  user,
  isOnline,
  availableTags,
  driveAccount,
  onConnectDrive,
  onVideoCreated,
}: UploadVideoModalProps) {
  const [sourceMode, setSourceMode] = useState<'file' | 'url'>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [externalUrl, setExternalUrl] = useState('');
  const [saveToDrive, setSaveToDrive] = useState(true);
  const [shareDrivePublic, setShareDrivePublic] = useState(true);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [tagDraft, setTagDraft] = useState('');
  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [dragOver, setDragOver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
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

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  if (!isOpen) return null;

  function handleFileChosen(file: File) {
    setErrorMsg(null);
    const mime = inferMimeType(file);
    if (
      !mime.startsWith('video/') &&
      mime !== 'image/gif' &&
      mime !== 'image/webp'
    ) {
      setErrorMsg('Please choose an animated video or GIF file (.mp4, .webm, .mov, .gif, .webp).');
      return;
    }
    if (file.size > 50 * 1024 * 1024) {
      setErrorMsg('Video file must be 50 MB or smaller.');
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    if (!title.trim()) {
      setTitle(stripExtension(file.name).slice(0, BLUEPRINT_LIMITS.TITLE_MAX) || 'Animated Study Video');
    }
  }

  function addTag(raw: string) {
    if (!raw.trim()) return;
    setTags((prev) => sanitizeTags([...prev, raw]));
    setTagDraft('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!user || !isOnline || submitting) return;

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('Please enter a title for the animated video.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      let videoUrl = '';
      let mimeType = 'video/mp4';
      let sizeBytes = 0;

      if (sourceMode === 'file') {
        if (!selectedFile) {
          setErrorMsg('Please choose an MP4, WebM, MOV, GIF, or WebP file to upload.');
          setSubmitting(false);
          return;
        }

        let driveBackup: {
          driveFileId: string;
          driveFolderId: string;
          driveWebViewLink: string;
        } | null = null;

        const driveToken = getDriveAccessToken();
        if (driveToken && driveAccount && saveToDrive) {
          const uploadedDrive = await uploadBlobToGoogleDrive({
            blob: selectedFile,
            fileName: selectedFile.name,
            mimeType: inferMimeType(selectedFile),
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

        const uploaded = await uploadFileToCloud({
          file: selectedFile,
          user,
          visibility,
          uploadKind: 'video',
          driveBackup,
        });
        videoUrl = uploaded.url;
        mimeType = uploaded.mimeType;
        sizeBytes = uploaded.sizeBytes;
      } else {
        const trimmedUrl = externalUrl.trim();
        if (!trimmedUrl.startsWith('https://')) {
          setErrorMsg('Please enter a valid https:// video or animation URL.');
          setSubmitting(false);
          return;
        }
        videoUrl = trimmedUrl;
        mimeType = trimmedUrl.toLowerCase().endsWith('.gif')
          ? 'image/gif'
          : trimmedUrl.toLowerCase().endsWith('.webm')
          ? 'video/webm'
          : 'video/mp4';
      }

      const created = await createAnimatedVideoOnline({
        title: cleanTitle,
        description,
        videoUrl,
        mimeType,
        sizeBytes,
        tags,
        visibility,
        user,
      });

      onVideoCreated?.(created);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setExternalUrl('');
      setTitle('');
      setDescription('');
      setTags([]);
      setTagDraft('');
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload animated video.');
    } finally {
      setSubmitting(false);
    }
  }

  const unusedSuggestions = availableTags
    .filter((c) => !tags.some((t) => t.toLowerCase() === c.toLowerCase()))
    .slice(0, 6);

  const isGifOrWebp =
    (selectedFile &&
      (inferMimeType(selectedFile) === 'image/gif' ||
        inferMimeType(selectedFile) === 'image/webp')) ||
    false;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-900/40 dark:bg-black/70 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Upload animated video"
    >
      <div className="w-full max-w-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Film className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50">
              Upload Animated Video
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close upload video modal"
            className="min-w-[36px] min-h-[36px] inline-flex items-center justify-center text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {!user ? (
            <div className="p-5 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 text-center text-sm text-zinc-600 dark:text-zinc-400">
              Please sign in using the <strong className="text-zinc-900 dark:text-zinc-100">Sign in</strong> button in the top bar to upload animated videos.
            </div>
          ) : !isOnline ? (
            <div className="p-5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-center text-sm text-amber-900 dark:text-amber-300">
              An online connection is required to upload animated videos.
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-lg">
                <button
                  type="button"
                  onClick={() => setSourceMode('file')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    sourceMode === 'file'
                      ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  Upload Video File
                </button>
                <button
                  type="button"
                  onClick={() => setSourceMode('url')}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                    sourceMode === 'url'
                      ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  Paste Video URL
                </button>
              </div>

              {sourceMode === 'file' ? (
                <div className="space-y-3">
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
                      accept="video/mp4,video/webm,video/quicktime,image/gif,image/webp,.mp4,.webm,.mov,.gif,.webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) handleFileChosen(file);
                      }}
                    />
                    <Film className="w-6 h-6 text-blue-600 dark:text-blue-400 mx-auto mb-2" />
                    {selectedFile ? (
                      <div>
                        <p className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                          {selectedFile.name}
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                          {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB · Click to change file
                        </p>
                      </div>
                    ) : (
                      <div>
                        <p className="text-sm font-medium text-zinc-800 dark:text-zinc-200">
                          Click or drag an animated video here
                        </p>
                        <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
                          Supports MP4, WebM, MOV, GIF, and animated WebP (max 50 MB)
                        </p>
                      </div>
                    )}
                  </div>

                  {previewUrl && (
                    <div className="rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black">
                      {isGifOrWebp ? (
                        <img
                          src={previewUrl}
                          alt="Animation preview"
                          className="w-full max-h-52 object-contain mx-auto"
                        />
                      ) : (
                        <video
                          src={previewUrl}
                          controls
                          loop
                          muted
                          playsInline
                          className="w-full max-h-52 object-contain mx-auto"
                        />
                      )}
                    </div>
                  )}

                  <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-medium text-zinc-700 dark:text-zinc-300">
                        <Cloud className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                        <span>Google Drive Backup (15 GB)</span>
                      </span>
                      {driveAccount ? (
                        <span className="text-[11px] text-emerald-700 dark:text-emerald-400">
                          {driveAccount.email}
                        </span>
                      ) : onConnectDrive ? (
                        <button
                          type="button"
                          onClick={() => void onConnectDrive()}
                          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                        >
                          Connect Google Drive
                        </button>
                      ) : null}
                    </div>

                    {driveAccount && (
                      <>
                        <label className="flex items-start gap-2 text-xs text-zinc-700 dark:text-zinc-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={saveToDrive}
                            onChange={(e) => setSaveToDrive(e.target.checked)}
                            className="mt-0.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
                          />
                          <span>
                            Also save video backup to <strong>StudyNow Library</strong> on Google Drive
                          </span>
                        </label>
                        {saveToDrive && visibility !== 'private' && (
                          <label className="flex items-start gap-2 text-[11px] text-zinc-500 dark:text-zinc-400 cursor-pointer pl-5">
                            <input
                              type="checkbox"
                              checked={shareDrivePublic}
                              onChange={(e) => setShareDrivePublic(e.target.checked)}
                              className="mt-0.5 rounded border-zinc-300 text-blue-600 focus:ring-blue-500"
                            />
                            <span>
                              Set Drive copy view-only by link so students can stream if Firestore space is offloaded
                            </span>
                          </label>
                        )}
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                    Direct Video or GIF URL (https://)
                  </label>
                  <div className="relative">
                    <LinkIcon className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="url"
                      value={externalUrl}
                      onChange={(e) => setExternalUrl(e.target.value)}
                      placeholder="https://example.com/concept-animation.mp4"
                      className="w-full pl-9 pr-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Video Title
                </label>
                <input
                  type="text"
                  required
                  maxLength={BLUEPRINT_LIMITS.TITLE_MAX}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Mitosis Phase Animation..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-zinc-600 dark:text-zinc-400 mb-1.5">
                  Description (optional)
                </label>
                <textarea
                  rows={2}
                  maxLength={BLUEPRINT_LIMITS.DESCRIPTION_MAX}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Brief explanation of what this animation teaches..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-blue-600 resize-y"
                />
              </div>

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
                    onChange={(e) => setVisibility(e.target.value as 'public' | 'private')}
                    className="w-full px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-lg text-zinc-800 dark:text-zinc-200 focus:outline-none focus:border-blue-600"
                  >
                    <option value="public">Public (Visible to everyone)</option>
                    <option value="private">Private (Only me)</option>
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

              <div className="pt-2 border-t border-zinc-200 dark:border-zinc-800 flex justify-end">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>{submitting ? 'Uploading...' : 'Publish Animated Video'}</span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
