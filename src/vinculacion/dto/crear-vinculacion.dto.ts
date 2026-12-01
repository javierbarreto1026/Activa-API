import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';
import {
  DIAS_VIGENCIA_MAXIMO,
  MENSAJE_CARGO,
  MENSAJE_CORREO,
  MENSAJE_NOMBRE_COMPLETO,
  MENSAJE_NUMERO_DOCUMENTO,
  PATRON_CARGO,
  PATRON_CORREO,
  PATRON_NOMBRE_COMPLETO,
  PATRON_NUMERO_DOCUMENTO,
} from '../vinculacion.utils';

/**
 * Sin espacios al inicio/final ni dobles. NFC: una tilde escrita como letra + acento
 * combinado ("a" + "´") pasa a ser un solo carácter ("á") y coincide con los patrones.
 */
const recortar = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.normalize('NFC').trim().replace(/\s+/g, ' ') : value;

/** "true"/"false" (formularios) → boolean; el resto se valida tal cual. */
export const aBooleano = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/**
 * POST /vinculacion
 * { nombreCompleto, numeroDocumento, correoElectronico, cargo, diasVigencia?, enviarCorreo? }
 */
export class CrearVinculacionDto {
  /** 5 a 100 caracteres, solo letras y espacios, nombre y apellido como mínimo. */
  @Transform(recortar)
  @Matches(PATRON_NOMBRE_COMPLETO, { message: MENSAJE_NOMBRE_COMPLETO })
  nombreCompleto!: string;

  /** 6 a 12 dígitos, no todos iguales. Se quitan puntos y espacios: "1.020.304" → "1020304". */
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.replace(/[\s.]/g, '') : value,
  )
  @Matches(PATRON_NUMERO_DOCUMENTO, { message: MENSAJE_NUMERO_DOCUMENTO })
  numeroDocumento!: string;

  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @Matches(PATRON_CORREO, { message: MENSAJE_CORREO })
  correoElectronico!: string;

  /** 3 a 80 caracteres, al menos 3 letras; también números, espacios, "-", "/" y ".". */
  @Transform(recortar)
  @Matches(PATRON_CARGO, { message: MENSAJE_CARGO })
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
