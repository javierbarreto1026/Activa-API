import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { MailerService } from '@nestjs-modules/mailer';
import type { Request } from 'express';
import { extname, join } from 'node:path';
import { In, MoreThan, Not, Repository } from 'typeorm';
import type { UsuarioSesion } from '../auth/usuario-sesion';
import { AlmacenamientoService, type ArchivoAlmacenado } from '../storage/almacenamiento.service';
import type { CrearVinculacionDto } from './dto/crear-vinculacion.dto';
import type { RegenerarTokenDto } from './dto/regenerar-token.dto';
import { Vinculacion } from './entities/vinculacion.entity';
import {
  ASUNTO_CORREO_BIENVENIDA,
  ASUNTO_CORREO_VINCULACION,
  htmlCorreoBienvenida,
  htmlCorreoVinculacion,
} from './vinculacion-correo';
import { errorToken, verificarArchivoRequisito } from './vinculacion-upload.config';
import {
  AREA_VINCULACION,
  calcularExpiracion,
  calcularProgreso,
  claveRequisito,
  construirEnlace,
  contarCargados,
  DIAS_VIGENCIA_POR_DEFECTO,
  estadoEfectivo,
  ETIQUETAS_REQUISITO,
  FORMATO_TOKEN,
  generarToken,
  motivoNoVigente,
  origenValido,
  REQUISITOS_VINCULACION,
  requisitosPublicos,
  requisitosVacios,
  type EstadoRequisito,
  type EstadoVinculacion,
  type TipoRequisito,
} from './vinculacion.utils';

/** Referencia que necesita AlmacenamientoService para borrar el archivo de un requisito. */
function archivoDeRequisito(r: EstadoRequisito | null | undefined): ArchivoAlmacenado | null {
  return r?.cargado && r.keyB2 && r.ruta ? { ruta: r.ruta, nombreGuardado: r.keyB2 } : null;
}

@Injectable()
export class VinculacionService {
  private readonly logger = new Logger(VinculacionService.name);

  constructor(
    @InjectRepository(Vinculacion)
    private readonly vinculacionRepository: Repository<Vinculacion>,
    private readonly almacenamiento: AlmacenamientoService,
    private readonly mailerService: MailerService,
    private readonly configService: ConfigService,
  ) {}

  /* --------------------------- Panel RRHH --------------------------- */

  /** POST /vinculacion */
  async crear(datos: CrearVinculacionDto, usuario: UsuarioSesion, origen: string) {
    // Una sola solicitud activa por candidato: si necesita otro enlace, se regenera.
    const activa = await this.vinculacionRepository.findOne({
      where: {
        numeroDocumento: datos.numeroDocumento,
        estado: In<EstadoVinculacion>(['PENDIENTE', 'EN_PROGRESO']),
        fechaExpiracion: MoreThan(new Date()),
      },
      select: { id: true },
    });
    if (activa) {
      throw new ConflictException(
        `Ya existe una vinculación activa (#${activa.id}) para el documento ${datos.numeroDocumento}. ` +
          'Si el candidato necesita un enlace nuevo, usa "Regenerar enlace".',
      );
    }

    const vinculacion = this.vinculacionRepository.create({
      token: generarToken(),
      nombreCompleto: datos.nombreCompleto,
      numeroDocumento: datos.numeroDocumento,
      correoElectronico: datos.correoElectronico,
      cargo: datos.cargo,
      areaDestino: AREA_VINCULACION,
      estado: 'PENDIENTE',
      fechaExpiracion: calcularExpiracion(datos.diasVigencia ?? DIAS_VIGENCIA_POR_DEFECTO),
      fechaCompletado: null,
      ...requisitosVacios(),
      creadoPorId: usuario.id,
    });
    const guardada = await this.vinculacionRepository.save(vinculacion);

    const enlace = construirEnlace(origen, guardada.token);
    const correoEnviado =
      datos.enviarCorreo === false ? false : await this.enviarInvitacion(guardada, enlace);

    return {
      ...this.serializarParaPanel(guardada, origen, usuario.nombre),
      enlace,
      correoEnviado,
    };
  }

