import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UploadedFile,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ArchivoMuyGrandeFilter } from '../documents/upload.config';
import { TokenVinculacionGuard } from './guards/token-vinculacion.guard';
import { opcionesSubidaVinculacion } from './vinculacion-upload.config';
import { VinculacionService } from './vinculacion.service';
import type { TipoRequisito } from './vinculacion.utils';

/**
 * Formulario del candidato: sin JWT, el acceso lo da exclusivamente el token del Magic Link.
 * Errores del token (campo `codigo`): 404 TOKEN_INVALIDO · 410 TOKEN_EXPIRADO ·
 * 409 VINCULACION_COMPLETADA.
 */
@Controller('vinculacion/publico')
export class VinculacionPublicoController {
  constructor(private readonly vinculaciones: VinculacionService) {}

  // GET /vinculacion/publico/:token → { nombreCompleto, cargo, estado, progreso, requisitos }
  @Get(':token')
  consultar(@Param('token') token: string) {
    return this.vinculaciones.consultarPublico(token);
  }

  // POST /vinculacion/publico/:token/documento/:tipoRequisito   multipart: file
  // tipoRequisito: cedula | hojaVida | soportesAcademicos | certificacionBancaria | selfieValidacion
  @Post(':token/documento/:tipoRequisito')
  @UseGuards(TokenVinculacionGuard) // antes de Multer: sin enlace vigente no se lee el archivo
  @UseFilters(ArchivoMuyGrandeFilter)
  @UseInterceptors(FileInterceptor('file', opcionesSubidaVinculacion))
  subirDocumento(
    @Param('token') token: string,
    // TokenVinculacionGuard ya comprobó que es uno de los 5 requisitos.
    @Param('tipoRequisito') tipoRequisito: TipoRequisito,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.vinculaciones.subirDocumento(token, tipoRequisito, file);
  }

  // POST /vinculacion/publico/:token/finalizar → 400 si falta algún requisito
  // Deja la vinculación COMPLETADO y envía la carta de bienvenida al correo del candidato.
  @Post(':token/finalizar')
  @HttpCode(HttpStatus.OK)
  finalizar(@Param('token') token: string) {
    return this.vinculaciones.finalizar(token);
  }
}
