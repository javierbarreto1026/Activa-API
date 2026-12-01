/* ==========================================================================
   Activa Uniformes · Panel · Vinculación de personal (onboarding)

   Modal #modalVinculacion, visible para administradores y para el área de
   Recursos Humanos (el backend lo exige con RrhhOAdminGuard):
   1. Nueva vinculación   → POST  /vinculacion  y botón "Copiar enlace".
   2. Seguimiento         → GET   /vinculacion  (avance 0/5 a 5/5 y estado)
                            PATCH /vinculacion/:id/regenerar-token  (renovar)
                            GET   /vinculacion/:id/documento/:tipo  (ver archivo en B2)

   Depende de lo que define el <script> principal de dashboard.html (que se
   carga antes): $, esc, norm, iniciales, aviso, authHeaders, jsonHeaders,
   cerrarSesion, mensajeError, esAdmin, normalizarDepartamento, fmtFechaHora,
   sesion y API_BASE.
   ========================================================================== */

const API_VINCULACION = `${API_BASE}/vinculacion`;

/** Igual que REQUISITOS_VINCULACION en src/vinculacion/vinculacion.utils.ts. */
const VIN_REQUISITOS = ['cedula', 'hojaVida', 'soportesAcademicos', 'certificacionBancaria', 'selfieValidacion'];

const VIN_ESTADOS = {
    PENDIENTE: 'Pendiente',
    EN_PROGRESO: 'En progreso',
    COMPLETADO: 'Completado',
    EXPIRADO: 'Expirado',
};

const VIN_ICO_COPIAR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>';
const VIN_ICO_RENOVAR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const VIN_ICO_DOCS = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>';
const VIN_ICO_OK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
const VIN_ICO_PENDIENTE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/></svg>';
const VIN_ICO_CANCELAR = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
const VIN_ICO_VACIO = '<svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>';

const estadoVin = {
    lista: [],
    cargando: false,
    q: '',
    filtro: '',
    /** IDs con la lista de documentos desplegada (se conserva al refrescar). */
    abiertas: new Set(),
    creando: false,
};

/** Administradores y usuarios del área de Recursos Humanos. */
function puedeGestionarVinculaciones() {
    if (!sesion) return false;
    return esAdmin() || normalizarDepartamento(sesion.departamento) === 'Recursos Humanos';
}

/* ------------------------------- Modal y pestañas ------------------------------- */

function abrirVinculacion() {
    const dlg = $('modalVinculacion');
    if (!dlg.open) dlg.showModal();
    cambiarPestanaVin('nueva');
    cargarVinculaciones(); // también actualiza el contador de la pestaña de seguimiento
}

function cerrarVinculacion() {
    if (estadoVin.creando) return;
    $('modalVinculacion').close();
}

function cambiarPestanaVin(cual, enfocar = false) {
    const nueva = cual === 'nueva';
    const tabs = [[$('vinTabNueva'), $('vinPanelNueva'), nueva], [$('vinTabSeguimiento'), $('vinPanelSeguimiento'), !nueva]];
    tabs.forEach(([tab, panel, activa]) => {
        tab.setAttribute('aria-selected', String(activa));
        tab.tabIndex = activa ? 0 : -1;
        panel.hidden = !activa;
        if (activa && enfocar) tab.focus();
    });
    if (nueva && !$('vinResultado').hidden) $('btnVinCopiar').focus();
    else if (nueva) $('vinNombre').focus();
}

/* --------------------------- Validación del formulario --------------------------- */

const vinRecortar = (v) => String(v || '').normalize('NFC').trim().replace(/\s+/g, ' ');

/**
 * Mismas reglas y mensajes que src/vinculacion/vinculacion.utils.ts (el backend vuelve a
 * validar). Cada patrón incluye la longitud permitida.
 */
