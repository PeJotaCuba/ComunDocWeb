# Contrato de Efemérides y Conmemoraciones (Web Admin ↔ Convex ↔ Android)

Este documento describe el esquema aditivo, los formatos TXT UTF-8 admitidos, la resolución determinista de fechas móviles, el contrato exacto de consultas públicas y mutaciones administrativas protegidas por `DeviceAuth`, y la guía de notificación local diaria configurable por el usuario para el módulo **Efemérides y Conmemoraciones** de ComunDoc.

- **Backend compartido:** `famous-emu-297` (`https://famous-emu-297.convex.cloud`)
- **Zona horaria civil oficial:** `America/Havana` (nunca se usa el corte UTC para decidir qué efeméride o conmemoración corresponde al día de hoy)
- **Compatibilidad hacia atrás:** `homeFeed:listPublished` y todas las tablas/consultas existentes permanecen **intactas**. Los campos `kind` y `recurrence` son **opcionales y aditivos**; los APK antiguos siguen funcionando sin cambios.
- **Ubicación en Android:** Carrusel diario justo **antes** de la publicación destacada (`featured`) y de `Novedades`.

---

## 1. Esquema aditivo en Convex (`convex/schema.ts`)

1. **`ephemerides`**
   - `month`: `number` (`1..12`; mes de referencia o mes fijo de la regla móvil)
   - `day`: `number` (`1..31`; febrero acepta `29` permanentemente; para registros móviles guarda el día correspondiente al `referenceYear`)
   - `monthDay`: `string` (`"MM-DD"`, ej. `"02-29"`, `"05-19"`)
   - `year?`: `number` (año histórico opcional, entero `1..2100`; omitido en conmemoraciones nacionales)
   - `kind?`: `"ephemeris" | "national_commemoration"` *(aditivo; ausencia equivale a `"ephemeris"`)*
   - `recurrence?`: objeto opcional para conmemoraciones con fecha móvil anual:
     - `type`: `"nth_weekday"`
     - `month`: `number` (`1..12`)
     - `ordinal`: `1 | 2 | 3 | 4 | 5 | -1` *(ej. `2` = segundo, `3` = tercer, `-1` = último)*
     - `weekday`: `"sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday"`
     - `referenceYear?`: `number` *(año de referencia citado en el texto fuente, ej. `2027`)*
   - `title`: `string` (`3..180` caracteres; derivado de forma determinista sin inventar palabras cuando el texto supera 180 caracteres)
   - `text`: `string` (`3..2000` caracteres; conserva el texto íntegro literal y saltos de línea `\n`)
   - `source?`: `string` (`<= 240` caracteres)
   - `stableKey`: `string`
     - Efeméride histórica: `MM-DD|yearOrEmpty|normalizedTitle` *(sin cambios respecto al contrato previo)*
     - Conmemoración nacional fija: `nat|MM-DD|normalizedTitle`
     - Conmemoración nacional móvil: `nat|nth:MM:ordinal:weekday|normalizedTitle` *(independiente del año para evitar duplicados al reimportar)*
   - `contentHash`: `string` (SHA-256 canónico; las efemérides históricas simples mantienen exactamente el mismo arreglo JSON de 6 elementos del contrato previo)
   - `sortKeyYear`: `number` (`year ?? 999999`)
   - `status`: `"borrador" | "publicado" | "archivado"`
   - `revision`: `number`
   - `createdAt`, `updatedAt`: `number`
2. **`ephemerisMeta`** (registro único con `key: "global"`)
   - `revision`: `number` (incrementa en **toda** creación, edición, borrado, importación o reemplazo)
   - `totalCount`: `number`
   - `publishedCount`: `number`
   - `updatedAt`: `number`

---

## 2. Invariante de orden y resolución determinista de fechas móviles

