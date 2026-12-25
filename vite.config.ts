import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import crypto from 'node:crypto';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {
  isAllowedDistAssetFile,
  PRECACHE_STATIC_PUBLIC_PATHS,
  SW_CACHE_PREFIX,
} from './src/lib/swPolicy';

function walkDirRelative(baseDir: string, currentDir = baseDir): string[] {
  if (!fs.existsSync(currentDir)) return [];
  const entries = fs.readdirSync(currentDir, {withFileTypes: true});
  const files: string[] = [];
  for (const entry of entries) {
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkDirRelative(baseDir, full));
    } else if (entry.isFile()) {
      files.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return files;
}

function renderServiceWorkerSource(cacheName: string, precacheUrls: string[]): string {
  const urlsJson = JSON.stringify(precacheUrls, null, 2);
  return `/* ComunDoc Admin - Versioned Static Shell Service Worker */
/* Precarga unicamente el shell estatico minimo. Nunca cachea Convex, documentos, TXT, JSON ni tokens. */
const CACHE_NAME = ${JSON.stringify(cacheName)};
const PRECACHE_URLS = ${urlsJson};
const PRECACHE_SET = new Set(PRECACHE_URLS);

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.headers.has('authorization')) return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (url.search && url.search.length > 0) return;

  const lowerPath = url.pathname.toLowerCase();
  if (
    lowerPath === '/sw.js' ||
    lowerPath.startsWith('/api/') ||
    lowerPath.endsWith('.txt') ||
    lowerPath.endsWith('.json') ||
    lowerPath.endsWith('.map')
  ) {
    return;
  }

  if (req.mode === 'navigate') {
    const lastSeg = url.pathname.split('/').pop() || '';
    if (!lastSeg.includes('.')) {
      event.respondWith(
        fetch(req).catch(() => caches.match('/index.html'))
      );
      return;
    }
  }

  if (!PRECACHE_SET.has(url.pathname)) {
    return;
  }

  event.respondWith(
    caches.match(url.pathname).then((cached) => cached || fetch(req))
  );
});
`;
}

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      {
        name: 'generate-comundoc-sw',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          if (!fs.existsSync(distDir)) return;

          const allDistFiles = walkDirRelative(distDir);
          const assetPaths = allDistFiles
            .filter((rel) => isAllowedDistAssetFile(rel))
            .map((rel) => `/${rel}`)
            .sort();

          const staticCandidates = PRECACHE_STATIC_PUBLIC_PATHS.filter((p) => {
            if (p === '/') return fs.existsSync(path.join(distDir, 'index.html'));
            return fs.existsSync(path.join(distDir, p.slice(1)));
          });

          const precacheUrls = Array.from(new Set([...staticCandidates, ...assetPaths]));
          const hash = crypto.createHash('sha256');
          for (const urlPath of precacheUrls) {
            hash.update(urlPath);
            const relFile = urlPath === '/' ? 'index.html' : urlPath.slice(1);
            const absFile = path.join(distDir, relFile);
            if (fs.existsSync(absFile)) {
              hash.update(fs.readFileSync(absFile));
            }
          }
          const version = hash.digest('hex').slice(0, 12);
          const swSource = renderServiceWorkerSource(`${SW_CACHE_PREFIX}${version}`, precacheUrls);
          fs.writeFileSync(path.join(distDir, 'sw.js'), swSource, 'utf8');
        },
      },
    ],
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
