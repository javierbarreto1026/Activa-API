import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DIAS_VIGENCIA_MAXIMO } from '../vinculacion.utils';

const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : value;

/** "true"/"false" (formularios) → boolean; el resto se valida tal cual. */
export const aBooleano = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/**
 * POST /vinculacion
 * { nombreCompleto, numeroDocumento, correoElectronico, cargo, diasVigencia?, enviarCorreo? }
 */
export class CrearVinculacionDto {
  @Transform(recortar)
  @IsString()
  @IsNotEmpty({ message: 'El nombre completo es obligatorio.' })
  @MaxLength(150)
  nombreCompleto!: string;

  /** Sin puntos ni espacios: "1.020.304.050" → "1020304050". */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/[\s.]/g, '').toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z0-9-]{4,20}$/, {
    message:
      'El número de documento debe tener entre 4 y 20 caracteres (letras, números o guiones).',
  })
  numeroDocumento!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail({}, { message: 'El correo electrónico no es válido.' })
  @MaxLength(150)
  correoElectronico!: string;

  @Transform(recortar)
  @IsString()
  @IsNotEmpty({ message: 'El cargo es obligatorio.' })
  @MaxLength(100)
  cargo!: string;

  /** Días de vigencia del enlace (por defecto 7). */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(DIAS_VIGENCIA_MAXIMO)
  diasVigencia?: number;

  /** Enviar el enlace por correo al candidato (por defecto sí). */
  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean()
  enviarCorreo?: boolean;
}
