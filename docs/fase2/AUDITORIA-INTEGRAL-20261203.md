# Auditoría integral y optimización — 3 de diciembre de 2026

Revisión conjunta de las PR #46–#50 sobre la rama `claude/radar-revision-digital-oficial`. La PR #51 queda descartada: no se usa Google Places API ni ningún servicio de Google Cloud.

**Coste añadido: 0 €.** Sin servicios nuevos, sin APIs de pago y sin facturación. No se ha tocado Supabase real, `main` ni producción. Todas las pruebas usan datos sintéticos.

## 1. Estado de la base de datos

| Migración | Estado en Supabase real | Qué hace |
|---|---|---|
| 0018 | **Aplicada** por el responsable | Revisión digital oficial por registro. Sin sobrescrituras silenciosas. |
| 0019 | **NO aplicada.** Requiere autorización | «Sí sin enlace», «búsqueda de Maps confirmada», rectificación trazable y conservación de la revisión del ocupante anterior |

La aplicación funciona igual con la 0018 sola:
- La interfaz pregunta al servidor qué capacidades tiene (`estado → capacidades`).
- Las funciones nuevas solo se activan si el servidor las anuncia.
- Sin la 0019:
  - «Sí sin enlace» se queda como borrador local y no se envía.
  - La búsqueda de Maps se guarda como un enlace normal, igual que hoy.

Para aplicar la 0019, cuando se autorice:
- Ejecuta `docs/persistencia/sql/operaciones-0019-aplicar-verificado.sql` en una sola transacción. El script:
  - Comprueba que existen la 0018 y la colección de revisiones.
  - Rechaza una segunda ejecución.
  - Hace una copia previa, «Copia previa a la migración 0019 (revisión digital v2)».
  - Registra la huella de la migración.
  - Verifica los permisos y que la escritura general queda cerrada.

## 2. Radar Digital

### Implementado y verificado con pruebas

- **Un paso por establecimiento.** «Guardar en censo y siguiente», con `Intro`:
  - Primero guarda el borrador local.
  - Después confirma en el censo oficial.
  - Solo avanza si el servidor confirma. Si falla, se queda en el negocio con el aviso.
- **Sí sin enlace** (`Mayús + 1…6`): confirma la presencia sin exigir un enlace. Si hay enlace, se conserva.
- **Búsqueda de Maps confirmada.** Se distingue de una ficha directa:
  - Se marca con `tipo: busqueda`.
  - Se exporta como «Sí · búsqueda en Maps confirmada: …».
  - Sigue siendo gratuita: es un enlace de búsqueda abierto por la persona y no usa ninguna API.
- **«Sin resultados» nunca equivale a «No tiene».** Solo una decisión humana explícita guarda «No».
- **Rectificación de decisiones oficiales** (requiere la 0019):
  - Cambia o retira un campo.
  - Exige un motivo de 5 a 500 caracteres.
  - Conserva el historial de quién, cuándo, el valor anterior, el nuevo y el motivo, hasta 100 entradas.
  - El historial inmutable `entidad_historial` registra cada cambio.
  - Retirar una decisión la devuelve a pendiente. Nunca la convierte en «No».
- **Borradores ligados a la identidad del negocio** mediante una huella de nombre, dirección y número:
  - Si cambia el ocupante, el borrador anterior no se aplica al nuevo.
  - Tampoco se exporta como si fuera suyo.
  - En el servidor, la revisión del ocupante anterior se conserva en `anteriores`.
- **Eliminados los modos Piloto 10 y Muestra 50.** Solo queda la campaña completa:
  - Se filtra por itinerario.
  - Se abre directamente desde el panel de itinerarios con `?it=`.
  - No se pierde trabajo, porque los borradores se guardan por número de registro.
- **«A fondo: N siguientes».** Investiga OSM y las webs del lote de 25 negocios visibles que aún no tienen resultado vigente. No repite los que ya están investigados.
- **Indicadores coherentes.**
  - Barra «Revisión digital oficial»: completos, parciales y sin guardar.
  - Insignia n/6 por negocio.
  - Cobertura y precisión plegadas.
  - Columna «Guardado en censo» en el CSV.
  - En el CSV, lo oficial prevalece sobre el borrador.

### Continuidad entre sesiones y dispositivos

- Lo oficial se guarda en el servidor en un solo paso, y cualquier dispositivo lo ve al recargar.
- Los borradores siguen siendo locales a propósito: no se escriben datos sin confirmar en el censo.
- Para pasar borradores de un dispositivo a otro está la copia de exportar e importar.

### Fuentes abiertas: propuestas sin implementar

| Fuente | Licencia | Interés | Estado |
|---|---|---|---|
| Overture Maps Places | CDLA-Permissive / ODbL | Ya integrada como instantánea local | En uso |
| OpenStreetMap (`website`, `contact:*`) | ODbL | Ya consultada en «A fondo» | En uso |
| Foursquare OS Places | Apache-2.0 | Web y redes de comercios | **Idea.** Cobertura en Medina sin verificar |
| Wikidata | CC0 | Solo cadenas y franquicias grandes | Idea, poco útil para el comercio local |

