# Excel final de la campaña (formato del censo · Power BI)

**Dónde:** Análisis → Exportar → «Excel final · formato del censo (Power BI)». Disponible en cualquier campaña.

## Qué contiene
- **Hoja «Datos»:** exactamente las **27 columnas del censo municipal** (perfil `censo-municipal-27`, el de Medina 2025),
  en el mismo orden y con las mismas cabeceras, incluida la grafía histórica («Google My Bussines») y los espacios
  finales de «Gr Comercio». **No** lleva Municipio, itinerario ni Orden Par (eso es del Excel de itinerario).
- **Una fila por cada fila censada** de la campaña. En Medina 2026 se ha comprobado (solo lectura) que ningún local
  aparece en dos filas; si ocurriera, se avisa en «Pendientes».
- **Valores vigentes:** corrección supervisada y revisiones de Oficina (categoría, franquicia, redes y Google) de esa
  misma campaña, con la misma regla que el Excel de trabajo (función compartida `valoresVigentesRegistro`).
  Nunca se usan datos de otro año. Lo que no consta queda en blanco (p. ej. Distrito y Zona en 2026).
- **Tipos como el original:** CP, Num, 0/1, metros y seguidores como número; la fecha como fecha (dd/mm/aaaa).
  Texto literal, nunca fórmulas; un CP con cero inicial se conserva como texto.
- «Nº redes» se recalcula (Instagram + Facebook + Twitter) cuando los tres constan como 0/1.
- **Hoja «Pendientes»:** filas con avisos o revisiones sin hacer. **Hoja «Resumen»:** recuento y estado
  (Completo / Provisional).

## Límites
- Solo lee datos: no escribe en Supabase.
- Las filas sin local situado salen en el Excel pero no se dibujan en el mapa (el resumen las cuenta).
- **Pendiente:** el mapa de Visualización todavía no refleja las categorías, franquicias y redes revisadas en Oficina
  para 2026 (lee otra capa de datos). Hasta unificarlo, las cifras del mapa y del Excel final pueden diferir.
