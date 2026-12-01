import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { UsuarioActual } from '../auth/decorators/usuario-actual.decorator';
import type { UsuarioSesion } from '../auth/usuario-sesion';
import { validarDto } from '../common/validacion';
import { JwtAuthGuard } from '../usuarios/jwt-auth.guard';
import { CrearVinculacionDto } from './dto/crear-vinculacion.dto';
import { RegenerarTokenDto } from './dto/regenerar-token.dto';
import { RrhhOAdminGuard } from './guards/rrhh-o-admin.guard';
import { VinculacionService } from './vinculacion.service';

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

  // DELETE /vinculacion/5  (no se permite si ya está COMPLETADO)
  @Delete(':id')
  eliminar(@Param('id', ParseIntPipe) id: number) {
    return this.vinculaciones.eliminar(id);
  }
}
