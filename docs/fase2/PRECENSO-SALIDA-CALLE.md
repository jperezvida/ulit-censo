# Precenso · preparación de la salida a calle

Fecha: 17–18/12/2026 · Rama `claude/precenso-calle`.

## Qué es

Hay un paso nuevo antes del trabajo de campo, la **«profase»**. Para cada itinerario, ULIT reúne lo que ya se sabe de sus calles y prepara una **lista de trabajo** ordenada calle a calle, acera a acera y número a número. Esa lista se lleva impresa o en el móvil para comprobarla a pie de calle.

- **Censo anterior**, si lo hay: son los locales de la campaña de referencia del mismo municipio en esas calles y aceras. No se mezclan años: solo se usa la campaña de referencia que la propia campaña declara.
- **Overture Maps**: es la instantánea pública del proyecto (`public/data/medina-overture.json`, release 2026-11-18.0). Se carga sola en Medina del Campo. En otros municipios se puede subir un archivo de Overture.
- **OpenStreetMap**: ULIT genera la consulta de Overpass para el recuadro del itinerario. La persona la ejecuta en overpass-turbo.eu y sube el archivo exportado. No se hace automáticamente por dos motivos: la política de seguridad (CSP) no permite conexiones externas desde el navegador, y Overpass no responde desde Vercel. **No se ha ampliado la CSP.**

Cada partida recibe una situación:

- sigue (probable);
- sin rastro en fuentes abiertas (comprobar);
- vacío en el censo anterior;
- posible negocio no censado;
- posible local vacío.

También lleva una confianza (alta, media o baja) y notas. Por ejemplo: «En el censo anterior el nº X estaba vacío: ¿se ha ocupado?», o «Publicado en una vía que no está en el callejero».

Salidas disponibles:

- lista filtrable (por calle, situación o «solo confianza baja»);
- mapa de puntos;
- **hoja de salida imprimible**: casillas S/C/V/N, nombre en calle, fachada en metros y filas en blanco para locales nuevos o vacíos;
- CSV (con protección frente a fórmulas);
- JSON.

**No se escribe nada en el censo.** Que un negocio no aparezca en las fuentes abiertas no significa que haya cerrado.

## Dónde está

- **Aplicación publicada (unificada):** nueva área **«Salida a calle»** (`#/salida`). También hay un botón «Preparar salida» en Campañas, para las campañas en curso que tienen itinerarios. Funciona en modo consulta sobre el espacio real, que sigue siendo de solo lectura.
- **Herramientas de ensayo (`/espacios`):** enlace «Preparar salida» en cada itinerario que tenga calles.
- Código:
  - lógica pura y probada: `src/domain/precenso.ts` y `precenso.test.ts`;
  - pantalla: `src/workspaces/espacios/Precenso.tsx`, `src/workspaces/salida/SalidaPage.tsx`;
  - estilos: `src/styles/precenso.css`.

## A pie de calle (móvil)

Desde la preparación, **«Empezar en la calle»** pasa la lista al móvil (ruta `#/salida/<itinerario>/calle`). Pantalla pensada para usar con una mano:

- Arriba: calle actual con flechas anterior/siguiente, pestañas **Impares / Pares / Sin número** y barra de progreso.
- Cada negocio de la profase es una tarjeta con su número y dos botones grandes:
  - **✓ Está**: un toque.
  - **✗ No está**: se elige entre *Ahora es otro negocio* (nombre, categoría opcional y móvil o teléfono opcional), *Local vacío* (metros de fachada, superficie en m² de catastro y referencia catastral, todo opcional) o *No existe / borrar*.
  - Una vez marcada: **Corregir** (nombre, número o categoría) o **Cambiar** (vuelve a pendiente).
- Abajo, siempre visibles: **+ Negocio nuevo** (número propuesto con −2/+2, nombre, categoría opcional y móvil o teléfono opcional) y **Local vacío** (número y medidas). Lo anotado se puede editar o borrar.
- Categoría: se elige con un toque entre los grupos de la clasificación 2026 (Alimentación, Equipamiento personal, Equipamiento del hogar, Otros equipamientos, Hostelería y Restauración, Servicios) y sus subgrupos, o con un buscador sin tildes.
- **Deshacer** siempre disponible (botón de arriba y aviso tras cada acción). «Terminar calle» lleva a la siguiente.
- En el móvil se oculta la barra inferior de la aplicación para ganar pantalla.

