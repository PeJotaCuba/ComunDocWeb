import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildInitialMetadata,
  decodeUtf8Strict,
  parseDocumentText,
} from '../src/lib/documentParser.ts';
import {
  applyManifestToMetadata,
  findManifestMatch,
  parseManifestJson,
} from '../src/lib/manifest.ts';
import { ConvexError } from 'convex/values';
import {
  createConvexComunDocClient,
  extractConvexErrorMessage,
  type ComunDocBackendClient,
} from '../src/lib/convexClient.ts';
import {
  createDeviceAuthService,
  detectDeviceAuthErrorCode,
  DeviceAuthError,
} from '../src/lib/deviceAuth.ts';
import {
  base64UrlToBytes,
  canonicalizeOperationArgs,
  computeDeviceIdFromPublicKey,
  computeOperationArgsHash,
  generateDeviceIdentity,
  signChallengeUtf8,
  verifyChallengeSignature,
} from '../src/lib/deviceCrypto.ts';
import type {
  DeviceIdentityStore,
  StoredDeviceRecord,
} from '../src/lib/deviceStore.ts';
import {
  evaluateDeviceSecurityGate,
  SECURITY_PENDING_MESSAGE,
} from '../src/lib/originPolicy.ts';
import {
  computeHoldProgress,
  HOLD_REVEAL_DURATION_MS,
  HoldToRevealController,
} from '../src/lib/holdGesture.ts';
import {
  validatePinInput,
  validateRecoveryKey,
  validateStrongPassword,
} from '../src/lib/credentialPolicy.ts';
import {
  processPublishForItem,
  processSaveDraftForItem,
} from '../src/lib/publishWorkflow.ts';
import { sha256FromBytes, sha256FromText } from '../src/lib/sha256.ts';
import {
  buildImportPayload,
  utf8ByteLength,
  validateMetadataAndParse,
} from '../src/lib/validation.ts';
import {
  ALLOWED_CATEGORY_SLUGS,
  CONVEX_DEPLOYMENT_URL,
  LIMITS,
  type CatalogDocument,
  type CategoryItem,
  type DeviceLimitValue,
  type DocumentVersion,
  type QueueItem,
} from '../src/types/comundoc.ts';
import {
  computeMissingCategories,
  initializeMissingCategories,
} from '../src/lib/categoriesCatalog.ts';
import { isCacheableStaticRequest } from '../src/lib/swPolicy.ts';

function createMemoryDeviceStore(): DeviceIdentityStore {
  let saved: StoredDeviceRecord | null = null;
  return {
    async readIdentity() {
      return saved;
    },
    async getOrCreateIdentity() {
      if (saved) {
        return { identity: saved, persistedStorage: true, newlyCreated: false };
      }
      const generated = await generateDeviceIdentity();
      saved = {
        id: 'primary',
        ...generated,
      };
      return { identity: saved, persistedStorage: true, newlyCreated: true };
    },
  };
}

function runHoldGestureTests() {
  let revealedCount = 0;
  let nextId = 1;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();

  const controller = new HoldToRevealController(
    () => {
      revealedCount += 1;
    },
    HOLD_REVEAL_DURATION_MS,
    {
      setTimeout(fn, ms) {
        const id = nextId++;
        scheduled.set(id, { fn, ms });
        return id;
      },
      clearTimeout(handle) {
        scheduled.delete(handle as number);
      },
    }
  );

  // Soltar antes de 5s cancela y limpia temporizador
  controller.start('pointer');
  assert.equal(controller.isHolding(), true);
  assert.equal(scheduled.size, 1);
  assert.equal([...scheduled.values()][0].ms, 5000);
  controller.cancel();
  assert.equal(controller.isHolding(), false);
  assert.equal(scheduled.size, 0);
  assert.equal(revealedCount, 0);

  // Repetición de teclado no reinicia el temporizador
  controller.start('keyboard');
  const firstHandle = [...scheduled.keys()][0];
  controller.start('keyboard');
  assert.equal([...scheduled.keys()][0], firstHandle);
  assert.equal(scheduled.size, 1);
  const fn = scheduled.get(firstHandle)!.fn;
  scheduled.delete(firstHandle);
  fn();
  assert.equal(revealedCount, 1);
  assert.equal(controller.isHolding(), false);

  // Pointercancel limpia sin revelar
  controller.start('pointer');
  controller.cancel();
  assert.equal(revealedCount, 1);
  assert.equal(scheduled.size, 0);

  // Cálculo de barra de avance y descontador en segundos
  assert.deepEqual(computeHoldProgress(0, 5000), {
    progressPercent: 0,
    remainingSeconds: 5,
  });
  assert.deepEqual(computeHoldProgress(2500, 5000), {
    progressPercent: 50,
    remainingSeconds: 3,
  });
  assert.deepEqual(computeHoldProgress(4200, 5000), {
    progressPercent: 84,
    remainingSeconds: 1,
  });
  assert.deepEqual(computeHoldProgress(5000, 5000), {
    progressPercent: 100,
    remainingSeconds: 0,
  });

  console.log('PASS hold_gesture_tests');
}

function runCredentialPolicyTests() {
  // PIN 6-12 dígitos
  assert.equal(validatePinInput('123456'), null);
  assert.equal(validatePinInput('123456789012'), null);
  assert.notEqual(validatePinInput('12345'), null);
  assert.notEqual(validatePinInput('1234567890123'), null);
  assert.notEqual(validatePinInput('12a456'), null);

  // Contraseña fuerte >= 12 caracteres
  assert.equal(validateStrongPassword('ComunDoc!2026'), null);
  assert.notEqual(validateStrongPassword('Corta!1a'), null);
  assert.notEqual(validateStrongPassword('solominusc123!'), null);
  assert.notEqual(validateStrongPassword('SOLOMAYUSC123!'), null);
  assert.notEqual(validateStrongPassword('SinSimbolos123'), null);

  // Clave de recuperación 22 dígitos
  assert.equal(validateRecoveryKey('1234567890123456789012'), null);
  assert.equal(validateRecoveryKey('12345 67890-12345 67890 12'), null);
  assert.notEqual(validateRecoveryKey('123456789012345678901'), null);
  assert.notEqual(validateRecoveryKey('123456789012345678901A'), null);

  console.log('PASS credential_policy_tests');
}

