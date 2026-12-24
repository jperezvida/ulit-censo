# Subir itinerarios sin intervención manual

Decisión del responsable (24-12-2026): no puede hacer falta «hablar con Claude» cada vez que se sube
un itinerario. Las reglas que antes se aplicaban a mano con operaciones SQL pasan a la aplicación.

## Reglas al subir un Excel (espacio real)

| Caso | Antes | Ahora |
|---|---|---|
| Número «s/n» | Fila pendiente, sin local | Se crea su local **sin número** |
| Varios negocios en el mismo portal del mismo Excel | Todas pendientes | **Un local por fila** (es normal compartir número) |
| Dos filas **idénticas** en el mismo portal | Pendientes | Siguen pendientes (suele ser una fila copiada) |
| Portal con locales solo del censo anterior (2025) | Pendiente | Se crea el local de 2026 (**no se mezclan años**) |
| Portal que ya tiene un local de 2026 de otro itinerario | Pendiente | Pendiente, salvo que sea una copia (fila siguiente) |
| Fila igual a la de otro itinerario, o igual al censo anterior sin actualizar, en un portal ya censado en 2026 | A mano | Se **propone excluirla**; un botón la excluye con motivo y firma |

- Las exclusiones solo se aplican si una persona pulsa «Excluir estas N copias y volver a analizar».
  La fila se conserva en el registro de origen (con `exclusion: {porId, fecha, motivo}`), no crea
  local ni cuenta en el censo, y la decisión queda en la traza de la importación.
- Si la fila nueva trae datos distintos a los del otro itinerario y a los del censo anterior, no se
  propone nada: puede ser la actualización y la decide una persona.
- Las fechas no se usan para decidir (pueden estar mal).

## Revisión general (Fase 1) antes de categorizar

- Errores nuevos:
  - **Falta el número de portal** (celda vacía) y **número no válido** (`0`, textos que no son un
    portal). «s/n» es válido.
  - **Negocio repetido en el mismo portal** del mismo itinerario (mismo nombre): suele ser una fila
    copiada. Negocios distintos en un portal, o varios vacíos, no se avisan.
- **Bloqueo**: la categorización y la revisión de franquicias de un itinerario **no se pueden
  empezar** mientras su Revisión general tenga errores corregibles (vacíos sin metros, negocios con
  metros como si fueran vacíos, LV con nombre…). Si ya se empezó (IT1), solo se avisa.
- Los errores de número de portal y de negocio repetido **se avisan pero todavía no bloquean**: la
  aplicación aún no tiene en el servidor una corrección de número ni una exclusión de filas ya
  subidas. Cuando exista (requiere otra migración autorizada), pasarán a bloquear.

## Migración 0021 (pendiente de autorización)

`docs/persistencia/sql/20261224_0021_subida_itinerarios_automatica.sql` sustituye el cuerpo de
`public.ulit_censo_importar_excel_2026` (misma firma, permisos y límite de 45 s) y amplía
`public.ulit_censo_estado_excel_2026` con `reglas: 21`. La aplicación solo ofrece guardar si el
servidor declara esas reglas: sin la 0021, el análisis funciona pero el guardado queda deshabilitado.

Se generó a partir de la función que hay hoy en el servidor (md5 del cuerpo idéntico al de la 0010).
Cambios:

1. Cada local nuevo debe ser de 2026 y estar enlazado a una sola fila; se admiten varios en el mismo
   portal y sin número.
2. Se rechaza el alta solo en un portal numerado que ya tiene un local de 2026.
3. Una fila puede llegar excluida si la exclusión está firmada por quien sube el Excel, tiene motivo,
   no tiene vínculo ni observación y figura en las decisiones de la importación (única decisión
   admitida).

Prueba en un PostgreSQL 16 local (no en Supabase), con el esquema de las migraciones 0001, 0002, 0004,
0009, 0010 y 0011 y datos inventados generados por la propia aplicación:

| Caso | Con la función actual | Con la 0021 |
|---|---|---|
| Varios negocios en un portal | Rechazado | Guardado |
| s/n + portal solo con local de 2025 + filas idénticas | Rechazado | Guardado |
| Exclusión de copias confirmada | Rechazado | Guardado (2 excluidas) |
| Local en portal con local de 2026 | Rechazado | Rechazado |
| Local de otra campaña | Rechazado | Rechazado |
| Exclusión firmada por otra persona | Rechazado | Rechazado |
| Otra decisión además de excluir | Rechazado | Rechazado |
| Fila sin exclusión y sin vínculo | Rechazado | Rechazado |

## Pendiente

- Aplicar la 0021 en Supabase (autorización independiente) y desplegar a la vez la aplicación.
- Filas ya subidas: los 12 «s/n» siguen sin local; se pueden crear con una operación trazada como
  las anteriores, si se autoriza.
- Corrección de número de portal y exclusión de filas ya subidas desde la Revisión general (nueva
  migración), para que esos errores también bloqueen.
