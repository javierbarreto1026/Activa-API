import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import type { Request } from 'express';
import { memoryStorage } from 'multer';
import { extname } from 'node:path';
import {
  LONGITUD_MAXIMA_NOMBRE_ARCHIVO,
  motivoTipoNoPermitido,
  TAMANO_MAXIMO_BYTES,
  verificarContenidoArchivo,
} from '../documents/upload.config';
import {
  esTipoRequisito,
  ETIQUETAS_REQUISITO,
  MENSAJE_TIPO_REQUISITO_INVALIDO,
  type CodigoErrorToken,
  type TipoRequisito,
} from './vinculacion.utils';

/**
 * Formatos admitidos por requisito. Deben coincidir con REQUISITOS de public/vinculacion.js
 * (atributo `accept` de cada selector de archivo).
 */
export const EXTENSIONES_REQUISITO: Record<TipoRequisito, readonly string[]> = {
  cedula: ['.pdf', '.jpg', '.jpeg', '.png'],
  hojaVida: ['.pdf', '.doc', '.docx'],
  soportesAcademicos: ['.pdf'],
  certificacionBancaria: ['.pdf', '.jpg', '.jpeg', '.png'],
  // Foto tipo carné: el portal la recorta a 3:4 y la envía como JPEG (la Carta de Bienvenida
  // solo puede incrustar JPEG o PNG; un WEBP enviado directamente a la API se omite en el PDF).
  selfieValidacion: ['.jpg', '.jpeg', '.png', '.webp'],
};

/** "PDF, JPG o PNG" (sin repetir .jpeg). */
function formatosLegibles(tipo: TipoRequisito): string {
  const nombres = EXTENSIONES_REQUISITO[tipo]
    .filter((ext) => ext !== '.jpeg')
    .map((ext) => ext.slice(1).toUpperCase());
  return nombres.length > 1
    ? `${nombres.slice(0, -1).join(', ')} o ${nombres[nombres.length - 1]}`
    : nombres[0];
}

/**
 * Filtros 1 y 2: extensión permitida para el requisito + MIME coherente con la extensión
 * (reutiliza documents/upload.config). Devuelve el motivo del rechazo o `null`.
 */
function motivoArchivoNoPermitido(
  tipo: TipoRequisito,
  nombre: string,
  mimetype: string,
): string | null {
  if (!EXTENSIONES_REQUISITO[tipo].includes(extname(nombre).toLowerCase())) {
    return `${ETIQUETAS_REQUISITO[tipo]}: formatos aceptados ${formatosLegibles(tipo)}.`;
  }
  return motivoTipoNoPermitido(nombre, mimetype);
}

/** Multer en memoria: un único archivo por petición, con el tamaño máximo del proyecto (35 MB). */
export const opcionesSubidaVinculacion: MulterOptions = {
  storage: memoryStorage(),
  defParamCharset: 'utf8',
  limits: {
    fileSize: TAMANO_MAXIMO_BYTES,
    files: 1,
    fields: 5,
  },
  // Se rechaza antes de leer el archivo. TokenVinculacionGuard ya validó :tipoRequisito.
  fileFilter: (req: Request<{ tipoRequisito?: string }>, file, cb) => {
    const tipo = req.params.tipoRequisito ?? '';
    if (!esTipoRequisito(tipo)) {
      return cb(new BadRequestException(MENSAJE_TIPO_REQUISITO_INVALIDO), false);
    }
    const motivo = motivoArchivoNoPermitido(tipo, file.originalname, file.mimetype);
    if (motivo) return cb(new BadRequestException(motivo), false);
    cb(null, true);
  },
};

/**
 * Validación completa ya con el archivo en memoria: nombre, vacío, formato según el
 * requisito y firma binaria real ("magic bytes").
 */
export function verificarArchivoRequisito(tipo: TipoRequisito, file: Express.Multer.File): void {
  if (file.originalname.length > LONGITUD_MAXIMA_NOMBRE_ARCHIVO) {
    throw new BadRequestException(
      `El nombre del archivo supera ${LONGITUD_MAXIMA_NOMBRE_ARCHIVO} caracteres.`,
    );
  }
  if (!file.size) throw new BadRequestException('El archivo está vacío.');

  const motivo = motivoArchivoNoPermitido(tipo, file.originalname, file.mimetype);
  if (motivo) throw new BadRequestException(motivo);
  verificarContenidoArchivo(file);
}

/* ----------------------- Errores del Magic Link ----------------------- */

const ERRORES_TOKEN: Record<CodigoErrorToken, { status: HttpStatus; mensaje: string }> = {
  TOKEN_INVALIDO: {
    status: HttpStatus.NOT_FOUND,
    mensaje:
      'El enlace de vinculación no es válido. Verifica que esté completo o solicita uno nuevo a Recursos Humanos.',
  },
  TOKEN_EXPIRADO: {
    status: HttpStatus.GONE,
    mensaje: 'El enlace de vinculación expiró. Solicita a Recursos Humanos que te envíe uno nuevo.',
  },
  VINCULACION_COMPLETADA: {
    status: HttpStatus.CONFLICT,
    mensaje: 'Tu proceso de vinculación ya fue completado. No es posible modificar los documentos.',
  },
};

/**
 * Error con un `codigo` estable para que el frontend bloquee el formulario:
 * 404 TOKEN_INVALIDO · 410 TOKEN_EXPIRADO · 409 VINCULACION_COMPLETADA
 */
export function errorToken(codigo: CodigoErrorToken): HttpException {
  const { status, mensaje } = ERRORES_TOKEN[codigo];
  return new HttpException(
    { statusCode: status, codigo, message: mensaje, error: HttpStatus[status] },
    status,
  );
}
