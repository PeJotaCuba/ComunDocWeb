# Contrato Web ↔ Backend: `DeviceAuth` (ComunDoc Admin)

Backend Convex destino: `https://famous-emu-297.convex.cloud`

Este documento define el contrato exacto que implementa el cliente web de **ComunDoc Admin (Fase 1)** para coordinar la adaptación en el proyecto Convex original. El cliente opera en modo **fail-closed**: si cualquiera de estas acciones no existe, si `configured !== true`, si `enforcementEnabled !== true`, o si `window.location.origin !== allowedOrigin` (incluyendo previews `.run.app` y `localhost`), bloquea por completo el acceso administrativo y jamás utiliza `adminAuth:signIn` legado.

## 1. Identidad criptográfica del navegador

- Algoritmo: **ECDSA P-256** con **SHA-256** (WebCrypto API).
- Clave privada: **no exportable** (`extractable: false`), almacenada en IndexedDB (`comundoc-admin-device-auth` / store `identity` / key `primary`).
- Clave pública: exportable (`jwk` serializado como string JSON y `spki`).
- `deviceId`: SHA-256 hexadecimal en minúsculas de los bytes **SPKI** exportados de la clave pública.
- Firma: firma sobre los bytes **UTF-8 exactos** del campo `challenge` → formato raw **IEEE-P1363** (`r || s`, 64 bytes) codificado en **base64url sin padding `=`**.
- Almacenamiento persistente: solicita `navigator.storage.persist()` si está disponible. Nunca usa IP ni fingerprinting y nunca regenera claves mientras IndexedDB siga disponible.
- Prohibido guardar `sessionToken`, `operationGrant`, contraseñas, PIN o clave de recuperación en `localStorage`, `sessionStorage`, IndexedDB, logs o variables `VITE_*`.

## 2. Canonicalización de `argsHash`

Para cada operación protegida se calcula:

```text
argsHash = lowercase_hex(SHA-256(UTF-8(canonicalJson(args))))
```

Reglas exactas de `canonicalJson`:
- Claves de todo objeto ordenadas lexicográficamente de forma **recursiva** (`a < b ? -1 : a > b ? 1 : 0`).
- Orden de arrays preservado (elementos `undefined` dentro de arrays → `null`, igual que `JSON.stringify`).
- Propiedades de objeto con valor `undefined` omitidas.
- Excluir explícitamente `sessionToken` y `operationGrant` en nivel superior.
- Serialización compacta sin espacios (`JSON.stringify`).

## 3. Acciones `adminAuth:*`

1. **`adminAuth:getDeviceSecurityStatus({})`** *(action)*
   - Retorno:
     ```ts
     {
       configured: boolean;
       enforcementEnabled: boolean;
       allowedOrigin?: string;
     }
     ```
2. **`adminAuth:beginDeviceChallenge({ username, publicKeyJwk, origin, purpose })`** *(action)*
   - `publicKeyJwk`: `string` (JSON de JWK público).
   - `purpose`: `'login' | 'recover'`.
   - Retorno:
     ```ts
     {
       challengeId: string;
       challenge: string;
       expiresAt: number;
       deviceId: string;
     }
     ```
3. **`adminAuth:signInDevice({ username, credential, credentialType, publicKeyJwk, origin, challengeId, signature, confirmEnrollment })`** *(action)*
   - `credentialType`: `'auto' | 'pin' | 'password'`.
   - `confirmEnrollment`: `boolean`.
   - Retorno exitoso:
     ```ts
     {
       sessionToken: string;
       username: string;
       mustChangePassword: boolean;
       expiresAt: number;
       passwordChangedAt?: number;
       deviceId: string;
       pinConfigured: boolean;
       passwordConfigured: boolean;
     }
     ```
   - Códigos de error esperados en mensaje:
     - `ENROLLMENT_REQUIRED`: sin navegador registrado; el cliente muestra consentimiento explícito, solicita un **nuevo** desafío y reintenta con `confirmEnrollment: true`.
     - `DEVICE_MISMATCH`: ya existe otro navegador vinculado; el cliente bloquea y abre el flujo de recuperación.
4. **`adminAuth:recoverDevice({ username, credential, credentialType, publicKeyJwk, origin, challengeId, signature, recoveryKey })`** *(action)*
   - `recoveryKey`: string numérico de **22 dígitos** (existe exclusivamente en Secrets del servidor Convex).
   - Comportamiento servidor: valida la clave de 22 dígitos, revoca el navegador anterior y todas sus sesiones activas, vincula el nuevo navegador y devuelve una sesión rotada con la misma estructura de `signInDevice`.
5. **`adminAuth:beginOperationChallenge({ sessionToken, operation, argsHash })`** *(action)*
   - `operation`: nombre completo de la función Convex (p. ej. `adminCatalog:importDocumentWithSections`).
   - Retorno: `{ challengeId: string; challenge: string; expiresAt: number }`.
6. **`adminAuth:authorizeOperation({ sessionToken, challengeId, signature })`** *(action)*
   - Retorno: `{ operationGrant: string }` (de **un solo uso**, nunca cacheado ni reutilizado).
7. **`adminAuth:updateCredential({ sessionToken, operationGrant, currentCredential, currentCredentialType, newCredential, newCredentialType })`** *(action)*
   - `newCredentialType`: `'pin' | 'password'` (PIN: 6–12 dígitos numéricos; contraseña: mín. 12 caracteres con requisitos vigentes).
   - Retorno: sesión rotada con la misma estructura de `signInDevice`.
8. **`adminAuth:getSessionStatus({ sessionToken })`** y **`adminAuth:signOut({ sessionToken })`** *(actions conservadas)*.

## 4. Mutations editoriales firmadas

Todas las mutations de `adminCatalog:*` y `adminHomeHighlights:*` reciben `operationGrant` de un solo uso junto a `sessionToken`:

- `adminCatalog:upsertCategory({ sessionToken, operationGrant, slug, title, description, sortOrder, status })` *(para inicializar explícitamente categorías faltantes; `status: 'publicado'`; nunca sobrescribe existentes)*
- `adminCatalog:generateSourceUploadUrl({ sessionToken, operationGrant, mimeType, sizeBytes? })`
- `adminCatalog:importDocumentWithSections({ sessionToken, operationGrant, ... })`
- `adminCatalog:publishVersion({ sessionToken, operationGrant, documentId, versionId })`
- Futuras `adminHomeHighlights:*({ sessionToken, operationGrant, ... })` vía `deviceAuth.authorizedHomeHighlightMutation`.

Las queries administrativas (`adminCatalog:listCategories`, `adminCatalog:listDocuments`, `adminCatalog:checkDuplicateFingerprint`, `adminCatalog:listVersionsByDocument`, `adminCatalog:listSectionsByVersion`) usan el `sessionToken` vinculado al dispositivo y la verificación autoritativa del servidor.

## 5. Política de origen

- Comparación estricta `window.location.origin === new URL(allowedOrigin).origin` (solo `https:`).
- Se rechazan hosts `localhost`, `127.0.0.1`, `[::1]`, `*.local` y `*.run.app` en tiempo de ejecución real.
- `localhost` se admite únicamente en mocks aislados de pruebas automatizadas (excluidos del build de producción).
