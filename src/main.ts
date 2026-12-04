import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { configurarVistasHtml } from './common/vistas-html';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);

  app.enableCors({
    origin: true,
    credentials: true,
  });

  // Vistas de public/ con URLs limpias (/dashboard, /vinculacion, /) y sin caché de historial.
  // Debe registrarse antes de listen(): queda por delante de las rutas de la API.
  configurarVistasHtml(app);

  const port = process.env.PORT ?? 3000;

  await app.listen(port, '0.0.0.0');
  console.log(`Servidor corriendo en el puerto ${port}`);
}
bootstrap();
