# Vista 3D del censo

En **Visualización › Resumen › Vista del mapa › En 3D** se ven los edificios de la ciudad en volumen y, en
color, los que tienen locales: comercio, servicios, hostelería, sin clasificar y vacíos (en magenta, porque su
gris habitual se confundiría con los edificios). Comparte con «Por establecimientos» la leyenda, los filtros y la
ficha que se abre al pulsar. Se puede girar, inclinar y poner a pantalla completa.

No añade dependencias: usa la extrusión de MapLibre, que ya era el mapa de la aplicación.

## Dónde se pinta cada local

Los locales reales no tienen coordenadas, solo calle y número. Para no inventarlas:

1. Si el local tiene posición **verificada**, manda.
2. Si no, se busca su **calle y número** en el conjunto estatal de direcciones (`src/domain/portales.ts`).
3. Si falta ese número, se usa el más próximo de la misma acera (6 números como mucho): **aproximada**.
4. Sin número, o sin nada cerca, **no se dibuja**. La nota del mapa cuenta cuántos son de cada tipo.

Es una posición **de dibujo**: se calcula al abrir la vista y no se guarda en el local ni lo marca como verificado.
Hoy solo la usa la vista 3D; «Por establecimientos» no cambia.

**Comprobación (25-12-2026).** Con los 917 lugares públicos de `medina-overture.json` que tienen calle y número:
652 en su portal exacto, 84 aproximados y 181 sin situar. Distancia entre el portal y la posición publicada del
lugar: mediana 7 m; en 3 de cada 4, 20 m o menos. No se ha medido con el censo real.

## Cómo se pinta

- El local colorea su edificio más cercano (a 25 m como mucho; si no hay, una pieza suelta).
- Varios locales en un edificio se lo reparten por cercanía. Una pieza no pasa de 26 m de lado: un local no pinta
  una nave entera. **No representa los metros reales** de cada local.
- Planta baja con el color pleno; el resto del edificio, atenuado.
- La altura sale del número de plantas; sin ese dato es **estimada** (3.994 de 5.767 edificios).

## Añadir otro municipio

Generar sus dos archivos con `scripts/overture/edificios.py` y `portales.py` (cambiando `BBOX`), guardarlos en
`public/data` y añadirlos en `src/data/edificios.ts`. Sin ellos, el botón aparece deshabilitado y lo explica.

## Pruebas

`src/domain/edificios3d.test.ts`, `src/domain/posiciones.test.ts` y `src/workspaces/visualizacion/visualizacion.test.tsx`.