function runOriginPolicyTests() {
  const finalOrigin = 'https://admin.comundoc.org';

  // Fail-closed: endpoint faltante / error
  const unavailable = evaluateDeviceSecurityGate(null, finalOrigin, 'not found');
  assert.equal(unavailable.allowed, false);
  assert.equal(unavailable.message, SECURITY_PENDING_MESSAGE);

  // Fail-closed: configured false, origin/recovery missing, o sin allowedOrigin
  assert.equal(
    evaluateDeviceSecurityGate(
      { configured: false, enforcementEnabled: true, allowedOrigin: finalOrigin },
      finalOrigin
    ).allowed,
    false
  );
  assert.equal(
    evaluateDeviceSecurityGate(
      {
        configured: true,
        enforcementEnabled: true,
        allowedOriginConfigured: false,
        recoveryKeyConfigured: true,
        allowedOrigin: finalOrigin,
      },
      finalOrigin
    ).allowed,
    false
  );
  assert.equal(
    evaluateDeviceSecurityGate(
      {
        configured: true,
        enforcementEnabled: true,
        allowedOriginConfigured: true,
        recoveryKeyConfigured: false,
        allowedOrigin: finalOrigin,
      },
      finalOrigin
    ).allowed,
    false
  );
  assert.equal(
    evaluateDeviceSecurityGate(
      { configured: true, enforcementEnabled: true },
      finalOrigin
    ).allowed,
    false
  );

  // Rechaza preview .run.app y localhost incluso si allowedOrigin coincidiera o en transición
  assert.equal(
    evaluateDeviceSecurityGate(
      {
        configured: true,
        enforcementEnabled: true,
        allowedOrigin: 'https://ais-dev-example.us-west2.run.app',
      },
      'https://ais-dev-example.us-west2.run.app'
    ).allowed,
    false
  );
  assert.equal(
    evaluateDeviceSecurityGate(
      {
        configured: true,
        enforcementEnabled: false,
        allowedOrigin: 'https://ais-dev-example.us-west2.run.app',
      },
      'https://ais-dev-example.us-west2.run.app'
    ).allowed,
    false
  );
  assert.equal(
    evaluateDeviceSecurityGate(
      {
        configured: true,
        enforcementEnabled: true,
        allowedOrigin: 'https://localhost:3000',
      },
      'https://localhost:3000'
    ).allowed,
    false
  );
  assert.equal(
    evaluateDeviceSecurityGate(
      {
        configured: true,
        enforcementEnabled: true,
        allowedOrigin: 'http://admin.comundoc.org',
      },
      'http://admin.comundoc.org'
    ).allowed,
    false
  );

  // Rechaza origen distinto
  assert.equal(
    evaluateDeviceSecurityGate(
      { configured: true, enforcementEnabled: true, allowedOrigin: finalOrigin },
      'https://otro.comundoc.org'
    ).allowed,
    false
  );

  // Modo transición seguro: permite coincidencia HTTPS exacta pero exige DeviceAuth en cliente
  const transition = evaluateDeviceSecurityGate(
    {
      configured: true,
      enforcementEnabled: false,
      allowedOriginConfigured: true,
      recoveryKeyConfigured: true,
      allowedOrigin: finalOrigin,
    },
    finalOrigin
  );
  assert.equal(transition.allowed, true);
  assert.equal(transition.enforcementMode, 'transition');
  assert.equal(transition.allowedOrigin, finalOrigin);

  // Modo estricto: permite exclusivamente coincidencia exacta HTTPS definitiva
  const ok = evaluateDeviceSecurityGate(
    {
      configured: true,
      enforcementEnabled: true,
      allowedOriginConfigured: true,
      recoveryKeyConfigured: true,
      allowedOrigin: finalOrigin,
    },
    finalOrigin
  );
  assert.equal(ok.allowed, true);
  assert.equal(ok.enforcementMode, 'strict');
  assert.equal(ok.allowedOrigin, finalOrigin);

  console.log('PASS origin_fail_closed_tests');
}

async function runCryptoAndCanonicalTests() {
  const store = createMemoryDeviceStore();
  const first = await store.getOrCreateIdentity();
  const second = await store.getOrCreateIdentity();

  assert.equal(first.newlyCreated, true);
  assert.equal(second.newlyCreated, false);
  assert.equal(first.identity.deviceId, second.identity.deviceId);
  assert.equal(first.identity.privateKey.extractable, false);
  assert.equal(first.identity.publicKey.extractable, true);

  const recomputedId = await computeDeviceIdFromPublicKey(first.identity.publicKey);
  assert.equal(first.identity.deviceId, recomputedId);
  assert.match(first.identity.deviceId, /^[0-9a-f]{64}$/);

  // Firma raw IEEE-P1363 base64url sobre UTF-8 exacto con tildes
  const challenge = 'desafío-UTF8-ComunDoc-ñ-2026:v1';
  const sig = await signChallengeUtf8(first.identity.privateKey, challenge);
  assert.ok(!sig.includes('=') && !sig.includes('+') && !sig.includes('/'));
  assert.equal(base64UrlToBytes(sig).byteLength, 64);
  assert.equal(
    await verifyChallengeSignature(first.identity.publicKeyJwk, challenge, sig),
    true
  );
  assert.equal(
    await verifyChallengeSignature(
      first.identity.publicKeyJwk,
      `${challenge}!`,
      sig
    ),
    false
  );

  // Canonicalización JSON recursiva sin sessionToken ni operationGrant
  const argsA = {
    sessionToken: 'tok-ignore-1',
    operationGrant: 'grant-ignore-1',
    z: 1,
    undef: undefined,
    nested: { b: 2, a: [{ y: 'ok', x: 'hi' }, 'keep-order'] },
  };
  const argsB = {
    sessionToken: 'tok-ignore-2',
    operationGrant: 'grant-ignore-2',
    nested: { a: [{ x: 'hi', y: 'ok' }, 'keep-order'], b: 2 },
    z: 1,
  };
  assert.equal(canonicalizeOperationArgs(argsA), canonicalizeOperationArgs(argsB));
  assert.equal(
    await computeOperationArgsHash(argsA),
    await computeOperationArgsHash(argsB)
  );
  assert.ok(!canonicalizeOperationArgs(argsA).includes('sessionToken'));
  assert.ok(!canonicalizeOperationArgs(argsA).includes('operationGrant'));

  console.log('PASS crypto_canonical_tests');
}

