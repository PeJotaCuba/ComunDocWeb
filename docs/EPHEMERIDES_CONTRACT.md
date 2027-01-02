# Contrato de Efemérides Cubanas (Web Admin ↔ Convex ↔ Android)

Este documento describe el esquema aditivo, los formatos TXT UTF-8 admitidos, el contrato exacto de consultas públicas y mutaciones administrativas protegidas por `DeviceAuth` para las **efemérides cubanas diarias** de ComunDoc.

- **Backend compartido:** `famous-emu-297` (`https://famous-emu-297.convex.cloud`)
- **Zona horaria civil oficial:** `America/Havana` (nunca se usa el corte UTC para decidir qué efeméride corresponde al día de hoy)
- **Compatibilidad hacia atrás:** `homeFeed:listPublished` y todas las tablas/consultas existentes permanecen **intactas**; los APK antiguos siguen funcionando sin cambios.
- **Ubicación recomendada en Android:** Carrusel diario justo **antes** de la publicación destacada (`featured`) y de `Novedades`.

---

## 1. Esquema aditivo en Convex (`convex/schema.ts`)

1. **`ephemerides`**
   - `month`: `number` (`1..12`)
   - `day`: `number` (`1..31`; febrero acepta `29` permanentemente)
   - `monthDay`: `string` (`"MM-DD"`, ej. `"02-29"`, `"05-19"`)
   - `year?`: `number` (año histórico opcional, entero `1..2100`)
   - `title`: `string` (`3..180` caracteres)
   - `text`: `string` (`3..2000` caracteres; conserva saltos de línea `\n`)
   - `source?`: `string` (`<= 240` caracteres)
   - `stableKey`: `string` (`MM-DD|yearOrEmpty|normalizedTitle`) — clave determinista para actualización/deduplicación
   - `contentHash`: `string` (SHA-256 canónico) — permite omitir registros idénticos
   - `sortKeyYear`: `number` (`year ?? 999999`) — asegura orden cronológico ascendente con **sin año al final**
   - `status`: `"borrador" | "publicado" | "archivado"`
   - `revision`: `number`
   - `createdAt`, `updatedAt`: `number`
2. **`ephemerisMeta`** (registro único con `key: "global"`)
   - `revision`: `number` (incrementa en **toda** creación, edición, borrado, importación o reemplazo)
   - `totalCount`: `number`
   - `publishedCount`: `number`
   - `updatedAt`: `number`

---

## 2. Contrato público para Android (`convex/ephemerides.ts`)

Todas las consultas son públicas (sin autenticación), solo devuelven registros con `status === "publicado"`, aplican orden determinista (`month` asc → `day` asc → `year` asc → sin año al final → `title` asc → `stableKey` asc) y nunca exponen tablas internas.

### Tipo de elemento (`PublicEphemerisItem`)
```json
{
  "_id": "string",
  "month": 5,
  "day": 19,
  "monthDay": "05-19",
  "year": 1895,
  "title": "Título de la efeméride",
  "text": "Texto con saltos de línea conservados.",
  "source": "Fuente opcional",
  "revision": 1,
  "updatedAt": 1798850000000
}
```
*(Si el registro no tiene año o fuente, `year` / `source` se omiten).*

### Consultas

| Función Convex | Argumentos | Respuesta |
| --- | --- | --- |
| `ephemerides:getMeta` | `{}` | `{ revision, publishedCount, timeZone: "America/Havana", updatedAt }` |
| `ephemerides:getToday` | `{}` | `{ date: { year, month, day, monthDay, isoDate, timeZone }, revision, updatedAt, count, items }` |
| `ephemerides:getByDate` | `{ month: number, day: number }` | `{ date: { month, day, monthDay, timeZone }, revision, updatedAt, count, items }` |
| `ephemerides:listByMonth` | `{ month: number }` | `{ month, revision, updatedAt, count, items }` |
| `ephemerides:listAllPublishedCompact` | `{ sinceRevision?: number }` | `{ upToDate: boolean, revision, updatedAt, count, timeZone, items }` |

