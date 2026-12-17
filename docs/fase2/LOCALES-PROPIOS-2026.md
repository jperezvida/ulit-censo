# Locales propios de 2026 (sin mezclar años)

## Problema

Al incorporar los Excel de 2026, solo 31 de 817 filas quedaron vinculadas a un local físico (y por tanto
en el mapa). El resto se quedó pendiente, sobre todo por dos motivos:

| Motivo | Filas | Causa |
|---|---|---|
| `local-existente-en-direccion` | 536 | En el portal ya había un local **del censo 2025**. |
| `calle-sin-correspondencia` | 209 | La denominación del Excel no coincide con el callejero. |

Decisión del responsable (17-12-2026): **no se mezclan años**. Una fila de 2026 nunca se vincula a un
local de 2025; tiene su propio local de 2026.

## Qué hace

`src/domain/locales2026.ts`:

1. `conciliarCalles2026` — correspondencias «denominación del Excel → calle» **confirmadas por una
   persona**. Cada una se guarda como alias de la calle (tipo «alternativo», con fuente, autor y fecha,
   `anadirAlias`) y las filas con esa denominación reciben su observación de 2026, con los mismos campos que
   habría creado la incorporación (y su negocio, si la fila está ocupada y tiene nombre).
2. `localesPropios2026` — para cada fila pendiente cuyo portal solo tiene locales de **otras** campañas,
   crea un local de 2026 con `crearLocalDistinto` (la misma decisión trazada de la conciliación manual:
   autor, fecha, motivo, qué había antes, qué creó; se deshace con «deshacer»).

Se dejan **pendientes**, con su motivo, para que las decida una persona:

- un portal que ya tiene un local de 2026 o una fila cuyo candidato es de 2026 (posible duplicado);
- filas de **varios itinerarios** en el mismo portal (posible duplicado entre itinerarios);
- sin número de portal, estado desconocido, fila excluida o itinerario con la revisión cerrada.

Nunca modifica locales, observaciones ni ocupaciones de otras campañas.

## Aplicación (solo con autorización expresa)

1. Instantánea de **lectura** del espacio real (fuera del repositorio).
2. `npx tsx scripts/locales2026-plan.ts <entidades.json> <carpeta>` → `resumen.json` y `cambios.json`.
3. `npx tsx scripts/locales2026-sql.ts <cambios.json> <carpeta> <versión>` → `parte-N.sql`.
4. Cada parte comprueba la versión exacta del espacio (si alguien guardó algo entre medias no aplica nada),
   que nada de lo que se crea exista ya y que cada fila siga sin local; la primera hace una copia previa
   verificable; todas escriben con `aplicar_interno` (operación + historial por entidad) y comprueban el
   resultado. No hay migración ni función nueva en el servidor.

Las salidas contienen datos reales: **nunca** se suben al repositorio (los scripts se niegan a escribir
dentro de él).

## Simulación sobre los datos reales (17-12-2026, solo lectura)

| | Filas |
|---|---|
| Alias de calle registrados | 14 denominaciones |
| Filas que recuperan su calle | 157 |
| Locales de 2026 creados | 629 (IT1 81 · IT2 452 · IT3 56 · IT4 30 · IT5 10) |
| Pendientes para una persona (varios itinerarios en el portal) | 63 |
| Pendiente por no tener número | 1 |
| Locales de 2026 en el mapa de la campaña | 31 → 660 |

Ensayo completo en PostgreSQL local desechable con la instantánea: 2 partes aplicadas (versión 174 → 176),
copia previa creada, la parte fuera de orden y la repetición se rechazan sin aplicar nada, 0 vínculos a
locales de 2025.

## Pendiente

- **Calles que faltan en el callejero**: Plaza Mayor de la Hispanidad (45 filas), C. Doña Leonor (6) y
  Pozo de la Nevera (1). Hay que darlas de alta (`altaCalle`) con su trazado de OpenStreetMap; la consulta a
  Overpass falló en esta sesión. No se inventan geometrías.
- 24 filas `direccion-repetida-en-archivo` y 17 sin número o número dudoso: revisión manual.