function runParserTests() {
  const sample = `COMUNDOC/1
Título: Constitución sintética de prueba
Categoría: legislación
Autor: Órgano de Prueba
Fecha: 2026-01-15
Fuente: Boletín Oficial de Prueba
URL: https://example.org/doc
Versión: v1.0
---CONTENIDO---
[Página 1]
TÍTULO I
Principios fundamentales con tildes: á, é, í, ó, ú, ñ, ü.

CAPÍTULO I
Disposiciones generales de organización.

[Página 2]
SECCIÓN 1
Alcance institucional.

ARTÍCULO 1. El texto en la misma línea se conserva completo y separado del encabezado.
Segundo renglón del mismo párrafo.

Párrafo adicional separado por línea en blanco.

# Encabezado Markdown nivel 1
Cuerpo bajo encabezado Markdown 1.

## Encabezado Markdown nivel 2
Cuerpo bajo encabezado Markdown 2.

### Encabezado Markdown nivel 3
Cuerpo bajo encabezado Markdown 3.

ANEXO I
Contenido del anexo de prueba.

DISPOSICIÓN FINAL PRIMERA
Contenido de la disposición final.`;

  const res = parseDocumentText(sample, 'prueba.txt');
  assert.equal(res.hasComundocHeader, true);
  assert.equal(res.headerMetadata.categorySlug, 'legislacion');
  assert.equal(res.pageCount, 2);
  assert.ok(!res.normalizedContent.includes('COMUNDOC/1'));
  assert.ok(res.sections.every((s) => !s.body.includes('[Página')));
  const art1 = res.sections.find((s) => s.hierarchyLevel === 'article');
  assert.ok(art1 && art1.body.startsWith('El texto en la misma línea'));
  assert.equal(art1.pageReference, 'Pág. 2');
  assert.equal(
    res.sections.filter((s) => s.heading.startsWith('Encabezado Markdown')).length,
    3
  );

  const initialMeta = buildInitialMetadata(res);
  assert.equal(initialMeta.legislationStatus, '');

  const badHeader = parseDocumentText(
    'COMUNDOC/1\nTítulo: Sin separador\nTexto',
    'bad.txt'
  );
  assert.ok(
    badHeader.issues.some((i) => i.code === 'COMUNDOC_HEADER_MISSING_SEPARATOR')
  );

  // 245 secciones estilo Constitución
  const constParts = [
    ...Array.from(
      { length: 5 },
      (_, i) => `[Página ${i + 1}]\nTÍTULO ${i + 1}\nResumen ${i + 1}.`
    ),
    ...Array.from(
      { length: 240 },
      (_, i) => `ARTÍCULO ${i + 1}. Contenido sintético ${i + 1}.`
    ),
  ];
  const constRes = parseDocumentText(constParts.join('\n\n'), 'const.txt');
  assert.equal(constRes.sections.length, 245);
  assert.equal(constRes.issues.filter((i) => i.level === 'error').length, 0);

  // 203 secciones estilo Transformaciones
  const transfParts = Array.from(
    { length: 203 },
    (_, i) => `## Lineamiento ${i + 1}\nDescripción sintética ${i + 1}.`
  );
  const transfRes = parseDocumentText(transfParts.join('\n\n'), 'transf.txt');
  assert.equal(transfRes.sections.length, 203);
  assert.equal(transfRes.issues.filter((i) => i.level === 'error').length, 0);

  // Bloque > 60 KB dividido sin truncar
  const para = 'Texto repetido para probar división segura por párrafos áéíóúñ. '.repeat(250);
  assert.ok(utf8ByteLength(para) < LIMITS.MAX_SECTION_BODY_BYTES);
  const bigRes = parseDocumentText(
    `CAPÍTULO I\n${[para, para, para, para, para].join('\n\n')}`,
    'grande.txt'
  );
  assert.ok(bigRes.sections.length >= 2);
  assert.ok(bigRes.sections.every((s) => s.bodyBytes <= LIMITS.MAX_SECTION_BODY_BYTES));
  assert.equal(
    bigRes.sections.map((s) => s.body).join('\n\n'),
    [para, para, para, para, para].map((p) => p.trim()).join('\n\n')
  );

  // Párrafo único > 60 KB error sin truncar
  const hugeRes = parseDocumentText(
    `CAPÍTULO I\n${'A'.repeat(LIMITS.MAX_SECTION_BODY_BYTES + 128)}`,
    'huge.txt'
  );
  assert.ok(hugeRes.issues.some((i) => i.code === 'SINGLE_PARAGRAPH_EXCEEDS_LIMIT'));

  // Encabezado > 180 chars error sin truncar
  const longHRes = parseDocumentText(
    `## ${'Encabezado largo '.repeat(15).trim()}\nCuerpo.`,
    'long.txt'
  );
  assert.ok(longHRes.issues.some((i) => i.code === 'HEADING_TOO_LONG'));

  // > 250 secciones error sin truncar
  const overRes = parseDocumentText(
    Array.from({ length: 255 }, (_, i) => `ARTÍCULO ${i + 1}. T.`).join('\n\n'),
    'over.txt'
  );
  assert.equal(overRes.sections.length, 255);
  assert.ok(overRes.issues.some((i) => i.code === 'TOO_MANY_SECTIONS'));

  // Manifiesto JSON opcional
  const manifest = parseManifestJson(
    JSON.stringify({
      documents: [
        {
          preparedTextFile: 'docs/prueba.txt',
          title: 'Desde manifiesto',
          categorySlug: 'discursos',
          versionLabel: 'v2.0',
        },
      ],
    })
  );
  const match = findManifestMatch('prueba.txt', manifest.entries);
  assert.ok(match);
  assert.equal(applyManifestToMetadata(initialMeta, match!).title, 'Desde manifiesto');

  // Payload sin null
  const payload = buildImportPayload({
    sessionToken: 'tok-test',
    metadata: initialMeta,
    sections: res.sections.slice(0, 2).map((s) => ({
      orderIndex: s.orderIndex,
      heading: s.heading,
      body: s.body,
      pageReference: s.pageReference,
      hierarchyLevel: s.hierarchyLevel,
    })),
    status: 'borrador',
    sourceFileName: 'prueba.txt',
    sourceFileSizeBytes: 1200,
    sourceFileSha256: 'abc',
    contentSha256: 'def',
  });
  for (const [, val] of Object.entries(payload)) {
    assert.notEqual(val, null);
    assert.notEqual(val, undefined);
  }
  assert.equal('legislationStatus' in payload, false);
  assert.throws(() => decodeUtf8Strict(new Uint8Array([0xff, 0xfe, 0xfd])));

  console.log('PASS parser_regression_tests (11/11)');
}