### Orden obligatorio en toda vista (Web Admin, consultas públicas, carrusel Android y notificación local)
1. `month` ascendente → `day` ascendente (usando la fecha resuelta para el año civil objetivo)
2. **`kind`**: `"national_commemoration"` (rango `0`) **siempre antes** que `"ephemeris"` (rango `1`)
3. Para `"ephemeris"`: `year` ascendente y **sin año al final** (`999999`)
4. Desempate estable: `title` normalizado (`es`), `stableKey`, `_id`

### Cálculo offline puro (`nth_weekday`) — Paridad TS / Kotlin
Para evitar desfases de zona horaria o diferencias entre numeración de días de semana (0-based vs 1-based), `weekday` se transporta como cadena literal (`"sunday"`..`"saturday"`).

```kotlin
// Kotlin (Android offline / java.time o cálculo UTC puro equivalente)
fun resolveNthWeekdayDay(year: Int, month: Int, ordinal: Int, weekdayIso: Int): Int {
    // weekdayIso: 1=Lunes .. 7=Domingo (mapear desde "monday"=1 .. "sunday"=7)
    val firstDayOfMonth = LocalDate.of(year, month, 1)
    if (ordinal == -1) {
        val last = firstDayOfMonth.withDayOfMonth(firstDayOfMonth.lengthOfMonth())
        val diff = (last.dayOfWeek.value - weekdayIso + 7) % 7
        return last.dayOfMonth - diff
    }
    val offset = (weekdayIso - firstDayOfMonth.dayOfWeek.value + 7) % 7
    return 1 + offset + (ordinal - 1) * 7
}
```

Ejemplos reales verificados (Cuba):

| Conmemoración nacional móvil | Regla `recurrence` | 2027 | 2028 |
| --- | --- | --- | --- |
| Día del Perro | `nth_weekday`, `month=4`, `ordinal=2`, `weekday="sunday"` | `2027-04-11` | `2028-04-09` |
| Día de las Madres | `nth_weekday`, `month=5`, `ordinal=2`, `weekday="sunday"` | `2027-05-09` | `2028-05-14` |
| Día de los Padres | `nth_weekday`, `month=6`, `ordinal=3`, `weekday="sunday"` | `2027-06-20` | `2028-06-18` |

---

## 3. Contrato público para Android (`convex/ephemerides.ts`)

Todas las consultas son públicas (sin autenticación), solo devuelven registros con `status === "publicado"`, resuelven las fechas móviles para el año civil solicitado (`year` opcional; por defecto año actual en `America/Havana`) y nunca exponen tablas internas.

### Tipo de elemento (`PublicEphemerisItem`)
```json
{
  "_id": "string",
  "month": 4,
  "day": 9,
  "monthDay": "04-09",
  "kind": "national_commemoration",
  "recurrence": {
    "type": "nth_weekday",
    "month": 4,
    "ordinal": 2,
    "weekday": "sunday",
    "referenceYear": 2027
  },
  "isMovable": true,
  "effectiveYear": 2028,
  "title": "Día del Perro (segundo domingo de abril; fecha de 2027).",
  "text": "Día del Perro (segundo domingo de abril; fecha de 2027).",
  "revision": 1,
  "updatedAt": 1798850000000
}
```
*(En efemérides históricas: `kind: "ephemeris"`, `year` cuando exista, `source` cuando exista, y `recurrence` / `isMovable` / `effectiveYear` se omiten).*

### Consultas

| Función Convex | Argumentos | Respuesta |
| --- | --- | --- |
| `ephemerides:getMeta` | `{}` | `{ revision, publishedCount, currentYearHavana, timeZone: "America/Havana", updatedAt }` |
| `ephemerides:getToday` | `{}` | `{ date: { year, month, day, monthDay, isoDate, timeZone }, revision, updatedAt, count, items }` |
| `ephemerides:getByDate` | `{ month: number, day: number, year?: number }` | `{ date: { month, day, monthDay, year, timeZone }, revision, updatedAt, count, items }` |
| `ephemerides:listByMonth` | `{ month: number, year?: number }` | `{ month, year, revision, updatedAt, count, items }` |
| `ephemerides:listAllPublishedCompact` | `{ sinceRevision?: number, year?: number }` | `{ upToDate: boolean, revision, updatedAt, count, timeZone, currentYearHavana, resolvedYear, items }` |

