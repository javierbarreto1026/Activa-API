import { Test, TestingModule } from '@nestjs/testing';
import { CanActivate, ExecutionContext, INestApplication, Injectable } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import request from 'supertest';
import { jest } from '@jest/globals';
import { JwtAuthGuard } from './../src/usuarios/jwt-auth.guard';
import { DocumentsController } from './../src/documents/documents.controller';
import { DocumentsService } from './../src/documents/documents.service';
import { Documento } from './../src/documents/documento.entity';
import { AlmacenamientoService } from './../src/storage/almacenamiento.service';
import { FoldersService } from './../src/folders/folders.service';
import { AuditService } from './../src/audit/audit.service';

/**
 * Sustituye a JwtAuthGuard: toma el usuario de la cabecera x-test-user
 * (JSON codificado con encodeURIComponent: las cabeceras HTTP son latin1).
 */
@Injectable()
class UsuarioDePrueba implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx
      .switchToHttp()
      .getRequest<{ headers: Record<string, string>; user?: unknown }>();
    if (!req.headers['x-test-user']) return false;
    req.user = JSON.parse(decodeURIComponent(req.headers['x-test-user']));
    return true;
  }
}

const cabeceraUsuario = (u: object) => encodeURIComponent(JSON.stringify(u));
const ADMIN = cabeceraUsuario({
  id: 1,
  nombre: 'Admin',
  rol: 'Administrador',
  departamento: 'Gerencia',
});
const ANA_SST = cabeceraUsuario({ id: 2, nombre: 'Ana', rol: 'usuario', departamento: 'SST' });
const LUIS_CONTA = cabeceraUsuario({
  id: 3,
  nombre: 'Luis',
  rol: 'usuario',
  departamento: 'CONTABILIDAD',
});

const DOCUMENTOS: Record<number, Partial<Documento>> = {
  7: { id: 7, nombreOriginal: 'balance.xlsx', departamento: 'Contabilidad' },
  8: { id: 8, nombreOriginal: 'matriz-riesgos.pdf', departamento: 'SST' },
};

describe('DELETE /documents/:id (todos los roles, aislado por área)', () => {
  let app: INestApplication;
  const repositorio = {
    findOne: jest.fn(({ where }: { where: { id: number } }) =>
      Promise.resolve(DOCUMENTOS[where.id] ?? null),
    ),
    delete: jest.fn(() => Promise.resolve({ affected: 1 })),
  };
  const almacenamiento = { eliminar: jest.fn(() => Promise.resolve()) };
  const auditoria = { registrar: jest.fn(() => Promise.resolve()) };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [DocumentsController],
      providers: [
        DocumentsService,
        { provide: getRepositoryToken(Documento), useValue: repositorio },
        { provide: AlmacenamientoService, useValue: almacenamiento },
        { provide: FoldersService, useValue: {} },
        { provide: AuditService, useValue: auditoria },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(UsuarioDePrueba)
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => jest.clearAllMocks());

  it('sin sesión no se puede eliminar', async () => {
    await request(app.getHttpServer()).delete('/documents/8').expect(403);
    expect(repositorio.delete).not.toHaveBeenCalled();
  });

  it('un usuario no administrador elimina un documento de su misma área', async () => {
    await request(app.getHttpServer())
      .delete('/documents/8')
      .set('x-test-user', ANA_SST)
      .expect(200);

    expect(repositorio.delete).toHaveBeenCalledWith(8);
    expect(almacenamiento.eliminar).toHaveBeenCalledWith(DOCUMENTOS[8]);
    expect(auditoria.registrar).toHaveBeenCalledWith({
      usuarioId: 2,
      accion: 'DELETE_DOCUMENT',
      departamento: 'SST',
      detalles: 'Eliminó "matriz-riesgos.pdf" (documento 8)',
    });
  });

  it('un usuario no administrador recibe 403 al eliminar un documento de otra área', async () => {
    await request(app.getHttpServer())
      .delete('/documents/7')
      .set('x-test-user', ANA_SST)
      .expect(403);

    expect(repositorio.delete).not.toHaveBeenCalled();
    expect(almacenamiento.eliminar).not.toHaveBeenCalled();
    expect(auditoria.registrar).not.toHaveBeenCalled();
  });

  it('el área se compara sin distinguir mayúsculas ni tildes', async () => {
    await request(app.getHttpServer())
      .delete('/documents/7')
      .set('x-test-user', LUIS_CONTA)
      .expect(200);
    expect(repositorio.delete).toHaveBeenCalledWith(7);
  });

  it('el administrador elimina documentos de cualquier área', async () => {
    await request(app.getHttpServer()).delete('/documents/7').set('x-test-user', ADMIN).expect(200);
    expect(auditoria.registrar).toHaveBeenCalledWith(
      expect.objectContaining({ usuarioId: 1, accion: 'DELETE_DOCUMENT' }),
    );
  });

  it('responde 404 si el documento no existe y 400 si el id no es numérico', async () => {
    await request(app.getHttpServer())
      .delete('/documents/99')
      .set('x-test-user', ANA_SST)
      .expect(404);
    await request(app.getHttpServer())
      .delete('/documents/abc')
      .set('x-test-user', ANA_SST)
      .expect(400);
    expect(repositorio.delete).not.toHaveBeenCalled();
  });
});
