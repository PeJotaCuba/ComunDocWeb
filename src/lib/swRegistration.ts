export async function registerComunDocServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  const env = (import.meta as { env?: { PROD?: boolean } }).env;
  if (!env?.PROD || !window.isSecureContext) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', {
      scope: '/',
      updateViaCache: 'none',
    });

    const checkUpdate = () => {
      void registration.update().catch(() => undefined);
    };

    window.addEventListener('online', checkUpdate);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        checkUpdate();
      }
    });

    return registration;
  } catch {
    return null;
  }
}
