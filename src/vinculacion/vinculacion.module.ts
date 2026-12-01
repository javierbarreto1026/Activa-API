import { Module } from '@nestjs/common';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailerModule } from '@nestjs-modules/mailer';
import { AuditModule } from '../audit/audit.module';
import { StorageModule } from '../storage/storage.module';
import { Vinculacion } from './entities/vinculacion.entity';
import { RrhhOAdminGuard } from './guards/rrhh-o-admin.guard';
import { TokenVinculacionGuard } from './guards/token-vinculacion.guard';
import { VinculacionPublicoController } from './vinculacion-publico.controller';
import { VinculacionController } from './vinculacion.controller';
import { VinculacionService } from './vinculacion.service';

@Module({
  imports: [
    // JwtAuthGuard (AuthGuard('jwt')) necesita AuthModuleOptions, que lo provee PassportModule.
    PassportModule.register({ defaultStrategy: 'jwt' }),
    TypeOrmModule.forFeature([Vinculacion]),
    StorageModule,
    MailerModule,
    AuditModule,
  ],
  // El controlador público va primero: sus rutas "vinculacion/publico/..." se registran
  // antes que las del panel ("vinculacion/:id").
  controllers: [VinculacionPublicoController, VinculacionController],
  providers: [VinculacionService, RrhhOAdminGuard, TokenVinculacionGuard],
})
export class VinculacionModule {}
