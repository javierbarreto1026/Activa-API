import { randomBytes } from 'node:crypto';
import type { Departamento } from '../common/departamentos';

/**
 * Reglas puras del módulo de Vinculación de Personal (onboarding).
 * No dependen de Nest ni de la BD, así se pueden probar de forma aislada.
 */

/** Los 5 requisitos obligatorios que el candidato debe cargar. */
export const REQUISITOS_VINCULACION = [
  'cedula',
  'hojaVida',
  'soportesAcademicos',
  'certificacionBancaria',
  'selfieValidacion',
] as const;

export type TipoRequisito = (typeof REQUISITOS_VINCULACION)[number];

/** Nombre legible de cada requisito (correo, mensajes y frontend). */
export const ETIQUETAS_REQUISITO: Record<TipoRequisito, string> = {
  cedula: 'Cédula de ciudadanía',
  hojaVida: 'Hoja de vida actualizada',
  soportesAcademicos: 'Soportes académicos y laborales',
  certificacionBancaria: 'Certificación bancaria',
  // La clave interna se conserva (columna de la BD, endpoints y archivos ya cargados):
  // el paso 5 ahora es una foto tipo carné sobre fondo blanco.
  selfieValidacion: 'Foto tipo carné (fondo blanco)',
};

/** Prefijo del nombre del archivo en B2 cuando no coincide con la clave interna. */
const PREFIJO_CLAVE_REQUISITO: Partial<Record<TipoRequisito, string>> = {
  selfieValidacion: 'fotoCarne',
};

export const ESTADOS_VINCULACION = ['PENDIENTE', 'EN_PROGRESO', 'COMPLETADO', 'EXPIRADO'] as const;

export type EstadoVinculacion = (typeof ESTADOS_VINCULACION)[number];

/** Área a la que pertenecen las vinculaciones (y que puede gestionarlas, junto a los administradores). */
export const AREA_VINCULACION: Departamento = 'Recursos Humanos';

/** Carpeta raíz de los documentos de vinculación en Backblaze B2. */
export const RAIZ_CLAVES_VINCULACION = `${AREA_VINCULACION}/Vinculaciones`;

export const DIAS_VIGENCIA_POR_DEFECTO = 7;
export const DIAS_VIGENCIA_MAXIMO = 30;

/* ------------------------ Datos del candidato ------------------------ */
// Deben coincidir con VIN_VALIDACIONES de public/dashboard-vinculacion.js.
// Cada patrón incluye su longitud, así cada campo inválido produce un solo mensaje.

/** 5 a 100 caracteres; solo letras del español; al menos nombre y apellido. */
export const PATRON_NOMBRE_COMPLETO =
  /^(?=.{5,100}$)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)+$/;
export const MENSAJE_NOMBRE_COMPLETO =
  'Ingresa un nombre y apellido válidos (solo letras y espacios)';

/** 6 a 12 dígitos, sin puntos ni espacios; no todos iguales (222222, 00000000). */
export const PATRON_NUMERO_DOCUMENTO = /^(?!(\d)\1+$)\d{6,12}$/;
export const MENSAJE_NUMERO_DOCUMENTO =
  'Ingresa un número de documento válido entre 6 y 12 dígitos';

