# Backend Convex de ComunDoc

Este directorio (`convex/`) es la fuente de verdad del esquema, consultas públicas, seguridad administrativa `DeviceAuth`, retratos canónicos de oradores (`authorPortraits`), almacenamiento de originales, novedades/destacados y sincronización incremental de **ComunDoc** en **Convex** (`https://famous-emu-297.convex.cloud`).

Para la guía completa de variables, despliegue desde este repositorio web y flujo PWA en Vercel, consulta el [`README.md` de la raíz](../README.md) y [`docs/DEVICE_AUTH_CONTRACT.md`](../docs/DEVICE_AUTH_CONTRACT.md).

## Seguridad y DeviceAuth

- **Lectura pública anónima:** No existen cuentas de lectores ni datos personales públicos. Las funciones públicas (`categories:list`, `documents:*`, `news:*`, `search:global`, `homeFeed:*`, `ephemerides:*`) filtran estrictamente `status === "publicado"` y proyectan `authorImageUrl` / revisión de retrato sin filtrar borradores ni tablas internas.
- **Efemérides y Conmemoraciones (`ephemerides`, `ephemerisMeta`, `adminEphemerides`):** Esquema aditivo con campos opcionales `kind` (`"ephemeris" | "national_commemoration"`) y `recurrence` (`nth_weekday` para fechas móviles en `America/Havana`), soporte de `29/02`, orden determinista (conmemoraciones nacionales siempre primero; luego año ascendente y sin año al final), parser compartido con autodetección (`calendar_es` anual con `Conmemoraciones Nacionales:`, `blocks` y `pipe`; hasta `1500` registros por lote atómico), revisión global + `currentYearHavana`/`resolvedYear` para caché offline Android y 4 mutaciones privilegiadas firmadas (`createEphemeris`, `updateEphemeris`, `deleteEphemeris`, `importEphemeridesBatch`). Ver [`docs/EPHEMERIDES_CONTRACT.md`](../docs/EPHEMERIDES_CONTRACT.md).
- **Navegadores autorizados hasta 3 dispositivos (`adminDevices`, `adminDeviceChallenges`):** Vincula la cuenta administrativa hasta a un máximo absoluto de `3` pares ECDSA P-256 (límite configurable en `1`, `2` o `3` dentro del panel, con revocación selectiva y alias legibles) mediante `deviceId` (SHA-256 de SPKI público) y origen HTTPS exacto (`COMUNDOC_ADMIN_ALLOWED_ORIGIN`). Soporta recuperación mediante `COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY` (22 dígitos), revocando los navegadores previos y todas sus sesiones.
- **27 mutaciones privilegiadas firmadas (`adminOperationChallenges`, `adminOperationGrants`):** Las `19` mutaciones de `adminCatalog:*` (incluyendo `authorPortraits`), las `4` de `adminHomeHighlights:*` y las `4` de `adminEphemerides:*` verifican `operationGrant` de un solo uso ligado al `argsHash` canónico y al origen autorizado; `adminAuth:updateCredential` firma `{ currentCredentialType, newCredentialType }` sin exponer credenciales en el hash.
- **Modo estricto escalonado (`COMUNDOC_ADMIN_DEVICE_ENFORCEMENT`):** Permite transición controlada hasta confirmar el primer enrolamiento del dominio definitivo en producción y pasa a `"strict"` para bloquear cualquier método heredado.
- **Credenciales con `scrypt` + sal aleatoria:** Soporta contraseña fuerte (`>= 12` caracteres) y PIN independiente (`6–12` dígitos), cambio obligatorio inicial, bloqueo temporal tras 5 intentos fallidos y sesiones de 8 horas cuyo hash SHA-256 se guarda en Convex.

## Retratos canónicos, miniaturas y sincronización incremental

- **`authorPortraits` y `news`:** Soportan los tres oradores canónicos (`fidel-castro-ruz`, `raul-castro-ruz`, `miguel-diaz-canel-bermudez`) y variantes de imagen en Convex Storage: retrato original (`JPEG`/`PNG`/`WebP` ≤ 1 MB, recomendado 1:1), noticia original (≤ 5 MB) y miniatura ligera WebP (`variant: "thumbnail"`, ≤ 256 KB; objetivo 8–25 KB a 192–256 px en retratos y proporcional en noticias). Al reemplazar o retirar imágenes se limpian los blobs previos no referenciados y se validan metadatos reales en `_storage`.
- **Anti-resurrección de retratos:** `clearPortrait: true` en `upsertAuthorPortrait` y `removeAuthorPortrait` limpian original, miniatura y atribución, e incrementan `revision` y `updatedAt` en los documentos de `discursos` asociados para que Android muestre el monograma de inmediato sin resucitar URLs antiguas.
- **Consultas públicas:** `documents:listAuthorPortraits`, `documents:list*`, `documents:getDetail`, `documents:getSyncManifestBatch` y `documents:listPublishedUpdatesPaged` exponen `authorImageUrl`, `authorThumbnailUrl` y `authorImageRevision` junto a los campos heredados (`authorSpeakerId`, `authorPortraitRevision`, `authorPortraitUpdatedAt`). `news:*` expone `thumbnailUrl` y `revision`.

## Validación y despliegue

- Validación TypeScript separada (`src` y `convex`): `npm run typecheck`
- Pruebas aisladas de backend, criptografía y paridad: `npm run test:convex`
- Suite completa web + Convex (sin escrituras reales): `npm run test:all`
- Despliegue exclusivo a `famous-emu-297` (requiere `CONVEX_DEPLOY_KEY` en entorno secreto): `npm run deploy:convex`
