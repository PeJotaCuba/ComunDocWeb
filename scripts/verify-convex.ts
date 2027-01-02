import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {
  buildEphemerisStableKey,
  computeEphemerisContentHash,
  compareEphemerides,
  deriveDeterministicEphemerisTitle,
  formatMonthDay,
  getHavanaCivilDate,
  isValidEphemerisDate,
  MAX_EPHEMERIS_IMPORT_BATCH,
  MAX_EPHEMERIS_TEXT_LENGTH,
  MAX_EPHEMERIS_TITLE_LENGTH,
  parseEphemeridesTxt,
  resolveEphemerisDateForYear,
  SAMPLE_EPHEMERIDES_BLOCKS_TXT,
  SAMPLE_EPHEMERIDES_CALENDAR_ES_TXT,
  SAMPLE_EPHEMERIDES_PIPE_TXT,
  serializeEphemerisContentCanonical,
  shouldShowSeparateEphemerisTitle,
  validateEphemerisInput,
} from '../convex/lib/ephemeridesRules';
import { computeEphemerisImportPreview } from '../src/lib/ephemerides';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeDeviceIdFromJwk,
  parseAndValidateP256PublicKeyJwk,
  verifyConstantTimeString,
  verifyEcdsaP256Signature,
} from '../convex/lib/cryptoNode.ts';
import {
  AUTHOR_SPEAKER_IDS,
  buildSyncManifestEntry,
  buildUpdateCredentialHashableArgs,
  canonicalizeOperationArgs,
  computeOperationArgsHashWeb,
  hasDocumentVersionChanged,
  isSafePublicHttpsImageUrl,
  isStrictDeviceEnforcementEnabled,
  isValidRecoveryKey,
  MAX_AUTHOR_PORTRAIT_ORIGINAL_BYTES,
  MAX_IMAGE_THUMBNAIL_BYTES,
  MAX_NEWS_IMAGE_BYTES,
  MIN_ADMIN_ACTIVE_DEVICES,
  MAX_ADMIN_ACTIVE_DEVICES,
  DEFAULT_ADMIN_ACTIVE_DEVICES,
  normalizeAllowedAdminOrigin,
  resolveCanonicalSpeakerId,
  resolveEffectiveAuthorImageUrl,
  resolveMaxActiveDevices,
  sanitizeDeviceLabel,
  validateAuthorPortraitUploadMetadata,
  validateImageVariantUploadMetadata,
  validateMaxActiveDevices,
  validateNewPasswordPolicy,
  validatePinPolicy,
} from '../convex/lib/securityRules.ts';
import {
  computeThumbnailDimensions,
  validatePortraitAspectAndSize,
} from '../src/lib/imageThumbnails.ts';
import {
  resolveDocumentPortraitProjection,
  toPublicDocumentSummary,
  type CanonicalPortraitMap,
} from '../convex/documents.ts';
import {
  canonicalizeOperationArgs as webCanonicalizeOperationArgs,
  computeDeviceIdFromPublicKey as webComputeDeviceIdFromPublicKey,
  computeOperationArgsHash as webComputeOperationArgsHash,
  generateDeviceIdentity,
  signChallengeUtf8,
} from '../src/lib/deviceCrypto.ts';

async function runCryptoAndHashParityTests() {
  const identity = await generateDeviceIdentity();

  // 1. Paridad exacta de deviceId (SPKI SHA-256) entre WebCrypto y Node crypto
  const webDeviceId = await webComputeDeviceIdFromPublicKey(identity.publicKey);
  const nodeDeviceId = computeDeviceIdFromJwk(identity.publicKeyJwk);
  assert.equal(webDeviceId, identity.deviceId);
  assert.equal(nodeDeviceId, webDeviceId);
  assert.match(nodeDeviceId, /^[0-9a-f]{64}$/);

  // 2. Firma UTF-8 IEEE-P1363 WebCrypto <-> verificación Node crypto
  const challenge = 'comundoc:auth:áéíóú-ñ-¿2026?';
  const signature = await signChallengeUtf8(identity.privateKey, challenge);
  assert.equal(
    verifyEcdsaP256Signature(identity.publicKeyJwk, challenge, signature),
    true
  );
  assert.equal(
    verifyEcdsaP256Signature(identity.publicKeyJwk, `${challenge}!`, signature),
    false
  );
  assert.equal(
    verifyEcdsaP256Signature(
      identity.publicKeyJwk,
      challenge,
      `${signature.slice(0, -2)}AA`
    ),
    false
  );

  // 3. Rechazar JWK inválido o con componente privado `d`
  const parsedPub = JSON.parse(identity.publicKeyJwk) as Record<string, unknown>;
  assert.throws(() => parseAndValidateP256PublicKeyJwk('not-json'));
  assert.throws(() =>
    parseAndValidateP256PublicKeyJwk(JSON.stringify({ ...parsedPub, kty: 'RSA' }))
  );
  assert.throws(() =>
    parseAndValidateP256PublicKeyJwk(JSON.stringify({ ...parsedPub, d: 'leak' }))
  );

  // 4. Paridad exacta de argsHash recursivo (cliente <-> servidor)
  const complexArgs = {
    sessionToken: 'ignore-session',
    operationGrant: 'ignore-grant',
    zebra: 42,
    omitMe: undefined,
    arrayField: [{ z: 1, a: 2 }, undefined, 'texto-ñ'],
    nested: { b: true, a: { second: 'dos', first: 'uno' } },
  };
  assert.equal(
    canonicalizeOperationArgs(complexArgs),
    webCanonicalizeOperationArgs(complexArgs)
  );
  assert.equal(
    await computeOperationArgsHashWeb(complexArgs),
    await webComputeOperationArgsHash(complexArgs)
  );

  // 5. Caso especial updateCredential: solo tipos en argsHash (sin credenciales crudas)
  const credHashArgs = buildUpdateCredentialHashableArgs({
    currentCredentialType: 'password',
    newCredentialType: 'pin',
  });
  assert.deepEqual(Object.keys(credHashArgs).sort(), [
    'currentCredentialType',
    'newCredentialType',
  ]);
  assert.equal(
    await computeOperationArgsHashWeb(credHashArgs),
    await webComputeOperationArgsHash({
      sessionToken: 'tok-x',
      operationGrant: 'grant-x',
      currentCredentialType: 'password',
      newCredentialType: 'pin',
    })
  );

  console.log('PASS convex_crypto_and_argshash_parity_tests');
}

