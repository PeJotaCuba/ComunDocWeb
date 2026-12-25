# ComunDoc Admin

Panel administrativo web e instalable (PWA) para cargar, validar, guardar como borrador e inicializar o publicar documentos en el backend Convex compartido con **ComunDoc Android** (`https://famous-emu-297.convex.cloud`).

> **Importante:** Este repositorio contiene únicamente el cliente web. No incluye claves de despliegue, secretos ni la clave de recuperación de 22 dígitos.

---

## Características principales

- **Portada discreta en modo claro:** muestra únicamente el icono oficial y el nombre *ComunDoc Admin*. Mantener pulsado el logo durante 5 segundos (mouse, táctil o teclado con `Enter`/`Espacio`) revela la vista de acceso.
- **Autenticación criptográfica de único navegador (`DeviceAuth`):**
  - Par ECDSA P-256 generado vía WebCrypto con clave privada **no exportable** y clave pública exportable persistida en `IndexedDB`.
  - Modo **fail-closed**: si el backend no expone `DeviceAuth`, si `configured`/`enforcementEnabled` no están activos, o si el navegador se abre desde un preview efímero (`.run.app`, `localhost`) u otro origen distinto al `allowedOrigin` configurado en Convex, el acceso permanece bloqueado.
  - Token de sesión y credenciales existen **exclusivamente en memoria** (`RAM`). Nunca se guardan en `localStorage`, `sessionStorage` ni caché del Service Worker.
  - Todas las escrituras editoriales (`upsertCategory`, `generateSourceUploadUrl`, `importDocumentWithSections`, `publishVersion`, `adminHomeHighlights:*`) y cambios de PIN/contraseña exigen un `operationGrant` firmado de un solo uso vinculado al `argsHash` canónico.
- **Carga y validación documental determinista:**
  - Tope de **20 MB** por TXT UTF-8 y **10 archivos** por lote.
  - Soporte para cabecera `COMUNDOC/1` + `---CONTENIDO---`, manifiesto `.json` opcional, marcadores `[Página N]`, tope de **250 secciones** y división segura por párrafos (`<= 60 KB`).
  - Bloqueo estricto de duplicados por huella SHA-256 y confirmación explícita antes de guardar borradores o publicar.
- **Inicialización explícita de categorías faltantes:**
  - Verifica contra las 6 categorías oficiales (`partido`, `congresos_y_plenos`, `discursos`, `legislacion`, `transformaciones_economicas_sociales`, `materiales_de_estudio`).
  - Muestra vista previa exacta de las faltantes, solicita confirmación, las crea una por una mediante `adminCatalog:upsertCategory` firmado y jamás sobrescribe categorías existentes.
- **PWA segura:**
  - Precachea únicamente el shell estático mínimo y los iconos locales (`sw.js` versionado por build).
  - Nunca cachea peticiones ni respuestas de Convex, documentos, archivos TXT, borradores, credenciales ni tokens.
  - Sin *background sync* ni colas offline: si se pierde conexión en sesión, sale inmediatamente a la portada y limpia la memoria; intentar autenticarse offline muestra aviso de conexión y bloquea el acceso.

---

## Variables de entorno

Copia `.env.example` a `.env.local` si deseas personalizar la URL pública en desarrollo:

```env
VITE_CONVEX_URL="https://famous-emu-297.convex.cloud"
```

Nunca agregues secretos, `CONVEX_DEPLOY_KEY` ni claves de recuperación en `.env*`, variables `VITE_*` ni en la configuración pública de Vercel.

---

## Configuración obligatoria del backend Convex (proyecto original)

Antes de habilitar el acceso desde la web en producción, despliega las funciones definidas en [`docs/DEVICE_AUTH_CONTRACT.md`](docs/DEVICE_AUTH_CONTRACT.md) en el proyecto Convex original (`famous-emu-297`) y configura estos **Secrets** directamente en el panel de Convex:

1. **`ALLOWED_ADMIN_ORIGIN`**: origen HTTPS exacto y definitivo del panel en Vercel (por ejemplo `https://admin-comundoc.tudominio.org`), sin barra final ni previews `.run.app`.
2. **`ADMIN_RECOVERY_KEY`**: clave numérica secreta de exactamente **22 dígitos** almacenada únicamente en Convex Secrets (nunca en código ni en Vercel).
3. Verifica que `adminAuth:getDeviceSecurityStatus` devuelva:
   ```json
   {
     "configured": true,
     "enforcementEnabled": true,
     "allowedOrigin": "https://tu-dominio-estable.vercel.app"
   }
   ```
4. Implementa también la mutación `adminCatalog:upsertCategory({ sessionToken, operationGrant, slug, title, description, sortOrder, status })` protegida por `sessionToken` y `operationGrant` de un solo uso.

---

## Despliegue en Vercel (dominio HTTPS estable)

`vercel.json` ya está configurado para Vite (`dist/`), reescritura SPA, encabezados de seguridad estrictos (`CSP` compatible con Convex HTTPS/WSS y tipografías locales del sistema, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`) y control de caché para `sw.js` e `index.html`.

1. Crea un proyecto en Vercel conectado al repositorio de **ComunDoc Admin** (Framework Preset: **Vite**).
2. En **Environment Variables** del proyecto en Vercel define únicamente:
   - `VITE_CONVEX_URL` = `https://famous-emu-297.convex.cloud`
3. Asigna un **dominio HTTPS estable** (custom domain o URL de producción fija de Vercel; no uses URLs de preview efímeras como `allowedOrigin`).
4. Copia ese origen exacto (`https://...`) en el Secret `ALLOWED_ADMIN_ORIGIN` de Convex y realiza el despliegue de producción en Vercel.
5. En tu primer acceso desde la computadora autorizada, confirma el registro de navegador único (`confirmEnrollment`) y actualiza tu contraseña/PIN desde **Seguridad**.

---

## Instalación como PWA (computadora y móvil)

Una vez desplegada en su dominio HTTPS estable:

- **Desde el panel (recomendado):** inicia sesión, abre la pestaña **Seguridad** y pulsa **Instalar aplicación** en la tarjeta *Aplicación instalable (PWA)*.
- **Desde el menú nativo del navegador:**
  - **Escritorio (Chrome / Edge):** icono de instalación en la barra de direcciones o menú *Instalar ComunDoc Admin*.
  - **Android (Chrome):** menú *Instalar aplicación*.
  - **iOS (Safari):** botón *Compartir* → *Añadir a pantalla de inicio*.

Al instalar o actualizar la PWA sobre el **mismo dominio HTTPS y navegador**, la identidad criptográfica almacenada en `IndexedDB` (`comundoc-admin-device-auth`) se preserva intacta.

---

## Inicialización de categorías faltantes

Tras iniciar sesión, si faltan categorías oficiales en `adminCatalog:listCategories`, el panel mostrará un aviso en **Cargar documentos** y en **Borradores y publicados** con el botón **Inicializar categorías faltantes**. Al pulsarlo podrás revisar exactamente qué slugs se crearán y confirmar la operación; las categorías ya existentes nunca se modifican ni sobrescriben.

---

## Desarrollo y verificación local

```bash
npm install
npm run lint
npm run build
npx tsx scripts/verify-all.ts
```
