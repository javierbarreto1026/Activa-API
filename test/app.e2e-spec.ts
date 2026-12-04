import { Test, TestingModule } from '@nestjs/testing';
import { Controller, Get } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { AppController } from './../src/app.controller';
import { getRepositoryToken } from '@nestjs/typeorm';
import { Usuario } from './../src/usuarios/usuario.entity';
import { configurarVistasHtml } from './../src/common/vistas-html';
import { jest } from '@jest/globals';

/** Simula `GET /vinculacion` de la API, que comparte ruta con la vista del candidato. */
@Controller('vinculacion')
class VinculacionApiFalsa {
  @Get()
  listar() {
    return [{ id: 1 }];
  }
}

const NAVEGADOR = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8';
const SIN_CACHE = 'no-store, no-cache, must-revalidate, proxy-revalidate';

describe('Vistas HTML con URLs limpias (e2e)', () => {
  let app: NestExpressApplication;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      controllers: [AppController, VinculacionApiFalsa],
      providers: [
        {
          provide: getRepositoryToken(Usuario),
          useValue: {
            findOne: jest.fn().mockImplementation(() => Promise.resolve(null)),
          },
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    configurarVistasHtml(app);
    await app.init();
  });

  afterEach(async () => {
    if (app) {
      await app.close();
    }
  });

  it('/ (GET) muestra el login sin caché', async () => {
    const res = await request(app.getHttpServer()).get('/').set('Accept', NAVEGADOR).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('login.js');
    expect(res.headers['cache-control']).toBe(SIN_CACHE);
    expect(res.headers['pragma']).toBe('no-cache');
  });

  it.each(['/login', '/dashboard', '/vinculacion'])('%s sirve su HTML sin caché', async (ruta) => {
    const res = await request(app.getHttpServer()).get(ruta).set('Accept', NAVEGADOR).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.headers['cache-control']).toBe(SIN_CACHE);
  });

  it.each([
    ['/dashboard.html', '/dashboard'],
    ['/login.html', '/login'],
    ['/index.html', '/'],
    ['/vinculacion.html?token=abc123', '/vinculacion?token=abc123'],
  ])('%s redirige con 301 a %s', (desde, hacia) => {
    return request(app.getHttpServer()).get(desde).expect(301).expect('Location', hacia);
  });

  it('/vinculacion?token=... conserva la query y sirve la vista', async () => {
    const res = await request(app.getHttpServer())
      .get('/vinculacion?token=abc123')
      .set('Accept', NAVEGADOR)
      .expect(200);
    expect(res.text).toContain('vinculacion.js');
  });

  it('GET /vinculacion de la API (fetch) sigue devolviendo JSON', async () => {
    const res = await request(app.getHttpServer())
      .get('/vinculacion')
      .set('Accept', '*/*')
      .expect(200);
    expect(res.body).toEqual([{ id: 1 }]);
    expect(res.headers['vary']).toMatch(/Accept/);
  });

  it('no redirige rutas .html que no son vistas (sin redirección abierta)', async () => {
    await request(app.getHttpServer()).get('//evil.com/x.html').expect(404);
    await request(app.getHttpServer()).get('/no-existe.html').expect(404);
  });

  it('los recursos estáticos se siguen sirviendo', async () => {
    const res = await request(app.getHttpServer()).get('/dashboard.css').expect(200);
    expect(res.headers['content-type']).toMatch(/text\/css/);
  });

  it('las rutas desconocidas ya no devuelven index.html', () => {
    return request(app.getHttpServer()).get('/cualquier-cosa').set('Accept', NAVEGADOR).expect(404);
  });
});
