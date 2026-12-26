import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { createServer } from 'vite';

const execFileAsync = promisify(execFile);

const CHROME_BIN =
  '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell';

const OUT_DIR = path.resolve(
  process.cwd(),
  '.aistudio/artifacts/brain/2806d37b-543d-4383-af4d-cba278032301/visual-review'
);

const VIEWS = [
  'dashboard',
  'catalog-legislacion',
  'catalog-discursos',
  'upload-classify',
  'upload-preview',
  'highlights',
  'security',
];

const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 960 },
  { name: 'mobile', width: 390, height: 844 },
];

async function main() {
  if (!fs.existsSync(CHROME_BIN)) {
    throw new Error(`No se encontró chrome-headless-shell en ${CHROME_BIN}`);
  }
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const server = await createServer({
    root: process.cwd(),
    server: {
      port: 0,
      host: '127.0.0.1',
      hmr: false,
      watch: null,
    },
    logLevel: 'error',
  });

  try {
    await server.listen();
    const addr = server.httpServer?.address();
    if (!addr || typeof addr === 'string') {
      throw new Error('No se pudo obtener el puerto efímero de Vite.');
    }
    const baseUrl = `http://127.0.0.1:${addr.port}/scripts/visual-harness/index.html`;

    for (const view of VIEWS) {
      for (const vp of VIEWPORTS) {
        const outFile = path.join(OUT_DIR, `${view}-${vp.name}.png`);
        const url = `${baseUrl}?view=${encodeURIComponent(view)}`;
        await execFileAsync(
          CHROME_BIN,
          [
            '--headless',
            '--no-sandbox',
            '--disable-gpu',
            '--hide-scrollbars',
            `--window-size=${vp.width},${vp.height}`,
            '--virtual-time-budget=3000',
            `--screenshot=${outFile}`,
            url,
          ],
          { timeout: 30000 }
        );
        console.log(`Captured ${path.basename(outFile)}`);
      }
    }
  } finally {
    await server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
