import { useState } from 'react';
import { Check, Copy, Download, ExternalLink, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  variant?: 'compact';
}

export function PWAInstallButton(_props: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, inIframe, apkStatus, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  // Completely hide the download/install button once the user is running inside the installed app
  if (isInstalled) {
    return null;
  }

  async function handleAction() {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  }

  async function copyAppLink() {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  }

  const standaloneAppUrl = typeof window !== 'undefined' ? window.location.origin : '/';

  if (apkStatus.available && apkStatus.downloadUrl) {
    return (
      <a
        href={apkStatus.downloadUrl}
        download="StudyNow.apk"
        target={inIframe ? '_blank' : undefined}
        rel={inIframe ? 'noopener noreferrer' : undefined}
        title="Download StudyNow.apk for Android"
        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 rounded-lg hover:border-blue-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
        <span className="sm:hidden">Download</span>
        <span className="hidden sm:inline">Download APK</span>
      </a>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={handleAction}
        title="Download StudyNow to your mobile App Drawer"
        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          isInstallable
            ? 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
            : 'border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-zinc-800 dark:text-zinc-200 hover:border-blue-500'
        }`}
      >
        <Download
          className={`w-3.5 h-3.5 ${
            isInstallable ? 'text-white' : 'text-blue-600 dark:text-blue-400'
          }`}
        />
        <span className="sm:hidden">Download</span>
        <span className="hidden sm:inline">{isInstallable ? 'Install App' : 'Download App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-zinc-900/50 dark:bg-black/75 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Download StudyNow App"
        >
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 p-6 shadow-xl">
            <div className="flex items-center justify-between gap-3 mb-3">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                <h3 className="font-display text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                  Install StudyNow on Mobile
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Close download instructions"
                className="p-1 text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="space-y-2 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                <p>To install StudyNow on iPhone or iPad:</p>
                <ol className="list-decimal pl-4 space-y-1">
                  <li>Open this page in <strong>Safari</strong>.</li>
                  <li>Tap the <strong>Share</strong> icon in the bottom toolbar.</li>
                  <li>Tap <strong>Add to Home Screen</strong>.</li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                <p>
                  {inIframe
                    ? 'Android blocks direct app installation while inside an embedded preview frame. Open StudyNow directly in Chrome to install it as a real app:'
                    : 'Install StudyNow directly into your Android App Drawer (not a browser shortcut) so it runs as a standalone app:'}
                </p>

                {inIframe && (
                  <a
                    href={standaloneAppUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open in Mobile Browser to Install</span>
                  </a>
                )}

                <ol className="list-decimal pl-4 space-y-1.5">
                  <li>
                    Open StudyNow in <strong>Chrome for Android</strong> (outside any preview frame).
                  </li>
                  <li>
                    Tap the <strong>three-dots menu (⋮)</strong> → <strong>Add to Home screen</strong>.
                  </li>
                  <li>
                    Tap <strong>Install</strong> (avoid <em>Create shortcut</em>) so Android installs <strong>StudyNow</strong> as a real standalone app into your <strong>App Drawer</strong>.
                  </li>
                </ol>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={copyAppLink}
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-zinc-800 dark:text-zinc-100 rounded-lg transition-colors cursor-pointer"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                        <span>App Link Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy App Link for Mobile Browser</span>
                      </>
                    )}
                  </button>
                </div>

                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pt-1">
                  Owner tip: Unlock <strong>Settings</strong> in the sidebar to upload a compiled{' '}
                  <span className="font-mono">StudyNow.apk</span> for direct <span className="font-mono">.apk</span>{' '}
                  file downloads.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-4 w-full rounded-lg border border-zinc-200 dark:border-zinc-700 py-2 text-xs font-medium text-zinc-700 dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );
}
