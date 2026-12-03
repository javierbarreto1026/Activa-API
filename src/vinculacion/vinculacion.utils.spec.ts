import {
  calcularExpiracion,
  calcularProgreso,
  claveRequisito,
  construirEnlace,
  esTipoRequisito,
  estadoEfectivo,
  FORMATO_TOKEN,
  generarToken,
  motivoNoVigente,
  nombreArchivoExpediente,
  nombreLegibleArchivo,
  nombreParaArchivo,
  origenValido,
  REQUISITOS_VINCULACION,
  requisitosPublicos,
  requisitosVacios,
  sanearSegmentoClave,
} from './vinculacion.utils';

const cargado = (nombre: string) => ({
  cargado: true,
  keyB2: `Recursos Humanos/Vinculaciones/x/${nombre}`,
  nombreArchivo: nombre,
  fechaCarga: new Date(2026, 0, 1),
  ruta: `https://s3.us-east-005.backblazeb2.com/bucket/${nombre}`,
});

describe('reglas de vinculación', () => {
  it('solo acepta los 5 requisitos obligatorios', () => {
    expect(esTipoRequisito('cedula')).toBe(true);
    expect(esTipoRequisito('selfieValidacion')).toBe(true);
    expect(esTipoRequisito('pasaporte')).toBe(false);
    expect(esTipoRequisito('__proto__')).toBe(false);
  });

  it('calcula el progreso de 0 % a 100 %', () => {
    const vacios = requisitosVacios();
    expect(calcularProgreso(vacios)).toBe(0);
    expect(
      calcularProgreso({ ...vacios, cedula: cargado('a.pdf'), hojaVida: cargado('b.pdf') }),
    ).toBe(40);
    expect(
      calcularProgreso({
        cedula: cargado('a.pdf'),
        hojaVida: cargado('b.pdf'),
        soportesAcademicos: cargado('c.pdf'),
        certificacionBancaria: cargado('d.pdf'),
        selfieValidacion: cargado('e.jpg'),
      }),
    ).toBe(100);
  });

  it('el checklist público no expone claves de B2 ni rutas', () => {
    const publicos = requisitosPublicos({ ...requisitosVacios(), cedula: cargado('cedula.pdf') });
    expect(publicos.cedula).toEqual({
      etiqueta: 'Cédula de ciudadanía',
      cargado: true,
      nombreArchivo: 'cedula.pdf',
      fechaCarga: new Date(2026, 0, 1),
    });
    expect(publicos.hojaVida.cargado).toBe(false);
    expect(JSON.stringify(publicos)).not.toContain('backblazeb2');
    expect(JSON.stringify(publicos)).not.toContain('Vinculaciones');
  });

  it('una solicitud vencida se considera EXPIRADO; una completada nunca expira', () => {
    const ahora = new Date(2026, 5, 10);
    const vencida = { estado: 'EN_PROGRESO' as const, fechaExpiracion: new Date(2026, 5, 9) };
    const vigente = { estado: 'PENDIENTE' as const, fechaExpiracion: new Date(2026, 5, 11) };
    const completada = { estado: 'COMPLETADO' as const, fechaExpiracion: new Date(2026, 5, 9) };

    expect(estadoEfectivo(vencida, ahora)).toBe('EXPIRADO');
    expect(motivoNoVigente(vencida, ahora)).toBe('TOKEN_EXPIRADO');
    expect(estadoEfectivo(vigente, ahora)).toBe('PENDIENTE');
    expect(motivoNoVigente(vigente, ahora)).toBeNull();
    expect(motivoNoVigente(completada, ahora)).toBe('VINCULACION_COMPLETADA');
  });

  it('la expiración por defecto es N días después', () => {
    const desde = new Date(2026, 0, 1, 8, 0, 0);
    expect(calcularExpiracion(7, desde).getTime() - desde.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it('genera tokens de 64 caracteres hexadecimales y distintos', () => {
    const a = generarToken();
    expect(a).toMatch(FORMATO_TOKEN);
    expect(a).not.toBe(generarToken());
  });

  it('organiza las claves en B2 por candidato', () => {
    expect(claveRequisito('1020304050', 'Juan Pérez', 'cedula', '.PDF', 1700000000000)).toBe(
      'Recursos Humanos/Vinculaciones/1020304050 - Juan Pérez/cedula_1700000000000.pdf',
    );
  });

  it('guarda la foto tipo carné como fotoCarne_<timestamp>', () => {
    expect(claveRequisito('1020304050', 'Juan Pérez', 'selfieValidacion', 'jpg', 1)).toBe(
      'Recursos Humanos/Vinculaciones/1020304050 - Juan Pérez/fotoCarne_1.jpg',
    );
  });

  it('el nombre del candidato no puede crear subcarpetas ni escapar de la ruta', () => {
    const clave = claveRequisito('123', '../../otra/carpeta', 'hojaVida', 'pdf', 1);
    expect(clave.startsWith('Recursos Humanos/Vinculaciones/')).toBe(true);
    expect(clave.split('/')).toHaveLength(4);
    expect(sanearSegmentoClave('..')).toBe('sin-nombre');
    expect(sanearSegmentoClave('   ')).toBe('sin-nombre');
    expect(sanearSegmentoClave('a\u0000b/c')).toBe('ab c');
  });

  it('el nombre visible del expediente es legible: "{Tipo} - {Nombre}.{ext}"', () => {
    const nombre = 'Felipe Martinez';
    expect(nombreArchivoExpediente('selfieValidacion', nombre, '.jpg')).toBe(
      'Foto Carné - Felipe Martinez.jpg',
    );
    expect(nombreArchivoExpediente('certificacionBancaria', nombre, 'PDF')).toBe(
      'Certificación Bancaria - Felipe Martinez.pdf',
    );
    expect(nombreArchivoExpediente('soportesAcademicos', nombre, '.pdf')).toBe(
      'Soportes Académicos - Felipe Martinez.pdf',
    );
    expect(nombreArchivoExpediente('hojaVida', nombre, '.pdf')).toBe(
      'Hoja de Vida - Felipe Martinez.pdf',
    );
    expect(nombreArchivoExpediente('cedula', nombre, '.pdf')).toBe('Cédula - Felipe Martinez.pdf');
  });

  it('el nombre visible conserva tildes y espacios, sin guiones bajos', () => {
    expect(nombreArchivoExpediente('hojaVida', '  Karla   Gómez ', '.pdf')).toBe(
      'Hoja de Vida - Karla Gómez.pdf',
    );
    for (const tipo of REQUISITOS_VINCULACION) {
      expect(nombreArchivoExpediente(tipo, 'Ana María Núñez', 'pdf')).not.toContain('_');
    }
  });

  it('el nombre visible quita caracteres inválidos en un nombre de archivo', () => {
    expect(nombreLegibleArchivo('Ana/María: "Núñez"\u0000')).toBe('AnaMaría Núñez');
    expect(nombreLegibleArchivo('   ')).toBe('Empleado');
    expect(nombreArchivoExpediente('cedula', 'Juan Pérez', '')).toBe('Cédula - Juan Pérez');
  });

  it('la clave de B2 conserva su formato y no depende del nombre visible', () => {
    const clave = claveRequisito('1020304050', 'Felipe Martinez', 'selfieValidacion', 'jpg', 1);
    expect(clave).toBe(
      'Recursos Humanos/Vinculaciones/1020304050 - Felipe Martinez/fotoCarne_1.jpg',
    );
    expect(clave.endsWith('Foto Carné - Felipe Martinez.jpg')).toBe(false);
  });

  it('los adjuntos de correo (carta) siguen usando guiones bajos', () => {
    expect(nombreParaArchivo('Karla  Gómez')).toBe('Karla_Gómez');
  });

  it('construye el Magic Link y solo acepta orígenes http(s)', () => {
    expect(construirEnlace('https://portal.activa.com/', 'abc')).toBe(
      'https://portal.activa.com/vinculacion.html?token=abc',
    );
    expect(origenValido('https://portal.activa.com/')).toBe('https://portal.activa.com');
    expect(origenValido('javascript:alert(1)')).toBeNull();
    expect(origenValido('no es una url')).toBeNull();
    expect(origenValido(undefined)).toBeNull();
  });
});
