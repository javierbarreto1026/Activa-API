import { existsSync } from 'node:fs';
import { join } from 'node:path';
import PDFDocument from 'pdfkit';

/**
 * Carta de Bienvenida en PDF que recibe el empleado al finalizar su vinculación.
 * Se genera en memoria (nunca toca el disco) y se adjunta al correo de bienvenida.
 */

export interface DatosCartaBienvenida {
  nombreCompleto: string;
  numeroDocumento: string;
  cargo: string;
  /** Fecha de la carta (la de finalización de la vinculación). */
  fecha: Date;
}

const EMPRESA = 'Activa Uniformes S.A.S.';
const CIUDAD = 'Cúcuta, Norte de Santander';

const NEGRO = '#0c0c0c';
const ROJO = '#c8102e';
const TEXTO = '#333333';
const GRIS = '#6b7280';
const GRIS_CLARO = '#9ca3af';

/** Carta tamaño carta (8,5 × 11 in = 612 × 792 pt) con márgenes de 1 in. */
const ANCHO_PAGINA = 612;
const ALTO_PAGINA = 792;
const MARGEN = 72;
const ANCHO_UTIL = ANCHO_PAGINA - MARGEN * 2;
const ALTO_ENCABEZADO = 100;

const LOGO = join(process.cwd(), 'public', 'favicon.png');

const fechaLarga = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});

const fechaHora = new Intl.DateTimeFormat('es-CO', {
  timeZone: 'America/Bogota',
  dateStyle: 'long',
  timeStyle: 'short',
});

/** "1020304050" → "1.020.304.050". Los documentos con letras o guiones se dejan igual. */
export function formatearNumeroDocumento(numero: string): string {
  return /^\d+$/.test(numero) ? numero.replace(/\B(?=(\d{3})+(?!\d))/g, '.') : numero;
}

/** "Carta_Bienvenida_Karla_Gómez.pdf": sin caracteres que los clientes de correo rechacen. */
export function nombreArchivoCarta(nombreCompleto: string): string {
  const limpio = nombreCompleto
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, '')
    .trim()
    .replace(/\s+/g, '_');
  return `Carta_Bienvenida_${limpio || 'Empleado'}.pdf`;
}

