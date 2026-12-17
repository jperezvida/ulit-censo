# Categorías y franquicias en todos los itinerarios (0020)

## Qué cambia

- **Categorización** y **Franquicias** del Excel 2026 ya no son solo de IT1. Las dos pantallas tienen un selector **Itinerario**.
- Desde **Oficina → Itinerarios**, cada tarjeta abre su propio itinerario (`?it=IT3`) y muestra su propio progreso.
- El flujo es el mismo que en IT1: paso 1 validar el Excel, paso 2 completar. Usa la misma cola de guardado y los mismos atajos.
- Al cambiar de itinerario se empieza limpio. No se arrastran el historial, los saltos ni la ficha abierta.
- La confirmación masiva de franquicias va en tandas de hasta 200, que es el límite del servidor.
- El **Radar Digital** ya abarcaba todos los itinerarios y no cambia.

## Reglas de seguridad

- **Qué se puede guardar:** solo registros ocupados de un itinerario de la campaña 2026, con su Excel confirmado y con el itinerario **abierto**. Los itinerarios cerrados o validados quedan bloqueados, en la app y en el servidor.
- **Qué no se modifica:** nunca el Excel original ni decisiones ya guardadas sin una acción explícita.
- **Confirmaciones masivas:** una sola no puede mezclar itinerarios.
- **Sin la 0020 aplicada:** IT1 sigue igual. En los demás itinerarios se puede consultar, pero el guardado aparece bloqueado con el aviso «falta activar … (migración 0020)». La app solo los abre cuando el servidor responde `todosItinerarios: true`.

## Migración 0020 (no aplicada)

- **Archivo:** `docs/persistencia/sql/20261217_0020_revisiones_todos_itinerarios_2026.sql`.
  - Reemplaza las dos funciones de 0016/0017 con las mismas firmas, permisos y `alcance`.
  - No crea colecciones ni toca datos.
- **Pruebas:** `docs/persistencia/pruebas/revisiones_todos_itinerarios_2026.sql`.
  - Cubren IT2 abierto, IT3 cerrado, un itinerario de otra campaña, un registro sin itinerario, un Excel sin confirmar, el bloqueo masivo mixto, IT1 intacto y un miembro externo.
  - Fallan si no se aplica la 0020.
- **Aplicar, cuando se autorice:** ejecuta `docs/persistencia/sql/operaciones-0020-aplicar-verificado.sql` en el editor SQL de Supabase. El script:
  - Comprueba que están 0016, 0017 y 0018. No necesita la 0019.
  - Rechaza una segunda ejecución.
  - Hace una copia previa verificada (hash, versión y número de entidades).
  - Comprueba después que ningún dato ha cambiado, los permisos y la respuesta de las dos funciones.
  - Si algo falla, no queda nada aplicado.
- **Revertir:** recrea solo las dos funciones tal como están en 0016/0017. No vuelvas a ejecutar su lista de colecciones, porque 0018 y 0019 la ampliaron.
