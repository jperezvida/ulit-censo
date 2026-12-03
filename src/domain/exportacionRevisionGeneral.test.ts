import ExcelJS from 'exceljs';
import { generarXlsxRevisionGeneral } from './exportacionRevisionXlsx';
import { describe, expect, it } from 'vitest';
import { baseVacia } from './db';
import type { BaseDatos } from './db';
import { COLUMNAS_REVISION_GENERAL_2026, csvRevisionGeneral, exportarRevisionGeneral } from './exportacionRevisionGeneral';
import { PERFIL_ITINERARIO_28 } from './xlsx/perfilesImportacion';

function escenario(): BaseDatos {
  const db = baseVacia();
  db.campanas.c25 = { id: 'c25', municipioId: 'medina', anio: 2025, nombre: 'Histórico 2025',
    tipo: 'historico-importado', periodo: { inicio: '2025-01-01' }, ambitoCalleIds: [], ampliacionCalleIds: [],
    estados: { planificacion: 'pendiente', campo: 'pendiente', revision: 'pendiente', validacion: 'pendiente' },
    procedencia: 'importado' };
  db.campanas.c26 = { ...db.campanas.c25, id: 'c26', anio: 2026, nombre: 'Censo 2026', tipo: 'actualizacion' };
  db.itinerarios.it1 = { id: 'it1', campanaId: 'c26', codigo: 'IT1', nombre: 'Itinerario 1',
    color: '#123', origen: 'excel', tramos: [], asignadosIds: [], creado: '2026-11-10' };
  db.itinerarios.it2 = { ...db.itinerarios.it1, id: 'it2', codigo: 'IT2' };
  db.importaciones.i1 = { id: 'i1', campanaId: 'c26', municipioId: 'medina', archivo: 'IT1.xlsx',
    tipo: 'C-excel-itinerario', fecha: '2026-11-10', filas: 2,
    huella: 'abc', estado: 'confirmada', resumen: {}, procedencia: 'importado' };
  db.importaciones.i2 = { ...db.importaciones.i1, id: 'i2', archivo: 'IT2.xlsx' };
  db.importaciones.h = { ...db.importaciones.i1, id: 'h', campanaId: 'c25', archivo: '2025.xlsx' };
  db.importaciones.preparacion = { ...db.importaciones.i1, id: 'preparacion', estado: 'preparacion' };
  db.registros.r1 = { id: 'r1', fila: 2, importacionId: 'i1', itinerarioId: 'it1',
    datos: { 'Dirección': 'Calle Mayor', Num: '9', 'Local Vacío': '1',
      'Nombre del negocio': 'Antiguo', 'Long fachada': '3,5', Instagram: '1', Actividad: 'Bar' } };
  db.registros.r2 = { id: 'r2', fila: 3, importacionId: 'i2', itinerarioId: 'it2',
    datos: { 'Dirección': 'Calle Mayor', Num: '9', 'Local Vacío': '0',
      'Nombre del negocio': 'Panadería', 'Long fachada': '', Instagram: '0' } };
  db.registros.h = { id: 'h', fila: 2, importacionId: 'h', datos: { 'Local Vacío': '1' } };
  db.registros.pre = { id: 'pre', fila: 3, importacionId: 'preparacion', datos: { 'Local Vacío': '1' } };
  db.correccionesRegistros = { r1: { id: 'r1', registroId: 'r1', campanaId: 'c26',
    valores: { nombre: '', instagram: '', actividad: '' }, fecha: '2026-11-10T20:00:00Z',
    porId: 'responsable', motivo: 'Cierre confirmado en visita', historial: [] } };
  return db;
}