### Comportamiento offline y estado vacío
- **Sin datos para hoy (`count === 0`, `items: []`)**: Android debe ocultar limpiamente el carrusel de efemérides y mostrar de inmediato la tarjeta destacada y Novedades.
- **Caché offline anual recomendada en Android**:
  1. Guardar localmente la lista de `listAllPublishedCompact({})` junto con `revision`.
  2. En cada sincronización, llamar `listAllPublishedCompact({ sinceRevision: cachedRevision })`.
  3. Si `upToDate === true`, no reescribir la base local (respuesta mínima con `items: []`).
  4. Si `upToDate === false`, reemplazar el caché local por `items` y actualizar `cachedRevision = revision`.
  5. Renderizar localmente usando la fecha civil del dispositivo en `America/Havana` (MM-DD), nunca por timestamp UTC.

---

## 3. API administrativa protegida (`convex/adminEphemerides.ts`)

- **Queries** (exigen `requireAdminSession`):
  - `adminEphemerides:getSummary` (`{ sessionToken }`)
  - `adminEphemerides:list` (`{ sessionToken, month?, day?, statusFilter?, search?, limit? }`)
  - `adminEphemerides:previewScopeCount` (`{ sessionToken, scope: "month" | "year", targetMonth?, targetYear? }`)
- **Mutaciones privilegiadas** (todas exigen `requirePrivilegedMutation` + `operationGrant` firmado de un solo uso con `argsHash` canónico):
  - `adminEphemerides:createEphemeris`
  - `adminEphemerides:updateEphemeris`
  - `adminEphemerides:deleteEphemeris`
  - `adminEphemerides:importEphemeridesBatch` (`mode: "upsert" | "replace_month" | "replace_year"`; en modos de reemplazo exige `expectedDeleteCount` exacto verificado server-side).

---

## 4. Formatos TXT UTF-8 admitidos (autodetección)

Las muestras son únicamente ejemplos de formato y **no** se insertan automáticamente en Convex.

### Formato 1: Bloques etiquetados
Etiquetas admitidas (mayúsculas/minúsculas, con o sin tildes): `DD/MM:` (o `FECHA:`), `AÑO:` (opcional), `TÍTULO:`, `TEXTO:` (multilínea), `FUENTE:` (opcional). Separador `---` o línea en blanco.

```text
DD/MM: 28/01
AÑO: 1853
TÍTULO: Ejemplo ilustrativo — Natalicio de José Martí
TEXTO: Descripción de ejemplo en formato de bloques.
Puedes continuar el texto en varias líneas conservando saltos de línea.
FUENTE: Fuente editorial (opcional)
---
DD/MM: 29/02
AÑO:
TÍTULO: Ejemplo ilustrativo — Día bisiesto sin año histórico
TEXTO: El 29 de febrero se acepta siempre y los registros sin año quedan al final.
```

### Formato 2: Líneas delimitadas por `|`
Estructura: `DD/MM|AÑO|TÍTULO|TEXTO|FUENTE` (`AÑO` y `FUENTE` opcionales; usa `\n` literal para saltos de línea y `\|` si el texto incluye barra vertical).

```text
DD/MM|AÑO|TÍTULO|TEXTO|FUENTE
28/01|1853|Ejemplo ilustrativo — Natalicio de José Martí|Texto de ejemplo compacto.|Fuente opcional
19/05|1895|Ejemplo ilustrativo — Caída en combate de José Martí|Línea 1.\nLínea 2.|
29/02||Ejemplo ilustrativo — Día bisiesto sin año histórico|El campo AÑO puede quedar vacío.|
```

### Reglas de importación
- **Límite atómico:** hasta `1000` efemérides y `1.5 MB` UTF-8 por lote.
- **Idempotencia:**
  - Duplicado exacto dentro del mismo TXT → advertencia y omisión automática.
  - Misma clave (`MM-DD|año|título`) con distinto contenido dentro del mismo TXT → error bloqueante para evitar sobrescrituras accidentales.
  - Modo predeterminado `upsert`: crea nuevas, actualiza modificadas y omite idénticas sin borrar fechas ajenas.
  - Modo `replace_month` / `replace_year`: exige confirmación explícita y `expectedDeleteCount` verificado en servidor; solo toca ese ámbito.
