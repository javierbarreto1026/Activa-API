import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { DIAS_VIGENCIA_MAXIMO } from '../vinculacion.utils';
import { aBooleano } from './crear-vinculacion.dto';

/** PATCH /vinculacion/:id/regenerar-token   { diasVigencia?, enviarCorreo? } (cuerpo opcional) */
export class RegenerarTokenDto {
  /** Días de vigencia del nuevo enlace (por defecto 7). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DIAS_VIGENCIA_MAXIMO)
  diasVigencia?: number;

  /** Reenviar el nuevo enlace por correo al candidato (por defecto sí). */
  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean()
  enviarCorreo?: boolean;
}
