# Contrato Web ↔ Backend: `DeviceAuth` y Despliegue (ComunDoc Admin)

Backend Convex único destino: `https://famous-emu-297.convex.cloud` (`famous-emu-297`)

Este repositorio web contiene tanto el cliente PWA (`src/`) como la fuente de verdad completa del backend Convex (`convex/`). El cliente opera siempre en modo **fail-closed**: exige `DeviceAuth`, origen HTTPS exacto y firma criptográfica de navegador autorizado (configurable dentro del panel de `1` a `3` navegadores; tope máximo absoluto `3`) para toda sesión y mutación privilegiada, rechazando previews `.run.app`, `localhost` y protocolos no HTTPS.

## 1. Secretos del servidor Convex (Dashboard / CLI)

Configurar exclusivamente en los **Secrets** de Convex (`famous-emu-297`):

- **`COMUNDOC_ADMIN_ALLOWED_ORIGIN`**: origen HTTPS definitivo y exacto del panel web en Vercel (por ejemplo `https://admin-comundoc.tudominio.org`), sin barra final, ruta ni dominios `.run.app`/`localhost`.
- **`COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY`**: clave numérica de exactamente **22 dígitos** para recuperar acceso ante cambio de navegador o equipo.
- **`COMUNDOC_ADMIN_DEVICE_ENFORCEMENT`**:
  - Omitido / `"transition"`: transición segura para confirmar el primer enrolamiento del navegador definitivo mientras el cliente web ya exige DeviceAuth completo y firmas P-256.
  - `"strict"`: modo estricto definitivo en servidor; bloquea cualquier método heredado (`signIn`/`changePassword`) y exige `operationGrant` y sesión vinculada al dispositivo en todas las consultas y mutaciones administrativas. *(Si ya está en `"strict"`, no debe desactivarse).*
- **`COMUNDOC_ADMIN_BOOTSTRAP_PASSWORD`**: contraseña inicial de arranque de uso único para `admin` (eliminar después del cambio obligatorio).

Clave de despliegue (solo en **Secrets** privados del entorno / AI Studio, nunca en `.env.example`, `VITE_*` ni código):

- **`CONVEX_DEPLOY_KEY`**: token con formato `prod:famous-emu-297|...` validado por `scripts/deploy-convex.mjs` (`npm run deploy:convex`).

## 2. Identidad criptográfica del navegador

- Algoritmo: **ECDSA P-256** con **SHA-256** (WebCrypto en cliente, `node:crypto` en Convex).
- Clave privada: **no exportable** (`extractable: false`), persistida en IndexedDB (`comundoc-admin-device-auth` / store `identity` / key `primary`).
- Clave pública: exportada como `devicePublicKeyJwk` (string JSON de `{ kty: "EC", crv: "P-256", x, y }`).
- `deviceId`: SHA-256 hexadecimal en minúsculas de los bytes **SPKI DER** de la clave pública (`JWK -> KeyObject -> export({ format: "der", type: "spki" }) -> sha256`).
- Firma: firma sobre los bytes **UTF-8 literales** del campo `challenge` → formato raw **IEEE-P1363** (`r || s`, 64 bytes) codificado en **base64url sin padding `=`**.
- Prohibido guardar `sessionToken`, `operationGrant`, contraseñas, PIN o clave de recuperación en `localStorage`, `sessionStorage`, IndexedDB, caché SW, logs o variables `VITE_*`.

## 3. Canonicalización de `argsHash`

Para cada operación protegida se calcula:

```text
argsHash = lowercase_hex(SHA-256(UTF-8(canonicalJson(args))))
```

Reglas exactas (idénticas entre `src/lib/deviceCrypto.ts` y `convex/lib/securityRules.ts`):
- Claves de todo objeto ordenadas lexicográficamente de forma **recursiva** (`a < b ? -1 : a > b ? 1 : 0`).
- Orden de arrays preservado (elementos `undefined` dentro de arrays → `null`, igual que `JSON.stringify`).
- Propiedades de objeto con valor `undefined` omitidas.
- Excluir explícitamente `sessionToken` y `operationGrant` en nivel superior.
- Serialización compacta sin espacios (`JSON.stringify`).
- **Caso especial `adminAuth:updateCredential`**: los argumentos firmados para `argsHash` son estrictamente `{ currentCredentialType, newCredentialType }` (jamás se incluyen `currentCredential` ni `newCredential` dentro de `argsHash`).

