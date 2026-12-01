/* ==========================================================================
   Activa Uniformes · Portal de Vinculación de Personal
   Página pública: el acceso lo da exclusivamente el token del Magic Link.

   Endpoints (src/vinculacion/vinculacion-publico.controller.ts):
     GET  /vinculacion/publico/:token
     POST /vinculacion/publico/:token/documento/:tipoRequisito   (multipart, campo "file")
     POST /vinculacion/publico/:token/finalizar
   Errores del token (campo "codigo"):
     404 TOKEN_INVALIDO · 410 TOKEN_EXPIRADO · 409 VINCULACION_COMPLETADA
   ========================================================================== */
'use strict';

(function () {
    const API_BASE = window.location.origin;

    const TAMANO_MAXIMO_MB = 35;
    const TAMANO_MAXIMO_BYTES = TAMANO_MAXIMO_MB * 1024 * 1024;
    const FORMATO_TOKEN = /^[0-9a-f]{64}$/;
    /** Lado mayor de la selfie enviada (px): nítida y liviana para subir desde datos móviles. */
    const LADO_MAXIMO_FOTO = 1600;
    const CALIDAD_JPEG = 0.9;

    const SELFIE = 'selfieValidacion';
    const CODIGOS_BLOQUEO = ['TOKEN_INVALIDO', 'TOKEN_EXPIRADO', 'VINCULACION_COMPLETADA'];

    /**
     * Pasos 1 a 4. Los formatos deben coincidir con EXTENSIONES_REQUISITO del backend
     * (src/vinculacion/vinculacion-upload.config.ts).
     */
    const REQUISITOS = [
        {
            tipo: 'cedula',
            titulo: 'Cédula de ciudadanía',
            descripcion: 'Ambas caras del documento, legibles y sin recortes.',
            formatos: 'PDF, JPG o PNG',
            extensiones: ['pdf', 'jpg', 'jpeg', 'png'],
            accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png',
            camara: true,
        },
        {
            tipo: 'hojaVida',
            titulo: 'Hoja de vida actualizada',
            descripcion: 'Con tus datos de contacto y experiencia más reciente.',
            formatos: 'PDF, DOC o DOCX',
            extensiones: ['pdf', 'doc', 'docx'],
            accept: '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            camara: false,
        },
        {
            tipo: 'soportesAcademicos',
            titulo: 'Soportes académicos y laborales',
            descripcion: 'Diplomas, actas de grado y certificados laborales unidos en un solo PDF.',
            formatos: 'PDF',
            extensiones: ['pdf'],
            accept: '.pdf,application/pdf',
            camara: false,
        },
        {
            tipo: 'certificacionBancaria',
            titulo: 'Certificación bancaria',
            descripcion: 'De la cuenta a tu nombre donde recibirás tu salario.',
            formatos: 'PDF, JPG o PNG',
            extensiones: ['pdf', 'jpg', 'jpeg', 'png'],
            accept: '.pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png',
            camara: true,
        },
    ];

    const BLOQUEOS = {
        TOKEN_INVALIDO: {
            titulo: 'Enlace no válido',
            mensaje: 'Este enlace de vinculación no existe o está incompleto. Verifica que lo hayas abierto completo desde tu correo o solicita uno nuevo a Recursos Humanos.',
            claseIcono: '',
        },
        TOKEN_EXPIRADO: {
            titulo: 'Tu enlace expiró',
            mensaje: 'El tiempo para cargar tus documentos terminó. Solicita a Recursos Humanos que te envíe un nuevo enlace; los documentos que ya cargaste se conservan.',
            claseIcono: 'estado__icono--expirado',
        },
        VINCULACION_COMPLETADA: {
            titulo: 'Proceso ya finalizado',
            mensaje: 'Tu vinculación ya fue enviada a Recursos Humanos. No es necesario que vuelvas a cargar documentos.',
            claseIcono: 'estado__icono--exito',
        },
        ERROR: {
            titulo: 'No pudimos cargar tu portal',
            mensaje: 'Ocurrió un problema al consultar tu proceso de vinculación. Inténtalo de nuevo.',
            claseIcono: '',
            reintentar: true,
        },
    };

    /* ------------------------------------------------------------------ */
    /* Referencias y estado                                                 */
    /* ------------------------------------------------------------------ */

    const $ = (id) => document.getElementById(id);

    const vistas = ['vistaCargando', 'vistaBloqueo', 'vistaPortal', 'vistaFinal'];
    const checklist = $('checklist');
    const plantilla = $('plantillaRequisito');
    const aviso = $('avisoGeneral');
    const btnFinalizar = $('btnFinalizarVinculacion');
    const dialogo = $('dialogoFinalizar');

    const video = $('camaraVideo');
    const lienzo = $('camaraCanvas');
    const foto = $('camaraFoto');
    const btnActivarCamara = $('btnActivarCamara');
    const btnCapturarFoto = $('btnCapturarFoto');
    const btnCancelarCamara = $('btnCancelarCamara');
    const btnRepetirFoto = $('btnRepetirFoto');
    const btnConfirmarFoto = $('btnConfirmarFoto');
    const btnSelfieRespaldo = $('btnSelfieRespaldo');
    const inputSelfieRespaldo = $('inputSelfieRespaldo');

    const token = (new URLSearchParams(window.location.search).get('token') || '').trim().toLowerCase();

    /** tipoRequisito → tarjeta del checklist (incluye la de la selfie). */
    const tarjetas = new Map();
    /** Requisitos que se están subiendo en este momento. */
    const subidasEnCurso = new Set();

    let datosActuales = null;
    let finalizando = false;
    let temporizadorAviso = null;

    /** modo: 'inactiva' | 'iniciando' | 'vivo' | 'revision'; origen: 'camara' | 'respaldo'. */
    const camara = { modo: 'inactiva', stream: null, foto: null, urlFoto: null, origen: 'camara' };

    /* ------------------------------------------------------------------ */
    /* API                                                                  */
    /* ------------------------------------------------------------------ */

    class ErrorApi extends Error {
        constructor(mensaje, status, codigo) {
            super(mensaje);
            this.status = status;
            this.codigo = codigo || null;
        }
    }

    function mensajeDeError(cuerpo, status) {
        const mensaje = cuerpo && cuerpo.message;
        if (status === 413) return `El archivo supera el tamaño máximo permitido de ${TAMANO_MAXIMO_MB} MB.`;
        if (Array.isArray(mensaje) && mensaje.length) return mensaje.join(' ');
        if (typeof mensaje === 'string' && mensaje.trim() && mensaje !== 'Internal server error') {
            return mensaje;
        }
        if (status >= 500) return 'Ocurrió un problema en el servidor. Inténtalo de nuevo en unos minutos.';
        return 'No fue posible completar la solicitud. Inténtalo de nuevo.';
    }

    /** fetch contra /vinculacion/publico/:token<ruta>. Lanza ErrorApi si la respuesta no es 2xx. */
    async function solicitar(ruta, opciones) {
        const config = opciones || {};
        let respuesta;
        try {
            respuesta = await fetch(`${API_BASE}/vinculacion/publico/${encodeURIComponent(token)}${ruta || ''}`, {
                ...config,
                cache: 'no-store',
                headers: { Accept: 'application/json', ...(config.headers || {}) },
            });
        } catch (_err) {
            throw new ErrorApi('No pudimos conectarnos con el servidor. Revisa tu conexión a internet e inténtalo de nuevo.', 0);
        }

        const cuerpo = await respuesta.json().catch(() => null);
        if (!respuesta.ok) {
            throw new ErrorApi(mensajeDeError(cuerpo, respuesta.status), respuesta.status, cuerpo && cuerpo.codigo);
        }
        return cuerpo;
    }

    /* ------------------------------------------------------------------ */
    /* Vistas                                                               */
    /* ------------------------------------------------------------------ */

    function mostrarVista(id) {
        vistas.forEach((vista) => {
            $(vista).hidden = vista !== id;
        });
        $('vistaCargando').setAttribute('aria-busy', String(id === 'vistaCargando'));
        // Fuera del portal la cámara nunca queda encendida.
        if (id !== 'vistaPortal') cancelarCamara();
    }

    function mostrarBloqueo(codigo, mensajeServidor) {
        const clave = BLOQUEOS[codigo] ? codigo : 'ERROR';
        const info = BLOQUEOS[clave];

        $('bloqueoTitulo').textContent = info.titulo;
        $('bloqueoMensaje').textContent = clave === 'ERROR' && mensajeServidor ? mensajeServidor : info.mensaje;
        $('bloqueoIcono').className = `estado__icono ${info.claseIcono}`.trim();
        $('bloqueoIcono').querySelectorAll('[data-icono]').forEach((icono) => {
            icono.toggleAttribute('hidden', icono.dataset.icono !== clave);
        });
        $('btnReintentar').hidden = !info.reintentar;

        mostrarVista('vistaBloqueo');
    }

    /** Si el error invalida el enlace (expiró, se completó, no existe), bloquea el portal. */
    function manejarErrorBloqueante(err) {
        if (err && CODIGOS_BLOQUEO.includes(err.codigo)) {
            mostrarBloqueo(err.codigo);
            return true;
        }
        return false;
    }

    function anunciar(mensaje, tipo) {
        clearTimeout(temporizadorAviso);
        aviso.textContent = mensaje;
        aviso.className = tipo === 'exito' ? 'aviso aviso--exito' : 'aviso';
        aviso.hidden = false;
        if (tipo === 'exito') {
            temporizadorAviso = setTimeout(() => {
                aviso.hidden = true;
            }, 5000);
        }
    }

    function ocultarAviso() {
        clearTimeout(temporizadorAviso);
        aviso.hidden = true;
    }

    /* ------------------------------------------------------------------ */
    /* Utilidades                                                           */
    /* ------------------------------------------------------------------ */

    function formatearFecha(valor) {
        const fecha = new Date(valor);
        if (Number.isNaN(fecha.getTime())) return '';
        try {
            return new Intl.DateTimeFormat('es-CO', {
                timeZone: 'America/Bogota',
                dateStyle: 'long',
                timeStyle: 'short',
            }).format(fecha);
        } catch (_err) {
            return fecha.toLocaleString('es-CO');
        }
    }

    function extensionDe(nombre) {
        const partes = String(nombre || '').toLowerCase().split('.');
        return partes.length > 1 ? partes.pop() : '';
    }

    /** Muestra un spinner y un texto temporal en el botón mientras dura una operación. */
    function ponerCargando(boton, activo, texto) {
        if (!boton) return;
        const etiqueta = boton.querySelector('.boton__texto') || boton;
        if (activo) {
            if (!boton.dataset.textoOriginal) boton.dataset.textoOriginal = etiqueta.textContent;
            etiqueta.textContent = texto;
            boton.classList.add('esta-cargando');
            boton.setAttribute('aria-busy', 'true');
            boton.disabled = true;
        } else {
            if (boton.dataset.textoOriginal) etiqueta.textContent = boton.dataset.textoOriginal;
            delete boton.dataset.textoOriginal;
            boton.classList.remove('esta-cargando');
            boton.removeAttribute('aria-busy');
            boton.disabled = false;
        }
    }

    function fijarTexto(boton, texto) {
        if (!boton || boton.classList.contains('esta-cargando')) return;
        (boton.querySelector('.boton__texto') || boton).textContent = texto;
    }

    function canvasABlob(canvas) {
        return new Promise((resolve, reject) => {
            canvas.toBlob(
                (blob) => (blob ? resolve(blob) : reject(new Error('No se pudo generar la imagen.'))),
                'image/jpeg',
                CALIDAD_JPEG,
            );
        });
    }

    /** Dibuja una fuente (video o imagen) en el canvas, limitando el lado mayor. */
    function dibujarEnLienzo(fuente, ancho, alto) {
        const escala = Math.min(1, LADO_MAXIMO_FOTO / Math.max(ancho, alto));
        lienzo.width = Math.round(ancho * escala);
        lienzo.height = Math.round(alto * escala);
        lienzo.getContext('2d').drawImage(fuente, 0, 0, lienzo.width, lienzo.height);
    }

    /* ------------------------------------------------------------------ */
    /* Checklist                                                            */
    /* ------------------------------------------------------------------ */

    function construirChecklist() {
        REQUISITOS.forEach((requisito, indice) => {
            const tarjeta = plantilla.content.firstElementChild.cloneNode(true);
            tarjeta.dataset.requisito = requisito.tipo;

            const indicador = tarjeta.querySelector('.requisito__indicador');
            indicador.dataset.numero = String(indice + 1);
            indicador.textContent = indicador.dataset.numero;
            tarjeta.querySelector('.requisito__titulo').textContent = requisito.titulo;
            tarjeta.querySelector('.requisito__descripcion').textContent = requisito.descripcion || '';
            tarjeta.querySelector('.requisito__formatos').textContent = `Formatos: ${requisito.formatos}`;

            const btnArchivo = tarjeta.querySelector('[data-accion="archivo"]');
            const inputArchivo = tarjeta.querySelector('[data-entrada="archivo"]');
            const btnCamara = tarjeta.querySelector('[data-accion="camara"]');
            const inputCamara = tarjeta.querySelector('[data-entrada="camara"]');

            inputArchivo.accept = requisito.accept;
            btnArchivo.setAttribute('aria-label', `Seleccionar archivo: ${requisito.titulo}`);
            btnArchivo.addEventListener('click', () => inputArchivo.click());
            inputArchivo.addEventListener('change', () => alSeleccionarArchivo(requisito.tipo, inputArchivo, btnArchivo));

            // Documentos que pueden ser una foto: en el celular se abre directamente la cámara trasera.
            if (requisito.camara) {
                btnCamara.hidden = false;
                btnCamara.setAttribute('aria-label', `Tomar foto: ${requisito.titulo}`);
                btnCamara.addEventListener('click', () => inputCamara.click());
                inputCamara.addEventListener('change', () => alSeleccionarArchivo(requisito.tipo, inputCamara, btnCamara));
            } else {
                btnCamara.remove();
                inputCamara.remove();
            }

            checklist.appendChild(tarjeta);
            tarjetas.set(requisito.tipo, tarjeta);
        });

        const tarjetaSelfie = $('tarjetaSelfie');
        const indicadorSelfie = tarjetaSelfie.querySelector('.requisito__indicador');
        indicadorSelfie.dataset.numero = String(REQUISITOS.length + 1);
        tarjetas.set(SELFIE, tarjetaSelfie);
    }

    function alSeleccionarArchivo(tipo, input, boton) {
        const archivo = input.files && input.files[0];
        input.value = ''; // permite volver a elegir el mismo archivo
        if (archivo) subirArchivo(tipo, archivo, archivo.name, boton);
    }

    function mostrarErrorRequisito(tipo, mensaje) {
        const error = tarjetas.get(tipo).querySelector('.requisito__error');
        error.textContent = mensaje;
        error.hidden = false;
    }

    function limpiarErrorRequisito(tipo) {
        const error = tarjetas.get(tipo).querySelector('.requisito__error');
        error.textContent = '';
        error.hidden = true;
    }

    /** Validación previa (el servidor vuelve a validar formato, contenido y tamaño). */
    function motivoRechazoLocal(tipo, archivo, nombre) {
        if (!archivo.size) return 'El archivo está vacío.';
        if (archivo.size > TAMANO_MAXIMO_BYTES) {
            const mb = (archivo.size / (1024 * 1024)).toFixed(1);
            return `El archivo pesa ${mb} MB y el máximo permitido es ${TAMANO_MAXIMO_MB} MB.`;
        }
        const requisito = REQUISITOS.find((r) => r.tipo === tipo);
        if (requisito && !requisito.extensiones.includes(extensionDe(nombre))) {
            return `Formato no permitido. Formatos aceptados: ${requisito.formatos}.`;
        }
        return null;
    }

    /**
     * Sube un archivo a POST /vinculacion/publico/:token/documento/:tipoRequisito y repinta el
     * checklist con la respuesta (que ya trae el progreso actualizado). Devuelve si tuvo éxito.
     */
    async function subirArchivo(tipo, archivo, nombre, boton) {
        if (finalizando || subidasEnCurso.has(tipo)) return false;
        limpiarErrorRequisito(tipo);

        const motivo = motivoRechazoLocal(tipo, archivo, nombre);
        if (motivo) {
            mostrarErrorRequisito(tipo, motivo);
            return false;
        }

        const formulario = new FormData();
        formulario.append('file', archivo, nombre);

        marcarSubida(tipo, true, boton);
        try {
            const datos = await solicitar(`/documento/${encodeURIComponent(tipo)}`, {
                method: 'POST',
                body: formulario,
            });
            pintarPortal(datos);
            resaltarTarjeta(tipo);
            anunciar(datos.message || 'Archivo cargado correctamente.', 'exito');
            return true;
        } catch (err) {
            if (!manejarErrorBloqueante(err)) mostrarErrorRequisito(tipo, err.message);
            return false;
        } finally {
            marcarSubida(tipo, false, boton);
        }
    }

    function marcarSubida(tipo, activo, boton) {
        if (activo) subidasEnCurso.add(tipo);
        else subidasEnCurso.delete(tipo);

        const tarjeta = tarjetas.get(tipo);
        tarjeta.setAttribute('aria-busy', String(activo));

        if (tipo === SELFIE) {
            [btnActivarCamara, btnRepetirFoto, btnSelfieRespaldo].forEach((b) => {
                b.disabled = activo;
            });
        } else {
            tarjeta.querySelectorAll('[data-accion]').forEach((b) => {
                b.disabled = activo;
            });
        }
        ponerCargando(boton, activo, tipo === SELFIE ? 'Subiendo foto…' : 'Subiendo…');

        if (!activo) pintarTarjeta(tipo);
        actualizarCierre();
    }

    function resaltarTarjeta(tipo) {
        const tarjeta = tarjetas.get(tipo);
        tarjeta.classList.remove('requisito--recien-cargado');
        void tarjeta.offsetWidth; // reinicia la animación
        tarjeta.classList.add('requisito--recien-cargado');
    }

    /* ------------------------------------------------------------------ */
    /* Pintado del estado                                                   */
    /* ------------------------------------------------------------------ */

    function pintarPortal(datos) {
        datosActuales = datos;

        $('nombreCandidato').textContent = datos.nombreCompleto || '';
        $('cargoCandidato').textContent = datos.cargo || '';
        $('fechaVence').textContent = formatearFecha(datos.fechaExpiracion);

        const progreso = Math.max(0, Math.min(100, Number(datos.progreso) || 0));
        const barra = $('progresoBarra');
        $('progresoRelleno').style.width = `${progreso}%`;
        $('progresoTexto').textContent = `${progreso}%`;
        barra.setAttribute('aria-valuenow', String(progreso));
        barra.closest('.progreso').classList.toggle('progreso--completo', progreso === 100);

        const cargados = Number(datos.requisitosCargados) || 0;
        const total = Number(datos.totalRequisitos) || REQUISITOS.length + 1;
        $('progresoConteo').textContent = `${cargados} de ${total} requisitos cargados`;

        tarjetas.forEach((_tarjeta, tipo) => pintarTarjeta(tipo));
        actualizarCierre();
    }

    function pintarTarjeta(tipo) {
        const tarjeta = tarjetas.get(tipo);
        const requisito = (datosActuales && datosActuales.requisitos && datosActuales.requisitos[tipo]) || {};
        const cargado = requisito.cargado === true;

        tarjeta.classList.toggle('requisito-completado', cargado);
        tarjeta.querySelector('.requisito__estado').textContent = cargado ? 'Completado' : 'Pendiente';

        const indicador = tarjeta.querySelector('.requisito__indicador');
        indicador.textContent = cargado ? '✓' : indicador.dataset.numero;

        const archivo = tarjeta.querySelector('.requisito__archivo');
        const nombreArchivo = tarjeta.querySelector('.requisito__archivo-nombre');
        archivo.hidden = !cargado;
        if (cargado) {
            const texto = tipo === SELFIE
                ? `Foto de validación cargada${requisito.fechaCarga ? ` el ${formatearFecha(requisito.fechaCarga)}` : ''}`
                : requisito.nombreArchivo || 'Archivo cargado';
            nombreArchivo.textContent = texto;
            nombreArchivo.title = texto;
        }

        if (tipo === SELFIE) {
            fijarTexto(btnActivarCamara, cargado ? 'Tomar otra foto' : 'Activar cámara');
        } else {
            fijarTexto(tarjeta.querySelector('[data-accion="archivo"]'), cargado ? 'Reemplazar archivo' : 'Seleccionar archivo');
            fijarTexto(tarjeta.querySelector('[data-accion="camara"]'), cargado ? 'Tomar otra foto' : 'Tomar foto');
        }
    }

    function actualizarCierre() {
        const completo = Boolean(datosActuales && datosActuales.completo);
        const cargados = (datosActuales && Number(datosActuales.requisitosCargados)) || 0;
        const total = (datosActuales && Number(datosActuales.totalRequisitos)) || REQUISITOS.length + 1;
        const faltan = Math.max(0, total - cargados);

        if (!finalizando) {
            btnFinalizar.disabled = !completo || subidasEnCurso.size > 0;
        }
        btnFinalizar.closest('.cierre').classList.toggle('cierre--listo', completo);
        $('cierreAyuda').textContent = completo
            ? '¡Listo! Ya cargaste los 5 requisitos. Revisa tus documentos y envía tu vinculación.'
            : `Te ${faltan === 1 ? 'falta 1 requisito' : `faltan ${faltan} requisitos`} para habilitar el envío de tu vinculación.`;
    }

    /* ------------------------------------------------------------------ */
    /* Cámara (selfie de validación)                                        */
    /* ------------------------------------------------------------------ */

    function modoCamara(modo) {
        camara.modo = modo;
        const activa = modo !== 'inactiva';

        $('camara').hidden = !activa;
        video.hidden = !(modo === 'vivo' || modo === 'iniciando');
        $('camaraGuia').hidden = modo !== 'vivo';
        $('camaraIniciando').hidden = modo !== 'iniciando';
        foto.hidden = modo !== 'revision';

        btnActivarCamara.hidden = activa;
        btnCapturarFoto.hidden = modo !== 'vivo';
        btnCancelarCamara.hidden = !(modo === 'vivo' || modo === 'iniciando');
        btnRepetirFoto.hidden = modo !== 'revision';
        btnConfirmarFoto.hidden = modo !== 'revision';
        $('selfieRespaldo').hidden = modo === 'revision';
    }

    function detenerTracks(stream) {
        if (stream) stream.getTracks().forEach((track) => track.stop());
    }

    /** Apaga la cámara por completo (el indicador de cámara del dispositivo se apaga). */
    function detenerCamara() {
        detenerTracks(camara.stream);
        camara.stream = null;
        if (video) {
            video.pause();
            video.srcObject = null;
        }
    }

    function descartarFoto() {
        if (camara.urlFoto) URL.revokeObjectURL(camara.urlFoto);
        camara.urlFoto = null;
        camara.foto = null;
        foto.removeAttribute('src');
    }

    function cancelarCamara() {
        detenerCamara();
        descartarFoto();
        if (camara.modo !== 'inactiva') modoCamara('inactiva');
    }

    function mensajeErrorCamara(err) {
        const alternativa = ' También puedes usar la opción "Toma la foto con la cámara de tu teléfono".';
        switch (err && err.name) {
            case 'NotAllowedError':
            case 'SecurityError':
                return 'No diste permiso para usar la cámara. Habilítalo en la configuración de tu navegador e inténtalo de nuevo.' + alternativa;
            case 'NotFoundError':
            case 'OverconstrainedError':
                return 'No encontramos una cámara disponible en este dispositivo.' + alternativa;
            case 'NotReadableError':
            case 'AbortError':
                return 'La cámara está siendo usada por otra aplicación. Ciérrala e inténtalo de nuevo.' + alternativa;
            default:
                return 'No fue posible activar la cámara.' + alternativa;
        }
    }

    async function activarCamara() {
        if (subidasEnCurso.has(SELFIE)) return;
        limpiarErrorRequisito(SELFIE);
        descartarFoto();

        const disponible = window.isSecureContext && navigator.mediaDevices
            && typeof navigator.mediaDevices.getUserMedia === 'function';
        if (!disponible) {
            modoCamara('inactiva');
            mostrarErrorRequisito(
                SELFIE,
                window.isSecureContext
                    ? 'Tu navegador no permite usar la cámara desde esta página. Usa la opción "Toma la foto con la cámara de tu teléfono".'
                    : 'Por seguridad, tu navegador solo permite activar la cámara en conexiones seguras (HTTPS). Usa la opción "Toma la foto con la cámara de tu teléfono".',
            );
            return;
        }

        camara.origen = 'camara';
        modoCamara('iniciando');
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 960 } },
                audio: false,
            });
            // El candidato canceló o salió de la página mientras aceptaba el permiso.
            if (camara.modo !== 'iniciando') {
                detenerTracks(stream);
                return;
            }
            camara.stream = stream;
            video.srcObject = stream;
            await video.play().catch(() => {});
            modoCamara('vivo');
            btnCapturarFoto.focus();
        } catch (err) {
            cancelarCamara();
            mostrarErrorRequisito(SELFIE, mensajeErrorCamara(err));
        }
    }

    async function capturarFoto() {
        const ancho = video.videoWidth;
        const alto = video.videoHeight;
        if (!ancho || !alto) {
            mostrarErrorRequisito(SELFIE, 'La cámara aún se está preparando. Espera un momento e inténtalo de nuevo.');
            return;
        }

        // La foto se guarda sin el efecto espejo de la vista previa: el documento se lee al derecho.
        dibujarEnLienzo(video, ancho, alto);
        detenerCamara(); // la cámara se apaga en cuanto se captura

        try {
            mostrarFotoParaRevision(await canvasABlob(lienzo));
        } catch (_err) {
            cancelarCamara();
            mostrarErrorRequisito(SELFIE, 'No pudimos procesar la foto. Inténtalo de nuevo.');
        }
    }

    function mostrarFotoParaRevision(blob) {
        descartarFoto();
        camara.foto = blob;
        camara.urlFoto = URL.createObjectURL(blob);
        foto.src = camara.urlFoto;
        modoCamara('revision');
        btnConfirmarFoto.focus();
    }

    function repetirFoto() {
        descartarFoto();
        if (camara.origen === 'respaldo') {
            modoCamara('inactiva');
            inputSelfieRespaldo.click();
        } else {
            activarCamara();
        }
    }

    async function confirmarFoto() {
        if (!camara.foto) return;
        const subida = await subirArchivo(SELFIE, camara.foto, `selfie_${Date.now()}.jpg`, btnConfirmarFoto);
        if (subida) cancelarCamara();
    }

    /** Carga un archivo de imagen en un <img> (respeta la orientación EXIF al dibujarlo). */
    function cargarImagen(archivo) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(archivo);
            const imagen = new Image();
            imagen.onload = () => {
                URL.revokeObjectURL(url);
                resolve(imagen);
            };
            imagen.onerror = () => {
                URL.revokeObjectURL(url);
                reject(new Error('No se pudo leer la imagen.'));
            };
            imagen.src = url;
        });
    }

    /**
     * Respaldo sin getUserMedia: la foto de la cámara nativa se convierte a JPEG (también
     * HEIC u otros formatos que el navegador sepa mostrar) y se reduce de tamaño.
     */
    async function alSeleccionarSelfieRespaldo() {
        const archivo = inputSelfieRespaldo.files && inputSelfieRespaldo.files[0];
        inputSelfieRespaldo.value = '';
        if (!archivo) return;

        limpiarErrorRequisito(SELFIE);
        if (archivo.size > TAMANO_MAXIMO_BYTES) {
            mostrarErrorRequisito(SELFIE, `La foto supera el tamaño máximo de ${TAMANO_MAXIMO_MB} MB.`);
            return;
        }

        ponerCargando(btnSelfieRespaldo, true, 'Procesando foto…');
        try {
            const imagen = await cargarImagen(archivo);
            dibujarEnLienzo(imagen, imagen.naturalWidth, imagen.naturalHeight);
            const blob = await canvasABlob(lienzo);
            camara.origen = 'respaldo';
            mostrarFotoParaRevision(blob);
        } catch (_err) {
            mostrarErrorRequisito(SELFIE, 'No pudimos leer la foto. Tómala de nuevo o elige una imagen JPG o PNG.');
        } finally {
            ponerCargando(btnSelfieRespaldo, false);
        }
    }

    /* ------------------------------------------------------------------ */
    /* Finalización                                                         */
    /* ------------------------------------------------------------------ */

    function solicitarConfirmacion() {
        if (btnFinalizar.disabled || finalizando) return;
        if (dialogo && typeof dialogo.showModal === 'function') {
            dialogo.returnValue = '';
            dialogo.showModal();
        } else if (window.confirm('¿Enviar tu vinculación? Una vez enviada, no podrás reemplazar tus documentos.')) {
            finalizar();
        }
    }

    async function finalizar() {
        if (finalizando || subidasEnCurso.size > 0) return;
        finalizando = true;
        ocultarAviso();
        cancelarCamara();
        ponerCargando(btnFinalizar, true, 'Enviando vinculación…');

        try {
            const respuesta = await solicitar('/finalizar', { method: 'POST' });
            const nombre = respuesta.nombreCompleto || (datosActuales && datosActuales.nombreCompleto) || '';
            const saludo = nombre ? `Gracias, ${nombre}. ` : 'Gracias. ';
            let detalleCorreo;
            if (!respuesta.correoEnviado) {
                detalleCorreo = 'No pudimos enviarte la carta de bienvenida por correo en este momento; el área de Recursos Humanos se comunicará contigo.';
            } else if (respuesta.cartaGenerada === false) {
                detalleCorreo = 'Te enviamos un correo de confirmación; Recursos Humanos te hará llegar tu carta de bienvenida.';
            } else {
                detalleCorreo = 'Te enviamos tu carta de bienvenida en PDF a tu correo electrónico.';
            }
            $('finalMensaje').textContent = `${saludo}Recursos Humanos recibió todos tus documentos. ${detalleCorreo}`;
            mostrarVista('vistaFinal');
            window.scrollTo(0, 0);
        } catch (err) {
            finalizando = false;
            ponerCargando(btnFinalizar, false);
            if (!manejarErrorBloqueante(err)) {
                anunciar(err.message, 'error');
                aviso.scrollIntoView({ behavior: 'smooth', block: 'center' });
                // Por ejemplo, 400 "faltan documentos": se sincroniza el checklist con el servidor.
                if (err.status === 400) recargarEstadoSilencioso();
            }
            actualizarCierre();
        }
    }

    /* ------------------------------------------------------------------ */
    /* Carga inicial                                                        */
    /* ------------------------------------------------------------------ */

    async function cargarEstado() {
        mostrarVista('vistaCargando');
        try {
            pintarPortal(await solicitar(''));
            mostrarVista('vistaPortal');
        } catch (err) {
            if (!manejarErrorBloqueante(err)) mostrarBloqueo('ERROR', err.message);
        }
    }

    async function recargarEstadoSilencioso() {
        try {
            pintarPortal(await solicitar(''));
        } catch (err) {
            manejarErrorBloqueante(err);
        }
    }

    function conectarEventos() {
        $('btnReintentar').addEventListener('click', cargarEstado);

        btnActivarCamara.addEventListener('click', activarCamara);
        btnCapturarFoto.addEventListener('click', capturarFoto);
        btnCancelarCamara.addEventListener('click', cancelarCamara);
        btnRepetirFoto.addEventListener('click', repetirFoto);
        btnConfirmarFoto.addEventListener('click', confirmarFoto);
        btnSelfieRespaldo.addEventListener('click', () => {
            cancelarCamara();
            inputSelfieRespaldo.click();
        });
        inputSelfieRespaldo.addEventListener('change', alSeleccionarSelfieRespaldo);

        btnFinalizar.addEventListener('click', solicitarConfirmacion);
        if (dialogo) {
            dialogo.addEventListener('close', () => {
                if (dialogo.returnValue === 'confirmar') finalizar();
            });
        }

        tarjetas.forEach((tarjeta) => {
            tarjeta.addEventListener('animationend', () => tarjeta.classList.remove('requisito--recien-cargado'));
        });

        // Nunca dejar la cámara encendida: al cambiar de pestaña, bloquear el celular o salir.
        document.addEventListener('visibilitychange', () => {
            if (document.hidden && (camara.modo === 'vivo' || camara.modo === 'iniciando')) cancelarCamara();
        });
        window.addEventListener('pagehide', detenerCamara);
    }

    function iniciar() {
        $('anio').textContent = String(new Date().getFullYear());

        if (!FORMATO_TOKEN.test(token)) {
            mostrarBloqueo('TOKEN_INVALIDO');
            return;
        }

        construirChecklist();
        conectarEventos();
        cargarEstado();
    }

    iniciar();
})();
