export const SW_CACHE_PREFIX = 'comundoc-admin-shell-';

export const PRECACHE_STATIC_PUBLIC_PATHS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
  '/assets/aistudio/ComunDoc_Icono_Refinado_b8e595e5.png',
] as const;

const ALLOWED_ASSET_EXTENSIONS = ['.js', '.css', '.png', '.svg', '.woff2'] as const;

export function isAllowedDistAssetFile(relativeAssetPath: string): boolean {
  const normalized = relativeAssetPath.replace(/^\/+/, '').toLowerCase();
  if (!normalized.startsWith('assets/')) return false;
  if (normalized.includes('..')) return false;
  if (normalized.endsWith('.json') || normalized.endsWith('.txt') || normalized.endsWith('.map')) {
    return false;
  }
  return ALLOWED_ASSET_EXTENSIONS.some((ext) => normalized.endsWith(ext));
}

export interface StaticRequestCheckInput {
  requestUrl: string;
  method: string;
  swOrigin: string;
  hasAuthorizationHeader?: boolean;
  mode?: string;
}

/**
 * Regla estricta del Service Worker:
 * Permite ÚNICAMENTE GET del mismo origen para el shell estático y assets propios.
 * Rechaza Convex, APIs, POST/PUT, TXT, JSON, cabeceras Authorization y queries.
 */
export function isCacheableStaticRequest(input: StaticRequestCheckInput): boolean {
  if (input.method.toUpperCase() !== 'GET') return false;
  if (input.hasAuthorizationHeader) return false;

  let parsed: URL;
  try {
    parsed = new URL(input.requestUrl, input.swOrigin);
  } catch {
    return false;
  }

  if (parsed.origin !== input.swOrigin) return false;
  if (parsed.search && parsed.search.length > 0) return false;

  const lowerPath = parsed.pathname.toLowerCase();
  if (
    lowerPath === '/sw.js' ||
    lowerPath.startsWith('/api/') ||
    lowerPath.endsWith('.txt') ||
    lowerPath.endsWith('.json') ||
    lowerPath.endsWith('.map')
  ) {
    return false;
  }

  if ((PRECACHE_STATIC_PUBLIC_PATHS as readonly string[]).includes(parsed.pathname)) {
    return true;
  }

  if (parsed.pathname.startsWith('/assets/') && isAllowedDistAssetFile(parsed.pathname)) {
    return true;
  }

  if (input.mode === 'navigate' && !parsed.pathname.split('/').pop()?.includes('.')) {
    return true;
  }

  return false;
}