### Reconciliación offline y cambio de año en Android
1. Guardar localmente la lista de `listAllPublishedCompact({})` junto con `revision` y `resolvedYear` (preservando `kind` y `recurrence`).
2. En cada sincronización con red, llamar `listAllPublishedCompact({ sinceRevision: cachedRevision })`.
3. Si `upToDate === true`, no reescribir la base local; aun así, al cambiar de año civil en Cuba (`currentYearHavana` o fecha local `America/Havana`), **Android debe resolver localmente cada registro con `recurrence != null` usando el año civil actual del dispositivo** sin esperar a red ni dejar congeladas fechas de 2027 en 2028+.
4. Para renderizar cualquier día `MM-DD`: tomar todos los registros del mes, resolver los móviles para el año actual, filtrar los que coincidan con `MM-DD` y ordenar con `national_commemoration` primero (rango `0`), luego `ephemeris` por año ascendente y sin año al final.
5. **Estado vacío (`count === 0`)**: ocultar limpiamente el carrusel y mostrar de inmediato la publicación destacada y Novedades.

### Contrato para futura notificación local diaria (configurable, 100 % offline con caché)
- **Control total del usuario:** las notificaciones **no** se fijan a las 7:00 ni a hora de Cuba. El usuario decide si las activa, elige libremente la hora diaria en su dispositivo (`07:00` es únicamente una sugerencia inicial) y puede cambiarla o desactivarlas en cualquier momento.
- **Hora y zona local del dispositivo:** programar el disparo según la hora y la zona horaria local configuradas en el dispositivo del usuario (no fijar a `America/Havana` ni a UTC), notificando el calendario correspondiente a esa fecha local **una sola vez por día**.
- **Reprogramación automática:** reprogramar la alarma/tarea ante cualquier cambio de hora del sistema, cambio de zona horaria, modificación de preferencias del usuario, cambio de permisos de notificación o reinicio del dispositivo.
- **Funcionamiento offline:** consultar la caché local (resolviendo `recurrence` para el año civil vigente de esa fecha local) y aplicar el mismo invariante de orden:
  - **Prioridad 1 (`national_commemoration`)**: si el día tiene conmemoración nacional, debe encabezar la notificación (título/etiqueta distintiva «Conmemoración nacional» o «Efemérides y Conmemoraciones»). Si no hay efemérides adicionales, mostrar únicamente la conmemoración.
  - **Prioridad 2 (`ephemeris`)**: listar a continuación (o en texto expandido `BigTextStyle`) las efemérides históricas del día por año ascendente y sin año al final.
- Si el día no tiene registros publicados en caché, no emitir notificación vacía.
- **Compatibilidad**: este contrato no exige cambios en APKs previos; los campos `kind` y `recurrence` son ignorados sin error por deserializadores tolerantes a campos desconocidos.

---

## 4. API administrativa protegida (`convex/adminEphemerides.ts`)

- **Queries** (exigen `requireAdminSession`):
  - `adminEphemerides:getSummary` (`{ sessionToken }`) — incluye `commemorationCount` y `historicalCount`
  - `adminEphemerides:list` (`{ sessionToken, month?, day?, statusFilter?, search?, limit? }`)
  - `adminEphemerides:previewScopeCount` (`{ sessionToken, scope: "month" | "year", targetMonth?, targetYear? }`)
- **Mutaciones privilegiadas** (todas exigen `requirePrivilegedMutation` + `operationGrant` firmado de un solo uso con `argsHash` canónico):
  - `adminEphemerides:createEphemeris`
  - `adminEphemerides:updateEphemeris`
  - `adminEphemerides:deleteEphemeris`
  - `adminEphemerides:importEphemeridesBatch` (`mode: "upsert" | "replace_month" | "replace_year"`; en modos de reemplazo exige `expectedDeleteCount` exacto verificado server-side).