describe('Exportación 2026 · datos efectivos de revisión', () => {
  it('exporta exactamente las filas confirmadas de 2026, con metadatos y sin perder originales', () => {
    const db = escenario();
    const original = structuredClone(db.registros.r1);
    const salida = exportarRevisionGeneral(db, 'c26');
    expect(salida.resumen).toMatchObject({ filas: 2, vacios: 1, ocupados: 1, desconocidos: 0,
      conIncidencias: 0, conCorreccion: 1 });
    expect(salida.filas).toHaveLength(2);
    expect(salida.filas[0]['Nombre del negocio']).toBe('');
    expect(salida.filas[0].Instagram).toBe('');
    expect(salida.filas[0].Actividad).toBe('');
    expect(salida.filas[0]['Local Vacío']).toBe('1');
    expect(salida.filas[0]['ULIT · Campos corregidos']).toContain('Nombre del negocio');
    expect(salida.columnas).not.toContain('ULIT · Valores originales corregidos');
    expect(JSON.stringify(salida.filas[0])).not.toContain('Antiguo');
    expect(salida.filas[0]['ULIT · Motivo corrección']).toBe('Cierre confirmado en visita');
    expect(salida.filas[1]['Nombre del negocio']).toBe('Panadería');
    expect(salida.filas[1]['ULIT · Fila del Excel']).toBe('3');
    expect(db.registros.r1).toEqual(original);
  });

  it('distingue filas de itinerario y no elimina dos comercios por compartir dirección y número', () => {
    const db = escenario();
    expect(exportarRevisionGeneral(db, 'c26','it1').resumen.filas).toBe(1);
    expect(exportarRevisionGeneral(db, 'c26','it2').resumen.filas).toBe(1);
    expect(exportarRevisionGeneral(db, 'c26','desconocido').resumen.filas).toBe(0);
    expect(exportarRevisionGeneral(db, 'c25').resumen.filas).toBe(0);
  });

  it('incluye las 28 cabeceras reales del itinerario más trazabilidad', () => {
    expect(COLUMNAS_REVISION_GENERAL_2026.length).toBe(51);
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('ULIT · Revisión digital');
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('ULIT · Venta online confirmada');
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('ULIT · Revisión franquicia');
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('ULIT · Fecha revisión franquicia');
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('Local Vacío');
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('Google My Bussines');
    expect(COLUMNAS_REVISION_GENERAL_2026).toContain('ULIT · Registro origen');
  });

  it('el nombre LV se deja vacío al exportar un local vacío, sin alterar el Excel original', () => {
    const db = escenario();
    db.correccionesRegistros = {};
    db.registros.r1.datos['Nombre del negocio'] = 'LV';
    const salida = exportarRevisionGeneral(db, 'c26');
    expect(salida.filas[0]['Nombre del negocio']).toBe('');
    expect(db.registros.r1.datos['Nombre del negocio']).toBe('LV');
  });

  it('exporta la categoría nueva del negocio ocupado y deja el Excel original intacto', () => {
    const db=escenario();
    db.revisionesCategoriaRegistros = {
      r2:{id:'r2',registroId:'r2',campanaId:'c26',estado:'corregida',
        valores:{grupoActividad:'Comercio',grupoComercio:'Alimentación',
          subgrupo:'Carnes',actividad:'Carnicería',descripcionActividad:''},
        porId:'responsable',fecha:'2026-11-16T12:00:00Z'},
    };
    const antiguo=structuredClone(db.registros.r2);
    const salida=exportarRevisionGeneral(db,'c26','it2');
    expect(salida.filas).toHaveLength(1);
    expect(salida.filas[0].Actividad).toBe('Carnicería');
    expect(salida.filas[0]['GrActividad']).toBe('Comercio');
    expect(salida.filas[0]['ULIT · Revisión categoría']).toBe('Corregida');
    expect(db.registros.r2).toEqual(antiguo);
  });

  it('CSV español escapa separador, comillas y fórmulas inyectadas por valores del Excel', () => {
    const db = escenario();
    db.registros.r2.datos['Nombre del negocio'] = '=HYPERLINK("http://example.invalid";"abrir")';
    const csv = csvRevisionGeneral(exportarRevisionGeneral(db, 'c26'));
    expect(csv.startsWith('\ufeff')).toBe(true);
    expect(csv).toContain(';');
    expect(csv).toContain(`"'=HYPERLINK(""http://example.invalid"";""abrir"")"`);
    expect(csv.split('\r\n')).toHaveLength(3);
  });

  it('marca los avisos pendientes aunque exista una corrección parcial', () => {
    const db = escenario();
    db.correccionesRegistros!.r1.valores = { nombre: '' };
    const salida = exportarRevisionGeneral(db, 'c26');
    expect(salida.resumen.conIncidencias).toBe(1);
    expect(salida.filas[0]['ULIT · Incidencias pendientes']).toContain('presencia digital');
  });
});