function runSecurityRulesTests() {
  // Origen HTTPS autorizado
  assert.equal(
    normalizeAllowedAdminOrigin('https://admin.comundoc.org/'),
    'https://admin.comundoc.org'
  );
  assert.equal(normalizeAllowedAdminOrigin('http://admin.comundoc.org'), null);
  assert.equal(normalizeAllowedAdminOrigin('https://localhost:3000'), null);
  assert.equal(normalizeAllowedAdminOrigin('https://127.0.0.1:8443'), null);
  assert.equal(normalizeAllowedAdminOrigin('https://[::1]'), null);
  assert.equal(
    normalizeAllowedAdminOrigin('https://ais-dev-abc.us-west2.run.app'),
    null
  );
  assert.equal(
    normalizeAllowedAdminOrigin('https://admin.comundoc.org/subpath'),
    null
  );

  // Recovery key 22 dígitos + comparación constante
  assert.equal(isValidRecoveryKey('1234567890123456789012'), true);
  assert.equal(isValidRecoveryKey('123456789012345678901'), false);
  assert.equal(isValidRecoveryKey('123456789012345678901A'), false);
  assert.equal(
    verifyConstantTimeString('1234567890123456789012', '1234567890123456789012'),
    true
  );
  assert.equal(
    verifyConstantTimeString('1234567890123456789012', '1234567890123456789013'),
    false
  );
  assert.equal(verifyConstantTimeString('', 'abc'), false);

  // Políticas de PIN y contraseña fuerte
  assert.equal(validatePinPolicy(' 482910 ').ok, true);
  assert.equal(validatePinPolicy('12345').ok, false);
  assert.equal(validatePinPolicy('1234567890123').ok, false);
  assert.equal(validatePinPolicy('12ab56').ok, false);

  assert.equal(validateNewPasswordPolicy('ClaveSegura2026!', 'admin').ok, true);
  assert.equal(validateNewPasswordPolicy('ClaveAdmin2026!', 'admin').ok, false);
  assert.equal(validateNewPasswordPolicy('Corta1A!', 'admin').ok, false);

  // Modo estricto vs transición
  assert.equal(isStrictDeviceEnforcementEnabled('strict'), true);
  assert.equal(isStrictDeviceEnforcementEnabled('true'), true);
  assert.equal(isStrictDeviceEnforcementEnabled('transition'), false);
  assert.equal(isStrictDeviceEnforcementEnabled(undefined), false);

  // Límite multi-dispositivo (1 a 3 navegadores, tope absoluto 3)
  assert.equal(MIN_ADMIN_ACTIVE_DEVICES, 1);
  assert.equal(MAX_ADMIN_ACTIVE_DEVICES, 3);
  assert.equal(DEFAULT_ADMIN_ACTIVE_DEVICES, 3);
  assert.equal(resolveMaxActiveDevices(undefined), 3);
  assert.equal(resolveMaxActiveDevices(null), 3);
  assert.equal(resolveMaxActiveDevices(1), 1);
  assert.equal(resolveMaxActiveDevices(2), 2);
  assert.equal(resolveMaxActiveDevices(3), 3);
  assert.equal(resolveMaxActiveDevices(5), 3);
  assert.equal(resolveMaxActiveDevices(0), 1);

  assert.equal(validateMaxActiveDevices(1).ok, true);
  assert.equal(validateMaxActiveDevices(2).ok, true);
  assert.equal(validateMaxActiveDevices(3).ok, true);
  assert.equal(validateMaxActiveDevices(0).ok, false);
  assert.equal(validateMaxActiveDevices(4).ok, false);
  assert.equal(validateMaxActiveDevices(1.5).ok, false);
  assert.equal(validateMaxActiveDevices('2').ok, false);

  assert.equal(sanitizeDeviceLabel('  Oficina   principal  '), 'Oficina principal');
  assert.equal(sanitizeDeviceLabel('   '), undefined);
  assert.equal(sanitizeDeviceLabel('x'.repeat(80))?.length, 48);

  console.log('PASS convex_security_rules_tests');
}

