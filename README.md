# ComunDoc Admin

Panel administrativo web e instalable (PWA) y fuente oficial de despliegue del backend Convex compartido con **ComunDoc Android** (`https://famous-emu-297.convex.cloud`).

> **Importante:** Este repositorio integra tanto el cliente web (`src/`) como el backend Convex (`convex/`). No modifica el proyecto Android, no incluye credenciales ni claves de despliegue y nunca debe publicar datos reales ni de prueba desde pruebas automatizadas.

---

## Características principales

- **Portada discreta en modo claro:** muestra únicamente el icono oficial y el nombre *ComunDoc Admin*. Mantener pulsado el logo durante 5 segundos (mouse, táctil o teclado con `Enter`/`Espacio`, con barra de progreso y contador de segundos) revela la vista de acceso.
- **Autenticación criptográfica por navegador autorizado (`DeviceAuth`, hasta 3 navegadores):**
  - Par ECDSA P-256 generado vía WebCrypto con clave privada **no exportable** y clave pública (`devicePublicKeyJwk`) persistida en `IndexedDB`.
  - Desde **Seguridad**, el administrador elige el límite activo (`1`, `2` o máximo `3` navegadores), renombra navegadores y revoca o conserva dispositivos concretos con firma criptográfica (`operationGrant`).
  - Validación fail-closed de origen HTTPS definitivo (`COMUNDOC_ADMIN_ALLOWED_ORIGIN`), clave de recuperación de 22 dígitos (`COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY`) y rechazo estricto de `.run.app`, `localhost` y HTTP.
  - Token de sesión y credenciales existen **exclusivamente en memoria** (`RAM`). Nunca se guardan en `localStorage`, `sessionStorage` ni caché del Service Worker.
  - Las **23 mutaciones privilegiadas** (`19` de `adminCatalog:*` incluyendo `authorPortraits` + `4` de `adminHomeHighlights:*`) y los cambios de PIN/contraseña/dispositivos exigen `operationGrant` firmado de un solo uso vinculado al `argsHash` canónico.
- **Paridad de retratos canónicos para Android (`authorPortraits`):**
  - Soporta `fidel-castro-ruz`, `raul-castro-ruz` y `miguel-diaz-canel-bermudez` (JPEG/PNG/WebP hasta 5 MB, preferencia a Convex Storage y retiro seguro), proyectando `authorImageUrl` y propagando cambios de `revision`/`updatedAt` a la sincronización incremental.
- **Carga y validación documental determinista:**
  - Tope de **20 MB** por TXT UTF-8 y **10 archivos** por lote.
  - Cabecera `COMUNDOC/1` + `---CONTENIDO---`, manifiesto `.json` opcional, marcadores `[Página N]`, tope de **250 secciones** y división segura por párrafos (`<= 60 KB`).
  - Detección de duplicados por huella SHA-256 y confirmación explícita antes de guardar borradores o publicar.
- **Inicialización explícita de categorías faltantes:**
  - Consulta `adminCatalog:listCategories`, muestra vista previa de las faltantes (`partido`, `congresos_y_plenos`, `discursos`, `legislacion`, `transformaciones_economicas_sociales`, `materiales_de_estudio`), exige confirmación y jamás sobrescribe existentes.
- **PWA segura:**
  - Precachea únicamente el shell estático mínimo y los iconos locales (`sw.js` versionado por build).
  - Nunca cachea peticiones ni respuestas de Convex, documentos, archivos TXT, borradores, credenciales ni tokens.

---

## Variables de entorno

Copia `.env.example` a `.env.local` para desarrollo local (solo URL pública):

```env
VITE_CONVEX_URL="https://famous-emu-297.convex.cloud"
```

- Nunca agregues `CONVEX_DEPLOY_KEY`, contraseñas ni claves de recuperación en `.env.example`, `.env.local`, archivos versionados, logs ni variables `VITE_*`.
- Configura `CONVEX_DEPLOY_KEY` (`prod:famous-emu-297|...`) **únicamente** en los **Secrets** privados del entorno donde ejecutes `npm run deploy:convex`.

