# Carga de Excel de itinerarios en el censo real 2026

**Estado (23/12/2026):** la función de Supabase está instalada desde el 10/11/2026 y con ella se
cargaron IT2–IT5 (versiones 5–8). La pantalla que la usa estaba solo en la rama
`feat/excel-itinerarios-flujo-real` (PR #22, borrador). Se recupera en la aplicación publicada,
sin cambios en la base de datos.

## Dónde está

**Datos** (espacio real, campaña «Censo Medina del Campo 2026») → «Subir Excel de itinerario».
Solo coordinación o administración (lo comprueba el servidor).

## Pasos

1. Elegir el `.xlsx` de campo. El código (IT6, IT7…) se deduce del nombre del archivo y hay que
   confirmarlo. Un código nuevo crea su itinerario; uno existente solo admite una **parte adicional**
   (otro archivo de campo, nunca una versión corregida del mismo).
2. **Analizar**. Se lee el censo **fresco** del servidor por bloques (no la copia en pantalla) y el
   Excel se interpreta en el navegador: los bytes del archivo no salen del equipo.
3. Revisar filas, avisos, cruces con otros itinerarios y el tamaño de la operación.
4. **Descargar el respaldo previo** (JSON) y guardarlo fuera de Supabase.
5. Marcar las dos confirmaciones y **Guardar**. Una única llamada a
   `ulit_censo_importar_excel_2026`, que en una transacción: comprueba la versión, hace una copia
   automática, inserta solo entidades nuevas y vuelve a cerrar la escritura.

## Reglas que aplica el servidor (y que la aplicación respeta antes de enviar)

- Solo **altas**: nada existente se modifica ni se borra; nunca se toca 2025.
- Un Excel por operación; máximo **700 filas**, 3000 entidades y 3,8 MB de cambios.
- Las calles deben existir en el callejero de Medina; si falta alguna, la fila queda sin local.
- **No se dan de alta locales en portales ya conocidos** ni dos locales en el mismo portal del
  archivo: esas filas quedan pendientes para Oficina (conciliación).
- Rechaza el mismo archivo (huella SHA-256) o filas idénticas a otras ya cargadas en el itinerario.
- Si el censo cambió desde el análisis (alguien guardó en Oficina), no se envía nada: volver a analizar.
- Ante un error tras enviar, **no repetir**: consultar primero la versión y los registros.

## SQL

Los archivos `20261109_0009`, `20261109_0010`, `20261110_0011` y `20261110_0012` de
`docs/persistencia/sql/` son los de la PR #22, **ya aplicados** el 10/11/2026 (la función instalada
incluye la regla de portales de 0010 y el tiempo máximo de 45 s de 0011). Su numeración coincide
con la de otros archivos de `main` (0010 revisión general, 0011 lectura paginada) porque se crearon
en paralelo; se conservan con su nombre original para la trazabilidad. No hay que volver a aplicarlos.
