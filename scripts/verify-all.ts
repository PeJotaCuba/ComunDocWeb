import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildEphemerisStableKey,
  compareEphemerides,
  serializeEphemerisContentCanonical,
} from '../convex/lib/ephemeridesRules.ts';
import {
  buildInitialMetadata,
  decodeUtf8Strict,
  parseDocumentText,
  recalculateParsedSections,
} from '../src/lib/documentParser.ts';
import {
  cleanDocumentLinesForAndroid,
  parseConstitutionFromSections,
  parseTransformationAxesFromSections,
  stripDuplicatedHeadingFromBody,
} from '../src/lib/androidStructureParsers.ts';
import {
  buildPlenumDisplayString,
  classifyEditorialDocument,
  CONSTITUTION_CANONICAL_TAG,
  describeMobileDestination,
  isConstitutionReformText,
  syncCanonicalTagsForChange,
  TRANSFORMACIONES_CANONICAL_TAGS,
} from '../src/lib/editorialClassifier.ts';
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
  buildUpdateDocumentPayload,
  hasUnconfirmedStructuralWarnings,
  isItemEligibleForPublish,
  isItemEligibleForSelection,
  utf8ByteLength,
  validateEditableMetadata,
  validateMetadataAndParse,
} from '../src/lib/validation.ts';
import {
  ALLOWED_CATEGORY_SLUGS,
  CONVEX_DEPLOYMENT_URL,
  LIMITS,
  type AdminHomeHighlightItem,
  type AuthorPortraitSummary,
  type AuthorSpeakerId,
  type CatalogDocument,
  type CategoryItem,
  type DeviceLimitValue,
  type DocumentStatus,
  type DocumentVersion,
  type QueueItem,
  type StoredSection,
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
  const sectionsStore = new Map<string, StoredSection[]>();
  const portraitsStore = new Map<AuthorSpeakerId, AuthorPortraitSummary>([
    [
      'fidel-castro-ruz',
      {
        speakerId: 'fidel-castro-ruz',
        displayName: 'Fidel Castro Ruz',
        hasPortrait: false,
        revision: 0,
        updatedAt: null,
      },
    ],
    [
      'raul-castro-ruz',
      {
        speakerId: 'raul-castro-ruz',
        displayName: 'Raúl Castro Ruz',
        hasPortrait: false,
        revision: 0,
        updatedAt: null,
      },
    ],
    [
      'miguel-diaz-canel-bermudez',
      {
        speakerId: 'miguel-diaz-canel-bermudez',
        displayName: 'Miguel Díaz-Canel Bermúdez',
        hasPortrait: false,
        revision: 0,
        updatedAt: null,
      },
    ],
  ]);
  const newsStore = new Map<
    string,
    {
      _id: string;
      title: string;
      summary: string;
      sourceName: string;
      publishedDate: string;
      status: DocumentStatus;
    }
  >([
    [
      'news-pub-1',
      {
        _id: 'news-pub-1',
        title: 'Nota editorial publicada sobre el X Pleno',
        summary: 'Resumen editorial verificado para Inicio.',
        sourceName: 'Redacción ComunDoc',
        publishedDate: '2025-12-15',
        status: 'publicado',
      },
    ],
    [
      'news-draft-1',
      {
        _id: 'news-draft-1',
        title: 'Borrador interno de noticia',
        summary: 'No debe aparecer como candidato publicable.',
        sourceName: 'Redacción ComunDoc',
        publishedDate: '2025-12-16',
        status: 'borrador',
      },
    ],
  ]);
  const ephemeridesStore = new Map<string, any>();
  let ephemerisMetaRev = 0;
  const highlightsStore: Array<{
    _id: string;
    targetType: 'document' | 'news';
    targetId: string;
    sortOrder: number;
    isFeatured: boolean;
    updatedAt: number;
  }> = [];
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
    async listSectionsByVersion({ versionId }) {
      return [...(sectionsStore.get(versionId) || [])].sort(
        (a, b) => a.orderIndex - b.orderIndex
      );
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
        subtitle: args.subtitle,
        summary: args.summary,
        categorySlug: args.categorySlug,
        documentType: args.documentType,
        congressOrPlenum: args.congressOrPlenum,
        author: args.author,
        legislationStatus: args.legislationStatus,
        tags: args.tags,
        sortOrder: args.sortOrder,
        status: 'borrador',
        versionLabel: args.versionLabel,
        currentVersionLabel: args.versionLabel,
        sectionCount: args.sections.length,
        versionCount: 1,
      });
      versionsStore.set(documentId, [
        {
          _id: versionId,
          documentId,
          versionLabel: args.versionLabel,
          status: 'borrador',
          sectionCount: args.sections.length,
          isCurrent: false,
        },
      ]);
      sectionsStore.set(
        versionId,
        args.sections.map((s, idx) => ({
          _id: `sec-${versionId}-${idx}`,
          orderIndex: s.orderIndex,
          heading: s.heading,
          body: s.body,
          pageReference: s.pageReference,
          hierarchyLevel: s.hierarchyLevel,
        }))
      );
      if (args.contentSha256) knownHashes.add(args.contentSha256);
      if (args.sourceFileSha256) knownHashes.add(args.sourceFileSha256);
      return { documentId, versionId, sectionCount: args.sections.length, isNewVersion: false };
    },
    async updateDocument(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:updateDocument',
        operationGrant,
        rest
      );
      const doc = docsStore.get(args.documentId);
      assert.ok(doc, 'Documento inexistente en updateDocument');
      doc.categorySlug = args.categorySlug;
      doc.title = args.title;
      doc.subtitle = args.subtitle;
      doc.summary = args.summary;
      doc.author = args.author;
      doc.topic = args.topic;
      doc.documentCode = args.documentCode;
      doc.documentType = args.documentType;
      doc.congressOrPlenum = args.congressOrPlenum;
      doc.legislationStatus = args.legislationStatus;
      doc.tags = args.tags;
      doc.sortOrder = args.sortOrder;
      doc.status = args.status;
      doc.revision = (doc.revision ?? 0) + 1;
      return { id: args.documentId, revision: doc.revision };
    },
    async setDocumentStatus(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminCatalog:setDocumentStatus',
        args.operationGrant,
        { documentId: args.documentId, status: args.status }
      );
      const doc = docsStore.get(args.documentId);
      assert.ok(doc, 'Documento inexistente en setDocumentStatus');
      doc.status = args.status;
      return { id: args.documentId, status: args.status };
    },
    async addDocumentVersion(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:addDocumentVersion',
        operationGrant,
        rest
      );
      const doc = docsStore.get(args.documentId);
      assert.ok(doc, 'Documento inexistente en addDocumentVersion');
      const existing = versionsStore.get(args.documentId) || [];
      const versionId = `ver-${args.documentId}-${existing.length + 1}`;
      const created: DocumentVersion = {
        _id: versionId,
        documentId: args.documentId,
        versionLabel: args.versionLabel,
        effectiveDate: args.effectiveDate,
        changeNote: args.changeNote,
        sourceReference: args.sourceReference,
        status: args.status,
        isCurrent: args.setAsCurrent,
        sectionCount: 0,
      };
      if (args.setAsCurrent) {
        for (const v of existing) v.isCurrent = false;
        doc.currentVersionId = versionId;
        doc.currentVersionLabel = args.versionLabel;
      }
      versionsStore.set(args.documentId, [created, ...existing]);
      sectionsStore.set(versionId, []);
      doc.versionCount = existing.length + 1;
      return { versionId };
    },
    async upsertSection(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:upsertSection',
        operationGrant,
        rest
      );
      const list = sectionsStore.get(args.versionId) || [];
      const sectionId = args.sectionId || `sec-${args.versionId}-${args.orderIndex}`;
      const next: StoredSection = {
        _id: sectionId,
        orderIndex: args.orderIndex,
        heading: args.heading,
        body: args.body,
        pageReference: args.pageReference,
        hierarchyLevel: args.hierarchyLevel,
      };
      const idx = list.findIndex((s) => s._id === sectionId || s.orderIndex === args.orderIndex);
      if (idx >= 0) list[idx] = next;
      else list.push(next);
      sectionsStore.set(args.versionId, list);
      const vers = versionsStore.get(args.documentId) || [];
      const targetVer = vers.find((v) => v._id === args.versionId);
      if (targetVer) targetVer.sectionCount = list.length;
      return { sectionId };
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
      for (const v of vers) {
        v.isActive = false;
        v.isCurrent = false;
      }
      const target = vers.find((v) => v._id === args.versionId);
      assert.ok(target);
      target.status = 'publicado';
      target.isActive = true;
      target.isCurrent = true;
      doc.currentVersionId = args.versionId;
      doc.currentVersionLabel = target.versionLabel;
      return { ok: true };
    },
    async listAuthorPortraits({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      return Array.from(portraitsStore.values());
    },
    async generateAuthorPortraitUploadUrl(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:generateAuthorPortraitUploadUrl',
        operationGrant,
        rest
      );
      return 'https://upload.sim.local/portrait';
    },
    async uploadBinaryFile(_uploadUrl, bytes, mimeType) {
      assert.ok(bytes.byteLength > 0);
      assert.ok(mimeType.startsWith('image/'));
      return `storage-img-${Date.now()}`;
    },
    async upsertAuthorPortrait(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminCatalog:upsertAuthorPortrait',
        operationGrant,
        rest
      );
      const current = portraitsStore.get(args.speakerId);
      assert.ok(current);
      const updated: AuthorPortraitSummary = {
        ...current,
        hasPortrait: true,
        imageStorageId: args.imageStorageId,
        imageUrl: `https://famous-emu-297.convex.cloud/api/storage/${args.imageStorageId}`,
        imageAlt: args.imageAlt,
        imageCredit: args.imageCredit,
        mimeType: args.mimeType,
        sizeBytes: args.sizeBytes,
        revision: current.revision + 1,
        updatedAt: Date.now(),
      };
      portraitsStore.set(args.speakerId, updated);
      return {
        id: `portrait-${args.speakerId}`,
        speakerId: args.speakerId,
        revision: updated.revision,
        updatedAt: updated.updatedAt ?? Date.now(),
      };
    },
    async removeAuthorPortrait(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminCatalog:removeAuthorPortrait',
        args.operationGrant,
        { speakerId: args.speakerId }
      );
      const current = portraitsStore.get(args.speakerId);
      assert.ok(current);
      const nextRev = current.revision + 1;
      portraitsStore.set(args.speakerId, {
        speakerId: current.speakerId,
        displayName: current.displayName,
        hasPortrait: false,
        revision: nextRev,
        updatedAt: Date.now(),
      });
      return {
        removed: true,
        speakerId: args.speakerId,
        revision: nextRev,
      };
    },
    async listHomeHighlights({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      return [...highlightsStore]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((h): AdminHomeHighlightItem => {
          if (h.targetType === 'document') {
            const doc = docsStore.get(h.targetId);
            const isTargetAvailable = Boolean(doc);
            const targetStatus = (doc?.status as DocumentStatus) ?? null;
            return {
              _id: h._id,
              targetType: 'document',
              targetId: h.targetId,
              title: doc?.title || '(eliminado)',
              summary: doc?.summary || '',
              categorySlug: doc?.categorySlug,
              publishedDate: doc?.publishedDate,
              targetStatus,
              isTargetAvailable,
              isVisibleOnHome: isTargetAvailable && targetStatus === 'publicado',
              sortOrder: h.sortOrder,
              isFeatured: h.isFeatured,
              updatedAt: h.updatedAt,
            };
          }
          const news = newsStore.get(h.targetId);
          const isTargetAvailable = Boolean(news);
          const targetStatus = news?.status ?? null;
          return {
            _id: h._id,
            targetType: 'news',
            targetId: h.targetId,
            title: news?.title || '(eliminada)',
            summary: news?.summary || '',
            sourceName: news?.sourceName,
            publishedDate: news?.publishedDate,
            targetStatus,
            isTargetAvailable,
            isVisibleOnHome: isTargetAvailable && targetStatus === 'publicado',
            sortOrder: h.sortOrder,
            isFeatured: h.isFeatured,
            updatedAt: h.updatedAt,
          };
        });
    },
    async listAvailableHomeHighlightCandidates({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      const existingDocIds = new Set(
        highlightsStore.filter((h) => h.targetType === 'document').map((h) => h.targetId)
      );
      const existingNewsIds = new Set(
        highlightsStore.filter((h) => h.targetType === 'news').map((h) => h.targetId)
      );
      return {
        documents: Array.from(docsStore.values())
          .filter((d) => d.status === 'publicado' && d._id && !existingDocIds.has(d._id))
          .map((d) => ({
            targetType: 'document' as const,
            targetId: d._id!,
            title: d.title,
            categorySlug: d.categorySlug,
            publishedDate: d.publishedDate,
          })),
        news: Array.from(newsStore.values())
          .filter((n) => n.status === 'publicado' && !existingNewsIds.has(n._id))
          .map((n) => ({
            targetType: 'news' as const,
            targetId: n._id,
            title: n.title,
            sourceName: n.sourceName,
            publishedDate: n.publishedDate,
          })),
      };
    },
    async addHomeHighlight(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminHomeHighlights:addHomeHighlight',
        operationGrant,
        rest
      );
      const targetId =
        args.targetType === 'document' ? args.documentId || '' : args.newsId || '';
      assert.ok(targetId, 'targetId obligatorio');
      if (highlightsStore.some((h) => h.targetType === args.targetType && h.targetId === targetId)) {
        throw new Error('DUPLICATE_HIGHLIGHT');
      }
      if (args.targetType === 'document') {
        const doc = docsStore.get(targetId);
        if (!doc || doc.status !== 'publicado') {
          throw new Error('TARGET_NOT_PUBLISHED');
        }
      } else {
        const news = newsStore.get(targetId);
        if (!news || news.status !== 'publicado') {
          throw new Error('TARGET_NOT_PUBLISHED');
        }
      }
      if (args.setAsFeatured) {
        for (const h of highlightsStore) h.isFeatured = false;
      }
      const highlightId = `hl-${highlightsStore.length + 1}`;
      highlightsStore.push({
        _id: highlightId,
        targetType: args.targetType,
        targetId,
        sortOrder: highlightsStore.length + 1,
        isFeatured: Boolean(args.setAsFeatured),
        updatedAt: Date.now(),
      });
      return { id: highlightId };
    },
    async reorderHomeHighlights(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminHomeHighlights:reorderHomeHighlights',
        args.operationGrant,
        { orderedIds: args.orderedIds }
      );
      args.orderedIds.forEach((id, idx) => {
        const found = highlightsStore.find((h) => h._id === id);
        if (found) {
          found.sortOrder = idx + 1;
          found.updatedAt = Date.now();
        }
      });
      return { updated: args.orderedIds.length };
    },
    async setFeaturedHomeHighlight(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminHomeHighlights:setFeaturedHomeHighlight',
        args.operationGrant,
        { highlightId: args.highlightId, isFeatured: args.isFeatured }
      );
      const target = highlightsStore.find((h) => h._id === args.highlightId);
      assert.ok(target);
      if (args.isFeatured) {
        const isPublished =
          target.targetType === 'document'
            ? docsStore.get(target.targetId)?.status === 'publicado'
            : newsStore.get(target.targetId)?.status === 'publicado';
        if (!isPublished) {
          throw new Error('TARGET_NOT_PUBLISHED');
        }
        for (const h of highlightsStore) h.isFeatured = false;
        target.isFeatured = true;
      } else {
        target.isFeatured = false;
      }
      return { id: args.highlightId, isFeatured: target.isFeatured };
    },
    async removeHomeHighlight(args) {
      await verifyAndConsumeGrant(
        args.sessionToken,
        'adminHomeHighlights:removeHomeHighlight',
        args.operationGrant,
        { highlightId: args.highlightId }
      );
      const idx = highlightsStore.findIndex((h) => h._id === args.highlightId);
      assert.ok(idx >= 0);
      highlightsStore.splice(idx, 1);
      return { removed: true };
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

    async getEphemeridesSummary({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      const all = Array.from(ephemeridesStore.values());
      const countsByMonth = Array.from({ length: 12 }, () => 0);
      const days = new Set<string>();
      for (const r of all) {
        countsByMonth[r.month - 1] += 1;
        days.add(r.monthDay);
      }
      const commemorationCount = all.filter(
        (r) => r.kind === 'national_commemoration'
      ).length;
      return {
        revision: ephemerisMetaRev,
        totalCount: all.length,
        publishedCount: all.filter((r) => r.status === 'publicado').length,
        draftCount: all.filter((r) => r.status === 'borrador').length,
        archivedCount: all.filter((r) => r.status === 'archivado').length,
        commemorationCount,
        historicalCount: all.length - commemorationCount,
        countsByMonth,
        daysCoveredCount: days.size,
        todayHavana: {
          year: 2027,
          month: 1,
          day: 1,
          monthDay: '01-01',
          isoDate: '2027-01-01',
          timeZone: 'America/Havana',
        },
        timeZone: 'America/Havana',
        updatedAt: Date.now(),
      };
    },
    async listEphemerides({ sessionToken }) {
      assert.ok(activeSessions.has(sessionToken));
      const items = Array.from(ephemeridesStore.values());
      return { items, totalMatched: items.length, dayCountsInMonth: {} };
    },
    async previewEphemerisScopeCount({ sessionToken, scope, targetMonth, targetYear }) {
      assert.ok(activeSessions.has(sessionToken));
      const existingCount = Array.from(ephemeridesStore.values()).filter((r) =>
        scope === 'month' ? r.month === targetMonth : r.year === targetYear
      ).length;
      return { scope, targetMonth, targetYear, existingCount };
    },
    async createEphemeris(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminEphemerides:createEphemeris',
        operationGrant,
        rest
      );
      const id = `eph-${ephemeridesStore.size + 1}`;
      const monthDay = `${String(args.month).padStart(2, '0')}-${String(args.day).padStart(2, '0')}`;
      const status = args.status ?? 'publicado';
      const kind = args.kind ?? 'ephemeris';
      const stableKey = buildEphemerisStableKey({
        month: args.month,
        day: args.day,
        year: args.year,
        kind,
        recurrence: args.recurrence,
        title: args.title,
      });
      const contentHash = serializeEphemerisContentCanonical({
        month: args.month,
        day: args.day,
        year: args.year,
        kind,
        recurrence: args.recurrence,
        title: args.title,
        text: args.text,
        source: args.source,
        status,
      });
      ephemeridesStore.set(id, {
        _id: id,
        month: args.month,
        day: args.day,
        monthDay,
        ...(args.year !== undefined ? { year: args.year } : {}),
        ...(kind !== 'ephemeris' ? { kind } : {}),
        ...(args.recurrence ? { recurrence: args.recurrence } : {}),
        title: args.title,
        text: args.text,
        ...(args.source ? { source: args.source } : {}),
        stableKey,
        contentHash,
        sortKeyYear: args.year ?? 999999,
        status,
        revision: 1,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      ephemerisMetaRev += 1;
      return { id, revision: ephemerisMetaRev };
    },
    async updateEphemeris(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminEphemerides:updateEphemeris',
        operationGrant,
        rest
      );
      const prev = ephemeridesStore.get(args.ephemerisId);
      assert.ok(prev, 'ephemeris debe existir');
      ephemeridesStore.set(args.ephemerisId, {
        ...prev,
        ...rest,
        revision: prev.revision + 1,
        updatedAt: Date.now(),
      });
      ephemerisMetaRev += 1;
      return { id: args.ephemerisId, revision: ephemerisMetaRev };
    },
    async deleteEphemeris(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminEphemerides:deleteEphemeris',
        operationGrant,
        rest
      );
      ephemeridesStore.delete(args.ephemerisId);
      ephemerisMetaRev += 1;
      return { removed: true, revision: ephemerisMetaRev };
    },
    async importEphemeridesBatch(args) {
      const { sessionToken, operationGrant, ...rest } = args;
      await verifyAndConsumeGrant(
        sessionToken,
        'adminEphemerides:importEphemeridesBatch',
        operationGrant,
        rest
      );
      let created = 0;
      let updated = 0;
      let skipped = 0;
      let deleted = 0;
      if (args.mode === 'replace_month' || args.mode === 'replace_year') {
        const matches = Array.from(ephemeridesStore.values()).filter((r) =>
          args.mode === 'replace_month' ? r.month === args.targetMonth : r.year === args.targetYear
        );
        if (matches.length !== args.expectedDeleteCount) {
          throw new Error('SCOPE_COUNT_MISMATCH');
        }
        for (const m of matches) {
          ephemeridesStore.delete(m._id);
          deleted += 1;
        }
      }
      for (const item of args.items) {
        const monthDay = `${String(item.month).padStart(2, '0')}-${String(item.day).padStart(2, '0')}`;
        const status = item.status ?? 'publicado';
        const kind = item.kind ?? 'ephemeris';
        const stableKey = buildEphemerisStableKey({
          month: item.month,
          day: item.day,
          year: item.year,
          kind,
          recurrence: item.recurrence,
          title: item.title,
        });
        const contentHash = serializeEphemerisContentCanonical({
          month: item.month,
          day: item.day,
          year: item.year,
          kind,
          recurrence: item.recurrence,
          title: item.title,
          text: item.text,
          source: item.source,
          status,
        });
        const existing = Array.from(ephemeridesStore.values()).find(
          (r) => r.stableKey === stableKey
        );
        if (!existing) {
          const id = `eph-${ephemerisMetaRev}-${created + 1}`;
          ephemeridesStore.set(id, {
            _id: id,
            month: item.month,
            day: item.day,
            monthDay,
            ...(item.year !== undefined ? { year: item.year } : {}),
            ...(kind !== 'ephemeris' ? { kind } : {}),
            ...(item.recurrence ? { recurrence: item.recurrence } : {}),
            title: item.title,
            text: item.text,
            ...(item.source ? { source: item.source } : {}),
            stableKey,
            contentHash,
            sortKeyYear: item.year ?? 999999,
            status,
            revision: 1,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          created += 1;
        } else if (existing.contentHash === contentHash) {
          skipped += 1;
        } else {
          ephemeridesStore.set(existing._id, {
            ...existing,
            kind: kind !== 'ephemeris' ? kind : undefined,
            recurrence: item.recurrence,
            text: item.text,
            contentHash,
            revision: existing.revision + 1,
            updatedAt: Date.now(),
          });
          updated += 1;
        }
      }
      if (created > 0 || updated > 0 || deleted > 0) ephemerisMetaRev += 1;
      const all = Array.from(ephemeridesStore.values());
      return {
        mode: args.mode,
        created,
        updated,
        skipped,
        deleted,
        revision: ephemerisMetaRev,
        totalCount: all.length,
        publishedCount: all.filter((r) => r.status === 'publicado').length,
      };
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

  // 10. Edición de metadatos (sin duplicar) + nueva versión en borrador (sin alterar publicada)
  const docsCountBeforeEdit = docsStore.size;
  const editMeta = {
    ...metadata,
    categorySlug: 'discursos',
    title: 'Discurso de clausura reubicado',
    author: 'Raúl Castro Ruz',
    tagsText: 'orador:raul-castro-ruz',
    sortOrderText: '5',
  };
  const updatePayload = buildUpdateDocumentPayload({
    sessionToken: sessPwd.sessionToken,
    documentId: draft.documentId,
    metadata: editMeta,
    status: 'publicado',
  });
  await deviceAuth2.authorizedUpdateDocument(updatePayload);
  assert.equal(docsStore.size, docsCountBeforeEdit, 'No debe duplicar el documento al editar metadatos');
  assert.equal(docsStore.get(draft.documentId)?.categorySlug, 'discursos');
  assert.equal(docsStore.get(draft.documentId)?.author, 'Raúl Castro Ruz');

  const newVer = await deviceAuth2.authorizedAddDocumentVersion({
    sessionToken: sessPwd.sessionToken,
    documentId: draft.documentId,
    versionLabel: 'v2.0',
    effectiveDate: '2026-01-10',
    changeNote: 'Revisión editorial en nueva versión',
    status: 'borrador',
    setAsCurrent: false,
  });
  await deviceAuth2.authorizedUpsertSection({
    sessionToken: sessPwd.sessionToken,
    documentId: draft.documentId,
    versionId: newVer.versionId,
    orderIndex: 0,
    heading: 'ARTÍCULO 1',
    body: 'Texto revisado en borrador v2.0 sin alterar la versión publicada.',
    hierarchyLevel: 'article',
  });
  // La versión publicada anterior sigue siendo la vigente
  const docAfterNewDraft = docsStore.get(draft.documentId);
  assert.equal(docAfterNewDraft?.currentVersionId, draft.versionId);
  const v2Sections = await mockBackend.listSectionsByVersion({
    sessionToken: sessPwd.sessionToken,
    documentId: draft.documentId,
    versionId: newVer.versionId,
  });
  assert.equal(v2Sections.length, 1);
  assert.ok(v2Sections[0].body.includes('v2.0'));

  // 11. Retratos de oradores (subir + listar + eliminar)
  const portraitUrl = await deviceAuth2.authorizedGenerateAuthorPortraitUploadUrl({
    sessionToken: sessPwd.sessionToken,
    mimeType: 'image/webp',
    sizeBytes: 2048,
  });
  const portraitStorageId = await mockBackend.uploadBinaryFile(
    portraitUrl,
    new Uint8Array([1, 2, 3, 4]),
    'image/webp'
  );
  await deviceAuth2.authorizedUpsertAuthorPortrait({
    sessionToken: sessPwd.sessionToken,
    speakerId: 'raul-castro-ruz',
    imageStorageId: portraitStorageId,
    imageAlt: 'Retrato de Raúl Castro Ruz',
    imageCredit: 'Archivo oficial',
    mimeType: 'image/webp',
    sizeBytes: 2048,
  });
  const portraitsAfterUpload = await mockBackend.listAuthorPortraits({
    sessionToken: sessPwd.sessionToken,
  });
  const raulPortrait = portraitsAfterUpload.find((p) => p.speakerId === 'raul-castro-ruz');
  assert.equal(raulPortrait?.hasPortrait, true);
  assert.equal(raulPortrait?.imageCredit, 'Archivo oficial');

  await deviceAuth2.authorizedRemoveAuthorPortrait({
    sessionToken: sessPwd.sessionToken,
    speakerId: 'raul-castro-ruz',
  });
  const portraitsAfterRemove = await mockBackend.listAuthorPortraits({
    sessionToken: sessPwd.sessionToken,
  });
  assert.equal(
    portraitsAfterRemove.find((p) => p.speakerId === 'raul-castro-ruz')?.hasPortrait,
    false
  );

  // 12. Novedades de Inicio (candidatos publicados únicamente, orden, único destacado, ocultos si se despublican, quitar sin borrar)
  const cands = await mockBackend.listAvailableHomeHighlightCandidates({
    sessionToken: sessPwd.sessionToken,
  });
  assert.ok(cands.documents.some((d) => d.targetId === draft.documentId));
  assert.equal(cands.news.length, 1);
  assert.equal(cands.news[0].targetId, 'news-pub-1');
  assert.ok(!cands.news.some((n) => n.targetId === 'news-draft-1'));

  // Rechazar noticia borrador
  await assert.rejects(
    () =>
      deviceAuth2.authorizedAddHomeHighlight({
        sessionToken: sessPwd.sessionToken,
        targetType: 'news',
        newsId: 'news-draft-1',
      }),
    /TARGET_NOT_PUBLISHED/
  );

  const hlDoc = await deviceAuth2.authorizedAddHomeHighlight({
    sessionToken: sessPwd.sessionToken,
    targetType: 'document',
    documentId: draft.documentId,
    setAsFeatured: true,
  });
  const hlNews = await deviceAuth2.authorizedAddHomeHighlight({
    sessionToken: sessPwd.sessionToken,
    targetType: 'news',
    newsId: 'news-pub-1',
    setAsFeatured: false,
  });
  // Duplicado bloqueado
  await assert.rejects(
    () =>
      deviceAuth2.authorizedAddHomeHighlight({
        sessionToken: sessPwd.sessionToken,
        targetType: 'news',
        newsId: 'news-pub-1',
      }),
    /DUPLICATE_HIGHLIGHT/
  );

  // Reordenar y cambiar único destacado
  await deviceAuth2.authorizedReorderHomeHighlights({
    sessionToken: sessPwd.sessionToken,
    orderedIds: [hlNews.id, hlDoc.id],
  });
  await deviceAuth2.authorizedSetFeaturedHomeHighlight({
    sessionToken: sessPwd.sessionToken,
    highlightId: hlNews.id,
    isFeatured: true,
  });
  const listedHl = await mockBackend.listHomeHighlights({
    sessionToken: sessPwd.sessionToken,
  });
  assert.equal(listedHl.length, 2);
  assert.equal(listedHl[0]._id, hlNews.id);
  assert.equal(listedHl[0].isFeatured, true);
  assert.equal(listedHl[1].isFeatured, false);

  // Si se archiva el documento, sigue en admin para limpieza pero oculto en móvil
  await deviceAuth2.authorizedSetDocumentStatus({
    sessionToken: sessPwd.sessionToken,
    documentId: draft.documentId,
    status: 'archivado',
  });
  const listedAfterArchive = await mockBackend.listHomeHighlights({
    sessionToken: sessPwd.sessionToken,
  });
  const archivedHl = listedAfterArchive.find((h) => h._id === hlDoc.id);
  assert.equal(archivedHl?.isVisibleOnHome, false);
  assert.equal(archivedHl?.targetStatus, 'archivado');

  // Quitar de Novedades no elimina el documento original
  await deviceAuth2.authorizedRemoveHomeHighlight({
    sessionToken: sessPwd.sessionToken,
    highlightId: hlDoc.id,
  });
  assert.ok(docsStore.has(draft.documentId));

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
    capturedOperations.some((op) => op.operation === 'adminCatalog:updateDocument')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:addDocumentVersion')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:upsertSection')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:upsertAuthorPortrait')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminHomeHighlights:addHomeHighlight')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminHomeHighlights:reorderHomeHighlights')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminHomeHighlights:setFeaturedHomeHighlight')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminCatalog:publishVersion')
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

  // Pruebas firmadas completas de Efemérides (CRUD + import idempotente + reemplazo con verificación de ámbito)
  const ephCreated = await deviceAuth2.authorizedCreateEphemeris({
    sessionToken: sessPwd.sessionToken,
    month: 2,
    day: 29,
    year: 1980,
    title: 'Prueba bisiesta',
    text: 'Texto inicial de prueba.',
  });
  await deviceAuth2.authorizedUpdateEphemeris({
    sessionToken: sessPwd.sessionToken,
    ephemerisId: ephCreated.id,
    month: 2,
    day: 29,
    year: 1980,
    title: 'Prueba bisiesta',
    text: 'Texto actualizado de prueba.',
    status: 'publicado',
  });
  const upsertRes1 = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'upsert',
    items: [
      { month: 5, day: 19, year: 1895, title: 'Hecho A', text: 'Detalle A' },
      { month: 5, day: 19, title: 'Hecho sin año', text: 'Detalle B' },
    ],
  });
  assert.equal(upsertRes1.created, 2);
  const upsertRes2 = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'upsert',
    items: [
      { month: 5, day: 19, year: 1895, title: 'Hecho A', text: 'Detalle A' },
    ],
  });
  assert.equal(upsertRes2.skipped, 1);
  // Mismatch de expectedDeleteCount debe ser bloqueado
  await assert.rejects(
    () =>
      deviceAuth2.authorizedImportEphemeridesBatch({
        sessionToken: sessPwd.sessionToken,
        mode: 'replace_month',
        targetMonth: 5,
        expectedDeleteCount: 99,
        items: [{ month: 5, day: 1, title: 'Nuevo mayo', text: 'Texto nuevo' }],
      }),
    /SCOPE_COUNT_MISMATCH/
  );
  const replaceRes = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'replace_month',
    targetMonth: 5,
    expectedDeleteCount: 2,
    items: [{ month: 5, day: 1, title: 'Nuevo mayo', text: 'Texto nuevo' }],
  });
  assert.equal(replaceRes.deleted, 2);
  assert.equal(replaceRes.created, 1);
  // El registro de febrero 29 permanece intacto tras reemplazar mayo
  const ephSummary = await mockBackend.getEphemeridesSummary({
    sessionToken: sessPwd.sessionToken,
  });
  assert.equal(ephSummary.countsByMonth[1], 1);
  assert.equal(ephSummary.countsByMonth[4], 1);
  // Verificar lote anual sintético de 1098 registros (>1000) en una sola operación firmada + idempotencia
  const syntheticAnnualItems = Array.from({ length: 1098 }, (_, i) => {
    const month = (i % 12) + 1;
    const day = (i % 28) + 1;
    return {
      month,
      day,
      year: 1700 + Math.floor(i / 4),
      title: `Registro sintético anual ${i + 1}`,
      text: `Descripción sintética anual verificable número ${i + 1}.`,
    };
  });
  const annualImport1 = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'upsert',
    items: syntheticAnnualItems,
  });
  assert.equal(annualImport1.created, 1098);
  assert.equal(annualImport1.updated, 0);
  const annualImport2 = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'upsert',
    items: syntheticAnnualItems,
  });
  assert.equal(annualImport2.created, 0);
  assert.equal(annualImport2.updated, 0);
  assert.equal(annualImport2.skipped, 1098);
  // Registro previo de febrero 29 permanece intacto
  const ephSummaryAfterAnnual = await mockBackend.getEphemeridesSummary({
    sessionToken: sessPwd.sessionToken,
  });
  assert.equal(ephSummaryAfterAnnual.totalCount, 1100);

  // Conmemoración nacional móvil firmada + idempotencia + prioridad de orden
  const commBatchItems = [
    {
      month: 4,
      day: 11,
      kind: 'national_commemoration' as const,
      recurrence: {
        type: 'nth_weekday' as const,
        month: 4,
        ordinal: 2,
        weekday: 'sunday' as const,
        referenceYear: 2027,
      },
      title: 'Día del Perro (segundo domingo de abril; fecha de 2027).',
      text: 'Día del Perro (segundo domingo de abril; fecha de 2027).',
    },
    {
      month: 4,
      day: 11,
      year: 1958,
      kind: 'ephemeris' as const,
      title: 'Hecho histórico sintético de abril',
      text: 'Hecho histórico sintético de abril.',
    },
  ];
  const commImport1 = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'upsert',
    items: commBatchItems,
  });
  assert.equal(commImport1.created, 2);
  const commImport2 = await deviceAuth2.authorizedImportEphemeridesBatch({
    sessionToken: sessPwd.sessionToken,
    mode: 'upsert',
    items: commBatchItems,
  });
  assert.equal(commImport2.skipped, 2);
  const april11Sorted = Array.from(ephemeridesStore.values())
    .filter((r) => r.month === 4 && r.day === 11 && r.title.includes('sintético de abril') || r.kind === 'national_commemoration')
    .sort(compareEphemerides);
  assert.equal(april11Sorted[0]?.kind, 'national_commemoration');
  const ephSummaryWithComm = await mockBackend.getEphemeridesSummary({
    sessionToken: sessPwd.sessionToken,
  });
  assert.equal(ephSummaryWithComm.commemorationCount, 1);

  await deviceAuth2.authorizedDeleteEphemeris({
    sessionToken: sessPwd.sessionToken,
    ephemerisId: ephCreated.id,
  });

  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminEphemerides:createEphemeris')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminEphemerides:updateEphemeris')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminEphemerides:importEphemeridesBatch')
  );
  assert.ok(
    capturedOperations.some((op) => op.operation === 'adminEphemerides:deleteEphemeris')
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

function runEditorialClassifierAndStructureTests() {
  // 1. Clasificador BibliotecaClassifier: jamás sugiere "Normativa" ni infiere legislationStatus
  const leySample = parseDocumentText(
    'LEY No. 162 DE COMUNICACIÓN SOCIAL\n\nARTÍCULO 1. La presente Ley establece las normas generales.',
    'ley-162-comunicacion.txt'
  );
  assert.equal(leySample.suggestedCategorySlug, 'legislacion');
  assert.equal(leySample.suggestedDocumentType, 'Ley');
  assert.notEqual(leySample.suggestedDocumentType, 'Normativa');
  const leyMeta = buildInitialMetadata(leySample);
  assert.equal(leyMeta.legislationStatus, '');

  const dlSample = classifyEditorialDocument({
    fileName: 'decreto-ley-88.txt',
    title: 'Decreto-Ley No. 88 sobre Mipymes',
    sampleText: 'DECRETO-LEY No. 88\nARTÍCULO 1. Regula la creación de actores económicos.',
  });
  assert.equal(dlSample.suggestedCategorySlug, 'legislacion');
  assert.equal(dlSample.suggestedDocumentType, 'Decreto-Ley');

  const decSample = classifyEditorialDocument({
    fileName: 'decreto-107.txt',
    title: 'Decreto No. 107 del Consejo de Ministros',
    sampleText: 'DECRETO No. 107\nARTÍCULO 1. Aprobar el reglamento.',
  });
  assert.equal(decSample.suggestedCategorySlug, 'legislacion');
  assert.equal(decSample.suggestedDocumentType, 'Decreto');

  const resSample = classifyEditorialDocument({
    fileName: 'resolucion-45.txt',
    title: 'Resolución No. 45 del Ministerio de Finanzas',
    sampleText: 'RESOLUCIÓN No. 45\nPRIMERO: Establecer el procedimiento.',
  });
  assert.equal(resSample.suggestedCategorySlug, 'legislacion');
  assert.equal(resSample.suggestedDocumentType, 'Resolución');

  // Ley de reforma constitucional jamás se clasifica como Constitución y se bloquea si se fuerza
  assert.equal(isConstitutionReformText('Ley de Reforma Constitucional de 2002'), true);
  const reformClass = classifyEditorialDocument({
    fileName: 'ley-reforma-constitucional.txt',
    title: 'Ley de Reforma Constitucional',
    sampleText: 'LEY DE REFORMA CONSTITUCIONAL\nARTÍCULO 1. Se modifica la Constitución.',
  });
  assert.equal(reformClass.suggestedCategorySlug, 'legislacion');
  assert.equal(reformClass.suggestedDocumentType, 'Ley');
  assert.ok(!reformClass.suggestedTags.includes(CONSTITUTION_CANONICAL_TAG));

  const badReformCheck = validateEditableMetadata(
    {
      ...leyMeta,
      categorySlug: 'legislacion',
      title: 'Ley de Reforma Constitucional',
      documentType: 'Constitución',
      tagsText: CONSTITUTION_CANONICAL_TAG,
    },
    [...ALLOWED_CATEGORY_SLUGS]
  );
  assert.ok(badReformCheck.errors.some((e) => e.includes('reforma constitucional')));

  // Congresos I–VIII y Plenos
  const congClass = classifyEditorialDocument({
    fileName: 'viii-congreso-informe.txt',
    title: 'Informe Central al VIII Congreso del Partido Comunista de Cuba',
    sampleText: 'VIII Congreso del Partido Comunista de Cuba.',
  });
  assert.equal(congClass.suggestedCategorySlug, 'congresos_y_plenos');
  assert.equal(congClass.suggestedCongressOrPlenum, 'VIII Congreso');
  assert.equal(
    buildPlenumDisplayString({
      plenumName: 'X Pleno',
      congress: 'VIII Congreso',
      year: '2025',
    }),
    'X Pleno · VIII Congreso (2025)'
  );

  // Discursos: 3 oradores exactos + tag orador:<slug>
  const speechClass = classifyEditorialDocument({
    fileName: 'discurso-diaz-canel.txt',
    title: 'Discurso pronunciado por Miguel Díaz-Canel Bermúdez en la clausura',
    sampleText: 'Discurso de Miguel Díaz-Canel Bermúdez ante el Pleno.',
  });
  assert.equal(speechClass.suggestedCategorySlug, 'discursos');
  assert.equal(speechClass.suggestedAuthor, 'Miguel Díaz-Canel Bermúdez');
  assert.ok(speechClass.suggestedTags.includes('orador:miguel-diaz-canel-bermudez'));

  const syncedTags = syncCanonicalTagsForChange({
    currentTagsText: 'orador:fidel-castro-ruz, historico',
    categorySlug: 'discursos',
    author: 'Raúl Castro Ruz',
  });
  assert.ok(syncedTags.includes('orador:raul-castro-ruz'));
  assert.ok(!syncedTags.includes('orador:fidel-castro-ruz'));

  // Documento ambiguo -> deja categorySlug vacío para selección explícita
  const ambiguousRes = parseDocumentText(
    'Nota breve de trabajo interno\n\nTexto general sin marcadores inequívocos de apartado.',
    'nota-general.txt'
  );
  assert.notEqual(ambiguousRes.classificationConfidence, 'unambiguous');
  assert.equal(buildInitialMetadata(ambiguousRes).categorySlug, '');

  // Destino móvil Constitución (primera tarjeta de Legislación)
  const constDest = describeMobileDestination({
    categorySlug: 'legislacion',
    title: 'Constitución de la República de Cuba',
    documentType: 'Constitución',
    tags: [CONSTITUTION_CANONICAL_TAG],
  });
  assert.equal(constDest.isConstitutionFeaturedCard, true);

  // 2. Fixture sintético de Constitución (limpieza [Página N], unión de líneas partidas, sin duplicar heading, árbol completo)
  const synthConstLines = [
    '[Página 1]',
    'CONSTITUCIÓN DE LA REPÚBLICA DE CUBA',
    '',
    'PREÁMBULO',
    'PREÁMBULO',
    'NOSOTROS, el pueblo de Cuba, inspirados en el heroísmo y el patriotismo de quienes lucharon por una',
    '[Página 2]',
    'patria libre, independiente y soberana.',
    '',
    'TÍTULO I',
    'FUNDAMENTOS POLÍTICOS',
    '',
    'CAPÍTULO I',
    'PRINCIPIOS FUNDAMENTALES',
    '',
    'SECCIÓN PRIMERA',
    'DEL ESTADO SOCIALISTA',
    '',
    'ARTÍCULO 1. Cuba es un Estado socialista de derecho y justicia social.',
    'a) democrático, independiente y soberano;',
    'b) organizado con todos y para el bien de todos.',
    '',
    'ARTÍCULO 2. El nombre del Estado cubano es República de Cuba.',
    '',
    'TÍTULO II',
    'DERECHOS Y DEBERES',
    '',
    'ARTÍCULO 3. En la República de Cuba la soberanía reside intransferiblemente en el pueblo.',
    '',
    'DISPOSICIONES ESPECIALES',
    'ÚNICA: Disposición especial sintética de prueba.',
    '',
    'DISPOSICIONES TRANSITORIAS',
    'PRIMERA: Disposición transitoria sintética.',
    '',
    'DISPOSICIONES FINALES',
    'PRIMERA: La presente Constitución entra en vigor al publicarse.',
  ].join('\n');

  const synthConst = parseDocumentText(
    synthConstLines,
    'constitucion-republica-cuba.txt'
  );
  assert.equal(synthConst.suggestedCategorySlug, 'legislacion');
  assert.equal(synthConst.suggestedDocumentType, 'Constitución');
  assert.ok(synthConst.suggestedTags?.includes(CONSTITUTION_CANONICAL_TAG));
  assert.equal(synthConst.structuralProfile, 'constitution');
  assert.ok((synthConst.pageMarkersRemoved ?? 0) >= 2);
  assert.ok(synthConst.sections.every((s) => !s.body.includes('[Página')));

  // Verifica que el preámbulo unificó la frase partida y no duplicó encabezado
  const preambuloSec = synthConst.sections.find((s) => /PREÁMBULO/i.test(s.heading));
  assert.ok(preambuloSec);
  assert.ok(!/^PREÁMBULO\b/i.test(preambuloSec.body.trim()));
  assert.ok(preambuloSec.body.includes('una patria libre'));

  const parsedConst = parseConstitutionFromSections(synthConst.sections);
  assert.equal(parsedConst.hasPreamble, true);
  assert.equal(parsedConst.titles.length, 2);
  assert.equal(parsedConst.allArticles.length, 3);
  assert.equal(parsedConst.dispositions.especiales.length, 1);
  assert.equal(parsedConst.dispositions.transitorias.length, 1);
  assert.equal(parsedConst.dispositions.finales.length, 1);
  assert.equal(parsedConst.anomalies.length, 0);

  // Fixture sintético Constitución > 250 unidades finas -> auto-agrupa <= 250 secciones sin perder artículos
  const bigConstChunks: string[] = [
    'CONSTITUCIÓN DE LA REPÚBLICA DE CUBA',
    '',
    'PREÁMBULO',
    'Preámbulo de prueba de Constitución extensa.',
  ];
  let artNum = 1;
  for (let t = 1; t <= 10; t += 1) {
    bigConstChunks.push(`\nTÍTULO ${t}\nMATERIA SINTÉTICA ${t}`);
    for (let a = 0; a < 26; a += 1) {
      bigConstChunks.push(`\nARTÍCULO ${artNum}. Texto íntegro del artículo ${artNum}.`);
      artNum += 1;
    }
  }
  const bigConst = parseDocumentText(
    bigConstChunks.join('\n'),
    'constitucion-extensa.txt'
  );
  assert.ok(bigConst.sections.length <= LIMITS.MAX_SECTIONS_PER_VERSION);
  assert.equal(bigConst.issues.filter((i) => i.level === 'error').length, 0);
  const bigConstParsed = parseConstitutionFromSections(bigConst.sections);
  assert.equal(bigConstParsed.allArticles.length, 260);
  assert.equal(bigConstParsed.anomalies.length, 0);

  // 3. Fixture sintético de Transformaciones (23 ejes en 1 documento maestro, incluyendo Eje 5, # y 11.1)
  const axesBlocks: string[] = [
    'TRANSFORMACIONES ECONÓMICAS Y SOCIALES — 23 EJES Y 176 MEDIDAS',
    '',
  ];
  for (let n = 1; n <= 23; n += 1) {
    const axisHeader =
      n === 5
        ? `Eje 5. Transformación del sistema empresarial estatal`
        : n % 2 === 0
          ? `Eje ${n}. Prioridad estratégica ${n}`
          : `Eje temático ${n}. Prioridad estratégica ${n}`;
    axesBlocks.push(`[Página ${n}]`);
    axesBlocks.push(axisHeader);
    axesBlocks.push(axisHeader); // Duplicado intencional para comprobar deduplicación
    if (n === 11) {
      axesBlocks.push('11.1 Subgrupo institucional de finanzas');
      axesBlocks.push('Transformación 1. Fortalecer la disciplina fiscal.');
      axesBlocks.push('a) Revisar el presupuesto local;');
      axesBlocks.push('• Publicar informes trimestrales.');
    } else if (n === 5) {
      axesBlocks.push('# Subgrupo de autonomía empresarial');
      axesBlocks.push('1. Ampliar la autonomía financiera de la empresa');
      axesBlocks.push('estatal socialista.');
      axesBlocks.push('2. Reducir estructuras intermedias.');
    } else {
      axesBlocks.push(`Transformación 1. Medida concreta del eje ${n}.`);
      axesBlocks.push(`Transformación 2. Segunda medida del eje ${n}.`);
    }
    axesBlocks.push('');
  }

  const fullTransf = parseDocumentText(
    axesBlocks.join('\n'),
    'transformaciones-23-ejes.txt'
  );
  assert.equal(
    fullTransf.suggestedCategorySlug,
    'transformaciones_economicas_sociales'
  );
  assert.equal(fullTransf.structuralProfile, 'transformations');
  for (const tag of TRANSFORMACIONES_CANONICAL_TAGS) {
    assert.ok(fullTransf.suggestedTags?.includes(tag));
  }
  assert.ok(fullTransf.sections.every((s) => !s.body.includes('[Página')));

  const parsedAxes = parseTransformationAxesFromSections(fullTransf.sections);
  assert.equal(parsedAxes.axes.length, 23);
  assert.equal(parsedAxes.stats.missingAxisNumbers.length, 0);
  assert.equal(parsedAxes.anomalies.length, 0);
  const axis5 = parsedAxes.axes.find((a) => a.number === 5);
  assert.ok(axis5, 'Debe detectar explícitamente Eje 5');
  assert.equal(axis5.transformations.length, 2);
  assert.equal(axis5.subgroups.length, 1);
  const axis11 = parsedAxes.axes.find((a) => a.number === 11);
  assert.ok(axis11);
  assert.equal(axis11.subgroups.length, 1);
  assert.ok(
    axis11.transformations[0].incisos.length +
      axis11.transformations[0].bullets.length >=
      2
  );

  // Fixture parcial (faltan Eje 5 y Eje 19): no inventa ejes; permite borrador con alerta; bloquea publicar hasta confirmar revisión
  const partialSections = fullTransf.sections.filter(
    (s) => !/^Eje\s+(?:temático\s+)?(?:5|19)\b/i.test(s.heading)
  );
  const partialRecalc = recalculateParsedSections(
    partialSections,
    'transformations'
  );
  const partialParse = {
    ...fullTransf,
    sections: partialRecalc.sections,
    issues: partialRecalc.issues,
    normalizedContent: partialRecalc.normalizedContent,
    totalBytes: partialRecalc.totalBytes,
  };
  const partialAxes = parseTransformationAxesFromSections(partialParse.sections);
  assert.equal(partialAxes.axes.length, 21);
  assert.deepEqual(partialAxes.stats.missingAxisNumbers, [5, 19]);

  const partialMeta = buildInitialMetadata(partialParse);
  const partialCheck = validateMetadataAndParse(
    {
      metadata: partialMeta,
      parseResult: partialParse,
      fileSizeBytes: partialParse.totalBytes,
    },
    [...ALLOWED_CATEGORY_SLUGS],
    LIMITS
  );
  assert.equal(partialCheck.errors.length, 0, 'Borrador con ejes faltantes debe permitirse');
  assert.ok(partialCheck.structuralWarnings.length > 0);

  const partialQueueItem: QueueItem = {
    localId: 'partial-transf',
    fileName: 'transformaciones-parcial.txt',
    fileSizeBytes: partialParse.totalBytes,
    parseResult: partialParse,
    metadata: partialMeta,
    metadataSource: 'auto_suggested',
    manifestMatched: false,
    duplicateCheckState: 'checked',
    duplicateResult: { isDuplicate: false, matches: [] },
    selected: true,
    structuralReviewConfirmed: false,
    operationStatus: 'listo',
    validationErrors: partialCheck.errors,
    validationWarnings: partialCheck.warnings,
  };
  assert.equal(isItemEligibleForSelection(partialQueueItem), true);
  assert.equal(hasUnconfirmedStructuralWarnings(partialQueueItem), true);
  assert.equal(isItemEligibleForPublish(partialQueueItem), false);
  assert.equal(
    isItemEligibleForPublish({
      ...partialQueueItem,
      structuralReviewConfirmed: true,
    }),
    true
  );

  // Utilidades de limpieza de líneas y deduplicación de headings
  const cleaned = cleanDocumentLinesForAndroid(
    '[Página 1]\nLínea partida con guion-\n[Página 2]\nnado correctamente.'
  );
  const cleanedText = cleaned.lines.map((l) => l.text).join('\n');
  assert.equal(cleaned.pageMarkersRemoved, 2);
  assert.ok(cleanedText.includes('guionnado') || cleanedText.includes('guion-'));
  assert.equal(
    stripDuplicatedHeadingFromBody('Eje 5. Empresa', 'Eje 5. Empresa\nCuerpo real.'),
    'Cuerpo real.'
  );

  console.log(
    `PASS editorial_classifier_and_structure_tests (constitution_articles=${bigConstParsed.allArticles.length}, axes=${parsedAxes.axes.length}/23, partial_missing=${partialAxes.stats.missingAxisNumbers.join(',')})`
  );
}

async function runLiveReadOnlyChecks() {
  const realClient = createConvexComunDocClient(CONVEX_DEPLOYMENT_URL);
  const categories = await realClient.checkPublicConnection();
  const deviceAuth = createDeviceAuthService({
    backend: realClient,
    store: createMemoryDeviceStore(),
  });
  const gate = await deviceAuth.checkSecurityGate('https://admin.comundoc.org');
  assert.equal(gate.allowed, false, 'Origen no autorizado no debe pasar el security gate');
  console.log(
    `PASS live_readonly_checks url=${CONVEX_DEPLOYMENT_URL} public_categories=${categories.length} device_gate_allowed=${gate.allowed} gate_reason=${gate.reason}`
  );
}

function runEditorialRedesignIntegrityTests() {
  const root = process.cwd();
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const mainTsx = fs.readFileSync(path.join(root, 'src', 'main.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(root, 'src', 'App.tsx'), 'utf8');
  const indexCss = fs.readFileSync(path.join(root, 'src', 'index.css'), 'utf8');
  const catalogTsx = fs.readFileSync(
    path.join(root, 'src', 'components', 'CatalogView.tsx'),
    'utf8'
  );

  // Aislamiento estricto: el bundle productivo jamás importa fixtures ni rutas bypass
  for (const [label, content] of [
    ['index.html', indexHtml],
    ['src/main.tsx', mainTsx],
    ['src/App.tsx', appTsx],
  ] as const) {
    assert.ok(
      !content.includes('visual-harness'),
      `${label} no debe referenciar scripts/visual-harness`
    );
    assert.ok(
      !content.includes('synthetic-local-fixture-only'),
      `${label} no debe contener fixtures sintéticos`
    );
    assert.ok(
      !content.includes('fonts.googleapis.com') &&
        !content.includes('fonts.gstatic.com'),
      `${label} no debe cargar fuentes externas`
    );
  }

  // Seguridad de acceso intacta: CoverScreen + LoginView antes del panel privado
  assert.ok(appTsx.includes('<CoverScreen'), 'CoverScreen debe permanecer activo');
  assert.ok(appTsx.includes('<LoginView'), 'LoginView debe permanecer activo');
  assert.ok(appTsx.includes('<AdminShell'), 'AdminShell editorial debe estar montado');
  assert.ok(
    appTsx.includes('<AdminHomeView'),
    'AdminHomeView debe ser el Inicio del panel autenticado'
  );
  assert.ok(
    appTsx.includes("useState<AppSection>('dashboard')"),
    'La vista inicial tras autenticar debe ser Inicio del panel (dashboard)'
  );
  assert.ok(
    appTsx.includes('change_document_status'),
    'Cambiar estado de publicación debe pasar por confirmación explícita'
  );

  // Paleta institucional ComunDoc y cero modo oscuro automático
  assert.ok(indexCss.includes('#faf8f4') || indexCss.includes('#FAF8F4'));
  assert.ok(indexCss.includes('#0c3168') || indexCss.includes('#0C3168'));
  assert.ok(indexCss.includes('#c9363f') || indexCss.includes('#C9363F'));
  assert.ok(indexCss.includes('.font-editorial'));

  // Edición de metadatos sin despublicar por accidente
  assert.ok(
    catalogTsx.includes('onRequestSetDocumentStatus'),
    'CatalogView debe exigir confirmación explícita para cambios de estado'
  );
  assert.ok(
    catalogTsx.includes('status: preservedStatus'),
    'Guardar metadatos debe conservar intacto el estado actual del documento'
  );

  console.log('PASS editorial_redesign_integrity_tests');
}

async function main() {
  runHoldGestureTests();
  runCredentialPolicyTests();
  runOriginPolicyTests();
  await runCryptoAndCanonicalTests();
  runParserTests();
  runEditorialClassifierAndStructureTests();
  runEditorialRedesignIntegrityTests();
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