const VIN_VALIDACIONES = {
    vinNombre: {
        normalizar: vinRecortar,
        patron: /^(?=.{5,100}$)[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+(?:\s+[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)+$/,
        mensaje: 'Ingresa un nombre y apellido válidos (solo letras y espacios)',
    },
    vinDocumento: {
        normalizar: (v) => String(v || '').replace(/\D/g, ''),
        patron: /^(?!(\d)\1+$)\d{6,12}$/,
        mensaje: 'Ingresa un número de documento válido entre 6 y 12 dígitos',
    },
    vinCorreo: {
        normalizar: (v) => String(v || '').toLowerCase().trim(),
        patron: /^(?=.{6,150}$)[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/,
        mensaje: 'Ingresa un correo electrónico válido',
    },
    vinCargo: {
        normalizar: vinRecortar,
        patron: /^(?=.{3,80}$)(?=(?:.*[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]){3,})[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\s/.-]+$/,
        mensaje: 'Ingresa un cargo válido (ej. Auxiliar Contable, Operario de Confección)',
    },
};

/** Campos que ya mostraron su validación (al salir de ellos o al intentar enviar). */
const vinTocados = new Set();

/** Valida un campo, pinta (o quita) su error y devuelve el valor normalizado o `null`. */
function validarCampoVin(id) {
    const regla = VIN_VALIDACIONES[id];
    const valor = regla.normalizar($(id).value);
    const valido = regla.patron.test(valor);
    const mostrar = !valido && vinTocados.has(id);

    $(id).setAttribute('aria-invalid', String(mostrar));
    $(`${id}Error`).textContent = mostrar ? regla.mensaje : '';
    $(`${id}Error`).hidden = !mostrar;
    return valido ? valor : null;
}

function limpiarValidacionVin() {
    vinTocados.clear();
    Object.keys(VIN_VALIDACIONES).forEach((id) => {
        $(id).removeAttribute('aria-invalid');
        $(`${id}Error`).textContent = '';
        $(`${id}Error`).hidden = true;
    });
}

/** Valida los 4 campos (mostrando todos los errores) y enfoca el primero inválido. */
function datosValidosVin() {
    const datos = {};
    let primeroInvalido = null;
    Object.keys(VIN_VALIDACIONES).forEach((id) => {
        vinTocados.add(id);
        datos[id] = validarCampoVin(id);
        if (datos[id] === null && !primeroInvalido) primeroInvalido = id;
    });
    if (primeroInvalido) {
        $(primeroInvalido).focus();
        return null;
    }
    return datos;
}

/* ------------------------------- Nueva vinculación ------------------------------- */

function mostrarErrorFormVin(mensaje) {
    const p = $('vinErrorForm');
    p.textContent = mensaje || '';
    p.hidden = !mensaje;
}

async function crearVinculacion(e) {
    e.preventDefault();
    if (estadoVin.creando) return;
    mostrarErrorFormVin('');

    // Sin los 4 campos válidos no se hace la petición POST /vinculacion.
    const validos = datosValidosVin();
    if (!validos) return;

    const datos = {
        nombreCompleto: validos.vinNombre,
        numeroDocumento: validos.vinDocumento,
        correoElectronico: validos.vinCorreo,
        cargo: validos.vinCargo,
        diasVigencia: Number($('vinVigencia').value) || 7,
        enviarCorreo: $('vinEnviarCorreo').checked,
    };

    const btn = $('btnVinGenerar');
    estadoVin.creando = true;
    btn.disabled = true;
    btn.textContent = 'Generando enlace…';
    try {
        const res = await fetch(API_VINCULACION, { method: 'POST', headers: jsonHeaders(), body: JSON.stringify(datos) });
        if (res.status === 401) { cerrarSesion(); return; }
        if (!res.ok) {
            mostrarErrorFormVin(await mensajeError(res, 'No se pudo generar el enlace de vinculación.'));
            return;
        }
        const v = await res.json();
        mostrarResultadoVin(v, datos.enviarCorreo);
        cargarVinculaciones();
    } catch (err) {
        console.error('Error al crear la vinculación:', err);
        mostrarErrorFormVin('No se pudo conectar con el servidor. Inténtalo de nuevo.');
    } finally {
        estadoVin.creando = false;
        btn.disabled = false;
        btn.textContent = 'Generar enlace';
    }
}

function mostrarResultadoVin(v, pidioCorreo) {
    const vence = fmtFechaHora(new Date(v.fechaExpiracion));
    let correo;
    if (v.correoEnviado) correo = `También lo enviamos a ${v.correoElectronico}.`;
    else if (pidioCorreo) correo = 'No se pudo enviar el correo: compártelo tú por WhatsApp o correo.';
    else correo = 'Compártelo con el candidato por WhatsApp o correo.';

    $('vinResultadoTitulo').textContent = `Enlace generado para ${v.nombreCompleto}`;
    $('vinResultadoTexto').textContent = `${v.cargo} · Vence el ${vence}. ${correo}`;
    $('vinEnlace').value = v.enlace || '';
    restaurarBotonCopiar($('btnVinCopiar'));

    $('formVinculacion').hidden = true;
    $('vinResultado').hidden = false;
    $('btnVinCopiar').focus();
}

function nuevaVinculacion() {
    $('formVinculacion').reset(); // el evento "reset" limpia también los errores
    mostrarErrorFormVin('');
    $('vinResultado').hidden = true;
    $('formVinculacion').hidden = false;
    $('vinNombre').focus();
}

/* ------------------------------------ Copiar ------------------------------------ */

async function copiarTexto(texto) {
    try {
        await navigator.clipboard.writeText(texto);
        return true;
    } catch { /* sin permiso o sin HTTPS: se usa el método clásico */ }

    // Dentro del <dialog> modal: fuera de él la página está inerte y no se puede seleccionar.
    const area = document.createElement('textarea');
    area.value = texto;
    area.setAttribute('readonly', '');
    area.className = 'vin-copia-oculta';
    $('modalVinculacion').append(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    area.remove();
    return ok;
}

function restaurarBotonCopiar(btn) {
    clearTimeout(btn._temporizador);
    btn.classList.remove('is-copiado');
    if (btn.dataset.html) btn.innerHTML = btn.dataset.html;
}

async function copiarEnlaceVin(btn, enlace) {
    if (!enlace) return;
    if (!(await copiarTexto(enlace))) {
        aviso('No se pudo copiar automáticamente. Selecciona el enlace y cópialo manualmente.');
        return;
    }
    if (!btn.dataset.html) btn.dataset.html = btn.innerHTML;
    btn.innerHTML = `${VIN_ICO_OK}<span>¡Copiado!</span>`;
    btn.classList.add('is-copiado');
    clearTimeout(btn._temporizador);
    btn._temporizador = setTimeout(() => restaurarBotonCopiar(btn), 2000);
}

/* ------------------------------ Seguimiento (lista) ------------------------------ */

async function cargarVinculaciones() {
    if (estadoVin.cargando) return;
    estadoVin.cargando = true;
    if (!estadoVin.lista.length) {
        $('vinLista').innerHTML = Array.from({ length: 3 }, () => '<li class="vin-item vin-skeleton" aria-hidden="true"><div></div><div></div></li>').join('');
        $('vinEstado').innerHTML = '';
    }
    try {
        const res = await fetch(API_VINCULACION, { headers: authHeaders(), cache: 'no-store' });
        if (res.status === 401) { cerrarSesion(); return; }
        if (!res.ok) throw new Error(await mensajeError(res, 'No se pudo cargar el seguimiento.'));
        estadoVin.lista = await res.json();
        pintarVinculaciones();
    } catch (err) {
        console.error('Error al cargar las vinculaciones:', err);
        $('vinLista').innerHTML = '';
        $('vinEstado').innerHTML = `<div class="state state-sm">${VIN_ICO_VACIO}<h3>No pudimos cargar el seguimiento</h3><p>${esc(err.message || 'Revisa la conexión con la API.')}</p><div class="state-actions"><button type="button" class="btn-primary btn-sm" data-vin-reintentar>Reintentar</button></div></div>`;
    } finally {
        estadoVin.cargando = false;
    }
}

function vinculacionesFiltradas() {
    const q = norm(estadoVin.q).trim();
    return estadoVin.lista.filter((v) => {
        if (estadoVin.filtro && v.estado !== estadoVin.filtro) return false;
        if (!q) return true;
        return [v.nombreCompleto, v.numeroDocumento, v.cargo, v.correoElectronico].some((c) => norm(c).includes(q));
    });
}

function pintarVinculaciones() {
    const activas = estadoVin.lista.filter((v) => v.estado === 'PENDIENTE' || v.estado === 'EN_PROGRESO').length;
    $('vinContador').textContent = String(estadoVin.lista.length);
    $('vinContador').title = `${activas} en curso`;

    const filas = vinculacionesFiltradas();
    $('vinLista').innerHTML = filas.map(htmlVinculacion).join('');

    if (filas.length) {
        $('vinEstado').innerHTML = '';
    } else if (estadoVin.lista.length) {
        $('vinEstado').innerHTML = `<div class="state state-sm">${VIN_ICO_VACIO}<h3>Sin resultados</h3><p>Ningún candidato coincide con la búsqueda o el estado seleccionado.</p></div>`;
    } else {
        $('vinEstado').innerHTML = `<div class="state state-sm">${VIN_ICO_VACIO}<h3>Aún no hay vinculaciones</h3><p>Crea la primera en la pestaña «Nueva vinculación».</p></div>`;
    }
}

function htmlVinculacion(v) {
    const total = v.totalRequisitos || VIN_REQUISITOS.length;
    const cargados = v.requisitosCargados || 0;
    const abierta = estadoVin.abiertas.has(v.id);
    const estado = VIN_ESTADOS[v.estado] ? v.estado : 'PENDIENTE';

    let fecha;
    if (estado === 'COMPLETADO' && v.fechaCompletado) fecha = `Completado el ${fmtFechaHora(new Date(v.fechaCompletado))}`;
    else if (estado === 'EXPIRADO') fecha = `Venció el ${fmtFechaHora(new Date(v.fechaExpiracion))}`;
    else fecha = `Vence el ${fmtFechaHora(new Date(v.fechaExpiracion))}`;
    const creador = v.creadoPor && v.creadoPor.nombre ? ` · Creado por ${esc(v.creadoPor.nombre)}` : '';

    const acciones = [];
    if (v.enlace) {
        acciones.push(`<button type="button" class="action-link" data-vin-copiar="${v.id}" title="Copiar enlace">${VIN_ICO_COPIAR}<span class="act-txt">Copiar enlace</span></button>`);
    }
    if (estado === 'EXPIRADO') {
        acciones.push(`<button type="button" class="action-link is-renovar" data-vin-renovar="${v.id}" title="Renovar enlace">${VIN_ICO_RENOVAR}<span class="act-txt">Renovar enlace</span></button>`);
    }
    acciones.push(`<button type="button" class="action-link" data-vin-docs="${v.id}" aria-expanded="${abierta}" aria-controls="vinDocs${v.id}" title="Documentos cargados">${VIN_ICO_DOCS}<span class="act-txt">Documentos</span></button>`);
    // Una vinculación completada forma parte del expediente del empleado: no se cancela.
    if (estado !== 'COMPLETADO') {
        acciones.push(`<button type="button" class="vin-btn-cancelar" data-vin-cancelar="${v.id}" title="Cancelar vinculación" aria-label="Cancelar la vinculación de ${esc(v.nombreCompleto)}">${VIN_ICO_CANCELAR}<span class="act-txt">Cancelar</span></button>`);
    }

    return `
        <li class="vin-item${abierta ? ' is-abierta' : ''}" data-vin-id="${v.id}">
            <div class="vin-fila">
                <div class="vin-persona">
                    <span class="avatar" aria-hidden="true">${esc(iniciales(v.nombreCompleto))}</span>
                    <div class="vin-persona-texto">
                        <strong>${esc(v.nombreCompleto)}</strong>
                        <small>${esc(v.cargo)} · C.C. ${esc(v.numeroDocumento)}</small>
                    </div>
                </div>
                <div class="vin-avance">
                    <progress class="vin-progreso${estado === 'COMPLETADO' ? ' is-completo' : ''}" max="${total}" value="${cargados}" aria-label="Documentos cargados: ${cargados} de ${total}"></progress>
                    <span class="vin-avance-txt">${cargados}/${total}</span>
                </div>
                <span class="vin-estado e-${estado}">${VIN_ESTADOS[estado]}</span>
                <div class="actions vin-acciones">${acciones.join('')}</div>
            </div>
            <p class="vin-meta">${esc(v.correoElectronico)} · ${fecha}${creador}</p>
            <ul class="vin-docs" id="vinDocs${v.id}"${abierta ? '' : ' hidden'}>${htmlDocumentos(v)}</ul>
        </li>`;
}

function htmlDocumentos(v) {
    const requisitos = v.requisitos || {};
    return VIN_REQUISITOS.map((tipo) => {
        const r = requisitos[tipo] || { etiqueta: tipo, cargado: false };
        if (!r.cargado) {
            return `<li class="vin-doc"><span class="vin-doc-ico">${VIN_ICO_PENDIENTE}</span><span class="vin-doc-texto"><strong>${esc(r.etiqueta)}</strong><small>Pendiente por cargar</small></span></li>`;
        }
        const cargado = r.fechaCarga ? ` · ${fmtFechaHora(new Date(r.fechaCarga))}` : '';
        return `<li class="vin-doc is-cargado"><span class="vin-doc-ico">${VIN_ICO_OK}</span><span class="vin-doc-texto"><strong>${esc(r.etiqueta)}</strong><small>${esc(r.nombreArchivo || 'Archivo cargado')}${cargado}</small></span><button type="button" class="btn-ghost btn-sm" data-vin-ver="${v.id}" data-vin-tipo="${tipo}">Ver documento</button></li>`;
    }).join('');
}

function alternarDocumentos(id, btn) {
    const abierta = !estadoVin.abiertas.has(id);
    if (abierta) estadoVin.abiertas.add(id); else estadoVin.abiertas.delete(id);
    btn.setAttribute('aria-expanded', String(abierta));
    btn.closest('.vin-item').classList.toggle('is-abierta', abierta);
    $(`vinDocs${id}`).hidden = !abierta;
}

/* ------------------------------ Acciones por candidato ------------------------------ */

async function renovarEnlace(id, btn) {
    const v = estadoVin.lista.find((x) => x.id === id);
    btn.disabled = true;
    try {
        const res = await fetch(`${API_VINCULACION}/${id}/regenerar-token`, {
            method: 'PATCH',
            headers: jsonHeaders(),
            body: JSON.stringify({ enviarCorreo: true }),
        });
        if (res.status === 401) { cerrarSesion(); return; }
        if (!res.ok) { aviso(await mensajeError(res, 'No se pudo renovar el enlace.')); return; }
        const r = await res.json();
        const nombre = v ? v.nombreCompleto : r.nombreCompleto;
        aviso(r.correoEnviado
            ? `Enlace renovado para ${nombre} y enviado a su correo.`
            : `Enlace renovado para ${nombre}. Usa «Copiar enlace» para compartirlo.`, true);
        await cargarVinculaciones();
    } catch (err) {
        console.error('Error al renovar el enlace:', err);
        aviso('No se pudo conectar con el servidor.');
    } finally {
        btn.disabled = false;
    }
}

/**
 * DELETE /vinculacion/:id tras confirmar: invalida el enlace y borra de B2 los documentos
 * parciales. Luego retira la tarjeta y actualiza el contador de la pestaña.
 */
async function cancelarVinculacion(id, btn) {
    const v = estadoVin.lista.find((x) => x.id === id);
    if (!v) return;

    // El botón de descarte del diálogo dice "Cancelar": aquí se confundiría con la acción.
    const btnDescartar = $('btnConfirmarCancel');
    const textoDescartar = btnDescartar.textContent;
    btnDescartar.textContent = 'No, volver';
    let ok;
    try {
        ok = await confirmar({
            titulo: 'Cancelar vinculación',
            mensaje: `¿Cancelar la vinculación de ${v.nombreCompleto}? Su enlace quedará invalidado y se eliminarán los documentos parciales cargados.`,
            textoOk: 'Sí, cancelar',
        });
    } finally {
        btnDescartar.textContent = textoDescartar;
    }
    if (!ok) return;

    btn.disabled = true;
    try {
        const res = await fetch(`${API_VINCULACION}/${id}`, { method: 'DELETE', headers: authHeaders() });
        if (res.status === 401) { cerrarSesion(); return; }
        if (!res.ok) {
            aviso(await mensajeError(res, 'No se pudo cancelar la vinculación.'));
            // Por ejemplo, el candidato la finalizó mientras tanto: se refleja su estado real.
            if (res.status === 400 || res.status === 404) cargarVinculaciones();
            return;
        }

        aviso('Vinculación cancelada correctamente', true);
        const tarjeta = btn.closest('.vin-item');
        if (tarjeta) {
            tarjeta.classList.add('is-saliendo');
            await new Promise((r) => setTimeout(r, 220));
        }
        estadoVin.lista = estadoVin.lista.filter((x) => x.id !== id);
        estadoVin.abiertas.delete(id);
        pintarVinculaciones(); // también actualiza el contador de «Seguimiento de candidatos»
    } catch (err) {
        console.error('Error al cancelar la vinculación:', err);
        aviso('No se pudo conectar con el servidor.');
    } finally {
        if (btn.isConnected) btn.disabled = false;
    }
}

/**
 * Abre el documento en una pestaña nueva: URL firmada de Backblaze B2 (15 min) o, con el
 * respaldo local, el archivo pedido con el JWT. La pestaña se abre antes de la petición
 * para que el navegador no la bloquee como ventana emergente.
 */
async function verDocumentoVin(id, tipo, btn) {
    const ventana = window.open('', '_blank');
    if (ventana) {
        try {
            ventana.opener = null;
            ventana.document.title = 'Cargando documento…';
            ventana.document.body.textContent = 'Cargando documento…';
        } catch { /* la pestaña sigue sirviendo para navegar */ }
    }
    btn.disabled = true;
    try {
        const res = await fetch(`${API_VINCULACION}/${id}/documento/${encodeURIComponent(tipo)}`, { headers: authHeaders() });
        if (res.status === 401) { if (ventana) ventana.close(); cerrarSesion(); return; }
        if (!res.ok) throw new Error(await mensajeError(res, 'No se pudo abrir el documento.'));
        const info = await res.json();

        let url = info.url;
        if (info.requiereToken) {
            const archivo = await fetch(new URL(info.url, API_BASE), { headers: authHeaders() });
            if (!archivo.ok) throw new Error(await mensajeError(archivo, 'No se pudo obtener el archivo.'));
            const blob = await archivo.blob();
            url = URL.createObjectURL(new Blob([blob], { type: info.mimeType || blob.type }));
            setTimeout(() => URL.revokeObjectURL(url), 5 * 60 * 1000);
        }

        if (ventana && !ventana.closed) ventana.location.href = url;
        else window.open(url, '_blank', 'noopener');
    } catch (err) {
        if (ventana) ventana.close();
        console.error('Error al abrir el documento:', err);
        aviso(err.message || 'No se pudo abrir el documento.');
    } finally {
        btn.disabled = false;
    }
}

/* ------------------------------------ Eventos ------------------------------------ */

document.addEventListener('DOMContentLoaded', () => {
    // El <script> principal registra antes su DOMContentLoaded, así que `sesion` ya existe.
    if (!puedeGestionarVinculaciones()) return;

    const dlg = $('modalVinculacion');
    $('btnVinculacion').hidden = false;
    $('btnVinculacion').addEventListener('click', abrirVinculacion);

    // Igual que los demás modales: solo la X lo cierra (ni Escape ni el clic en el fondo).
    dlg.addEventListener('cancel', (e) => e.preventDefault());

    $('vinTabNueva').addEventListener('click', () => cambiarPestanaVin('nueva'));
    $('vinTabSeguimiento').addEventListener('click', () => { cambiarPestanaVin('seguimiento'); cargarVinculaciones(); });
    document.querySelector('.vin-tabs').addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const enNueva = $('vinTabNueva').getAttribute('aria-selected') === 'true';
        cambiarPestanaVin(enNueva ? 'seguimiento' : 'nueva', true);
    });

    $('formVinculacion').addEventListener('submit', crearVinculacion);
    $('formVinculacion').addEventListener('reset', () => { mostrarErrorFormVin(''); limpiarValidacionVin(); });

    // Documento: solo dígitos mientras se escribe o se pega (puntos, espacios y letras se descartan).
    $('vinDocumento').addEventListener('input', (e) => {
        const campo = e.target;
        const limpio = campo.value.replace(/\D/g, '');
        if (limpio !== campo.value) {
            const cursor = Math.max(0, (campo.selectionStart || 0) - (campo.value.length - limpio.length));
            campo.value = limpio;
            campo.setSelectionRange(cursor, cursor);
        }
    });

    // Validación visual: desde que se sale del campo (o se intenta enviar), se revalida al escribir.
    Object.keys(VIN_VALIDACIONES).forEach((id) => {
        $(id).addEventListener('input', () => {
            mostrarErrorFormVin(''); // el error del servidor ya no aplica a los datos nuevos
            if (vinTocados.has(id)) validarCampoVin(id);
        });
        $(id).addEventListener('blur', () => {
            if (!$(id).value.trim() && !vinTocados.has(id)) return; // no regañar un campo que solo se recorrió
            vinTocados.add(id);
            validarCampoVin(id);
        });
    });
    $('btnVinCopiar').addEventListener('click', (e) => copiarEnlaceVin(e.currentTarget, $('vinEnlace').value));
    $('vinEnlace').addEventListener('focus', (e) => e.target.select());
    $('btnVinOtra').addEventListener('click', nuevaVinculacion);
    $('btnVinVerSeguimiento').addEventListener('click', () => { cambiarPestanaVin('seguimiento', true); cargarVinculaciones(); });

    let debounce;
    $('vinBuscar').addEventListener('input', (e) => {
        clearTimeout(debounce);
        debounce = setTimeout(() => { estadoVin.q = e.target.value; pintarVinculaciones(); }, 150);
    });
    $('vinFiltroEstado').addEventListener('change', (e) => { estadoVin.filtro = e.target.value; pintarVinculaciones(); });
    $('btnVinRecargar').addEventListener('click', cargarVinculaciones);

    dlg.addEventListener('click', (e) => {
        if (e.target.closest('[data-cerrar-vinculacion]')) { cerrarVinculacion(); return; }
        if (e.target.closest('[data-vin-reintentar]')) { cargarVinculaciones(); return; }

        const btnCopiar = e.target.closest('[data-vin-copiar]');
        if (btnCopiar) {
            const v = estadoVin.lista.find((x) => x.id === +btnCopiar.dataset.vinCopiar);
            if (v) copiarEnlaceVin(btnCopiar, v.enlace);
            return;
        }
        const btnCancelar = e.target.closest('[data-vin-cancelar]');
        if (btnCancelar) { cancelarVinculacion(+btnCancelar.dataset.vinCancelar, btnCancelar); return; }

        const btnRenovar = e.target.closest('[data-vin-renovar]');
        if (btnRenovar) { renovarEnlace(+btnRenovar.dataset.vinRenovar, btnRenovar); return; }

        const btnDocs = e.target.closest('[data-vin-docs]');
        if (btnDocs) { alternarDocumentos(+btnDocs.dataset.vinDocs, btnDocs); return; }

        const btnVer = e.target.closest('[data-vin-ver]');
        if (btnVer) verDocumentoVin(+btnVer.dataset.vinVer, btnVer.dataset.vinTipo, btnVer);
    });
});
