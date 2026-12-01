import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { puedeAcceder, type UsuarioSesion } from '../../auth/usuario-sesion';
import { AREA_VINCULACION } from '../vinculacion.utils';

/**
 * Panel de vinculaciones: solo administradores o usuarios del área de Recursos Humanos.
 * Usar después de JwtAuthGuard (necesita `req.user`).
 */
@Injectable()
export class RrhhOAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const { user } = context.switchToHttp().getRequest<{ user?: UsuarioSesion }>();
    if (user && puedeAcceder(user, AREA_VINCULACION)) return true;

    throw new ForbiddenException(
      'Solo Recursos Humanos o un Administrador pueden gestionar las vinculaciones de personal.',
    );
  }
}