## 4. Acciones `adminAuth:*`

1. **`adminAuth:getDeviceSecurityStatus({})`** *(action)*
   - Retorno:
     ```ts
     {
       configured: boolean;
       enforcementEnabled: boolean;
       allowedOriginConfigured: boolean;
       recoveryKeyConfigured: boolean;
       allowedOrigin?: string;
       deviceEnrolled: boolean;
       activeDeviceCount: number;
       maxActiveDevices: 1 | 2 | 3; // predeterminado: 3
       mustChangePassword: boolean;
     }
     ```
2. **`adminAuth:beginDeviceChallenge({ username, devicePublicKeyJwk, origin, purpose })`** *(action)*
   - `devicePublicKeyJwk`: `string` (JSON de JWK público).
   - `purpose`: `'login' | 'recover'`.
   - Retorno: `{ challengeId: string; challenge: string; expiresAt: number; deviceId: string }`.
3. **`adminAuth:signInDevice({ username, credential, credentialType, devicePublicKeyJwk, origin, challengeId, signature, confirmEnrollment })`** *(action)*
   - `credentialType`: `'auto' | 'pin' | 'password'`.
   - `confirmEnrollment`: `boolean`.
   - Retorno:
     ```ts
     {
       sessionToken: string;
       username: string;
       mustChangePassword: boolean;
       expiresAt: number;
       passwordChangedAt: number | null;
       deviceId: string;
       pinConfigured: boolean;
       passwordConfigured: boolean;
     }
     ```
   - Códigos de error de flujo:
     - `ENROLLMENT_REQUIRED`: este navegador todavía no figura en `adminDevices` y hay cupo disponible según `maxActiveDevices` (1–3); el cliente muestra confirmación explícita, solicita un **nuevo** desafío y reintenta con `confirmEnrollment: true`.
     - `DEVICE_LIMIT_REACHED`: se alcanzó `maxActiveDevices`; el administrador puede revocar otro navegador desde **Seguridad** en una sesión activa o recuperar acceso aquí con la clave de 22 dígitos.
4. **`adminAuth:recoverDevice({ username, credential, credentialType, devicePublicKeyJwk, origin, challengeId, signature, recoveryKey })`** *(action)*
   - Valida en tiempo constante la clave de 22 dígitos contra `COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY`, revoca los navegadores anteriores y todas sus sesiones activas, vincula el nuevo navegador y devuelve una sesión rotada.
5. **`adminAuth:beginOperationChallenge({ sessionToken, operation, argsHash, origin })`** *(action)*
   - Retorno: `{ challengeId: string; challenge: string; expiresAt: number }`.
6. **`adminAuth:authorizeOperation({ sessionToken, challengeId, signature, operation, argsHash, origin })`** *(action)*
   - Retorno: `{ operationGrant: string }` (de **un solo uso**, ligado a `{ sessionId, adminId, deviceId, origin, operation, argsHash }` y TTL de 2 minutos).
7. **`adminAuth:updateCredential({ sessionToken, operationGrant, currentCredential, currentCredentialType, newCredential, newCredentialType })`** *(action)*
   - Consume el `operationGrant` cuyo `argsHash` corresponde a `{ currentCredentialType, newCredentialType }`, valida PIN (6–12 dígitos) o contraseña fuerte (mínimo 12 caracteres, mayúscula, minúscula, número), guarda con `scrypt` + sal aleatoria y rota el token de sesión.
8. **`adminAuth:listAuthorizedDevices({ sessionToken })`** *(action)*
   - Lista los navegadores activos/revocados vinculados a la cuenta y devuelve `{ maxActiveDevices, maxAllowedLimit: 3, activeDeviceCount, currentDeviceId, devices }`.
