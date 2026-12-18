/**
 * Plan de «locales propios de 2026» sobre una INSTANTÁNEA de lectura del espacio real.
 *
 *   npx tsx scripts/locales2026-plan.ts <entidades.json> <carpeta-salida>
 *
 * - No se conecta a nada ni escribe en el servidor: lee un JSON `{ coleccion: { id: valor } }` y deja en la
 *   carpeta de salida `resumen.json` (cifras y motivos) y `cambios.json` (las entidades exactas a guardar).
 * - Las salidas contienen datos reales: la carpeta debe estar FUERA del repositorio y no subirse nunca.
 * - La aplicación real la hace `docs/persistencia/sql/operaciones-locales2026-aplicar.sql` con control de
 *   versión, copia previa e historial, solo con autorización expresa.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { diferencia, reconstruir } from '../src/store/almacenSupabase';
import { conciliarCalles2026, localesPropios2026, MOTIVO_OMISION_TXT } from '../src/domain/locales2026';

const CAMPANA = 'real-camp-medina-2026-censo-medina-del-campo-2026';
const PERSONA = 'real-p-jaime';
const AHORA = process.env.AHORA ?? new Date().toISOString();
const FUENTE = 'Censo 2026 independiente de 2025; correspondencia de calle confirmada por el responsable con Google Maps (17-12-2026)';

/** Correspondencias confirmadas por el responsable (denominación literal del Excel → calle del callejero). */
export const CORRESPONDENCIAS: { denominacion: string; calleId: string }[] = [
  { denominacion: 'CALLE DE LAS FAROLAS ANTIGUA ANGEL MOLINA', calleId: 'real-c-calle-farolas-calle' },
  { denominacion: 'CALLE RONDA DE GRACIA', calleId: 'real-c-ronda-gracia-ronda' },
  { denominacion: 'CALLE CARRERA', calleId: 'real-c-calle-carreras-calle' },
  { denominacion: 'CALLE RONDA DE LAS FLORES', calleId: 'real-c-ronda-flores-ronda' },
  { denominacion: 'CALLE RONDA DE SANTA DE ANA', calleId: 'real-c-ronda-santa-ana-ronda' },
  { denominacion: 'PLAZA MARQUES DE ENSENADA', calleId: 'real-c-plaza-marques-de-la-ensenada-plaza' },
  { denominacion: 'PLAZUELA DE DON FEDERICO VELASCO', calleId: 'real-c-plaza-federico-velasco-plaza' },
  { denominacion: 'CALLE ALBAR FAÑEZ MINAYA', calleId: 'real-c-calle-alvar-fanez-calle' },
  { denominacion: 'CALLE BARRIONUEVO ANTIGUA', calleId: 'real-c-calle-carlos-velasco-calle' },
  { denominacion: 'CALLE DE ALFONSO DE QUINTANILLA', calleId: 'real-c-calle-alfonso-quintanilla-calle' },
  { denominacion: 'CALLE RODRIGO DUEÑAS', calleId: 'real-c-calle-rodrigo-de-duenas-calle' },
  { denominacion: 'CALLE COLONIA VERSALLES', calleId: 'real-c-calle-colonia-de-versalles-calle' },
  { denominacion: 'CALLE RAFAEL VELASCO (ESQ.V CENTENARIO)', calleId: 'real-c-calle-rafael-velasco-martinez-calle' },
  { denominacion: 'CALLE ANTONIO VILLEGAS', calleId: 'real-c-calle-antonio-de-villegas-calle' },
];

const [entrada, salida] = process.argv.slice(2);
if (!entrada || !salida) throw new Error('Uso: npx tsx scripts/locales2026-plan.ts <entidades.json> <carpeta-salida>');
if (resolve(salida).startsWith(resolve(process.cwd()))) throw new Error('La carpeta de salida debe estar fuera del repositorio (contiene datos reales).');
const db0 = reconstruir(JSON.parse(readFileSync(entrada, 'utf8')));
if (!db0) throw new Error('Instantánea sin raíz.');
const firma = { porId: PERSONA, ahora: AHORA, fuente: FUENTE };
const calles = conciliarCalles2026(db0, CAMPANA, CORRESPONDENCIAS, firma);
const locales = localesPropios2026(calles.db, CAMPANA, firma);
const cambios = diferencia(db0, locales.db);
const porCol: Record<string, number> = {};
for (const c of cambios) porCol[c.c] = (porCol[c.c] ?? 0) + 1;
const codigo = (registroId: string) => db0.itinerarios[db0.registros[registroId]?.itinerarioId ?? '']?.codigo ?? '?';
const contar = <T,>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((a, x) => ((a[k(x)] = (a[k(x)] ?? 0) + 1), a), {});
const resumen = {
  ahora: AHORA,
  calles: { alias: calles.aliasCreados.length, observacionesNuevas: calles.observaciones.length, porDenominacion: calles.porDenominacion },
  localesCreados: contar(locales.creados, (x) => codigo(x.registroId)),
  omitidas: contar(locales.omitidas, (x) => `${codigo(x.registroId)} · ${MOTIVO_OMISION_TXT[x.motivo]}`),
  cambiosPorColeccion: porCol,
  totalCambios: cambios.length,
};
writeFileSync(resolve(salida, 'resumen.json'), JSON.stringify(resumen, null, 2));
writeFileSync(resolve(salida, 'cambios.json'), JSON.stringify(cambios));
console.log(JSON.stringify(resumen, null, 2));
