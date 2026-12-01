import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  type ValueTransformer,
} from 'typeorm';
import { Usuario } from '../../usuarios/usuario.entity';
import {
  AREA_VINCULACION,
  ESTADOS_VINCULACION,
  requisitoVacio,
  type EstadoRequisito,
  type EstadoVinculacion,
} from '../vinculacion.utils';

/**
 * Los requisitos se guardan como JSON en columnas TEXT ('simple-json'): TypeORM serializa
 * y parsea el valor él mismo. Se evita el tipo JSON nativo porque en MariaDB es un alias de
 * LONGTEXT y `synchronize` lo detectaría como "cambiado" en cada arranque (ver app.module.ts).
 *
 * JSON no tiene tipo fecha: `fechaCarga` vuelve de la BD como texto ISO y aquí se
 * convierte de nuevo en Date.
 */
const requisitoTransformer: ValueTransformer = {
  to: (valor?: EstadoRequisito | null): EstadoRequisito => valor ?? requisitoVacio(),
  from: (
    valor?: (Omit<EstadoRequisito, 'fechaCarga'> & { fechaCarga?: string | Date | null }) | null,
  ): EstadoRequisito => {
    if (!valor || typeof valor !== 'object') return requisitoVacio();
    return {
      cargado: valor.cargado === true,
      keyB2: valor.keyB2 ?? null,
      nombreArchivo: valor.nombreArchivo ?? null,
      fechaCarga: valor.fechaCarga ? new Date(valor.fechaCarga) : null,
      ruta: valor.ruta ?? null,
    };
  },
};

const columnaRequisito = { type: 'simple-json', transformer: requisitoTransformer } as const;

/** Solicitud de vinculación (onboarding) de un candidato, accesible por Magic Link. */
@Entity('vinculaciones')
@Index(['createdAt'])
@Index(['numeroDocumento'])
export class Vinculacion {
  @PrimaryGeneratedColumn()
  id!: number;

  /** Token del Magic Link (64 caracteres hex). Se reemplaza al regenerar el enlace. */
  @Column({ type: 'varchar', length: 64, unique: true })
  token!: string;

  @Column({ type: 'varchar', length: 150 })
  nombreCompleto!: string;

  @Column({ type: 'varchar', length: 30 })
  numeroDocumento!: string;

  @Column({ type: 'varchar', length: 150 })
  correoElectronico!: string;

  @Column({ type: 'varchar', length: 100 })
  cargo!: string;

  @Column({ type: 'varchar', length: 50, default: AREA_VINCULACION })
  areaDestino!: string;

  @Column({ type: 'enum', enum: ESTADOS_VINCULACION, default: 'PENDIENTE' })
  estado!: EstadoVinculacion;

  @Column({ type: 'datetime' })
  fechaExpiracion!: Date;

  @Column({ type: 'datetime', nullable: true })
  fechaCompletado!: Date | null;

  /* ------------------- Los 5 requisitos obligatorios ------------------- */

  @Column(columnaRequisito)
  cedula!: EstadoRequisito;

  @Column(columnaRequisito)
  hojaVida!: EstadoRequisito;

  @Column(columnaRequisito)
  soportesAcademicos!: EstadoRequisito;

  @Column(columnaRequisito)
  certificacionBancaria!: EstadoRequisito;

  @Column(columnaRequisito)
  selfieValidacion!: EstadoRequisito;

  /* -------------------------------------------------------------------- */

  /** Usuario de RRHH o administrador que generó el enlace. */
  @Column({ type: 'int' })
  creadoPorId!: number;

  // Los usuarios se eliminan con borrado lógico, así que la clave foránea siempre es válida.
  @ManyToOne(() => Usuario)
  @JoinColumn({ name: 'creadoPorId' })
  creadoPor?: Usuario;

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