/** usuario@dominio.tld con un TLD de al menos 2 letras (máximo 150 caracteres: la columna). */
export const PATRON_CORREO = /^(?=.{6,150}$)[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/;
export const MENSAJE_CORREO = 'Ingresa un correo electrónico válido';

/** 3 a 80 caracteres con al menos 3 letras; además solo números, espacios, "-", "/" y ".". */
export const PATRON_CARGO =
  /^(?=.{3,80}$)(?=(?:.*[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]){3,})[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s/.-]+$/;
export const MENSAJE_CARGO =
  'Ingresa un cargo válido (ej. Auxiliar Contable, Operario de Confección)';

/** Estado de un requisito, guardado como JSON en su propia columna de `vinculaciones`. */
export interface EstadoRequisito {
  cargado: boolean;
  /** Clave del objeto en Backblaze B2 (o nombre del archivo en el respaldo local /uploads). */
  keyB2: string | null;
  /** Nombre original del archivo que subió el candidato. */
  nombreArchivo: string | null;
  fechaCarga: Date | null;
  /**
   * Ruta que devuelve AlmacenamientoService (URL de B2 o "/uploads/..."). Es interna: se
   * necesita para borrar el archivo en ambos modos de almacenamiento y nunca se expone.
   */
  ruta: string | null;
}

/** Forma de un requisito que se puede devolver por la API (sin claves ni rutas internas). */
export interface RequisitoPublico {
  etiqueta: string;
  cargado: boolean;
  nombreArchivo: string | null;
  fechaCarga: Date | null;
}

export type RequisitosVinculacion = Record<TipoRequisito, EstadoRequisito>;

export function esTipoRequisito(valor: string): valor is TipoRequisito {
  return (REQUISITOS_VINCULACION as readonly string[]).includes(valor);
}

export const MENSAJE_TIPO_REQUISITO_INVALIDO = `El requisito debe ser uno de: ${REQUISITOS_VINCULACION.join(', ')}.`;

export function requisitoVacio(): EstadoRequisito {
  return { cargado: false, keyB2: null, nombreArchivo: null, fechaCarga: null, ruta: null };
}

export function requisitosVacios(): RequisitosVinculacion {
  return Object.fromEntries(
    REQUISITOS_VINCULACION.map((tipo) => [tipo, requisitoVacio()]),
  ) as RequisitosVinculacion;
}

type ConRequisitos = Partial<Record<TipoRequisito, EstadoRequisito | null | undefined>>;

export function contarCargados(v: ConRequisitos): number {
  return REQUISITOS_VINCULACION.filter((tipo) => v[tipo]?.cargado === true).length;
}

/** Porcentaje de avance (0 a 100, entero). */
export function calcularProgreso(v: ConRequisitos): number {
  return Math.round((contarCargados(v) / REQUISITOS_VINCULACION.length) * 100);
}

/** Checklist sin datos internos (clave de B2 ni ruta). */
export function requisitosPublicos(v: ConRequisitos): Record<TipoRequisito, RequisitoPublico> {
  return Object.fromEntries(
    REQUISITOS_VINCULACION.map((tipo) => {
      const r = v[tipo];
      return [
        tipo,
        {
          etiqueta: ETIQUETAS_REQUISITO[tipo],
          cargado: r?.cargado === true,
          nombreArchivo: r?.cargado ? r.nombreArchivo : null,
          fechaCarga: r?.cargado ? r.fechaCarga : null,
        },
      ];
    }),
  ) as Record<TipoRequisito, RequisitoPublico>;
}

/* ------------------------------ Vigencia ------------------------------ */

export const CODIGOS_ERROR_TOKEN = [
  'TOKEN_INVALIDO',
  'TOKEN_EXPIRADO',
  'VINCULACION_COMPLETADA',
] as const;

export type CodigoErrorToken = (typeof CODIGOS_ERROR_TOKEN)[number];

type ConVigencia = { estado: EstadoVinculacion; fechaExpiracion: Date };

/** Estado que se muestra: una solicitud vencida es EXPIRADO aunque la BD aún no lo refleje. */
export function estadoEfectivo(v: ConVigencia, ahora = new Date()): EstadoVinculacion {
  if (v.estado === 'COMPLETADO') return 'COMPLETADO';
  if (v.fechaExpiracion.getTime() <= ahora.getTime()) return 'EXPIRADO';
  return v.estado;
}

/** Por qué el enlace ya no admite cambios (`null` = sigue vigente). */
export function motivoNoVigente(v: ConVigencia, ahora = new Date()): CodigoErrorToken | null {
  const estado = estadoEfectivo(v, ahora);
  if (estado === 'COMPLETADO') return 'VINCULACION_COMPLETADA';
  if (estado === 'EXPIRADO') return 'TOKEN_EXPIRADO';
  return null;
}

export function calcularExpiracion(dias: number, desde = new Date()): Date {
  return new Date(desde.getTime() + dias * 24 * 60 * 60 * 1000);
}

/* -------------------------------- Token -------------------------------- */

/** 32 bytes aleatorios en hexadecimal (64 caracteres, 256 bits): imposible de adivinar. */
export const FORMATO_TOKEN = /^[0-9a-f]{64}$/;

export function generarToken(): string {
  return randomBytes(32).toString('hex');
}

/* ----------------------------- Enlaces ----------------------------- */

/**
 * Devuelve el origen (protocolo + host + ruta base, sin "/" final) si `valor` es una URL
 * http(s) válida, o `null` en caso contrario.
 */
export function origenValido(valor: string | null | undefined): string | null {
  if (!valor?.trim()) return null;
  try {
    const url = new URL(valor.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return null;
  }
}

/** Magic Link que recibe el candidato. */
export function construirEnlace(origen: string, token: string): string {
  return `${origen.replace(/\/+$/, '')}/vinculacion.html?token=${encodeURIComponent(token)}`;
}

/* --------------------------- Claves de B2 --------------------------- */

/**
 * Segmento legible y seguro para una clave de B2: conserva tildes y espacios (la ruta es
 * para humanos), pero elimina caracteres de control y "/" o "\" (no puede crear
 * subcarpetas) y los puntos iniciales (impide segmentos "." o "..").
 */
export function sanearSegmentoClave(valor: string, longitudMaxima = 120): string {
  const limpio = (valor ?? '')
    .normalize('NFC')
    .replace(/\p{Cc}/gu, '')
    .replace(/[\\/]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, longitudMaxima)
    .trim();
  return limpio || 'sin-nombre';
}

/**
 * Recursos Humanos/Vinculaciones/<numeroDocumento> - <nombreCompleto>/<prefijo>_<timestamp>.<ext>
 * El prefijo es el tipo de requisito, salvo la foto tipo carné: "fotoCarne_<timestamp>.jpg".
 * `extension` puede venir con o sin punto inicial.
 */
export function claveRequisito(
  numeroDocumento: string,
  nombreCompleto: string,
  tipo: TipoRequisito,
  extension: string,
  timestamp = Date.now(),
): string {
  const carpeta = sanearSegmentoClave(`${numeroDocumento} - ${nombreCompleto}`);
  const ext = normalizarExtension(extension);
  const prefijo = PREFIJO_CLAVE_REQUISITO[tipo] ?? tipo;
  return `${RAIZ_CLAVES_VINCULACION}/${carpeta}/${prefijo}_${timestamp}${ext ? `.${ext}` : ''}`;
}

/** ".PDF" o "pdf" → "pdf" (minúsculas, sin punto y solo letras y números). */
export function normalizarExtension(extension: string): string {
  return extension
    .toLowerCase()
    .replace(/^\./, '')
    .replace(/[^a-z0-9]/g, '');
}

/* ------------------- Expediente en el dashboard de documentos ------------------- */

/**
 * Tipo de documento con el que cada requisito aparece en el dashboard de documentos
 * (columna `nombreOriginal`). Es solo el nombre visible: la clave en B2 no cambia.
 */
export const TIPOS_DOCUMENTO_EXPEDIENTE: Record<TipoRequisito, string> = {
  cedula: 'Cédula',
  hojaVida: 'Hoja de Vida',
  soportesAcademicos: 'Soportes Académicos',
  certificacionBancaria: 'Certificación Bancaria',
  selfieValidacion: 'Foto Carné',
};

/**
 * "  Karla   Gómez " → "Karla Gómez": conserva tildes y espacios simples, pero quita los
 * caracteres que Windows o los navegadores rechazan en un nombre de archivo.
 */
export function nombreLegibleArchivo(nombreCompleto: string): string {
  const limpio = (nombreCompleto ?? '')
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\p{Cc}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return limpio || 'Empleado';
}

/**
 * "Karla  Gómez" → "Karla_Gómez": sin los caracteres que Windows o los clientes de correo
 * rechazan en un nombre de archivo y con "_" en lugar de espacios (adjuntos de correo).
 */
export function nombreParaArchivo(nombreCompleto: string): string {
  return nombreLegibleArchivo(nombreCompleto).replace(/ /g, '_');
}

/**
 * Nombre visible del requisito en el dashboard (y al descargarlo):
 * "Hoja de Vida - Karla Gómez.pdf", "Foto Carné - Karla Gómez.jpg".
 * La extensión (con o sin punto) decide el tipo MIME y el visor del dashboard.
 */
export function nombreArchivoExpediente(
  tipo: TipoRequisito,
  nombreCompleto: string,
  extension: string,
): string {
  const ext = normalizarExtension(extension);
  return `${TIPOS_DOCUMENTO_EXPEDIENTE[tipo]} - ${nombreLegibleArchivo(nombreCompleto)}${ext ? `.${ext}` : ''}`;
}