9. **`adminAuth:updateDeviceLimit({ sessionToken, operationGrant, maxActiveDevices, revokeDeviceIds? })`** *(action)*
   - Exige `operationGrant` sobre `{ maxActiveDevices, ...(revokeDeviceIds?.length ? { revokeDeviceIds } : {}) }`. Actualiza el límite (`1 | 2 | 3`) y revoca atómicamente los navegadores seleccionados (bloquea revocar el dispositivo de la sesión actual).
10. **`adminAuth:revokeAuthorizedDevice({ sessionToken, operationGrant, targetDeviceId })`** *(action)*
   - Exige `operationGrant` sobre `{ targetDeviceId }`. Revoca el navegador destino y todas sus sesiones activas (jamás permite revocar el navegador actual).
11. **`adminAuth:renameAuthorizedDevice({ sessionToken, operationGrant, targetDeviceId, label })`** *(action)*
   - Exige `operationGrant` sobre `{ targetDeviceId, label }`. Asigna alias legible (`<= 48` caracteres) al navegador activo.
12. **`adminAuth:getSessionStatus({ sessionToken })`** *(action)*
   - Devuelve `{ authenticated, valid, active?, username?, mustChangePassword?, expiresAt?, passwordChangedAt?, deviceId?, pinConfigured?, passwordConfigured? }`.
13. **`adminAuth:signOut({ sessionToken })`** *(action)*
   - Revoca la sesión activa en Convex.

## 5. Las 23 mutaciones privilegiadas protegidas por `operationGrant`

Todas aceptan `operationGrant` de un solo uso validado atómicamente vía `requirePrivilegedMutation` (`convex/lib/authGuard.ts`):

### `adminCatalog:*` (19 mutaciones)
1. `adminCatalog:upsertCategory`
2. `adminCatalog:reorderCategories`
3. `adminCatalog:importDocumentWithSections`
4. `adminCatalog:createDocument`
5. `adminCatalog:updateDocument`
6. `adminCatalog:setDocumentStatus`
7. `adminCatalog:publishVersion`
8. `adminCatalog:addDocumentVersion`
9. `adminCatalog:upsertSection`
10. `adminCatalog:generateNewsImageUploadUrl`
11. `adminCatalog:createNews`
12. `adminCatalog:updateNews`
13. `adminCatalog:setNewsStatus`
14. `adminCatalog:generateSourceUploadUrl`
15. `adminCatalog:attachSourceFileToDocument`
16. `adminCatalog:deleteSourceFile`
17. `adminCatalog:generateAuthorPortraitUploadUrl` *(PNG/JPEG/WebP, máx. 5 MB)*
18. `adminCatalog:upsertAuthorPortrait` *(IDs canónicos: `fidel-castro-ruz`, `raul-castro-ruz`, `miguel-diaz-canel-bermudez`; preferencia a Convex Storage y retiro seguro de blobs)*
19. `adminCatalog:removeAuthorPortrait`

### `adminHomeHighlights:*` (4 mutaciones)
20. `adminHomeHighlights:addHomeHighlight`
21. `adminHomeHighlights:reorderHomeHighlights`
22. `adminHomeHighlights:setFeaturedHomeHighlight`
23. `adminHomeHighlights:removeHomeHighlight`

Consulta administrativa asociada para retratos: `adminCatalog:listAuthorPortraits`. Los documentos públicos y las consultas incrementales (`getSyncManifestBatch`, `listPublishedUpdatesPaged`) proyectan `authorSpeakerId`, `authorImageUrl`, `authorPortraitRevision` y `authorPortraitUpdatedAt` e incorporan la actualización del retrato dentro de `revision` y `updatedAt`.

## 6. Política de origen

- Comparación estricta `window.location.origin === new URL(allowedOrigin).origin` (solo `https:`).
- Se rechazan hosts `localhost`, `127.0.0.1`, `[::1]`, `*.local` y `*.run.app` en tiempo de ejecución real tanto en servidor como en cliente.
- `localhost` se admite únicamente en mocks aislados de pruebas automatizadas (`scripts/verify-all.ts`, excluidos del build de producción).
