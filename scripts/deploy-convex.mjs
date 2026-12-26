import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const EXPECTED_DEPLOYMENT_SLUG = 'famous-emu-297';
const EXPECTED_PUBLIC_URL = 'https://famous-emu-297.convex.cloud';
const DEPLOY_KEY_PATTERN = /^prod:famous-emu-297\|[A-Za-z0-9._+/=-]+$/;

function readKeyFromLocalEnvFiles() {
  for (const fileName of ['.env.local', '.env']) {
    const fullPath = path.resolve(process.cwd(), fileName);
    if (!fs.existsSync(fullPath)) continue;
    const raw = fs.readFileSync(fullPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      if (key !== 'CONVEX_DEPLOY_KEY') continue;
      let val = trimmed.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      if (val) return val;
    }
  }
  return '';
}

function main() {
  const configuredPublicUrl = process.env.VITE_CONVEX_URL?.trim();
  if (configuredPublicUrl && configuredPublicUrl !== EXPECTED_PUBLIC_URL) {
    console.error(
      `Error: VITE_CONVEX_URL apunta a un despliegue distinto al autorizado (${EXPECTED_PUBLIC_URL}).`
    );
    process.exit(1);
  }

  const hasExplicitEnvVar = Object.prototype.hasOwnProperty.call(
    process.env,
    'CONVEX_DEPLOY_KEY'
  );
  const deployKey = hasExplicitEnvVar
    ? process.env.CONVEX_DEPLOY_KEY?.trim() ?? ''
    : readKeyFromLocalEnvFiles();

  if (!deployKey) {
    console.error(
      'Error: Falta el Secret CONVEX_DEPLOY_KEY en el entorno de ejecución.'
    );
    console.error(
      `Configura en Secrets o .env (ignorado por git) una clave de despliegue de producción exclusiva para ${EXPECTED_DEPLOYMENT_SLUG} (nunca en .env.example ni variables VITE_*).`
    );
    process.exit(1);
  }

  if (!DEPLOY_KEY_PATTERN.test(deployKey)) {
    console.error(
      `Error: CONVEX_DEPLOY_KEY no corresponde a una clave de producción válida para ${EXPECTED_DEPLOYMENT_SLUG}. Se cancela el despliegue para evitar apuntar o crear otro proyecto.`
    );
    process.exit(1);
  }

  console.log(
    `Iniciando despliegue seguro de Convex únicamente hacia ${EXPECTED_DEPLOYMENT_SLUG} (${EXPECTED_PUBLIC_URL})...`
  );

  const npxCmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const result = spawnSync(
    npxCmd,
    ['convex', 'deploy', '--yes'],
    {
      cwd: path.resolve(process.cwd()),
      stdio: 'inherit',
      env: {
        ...process.env,
        CONVEX_DEPLOY_KEY: deployKey,
      },
    }
  );

  if (result.error) {
    console.error('Error al ejecutar Convex CLI:', result.error.message);
    process.exit(1);
  }

  if (typeof result.status === 'number' && result.status !== 0) {
    process.exit(result.status);
  }

  console.log(
    `Despliegue de Convex completado sobre ${EXPECTED_DEPLOYMENT_SLUG}.`
  );
}

main();
