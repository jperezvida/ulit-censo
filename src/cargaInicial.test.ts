// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

/** Archivos que se descargan junto a uno dado: solo importaciones estáticas (no `import type` ni `import()`). */
function conjunto(entrada: string): Map<string, string> {
  const desde = new Map<string, string>([[resolve(entrada), '']]);
  for (const archivo of desde.keys()) {
    if (!/\.tsx?$/.test(archivo)) continue;
    for (const [, ruta] of readFileSync(archivo, 'utf8').matchAll(/^(?:import|export)\s(?!type\s)(?:[^'";]*?\sfrom\s)?['"]([^'"]+)['"]/gm)) {
      const base = resolve(dirname(archivo), ruta);
      const destino = ruta.startsWith('.') ? [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, base].find((p) => existsSync(p))! : ruta;
      if (!desde.has(destino)) desde.set(destino, archivo);
    }
  }
  return desde;
}

describe('Carga inicial', () => {
  it('la librería de Excel (casi 1 MB) no se descarga al entrar ni al abrir un área, solo al usarla', () => {
    const areas = [...readFileSync('src/App.tsx', 'utf8').matchAll(/import\('(\.\/workspaces\/[^']+)'\)/g)].map((m) => `src/${m[1].slice(2)}.tsx`);
    expect(areas.length).toBeGreaterThan(5);
    for (const entrada of ['src/main.tsx', ...areas]) {
      const cargados = conjunto(entrada);
      expect(cargados.size, entrada).toBeGreaterThan(3);
      expect(cargados.get('exceljs') ?? null, `${entrada} arrastra ExcelJS`).toBeNull();
    }
  });
});