---

## Configuración obligatoria en Secrets de Convex (`famous-emu-297`)

Configura directamente en el panel **Settings → Environment Variables / Secrets** del proyecto Convex `famous-emu-297`:

1. **`COMUNDOC_ADMIN_ALLOWED_ORIGIN`**: origen HTTPS exacto y definitivo del panel web en Vercel (por ejemplo `https://admin-comundoc.tudominio.org`), sin barra final ni dominios `.run.app` o `localhost`.
2. **`COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY`**: clave numérica secreta de exactamente **22 dígitos** generada de forma segura fuera del repositorio.
3. **`COMUNDOC_ADMIN_DEVICE_ENFORCEMENT`**:
   - Para el primer enrolamiento desde tu dominio definitivo: déjalo sin definir o en `transition` (el cliente web igualmente exige DeviceAuth completo y firmas criptográficas).
   - Una vez confirmado tu acceso y actualizado tu PIN/contraseña en tu navegador definitivo, cámbialo a **`strict`** para bloquear cualquier método heredado en el servidor.
4. **`COMUNDOC_ADMIN_BOOTSTRAP_PASSWORD`**: únicamente si inicializas el usuario `admin` por primera vez; elimínala inmediatamente después del cambio obligatorio de contraseña.

---

## Despliegue del backend Convex desde este proyecto web

`scripts/deploy-convex.mjs` valida de forma estricta que `CONVEX_DEPLOY_KEY` esté configurada en el entorno secreto y pertenezca exclusivamente al despliegue `famous-emu-297` (sin imprimir jamás el valor del secreto):

```bash
npm run typecheck
npm run test:convex
npm run deploy:convex
```

> Nota: `npm run convex:codegen` usa `npx convex codegen --typecheck=disable` y requiere que el proyecto esté enlazado a Convex (`CONVEX_DEPLOY_KEY` o sesión CLI). Sin clave, los tipos actuales en `convex/_generated/*` siguen permitiendo validar `npm run typecheck` y las pruebas locales de forma aislada.

---

## Despliegue en Vercel (dominio HTTPS estable)

`vercel.json` está configurado para Vite (`dist/`), rutas SPA y cabeceras de seguridad (`CSP` compatible con Convex HTTPS/WSS y tipografías locales del sistema, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`).

1. Conecta este repositorio a un proyecto en Vercel (Framework Preset: **Vite**).
2. En **Environment Variables** de Vercel agrega únicamente:
   - `VITE_CONVEX_URL` = `https://famous-emu-297.convex.cloud`
3. Asigna un **dominio HTTPS estable** en Vercel.
4. Copia ese origen exacto (`https://...`) en `COMUNDOC_ADMIN_ALLOWED_ORIGIN` de Convex y despliega primero el backend (`npm run deploy:convex`) y luego producción en Vercel.
5. Ingresa desde tu computadora definitiva (nunca desde previews temporales `.run.app`), confirma el enrolamiento único de navegador, cambia la contraseña inicial y configura `COMUNDOC_ADMIN_DEVICE_ENFORCEMENT=strict` en Convex.

---

## Instalación como PWA (computadora y móvil)

Una vez desplegada en tu dominio HTTPS estable:

- **Desde el panel (recomendado):** inicia sesión, abre **Seguridad** y pulsa **Instalar aplicación** en la tarjeta *Aplicación instalable (PWA)*.
- **Desde el menú nativo del navegador:** Chrome/Edge en escritorio, Chrome en Android o *Compartir → Añadir a pantalla de inicio* en iOS/Safari.

La identidad criptográfica almacenada en `IndexedDB` (`comundoc-admin-device-auth`) se preserva al actualizar la PWA dentro del mismo dominio HTTPS y navegador.

---

## Scripts de verificación

```bash
npm install
npm run typecheck
npm run test:convex
npm run test:all
npm run build
```