---

## 5. Formatos TXT UTF-8 admitidos (autodetección)

Las muestras descargables son únicamente ejemplos de formato y **no** se insertan automáticamente en Convex.

### Formato 1 (nativo anual): Calendario en español (`calendar_es`)
Admite archivos UTF-8 (con o sin BOM, LF o CRLF) estructurados por encabezados mensuales y diarios, sin necesidad de reformateo:
- Encabezado de mes (insensible a tildes y mayúsculas): `Efemérides de Enero` … `Efemérides de Diciembre`.
- Encabezado de día: `Día 1 de enero:` … `Día 31 de diciembre:` (incluye `Día 29 de febrero:`). Si el mes del día no coincide con el encabezado mensual activo se reporta error `HEADER_DATE_MISMATCH` con número de línea.
- **Conmemoración nacional:** línea iniciada por `Conmemoraciones Nacionales:` (insensible a tildes/mayúsculas). Se clasifica explícitamente como `kind: "national_commemoration"` (NO como efeméride sin año), conserva literalmente todo el contenido (incluso si agrupa varias celebraciones en la misma línea) y no inventa años ni fuentes. Si incluye regla móvil en español entre paréntesis (ej. `(segundo domingo de abril; fecha de 2027)`), se extrae `recurrence` y se valida que coincida con el encabezado `Día N de mes:` del año de referencia (`HEADER_DATE_MISMATCH` si difiere).
- **Efemérides históricas:** `1853: Descripción histórica completa.` o línea sin prefijo numérico (sin año).
- **Preservación literal y título determinista:** `text` conserva siempre la descripción íntegra sin truncar (≤ 2000 caracteres). Cuando `title` es igual o prefijo determinista de `text`, la interfaz omite la repetición visual y muestra únicamente `text` íntegro.

```text
Efemérides de Enero

Día 28 de enero:
Conmemoraciones Nacionales: Ejemplo ilustrativo — Natalicio del Héroe Nacional José Martí.
1853: Ejemplo ilustrativo — Natalicio de José Martí en La Habana.
Conmemoración ilustrativa sin año histórico asignado (aparece al final del día).

Efemérides de Abril

Día 11 de abril:
Conmemoraciones Nacionales: Ejemplo ilustrativo de fecha móvil (segundo domingo de abril; fecha de 2027).
1895: Ejemplo ilustrativo de efeméride histórica bajo la misma fecha.
```

### Formato 2: Bloques etiquetados (`blocks`)
Etiquetas admitidas: `DD/MM:` (o `FECHA:`), `AÑO:` (opcional), `TÍTULO:`, `TEXTO:` (multilínea), `FUENTE:` (opcional). Separador `---` o línea en blanco.

### Formato 3: Líneas delimitadas por `|` (`pipe`)
Estructura: `DD/MM|AÑO|TÍTULO|TEXTO|FUENTE` (`AÑO` y `FUENTE` opcionales; usa `\n` literal para saltos de línea y `\|` si el texto incluye barra vertical).

### Reglas de importación
- **Límite atómico:** hasta `1500` registros y `1.5 MB` UTF-8 por lote (admite el archivo fusionado anual completo de 1 168 registros en una sola operación).
- **Idempotencia:**
  - Duplicado exacto dentro del mismo TXT → advertencia y omisión automática.
  - Misma clave estable con distinto contenido dentro del mismo TXT → error bloqueante para evitar sobrescrituras accidentales.
  - Modo predeterminado `upsert`: crea nuevos, actualiza modificados y omite idénticos sin borrar fechas ajenas.
  - Modo `replace_month` / `replace_year`: exige confirmación explícita y `expectedDeleteCount` verificado en servidor; solo toca ese ámbito.
