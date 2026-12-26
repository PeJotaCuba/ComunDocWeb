# Backend Convex de ComunDoc

Este directorio (`convex/`) es la fuente de verdad del esquema, consultas públicas, seguridad administrativa `DeviceAuth`, retratos canónicos de oradores (`authorPortraits`), almacenamiento de originales, novedades/destacados y sincronización incremental de **ComunDoc** en **Convex** (`https://famous-emu-297.convex.cloud`).

Para la guía completa de variables, despliegue desde este repositorio web y flujo PWA en Vercel, consulta el [`README.md` de la raíz](../README.md) y [`docs/DEVICE_AUTH_CONTRACT.md`](../docs/DEVICE_AUTH_CONTRACT.md).

## Seguridad y DeviceAuth

- **Lectura pública anónima:** No existen cuentas de lectores ni datos personales públicos. Las funciones públicas (`categories:list`, `documents:*`, `news:*`, `search:global`, `homeFeed:*`) filtran estrictamente `status === "publicado"` y proyectan `authorImageUrl` / revisión de retrato sin filtrar borradores ni tablas internas.
- **Navegadores autorizados hasta 3 dispositivos (`adminDevices`, `adminDeviceChallenges`):** Vincula la cuenta administrativa hasta a un máximo absoluto de `3` pares ECDSA P-256 (límite configurable en `1`, `2` o `3` dentro del panel, con revocación selectiva y alias legibles) mediante `deviceId` (SHA-256 de SPKI público) y origen HTTPS exacto (`COMUNDOC_ADMIN_ALLOWED_ORIGIN`). Soporta recuperación mediante `COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY` (22 dígitos), revocando los navegadores previos y todas sus sesiones.
- **23 mutaciones privilegiadas firmadas (`adminOperationChallenges`, `adminOperationGrants`):** Las `19` mutaciones de `adminCatalog:*` (incluyendo `authorPortraits`) y las `4` de `adminHomeHighlights:*` verifican `operationGrant` de un solo uso ligado al `argsHash` canónico y al origen autorizado; `adminAuth:updateCredential` firma `{ currentCredentialType, newCredentialType }` sin exponer credenciales en el hash.
- **Modo estricto escalonado (`COMUNDOC_ADMIN_DEVICE_ENFORCEMENT`):** Permite transición controlada hasta confirmar el primer enrolamiento del dominio definitivo en producción y pasa a `"strict"` para bloquear cualquier método heredado.
- **Credenciales con `scrypt` + sal aleatoria:** Soporta contraseña fuerte (`>= 12` caracteres) y PIN independiente (`6–12` dígitos), cambio obligatorio inicial, bloqueo temporal tras 5 intentos fallidos y sesiones de 8 horas cuyo hash SHA-256 se guarda en Convex.

## Retratos canónicos y sincronización incremental

- **`authorPortraits`:** Soporta los tres oradores canónicos (`fidel-castro-ruz`, `raul-castro-ruz`, `miguel-diaz-canel-bermudez`) con imágenes JPEG/PNG/WebP de hasta 5 MB, prioridad a Convex Storage y retiro seguro con limpieza de blob.
- **`documents:getSyncManifestBatch` y `documents:listPublishedUpdatesPaged`:** Proyectan `authorSpeakerId`, `authorImageUrl`, `authorPortraitRevision` y `authorPortraitUpdatedAt` e incorporan la actualización del retrato dentro de `revision` y `updatedAt` para la app Android.

## Validación y despliegue

- Validación TypeScript separada (`src` y `convex`): `npm run typecheck`
- Pruebas aisladas de backend, criptografía y paridad: `npm run test:convex`
- Suite completa web + Convex (sin escrituras reales): `npm run test:all`
- Despliegue exclusivo a `famous-emu-297` (requiere `CONVEX_DEPLOY_KEY` en entorno secreto): `npm run deploy:convex`
