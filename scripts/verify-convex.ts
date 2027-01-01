import assert from 'node:assert/strict';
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

async function main() {
  await runCryptoAndHashParityTests();
  runSecurityRulesTests();
  runAuthorPortraitsParityTests();
  runPrivilegedMutationsAuditTests();
  runDeployScriptGuardTests();
}

main().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