async function runFullDeviceAuthAndEditorialMockTests() {
  const testOrigin = 'https://admin.comundoc.org';
  const serverRecoveryKey = '9876543210987654321098'; // Solo en mock aislado

  interface MockDeviceEntry {
    deviceId: string;
    publicKeyJwk: string;
    label: string;
    allowedOrigin: string;
    status: 'active' | 'revoked';
    enrolledAt: number;
    lastUsedAt: number;
    revokedAt: number | null;
    revokedReason: string | null;
  }

  let maxActiveDevices: DeviceLimitValue = 3;
  const devicesLog: MockDeviceEntry[] = [];
  let activeSessions = new Map<string, { deviceId: string; expiresAt: number }>();
  let deviceChallenges = new Map<
    string,
    { challenge: string; deviceId: string; publicKeyJwk: string; used: boolean }
  >();
  let opChallenges = new Map<
    string,
    { challenge: string; sessionToken: string; origin: string; used: boolean }
  >();
  let unusedGrants = new Map<
    string,
    { sessionToken: string; operation: string; argsHash: string; origin: string }
  >();
  let usedGrantsLog: string[] = [];
  let pinConfigured = false;
  let passwordConfigured = true;
  let currentPassword = 'InitialStrong!2026';
  let currentPin: string | null = null;
  let tokenCounter = 1;
  let failUploadOnce = true;

  const categoriesStore = new Map<string, CategoryItem>([
    [
      'partido',
      {
        slug: 'partido',
        title: 'Partido (existente)',
        description: 'Descripción existente que no debe sobrescribirse.',
        sortOrder: 1,
      },
    ],
    [
      'legislacion',
      {
        slug: 'legislacion',
        title: 'Legislación (existente)',
        description: 'Descripción existente que no debe sobrescribirse.',
        sortOrder: 4,
      },
    ],
  ]);
  const docsStore = new Map<string, CatalogDocument>();
  const versionsStore = new Map<string, DocumentVersion[]>();
  const knownHashes = new Set<string>();
  const capturedOperations: Array<{ operation: string; grant: string }> = [];
  let failCategorySlugOnce: string | null = 'discursos';

  function getActiveDevice(deviceId: string): MockDeviceEntry | undefined {
    return devicesLog.find((d) => d.status === 'active' && d.deviceId === deviceId);
  }

  function getActiveDevices(): MockDeviceEntry[] {
    return devicesLog.filter((d) => d.status === 'active');
  }

  async function verifyAndConsumeGrant(
    sessionToken: string,
    operation: string,
    grant: string,
    argsWithoutTokens: Record<string, unknown>
  ) {
    const sess = activeSessions.get(sessionToken);
    assert.ok(sess, `Sesión revocada o inválida para ${operation}`);
    const dev = getActiveDevice(sess.deviceId);
    assert.ok(dev, `Navegador revocado para ${operation}`);
    const meta = unusedGrants.get(grant);
    assert.ok(meta, `operationGrant inexistente o ya reutilizado para ${operation}`);
    assert.equal(meta.sessionToken, sessionToken);
    assert.equal(meta.operation, operation);
    assert.equal(meta.origin, testOrigin);
    const expectedHash = await computeOperationArgsHash(argsWithoutTokens);
    assert.equal(meta.argsHash, expectedHash, `argsHash no coincide para ${operation}`);
    unusedGrants.delete(grant);
    usedGrantsLog.push(grant);
    capturedOperations.push({ operation, grant });
    return { sess, dev };
  }

  function issueSession(deviceId: string) {
    const token = `sess-${tokenCounter++}`;
    const expiresAt = Date.now() + 3_600_000;
    activeSessions.set(token, { deviceId, expiresAt });
    return {
      sessionToken: token,
      username: 'admin-sim',
      mustChangePassword: false,
      expiresAt,
      passwordChangedAt: Date.now(),
      deviceId,
      pinConfigured,
      passwordConfigured,
    };
  }

  const mockBackend: ComunDocBackendClient = {
    deploymentUrl: CONVEX_DEPLOYMENT_URL,
    async checkPublicConnection() {
      return ALLOWED_CATEGORY_SLUGS.map((slug) => ({ slug, name: slug }));
    },
    async getDeviceSecurityStatus() {
      const activeCount = getActiveDevices().length;
      return {
        configured: true,
        enforcementEnabled: true,
        allowedOriginConfigured: true,
        recoveryKeyConfigured: true,
        allowedOrigin: testOrigin,
        deviceEnrolled: activeCount > 0,
        activeDeviceCount: activeCount,
        maxActiveDevices,
        mustChangePassword: false,
      };
    },
    async beginDeviceChallenge({ devicePublicKeyJwk, origin, purpose }) {
      assert.equal(origin, testOrigin);
      assert.ok(devicePublicKeyJwk, 'Falta devicePublicKeyJwk');
      const parsedJwk = JSON.parse(devicePublicKeyJwk) as JsonWebKey;
      const pub = await crypto.subtle.importKey(
        'jwk',
        parsedJwk,
        { name: 'ECDSA', namedCurve: 'P-256' },
        true,
        ['verify']
      );
      const deviceId = await computeDeviceIdFromPublicKey(pub);
      const challengeId = `dch-${deviceChallenges.size + 1}`;
      const challenge = `comundoc:${purpose}:${challengeId}:áéíóú`;
      deviceChallenges.set(challengeId, {
        challenge,
        deviceId,
        publicKeyJwk: devicePublicKeyJwk,
        used: false,
      });
      return {
        challengeId,
        challenge,
        expiresAt: Date.now() + 60_000,
        deviceId,
      };
    },
    async signInDevice(args) {
      assert.equal(args.origin, testOrigin);
      const ch = deviceChallenges.get(args.challengeId);
      assert.ok(ch && !ch.used, 'Desafío inválido o reutilizado');
      assert.equal(args.devicePublicKeyJwk, ch.publicKeyJwk);
      ch.used = true;
      assert.equal(
        await verifyChallengeSignature(ch.publicKeyJwk, ch.challenge, args.signature),
        true
      );
      const okCred =
        (args.credentialType === 'pin' && currentPin && args.credential === currentPin) ||
        (args.credentialType !== 'pin' && args.credential === currentPassword) ||
        (args.credentialType === 'auto' && currentPin && args.credential === currentPin);
      assert.ok(okCred, 'Credencial inválida');

      const existing = getActiveDevice(ch.deviceId);
      if (existing) {
        existing.lastUsedAt = Date.now();
      } else {
        const active = getActiveDevices();
        if (active.length >= maxActiveDevices) {
          throw new Error('DEVICE_LIMIT_REACHED');
        }
        if (!args.confirmEnrollment) {
          throw new Error('ENROLLMENT_REQUIRED');
        }
        const now = Date.now();
        devicesLog.push({
          deviceId: ch.deviceId,
          publicKeyJwk: ch.publicKeyJwk,
          label: `Navegador ${devicesLog.length + 1}`,
          allowedOrigin: testOrigin,
          status: 'active',
          enrolledAt: now,
          lastUsedAt: now,
          revokedAt: null,
          revokedReason: null,
        });
      }

      return issueSession(ch.deviceId);
    },
    async recoverDevice(args) {
      assert.equal(args.origin, testOrigin);
      const ch = deviceChallenges.get(args.challengeId);
      assert.ok(ch && !ch.used);
      assert.equal(args.devicePublicKeyJwk, ch.publicKeyJwk);
      ch.used = true;
      assert.equal(
        await verifyChallengeSignature(ch.publicKeyJwk, ch.challenge, args.signature),
        true
      );
      if (args.recoveryKey !== serverRecoveryKey) {
        throw new Error('Clave de recuperación incorrecta.');
      }
      const now = Date.now();
      for (const dev of devicesLog) {
        if (dev.status === 'active') {
          dev.status = 'revoked';
          dev.revokedAt = now;
          dev.revokedReason = 'device_recovery';
        }
      }
      activeSessions.clear();
      devicesLog.push({
        deviceId: ch.deviceId,
        publicKeyJwk: ch.publicKeyJwk,
        label: 'Navegador recuperado',
        allowedOrigin: testOrigin,
        status: 'active',
        enrolledAt: now,
        lastUsedAt: now,
        revokedAt: null,
        revokedReason: null,
      });
      return issueSession(ch.deviceId);
    },
    async beginOperationChallenge({ sessionToken, origin }) {
      assert.equal(origin, testOrigin);
      const sess = activeSessions.get(sessionToken);
      assert.ok(sess && getActiveDevice(sess.deviceId), 'Sesión o dispositivo revocado');
      const challengeId = `och-${opChallenges.size + 1}`;
      const challenge = `op:${origin}:${challengeId}:áéíóú`;
      opChallenges.set(challengeId, {
        challenge,
        sessionToken,
        origin,
        used: false,
      });
      return {
        challengeId,
        challenge,
        expiresAt: Date.now() + 60_000,
      };
    },
    async authorizeOperation({
      sessionToken,
      challengeId,
      signature,
      operation,
      argsHash,
      origin,
    }) {
      const ch = opChallenges.get(challengeId);
      assert.ok(ch && !ch.used && ch.sessionToken === sessionToken);
      assert.equal(ch.origin, origin);
      assert.match(argsHash, /^[0-9a-f]{64}$/);
      ch.used = true;
      const sess = activeSessions.get(sessionToken);
      const dev = sess ? getActiveDevice(sess.deviceId) : undefined;
      assert.ok(dev, 'Navegador revocado al autorizar operación');
      assert.equal(
        await verifyChallengeSignature(dev.publicKeyJwk, ch.challenge, signature),
        true
      );
      const operationGrant = `grant-${usedGrantsLog.length + unusedGrants.size + 1}`;
      unusedGrants.set(operationGrant, {
        sessionToken,
        operation,
        argsHash,
        origin,
      });
      return { operationGrant };
    },
    async updateCredential(args) {
      const { sess } = await verifyAndConsumeGrant(
        args.sessionToken,
        'adminAuth:updateCredential',
        args.operationGrant,
        {
          currentCredentialType: args.currentCredentialType,
          newCredentialType: args.newCredentialType,
        }
      );
      if (args.newCredentialType === 'pin') {
        currentPin = args.newCredential;
        pinConfigured = true;
      } else {
        currentPassword = args.newCredential;
        passwordConfigured = true;
      }
      activeSessions.clear();
      return issueSession(sess.deviceId);
    },
    async listAuthorizedDevices({ sessionToken }) {
      const sess = activeSessions.get(sessionToken);
      const dev = sess ? getActiveDevice(sess.deviceId) : undefined;
      assert.ok(sess && dev, 'Sesión inválida en listAuthorizedDevices');
      const active = getActiveDevices();
      return {
        maxActiveDevices,
        maxAllowedLimit: 3,
        activeDeviceCount: active.length,
        currentDeviceId: sess.deviceId,
        devices: devicesLog.map((d) => ({
          deviceId: d.deviceId,
          label: d.label,
          allowedOrigin: d.allowedOrigin,
          status: d.status,
          enrolledAt: d.enrolledAt,
          lastUsedAt: d.lastUsedAt,
          revokedAt: d.revokedAt,
          revokedReason: d.revokedReason,
          isCurrent: d.deviceId === sess.deviceId,
        })),
      };
    },
    async updateDeviceLimit(args) {
      const cleanRevoke = (args.revokeDeviceIds ?? []).map((id) => id.trim()).filter(Boolean);
      const hashable: Record<string, unknown> = {
        maxActiveDevices: args.maxActiveDevices,
        ...(cleanRevoke.length > 0 ? { revokeDeviceIds: cleanRevoke } : {}),
      };
      const { sess } = await verifyAndConsumeGrant(
        args.sessionToken,
        'adminAuth:updateDeviceLimit',
        args.operationGrant,
        hashable
      );
      if (![1, 2, 3].includes(args.maxActiveDevices)) {
        throw new Error('INVALID_DEVICE_LIMIT');
      }
      const revokeSet = new Set(cleanRevoke);
      if (revokeSet.has(sess.deviceId)) {
        throw new Error('CANNOT_REVOKE_CURRENT_DEVICE');
      }
      const remaining = getActiveDevices().filter((d) => !revokeSet.has(d.deviceId));
      if (remaining.length > args.maxActiveDevices) {
        throw new Error('DEVICE_LIMIT_EXCEEDED');
      }
      const now = Date.now();
      let revokedCount = 0;
      for (const dev of devicesLog) {
        if (dev.status === 'active' && revokeSet.has(dev.deviceId)) {
          dev.status = 'revoked';
          dev.revokedAt = now;
          dev.revokedReason = 'admin_limit_selection';
          revokedCount += 1;
        }
      }
      for (const [tok, s] of activeSessions.entries()) {
        if (revokeSet.has(s.deviceId)) {
          activeSessions.delete(tok);
        }
      }
      maxActiveDevices = args.maxActiveDevices;
      return {
        maxActiveDevices,
        activeDeviceCount: remaining.length,
        revokedCount,
      };
    },
    async revokeAuthorizedDevice(args) {
      const { sess } = await verifyAndConsumeGrant(
        args.sessionToken,
        'adminAuth:revokeAuthorizedDevice',
        args.operationGrant,
        { targetDeviceId: args.targetDeviceId }
      );
      if (args.targetDeviceId === sess.deviceId) {
        throw new Error('CANNOT_REVOKE_CURRENT_DEVICE');
      }
      const target = getActiveDevice(args.targetDeviceId);
      assert.ok(target, 'DEVICE_NOT_FOUND');
      target.status = 'revoked';
      target.revokedAt = Date.now();
      target.revokedReason = 'admin_revoked';
      for (const [tok, s] of activeSessions.entries()) {
        if (s.deviceId === args.targetDeviceId) {
          activeSessions.delete(tok);
        }
      }
      return {
        revokedDeviceId: args.targetDeviceId,
        activeDeviceCount: getActiveDevices().length,
      };
    },
    async renameAuthorizedDevice(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminAuth:renameAuthorizedDevice',
        args.operationGrant,
        { targetDeviceId: args.targetDeviceId, label: args.label }
      );
      const target = getActiveDevice(args.targetDeviceId);
      assert.ok(target, 'DEVICE_NOT_FOUND');
      target.label = args.label;
      return { targetDeviceId: args.targetDeviceId, label: args.label };
    },
    async getSessionStatus({ sessionToken }) {
      const sess = activeSessions.get(sessionToken);
      const activeDev = sess ? getActiveDevice(sess.deviceId) : undefined;
      return {
        authenticated: Boolean(sess && activeDev),
        valid: Boolean(sess && activeDev),
        expiresAt: sess?.expiresAt,
      };
    },
    async signOut({ sessionToken }) {
      activeSessions.delete(sessionToken);
    },
    async listCategories({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      return Array.from(categoriesStore.values());
    },
    async upsertCategory(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminCatalog:upsertCategory',
        args.operationGrant,
        {
          slug: args.slug,
          title: args.title,
          description: args.description,
          sortOrder: args.sortOrder,
          status: args.status,
        }
      );
      if (failCategorySlugOnce === args.slug) {
        failCategorySlugOnce = null;
        throw new Error(`Fallo simulado individual en ${args.slug}`);
      }
      categoriesStore.set(args.slug, {
        slug: args.slug,
        title: args.title,
        description: args.description,
        sortOrder: args.sortOrder,
      });
      return { ok: true, slug: args.slug };
    },
    async listDocuments({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      return Array.from(docsStore.values());
    },
    async checkDuplicateFingerprint({ contentSha256, sourceFileSha256 }) {
      const hit =
        (contentSha256 && knownHashes.has(contentSha256)) ||
        (sourceFileSha256 && knownHashes.has(sourceFileSha256));
      return {
        isDuplicate: Boolean(hit),
        matches: hit ? [{ documentId: 'doc-1', title: 'Existente', status: 'publicado' }] : [],
      };
    },
    async listVersionsByDocument({ documentId }) {
      return versionsStore.get(documentId) || [];
    },
    async listSectionsByVersion() {
      return [];
    },
    async generateSourceUploadUrl(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:generateSourceUploadUrl',
        operationGrant,
        rest
      );
      return 'https://upload.sim.local/source';
    },
    async uploadSourceTextFile() {
      if (failUploadOnce) {
        failUploadOnce = false;
        throw new Error('Error temporal simulado');
      }
      return 'storage-sim-1';
    },
    async importDocumentWithSections(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:importDocumentWithSections',
        operationGrant,
        rest
      );
      assert.equal(args.status, 'borrador');
      const documentId = `doc-${docsStore.size + 1}`;
      const versionId = `ver-${docsStore.size + 1}`;
      docsStore.set(documentId, {
        _id: documentId,
        title: args.title,
        categorySlug: args.categorySlug,
        status: 'borrador',
        versionLabel: args.versionLabel,
        sectionCount: args.sections.length,
      });
      versionsStore.set(documentId, [
        {
          _id: versionId,
          documentId,
          versionLabel: args.versionLabel,
          status: 'borrador',
          sectionCount: args.sections.length,
        },
      ]);
      if (args.contentSha256) knownHashes.add(args.contentSha256);
      if (args.sourceFileSha256) knownHashes.add(args.sourceFileSha256);
      return { documentId, versionId, sectionCount: args.sections.length, isNewVersion: false };
    },
    async publishVersion(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminCatalog:publishVersion',
        args.operationGrant,
        { documentId: args.documentId, versionId: args.versionId }
      );
      const doc = docsStore.get(args.documentId);
      assert.ok(doc);
      doc.status = 'publicado';
      const vers = versionsStore.get(args.documentId) || [];
      const target = vers.find((v) => v._id === args.versionId);
      assert.ok(target);
      target.status = 'publicado';
      target.isActive = true;
      return { ok: true };
    },
    async invokeHomeHighlightMutation<TResult = unknown>(
      operation: `adminHomeHighlights:${string}`,
      args: Record<string, unknown> & {
        sessionToken: string;
        operationGrant: string;
      }
    ) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(sessionToken, operation, operationGrant, rest);
      return { ok: true } as TResult;
    },
  };

  // Navegador 1
  const store1 = createMemoryDeviceStore();
  const deviceAuth1 = createDeviceAuthService({ backend: mockBackend, store: store1 });

  // 1. Primer ingreso sin enrolamiento -> ENROLLMENT_REQUIRED
  await assert.rejects(
    () =>
      deviceAuth1.signInWithDevice({
        username: 'admin-sim',
        credential: currentPassword,
        credentialType: 'password',
        origin: testOrigin,
        confirmEnrollment: false,
      }),
    (err) => err instanceof DeviceAuthError && err.code === 'ENROLLMENT_REQUIRED'
  );

  // 2. Confirmar enrolamiento navegador 1
  const sess1 = await deviceAuth1.signInWithDevice({
    username: 'admin-sim',
    credential: currentPassword,
    credentialType: 'password',
    origin: testOrigin,
    confirmEnrollment: true,
  });
  assert.equal(sess1.pinConfigured, false);

  // 3. Navegadores 2 y 3 pueden enrolarse hasta el tope máximo de 3
  const store2 = createMemoryDeviceStore();
  const deviceAuth2 = createDeviceAuthService({ backend: mockBackend, store: store2 });
  await assert.rejects(
    () =>
      deviceAuth2.signInWithDevice({
        username: 'admin-sim',
        credential: currentPassword,
        credentialType: 'password',
        origin: testOrigin,
        confirmEnrollment: false,
      }),
    (err) => err instanceof DeviceAuthError && err.code === 'ENROLLMENT_REQUIRED'
  );
  const sess2Initial = await deviceAuth2.signInWithDevice({
    username: 'admin-sim',
    credential: currentPassword,
    credentialType: 'password',
    origin: testOrigin,
    confirmEnrollment: true,
  });

  const store3 = createMemoryDeviceStore();
  const deviceAuth3 = createDeviceAuthService({ backend: mockBackend, store: store3 });
  const sess3 = await deviceAuth3.signInWithDevice({
    username: 'admin-sim',
    credential: currentPassword,
    credentialType: 'password',
    origin: testOrigin,
    confirmEnrollment: true,
  });

  // 4. Navegador 4 supera límite 3 -> DEVICE_LIMIT_REACHED
  const store4 = createMemoryDeviceStore();
  const deviceAuth4 = createDeviceAuthService({ backend: mockBackend, store: store4 });
  await assert.rejects(
    () =>
      deviceAuth4.signInWithDevice({
        username: 'admin-sim',
        credential: currentPassword,
        credentialType: 'password',
        origin: testOrigin,
        confirmEnrollment: true,
      }),
    (err) => err instanceof DeviceAuthError && err.code === 'DEVICE_LIMIT_REACHED'
  );

  // 5. Desde Navegador 1: listar 3 dispositivos, renombrar Navegador 2, revocar Navegador 2
  const listed3 = await mockBackend.listAuthorizedDevices({ sessionToken: sess1.sessionToken });
  assert.equal(listed3.maxActiveDevices, 3);
  assert.equal(listed3.activeDeviceCount, 3);

  const renamed = await deviceAuth1.authorizedRenameDevice({
    sessionToken: sess1.sessionToken,
    targetDeviceId: sess2Initial.deviceId,
    label: 'Portátil Oficina',
  });
  assert.equal(renamed.label, 'Portátil Oficina');

  await assert.rejects(() =>
    deviceAuth1.authorizedRevokeDevice({
      sessionToken: sess1.sessionToken,
      targetDeviceId: sess1.deviceId,
    })
  );

  const revokedRes = await deviceAuth1.authorizedRevokeDevice({
    sessionToken: sess1.sessionToken,
    targetDeviceId: sess2Initial.deviceId,
  });
  assert.equal(revokedRes.activeDeviceCount, 2);
  const sess2StatusAfterRevoke = await mockBackend.getSessionStatus({
    sessionToken: sess2Initial.sessionToken,
  });
  assert.equal(sess2StatusAfterRevoke.valid, false);

  // 6. Bajar límite a 1 sin elegir dispositivo a revocar falla; seleccionando Navegador 3 triunfa y conserva Navegador 1
  await assert.rejects(
    () =>
      deviceAuth1.authorizedUpdateDeviceLimit({
        sessionToken: sess1.sessionToken,
        maxActiveDevices: 1,
      }),
    /DEVICE_LIMIT_EXCEEDED/
  );
  const limitDown = await deviceAuth1.authorizedUpdateDeviceLimit({
    sessionToken: sess1.sessionToken,
    maxActiveDevices: 1,
    revokeDeviceIds: [sess3.deviceId],
  });
  assert.equal(limitDown.maxActiveDevices, 1);
  assert.equal(limitDown.activeDeviceCount, 1);
  assert.equal(limitDown.revokedCount, 1);
  assert.equal(
    (await mockBackend.getSessionStatus({ sessionToken: sess3.sessionToken })).valid,
    false
  );
  assert.equal(
    (await mockBackend.getSessionStatus({ sessionToken: sess1.sessionToken })).valid,
    true
  );

  // Con límite 1, un nuevo navegador recibe DEVICE_LIMIT_REACHED; al subir límite a 2 vuelve a admitir un segundo navegador
  await assert.rejects(
    () =>
      deviceAuth4.signInWithDevice({
        username: 'admin-sim',
        credential: currentPassword,
        credentialType: 'password',
        origin: testOrigin,
        confirmEnrollment: true,
      }),
    (err) => err instanceof DeviceAuthError && err.code === 'DEVICE_LIMIT_REACHED'
  );
  await deviceAuth1.authorizedUpdateDeviceLimit({
    sessionToken: sess1.sessionToken,
    maxActiveDevices: 2,
  });
  const sess4 = await deviceAuth4.signInWithDevice({
    username: 'admin-sim',
    credential: currentPassword,
    credentialType: 'password',
    origin: testOrigin,
    confirmEnrollment: true,
  });
  assert.ok(sess4.sessionToken);

  // 7. Recuperación fallida con clave incorrecta y exitosa con clave de 22 dígitos
  await assert.rejects(() =>
    deviceAuth2.recoverWithDevice({
      username: 'admin-sim',
      credential: currentPassword,
      credentialType: 'password',
      origin: testOrigin,
      recoveryKey: '0000000000000000000000',
    })
  );

  const sess2 = await deviceAuth2.recoverWithDevice({
    username: 'admin-sim',
    credential: currentPassword,
    credentialType: 'password',
    origin: testOrigin,
    recoveryKey: serverRecoveryKey,
  });
  const oldStatus = await mockBackend.getSessionStatus({
    sessionToken: sess1.sessionToken,
  });
  assert.equal(oldStatus.valid, false);
  assert.notEqual(sess2.deviceId, sess1.deviceId);

  // 6. Configurar PIN (firmado) -> token rotado
  const sessPin = await deviceAuth2.authorizedUpdateCredential({
    sessionToken: sess2.sessionToken,
    currentCredential: currentPassword,
    currentCredentialType: 'password',
    newCredential: '482910',
    newCredentialType: 'pin',
  });
  assert.equal(sessPin.pinConfigured, true);
  assert.notEqual(sessPin.sessionToken, sess2.sessionToken);

  // 7. Cambiar contraseña fuerte (firmado) revalidando PIN -> token rotado
  const sessPwd = await deviceAuth2.authorizedUpdateCredential({
    sessionToken: sessPin.sessionToken,
    currentCredential: '482910',
    currentCredentialType: 'pin',
    newCredential: 'NuevaClaveSegura#2026',
    newCredentialType: 'password',
  });
  assert.notEqual(sessPwd.sessionToken, sessPin.sessionToken);

  // 8. Flujo editorial completo firmado (subida con reintento + import + publish + homeHighlights)
  const rawText = 'ARTÍCULO 1. Documento firmado en Fase 1.\n\nPárrafo dos.';
  const rawBytes = new TextEncoder().encode(rawText);
  const parseResult = parseDocumentText(rawText, 'firmado.txt');
  const metadata = buildInitialMetadata(parseResult);
  metadata.categorySlug = 'legislacion';
  metadata.title = 'Documento firmado';
  const [sourceFileSha256, contentSha256] = await Promise.all([
    sha256FromBytes(rawBytes),
    sha256FromText(parseResult.normalizedContent),
  ]);
  const check = validateMetadataAndParse(
    { metadata, parseResult, fileSizeBytes: rawBytes.byteLength },
    [...ALLOWED_CATEGORY_SLUGS],
    LIMITS
  );
  assert.equal(check.errors.length, 0);

  const item: QueueItem = {
    localId: 'q1',
    fileName: 'firmado.txt',
    fileSizeBytes: rawBytes.byteLength,
    rawBytes,
    parseResult,
    metadata,
    metadataSource: 'manual',
    manifestMatched: false,
    sourceFileSha256,
    contentSha256,
    duplicateCheckState: 'checked',
    duplicateResult: { isDuplicate: false, matches: [] },
    selected: true,
    operationStatus: 'listo',
    validationErrors: [],
    validationWarnings: [],
  };

  // Primer intento falla en subida de storage
  await assert.rejects(() =>
    processSaveDraftForItem({
      client: mockBackend,
      deviceAuth: deviceAuth2,
      sessionToken: sessPwd.sessionToken,
      item,
      onProgress: () => undefined,
    })
  );

  // Reintento guarda borrador y verifica
  const draft = await processSaveDraftForItem({
    client: mockBackend,
    deviceAuth: deviceAuth2,
    sessionToken: sessPwd.sessionToken,
    item,
    onProgress: () => undefined,
  });
  assert.equal(draft.verified, true);

  // Publicación firmada y verificada
  const pub = await processPublishForItem({
    client: mockBackend,
    deviceAuth: deviceAuth2,
    sessionToken: sessPwd.sessionToken,
    item: {
      ...item,
      savedDocumentId: draft.documentId,
      savedVersionId: draft.versionId,
      operationStatus: 'borrador_guardado',
    },
    onProgress: () => undefined,
  });
  assert.equal(pub.verified, true);

  // Prueba de wrapper para adminHomeHighlights:*
  await deviceAuth2.authorizedHomeHighlightMutation({
    sessionToken: sessPwd.sessionToken,
    operation: 'adminHomeHighlights:setOrder',
    args: { documentIds: [draft.documentId] },
  });

  // 9. Inicialización explícita de categorías faltantes (sin sobrescribir existentes y con error individual)
  const beforeCats = await mockBackend.listCategories({
    sessionToken: sessPwd.sessionToken,
  });
  const missingBefore = computeMissingCategories(beforeCats);
  assert.equal(missingBefore.length, 4);
  assert.ok(!missingBefore.some((c) => c.slug === 'partido' || c.slug === 'legislacion'));

  const firstInitResults = await initializeMissingCategories({
    existingCategories: beforeCats,
    sessionToken: sessPwd.sessionToken,
    upsertCategory: (args) => deviceAuth2.authorizedUpsertCategory(args),
  });
  assert.equal(firstInitResults.length, 4);
  assert.equal(firstInitResults.filter((r) => !r.ok).length, 1);
  assert.equal(firstInitResults.find((r) => r.slug === 'discursos')?.ok, false);
  assert.equal(firstInitResults.filter((r) => r.ok).length, 3);

  // Existentes jamás sobrescritas
  assert.equal(categoriesStore.get('partido')?.title, 'Partido (existente)');
  assert.equal(categoriesStore.get('legislacion')?.title, 'Legislación (existente)');

  // Reintento crea únicamente la restante ('discursos')
  const afterPartial = await mockBackend.listCategories({
    sessionToken: sessPwd.sessionToken,
  });
  assert.equal(computeMissingCategories(afterPartial).length, 1);
  const retryInitResults = await initializeMissingCategories({
    existingCategories: afterPartial,
    sessionToken: sessPwd.sessionToken,
    upsertCategory: (args) => deviceAuth2.authorizedUpsertCategory(args),
  });
  assert.equal(retryInitResults.length, 1);
  assert.equal(retryInitResults[0].slug, 'discursos');
  assert.equal(retryInitResults[0].ok, true);
  assert.equal(
    computeMissingCategories(
      await mockBackend.listCategories({ sessionToken: sessPwd.sessionToken })
    ).length,
    0
  );

  // Cada grant es único y jamás se reutilizó
  assert.equal(new Set(usedGrantsLog).size, usedGrantsLog.length);
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminAuth:updateCredential')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:upsertCategory')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:generateSourceUploadUrl')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:importDocumentWithSections')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:publishVersion')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminHomeHighlights:setOrder')
  );

  // Duplicado sigue bloqueado
  await assert.rejects(
    () =>
      processSaveDraftForItem({
        client: mockBackend,
        deviceAuth: deviceAuth2,
        sessionToken: sessPwd.sessionToken,
        item,
        onProgress: () => undefined,
      }),
    /Duplicado detectado/
  );

  console.log(
    `PASS device_auth_and_editorial_mock_tests (signed_ops=${usedGrantsLog.length}, all_unique_grants=true)`
  );
}

