import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';

/**
 * Vistas HTML del portal con URLs limpias (sin ".html") y sin caché de historial.
 *
 * - `/dashboard.html` → 301 → `/dashboard` (se conserva la query, p. ej. `?token=...`);
 *   `/index.html` → 301 → `/`.
 * - `/` y `/login` sirven `login.html`; `/dashboard` y `/vinculacion` sus archivos.
 * - Las vistas se envían con `Cache-Control: no-store` para que Atrás/Adelante no muestre
 *   una copia guardada del dashboard sin volver a pasar por el servidor.
 *
 * `GET /vinculacion` también es un endpoint de la API (lista del dashboard). Por eso la vista
 * solo se sirve a las navegaciones del navegador (que prefieren `text/html`); un `fetch`
 * (`Accept: *\/*`) o un cliente sin `Accept` sigue llegando al controlador. Esa es la razón de
 * no usar `extensions: ['html']` de express.static: resolvería `/vinculacion` siempre al HTML.
 */

export const CARPETA_PUBLICA = join(process.cwd(), 'public');

/** Vista que se muestra en la raíz del sitio. */
const VISTA_RAIZ = 'login';

/** Rutas `.html` que no son vistas propias y redirigen a la raíz. */
const ALIAS_DE_RAIZ = new Set(['index']);

const CABECERAS_SIN_CACHE: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  Pragma: 'no-cache',
  Expires: '0',
};

function sinCache(res: Response): void {
  res.set(CABECERAS_SIN_CACHE);
}

/** Nombres (sin extensión) de los .html de `public/`, salvo los alias de la raíz. */
function leerVistas(carpeta: string): Set<string> {
  return new Set(
    readdirSync(carpeta)
      .filter((f) => f.toLowerCase().endsWith('.html'))
      .map((f) => f.slice(0, -'.html'.length))
      .filter((nombre) => !ALIAS_DE_RAIZ.has(nombre)),
  );
}

/** Query string original (con "?") o cadena vacía. */
function queryDe(req: Request): string {
  const i = req.originalUrl.indexOf('?');
  return i === -1 ? '' : req.originalUrl.slice(i);
}

const esLectura = (req: Request) => req.method === 'GET' || req.method === 'HEAD';

/** Navegación del navegador: prefiere HTML antes que JSON (un fetch con `*\/*` no). */
const prefiereHtml = (req: Request) => req.accepts(['json', 'html']) === 'html';

export function configurarVistasHtml(
  app: NestExpressApplication,
  carpeta: string = CARPETA_PUBLICA,
): void {
  const vistas = leerVistas(carpeta);

  // 1. `/x.html` → 301 → `/x`. Solo para vistas conocidas: el destino se arma con un nombre
  //    de la lista, nunca con la ruta pedida (evita redirecciones abiertas tipo `//otro.com`).
  app.use((req: Request, res: Response, next: NextFunction) => {
    const m = esLectura(req) ? /^\/([\w-]+)\.html$/i.exec(req.path) : null;
    if (!m) return next();
    const nombre = m[1];
    if (ALIAS_DE_RAIZ.has(nombre.toLowerCase())) return res.redirect(301, `/${queryDe(req)}`);
    if (!vistas.has(nombre)) return next();
    return res.redirect(301, `/${nombre}${queryDe(req)}`);
  });

  // 2. Rutas limpias → archivo HTML, sin caché.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const m = esLectura(req) ? /^\/([\w-]*)$/.exec(req.path) : null;
    const nombre = m ? m[1] || VISTA_RAIZ : null;
    if (!nombre || !vistas.has(nombre)) return next();
    // La misma URL responde HTML o JSON según Accept: que ninguna caché las mezcle.
    res.vary('Accept');
    if (!prefiereHtml(req)) return next();
    sinCache(res);
    return res.sendFile(
      `${nombre}.html`,
      { root: carpeta, lastModified: false, etag: false },
      (err) => {
        if (err) next(err);
      },
    );
  });

  // 3. Recursos estáticos (css, js, imágenes). Sin index: `/` lo resuelve el paso 2.
  app.useStaticAssets(carpeta, {
    index: false,
    setHeaders: (res, ruta) => {
      if (ruta.toLowerCase().endsWith('.html')) sinCache(res as Response);
    },
  });
}