No se propone ningún tipo de scraping de Google, Instagram o Facebook: es frágil y contrario a sus condiciones de uso.

## 3. Integridad de datos

- **Mismo portal no es duplicado.** Corregida la regla de «Posible duplicado» en la oficina (`posibleDuplicado`).
  - Antes se marcaba en cuanto dos filas del mismo número estaban ambas ocupadas, aunque fueran negocios distintos.
  - Ahora solo se marca si el nombre se parece o si ambas filas son vacíos.
  - La importación ya conservaba todas las filas y dejaba la correspondencia pendiente de conciliar.
- **Local, negocio, ocupación y registro de origen.**
  - Las revisiones digitales se ligan al registro del Excel y a la identidad vigente.
  - El Excel original nunca se modifica (comprobado en las pruebas SQL).
- **Nada confirmado se sobrescribe sin una acción explícita.**
  - Guardar algo distinto de lo oficial devuelve un conflicto, `PT409`.
  - Solo la rectificación con motivo lo cambia.
- **Conflictos de versión.** Todas las RPC exigen `p_version_esperada`. Una versión antigua se rechaza.
- **Copias de seguridad.** Los scripts de aplicación crean una copia previa con `ulit_censo_crear_copia`.

## 4. Seguridad

| Área | Resultado |
|---|---|
| Autenticación y roles | Las RPC exigen pertenecer al espacio. Una persona externa recibe `42501` (probado). |
| RLS | El esquema `ulit_censo` está revocado para `anon`, `authenticated` y `service_role`. Solo se accede mediante RPC. |
| SECURITY DEFINER | Todas con `set search_path=''`. Las funciones internas nuevas no son ejecutables por `authenticated` (probado). |
| Validación de entrada | Solo enlaces HTTPS, sin IP, puerto, credenciales ni espacios. Se valida en el cliente y en el servidor. |
| SSRF (`api/radar-web.ts`) | Valida antes de conectar. Resuelve solo IPv4, fija la IP y bloquea rangos privados. Revalida las redirecciones. Límites de 300 KB y 4 s. |
| XSS | No hay `dangerouslySetInnerHTML`. Los enlaces externos se filtran con `urlPublicaSegura`. |
| Claves | `clienteSupabase` rechaza claves privilegiadas en el navegador. |
| **Exportaciones (corregido)** | El CSV general (`aCSV`) no neutralizaba las fórmulas. Ahora se antepone `'` a los valores que empiezan por `=`, `+`, `@` o `-` (salvo los números negativos). El CSV del Radar ya lo hacía. |
| **Dependencias (corregido)** | `react-router-dom` actualizado a 7.18.7 y `ws` a 8.23.1. `npm audit`: 0 vulnerabilidades. |

## 5. Rendimiento y arquitectura

- **Carga diferida por área** con `React.lazy`:
  - El JavaScript inicial pasa de **3.249 KB a 571 KB** (de 922 KB a 174 KB comprimido, un 81 % menos).
  - Los mapas (MapLibre, 1 MB) y Excel (ExcelJS, 0,9 MB) solo se descargan cuando se usan.
  - Verificado en Chromium: el acceso carga solo el núcleo y las 7 áreas se evalúan sin errores.
- **Pendiente (idea):**
  - `RadarDigitalIT1.tsx` tiene unas 1.000 líneas. Conviene separar la ficha, la bandeja y la cabecera en componentes, sin cambiar su comportamiento.
  - Medina está fijada en `ESPACIO_REVISION_2026`, en las RPC `*_2026` y en la campaña. Para otro municipio hay que parametrizar el espacio y la campaña, en las RPC y en el cliente; no hace falta reescribir.
  - Los avisos `INEFFECTIVE_DYNAMIC_IMPORT` de `xlsx/*` indican que el lector de Excel ya se importa de forma estática desde el dominio. Separarlo ahorraría algo más, pero es un cambio menor.

## 6. Pruebas ejecutadas

- `vitest`: **847 superadas**, 8 omitidas.
- `tsc` sin errores. `vite build` correcto.
- `FranquiciaIT1.test.tsx` falló una vez por tiempo con toda la suite en paralelo. Pasa aislada y en la repetición completa. Ya existía antes de estos cambios y no se ha ocultado ni desactivado.
- Cadena SQL 0010→0019 en PostgreSQL 16 desechable con datos sintéticos: superada.
- El script de aplicación de la 0019 funciona y rechaza una segunda ejecución.
- CI `ci-revision-general-sql.yml` ampliado con la 0019.

## 7. Riesgos y pendientes

