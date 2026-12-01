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
import type { Readable } from 'node:stream';
import type { Attachment } from 'nodemailer/lib/mailer';
import { In, MoreThan, Not, Repository } from 'typeorm';
import { AuditService } from '../audit/audit.service';
import type { UsuarioSesion } from '../auth/usuario-sesion';
import { tipoMimeDeArchivo } from '../documents/upload.config';
import {
  AlmacenamientoService,
  type ArchivoAlmacenado,
  type ArchivoDescargable,
} from '../storage/almacenamiento.service';
import type { CrearVinculacionDto } from './dto/crear-vinculacion.dto';
import type { RegenerarTokenDto } from './dto/regenerar-token.dto';
import { Vinculacion } from './entities/vinculacion.entity';
import { generarCartaBienvenida, nombreArchivoCarta } from './vinculacion-carta';
import { ExpedienteVinculacionService } from './vinculacion-expediente.service';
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

/** La foto tipo carné que se incrusta en la carta (el portal la envía de unos cientos de KB). */
const LIMITE_FOTO_BYTES = 10 * 1024 * 1024;
const LIMITE_FOTO_MS = 15_000;

/** Lee un stream completo en memoria; lanza si supera `limite` bytes. */
async function leerHasta(stream: Readable, limite: number): Promise<Buffer> {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const parte of stream as AsyncIterable<Buffer | string>) {
    const bloque = typeof parte === 'string' ? Buffer.from(parte) : parte;
    total += bloque.length;
    if (total > limite) throw new Error(`la foto supera ${limite / (1024 * 1024)} MB`);
    partes.push(bloque);
  }
  return Buffer.concat(partes);
}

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
    private readonly auditService: AuditService,
    private readonly expediente: ExpedienteVinculacionService,
  ) {}

  /* --------------------------- Panel RRHH --------------------------- */

  /** POST /vinculacion */
  async crear(datos: CrearVinculacionDto, usuario: UsuarioSesion, origen: string) {
    // Una sola solicitud activa por documento y por correo: si el candidato necesita otro
    // enlace, se renueva el existente. Una solicitud vencida ya no cuenta como activa
    // (estado efectivo EXPIRADO), aunque la BD aún diga PENDIENTE o EN_PROGRESO.
    const condicionActiva = {
      estado: In<EstadoVinculacion>(['PENDIENTE', 'EN_PROGRESO']),
      fechaExpiracion: MoreThan(new Date()),
    };
    const activa = await this.vinculacionRepository.findOne({
      where: [
        { ...condicionActiva, numeroDocumento: datos.numeroDocumento },
        { ...condicionActiva, correoElectronico: datos.correoElectronico },
      ],
      select: { id: true },
    });
    if (activa) {
      throw new BadRequestException(
        'Ya existe un proceso de vinculación activo para este documento o correo electrónico',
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

  /**
   * DELETE /vinculacion/:id: cancela una vinculación no completada (el candidato desistió o
   * es un registro de prueba).
   * 1. Con la fila bloqueada: valida que exista y que no esté COMPLETADO, y la elimina. El
   *    bloqueo la serializa con una subida o un "finalizar" en curso del candidato: o se
   *    cancela antes (y esa operación falla con TOKEN_INVALIDO, borrando su archivo) o se ve
   *    su resultado (archivo incluido en la limpieza, o COMPLETADO y se rechaza).
   * 2. Borra de Backblaze B2 los requisitos que alcanzó a subir.
   * 3. Registra la cancelación en auditoría.
   */
  async eliminar(id: number, usuario: UsuarioSesion) {
    const vinculacion = await this.vinculacionRepository.manager.transaction(async (em) => {
      const fila = await em.findOne(Vinculacion, {
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!fila) throw new NotFoundException(`La vinculación con ID ${id} no existe.`);
      if (fila.estado === 'COMPLETADO') {
        throw new BadRequestException('No se puede cancelar una vinculación ya completada');
      }
      // Al desaparecer el registro, su token deja de existir: el enlace queda invalidado.
      await em.delete(Vinculacion, { id });
      return fila;
    });

    // Después de confirmar el borrado: si un archivo no se puede borrar, solo queda un
    // huérfano en B2 (AlmacenamientoService.eliminar nunca lanza y lo deja en el log).
    const archivos = REQUISITOS_VINCULACION.map((tipo) =>
      archivoDeRequisito(vinculacion[tipo]),
    ).filter((a): a is ArchivoAlmacenado => a !== null);
    await Promise.all(archivos.map((archivo) => this.almacenamiento.eliminar(archivo)));

    await this.auditService.registrar({
      usuarioId: usuario.id,
      accion: 'CANCEL_ONBOARDING',
      departamento: vinculacion.areaDestino,
      detalles:
        `Vinculación cancelada: ${vinculacion.nombreCompleto} (${vinculacion.cargo})` +
        (archivos.length > 0
          ? ` · ${archivos.length} documento(s) parcial(es) eliminado(s)`
          : ' · sin documentos cargados'),
    });

    return {
      message: 'Vinculación cancelada correctamente',
      id,
      archivosEliminados: archivos.length,
    };
  }

  /**
   * GET /vinculacion/:id/documento/:tipoRequisito
   * Acceso de RRHH al archivo que cargó el candidato: URL firmada "inline" de Backblaze B2
   * (15 min). Con el respaldo local no hay nada que firmar: se devuelve la ruta del backend
   * que transmite el archivo con el JWT (`requiereToken: true`).
   */
  async accesoDocumento(id: number, tipo: TipoRequisito) {
    const { archivo, nombre } = await this.archivoCargado(id, tipo);
    const url = await this.almacenamiento.urlFirmada(
      { ...archivo, nombreOriginal: nombre },
      { inline: true, tipoMime: tipoMimeDeArchivo(nombre) },
    );
    return {
      tipoRequisito: tipo,
      etiqueta: ETIQUETAS_REQUISITO[tipo],
      nombre,
      mimeType: tipoMimeDeArchivo(nombre),
      url: url ?? `/vinculacion/${id}/documento/${tipo}/archivo`,
      requiereToken: url === null,
    };
  }

  /** GET /vinculacion/:id/documento/:tipoRequisito/archivo: contenido (B2 o /uploads). */
  async obtenerDocumento(id: number, tipo: TipoRequisito): Promise<ArchivoDescargable> {
    const { archivo, nombre } = await this.archivoCargado(id, tipo);
    const contenido = await this.almacenamiento.obtener({ ...archivo, nombreOriginal: nombre });
    return { ...contenido, tipo: contenido.tipo ?? tipoMimeDeArchivo(nombre) };
  }

  private async archivoCargado(id: number, tipo: TipoRequisito) {
    const vinculacion = await this.buscarPorId(id);
    const requisito = vinculacion[tipo];
    const archivo = archivoDeRequisito(requisito);
    if (!archivo) {
      throw new NotFoundException(
        `${vinculacion.nombreCompleto} aún no ha cargado: ${ETIQUETAS_REQUISITO[tipo]}.`,
      );
    }
    return { archivo, nombre: requisito.nombreArchivo ?? `${tipo}${extname(archivo.ruta)}` };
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
   * Cierra el proceso cuando los 5 requisitos están cargados. En una sola transacción, con
   * la fila bloqueada:
   * 1. Publica el expediente en el dashboard de documentos: carpeta
   *    "Recursos Humanos / Empleados Vinculados / <nombre> - <documento>" (la crea o la
   *    reutiliza) y un `Documento` por requisito que apunta a su archivo en B2, sin copiarlo.
   * 2. Pasa la vinculación a COMPLETADO con fechaCompletado.
   * Si algo falla no cambia nada y el candidato puede volver a intentarlo; el registro es
   * idempotente (no duplica carpetas ni documentos). Desde ese momento el enlace queda
   * bloqueado (409): una segunda llamada, aunque sea simultánea, no repite nada.
   *
   * Después (sin revertir el cierre si algo falla):
   * 3. Genera en memoria la Carta de Bienvenida en PDF y la envía adjunta al correo del
   *    empleado. No se sube a B2 ni se registra en el dashboard: el expediente contiene
   *    solo los 5 requisitos cargados por el candidato.
   * 4. Registra el cierre en auditoría (campana de notificaciones de los administradores).
   */
  async finalizar(token: string) {
    const vinculacion = await this.obtenerVigentePorToken(token);

    const { completada, expediente } = await this.vinculacionRepository.manager.transaction(
      async (em) => {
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

        const ahora = new Date();
        const cambios: Pick<Vinculacion, 'estado' | 'fechaCompletado'> = {
          estado: 'COMPLETADO',
          fechaCompletado: ahora,
        };
        const registrado = await this.expediente.registrarRequisitos(em, fila, ahora);
        await em.update(Vinculacion, { id: fila.id }, cambios);
        return { completada: Object.assign(fila, cambios), expediente: registrado };
      },
    );

    const fechaCompletado = completada.fechaCompletado ?? new Date();
    const carta = await this.generarCarta(completada, fechaCompletado);
    const nombreCarta = nombreArchivoCarta(completada.nombreCompleto);

    // La carta solo viaja adjunta en el correo: no se sube a B2 ni se registra en el
    // expediente, que contiene únicamente los requisitos cargados por el candidato.
    const correoEnviado = await this.enviarCorreo(
      completada,
      ASUNTO_CORREO_BIENVENIDA,
      htmlCorreoBienvenida({
        nombreCompleto: completada.nombreCompleto,
        cargo: completada.cargo,
        fechaCompletado,
        nombreCarta: carta ? nombreCarta : null,
      }),
      carta ? [{ filename: nombreCarta, content: carta, contentType: 'application/pdf' }] : [],
    );

    // El candidato no tiene cuenta: el evento queda a nombre de quien generó el enlace.
    await this.auditService.registrar({
      usuarioId: completada.creadoPorId,
      accion: 'COMPLETE_ONBOARDING',
      departamento: completada.areaDestino,
      detalles:
        `Vinculación completada: ${completada.nombreCompleto} (${completada.cargo})` +
        (correoEnviado ? ' · carta de bienvenida enviada' : ' · no se pudo enviar el correo') +
        ` · expediente "${expediente.ruta}" con ${expediente.documentosRegistrados} documento(s)`,
    });

    return {
      message: 'Tu proceso de vinculación fue enviado correctamente.',
      correoEnviado,
      cartaGenerada: carta !== null,
      ...this.serializarPublico(completada),
    };
  }

  /** Carta de Bienvenida en PDF. Nunca lanza: `null` si no se pudo generar. */
  private async generarCarta(v: Vinculacion, fecha: Date): Promise<Buffer | null> {
    try {
      return await generarCartaBienvenida({
        nombreCompleto: v.nombreCompleto,
        numeroDocumento: v.numeroDocumento,
        cargo: v.cargo,
        fecha,
        foto: await this.leerFotoCarne(v),
      });
    } catch (err) {
      this.logger.error(
        `No se pudo generar la carta de bienvenida (vinculación #${v.id})`,
        err as Error,
      );
      return null;
    }
  }

  /**
   * Descarga de Backblaze B2 (o de /uploads) la foto tipo carné para incrustarla en la carta.
   * Nunca lanza: si no existe, tarda más de LIMITE_FOTO_MS o pesa más de LIMITE_FOTO_BYTES,
   * devuelve `null` y la carta se genera sin foto.
   */
  private async leerFotoCarne(v: Vinculacion): Promise<Buffer | null> {
    const archivo = archivoDeRequisito(v.selfieValidacion);
    if (!archivo) return null;

    let contenido: Readable | null = null;
    let terminado = false;
    let temporizador: NodeJS.Timeout | undefined;
    const tiempoAgotado = new Promise<never>((_, reject) => {
      temporizador = setTimeout(
        () => reject(new Error(`la lectura superó ${LIMITE_FOTO_MS / 1000} s`)),
        LIMITE_FOTO_MS,
      );
    });

    const lectura = (async () => {
      const descargable = await this.almacenamiento.obtener({
        ...archivo,
        nombreOriginal: v.selfieValidacion.nombreArchivo ?? 'foto.jpg',
      });
      contenido = descargable.contenido;
      // Llegó después del tiempo límite: se cierra la conexión con B2 de inmediato.
      if (terminado) contenido.destroy();
      return leerHasta(contenido, LIMITE_FOTO_BYTES);
    })();
    // Si gana el tiempo límite, la lectura falla después (stream cerrado): sin este catch
    // sería un rechazo no manejado, que detiene el proceso de Node.
    lectura.catch(() => undefined);

    try {
      return await Promise.race([lectura, tiempoAgotado]);
    } catch (err) {
      this.logger.warn(
        `No se pudo leer la foto tipo carné de la vinculación #${v.id}: la carta se enviará sin foto (${(err as Error).message})`,
      );
      return null;
    } finally {
      terminado = true;
      clearTimeout(temporizador);
      (contenido as Readable | null)?.destroy();
    }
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
    adjuntos: Attachment[] = [],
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
          ...adjuntos,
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