  /** GET /vinculacion: de la más reciente a la más antigua, con su progreso. */
  async listar(origen: string) {
    const vinculaciones = await this.vinculacionRepository
      .createQueryBuilder('v')
      // Incluye usuarios eliminados (borrado lógico) para conservar el nombre de quien la creó.
      // Debe ir ANTES del join: TypeORM añade "fecha_eliminacion IS NULL" al crearlo.
      .withDeleted()
      .leftJoin('v.creadoPor', 'usuario')
      .addSelect(['usuario.id', 'usuario.nombre'])
      .orderBy('v.createdAt', 'DESC')
      .addOrderBy('v.id', 'DESC')
      .getMany();

    return vinculaciones.map((v) => this.serializarParaPanel(v, origen));
  }

  /** PATCH /vinculacion/:id/regenerar-token */
  async regenerarToken(id: number, datos: RegenerarTokenDto, origen: string) {
    const vinculacion = await this.buscarPorId(id);
    if (vinculacion.estado === 'COMPLETADO') {
      throw new ConflictException(
        'Esta vinculación ya fue completada: no es posible generar un nuevo enlace.',
      );
    }

    const cambios: Pick<Vinculacion, 'token' | 'fechaExpiracion' | 'estado'> = {
      token: generarToken(),
      fechaExpiracion: calcularExpiracion(datos.diasVigencia ?? DIAS_VIGENCIA_POR_DEFECTO),
      estado: contarCargados(vinculacion) > 0 ? 'EN_PROGRESO' : 'PENDIENTE',
    };
    // La condición sobre el estado evita reabrir una vinculación completada entre la lectura y
    // la escritura. update() solo toca estas columnas: no pisa documentos cargados en paralelo.
    const resultado = await this.vinculacionRepository.update(
      { id, estado: Not<EstadoVinculacion>('COMPLETADO') },
      cambios,
    );
    if (resultado.affected === 0) {
      throw new ConflictException(
        'Esta vinculación ya fue completada: no es posible generar un nuevo enlace.',
      );
    }
    Object.assign(vinculacion, cambios, { updatedAt: new Date() });

    const enlace = construirEnlace(origen, vinculacion.token);
    const correoEnviado =
      datos.enviarCorreo === false ? false : await this.enviarInvitacion(vinculacion, enlace);

    return { ...this.serializarParaPanel(vinculacion, origen), enlace, correoEnviado };
  }

  /** DELETE /vinculacion/:id: elimina la solicitud y los archivos que el candidato alcanzó a subir. */
  async eliminar(id: number) {
    const vinculacion = await this.buscarPorId(id);
    if (vinculacion.estado === 'COMPLETADO') {
      throw new ConflictException(
        'No se puede eliminar una vinculación completada: sus documentos forman parte del expediente del empleado.',
      );
    }

    await this.vinculacionRepository.delete({ id });

    // Después de borrar el registro: si el borrado de un archivo falla, solo queda un huérfano
    // en B2 (AlmacenamientoService.eliminar nunca lanza).
    const archivos = REQUISITOS_VINCULACION.map((tipo) =>
      archivoDeRequisito(vinculacion[tipo]),
    ).filter((a): a is ArchivoAlmacenado => a !== null);
    await Promise.all(archivos.map((archivo) => this.almacenamiento.eliminar(archivo)));

    return {
      message: `La solicitud de vinculación de ${vinculacion.nombreCompleto} fue cancelada y eliminada.`,
      archivosEliminados: archivos.length,
    };
  }

  /* ------------------------ Acceso por Magic Link ------------------------ */

  /**
   * Devuelve la vinculación si el token existe, no ha expirado y no está completada.
   * Si expiró, deja el estado EXPIRADO en la BD. Errores: ver `errorToken`.
   */
  async obtenerVigentePorToken(token: string): Promise<Vinculacion> {
    // Se descarta cualquier valor con otro formato sin consultar la BD.
    if (!FORMATO_TOKEN.test(token)) throw errorToken('TOKEN_INVALIDO');

    const vinculacion = await this.vinculacionRepository.findOne({ where: { token } });
    if (!vinculacion) throw errorToken('TOKEN_INVALIDO');

    const motivo = motivoNoVigente(vinculacion);
    if (motivo === 'TOKEN_EXPIRADO' && vinculacion.estado !== 'EXPIRADO') {
      await this.vinculacionRepository.update(
        { id: vinculacion.id, estado: Not<EstadoVinculacion>('COMPLETADO') },
        { estado: 'EXPIRADO' },
      );
    }
    if (motivo) throw errorToken(motivo);

    return vinculacion;
  }

  /** GET /vinculacion/publico/:token */
  async consultarPublico(token: string) {
    return this.serializarPublico(await this.obtenerVigentePorToken(token));
  }

