import { useCallback, useEffect, useRef, useState } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

export interface PwaStatus {
  isOnline: boolean;
  isStandalone: boolean;
  canInstall: boolean;
  offlineReady: boolean;
  needRefresh: boolean;
  promptInstall: () => Promise<void>;
  applyUpdate: () => void;
}

function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const mediaStandalone =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const navigatorStandalone =
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
  return mediaStandalone || navigatorStandalone;
}

/**
 * Tracks network reachability, standalone install prompt availability, and
 * offline precache Service Worker lifecycle updates in production builds.
 */
export function usePwaStatus(): PwaStatus {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(detectStandaloneMode);
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [offlineReady, setOfflineReady] = useState<boolean>(false);
  const [needRefresh, setNeedRefresh] = useState<boolean>(false);

  const registrationRef = useRef<ServiceWorkerRegistration | null>(null);
  const expectingReloadRef = useRef<boolean>(false);
  const hasReloadedRef = useRef<boolean>(false);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      registrationRef.current?.update().catch(() => {});
    };
    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = () => {
      setIsStandalone(detectStandaloneMode());
    };
    mediaQuery?.addEventListener('change', handleDisplayModeChange);

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsStandalone(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      mediaQuery?.removeEventListener('change', handleDisplayModeChange);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      return;
    }

    let cancelled = false;
    let activeRegistration: ServiceWorkerRegistration | null = null;
    let cleanupUpdateFound: (() => void) | null = null;

    if (navigator.serviceWorker.controller) {
      setOfflineReady(true);
    }

    const handleControllerChange = () => {
      if (expectingReloadRef.current && !hasReloadedRef.current) {
        hasReloadedRef.current = true;
        window.location.reload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);

    const bindRegistration = (registration: ServiceWorkerRegistration) => {
      registrationRef.current = registration;
      activeRegistration = registration;

      if (registration.waiting) {
        setNeedRefresh(true);
      } else if (navigator.serviceWorker.controller) {
        setOfflineReady(true);
      }

      const handleUpdateFound = () => {
        const installing = registration.installing;
        if (!installing) return;

        const handleStateChange = () => {
          if (cancelled || installing.state !== 'installed') return;
          if (navigator.serviceWorker.controller) {
            setNeedRefresh(true);
          } else {
            setOfflineReady(true);
          }
        };

        installing.addEventListener('statechange', handleStateChange);
      };

      registration.addEventListener('updatefound', handleUpdateFound);
      cleanupUpdateFound = () => {
        registration.removeEventListener('updatefound', handleUpdateFound);
      };
    };

    const registerSw = () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './' })
        .then((registration) => {
          if (cancelled) return;
          bindRegistration(registration);
        })
        .catch(() => {
          // Service Worker registration can fail on insecure origins; ignore gracefully.
        });
    };

    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('load', registerSw);
      navigator.serviceWorker.removeEventListener(
        'controllerchange',
        handleControllerChange
      );
      cleanupUpdateFound?.();
      if (registrationRef.current === activeRegistration) {
        registrationRef.current = null;
      }
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!deferredPrompt) return;
    try {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
    } catch {
      setDeferredPrompt(null);
    }
  }, [deferredPrompt]);

  const applyUpdate = useCallback(() => {
    const waiting = registrationRef.current?.waiting;
    if (!waiting) return;
    expectingReloadRef.current = true;
    waiting.postMessage({ type: 'SKIP_WAITING' });
  }, []);

  return {
    isOnline,
    isStandalone,
    canInstall: deferredPrompt !== null,
    offlineReady,
    needRefresh,
    promptInstall,
    applyUpdate,
  };
}
