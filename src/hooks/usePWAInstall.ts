import { useCallback, useEffect, useState } from 'react';
import { fetchApkStatus, type ApkStatus } from '../lib/videosService';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const IN_APP_SESSION_KEY = 'studynow-in-app-session';

function detectInstalledOrInApp(): boolean {
  if (typeof window === 'undefined') return false;

  const isStandaloneDisplay =
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: fullscreen)').matches ||
    window.matchMedia('(display-mode: minimal-ui)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;

  if (isStandaloneDisplay) return true;

  const ua = window.navigator.userAgent || '';
  // Android System WebView includes "; wv)" in UA
  if (/;\s*wv\)/i.test(ua)) return true;

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('app') === 'android') {
      sessionStorage.setItem(IN_APP_SESSION_KEY, '1');
      return true;
    }
    if (sessionStorage.getItem(IN_APP_SESSION_KEY) === '1') {
      return true;
    }
  } catch {
    // Ignore sessionStorage errors
  }

  return false;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() => detectInstalledOrInApp());
  const [isIOS, setIsIOS] = useState(false);
  const [isAndroid, setIsAndroid] = useState(false);
  const [inIframe, setInIframe] = useState(false);
  const [apkStatus, setApkStatus] = useState<ApkStatus>({
    available: false,
    downloadUrl: null,
    sizeBytes: null,
    source: null,
  });

  const refreshApkStatus = useCallback(async () => {
    const status = await fetchApkStatus();
    setApkStatus(status);
  }, []);

  useEffect(() => {
    setIsInstalled(detectInstalledOrInApp());

    try {
      setInIframe(window.self !== window.top);
    } catch {
      setInIframe(true);
    }

    const userAgent = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(userAgent));
    setIsAndroid(/android/.test(userAgent));

    const navWithRelated = window.navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<Array<{ platform?: string }>>;
    };
    if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
      void navWithRelated
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            setIsInstalled(true);
          }
        })
        .catch(() => {
          // Ignore unsupported environments
        });
    }

    const standaloneQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = () => {
      if (detectInstalledOrInApp()) {
        setIsInstalled(true);
      }
    };

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
      try {
        sessionStorage.setItem(IN_APP_SESSION_KEY, '1');
      } catch {
        // Ignore storage error
      }
    };

    const handleApkUpdated = () => {
      void refreshApkStatus();
    };

    void refreshApkStatus();

    standaloneQuery.addEventListener?.('change', handleDisplayModeChange);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('studynow-apk-updated', handleApkUpdated);

    return () => {
      standaloneQuery.removeEventListener?.('change', handleDisplayModeChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('studynow-apk-updated', handleApkUpdated);
    };
  }, [refreshApkStatus]);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    inIframe,
    apkStatus,
    refreshApkStatus,
    install,
  };
}
