import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const DIR = 'docs/persistencia/sql/';
const CASOS = [
  { n: '0018', mig: '20261130_0018_revision_digital_registros_2026.sql', script: 'operaciones-0018-aplicar-verificado.sql' },
  { n: '0019', mig: '20261203_0019_revision_digital_v2_2026.sql', script: 'operaciones-0019-aplicar-verificado.sql' },
];

describe.each(CASOS)('Aplicación verificada de la migración $n', ({ mig: archivo, script: archivoScript }) => {
  const mig = readFileSync(DIR + archivo, 'utf8').trimEnd().split('\n');
  const script = readFileSync(DIR + archivoScript, 'utf8');

  it('incluye literalmente el cuerpo de la migración dentro de una única transacción', () => {
    const cuerpo = mig.slice(mig.indexOf('begin;') + 1, mig.lastIndexOf('commit;')).join('\n');
    expect(cuerpo.length).toBeGreaterThan(1000);
    expect(script).toContain(cuerpo);
    expect(script.match(/^begin;$/gm)).toHaveLength(1);
    expect(script.match(/^commit;$/gm)).toHaveLength(1);
  });

  it('copia previa verificada, huella de datos y comprobaciones de permisos y escritura cerrada', () => {
    const [antes, despues] = script.split(/-- 4 · Migración 00\d\d/);
    expect(antes).toMatch(/ulit_censo_crear_copia\('real-medina-del-campo-2026'/);
    expect(antes).toMatch(/c\.sha256<>pg_catalog\.encode\(pg_catalog\.sha256/);
    expect(antes).toMatch(/ya estaba instalada/);
    expect(despues).toMatch(/la migración alteró datos existentes/);
    expect(despues).toMatch(/has_function_privilege\('anon'/);
    expect(despues).toMatch(/la escritura general quedó abierta/);
    // Nunca guarda decisiones: solo consulta el estado de la RPC.
    expect(script).not.toMatch(/revision_digital_2026\([^)]*'guardar'/);
    expect(script).not.toMatch(/ulit_censo_rectificar_digital_2026\('real/);
  });
});