function runAuthorPortraitsParityTests() {
  assert.deepEqual([...AUTHOR_SPEAKER_IDS], [
    'fidel-castro-ruz',
    'raul-castro-ruz',
    'miguel-diaz-canel-bermudez',
  ]);

  assert.equal(resolveCanonicalSpeakerId('Fidel Castro Ruz'), 'fidel-castro-ruz');
  assert.equal(resolveCanonicalSpeakerId('Cmdte. Fidel Castro'), 'fidel-castro-ruz');
  assert.equal(resolveCanonicalSpeakerId('Raúl Castro Ruz'), 'raul-castro-ruz');
  assert.equal(
    resolveCanonicalSpeakerId('Miguel Díaz-Canel Bermúdez'),
    'miguel-diaz-canel-bermudez'
  );
  assert.equal(
    resolveCanonicalSpeakerId('miguel-diaz-canel-bermudez'),
    'miguel-diaz-canel-bermudez'
  );
  assert.equal(
    resolveCanonicalSpeakerId(undefined, ['orador:raul-castro-ruz']),
    'raul-castro-ruz'
  );
  assert.equal(resolveCanonicalSpeakerId('José Martí'), null);

  // Validación estricta por variante (retrato 1 MB, miniatura 256 KB, noticia 5 MB)
  assert.equal(MAX_AUTHOR_PORTRAIT_ORIGINAL_BYTES, 1 * 1024 * 1024);
  assert.equal(MAX_IMAGE_THUMBNAIL_BYTES, 256 * 1024);
  assert.equal(MAX_NEWS_IMAGE_BYTES, 5 * 1024 * 1024);

  assert.equal(validateAuthorPortraitUploadMetadata('image/jpeg', 1024).ok, true);
  assert.equal(validateAuthorPortraitUploadMetadata('image/png', 2048).ok, true);
  assert.equal(
    validateAuthorPortraitUploadMetadata('image/webp', 1 * 1024 * 1024).ok,
    true
  );
  assert.equal(
    validateAuthorPortraitUploadMetadata('image/webp', 1 * 1024 * 1024 + 1).ok,
    false
  );
  assert.equal(
    validateAuthorPortraitUploadMetadata('image/svg+xml', 1024).ok,
    false
  );
  assert.equal(validateAuthorPortraitUploadMetadata('image/png', 0).ok, false);

  assert.equal(
    validateImageVariantUploadMetadata('image/webp', 256 * 1024, 'thumbnail').ok,
    true
  );
  assert.equal(
    validateImageVariantUploadMetadata('image/webp', 256 * 1024 + 1, 'thumbnail').ok,
    false
  );
  assert.equal(
    validateImageVariantUploadMetadata('image/jpeg', 5 * 1024 * 1024, 'news').ok,
    true
  );
  assert.equal(
    validateImageVariantUploadMetadata('image/jpeg', 5 * 1024 * 1024 + 1, 'news').ok,
    false
  );

  // Validación de URLs HTTPS públicas seguras para imágenes
  assert.equal(
    isSafePublicHttpsImageUrl('https://famous-emu-297.convex.cloud/api/storage/abc'),
    true
  );
  assert.equal(isSafePublicHttpsImageUrl('http://example.com/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://user:pass@example.com/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://localhost/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://127.0.0.1/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://192.168.1.5/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://10.0.0.2/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://172.16.0.9/a.webp'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://169.254.169.254/latest'), false);
  assert.equal(isSafePublicHttpsImageUrl('https://intranet.local/img.png'), false);

  // Helpers de miniatura y proporción 1:1 en cliente
  assert.equal(
    validatePortraitAspectAndSize(200_000, 'image/webp', { width: 1122, height: 1122 }).ok,
    true
  );
  assert.equal(
    validatePortraitAspectAndSize(200_000, 'image/webp', { width: 1200, height: 800 }).ok,
    false
  );
  assert.equal(
    validatePortraitAspectAndSize(1 * 1024 * 1024 + 1, 'image/webp', { width: 1000, height: 1000 }).ok,
    false
  );
  assert.deepEqual(
    computeThumbnailDimensions(1122, 1122, { maxDimension: 256, squareCrop: true }),
    { sx: 0, sy: 0, sw: 1122, sh: 1122, dw: 256, dh: 256 }
  );
  assert.deepEqual(
    computeThumbnailDimensions(1280, 720, { maxDimension: 640, squareCrop: false }),
    { sx: 0, sy: 0, sw: 1280, sh: 720, dw: 640, dh: 360 }
  );

  const portraitMap: CanonicalPortraitMap = new Map([
    [
      'fidel-castro-ruz',
      {
        speakerId: 'fidel-castro-ruz',
        imageUrl: 'https://famous-emu-297.convex.cloud/api/storage/fidel-img',
        thumbnailUrl: 'https://famous-emu-297.convex.cloud/api/storage/fidel-thumb',
        revision: 3,
        updatedAt: 2000,
      },
    ],
    [
      'raul-castro-ruz',
      {
        speakerId: 'raul-castro-ruz',
        imageUrl: undefined,
        thumbnailUrl: undefined,
        revision: 4,
        updatedAt: 3000,
      },
    ],
  ]);

  const projection = resolveDocumentPortraitProjection(
    'Fidel Castro Ruz',
    portraitMap
  );
  assert.equal(projection.authorSpeakerId, 'fidel-castro-ruz');
  assert.equal(
    projection.authorImageUrl,
    'https://famous-emu-297.convex.cloud/api/storage/fidel-img'
  );
  assert.equal(
    projection.authorThumbnailUrl,
    'https://famous-emu-297.convex.cloud/api/storage/fidel-thumb'
  );
  assert.equal(projection.authorImageRevision, 3);
  assert.equal(projection.authorPortraitRevision, 3);

  const summary = toPublicDocumentSummary(
    {
      _id: 'doc-1',
      categorySlug: 'discursos',
      title: 'Discurso de prueba',
      author: 'Fidel Castro Ruz',
      updatedAt: 1000,
      revision: 2,
      currentVersionId: 'ver-1',
      currentVersionLabel: 'v1.0',
      versionCount: 1,
      tags: ['historia'],
    },
    portraitMap
  );
  assert.equal(
    summary.authorImageUrl,
    'https://famous-emu-297.convex.cloud/api/storage/fidel-img'
  );
  assert.equal(
    summary.authorThumbnailUrl,
    'https://famous-emu-297.convex.cloud/api/storage/fidel-thumb'
  );
  assert.equal(summary.authorImageRevision, 3);

  // Anti-resurrección: si el retrato canónico fue retirado, NO caer a doc.authorImageUrl legado
  const clearedSummary = toPublicDocumentSummary(
    {
      _id: 'doc-2',
      categorySlug: 'discursos',
      title: 'Discurso con retrato retirado',
      author: 'Raúl Castro Ruz',
      authorImageUrl: 'https://cdn.example.org/legacy-raul.webp',
      updatedAt: 1000,
      revision: 2,
      currentVersionId: 'ver-1',
      currentVersionLabel: 'v1.0',
      versionCount: 1,
      tags: ['orador:raul-castro-ruz'],
    },
    portraitMap
  );
  assert.equal(clearedSummary.authorImageUrl, undefined);
  assert.equal(clearedSummary.authorThumbnailUrl, undefined);
  assert.equal(clearedSummary.authorImageRevision, 4);

  const effectiveCleared = resolveEffectiveAuthorImageUrl(
    {
      categorySlug: 'discursos',
      author: 'Raúl Castro Ruz',
      authorImageUrl: 'https://cdn.example.org/legacy-raul.webp',
    },
    new Map([['raul-castro-ruz', null]])
  );
  assert.equal(effectiveCleared, undefined);

  // Detección incremental de cambio cuando cambia el retrato
  const syncBefore = buildSyncManifestEntry('doc-1', {
    _id: 'doc-1',
    status: 'publicado',
    revision: 2 + 2,
    updatedAt: 1500,
    currentVersionId: 'ver-1',
    currentVersionLabel: 'v1.0',
  });
  const syncAfterPortraitUpdate = buildSyncManifestEntry('doc-1', {
    _id: 'doc-1',
    status: 'publicado',
    revision: 2 + 3,
    updatedAt: 2000,
    currentVersionId: 'ver-1',
    currentVersionLabel: 'v1.0',
  });
  assert.equal(
    hasDocumentVersionChanged(
      {
        serverRevision: syncBefore.revision!,
        serverUpdatedAtMs: syncBefore.updatedAt!,
        currentVersionId: 'ver-1',
      },
      syncAfterPortraitUpdate
    ),
    true
  );

  console.log('PASS convex_author_portraits_and_sync_tests');
}

function runPrivilegedMutationsAuditTests() {
  const modules: Array<{ file: string; prefix: string; expectedNames: string[] }> = [
    {
      file: 'convex/adminCatalog.ts',
      prefix: 'adminCatalog',
      expectedNames: [
        'upsertCategory',
        'reorderCategories',
        'importDocumentWithSections',
        'createDocument',
        'updateDocument',
        'setDocumentStatus',
        'publishVersion',
        'addDocumentVersion',
        'upsertSection',
        'generateNewsImageUploadUrl',
        'createNews',
        'updateNews',
        'setNewsStatus',
        'generateSourceUploadUrl',
        'attachSourceFileToDocument',
        'deleteSourceFile',
        'generateAuthorPortraitUploadUrl',
        'upsertAuthorPortrait',
        'removeAuthorPortrait',
      ],
    },
    {
      file: 'convex/adminHomeHighlights.ts',
      prefix: 'adminHomeHighlights',
      expectedNames: [
        'addHomeHighlight',
        'reorderHomeHighlights',
        'setFeaturedHomeHighlight',
        'removeHomeHighlight',
      ],
    },
  ];

  let totalPrivilegedMutations = 0;

  for (const mod of modules) {
    const source = fs.readFileSync(path.resolve(mod.file), 'utf8');
    const matches = [...source.matchAll(/export const ([A-Za-z0-9_]+)\s*=\s*mutation\(\{/g)];
    const foundNames = matches.map((m) => m[1]!);

    assert.deepEqual(
      foundNames,
      mod.expectedNames,
      `Lista de mutaciones en ${mod.file} no coincide con las esperadas`
    );

    for (let i = 0; i < matches.length; i += 1) {
      const name = matches[i]![1]!;
      const start = matches[i]!.index!;
      const end = i + 1 < matches.length ? matches[i + 1]!.index! : source.length;
      const block = source.slice(start, end);

      assert.ok(
        block.includes('operationGrant: v.optional(v.string())'),
        `${mod.prefix}:${name} debe aceptar operationGrant`
      );
      assert.ok(
        block.includes(`"${mod.prefix}:${name}"`),
        `${mod.prefix}:${name} debe pasar el nombre exacto de operación a requirePrivilegedMutation`
      );
      assert.ok(
        block.includes('requirePrivilegedMutation('),
        `${mod.prefix}:${name} debe invocar requirePrivilegedMutation`
      );
      totalPrivilegedMutations += 1;
    }
  }

  assert.equal(totalPrivilegedMutations, 23);

  const catalogSrc = fs.readFileSync(path.resolve('convex/adminCatalog.ts'), 'utf8');
  assert.ok(catalogSrc.includes('export const listAuthorPortraits = query('));
  assert.ok(catalogSrc.includes('clearPortrait: v.optional(v.boolean())'));
  assert.ok(catalogSrc.includes('clearThumbnail: v.optional(v.boolean())'));
  assert.ok(catalogSrc.includes('thumbnailStorageId: v.optional(v.id("_storage"))'));
  assert.ok(catalogSrc.includes('variant: v.optional(v.union(v.literal("portrait"), v.literal("thumbnail")))'));
  assert.ok(catalogSrc.includes('variant: v.optional(v.union(v.literal("original"), v.literal("thumbnail")))'));
  assert.ok(catalogSrc.includes('affectedDocuments'));

  const documentsSrc = fs.readFileSync(path.resolve('convex/documents.ts'), 'utf8');
  assert.ok(documentsSrc.includes('export const listAuthorPortraits = query('));
  assert.ok(documentsSrc.includes('authorThumbnailUrl'));
  assert.ok(documentsSrc.includes('authorImageRevision'));

  const newsSrc = fs.readFileSync(path.resolve('convex/news.ts'), 'utf8');
  assert.ok(newsSrc.includes('thumbnailUrl: resolvedThumbnailUrl'));
  assert.ok(newsSrc.includes('revision: item.revision'));

  // Auditoría multi-dispositivo (sin límite artificial de .first() sobre adminDevices)
  const authGuardSrc = fs.readFileSync(path.resolve('convex/lib/authGuard.ts'), 'utf8');
  const authGuardFlat = authGuardSrc.replace(/\s+/g, ' ');
  assert.ok(authGuardFlat.includes('.some( (device) => device.deviceId === session.deviceId') || authGuardFlat.includes('.some((device) => device.deviceId === session.deviceId'));
  assert.ok(!/\.query\("adminDevices"\)[\s\S]*?\.first\(\)/.test(authGuardSrc));

  const adminAuthSrc = fs.readFileSync(path.resolve('convex/adminAuth.ts'), 'utf8');
  assert.ok(adminAuthSrc.includes('export const listAuthorizedDevices = action('));
  assert.ok(adminAuthSrc.includes('export const updateDeviceLimit = action('));
  assert.ok(adminAuthSrc.includes('export const revokeAuthorizedDevice = action('));
  assert.ok(adminAuthSrc.includes('export const renameAuthorizedDevice = action('));

  const internalSrc = fs.readFileSync(path.resolve('convex/adminAuthInternal.ts'), 'utf8');
  assert.ok(!/\.query\("adminDevices"\)[\s\S]*?\.first\(\)/.test(internalSrc));
  assert.ok(internalSrc.includes('code: "DEVICE_LIMIT_REACHED"'));
  assert.ok(internalSrc.includes('code: "CANNOT_REVOKE_CURRENT_DEVICE"'));
  assert.ok(internalSrc.includes('export const consumeGrantAndApplyDeviceLimit = internalMutation('));
  assert.ok(internalSrc.includes('export const consumeGrantAndRevokeDevice = internalMutation('));
  assert.ok(internalSrc.includes('export const consumeGrantAndRenameDevice = internalMutation('));

  console.log(
    `PASS convex_privileged_mutations_audit (${totalPrivilegedMutations}/23 protected, multi_device_audit=ok)`
  );
}

function runDeployScriptGuardTests() {
  const missingRes = spawnSync(process.execPath, ['scripts/deploy-convex.mjs'], {
    env: { ...process.env, CONVEX_DEPLOY_KEY: '' },
    encoding: 'utf8',
  });
  assert.notEqual(missingRes.status, 0);

  const wrongProjectRes = spawnSync(process.execPath, ['scripts/deploy-convex.mjs'], {
    env: { ...process.env, CONVEX_DEPLOY_KEY: 'prod:other-project-123|fake' },
    encoding: 'utf8',
  });
  assert.notEqual(wrongProjectRes.status, 0);

  console.log('PASS deploy_script_guard_tests');
}

async function runEphemeridesRulesAndContractTests() {
  // 1) Fecha civil en America/Havana (nunca corte UTC)
  // 2027-01-02T03:30:00Z = 2027-01-01 22:30:00 EST en La Habana (UTC-5)
  const havanaNight = getHavanaCivilDate(Date.parse('2027-01-02T03:30:00Z'));
  assert.equal(havanaNight.isoDate, '2027-01-01');
  assert.equal(havanaNight.month, 1);
  assert.equal(havanaNight.day, 1);
  assert.equal(havanaNight.monthDay, '01-01');
  assert.equal(havanaNight.timeZone, 'America/Havana');

  // 2027-01-02T05:05:00Z = 2027-01-02 00:05:00 EST en La Habana
  const havanaAfterMidnight = getHavanaCivilDate(Date.parse('2027-01-02T05:05:00Z'));
  assert.equal(havanaAfterMidnight.isoDate, '2027-01-02');

  // 2) Validación de fechas (incluye 29 de febrero; rechaza 30/02, 31/04, 13/01)
  assert.equal(isValidEphemerisDate(2, 29), true);
  assert.equal(isValidEphemerisDate(2, 30), false);
  assert.equal(isValidEphemerisDate(4, 31), false);
  assert.equal(isValidEphemerisDate(13, 1), false);
  assert.equal(isValidEphemerisDate(0, 10), false);
  assert.equal(formatMonthDay(2, 29), '02-29');

  // 3) Límites de título/texto/año
  assert.equal(
    validateEphemerisInput({
      month: 5,
      day: 19,
      year: 1895,
      title: 'A'.repeat(MAX_EPHEMERIS_TITLE_LENGTH + 1),
      text: 'Texto válido',
    }).ok,
    false
  );
  assert.equal(
    validateEphemerisInput({
      month: 5,
      day: 19,
      year: 2500,
      title: 'Título válido',
      text: 'Texto válido',
    }).ok,
    false
  );
  assert.equal(
    validateEphemerisInput({
      month: 5,
      day: 19,
      title: 'Título válido',
      text: 'B'.repeat(MAX_EPHEMERIS_TEXT_LENGTH + 1),
    }).ok,
    false
  );

  // 4) Muestras descargables parsean limpiamente con autodetección
  const sampleBlocks = parseEphemeridesTxt(SAMPLE_EPHEMERIDES_BLOCKS_TXT);
  assert.equal(sampleBlocks.detectedFormat, 'blocks');
  assert.equal(sampleBlocks.errors.length, 0);
  assert.equal(sampleBlocks.items.length, 3);
  assert.ok(sampleBlocks.items.some((i) => i.month === 2 && i.day === 29 && i.year === undefined));
  assert.ok(sampleBlocks.items[0]!.text.includes('\n'));

  const samplePipe = parseEphemeridesTxt(SAMPLE_EPHEMERIDES_PIPE_TXT);
  assert.equal(samplePipe.detectedFormat, 'pipe');
  assert.equal(samplePipe.errors.length, 0);
  assert.equal(samplePipe.items.length, 3);
  assert.ok(samplePipe.items.some((i) => i.text.includes('\n')));

  // 5) BOM, CRLF, tildes, fecha en español, duplicados idénticos vs conflicto
  const blockWithExtras = `\uFEFFDD/MM: 28 de enero\r\nAÑO: 1853\r\nTÍTULO: Evento histórico de prueba\r\nTEXTO: Línea 1 con ñ y tildes áéíóú.\r\nLínea 2 conservada.\r\n---\r\nFECHA: 28/01\r\nAÑO: 1853\r\nTÍTULO: Evento histórico de prueba\r\nTEXTO: Línea 1 con ñ y tildes áéíóú.\r\nLínea 2 conservada.\r\n---\r\nDD/MM: 28/01\r\nAÑO:\r\nTÍTULO: Registro sin año\r\nTEXTO: Debe quedar al final del día.\r\n---\r\nDD/MM: 28/01\r\nAÑO: 1800\r\nTÍTULO: Registro más antiguo\r\nTEXTO: Debe ir primero.\r\n`;
  const parsedBlocks = parseEphemeridesTxt(blockWithExtras);
  assert.equal(parsedBlocks.errors.length, 0);
  assert.equal(parsedBlocks.skippedIdenticalInFile, 1);
  assert.equal(parsedBlocks.warnings.length, 1);
  assert.equal(parsedBlocks.items.length, 3);
  assert.deepEqual(
    parsedBlocks.items.map((i) => i.year ?? null),
    [1800, 1853, null]
  );

  // Conflicto de clave dentro del mismo archivo (pipe) bloquea importación
  const conflictPipe = [
    '10/10|1868|Evento duplicado|Texto versión A.|',
    '10/10|1868|Evento duplicado|Texto versión B distinta.|',
  ].join('\n');
  const parsedConflict = parseEphemeridesTxt(conflictPipe);
  assert.ok(parsedConflict.errors.some((e) => e.code === 'DUPLICATE_IN_FILE_CONFLICT'));

  // Fecha inválida en pipe reporta línea exacta
  const badDatePipe = [
    '# comentario',
    '30/02|1999|Fecha imposible|No debe pasar.|',
    '15/03|abc|Año malo|No debe pasar.|',
    '15/03|1878|Solo tres columnas',
  ].join('\n');
  const parsedBad = parseEphemeridesTxt(badDatePipe);
  assert.equal(parsedBad.items.length, 0);
  assert.equal(parsedBad.errors.length, 3);
  assert.deepEqual(
    parsedBad.errors.map((e) => e.line),
    [2, 3, 4]
  );
  assert.deepEqual(
    parsedBad.errors.map((e) => e.code),
    ['INVALID_DATE', 'INVALID_YEAR', 'INVALID_FORMAT']
  );

  // Muestra calendario anual en español (incluye conmemoración fija y móvil)
  assert.equal(MAX_EPHEMERIS_IMPORT_BATCH, 1500);
  const sampleCalendar = parseEphemeridesTxt(SAMPLE_EPHEMERIDES_CALENDAR_ES_TXT);
  assert.equal(sampleCalendar.detectedFormat, 'calendar_es');
  assert.equal(sampleCalendar.errors.length, 0);
  assert.equal(sampleCalendar.items.length, 6);
  assert.equal(
    sampleCalendar.items.filter((i) => i.kind === 'national_commemoration').length,
    2
  );
  assert.equal(
    sampleCalendar.items.filter((i) => i.recurrence !== undefined).length,
    1
  );
  assert.ok(sampleCalendar.items.some((i) => i.month === 2 && i.day === 29 && i.year === undefined));
  assert.ok(sampleCalendar.items.some((i) => i.month === 1 && i.day === 28 && i.year === 1853));
  assert.ok(sampleCalendar.items.every((i) => !shouldShowSeparateEphemerisTitle(i.title, i.text)));

  // Casos borde calendar_es: BOM + CRLF + sin tildes + mayúsculas + errores por línea
  const calendarBomCrlf = `\uFEFFEFEMERIDES DE FEBRERO\r\n\r\nDIA 29 DE FEBRERO\r\n1980: Descripción válida en bisiesto.\r\nSin año histórico en bisiesto.\r\n1980: Descripción válida en bisiesto.\r\n`;
  const parsedCalOk = parseEphemeridesTxt(calendarBomCrlf);
  assert.equal(parsedCalOk.detectedFormat, 'calendar_es');
  assert.equal(parsedCalOk.errors.length, 0);
  assert.equal(parsedCalOk.skippedIdenticalInFile, 1);
  assert.equal(parsedCalOk.items.length, 2);
  assert.deepEqual(
    parsedCalOk.items.map((i) => i.year ?? null),
    [1980, null]
  );

  const calendarBad = [
    'Entrada huérfana antes del día',
    'Efemérides de Febrero',
    'Día 15 de marzo:',
    '1959: Bajo encabezado inconsistente',
    'Día 30 de febrero:',
    'Día 10 de febrero:',
    '1959:   ',
    'Efemérides de Trece',
  ].join('\n');
  const parsedCalBad = parseEphemeridesTxt(calendarBad, { format: 'calendar_es' });
  assert.equal(parsedCalBad.items.length, 0);
  assert.deepEqual(
    parsedCalBad.errors.map((e) => [e.line, e.code]),
    [
      [1, 'MISSING_DATE'],
      [3, 'HEADER_DATE_MISMATCH'],
      [4, 'MISSING_DATE'],
      [5, 'INVALID_DATE'],
      [7, 'MISSING_TEXT'],
      [8, 'INVALID_DATE'],
    ]
  );

  // Derivación determinista de título (no corta en "No.", no inventa palabras, no duplica en UI)
  const longWithNo =
    'Antonio Guiteras impulsa el Decreto No. 172, que dispone la intervención provisional de la Compañía Cubana de Electricidad. En recuerdo de este hecho se celebra el Día del Trabajador Eléctrico.';
  const derivedNo = deriveDeterministicEphemerisTitle(longWithNo);
  assert.equal(
    derivedNo,
    'Antonio Guiteras impulsa el Decreto No. 172, que dispone la intervención provisional de la Compañía Cubana de Electricidad.'
  );
  assert.equal(shouldShowSeparateEphemerisTitle(derivedNo, longWithNo), false);
  assert.equal(shouldShowSeparateEphemerisTitle('Natalicio de José Martí', 'Natalicio de José Martí en La Habana el 28 de enero de 1853.'), true);

  // Verificación de solo lectura contra el TXT anual REAL adjunto (si está presente en el entorno)
  const realTxtPath = path.resolve('public/assets/aistudio/Efem_rides_Cuba_-_corregido_ee4737d0.txt');
  if (fs.existsSync(realTxtPath)) {
    const rawReal = fs.readFileSync(realTxtPath, 'utf8');
    const parsedReal = parseEphemeridesTxt(rawReal);
    assert.equal(parsedReal.detectedFormat, 'calendar_es');
    assert.equal(parsedReal.errors.length, 0, `Errores inesperados en TXT real: ${JSON.stringify(parsedReal.errors.slice(0, 5))}`);
    assert.equal(parsedReal.warnings.length, 0, `Advertencias inesperadas en TXT real: ${JSON.stringify(parsedReal.warnings.slice(0, 5))}`);
    assert.equal(parsedReal.skippedIdenticalInFile, 0);
    assert.equal(parsedReal.items.length, 1098);

    const withYear = parsedReal.items.filter((i) => i.year !== undefined);
    const withoutYear = parsedReal.items.filter((i) => i.year === undefined);
    const uniqueDays = new Set(parsedReal.items.map((i) => i.monthDay));
    const uniqueKeys = new Set(parsedReal.items.map((i) => i.stableKey));
    const over180 = parsedReal.items.filter((i) => i.text.length > MAX_EPHEMERIS_TITLE_LENGTH);

    assert.equal(withYear.length, 1085);
    assert.equal(withoutYear.length, 13);
    assert.equal(uniqueDays.size, 366);
    assert.ok(uniqueDays.has('02-29'));
    assert.equal(uniqueKeys.size, 1098);
    assert.equal(over180.length, 6);
    assert.ok(parsedReal.items.every((i) => i.source === undefined));
    assert.ok(parsedReal.items.every((i) => i.title.length <= MAX_EPHEMERIS_TITLE_LENGTH));
    assert.ok(parsedReal.items.every((i) => i.text.length <= MAX_EPHEMERIS_TEXT_LENGTH));
    assert.ok(parsedReal.items.every((i) => !shouldShowSeparateEphemerisTitle(i.title, i.text)));

    // Verificar preservación literal de cada descripción respecto a la línea fuente exacta
    const rawLines = rawReal.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    for (const item of parsedReal.items) {
      const sourceLine = rawLines[item.lineNumber - 1]!.trim();
      const expectedText = item.year !== undefined
        ? sourceLine.replace(/^\d{1,4}\s*:\s*/, '').trim()
        : sourceLine;
      assert.equal(item.text, expectedText, `Texto alterado en línea ${item.lineNumber}`);
    }
    console.log(
      `PASS real_annual_ephemerides_txt (total=${parsedReal.items.length}, withYear=${withYear.length}, withoutYear=${withoutYear.length}, uniqueDays=${uniqueDays.size}, over180=${over180.length}, errors=0)`
    );
  }

  // Verificación de solo lectura contra el TXT fusionado REAL (Efemérides y Conmemoraciones Cuba)
  const mergedTxtPath = path.resolve(
    'public/assets/aistudio/Efem_rides_y_Conmemoraciones_Cuba_-_ComunDoc_4bffc516.txt'
  );
  if (fs.existsSync(mergedTxtPath)) {
    const rawBytes = fs.readFileSync(mergedTxtPath);
    const sha256 = crypto.createHash('sha256').update(rawBytes).digest('hex');
    assert.equal(
      sha256,
      '4bffc516c6024a2cd111e5d6eb07417ec662f42adae7a58ba603c1351adf8962'
    );
    const rawMerged = rawBytes.toString('utf8');
    const parsedMerged = parseEphemeridesTxt(rawMerged);
    assert.equal(parsedMerged.detectedFormat, 'calendar_es');
    assert.equal(
      parsedMerged.errors.length,
      0,
      `Errores inesperados en TXT fusionado: ${JSON.stringify(parsedMerged.errors.slice(0, 5))}`
    );
    assert.equal(
      parsedMerged.warnings.length,
      0,
      `Advertencias inesperadas en TXT fusionado: ${JSON.stringify(parsedMerged.warnings.slice(0, 5))}`
    );
    assert.equal(parsedMerged.skippedIdenticalInFile, 0);
    assert.equal(parsedMerged.items.length, 1168);

    const nationalItems = parsedMerged.items.filter(
      (i) => i.kind === 'national_commemoration'
    );
    const historicalItems = parsedMerged.items.filter((i) => i.kind === 'ephemeris');
    const historicalWithYear = historicalItems.filter((i) => i.year !== undefined);
    const historicalNoYear = historicalItems.filter((i) => i.year === undefined);
    const movableItems = nationalItems.filter((i) => i.recurrence !== undefined);
    const uniqueDays = new Set(parsedMerged.items.map((i) => i.monthDay));
    const uniqueKeys = new Set(parsedMerged.items.map((i) => i.stableKey));

    assert.equal(nationalItems.length, 70);
    assert.equal(historicalWithYear.length, 1085);
    assert.equal(historicalNoYear.length, 13);
    assert.equal(movableItems.length, 3);
    assert.equal(uniqueDays.size, 366);
    assert.ok(uniqueDays.has('02-29'));
    assert.equal(uniqueKeys.size, 1168);
    assert.ok(parsedMerged.items.every((i) => i.source === undefined));
    assert.ok(parsedMerged.items.every((i) => i.title.length <= MAX_EPHEMERIS_TITLE_LENGTH));
    assert.ok(parsedMerged.items.every((i) => i.text.length <= MAX_EPHEMERIS_TEXT_LENGTH));
    assert.ok(
      parsedMerged.items.every((i) => !shouldShowSeparateEphemerisTitle(i.title, i.text))
    );

    // Verificar preservación literal de cada línea (incluyendo la línea 285 de 183 caracteres)
    const rawLines = rawMerged.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
    for (const item of parsedMerged.items) {
      const sourceLine = rawLines[item.lineNumber - 1]!.trim();
      const expectedText =
        item.kind === 'national_commemoration'
          ? sourceLine.replace(/^Conmemoraciones\s+Nacionales\s*:\s*/i, '').trim()
          : item.year !== undefined
            ? sourceLine.replace(/^\d{1,4}\s*:\s*/, '').trim()
            : sourceLine;
      assert.equal(item.text, expectedText, `Texto alterado en línea ${item.lineNumber}`);
    }
    const line285 = parsedMerged.items.find((i) => i.lineNumber === 285);
    assert.ok(line285);
    assert.equal(line285.kind, 'national_commemoration');
    assert.equal(line285.text.length, 183);

    // Verificar resolución determinista de las 3 fechas móviles en 2027 y 2028
    const dogDay = movableItems.find((i) => i.text.includes('Día del Perro'));
    const mothersDay = movableItems.find((i) => i.text.includes('Día de las Madres'));
    const fathersDay = movableItems.find((i) => i.text.includes('Día de los Padres'));
    assert.ok(dogDay && mothersDay && fathersDay);

    assert.equal(resolveEphemerisDateForYear(dogDay, 2027).monthDay, '04-11');
    assert.equal(resolveEphemerisDateForYear(dogDay, 2028).monthDay, '04-09');
    assert.equal(resolveEphemerisDateForYear(mothersDay, 2027).monthDay, '05-09');
    assert.equal(resolveEphemerisDateForYear(mothersDay, 2028).monthDay, '05-14');
    assert.equal(resolveEphemerisDateForYear(fathersDay, 2027).monthDay, '06-20');
    assert.equal(resolveEphemerisDateForYear(fathersDay, 2028).monthDay, '06-18');

    // Verificar invariante de orden: conmemoraciones nacionales SIEMPRE primero
    for (const md of ['01-01', '01-28', '02-24', '04-11', '05-09', '06-20']) {
      const dayItems = parsedMerged.items
        .filter((i) => resolveEphemerisDateForYear(i, 2027).monthDay === md)
        .sort(compareEphemerides);
      assert.ok(dayItems.length >= 2, `Se esperaban >=2 registros en ${md}`);
      assert.equal(
        dayItems[0]!.kind,
        'national_commemoration',
        `La conmemoración nacional debe ir primero en ${md}`
      );
      const firstHistoricalIdx = dayItems.findIndex((i) => i.kind === 'ephemeris');
      if (firstHistoricalIdx !== -1) {
        assert.ok(
          dayItems.slice(firstHistoricalIdx).every((i) => i.kind === 'ephemeris'),
          `Ninguna conmemoración puede quedar tras una efeméride en ${md}`
        );
      }
    }

    console.log(
      `PASS real_merged_ephemerides_and_commemorations_txt (total=${parsedMerged.items.length}, national=${nationalItems.length}, movable=${movableItems.length}, withYear=${historicalWithYear.length}, withoutYear=${historicalNoYear.length}, uniqueDays=${uniqueDays.size}, errors=0)`
    );
  }

  // Errores específicos de conmemoraciones nacionales y fecha móvil
  const badComm = [
    'Efemérides de Abril',
    'Día 12 de abril:',
    'Conmemoraciones Nacionales: Día del Perro (segundo domingo de abril; fecha de 2027).',
    'Conmemoraciones Nacionales:   ',
  ].join('\n');
  const parsedBadComm = parseEphemeridesTxt(badComm, { format: 'calendar_es' });
  assert.equal(parsedBadComm.items.length, 0);
  assert.deepEqual(
    parsedBadComm.errors.map((e) => [e.line, e.code]),
    [
      [3, 'HEADER_DATE_MISMATCH'],
      [4, 'MISSING_TEXT'],
    ]
  );

  // Compatibilidad retroactiva de clave estable y hash canónico para efemérides históricas
  const plainCanonical = serializeEphemerisContentCanonical({
    month: 1,
    day: 28,
    year: 1853,
    kind: 'ephemeris',
    title: 'Natalicio de José Martí',
    text: 'Nace José Martí en La Habana.',
    source: undefined,
    status: 'publicado',
  });
  assert.equal(
    plainCanonical,
    JSON.stringify([
      '01-28',
      1853,
      'Natalicio de José Martí',
      'Nace José Martí en La Habana.',
      null,
      'publicado',
    ])
  );
  assert.equal(
    buildEphemerisStableKey({
      month: 1,
      day: 28,
      year: 1853,
      kind: 'ephemeris',
      title: 'Natalicio de José Martí',
    }),
    '01-28|1853|natalicio de jose marti'
  );
  assert.equal(
    buildEphemerisStableKey({
      month: 4,
      day: 11,
      kind: 'national_commemoration',
      recurrence: {
        type: 'nth_weekday',
        month: 4,
        ordinal: 2,
        weekday: 'sunday',
        referenceYear: 2027,
      },
      title: 'Día del Perro',
    }),
    'nat|nth:04:2:sunday|dia del perro'
  );

  // Límite de lote (> 1500 bloqueado)
  const hugeLines = Array.from(
    { length: MAX_EPHEMERIS_IMPORT_BATCH + 2 },
    (_, i) => `${(i % 28) + 1}/${(i % 12) + 1}|${1800 + (i % 200)}|Registro ${i}|Detalle de prueba ${i}.|`
  ).join('\n');
  const parsedHuge = parseEphemeridesTxt(hugeLines);
  assert.ok(parsedHuge.errors.some((e) => e.code === 'BATCH_LIMIT_EXCEEDED'));

  // 6) Previsualización idempotente (crear / actualizar / omitir)
  const firstEntry = parsedBlocks.items[0]!;
  const secondEntry = parsedBlocks.items[1]!;
  const firstHash = await computeEphemerisContentHash(firstEntry);
  const secondDifferentHash = await computeEphemerisContentHash({
    ...secondEntry,
    text: 'Texto previo diferente',
  });
  const preview = await computeEphemerisImportPreview({
    parsedItems: parsedBlocks.items,
    existingRecords: [
      {
        _id: 'eph-1',
        ...firstEntry,
        contentHash: firstHash,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        _id: 'eph-2',
        ...secondEntry,
        contentHash: secondDifferentHash,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
      },
    ],
  });
  assert.equal(preview.toSkip, 1);
  assert.equal(preview.toUpdate, 1);
  assert.equal(preview.toCreate, 1);

  // Orden determinista explícito (conmemoraciones nacionales siempre primero)
  const sortedYears = [
    { month: 1, day: 1, title: 'Sin año', year: undefined, kind: 'ephemeris' as const },
    { month: 1, day: 1, title: 'Año 1959', year: 1959, kind: 'ephemeris' as const },
    { month: 1, day: 1, title: 'Año 1853', year: 1853, kind: 'ephemeris' as const },
    {
      month: 1,
      day: 1,
      title: 'Conmemoración nacional',
      year: undefined,
      kind: 'national_commemoration' as const,
    },
  ].sort(compareEphemerides);
  assert.deepEqual(
    sortedYears.map((x) => `${x.kind}:${x.year ?? 'null'}`),
    [
      'national_commemoration:null',
      'ephemeris:1853',
      'ephemeris:1959',
      'ephemeris:null',
    ]
  );

  // 7) Auditoría de seguridad en convex/adminEphemerides.ts y convex/ephemerides.ts
  const adminEphSrc = fs.readFileSync(path.resolve('convex/adminEphemerides.ts'), 'utf8');
  const expectedOps = [
    'createEphemeris',
    'updateEphemeris',
    'deleteEphemeris',
    'importEphemeridesBatch',
  ];
  const mutMatches = [...adminEphSrc.matchAll(/export const ([A-Za-z0-9_]+)\s*=\s*mutation\(\{/g)];
  assert.deepEqual(
    mutMatches.map((m) => m[1]!),
    expectedOps
  );
  for (let i = 0; i < mutMatches.length; i += 1) {
    const name = mutMatches[i]![1]!;
    const start = mutMatches[i]!.index!;
    const end = i + 1 < mutMatches.length ? mutMatches[i + 1]!.index! : adminEphSrc.length;
    const block = adminEphSrc.slice(start, end);
    assert.ok(block.includes('operationGrant: v.optional(v.string())'));
    assert.ok(block.includes(`"adminEphemerides:${name}"`));
    assert.ok(block.includes('requirePrivilegedMutation('));
  }
  assert.ok(adminEphSrc.includes('SCOPE_COUNT_MISMATCH'));
  assert.ok(adminEphSrc.includes('SCOPE_ITEM_MISMATCH'));
  assert.ok(adminEphSrc.includes('commemorationCount'));

  const publicEphSrc = fs.readFileSync(path.resolve('convex/ephemerides.ts'), 'utf8');
  assert.ok(publicEphSrc.includes('export const getMeta = query('));
  assert.ok(publicEphSrc.includes('export const getToday = query('));
  assert.ok(publicEphSrc.includes('export const getByDate = query('));
  assert.ok(publicEphSrc.includes('export const listByMonth = query('));
  assert.ok(publicEphSrc.includes('export const listAllPublishedCompact = query('));
  assert.ok(publicEphSrc.includes('getHavanaCivilDate'));
  assert.ok(publicEphSrc.includes('currentYearHavana'));
  assert.ok(publicEphSrc.includes('resolvedYear'));
  assert.ok(publicEphSrc.includes('readPublishedForDate'));
  assert.ok(publicEphSrc.includes('kind'));
  assert.ok(publicEphSrc.includes('recurrence'));
  assert.ok(!publicEphSrc.includes('adminUsers') && !publicEphSrc.includes('adminSessions'));

  console.log('PASS convex_ephemerides_rules_parser_and_security_tests');
}

async function main() {
  await runCryptoAndHashParityTests();
  runSecurityRulesTests();
  runAuthorPortraitsParityTests();
  runPrivilegedMutationsAuditTests();
  await runEphemeridesRulesAndContractTests();
  runDeployScriptGuardTests();
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
