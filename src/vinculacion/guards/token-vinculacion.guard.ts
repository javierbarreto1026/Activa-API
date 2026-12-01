import { BadRequestException, CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { VinculacionService } from '../vinculacion.service';
import { esTipoRequisito, MENSAJE_TIPO_REQUISITO_INVALIDO } from '../vinculacion.utils';

/**
 * Subida pública de documentos: valida el requisito y el Magic Link ANTES de que Multer
 * cargue el archivo en memoria (los guards se ejecutan antes que los interceptores).
 * Así, nadie sin un enlace vigente puede hacer que el servidor reciba archivos de 35 MB.
 * El servicio vuelve a validar el token dentro de la transacción.
 */
@Injectable()
export class TokenVinculacionGuard implements CanActivate {
  constructor(private readonly vinculaciones: VinculacionService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { params } = context.switchToHttp().getRequest<Request>();
    const tipo = String(params.tipoRequisito ?? '');
    if (!esTipoRequisito(tipo)) {
      throw new BadRequestException(MENSAJE_TIPO_REQUISITO_INVALIDO);
    }
    await this.vinculaciones.obtenerVigentePorToken(String(params.token ?? ''));
    return true;
  }
}
