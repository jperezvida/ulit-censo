# Radar Digital · fichas de Google Maps por Place ID

Implementación opcional, bajo demanda del revisor. No ejecuta búsquedas masivas ni descarga nombres, direcciones, reseñas, fotos u otros datos de Google. Solo solicita `places.id` a Places API (New) Text Search. La consulta se forma con nombre y dirección del propio censo, limitando la búsqueda a Medina del Campo. La ficha se abre en Google Maps; el usuario verifica el comercio. «Es este y guardar» guarda exclusivamente la decisión googleBusiness mediante la RPC 0018, con la URL directa que incluye el Place ID. Sin candidatos, error o descarte no significa ausencia.

## Activación
1. Crear/seleccionar un proyecto dedicado en Google Cloud Console con facturación habilitada. Habilitar Places API (New), no la antigua. Revisar la tarifa Text Search Essentials (IDs Only), actualmente gratuita sin límite de uso de facturación. No activar APIs de detalles ni solicitar otros campos.
2. Crear una clave dedicada con restricción de API exclusivamente a Places API (New). Configurar una cuota prudente (p. ej. 30 solicitudes/minuto si la consola lo permite) y alertas de presupuesto. Una alerta de presupuesto no es un límite duro de gasto. No restringir la clave por referentes HTTP: la llamada sale del servidor. Aplicar restricción por IP si se dispone de egreso fijo; no asumir que Vercel lo proporciona.
3. En Vercel, añadir `RADAR_GOOGLE_PLACES_KEY` como secreto de servidor para Preview, no con prefijo VITE_, no en código, no compartir la clave en chats. Redesplegar. No activar en Production hasta validar.
4. Antes de activar la integración revisar los términos aplicables en el EEE, publicar los términos de uso y la política de privacidad exigidos por Google, y mantener atribución Google Maps. No copiar datos de fichas de Google al censo automáticamente; se almacena el identificador de ficha confirmado y el dato de revisión humana.
5. Validar un comercio real: localizar, abrir candidata, confirmar, recargar, comprobar enlace y versión. No usar datos ficticios en el censo real. Revisar en Google Cloud que solo se registra el SKU gratuito. Ante error, conservar la búsqueda manual.

## Referencias oficiales
- https://developers.google.com/maps/billing-and-pricing/pricing
- https://developers.google.com/maps/documentation/places/web-service/text-search
- https://developers.google.com/maps/documentation/places/web-service/policies
- https://developers.google.com/maps/documentation/urls/get-started
- https://cloud.google.com/terms/maps-platform/eea/maps-service-terms

La clave y la facturación de Google Cloud no se crean mediante este código. La funcionalidad falla de manera segura si no hay clave. No hay migración adicional de Supabase. Los candidatos permanecen solo en memoria de la sesión, sin almacenar los resultados no confirmados.