  /**
   * POST /vinculacion/publico/:token/documento/:tipoRequisito
   *
   * 1. Valida el archivo y el token, y sube el archivo a B2 con una clave nueva.
   * 2. En una transacción con bloqueo de fila: vuelve a validar el token, guarda la nueva
   *    referencia y pasa el estado a EN_PROGRESO. Solo se actualizan esas columnas, así que
   *    dos requisitos subidos en paralelo no se pisan.
   * 3. Si la transacción falla, borra el archivo recién subido (no quedan huérfanos).
   * 4. Si había un archivo anterior para el mismo requisito, lo borra de B2.
   */
  async subirDocumento(token: string, tipo: TipoRequisito, file: Express.Multer.File | undefined) {
    if (!file) {
      throw new BadRequestException('Debes adjuntar el archivo en el campo "file".');
    }
    verificarArchivoRequisito(tipo, file);

    const vinculacion = await this.obtenerVigentePorToken(token);

    const clave = claveRequisito(
      vinculacion.numeroDocumento,
      vinculacion.nombreCompleto,
      tipo,
      extname(file.originalname),
    );
    const almacenado = await this.almacenamiento.guardar(clave, file, file.originalname);
    const nuevo: EstadoRequisito = {
      cargado: true,
      keyB2: almacenado.nombreGuardado,
      ruta: almacenado.ruta,
      nombreArchivo: file.originalname,
      fechaCarga: new Date(),
    };

    const { actualizada, anterior } = await this.vinculacionRepository.manager
      .transaction(async (em) => {
        const fila = await em.findOne(Vinculacion, {
          where: { id: vinculacion.id },
          lock: { mode: 'pessimistic_write' },
        });
        // Eliminada o con el token regenerado mientras se subía el archivo.
        if (!fila || fila.token !== token) throw errorToken('TOKEN_INVALIDO');
        const motivo = motivoNoVigente(fila);
        if (motivo) throw errorToken(motivo);

        const previo = fila[tipo];
        const cambios: Partial<Vinculacion> = { estado: 'EN_PROGRESO' };
        cambios[tipo] = nuevo;
        await em.update(Vinculacion, { id: fila.id }, cambios);

        return { actualizada: Object.assign(fila, cambios), anterior: previo };
      })
      .catch(async (err: unknown): Promise<never> => {
        await this.almacenamiento.eliminar(almacenado);
        throw err;
      });

    const archivoAnterior = archivoDeRequisito(anterior);
    if (archivoAnterior && archivoAnterior.nombreGuardado !== almacenado.nombreGuardado) {
      await this.almacenamiento.eliminar(archivoAnterior);
    }

    return {
      message: `${ETIQUETAS_REQUISITO[tipo]}: archivo cargado correctamente.`,
      tipoRequisito: tipo,
      reemplazado: archivoAnterior !== null,
      ...this.serializarPublico(actualizada),
    };
  }