/** Genera el PDF y devuelve su contenido. */
export function generarCartaBienvenida(datos: DatosCartaBienvenida): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      margins: { top: MARGEN, bottom: MARGEN, left: MARGEN, right: MARGEN },
      info: {
        Title: `Carta de bienvenida - ${datos.nombreCompleto}`,
        Author: EMPRESA,
        Subject: `Confirmación de vinculación: ${datos.cargo}`,
        Creator: 'Portal de Vinculación de Personal - Activa Uniformes',
      },
    });

    const partes: Buffer[] = [];
    doc.on('data', (parte: Buffer) => partes.push(parte));
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);

    try {
      dibujarEncabezado(doc);
      dibujarCuerpo(doc, datos);
      dibujarPie(doc, datos.fecha);
      doc.end();
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

/* ------------------------------ Secciones ------------------------------ */

function dibujarEncabezado(doc: PDFKit.PDFDocument): void {
  doc.save();
  doc.rect(0, 0, ANCHO_PAGINA, ALTO_ENCABEZADO).fill(NEGRO);
  doc.rect(0, ALTO_ENCABEZADO, ANCHO_PAGINA, 4).fill(ROJO);
  doc.restore();

  let xTexto = MARGEN;
  if (existsSync(LOGO)) {
    // Fondo blanco: el logo es oscuro y no se vería sobre el negro del encabezado.
    doc.save();
    doc.roundedRect(MARGEN, 22, 56, 56, 8).fill('#ffffff');
    doc.restore();
    doc.image(LOGO, MARGEN + 4, 26, { fit: [48, 48], align: 'center', valign: 'center' });
    xTexto = MARGEN + 72;
  }

  doc
    .fillColor('#ffffff')
    .font('Helvetica-Bold')
    .fontSize(18)
    .text('ACTIVA UNIFORMES S.A.S.', xTexto, 32, { characterSpacing: 1.5, lineBreak: false });
  doc
    .fillColor('#a0a0a0')
    .font('Helvetica')
    .fontSize(9)
    .text(`${CIUDAD} · Colombia`, xTexto, 56, { characterSpacing: 0.5, lineBreak: false });

  doc.fillColor(ROJO).font('Helvetica-Bold').fontSize(8).text('RECURSOS HUMANOS', MARGEN, 38, {
    width: ANCHO_UTIL,
    align: 'right',
    characterSpacing: 2,
  });
  doc
    .fillColor('#d1d5db')
    .font('Helvetica')
    .fontSize(8)
    .text('Carta de bienvenida', MARGEN, 52, { width: ANCHO_UTIL, align: 'right' });
}

function dibujarCuerpo(doc: PDFKit.PDFDocument, datos: DatosCartaBienvenida): void {
  const parrafo = { width: ANCHO_UTIL, align: 'justify' as const, lineGap: 4 };
  const nombre = datos.nombreCompleto.trim();
  const cargo = datos.cargo.trim();
  const documento = formatearNumeroDocumento(datos.numeroDocumento);

  doc.x = MARGEN;
  doc.y = ALTO_ENCABEZADO + 40;

  // Ciudad y fecha
  doc
    .fillColor(TEXTO)
    .font('Helvetica')
    .fontSize(11)
    .text(`Cúcuta, ${fechaLarga.format(datos.fecha)}`, { width: ANCHO_UTIL });
  doc.moveDown(2);

  // Destinatario
  doc.text('Señor(a)', { width: ANCHO_UTIL });
  doc
    .fillColor(NEGRO)
    .font('Helvetica-Bold')
    .text(nombre.toLocaleUpperCase('es-CO'), { width: ANCHO_UTIL });
  doc.fillColor(TEXTO).font('Helvetica').text(`C.C. ${documento}`, { width: ANCHO_UTIL });
  doc.text('Ciudad', { width: ANCHO_UTIL });
  doc.moveDown(1.5);

  // Asunto
  doc
    .font('Helvetica-Bold')
    .fillColor(NEGRO)
    .text('Asunto: ', { width: ANCHO_UTIL, continued: true })
    .font('Helvetica')
    .fillColor(TEXTO)
    .text('Confirmación de vinculación y bienvenida a la organización');
  doc.moveDown(1.5);

  doc.text(`Respetado(a) ${nombre}:`, { width: ANCHO_UTIL });
  doc.moveDown(1);

  doc
    .text(
      `Reciba un cordial saludo de parte de ${EMPRESA}. Por medio de la presente nos ` +
        'permitimos confirmarle que su proceso de vinculación con nuestra organización ha ' +
        'concluido satisfactoriamente y que, a partir de la fecha, hace parte de nuestro equipo ' +
        'de trabajo en el cargo de ',
      { ...parrafo, continued: true },
    )
    .font('Helvetica-Bold')
    .fillColor(NEGRO)
    .text(cargo, { ...parrafo, continued: true })
    .font('Helvetica')
    .fillColor(TEXTO)
    .text('.', parrafo);
  doc.moveDown(0.9);

  doc.text(
    'Hemos recibido y registrado la documentación requerida para su ingreso: documento de ' +
      'identidad, hoja de vida, soportes académicos y laborales, certificación bancaria y ' +
      'validación fotográfica de identidad. El área de Recursos Humanos revisará esta ' +
      'información y se comunicará con usted para coordinar los detalles de su incorporación, ' +
      'su proceso de inducción y la fecha de inicio de labores.',
    parrafo,
  );
  doc.moveDown(0.9);

  doc.text(
    `En ${EMPRESA} creemos que el talento y el compromiso de nuestra gente son la base de ` +
      'cada prenda que entregamos. Estamos seguros de que su experiencia será un valioso ' +
      'aporte para la organización y le deseamos muchos éxitos en esta nueva etapa.',
    parrafo,
  );
  doc.moveDown(0.9);

  doc.text('Le damos la más cordial bienvenida.', parrafo);
  doc.moveDown(1.5);
  doc.text('Cordialmente,', { width: ANCHO_UTIL });

  dibujarFirmas(doc, doc.y + 48);
}

/** Dos firmas institucionales en columnas: Recursos Humanos y Gerencia General. */
function dibujarFirmas(doc: PDFKit.PDFDocument, y: number): void {
  const separacion = 36;
  const anchoFirma = (ANCHO_UTIL - separacion) / 2;
  const firmas = [
    { area: 'Dirección de Recursos Humanos', detalle: EMPRESA },
    { area: 'Gerencia General', detalle: EMPRESA },
  ];

  firmas.forEach((firma, i) => {
    const x = MARGEN + i * (anchoFirma + separacion);
    doc
      .save()
      .moveTo(x, y)
      .lineTo(x + anchoFirma, y)
      .lineWidth(0.8)
      .strokeColor(NEGRO)
      .stroke()
      .restore();
    doc
      .fillColor(NEGRO)
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .text(firma.area, x, y + 8, { width: anchoFirma });
    doc
      .fillColor(GRIS)
      .font('Helvetica')
      .fontSize(9.5)
      .text(firma.detalle, x, doc.y + 2, { width: anchoFirma });
  });
}

function dibujarPie(doc: PDFKit.PDFDocument, fecha: Date): void {
  // El pie va dentro del margen inferior: sin esto, PDFKit abriría una página nueva.
  const margenInferior = doc.page.margins.bottom;
  doc.page.margins.bottom = 0;

  const y = ALTO_PAGINA - 58;
  doc
    .save()
    .moveTo(MARGEN, y)
    .lineTo(ANCHO_PAGINA - MARGEN, y)
    .lineWidth(0.5)
    .strokeColor('#e5e7eb')
    .stroke()
    .restore();
  doc
    .save()
    .rect(MARGEN, y - 1, 40, 2)
    .fill(ROJO)
    .restore();

  doc
    .fillColor(GRIS)
    .font('Helvetica-Bold')
    .fontSize(8)
    .text(`${EMPRESA} · ${CIUDAD}, Colombia`, MARGEN, y + 10, {
      width: ANCHO_UTIL,
      align: 'center',
    });
  doc
    .fillColor(GRIS_CLARO)
    .font('Helvetica')
    .fontSize(7.5)
    .text(
      `Documento generado electrónicamente por el Portal de Vinculación el ${fechaHora.format(fecha)} (hora de Colombia).`,
      MARGEN,
      y + 22,
      { width: ANCHO_UTIL, align: 'center' },
    );

  doc.page.margins.bottom = margenInferior;
}