1. **Aplicar la 0019 en Supabase real.** Requiere tu autorización expresa.
2. **Fusionar la PR #50.** La fusión puede disparar el despliegue automático en Vercel. Revisa antes la vista previa.
3. La rectificación y «Sí sin enlace» solo se pueden probar de punta a punta con la 0019 aplicada. Hoy están cubiertas por pruebas SQL y de interfaz sintéticas.
4. Los borradores siguen siendo locales a cada navegador. Si se quiere sincronizarlos entre dispositivos, hará falta una colección nueva y otra migración.

## 8. Cierre de versión (PR #50)

Sin funcionalidades nuevas. Sin migraciones aplicadas. Sin fusiones.

### Borradores antiguos sin huella de identidad

- `trabajoDe()` ya no aplica un borrador sin huella como si fuera del negocio actual. Sus decisiones se **conservan** en `porReconfirmar`:
  - No cuentan como decisión.
  - No se oficializan con Enter ni con «Guardar en censo».
  - Un «revisado» heredado vuelve a pendiente.
- La ficha muestra «Decisiones por reconfirmar» con el valor y el enlace de cada una. El botón «Reconfirmar para este negocio» las pasa a decisiones de este negocio, sin pisar las actuales.
- Cualquier otra acción sobre el negocio no las adopta en silencio: siguen guardadas aparte y ya quedan ligadas a la huella.
- En el CSV del Radar se exportan como «Por reconfirmar (Sí/No)», nunca como decisión vigente.

### Decisión retirada por rectificación

- Una decisión del borrador con fecha igual o anterior a la última rectificación oficial de ese campo se aparta en `porReconfirmar`.
- Esto cubre otro navegador, otro dispositivo o una copia importada. La decisión no reaparece, ni en pantalla ni en el guardado.
- Una decisión tomada después de la rectificación sí vale.
- Al reconfirmar, la fecha nueva siempre queda por delante de la rectificación, aunque el reloj del equipo vaya atrasado.

### «Guardar en censo y siguiente»

Con el censo real ya no avanza si quedan decisiones sin guardar oficialmente: sin permiso del servidor, «sí sin enlace» antes de la 0019 o decisiones por reconfirmar. Guarda lo que pueda, explica el motivo y se queda en el negocio. Hay tres acciones distintas:

| Acción | Qué hace |
|---|---|
| **Guardar en censo y siguiente** (Enter) | Guarda en el censo oficial. Solo avanza si el servidor lo confirma y no queda nada sin guardar. |
| **Revisar en local y siguiente** | Marca el negocio como revisado solo en este navegador. No guarda nada en el censo. |
| **Omitir** | Pasa al siguiente sin cambiar nada. El negocio sigue pendiente. |

### Prueba de franquicias inestable

- **Causa:** una carrera real con la cola de guardado.
  - Al rechazar con Supr, el negocio pasa al paso 2 antes de que el servidor confirme.
  - Mientras está «Por guardar en el servidor», sus botones están desactivados y Supr se ignora, lo cual es correcto.
  - Con la suite en paralelo, la prueba pulsaba Supr antes de esa confirmación.
- **Arreglo:** sin ampliar tiempos de espera. La prueba retiene la confirmación del servidor y comprueba las dos fases de forma determinista: primero que se ignora mientras está en cola, después que funciona tras la confirmación.

### Exportación oficial

- Los campos digitales pendientes se exportan como «Pendiente de comprobar» y los locales vacíos como «No aplica». Antes quedaba una celda vacía, ambigua.
- Probado con datos sintéticos:
  - «Sí (sin enlace)».
  - Búsqueda de Maps confirmada.
  - Valor rectificado: se exporta el vigente y el anterior no aparece.
  - Decisión retirada: vuelve a pendiente, conserva el valor del Excel y no se convierte en «No».
  - Campos nunca revisados.
  - El CSV neutraliza fórmulas.
- El rastro de rectificaciones (anterior, motivo, quién y cuándo) está en el censo y en el historial inmutable. **No** se exporta como columna, para no añadir funcionalidad en este cierre.

### Pila de PR #46–#50 para la integración

- Estado actual:
  - La pila es lineal: `main` ← #46 ← #47 ← #48 ← #49 ← #50.
  - Cada rama contiene la anterior y `main` no tiene commits nuevos.
  - GitHub las marca todas como fusionables y sin conflictos.
- Solo #46 apunta a `main`: es la única con CI automático de aplicación completa, y está en verde. La comprobación equivalente (tsc, todas las pruebas y build) se ha ejecutado en local sobre la cabeza de #50.
- **Integración recomendada:** cambia la base de #50 a `main` y fusiónala una sola vez. Así habrá un único despliegue automático en Vercel. Después, cierra #46–#49 como incluidas.
  - **Alternativa:** fusiona en cascada de #50 a #46. Solo el último paso, #46 en `main`, despliega.
- Antes de fusionar:
  - Revisa la vista previa.
  - Decide si aplicar la 0019. No es necesaria para fusionar: la app funciona con la 0018.