**Guardado:** cada toque se guarda al momento **en el propio móvil** (localStorage, una clave por campaña e itinerario) y se comprueba leyéndolo de vuelta; si falla, se avisa en rojo. Funciona sin cobertura y pide al navegador que no borre los datos. No escribe en el censo ni en Supabase.
**Envío a la oficina:** «Enviar» (icono de avión, con un punto naranja si hay cambios sin enviar) permite compartir el archivo JSON (WhatsApp, correo…), descargarlo, descargar un CSV y **restaurar una copia** (solo de la misma campaña e itinerario: no se mezclan años). «Empezar de nuevo» descarga antes una copia de lo anotado.
**No disponible:** la posición GPS, porque la política de permisos de la aplicación bloquea la geolocalización y no se ha cambiado.
**Pendiente:** incorporar en la oficina el archivo recibido al censo (a revisar y confirmar, con autorización para escribir en Supabase).

## Calles que entran (ámbito)

1. Si el itinerario está planificado en el mapa (con tramos), entran esas calles, con sus segmentos y su acera.
2. Si no, entran las calles en las que el Excel del itinerario tiene locales, completas y con ambas aceras.

## Cómo se asigna cada negocio externo

- Si la dirección publicada coincide con una calle del callejero (por nombre o por nombre antiguo), manda esa calle. Si no pertenece al itinerario, se descarta como «otra calle».
- Si no coincide con ninguna calle, se asigna por posición: a la calle del callejero más cercana, si está a 30 m o menos. Si el nombre publicado es de una vía que no está en el callejero (caso Plaza Mayor de la Hispanidad), **se quita el número**, la confianza pasa a baja y se añade una nota. Así no se ponen números de la plaza en las calles vecinas.
- Las fusiones con una partida existente son prudentes. Tienen que coincidir la marca o el nombre, y el número o una distancia de 20 m o menos. Cada fuente se fusiona como mucho una vez por partida.

## Verificación hecha (real, no idea)

- **Pruebas automáticas** (todo con datos sintéticos de «Villa Sintética»):
  - 8 pruebas de dominio (cruce completo, censo nuevo, ámbito por observaciones, vía desconocida, CSV, direcciones);
  - 4 pruebas de pantalla.
  - Suite completa: 883 pruebas superadas y 8 omitidas. Comprobación de tipos, compilación y `comprobar-datos` en verde.
- **Datos públicos reales de Medina** (callejero OSM + Overture), en local y sin subir nada: con Padilla, Gamazo y Simón Ruiz (impares) salen unas 101–115 partidas en unos 60 ms. Aparecen, por ejemplo, Tienda Movistar (Padilla 26), Orange (13), Vodafone (21) y Phone House (28).
- **Revisión visual con Playwright** en escritorio, móvil (390 px) e impresión A4 (4 páginas para 3 calles). El mapa sale vacío en el contenedor porque las teselas están bloqueadas allí. En producción se sirven desde `tiles.openfreemap.org`, que ya está permitido.

## Verificación del flujo existente (lo pedido en «verifica»)

- **Renovación anual:** la subida de itinerarios por lotes (`CargaLoteItinerarios`), la asignación a municipio o campaña y el trabajo sobre ellos existen y tienen pruebas, pero **solo en las herramientas de ensayo (`/espacios`)**. La aplicación publicada redirige `/espacios`, `/real` y `/campo` a `/campanas`. En el espacio real, campañas y territorio son de **solo lectura**: las incorporaciones reales de Excel se hicieron con operaciones SQL puntuales, y la captura de campo con datos reales no está habilitada.
- **Censo nuevo:** el planificador en mapa (`PlanificadorEnsayo`: seleccionar calles, tramos y aceras) existe, pero también solo en ensayo.
- **Decisión pendiente del usuario:** cómo hacer accesibles en la aplicación publicada la creación y subida de itinerarios y la captura de campo sobre el espacio real. Exige escritura en Supabase real y una autorización expresa.

## Límites conocidos

- Faltan en el callejero OSM la Plaza Mayor de la Hispanidad, C. Doña Leonor y Pozo de la Nevera. Sus negocios salen con confianza baja y sin número, y se listan como «vías que no están en el callejero».
- Las categorías de Overture vienen a veces mal clasificadas en origen (p. ej. un banco como «Segunda mano»).
- Solo hay instantánea de Overture para Medina. Para otros municipios hay que subir el archivo, o ampliar `scripts/overture/` con un recuadro (pendiente).
- No hay estimación automática de fachadas: la medida se toma en la calle, en la hoja de salida.

Coste adicional: 0 €. No se usan APIs de pago ni servicios nuevos.
