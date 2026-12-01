import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  Res,
  UseGuards,
  type PipeTransform,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { pipeline } from 'node:stream/promises';
import { UsuarioActual } from '../auth/decorators/usuario-actual.decorator';
import type { UsuarioSesion } from '../auth/usuario-sesion';
import { validarDto } from '../common/validacion';
import { JwtAuthGuard } from '../usuarios/jwt-auth.guard';
import { CrearVinculacionDto } from './dto/crear-vinculacion.dto';
import { RegenerarTokenDto } from './dto/regenerar-token.dto';
import { RrhhOAdminGuard } from './guards/rrhh-o-admin.guard';
import { VinculacionService } from './vinculacion.service';
import {
  esTipoRequisito,
  MENSAJE_TIPO_REQUISITO_INVALIDO,
  type TipoRequisito,
} from './vinculacion.utils';

/** 400 si el parámetro no es uno de los 5 requisitos. */
const ParseTipoRequisito: PipeTransform<string, TipoRequisito> = {
  transform(valor: string): TipoRequisito {
    if (!esTipoRequisito(valor)) throw new BadRequestException(MENSAJE_TIPO_REQUISITO_INVALIDO);
    return valor;
  },
};

/** Panel de Recursos Humanos / Administrador (JWT obligatorio). */
@Controller('vinculacion')
@UseGuards(JwtAuthGuard, RrhhOAdminGuard)
export class VinculacionController {
  constructor(private readonly vinculaciones: VinculacionService) {}

  // POST /vinculacion  { nombreCompleto, numeroDocumento, correoElectronico, cargo, diasVigencia?, enviarCorreo? }
  @Post()
  crear(
    @Body(validarDto) datos: CrearVinculacionDto,
    @UsuarioActual() usuario: UsuarioSesion,
    @Req() req: Request,
  ) {
    return this.vinculaciones.crear(datos, usuario, this.vinculaciones.origenDe(req));
  }

  // GET /vinculacion  → todas, de la más reciente a la más antigua, con su % de progreso
  @Get()
  listar(@Req() req: Request) {
    return this.vinculaciones.listar(this.vinculaciones.origenDe(req));
  }

  // PATCH /vinculacion/5/regenerar-token  { diasVigencia?, enviarCorreo? }
  @Patch(':id/regenerar-token')
  regenerarToken(
    @Param('id', ParseIntPipe) id: number,
    @Body(validarDto) datos: RegenerarTokenDto,
    @Req() req: Request,
  ) {
    return this.vinculaciones.regenerarToken(id, datos, this.vinculaciones.origenDe(req));
  }

  // GET /vinculacion/5/documento/cedula → { nombre, mimeType, url, requiereToken }
  // URL firmada "inline" de Backblaze B2 (15 min) para revisar el documento del candidato.
  @Get(':id/documento/:tipoRequisito')
  accesoDocumento(
    @Param('id', ParseIntPipe) id: number,
    @Param('tipoRequisito', ParseTipoRequisito) tipo: TipoRequisito,
  ) {
    return this.vinculaciones.accesoDocumento(id, tipo);
  }

  // GET /vinculacion/5/documento/cedula/archivo → contenido (respaldo local sin B2, o descarga)
  @Get(':id/documento/:tipoRequisito/archivo')
  async archivoDocumento(
    @Param('id', ParseIntPipe) id: number,
    @Param('tipoRequisito', ParseTipoRequisito) tipo: TipoRequisito,
    @Res() res: Response,
  ) {
    const archivo = await this.vinculaciones.obtenerDocumento(id, tipo);
    res.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(archivo.nombre)}`,
    );
    if (archivo.tipo) res.type(archivo.tipo);
    if (archivo.tamano !== undefined) res.setHeader('Content-Length', archivo.tamano);
    await pipeline(archivo.contenido, res).catch(() => res.destroy());
  }

  // DELETE /vinculacion/5  → cancela: borra el registro (invalida el enlace) y sus archivos
  // de B2. 400 si ya está COMPLETADO.
  @Delete(':id')
  eliminar(@Param('id', ParseIntPipe) id: number, @UsuarioActual() usuario: UsuarioSesion) {
    return this.vinculaciones.eliminar(id, usuario);
  }
}
