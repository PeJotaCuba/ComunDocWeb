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
  isStrictDeviceEnforcementEnabled,
  isValidRecoveryKey,
  MIN_ADMIN_ACTIVE_DEVICES,
  MAX_ADMIN_ACTIVE_DEVICES,
  DEFAULT_ADMIN_ACTIVE_DEVICES,
  normalizeAllowedAdminOrigin,
  resolveCanonicalSpeakerId,
  resolveMaxActiveDevices,
  sanitizeDeviceLabel,
  validateAuthorPortraitUploadMetadata,
  validateMaxActiveDevices,
  validateNewPasswordPolicy,
  validatePinPolicy,
} from '../convex/lib/securityRules.ts';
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
  assert.equal(resolveCanonicalSpeakerId('José Martí'), null);

  assert.equal(validateAuthorPortraitUploadMetadata('image/jpeg', 1024).ok, true);
  assert.equal(validateAuthorPortraitUploadMetadata('image/png', 2048).ok, true);
  assert.equal(
    validateAuthorPortraitUploadMetadata('image/webp', 5 * 1024 * 1024).ok,
    true
  );
  assert.equal(
    validateAuthorPortraitUploadMetadata('image/svg+xml', 1024).ok,
    false
  );
  assert.equal(
    validateAuthorPortraitUploadMetadata('image/png', 5 * 1024 * 1024 + 1).ok,
    false
  );
  assert.equal(validateAuthorPortraitUploadMetadata('image/png', 0).ok, false);

  const portraitMap: CanonicalPortraitMap = new Map([
    [
      'fidel-castro-ruz',
      {
        speakerId: 'fidel-castro-ruz',
        imageUrl: 'https://famous-emu-297.convex.cloud/api/storage/fidel-img',
        revision: 3,
        updatedAt: 2000,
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