  /**
   * POST /vinculacion/publico/:token/finalizar
   *
   * Cierra el proceso cuando los 5 requisitos están cargados: estado COMPLETADO y
   * fechaCompletado. Desde ese momento el enlace queda bloqueado (409) y RRHH ya no puede
   * eliminar la solicitud. Después envía la carta de bienvenida al candidato.
   */
  async finalizar(token: string) {
    const vinculacion = await this.obtenerVigentePorToken(token);

    const completada = await this.vinculacionRepository.manager.transaction(async (em) => {
      const fila = await em.findOne(Vinculacion, {
        where: { id: vinculacion.id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!fila || fila.token !== token) throw errorToken('TOKEN_INVALIDO');
      const motivo = motivoNoVigente(fila);
      if (motivo) throw errorToken(motivo);

      const faltantes = REQUISITOS_VINCULACION.filter((tipo) => !fila[tipo]?.cargado);
      if (faltantes.length > 0) {
        throw new BadRequestException(
          `Aún faltan documentos por cargar: ${faltantes.map((t) => ETIQUETAS_REQUISITO[t]).join(', ')}.`,
        );
      }

      const cambios: Pick<Vinculacion, 'estado' | 'fechaCompletado'> = {
        estado: 'COMPLETADO',
        fechaCompletado: new Date(),
      };
      await em.update(Vinculacion, { id: fila.id }, cambios);
      return Object.assign(fila, cambios);
    });

    const correoEnviado = await this.enviarCorreo(
      completada,
      ASUNTO_CORREO_BIENVENIDA,
      htmlCorreoBienvenida({
        nombreCompleto: completada.nombreCompleto,
        cargo: completada.cargo,
        fechaCompletado: completada.fechaCompletado ?? new Date(),
      }),
    );

    return {
      message: 'Tu proceso de vinculación fue enviado correctamente.',
      correoEnviado,
      ...this.serializarPublico(completada),
    };
  }

  /* ------------------------------ Apoyo ------------------------------ */

  /**
   * Origen para construir el Magic Link:
   * 1. APP_URL del .env (recomendado en producción, detrás de proxies/HTTPS).
   * 2. Cabecera Origin del panel que hizo la petición.
   * 3. Protocolo + host de la petición.
   */
  origenDe(req: Request): string {
    return (
      origenValido(this.configService.get<string>('APP_URL')) ??
      origenValido(req.get('origin')) ??
      `${req.protocol}://${req.get('host') ?? 'localhost'}`
    );
  }

  private async buscarPorId(id: number): Promise<Vinculacion> {
    const vinculacion = await this.vinculacionRepository.findOne({ where: { id } });
    if (!vinculacion) {
      throw new NotFoundException(`La vinculación con ID ${id} no existe.`);
    }
    return vinculacion;
  }

  /** Envía el Magic Link. Nunca lanza: si el correo falla, RRHH puede copiar el enlace. */
  private enviarInvitacion(vinculacion: Vinculacion, enlace: string): Promise<boolean> {
    return this.enviarCorreo(
      vinculacion,
      ASUNTO_CORREO_VINCULACION,
      htmlCorreoVinculacion({
        nombreCompleto: vinculacion.nombreCompleto,
        cargo: vinculacion.cargo,
        enlace,
        fechaExpiracion: vinculacion.fechaExpiracion,
      }),
    );
  }

  /** Envía un correo al candidato con el logo embebido. Nunca lanza: devuelve si se envió. */
  private async enviarCorreo(
    vinculacion: Vinculacion,
    asunto: string,
    html: string,
  ): Promise<boolean> {
    try {
      await this.mailerService.sendMail({
        to: vinculacion.correoElectronico,
        subject: asunto,
        attachments: [
          {
            filename: 'logo-activa.png',
            path: join(process.cwd(), 'public', 'favicon.png'),
            cid: 'logo-activa',
          },
        ],
        html,
      });
      return true;
    } catch (err) {
      this.logger.error(
        `No se pudo enviar "${asunto}" (vinculación #${vinculacion.id}) a ${vinculacion.correoElectronico}`,
        err as Error,
      );
      return false;
    }
  }

  /** Vista del panel de RRHH (sin token suelto, claves de B2 ni rutas internas). */
  private serializarParaPanel(v: Vinculacion, origen: string, creadoPorNombre?: string) {
    const estado = estadoEfectivo(v);
    const activa = estado === 'PENDIENTE' || estado === 'EN_PROGRESO';
    return {
      id: v.id,
      nombreCompleto: v.nombreCompleto,
      numeroDocumento: v.numeroDocumento,
      correoElectronico: v.correoElectronico,
      cargo: v.cargo,
      areaDestino: v.areaDestino,
      estado,
      progreso: calcularProgreso(v),
      requisitosCargados: contarCargados(v),
      totalRequisitos: REQUISITOS_VINCULACION.length,
      requisitos: requisitosPublicos(v),
      // Solo mientras el enlace sirve; vencido o completado, RRHH debe regenerarlo.
      enlace: activa ? construirEnlace(origen, v.token) : null,
      fechaExpiracion: v.fechaExpiracion,
      fechaCompletado: v.fechaCompletado,
      creadoPor: {
        id: v.creadoPorId,
        nombre: creadoPorNombre ?? v.creadoPor?.nombre ?? `Usuario #${v.creadoPorId}`,
      },
      createdAt: v.createdAt,
      updatedAt: v.updatedAt,
    };
  }

  /** Lo único que ve el candidato: sin documento, correo, claves de B2 ni rutas. */
  private serializarPublico(v: Vinculacion) {
    const progreso = calcularProgreso(v);
    return {
      nombreCompleto: v.nombreCompleto,
      cargo: v.cargo,
      estado: estadoEfectivo(v),
      fechaExpiracion: v.fechaExpiracion,
      progreso,
      requisitosCargados: contarCargados(v),
      totalRequisitos: REQUISITOS_VINCULACION.length,
      completo: progreso === 100,
      requisitos: requisitosPublicos(v),
    };
  }
}