function runPwaAndVercelConfigTests() {
  const swOrigin = 'https://admin.comundoc.org';

  // Política SW: permite shell y assets propios GET
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/',
      method: 'GET',
      swOrigin,
      mode: 'navigate',
    }),
    true
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/manifest.webmanifest',
      method: 'GET',
      swOrigin,
    }),
    true
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/assets/index-abc123.js',
      method: 'GET',
      swOrigin,
    }),
    true
  );

  // Política SW: rechaza Convex, POST, Authorization, TXT, JSON, API y queries
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://famous-emu-297.convex.cloud/api/query',
      method: 'POST',
      swOrigin,
    }),
    false
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://famous-emu-297.convex.cloud/api/storage/123',
      method: 'GET',
      swOrigin,
    }),
    false
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/documento.txt',
      method: 'GET',
      swOrigin,
    }),
    false
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/manifesto.json',
      method: 'GET',
      swOrigin,
    }),
    false
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/index.html',
      method: 'GET',
      swOrigin,
      hasAuthorizationHeader: true,
    }),
    false
  );
  assert.equal(
    isCacheableStaticRequest({
      requestUrl: 'https://admin.comundoc.org/sw.js',
      method: 'GET',
      swOrigin,
    }),
    false
  );

  // Validar vercel.json
  const vercelRaw = fs.readFileSync(path.resolve('vercel.json'), 'utf8');
  const vercel = JSON.parse(vercelRaw) as {
    outputDirectory: string;
    buildCommand: string;
    rewrites: Array<{ source: string; destination: string }>;
    headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
  };
  assert.equal(vercel.outputDirectory, 'dist');
  assert.equal(vercel.buildCommand, 'npm run build');
  assert.ok(vercel.rewrites.some((r) => r.destination === '/index.html'));

  const globalHeaders = vercel.headers.find((h) => h.source === '/(.*)')?.headers ?? [];
  const csp = globalHeaders.find((h) => h.key === 'Content-Security-Policy')?.value ?? '';
  assert.ok(csp.includes('https://famous-emu-297.convex.cloud'));
  assert.ok(csp.includes('wss://famous-emu-297.convex.cloud'));
  assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(!csp.includes('fonts.googleapis.com'));
  assert.ok(!csp.includes('fonts.gstatic.com'));
  assert.ok(globalHeaders.some((h) => h.key === 'X-Content-Type-Options' && h.value === 'nosniff'));
  assert.ok(globalHeaders.some((h) => h.key === 'Referrer-Policy' && h.value === 'no-referrer'));

  const swHeaders = vercel.headers.find((h) => h.source === '/sw.js')?.headers ?? [];
  assert.ok(
    swHeaders.some(
      (h) => h.key === 'Cache-Control' && h.value.includes('no-store')
    )
  );

  // Validar artefactos de build si dist/ existe
  const distDir = path.resolve('dist');
  if (fs.existsSync(distDir)) {
    const manifestPath = path.join(distDir, 'manifest.webmanifest');
    assert.ok(fs.existsSync(manifestPath), 'Falta dist/manifest.webmanifest');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      name: string;
      short_name: string;
      display: string;
      start_url: string;
      scope: string;
      icons: Array<{ src: string; sizes: string; purpose?: string }>;
    };
    assert.equal(manifest.name, 'ComunDoc Admin');
    assert.ok(manifest.short_name.length <= 12);
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    assert.equal(manifest.scope, '/');
    assert.ok(manifest.icons.some((i) => i.sizes === '192x192' && i.purpose === 'any'));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'any'));
    assert.ok(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable'));
    for (const icon of manifest.icons) {
      assert.ok(fs.existsSync(path.join(distDir, icon.src.replace(/^\//, ''))));
    }

    const swPath = path.join(distDir, 'sw.js');
    assert.ok(fs.existsSync(swPath), 'Falta dist/sw.js');
    const swText = fs.readFileSync(swPath, 'utf8');
    assert.ok(swText.includes('comundoc-admin-shell-'));
    assert.ok(!swText.includes('cache.put'));
    assert.ok(!swText.includes('convex.cloud'));
    assert.ok(!swText.includes('backgroundSync'));
    assert.ok(!swText.includes("addEventListener('sync'"));
    assert.ok(!swText.includes('indexedDB.deleteDatabase'));

    const indexHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    assert.ok(!indexHtml.includes('fonts.googleapis.com'));
    assert.ok(!indexHtml.includes('fonts.gstatic.com'));
    assert.ok(indexHtml.includes('manifest.webmanifest'));
  }

  console.log('PASS pwa_and_vercel_tests');
}

async function runLiveReadOnlyChecks() {
  const realClient = createConvexComunDocClient(CONVEX_DEPLOYMENT_URL);
  const categories = await realClient.checkPublicConnection();
  const deviceAuth = createDeviceAuthService({
    backend: realClient,
    store: createMemoryDeviceStore(),
  });
  const gate = await deviceAuth.checkSecurityGate('https://admin.comundoc.org');
  assert.equal(gate.allowed, false, 'Producción aún no debe habilitar acceso hasta desplegar DeviceAuth');
  console.log(
    `PASS live_readonly_checks url=${CONVEX_DEPLOYMENT_URL} public_categories=${categories.length} device_gate_allowed=${gate.allowed} gate_reason=${gate.reason}`
  );
}

async function main() {
  runHoldGestureTests();
  runCredentialPolicyTests();
  runOriginPolicyTests();
  await runCryptoAndCanonicalTests();
  runParserTests();
  await runFullDeviceAuthAndEditorialMockTests();
  runPwaAndVercelConfigTests();
  // Verificar manejo de ConvexError real (.data.code y .data.message)
  const sampleConvexEnrollError = new ConvexError({
    code: 'ENROLLMENT_REQUIRED',
    message: 'ENROLLMENT_REQUIRED: Este navegador aún no está registrado en los dispositivos autorizados.',
  });
  assert.equal(detectDeviceAuthErrorCode(sampleConvexEnrollError), 'ENROLLMENT_REQUIRED');
  assert.equal(
    extractConvexErrorMessage(sampleConvexEnrollError),
    'ENROLLMENT_REQUIRED: Este navegador aún no está registrado en los dispositivos autorizados.'
  );
  const sampleConvexWrappedError = new Error(
    '[CONVEX A(adminAuth:signInDevice)] Uncaught ConvexError: {"code":"INVALID_CREDENTIALS","message":"Credenciales inválidas."}\n    at handler (../convex/adminAuth.ts:464:13)'
  );
  assert.equal(extractConvexErrorMessage(sampleConvexWrappedError), 'Credenciales inválidas.');

  await runLiveReadOnlyChecks();
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
