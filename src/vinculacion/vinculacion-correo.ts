import { REQUISITOS_VINCULACION, ETIQUETAS_REQUISITO } from './vinculacion.utils';

function escaparHtml(t: string): string {
  return t
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface DatosCorreoVinculacion {
  nombreCompleto: string;
  cargo: string;
  enlace: string;
  fechaExpiracion: Date;
}

export const ASUNTO_CORREO_VINCULACION = 'Inicia tu proceso de vinculación | Activa Uniformes';

/** Correo con el Magic Link (mismo estilo que el de restablecimiento de contraseña). */
export function htmlCorreoVinculacion(datos: DatosCorreoVinculacion): string {
  const nombre = escaparHtml(datos.nombreCompleto);
  const cargo = escaparHtml(datos.cargo);
  const enlace = escaparHtml(datos.enlace);
  const vence = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota',
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(datos.fechaExpiracion);

  const requisitos = REQUISITOS_VINCULACION.map(
    (tipo) =>
      `<tr><td style="padding:8px 14px;color:#0c0c0c;border-bottom:1px solid #e5e7eb;">&#10003;&nbsp; ${ETIQUETAS_REQUISITO[tipo]}</td></tr>`,
  ).join('');

  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
</head>
<body style="margin:0;padding:0;background-color:#f3f4f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f3f4f6;">
  <tr><td align="center" style="padding:24px 12px;">
    <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;background-color:#ffffff;border:1px solid #e5e7eb;font-family:Arial,Helvetica,sans-serif;">
      <tr><td align="center" style="background-color:#0c0c0c;border-bottom:3px solid #c8102e;padding:28px 24px;">
        <img src="cid:logo-activa" alt="Activa Uniformes" width="56" height="56" style="display:block;margin:0 auto 12px auto;border:0;">
        <div style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:2px;">ACTIVA UNIFORMES</div>
        <div style="color:#a0a0a0;font-size:11px;letter-spacing:2px;margin-top:6px;">VINCULACIÓN DE PERSONAL</div>
      </td></tr>
      <tr><td style="padding:32px 32px 8px 32px;color:#333333;font-size:15px;line-height:1.6;">
        <p style="margin:0 0 16px 0;font-size:16px;color:#0c0c0c;">Hola, <strong>${nombre}</strong>:</p>
        <p style="margin:0;color:#555555;">Te damos la bienvenida al proceso de vinculación para el cargo de <strong>${cargo}</strong>. Para continuar, ingresa al siguiente enlace personal y carga los documentos solicitados:</p>
      </td></tr>
      <tr><td align="center" style="padding:24px 32px;">
        <a href="${enlace}" style="display:inline-block;background-color:#c8102e;color:#ffffff;text-decoration:none;font-weight:bold;font-size:15px;padding:14px 28px;letter-spacing:1px;">CARGAR MIS DOCUMENTOS</a>
      </td></tr>
      <tr><td style="padding:0 32px 20px 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid #e5e7eb;font-size:13px;">
          <tr><td style="background-color:#f8f9fa;padding:10px 14px;font-weight:bold;color:#0c0c0c;border-bottom:1px solid #e5e7eb;">Documentos requeridos</td></tr>
          ${requisitos}
          <tr><td style="padding:10px 14px;color:#6b7280;">Formatos aceptados: PDF, JPG, PNG o WebP. El enlace vence el <strong style="color:#0c0c0c;">${vence}</strong> (hora de Colombia).</td></tr>
        </table>
      </td></tr>
      <tr><td style="padding:0 32px 28px 32px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-left:3px solid #c8102e;background-color:#fdf2f4;">
          <tr><td style="padding:12px 16px;font-size:13px;line-height:1.6;color:#555555;">
            <strong style="color:#0c0c0c;">Aviso de seguridad.</strong> Este enlace es personal e intransferible: no lo compartas. Si no esperabas este mensaje, ignóralo y comunícate con el área de Recursos Humanos.
          </td></tr>
        </table>
      </td></tr>
      <tr><td align="center" style="background-color:#f8f9fa;border-top:1px solid #e5e7eb;padding:16px 24px;font-size:11px;color:#9ca3af;line-height:1.6;">
        © ${new Date().getFullYear()} Activa Uniformes S.A.S. · Todos los derechos reservados · Mensaje automático, por favor no responder
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>`;
}
