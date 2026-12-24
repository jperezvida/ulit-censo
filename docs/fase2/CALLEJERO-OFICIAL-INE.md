# Callejero oficial de Medina del Campo (INE) y calles que faltaban

## Fuente oficial

**INE · Callejero del Censo Electoral**, edición de julio de 2026 (datos a 30-06-2026), provincia de
Valladolid, municipio **47085**. Se descarga gratis por provincias desde la web del INE
(`https://www.ine.es/prodyser/callejero/caj_esp/caj_esp_072026.zip`, ficheros de vías y tramos). Sale
del padrón municipal: los nombres son los que aprueba y comunica el Ayuntamiento. Incluye, por vía, el
tipo, el código postal y los tramos de números pares e impares.

El callejero de ULIT Censo procede de OpenStreetMap (colaborativo, datos a 31-05-2026). Comparación por
nombre (23-12-2026):

| | Vías |
|---|---|
| Vías oficiales en Medina (núcleo, Gomeznarro, Rodilana y Las Salinas) | 340 |
| Coinciden con ULIT Censo | 226 |
| Mismo lugar con otro nombre (revisar) | 20 |
| No están en ULIT Censo (sobre todo caminos, sendas y pedanías) | 94 |
| Calles de ULIT Censo sin equivalente oficial | 12 |

La comparación completa se entregó en Excel al responsable; contiene solo datos públicos del INE y de
OpenStreetMap, pero no forma parte del repositorio.

## Censo 2026: calles que faltaban

| Denominación del Excel | Filas | Decisión (23-12-2026) |
|---|---|---|
| Plaza Mayor | 45 (IT2) | **Alta validada** de «Plaza Mayor de la Hispanidad» (INE 47085-00520 «PLAZA MAYOR»; confirmada por el responsable). Sin geometría: no figura como vía en la instantánea de OpenStreetMap y Overpass no respondió. La referencia de denominación del municipio pasa a «documentado» (la anterior se conserva retirada). |
| Calle Doña Leonor | 6 (IT1) | Alias de «Calle de Leonor de Aragón» (INE 47085-00056 «DOÑA LEONOR»; Google Maps la llama igual). Todas las calles que la cruzan en el mapa están en las mismas secciones censales del INE (02-002 y 02-003). |
| Calle Pozo de la Nevera | 1 (IT5) | Alias de «Vereda del Pozo de la Nieve» (INE 47085-00148 «POZO DE LA NIEVE»). Sin número: sigue sin local. |
| Calle Barrionuevo Antigua | 4 | Ya estaba resuelta el 17-12-2026 (alias de «Calle de Carlos Velasco»). Sus filas siguen pendientes por estar en dos itinerarios con los mismos portales. |

## Aplicación en real (23-12-2026)

Una operación (versión **175 → 176**, 244 entidades), con la misma lógica que los locales propios de 2026
(`LOCALES-PROPIOS-2026.md`): sin mezclar años, solo altas y alias, y las filas en portales de varios
itinerarios se dejan para una persona.

- 1 calle nueva validada, 2 alias, referencia del municipio.
- 52 observaciones y 34 negocios de 2026; **51 locales de 2026** con su ocupación y su vínculo trazado
  («local nuevo», con autor, fecha y motivo; se deshace desde la conciliación).
- Filas de 2026 con local: 660 → **711** de 817.

Salvaguardas: versión y secuencia exactas, municipio sin cambios desde el plan, nada de lo creado existía,
cada fila seguía sin local, copia previa verificada, `aplicar_interno` (operación + historial) y
comprobación posterior; escritura cerrada al terminar. Antes se ejecutó un **ensayo** en el propio servidor
dentro de una transacción que se deshace al final (mismo resultado; versión y copias sin cambios después).

La plantilla SQL está en `docs/persistencia/sql/operaciones-callejero-ine-2026-plantilla.sql`; la receta
concreta (identificadores de filas) se generó fuera del repositorio.

## Pendiente

- Dibujar la Plaza Mayor de la Hispanidad (geometría de OpenStreetMap) para que sus 45 locales salgan en el
  mapa. En Revisión, «A pie de calle» y el Excel final se agrupan por calle y no necesitan el trazado
  (revisado en el código; pendiente de verlo en la aplicación con la sesión del responsable).
- Revisar los 20 nombres distintos y decidir si se incorporan caminos y pedanías del INE.
