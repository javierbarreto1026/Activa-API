import { Injectable } from '@nestjs/common';
import { extname } from 'node:path';
import { In, IsNull, type EntityManager } from 'typeorm';
import { normalizarTexto } from '../common/texto';
import { Documento } from '../documents/documento.entity';
import { Carpeta } from '../folders/carpeta.entity';
import { LONGITUD_MAXIMA_NOMBRE_CARPETA, sanearNombreCarpeta } from '../folders/nombre-carpeta';
import type { Vinculacion } from './entities/vinculacion.entity';
import {
  AREA_VINCULACION,
  nombreArchivoExpediente,
  REQUISITOS_VINCULACION,
} from './vinculacion.utils';

/** Carpeta en la raíz de Recursos Humanos que agrupa los expedientes de los vinculados. */
export const CARPETA_EMPLEADOS_VINCULADOS = 'Empleados Vinculados';

/**
 * "Javier Barreto - 124578965". Si no cabe en la columna, se recorta el nombre y nunca el
 * número de documento, que es lo que identifica al empleado.
 */
export function nombreCarpetaEmpleado(nombreCompleto: string, numeroDocumento: string): string {
  const sufijo = ` - ${sanearNombreCarpeta(numeroDocumento)}`;
  const nombre = sanearNombreCarpeta(nombreCompleto)
    .slice(0, LONGITUD_MAXIMA_NOMBRE_CARPETA - sufijo.length)
    .trim();
  return sanearNombreCarpeta(`${nombre}${sufijo}`);
}

/** Carpeta del empleado en el dashboard y lo que se registró en ella. */
export interface ExpedienteVinculacion {
  carpetaId: number;
  /** ["Empleados Vinculados", "Javier Barreto - 124578965"] (desde la raíz del área). */
  segmentos: string[];
  /** "Recursos Humanos / Empleados Vinculados / Javier Barreto - 124578965" */
  ruta: string;
  carpetasCreadas: number;
  /** Requisitos registrados ahora (los que ya estaban registrados no se repiten). */
  documentosRegistrados: number;
}

/**
 * Publica en el dashboard de documentos (tablas `carpetas` y `documentos`) el expediente
 * de una vinculación completada:
 *
 *   Recursos Humanos / Empleados Vinculados / <nombre> - <documento> /
 *     Cédula - <nombre>.pdf, Hoja de Vida - <nombre>.pdf, Soportes Académicos - <nombre>.pdf,
 *     Certificación Bancaria - <nombre>.pdf, Foto Carné - <nombre>.jpg
 *
 * Ese es solo el nombre visible (`nombreOriginal`); `nombreGuardado` sigue siendo la clave
 * interna de B2 generada por `claveRequisito` al cargar el archivo (p. ej. fotoCarne_<ts>.jpg).
 *
 * Solo se registran los 5 requisitos cargados por el candidato. La Carta de Bienvenida no
 * forma parte del expediente: se envía únicamente adjunta al correo.
 *
 * Los requisitos no se copian: cada `Documento` apunta a la misma clave de Backblaze B2
 * (o archivo de /uploads) que ya guarda la vinculación. Por eso el renombrado de carpetas
 * no reubica las claves que están fuera de "documentos/" (ver `esClaveReubicable`).
 */
@Injectable()
export class ExpedienteVinculacionService {
  /**
   * Crea (o reutiliza) las carpetas del expediente y registra los requisitos cargados.
   * Se ejecuta con el `EntityManager` de la transacción que cierra la vinculación: o queda
   * COMPLETADO con su expediente visible en el dashboard, o no cambia nada.
   *
   * Idempotente: las carpetas se buscan por nombre (sin distinguir mayúsculas ni tildes,
   * igual que el dashboard) y un requisito cuya clave ya está registrada no se repite.
   */
  async registrarRequisitos(
    em: EntityManager,
    v: Vinculacion,
    fecha: Date,
  ): Promise<ExpedienteVinculacion> {
    const raiz = await this.asegurarCarpeta(em, null, CARPETA_EMPLEADOS_VINCULADOS, v.creadoPorId);
    const personal = await this.asegurarCarpeta(
      em,
      raiz.carpeta.id,
      nombreCarpetaEmpleado(v.nombreCompleto, v.numeroDocumento),
      v.creadoPorId,
    );
    const segmentos = [raiz.carpeta.nombre, personal.carpeta.nombre];

    const archivos = REQUISITOS_VINCULACION.flatMap((tipo) => {
      const r = v[tipo];
      if (!r?.cargado || !r.keyB2 || !r.ruta) return [];
      return [{ tipo, clave: r.keyB2, ruta: r.ruta, nombre: r.nombreArchivo, fecha: r.fechaCarga }];
    });

    const yaRegistradas = new Set(
      archivos.length === 0
        ? []
        : (
            await em.find(Documento, {
              where: { nombreGuardado: In(archivos.map((a) => a.clave)) },
              select: { id: true, nombreGuardado: true },
            })
          ).map((d) => d.nombreGuardado),
    );

    const nuevos = archivos
      .filter((a) => !yaRegistradas.has(a.clave))
      .map((a) =>
        em.create(Documento, {
          // La extensión de la clave ya está normalizada; el nombre original es el respaldo.
          nombreOriginal: nombreArchivoExpediente(
            a.tipo,
            v.nombreCompleto,
            extname(a.clave) || extname(a.nombre ?? ''),
          ),
          nombreGuardado: a.clave,
          ruta: a.ruta,
          departamento: AREA_VINCULACION,
          carpetaId: personal.carpeta.id,
          fecha: a.fecha ?? fecha,
          // El candidato no tiene cuenta: "Subido por" es quien generó el enlace.
          usuarioId: v.creadoPorId,
        }),
      );
    if (nuevos.length > 0) await em.save(Documento, nuevos);

    return {
      carpetaId: personal.carpeta.id,
      segmentos,
      ruta: [AREA_VINCULACION, ...segmentos].join(' / '),
      carpetasCreadas: Number(raiz.creada) + Number(personal.creada),
      documentosRegistrados: nuevos.length,
    };
  }

  /**
   * Carpeta hija de `padreId` (null = raíz de Recursos Humanos) con ese nombre; la crea si
   * no existe. Si hubiera duplicadas, se usa siempre la más antigua.
   */
  private async asegurarCarpeta(
    em: EntityManager,
    padreId: number | null,
    nombre: string,
    usuarioId: number,
  ): Promise<{ carpeta: Carpeta; creada: boolean }> {
    const hermanas = await em.find(Carpeta, {
      where: { departamento: AREA_VINCULACION, padreId: padreId ?? IsNull() },
      order: { id: 'ASC' },
    });
    const buscado = normalizarTexto(nombre);
    const existente = hermanas.find((c) => normalizarTexto(c.nombre) === buscado);
    if (existente) return { carpeta: existente, creada: false };

    const carpeta = await em.save(
      Carpeta,
      em.create(Carpeta, { nombre, departamento: AREA_VINCULACION, padreId, usuarioId }),
    );
    return { carpeta, creada: true };
  }
}
