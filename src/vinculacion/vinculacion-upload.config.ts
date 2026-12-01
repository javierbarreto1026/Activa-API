import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { memoryStorage } from 'multer';
import { extname } from 'node:path';
import {
  LONGITUD_MAXIMA_NOMBRE_ARCHIVO,
  motivoTipoNoPermitido,
  TAMANO_MAXIMO_BYTES,
  verificarContenidoArchivo,
} from '../documents/upload.config';
import {
  ETIQUETAS_REQUISITO,
  type CodigoErrorToken,
  type TipoRequisito,
} from './vinculacion.utils';

/** Formatos admitidos para los documentos del candidato. */
const EXTENSIONES_DOCUMENTO = ['.pdf', '.jpg', '.jpeg', '.png', '.webp'];

/** La selfie debe ser una foto. */
const EXTENSIONES_IMAGEN = ['.jpg', '.jpeg', '.png', '.webp'];

const extensionesPara = (tipo: TipoRequisito) =>
  tipo === 'selfieValidacion' ? EXTENSIONES_IMAGEN : EXTENSIONES_DOCUMENTO;

/**
 * Filtros 1 y 2 (antes de leer el archivo): extensión en la lista de la vinculación
 * (PDF, JPG, PNG, WebP) + MIME coherente con la extensión (reutiliza documents/upload.config).
 */
function motivoArchivoNoPermitido(nombre: string, mimetype: string): string | null {
  if (!EXTENSIONES_DOCUMENTO.includes(extname(nombre).toLowerCase())) {
    return 'Tipo de archivo no permitido. Formatos aceptados: PDF, JPG, PNG o WebP.';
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
  fileFilter: (_req, file, cb) => {
    const motivo = motivoArchivoNoPermitido(file.originalname, file.mimetype);
    if (motivo) return cb(new BadRequestException(motivo), false);
    cb(null, true);
  },
};

/**
 * Validación completa ya con el archivo en memoria: nombre, vacío, formato según el
 * requisito (la selfie solo admite imágenes) y firma binaria real ("magic bytes").
 */
export function verificarArchivoRequisito(tipo: TipoRequisito, file: Express.Multer.File): void {
  if (file.originalname.length > LONGITUD_MAXIMA_NOMBRE_ARCHIVO) {
    throw new BadRequestException(
      `El nombre del archivo supera ${LONGITUD_MAXIMA_NOMBRE_ARCHIVO} caracteres.`,
    );
  }
  if (!file.size) throw new BadRequestException('El archivo está vacío.');

  const permitidas = extensionesPara(tipo);
  if (!permitidas.includes(extname(file.originalname).toLowerCase())) {
    throw new BadRequestException(
      `${ETIQUETAS_REQUISITO[tipo]}: formatos aceptados ${permitidas.join(', ')}.`,
    );
  }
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