describe('Exportación 2026 · actividad específica en texto libre', () => {
  it('«Organismos Oficiales» + «Oficina de empleo» se guarda en descripcionActividad y sale en el Excel', async () => {
    const { categoriasDelCatalogo, OPCIONES_CATEGORIAS_2026, claveCategoria2026 } = await import('./revisionCategoriaIT1');
    const { PERFIL_ITINERARIO_28 } = await import('./xlsx/perfilesImportacion');
    const { diagnosticarClasificacion } = await import('./xlsx/clasificacionHistorica');
    const op = OPCIONES_CATEGORIAS_2026.find((o) => o.etiqueta.endsWith('Organismos Oficiales'))!;
    expect(op.requiereDescripcion).toBe(false);
    const valores = categoriasDelCatalogo(op.id, 'Oficina de empleo');
    expect(valores).toEqual({ grupoActividad: 'Servicios', grupoComercio: '', subgrupo: 'Organismos Oficiales',
      actividad: '', descripcionActividad: 'Oficina de empleo' });
    // Coherente con el catálogo oficial sin ampliarlo: la actividad libre no se convierte en actividad del catálogo.
    expect(claveCategoria2026(valores)).toBe(op.id);
    expect(diagnosticarClasificacion({ grupo: valores.grupoActividad, subgrupo: valores.subgrupo,
      descripcion: valores.descripcionActividad }).fueraDeLista).toEqual([]);
    const db = escenario();
    db.revisionesCategoriaRegistros = { r2: { id: 'r2', registroId: 'r2', campanaId: 'c26', estado: 'corregida',
      valores, porId: 'responsable', fecha: '2026-11-25T10:00:00Z' } };
    const fila = exportarRevisionGeneral(db, 'c26', 'it2').filas[0];
    const cab = (clave: string) => PERFIL_ITINERARIO_28.columnas.find((c) => c.clave === clave)!.cabecera;
    expect(fila[cab('grupoActividad')]).toBe('Servicios');
    expect(fila[cab('grupoComercio')]).toBe('');
    expect(fila[cab('subgrupo')]).toBe('Organismos Oficiales');
    expect(fila[cab('actividad')]).toBe('');
    expect(fila[cab('descripcionActividad')]).toBe('Oficina de empleo');
    expect(fila['ULIT · Revisión categoría']).toBe('Corregida');
  });

  it('revisión digital: exporta solo lo confirmado; lo pendiente conserva el Excel y no pisa franquicia ni categoría', () => {
    const db = escenario();
    const cab = (clave: string) => PERFIL_ITINERARIO_28.columnas.find((c) => c.clave === clave)!.cabecera;
    db.registros.r2.datos[cab('facebook')] = '1';
    db.registros.r2.datos[cab('web')] = '0';
    db.revisionesFranquiciaRegistros = { r2: { id:'r2', registroId:'r2', campanaId:'c26', estado:'corregida',
      respuesta:'si', porId:'responsable', fecha:'2026-11-25T10:00:00Z' } as never };
    db.revisionesCategoriaRegistros = { r2: { id:'r2', registroId:'r2', campanaId:'c26', estado:'corregida',
      valores:{ grupoActividad:'Comercio', grupoComercio:'Alimentación', subgrupo:'Pan y Lácteos', actividad:'Panadería', descripcionActividad:'' },
      porId:'responsable', fecha:'2026-11-16T12:00:00Z' } };
    db.revisionesDigitalRegistros = { r2: { id:'r2', registroId:'r2', campanaId:'c26',
      identidad:{ nombre:'Panadería', direccion:'Calle Mayor', numero:'9' },
      decisiones:{ web:{ valor:'si', url:'https://panaderia-ficticia.es/' }, instagram:{ valor:'no' } },
      porId:'responsable', fecha:'2026-11-30T10:00:00Z' } };
    const original = structuredClone(db.registros.r2);
    const f = exportarRevisionGeneral(db, 'c26', 'it2').filas[0];
    expect(f[cab('web')]).toBe('1');
    expect(f['ULIT · Web confirmada']).toBe('https://panaderia-ficticia.es/');
    expect(f[cab('instagram')]).toBe('0');
    expect(f['ULIT · Instagram confirmado']).toBe('No tiene');
    // Pendientes: el valor del Excel se mantiene y nunca se convierte en «No».
    expect(f[cab('facebook')]).toBe('1');
    expect(f['ULIT · Facebook confirmado']).toBe('Pendiente de comprobar');
    expect(f['ULIT · Revisión digital']).toBe('Incompleta · 2 de 6 resueltos');
    expect(f[cab('franquicia')]).toBe('1');
    expect(f[cab('actividad')]).toBe('Panadería');
    expect(db.registros.r2).toEqual(original);
    // Si cambia el ocupante (otra identidad), la revisión anterior no se aplica.
    db.revisionesDigitalRegistros.r2.identidad.numero = '10';
    const g = exportarRevisionGeneral(db, 'c26', 'it2').filas[0];
    expect(g[cab('web')]).toBe('0');
    expect(g['ULIT · Revisión digital']).toBe('Incompleta · 0 de 6 resueltos');
  });

  it('exporta las métricas en las columnas originales y documenta su procedencia en el XLSX', async () => {
    const db = escenario();
    const cab = (clave: string) => PERFIL_ITINERARIO_28.columnas.find(c => c.clave === clave)!.cabecera;
    const traza = 'ULIT · Métricas digitales y procedencia';
    for (const id of ['r1', 'r2']) Object.assign(db.registros[id].datos, {
      [cab('numResenas')]: '21', [cab('respondeResenas')]: '1', [cab('seguidoresInstagram')]: '45',
      [cab('seguidoresFacebook')]: '9', [cab('numRedes')]: '3',
    });
    db.revisionesDigitalRegistros = { r2: { id: 'r2', registroId: 'r2', campanaId: 'c26',
      identidad: { nombre: 'Panadería', direccion: 'Calle Mayor', numero: '9' },
      decisiones: { googleBusiness: { valor: 'si' }, numResenas: { valor: 0 },
        instagram: { valor: 'si' }, seguidoresInstagram: { valor: 42900, aproximado: true },
        facebook: { valor: 'si' }, seguidoresFacebook: { valor: 'sin-info' },
        twitter: { valor: 'no' }, web: { valor: 'no' }, ventaOnline: { valor: 'no' } },
      porId: 'responsable', fecha: '2026-12-03T10:00:00Z' } };
    const exportacion = exportarRevisionGeneral(db, 'c26');
    const f = exportacion.filas.find(x => x['ULIT · Registro origen'] === 'r2')!;
    const vacio = exportacion.filas.find(x => x['ULIT · Registro origen'] === 'r1')!;
    expect(f[cab('numResenas')]).toBe('0');
    expect(f[cab('respondeResenas')]).toBe('');
    expect(f[cab('seguidoresInstagram')]).toBe('42900');
    expect(f[cab('seguidoresFacebook')]).toBe('');
    expect(f[cab('numRedes')]).toBe('2');
    expect(f[traza]).toContain('confirmado (aproximado) (Excel: 45)');
    expect(f[traza]).toContain('sin información (Excel: 9)');
    expect(vacio[cab('numResenas')]).toBe('');
    expect(vacio[cab('numRedes')]).toBe('');
    expect(exportacion.resumen).toMatchObject({ digitalCompleta: 1, redesCalculadas: 1 });

    const wb = new ExcelJS.Workbook();
    const bytes = await generarXlsxRevisionGeneral(exportacion);
    await wb.xlsx.load(bytes.slice().buffer as ArrayBuffer);
    const hoja = wb.getWorksheet('Datos 2026')!;
    const fila = exportacion.filas.indexOf(f) + 2;
    expect(hoja.columnCount).toBe(28);
    expect(hoja.getCell(fila, PERFIL_ITINERARIO_28.columnas.findIndex(c => c.clave === 'numRedes') + 1).value).toBe('2');
    expect(wb.getWorksheet('Origen y correcciones')!.getRow(fila).values).toContain(f[traza]);

    delete db.revisionesDigitalRegistros.r2.decisiones.seguidoresInstagram;
    const pendiente = exportarRevisionGeneral(db, 'c26', 'it2');
    expect(pendiente.filas[0][cab('seguidoresInstagram')]).toBe('');
    expect(pendiente.filas[0]['ULIT · Revisión digital']).toBe('Incompleta · 8 de 9 resueltos');
    expect(pendiente.resumen.digitalCompleta).toBe(0);
    delete db.revisionesDigitalRegistros.r2.decisiones.twitter;
    expect(exportarRevisionGeneral(db, 'c26', 'it2').filas[0][cab('numRedes')]).toBe('');
    db.revisionesDigitalRegistros.r2.identidad.nombre = 'Ocupante anterior';
    const nueva = exportarRevisionGeneral(db, 'c26', 'it2').filas[0];
    expect(nueva[cab('numResenas')]).toBe('');
    expect(nueva[traza]).toContain('(Excel: 21)');
    expect(db.registros.r2.datos[cab('numResenas')]).toBe('21');
    expect(nueva[traza]).toContain('histórico, pendiente');
    expect(nueva[traza]).not.toContain('aproximado');
  });

  it('revisión digital oficial: «sí sin enlace», búsqueda de Maps, rectificación, retirada y pendientes', () => {
    const db = escenario();
    const cab = (clave: string) => PERFIL_ITINERARIO_28.columnas.find((c) => c.clave === clave)!.cabecera;
    Object.assign(db.registros.r2.datos, { [cab('web')]: '0', [cab('facebook')]: '1', [cab('twitter')]: '1', [cab('googleBusiness')]: '0' });
    const maps = 'https://www.google.com/maps/search/?api=1&query=Panader%C3%ADa%20Calle%20Mayor%209';
    db.revisionesDigitalRegistros = { r2: { id: 'r2', registroId: 'r2', campanaId: 'c26',
      identidad: { nombre: 'Panadería', direccion: 'Calle Mayor', numero: '9' },
      decisiones: {
        instagram: { valor: 'si' },                                  // sí sin enlace
        googleBusiness: { valor: 'si', url: maps, tipo: 'busqueda' }, // búsqueda confirmada
        web: { valor: 'no' },                                        // rectificada: era Sí con enlace
      },
      rectificaciones: [
        { campo: 'web', anterior: { valor: 'si', url: 'https://otra-ficticia.es/' }, nueva: { valor: 'no' }, motivo: 'Homónimo', porId: 'responsable', fecha: '2026-12-02T10:00:00Z' },
        { campo: 'facebook', anterior: { valor: 'no' }, nueva: null, motivo: 'Marcado por error', porId: 'responsable', fecha: '2026-12-02T11:00:00Z' },
      ],
      porId: 'responsable', fecha: '2026-12-02T11:00:00Z' } };
    const salida = exportarRevisionGeneral(db, 'c26');
    const f = salida.filas.find((x) => x['ULIT · Registro origen'] === 'r2')!;
    expect(f['ULIT · Instagram confirmado']).toBe('Sí (sin enlace)');
    expect(f[cab('instagram')]).toBe('1');
    expect(f['ULIT · Ficha Google confirmada']).toBe(`Sí · búsqueda en Maps confirmada: ${maps}`);
    expect(f[cab('googleBusiness')]).toBe('1');
    // Rectificada: se exporta el valor vigente, no el anterior.
    expect(f['ULIT · Web confirmada']).toBe('No tiene');
    expect(f[cab('web')]).toBe('0');
    expect(JSON.stringify(f)).not.toContain('otra-ficticia.es');
    // Retirada: vuelve a pendiente; conserva el Excel y nunca se convierte en «No».
    expect(f['ULIT · Facebook confirmado']).toBe('Pendiente de comprobar');
    expect(f[cab('facebook')]).toBe('1');
    // Nunca revisada: pendiente, con el Excel intacto.
    expect(f['ULIT · X confirmado']).toBe('Pendiente de comprobar');
    expect(f[cab('twitter')]).toBe('1');
    expect(f['ULIT · Revisión digital']).toBe('Incompleta · 3 de 9 resueltos');
    expect(f['ULIT · Campos corregidos']).toContain(cab('instagram'));
    // Local vacío: no aplica (distinto de pendiente).
    const vacio = salida.filas.find((x) => x['ULIT · Registro origen'] === 'r1')!;
    expect(vacio['ULIT · Web confirmada']).toBe('No aplica');
    // El CSV mantiene las búsquedas como texto, sin convertirlas en fórmula.
    expect(csvRevisionGeneral(salida)).toContain(`Sí · búsqueda en Maps confirmada: ${maps}`);
  });
});
