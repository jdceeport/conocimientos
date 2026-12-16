/* ===================== Cambios para la web (sustituyen a las funciones de arriba) ===================== */

/* ---------- En la web entras con tu cuenta de Google: la base de datos ya solo te deja a ti ---------- */
function esYo_() { return true; }
function soloYo_() {}
function preparar_() {}                       // las tablas ya existen en Supabase
function marcaEscrito_() {}
function subeVersion_() {}
function dbSello_() { return 0; }

/* ---------- Base de datos: copia en memoria que se guarda en Supabase ---------- */
function dbActivo_() { return true; }
function dbRecargar_() {}                     // la copia en memoria se mantiene al día sola (tiempo real)
function dbCarga_(nombres) { nombres.forEach(function (n) { dbStore_(n); }); }
function dbStore_(nombre) {
  if (!DB_[nombre]) {
    var def = DB_DEF_[nombre];
    if (!def) throw new Error('No conozco la pestaña «' + nombre + '»');
    if (!def.tabla) DB_[nombre] = { cab: dbCab_(nombre), rows: [], ids: [], orig: {}, local: true };
    else if (RAW_[nombre]) { dbMeter_(nombre, RAW_[nombre]); delete RAW_[nombre]; }
    else throw new Error('FALTA:' + nombre);
  }
  return DB_[nombre];
}
/* Prepara (sin enviar todavía) lo que ha cambiado: filas nuevas o cambiadas y filas borradas */
function dbFlush_() {
  Object.keys(DB_).forEach(function (nombre) {
    var st = DB_[nombre], def = DB_DEF_[nombre];
    if (!st || st.local || !def.tabla) return;
    var pk = def.pk, ahora = {}, upserts = [], nuevas = [], vistos = {};
    st.rows.forEach(function (fila) {
      var o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      var k = String(o[pk]);
      if (vistos[k]) return;
      vistos[k] = 1;
      var ser = JSON.stringify(o);
      ahora[k] = ser;
      if (st.orig[k] === undefined) nuevas.push(o);          // fila nueva: se INSERTA (si su número ya existe, Supabase lo rechaza)
      else if (st.orig[k] !== ser) upserts.push(o);
    });
    var borrar = Object.keys(st.orig).filter(function (k) { return ahora[k] === undefined; });
    if (nuevas.length) SALIDA_.push({ tabla: def.tabla, tipo: 'insertar', pk: pk, filas: nuevas });
    if (upserts.length) SALIDA_.push({ tabla: def.tabla, tipo: 'upsert', pk: pk, filas: upserts });
    if (borrar.length) SALIDA_.push({ tabla: def.tabla, tipo: 'borrar', pk: pk, claves: borrar, texto: !def.tipos[pk] });
    st.orig = ahora;
  });
}
/* Bloqueo: en la web las operaciones ya van en fila, una detrás de otra */
function dbLock_() { return { waitLock: function () {}, tryLock: function () { return true; }, hasLock: function () { return true; }, releaseLock: function () {} }; }
function conLockH_(hojas, fn) { return fn(); }

/* ---------- getData: todo de una vez (la página lo guarda y lo pinta) ---------- */
function getData() {
  var o = {};
  Object.keys(ESQUEMA).filter(function (n) { return n !== 'NotasLargas' && DB_DEF_[n]; }).forEach(function (n) { o[n] = leer_(hoja_(n)); });
  try { o.Biblio = getBiblioteca_(); } catch (e) { o.Biblio = { error: String(e.message || e), libros: [], apuntes: [] }; }
  o.hoy = hoy_(); o.tieneClave = !!CONF.tieneClave;
  return JSON.stringify(o);
}

/* ---------- 🤖 Gemini y datos de enlaces: los hace la función «conocimientos» de Supabase ---------- */
function funcion_(cuerpo) {
  return SB.functions.invoke('conocimientos', { body: cuerpo }).then(function (r) {
    if (r.error) {
      var ctx = r.error.context;
      if (ctx && typeof ctx.json === 'function') return ctx.json().then(function (j) { throw new Error((j && j.error) || r.error.message); }, function () { throw new Error(r.error.message); });
      throw new Error(r.error.message || String(r.error));
    }
    if (r.data && r.data.error) throw new Error(r.data.error);
    return r.data || {};
  });
}
function nombresTemas_(ambito) { return leer_(hoja_('Temas')).filter(function (t) { return t.ambito === ambito; }).map(function (t) { return t.nombre; }); }
function datosEnlace(url, coleccion) {
  return funcion_({ accion: 'enlace', url: url, coleccion: coleccion || '', temas: nombresTemas_('general'), generos: nombresTemas_('musica'),
    canales: leer_(hoja_('Youtube')).filter(function (c) { return c.tema; }).map(function (c) { return { nombre: c.nombre, tema: c.tema }; }) })
    .then(function (r) { return r.resultado; });
}
/* Los resúmenes van directos de la página a Gemini (en Supabase hay un límite de 150 s y un vídeo tarda más) */
var ACCESO_G_ = null;
function accesoGemini_() {
  if (ACCESO_G_) return Promise.resolve(ACCESO_G_);
  return funcion_({ accion: 'acceso_gemini' }).then(function (r) { ACCESO_G_ = r.resultado; return ACCESO_G_; });
}
function minutos_(d) {   // «1 h 22 min», «29 min 03 s», «4:36:10» → minutos
  d = String(d || ''); var h = d.match(/(\d+)\s*h/), m = d.match(/(\d+)\s*min/), p = d.match(/^(\d+):(\d+)(?::(\d+))?$/);
  if (p) return p[3] ? (+p[1]) * 60 + (+p[2]) : (+p[1]);
  return (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
}
var MAX_MIN_VIDEO_ = 170;   // con resolución baja Gemini admite unas 3 h de vídeo
function geminiDirecto_(parts, video) {
  return accesoGemini_().then(function (acc) {
    var cuerpo = { contents: [{ parts: parts }], generationConfig: { temperature: 0.4 } };
    if (video) cuerpo.generationConfig.mediaResolution = 'MEDIA_RESOLUTION_LOW';   // para resumir basta y entra el triple de vídeo
    var modelos = acc.modelos || ['gemini-2.5-flash'], ultimo = '';
    function probar(i, intento) {
      if (i >= modelos.length) {
        if (/429/.test(ultimo)) throw new Error('Has llegado al límite gratuito de Gemini por ahora. Prueba más tarde. (' + ultimo + ')');
        if (/50[034]/.test(ultimo)) throw new Error('Gemini está saturado ahora mismo. Prueba en unos minutos. (' + ultimo + ')');
        throw new Error(ultimo || 'Gemini no ha respondido');
      }
      var modelo = modelos[i];
      return fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': acc.clave }, body: JSON.stringify(cuerpo)
      }).then(function (r) { return r.text().then(function (t) { return { st: r.status, t: t }; }); }, function (e) { return { st: 0, t: String(e && e.message || e) }; })
        .then(function (x) {
          if (x.st === 200) {
            var d = JSON.parse(x.t), out = ((d.candidates || [])[0] || {}).content;
            var txt = out && out.parts ? out.parts.filter(function (p) { return p.text && !p.thought; }).map(function (p) { return p.text; }).join('') : '';
            if (txt) return { texto: txt, modelo: modelo };
            ultimo = 'Gemini no ha devuelto texto' + (d.promptFeedback ? ' (' + JSON.stringify(d.promptFeedback) + ')' : '');
            return probar(i + 1, 0);
          }
          var msg = x.t; try { msg = JSON.parse(x.t).error.message; } catch (e) {}
          ultimo = 'Gemini ' + modelo + ' (' + x.st + '): ' + String(msg).slice(0, 300);
          if (x.st === 400 && /token|too long|exceed/i.test(msg)) throw new Error('El vídeo es demasiado largo para Gemini. Pega la transcripción (en YouTube: ··· › Mostrar transcripción) y vuelve a pedir el resumen.');
          if (x.st === 400 || x.st === 403) throw new Error(ultimo);
          if (x.st === 404 || (x.st === 429 && /quota|cuota|limit/i.test(msg))) return probar(i + 1, 0);
          if (intento < 2 && [0, 500, 503, 429, 504].indexOf(x.st) >= 0) return new Promise(function (ok) { setTimeout(ok, [3000, 8000, 15000][intento]); }).then(function () { return probar(i, intento + 1); });
          return probar(i + 1, 0);
        });
    }
    return probar(0, 0);
  });
}
function resumirConIA(episodioId, prompt, transcripcion) {
  var e = leer_(hoja_('Episodios')).find(function (x) { return String(x.id) === String(episodioId); });
  if (!e) throw new Error('No encuentro el episodio');
  var video = e.coleccion === 'youtube' && esYoutube_(e.url);
  var min = minutos_(e.duracion);
  if (video && !transcripcion && min > MAX_MIN_VIDEO_)
    throw new Error('Este vídeo dura ' + e.duracion + ' y Gemini solo puede ver vídeos de hasta unas 3 horas. Pega la transcripción (en YouTube: ··· › Mostrar transcripción) y vuelve a pedir el resumen.');
  var texto = prompt;
  if (transcripcion) texto += '\n\nFUENTE: usa esta TRANSCRIPCIÓN.\n\nTRANSCRIPCIÓN:\n' + String(transcripcion).slice(0, 400000);
  else if (video) texto += '\n\nFUENTE: mira el vídeo completo que te adjunto (imagen y audio).';
  else texto += '\n\nFUENTE: solo tienes esta descripción del episodio; dilo en la ficha rápida y no inventes.\n' + String(e.descripcion || '').slice(0, 4000);
  var conVideo = video && !transcripcion;
  var parts = conVideo ? [{ file_data: { file_uri: e.url } }, { text: texto }] : [{ text: texto }];
  return geminiDirecto_(parts, conVideo);
}
function guardarClaveGemini() {
  throw new Error('En esta versión la clave de Gemini está guardada en Supabase (Funciones de borde › Secretos › GEMINI_KEY). Para cambiarla, cámbiala allí.');
}

/* ---------- 🖼️ Imágenes: al cajón público «conocimientos-img» de Supabase ---------- */
var BUCKET_IMG_ = 'conocimientos-img', BUCKET_ADJ_ = 'adjuntos';
function nombreSeguro_(n) {
  n = String(n || 'archivo').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
  return (n || 'archivo').slice(-80);
}
function bytes_(base64) {
  var bin = atob(String(base64 || '')), n = bin.length, u8 = new Uint8Array(n);
  for (var i = 0; i < n; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}
function subirImagen(nombre, mime, base64) {
  var u8 = bytes_(base64); mime = mime || 'image/jpeg';
  var ruta = 'app/' + Date.now().toString(36) + '-' + nombreSeguro_(nombre || ('imagen.' + (mime.split('/')[1] || 'jpg')));
  return SB.storage.from(BUCKET_IMG_).upload(ruta, new Blob([u8], { type: mime }), { contentType: mime, upsert: false }).then(function (r) {
    if (r && r.error) throw new Error('No se ha podido subir la imagen: ' + r.error.message);
    return SB.storage.from(BUCKET_IMG_).getPublicUrl(ruta).data.publicUrl;
  });
}
function imagenDeUrl(u) {
  u = String(u || '').trim(); if (!/^https?:/i.test(u)) u = 'https://' + u;
  if (/googleusercontent\.com\/d\//.test(u) || u.indexOf(CONF.url + '/storage/') === 0) return u;
  var d = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=|thumbnail\?id=)([\w-]+)/);
  if (d) return 'https://lh3.googleusercontent.com/d/' + d[1] + '=w1200';
  return funcion_({ accion: 'imagen', url: u }).then(function (r) { return r.resultado; });
}

/* ---------- 📎 Adjuntos: van a Supabase Storage (cajón privado «adjuntos», carpeta conocimientos/) ----------
   La dirección guardada es la de esta web con ?adj=… : al abrirla, la web pide un enlace temporal y abre el archivo. */
function subirAdjunto(coleccion, padreId, nombre, mime, base64, titulo) {
  if (!padreId) throw new Error('Guarda antes el elemento');
  var u8 = bytes_(base64);
  if (u8.length > MAX_MB * 1024 * 1024) throw new Error('El archivo pasa de ' + MAX_MB + ' MB');
  mime = mime || 'application/octet-stream';
  var ruta = 'conocimientos/' + String(padreId).replace(/[^A-Za-z0-9_-]/g, '_') + '/' + Date.now().toString(36) + '-' + nombreSeguro_(nombre);
  return SB.storage.from(BUCKET_ADJ_).upload(ruta, new Blob([u8], { type: mime }), { contentType: mime, upsert: false }).then(function (r) {
    if (r && r.error) throw new Error('No se ha podido subir: ' + r.error.message);
    anadir_('Adjuntos', [{ coleccion: coleccion, padre_id: padreId, tipo: 'archivo', nombre: nombre, url: CONF.appUrl + '?adj=' + encodeURIComponent(ruta), file_id: 'sb:' + ruta, mime: mime, tamano: u8.length, fecha: ahoraStr_() }]);
    return leer_(hoja_('Adjuntos'));
  });
}

/* ---------- Cargar de Supabase ---------- */
function token_() {
  return SB.auth.getSession().then(function (r) {
    var s = r && r.data && r.data.session;
    if (!s) throw new Error('Se ha cerrado la sesión: vuelve a entrar');
    return s.access_token;
  });
}
/* reintentar: si falla la red o Supabase está un momento caído, se vuelve a probar (solo en lo que se puede repetir sin riesgo) */
function rest_(metodo, ruta, cuerpo, extra, reintentar) {
  var esperas = reintentar ? [1000, 3000, 8000] : [];
  function intento(n) {
    return token_().then(function (tk) {
      var h = Object.assign({ apikey: CONF.key, Authorization: 'Bearer ' + tk }, extra || {});
      var o = { method: metodo, headers: h };
      if (cuerpo !== undefined) { h['Content-Type'] = 'application/json'; o.body = JSON.stringify(cuerpo); }
      return fetch(CONF.url + '/rest/v1/' + ruta, o).then(null, function (e) { return { status: 0, text: function () { return Promise.resolve(String(e && e.message || e)); } }; });
    }).then(function (r) {
      if (r.status >= 300 || r.status === 0) return r.text().then(function (t) {
        if (n < esperas.length && [0, 408, 429, 500, 502, 503, 504].indexOf(r.status) >= 0)
          return new Promise(function (ok) { setTimeout(ok, esperas[n]); }).then(function () { return intento(n + 1); });
        var e = new Error(r.status ? 'Base de datos ' + r.status + ': ' + t.slice(0, 300) : 'Sin conexión (' + t + ')');
        e.estado = r.status;
        throw e;
      });
      return r.status === 204 ? '' : r.text();
    });
  }
  return intento(0);
}
function bajarTabla_(nombre) {
  var def = DB_DEF_[nombre], kc = 'kb_filas_' + def.tabla, prev = 0;
  try { prev = Number(localStorage.getItem(kc)) || 0; } catch (e) {}
  function trozo(desde) {
    return rest_('GET', def.tabla + '?select=*&order=pos.asc,' + def.pk + '.asc', undefined, { 'Range-Unit': 'items', Range: desde + '-' + (desde + 999) }, true).then(function (t) { return JSON.parse(t || '[]'); });
  }
  function resto(desde, acum) { return trozo(desde).then(function (L) { acum = acum.concat(L); return L.length === 1000 ? resto(desde + 1000, acum) : acum; }); }
  var n = Math.max(1, Math.ceil((prev + 1) / 1000)), ps = [];
  for (var i = 0; i < n; i++) ps.push(trozo(i * 1000));
  return Promise.all(ps).then(function (partes) {
    var filas = [].concat.apply([], partes), ult = partes[partes.length - 1];
    return ult.length === 1000 ? resto(n * 1000, filas) : filas;
  }).then(function (L) {
    try { localStorage.setItem(kc, String(L.length)); } catch (e) {}
    RAW_[nombre] = L; delete DB_[nombre];
  });
}
/* En la página de la Biblioteca (CONF.solo = 'B') solo se cargan sus tablas: la familia no ve Conocimientos */
var TODAS_ = Object.keys(DB_DEF_).filter(function (n) { return DB_DEF_[n].tabla; });
function tablas_() { return CONF.solo ? TODAS_.filter(function (n) { return DB_DEF_[n].grupo === CONF.solo; }) : TODAS_; }
function cargar_(fresco) {
  var faltan = tablas_().filter(function (n) { return fresco || (!DB_[n] && !RAW_[n]); });
  return Promise.all(faltan.map(bajarTabla_));
}
function recargarTodo_() { DB_ = {}; RAW_ = {}; SALIDA_ = []; TRABAJOS_ = []; VIEJO_ = false; return cargar_(true); }

/* ---------- Guardar en Supabase lo preparado por dbFlush_ ---------- */
function enviar_() {
  var lista = SALIDA_; SALIDA_ = [];
  var p = Promise.resolve();
  lista.forEach(function (x) {
    if (x.tipo === 'insertar') {
      // Sin «merge»: si otra persona acaba de crear algo con el mismo número, Supabase responde 409 y no se pisa nada
      for (var k = 0; k < x.filas.length; k += 500) (function (trozo) {
        p = p.then(function () { return rest_('POST', x.tabla, trozo, { Prefer: 'return=minimal' }); });
      })(x.filas.slice(k, k + 500));
    } else if (x.tipo === 'upsert') {
      for (var i = 0; i < x.filas.length; i += 500) (function (trozo) {
        p = p.then(function () { return rest_('POST', x.tabla + '?on_conflict=' + x.pk, trozo, { Prefer: 'resolution=merge-duplicates,return=minimal' }, true); });
      })(x.filas.slice(i, i + 500));
    } else {
      for (var j = 0; j < x.claves.length; j += 50) (function (trozo) {
        var l = x.texto ? trozo.map(function (v) { return '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }).join(',') : trozo.join(',');
        p = p.then(function () { return rest_('DELETE', x.tabla + '?' + x.pk + '=in.' + encodeURIComponent('(' + l + ')'), undefined, { Prefer: 'return=minimal' }, true); });
      })(x.claves.slice(j, j + 50));
    }
  });
  return p;
}
function choque_(e) { return e && (e.estado === 409 || /23505|duplicate key/i.test(e.message || '')); }

/* ---------- 📚 Biblioteca ---------- */
function bib_getAll() { return JSON.stringify(BIB.getAll()); }
var IDIOMAS_ = { spa: 'Español', eng: 'Inglés', fre: 'Francés', ita: 'Italiano', por: 'Portugués', cat: 'Catalán' };
function bib_buscarLibros(q) {   // Open Library, directamente desde la página
  q = String(q || '').trim(); if (!q) return [];
  var limpio = q.replace(/[-\s]/g, ''), esIsbn = /^\d{9}[\dXx]$|^\d{13}$/.test(limpio);
  var campos = '&fields=title,subtitle,author_name,first_publish_year,number_of_pages_median,isbn,cover_i,language,subject&limit=12';
  return fetch('https://openlibrary.org/search.json?' + (esIsbn ? 'isbn=' + limpio : 'q=' + encodeURIComponent(q)) + campos)
    .then(function (r) { return r.ok ? r.json() : { docs: [] }; }, function () { return { docs: [] }; })
    .then(function (j) {
      var docs = j.docs || [];
      docs.sort(function (x, y) { return ((y.language || []).indexOf('spa') >= 0) - ((x.language || []).indexOf('spa') >= 0) || (!!y.cover_i) - (!!x.cover_i); });
      return docs.map(function (d) {
        var lang = d.language || [];
        return { titulo: d.title + (d.subtitle ? '. ' + d.subtitle : ''), autor: (d.author_name || []).join(', '), genero: '',
          anio: d.first_publish_year || '', paginas: d.number_of_pages_median || '',
          isbn: esIsbn ? limpio : ((d.isbn || []).find(function (x) { return x.length === 13; }) || (d.isbn || [])[0] || ''),
          idioma: lang.indexOf('spa') >= 0 ? 'Español' : (lang.length === 1 ? (IDIOMAS_[lang[0]] || '') : ''),
          portada: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : '' };
      });
    });
}
function bib_buscarGoogleBooks(q) { return bib_buscarLibros(q); }
function bib_subirImagen(nombre, mime, base64) {
  var u8 = bytes_(base64); mime = mime || 'image/jpeg';
  var ruta = 'bib/' + Date.now().toString(36) + '-' + nombreSeguro_(nombre || ('imagen.' + (mime.split('/')[1] || 'jpg')));
  return SB.storage.from(BUCKET_IMG_).upload(ruta, new Blob([u8], { type: mime }), { contentType: mime, upsert: false }).then(function (r) {
    if (r && r.error) throw new Error('No se ha podido subir la imagen: ' + r.error.message);
    return SB.storage.from(BUCKET_IMG_).getPublicUrl(ruta).data.publicUrl;
  });
}
function bib_imagenDeUrl(u) {
  u = String(u || '').trim(); if (!/^https?:/i.test(u)) u = 'https://' + u;
  if (/googleusercontent\.com\/d\//.test(u) || u.indexOf(CONF.url + '/storage/') === 0) return u;
  var d = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=|thumbnail\?id=)([\w-]+)/);
  if (d) return 'https://lh3.googleusercontent.com/d/' + d[1] + '=w800';
  return funcion_({ accion: 'imagen', url: u, bib: true }).then(function (r) { return r.resultado; });
}
var BIB_API_ = ['getAll', 'saveLectura', 'deleteLectura', 'savePrompt', 'saveApunte', 'saveApuntesLote', 'deleteApunte', 'setConfig', 'saveBook', 'unificarLibros', 'deleteBook', 'buscarLibros', 'buscarGoogleBooks', 'subirImagen', 'imagenDeUrl'];

/* ---------- Las funciones que llama la página (las mismas que permitía la app de Apps Script) ---------- */
var API_ = {};
PERMITIDAS_.forEach(function (fn) { API_[fn] = eval(fn); });
BIB_API_.forEach(function (fn) { API_['bib_' + fn] = eval('bib_' + fn); });
API_.probarGemini = function () { return funcion_({ accion: 'probar' }).then(function (r) { return r.resultado; }); };

var COLA_ = Promise.resolve();
function enFila_(f) { var p = COLA_.then(f); COLA_ = p.catch(function () {}); return p; }

/* Lo que solo consulta fuera (Gemini, otras webs, Open Library) o sube una imagen suelta no toca la base de datos:
   va por su cuenta, sin hacer esperar a los guardados (un resumen de vídeo puede tardar minutos). */
var SIN_COLA_ = { datosEnlace: 1, resumirConIA: 1, imagenDeUrl: 1, subirImagen: 1, probarGemini: 1,
  bib_buscarLibros: 1, bib_buscarGoogleBooks: 1, bib_imagenDeUrl: 1, bib_subirImagen: 1 };
function sinCola_(fn, args) {
  return cargar_(false).then(function () { return API_[fn].apply(null, args); }).then(null, function (e) {
    if (e && /^FALTA:/.test(e.message)) return enFila_(function () { return ejecutar_(fn, args, false); });   // los datos se estaban recargando
    throw e;
  });
}

/* ⚠️ Si algo no se guarda, se avisa siempre (aunque la pantalla que lo pidió no lo enseñe) */
function avisoError_(msg) {
  try {
    var d = document.getElementById('avisoGuardar');
    if (!d) {
      d = document.createElement('div'); d.id = 'avisoGuardar';
      d.style.cssText = 'position:fixed;left:12px;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:9999;max-width:560px;margin:0 auto;background:#b91c1c;color:#fff;border-radius:12px;padding:12px 40px 12px 14px;font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)';
      document.body.appendChild(d);
    }
    d.textContent = '⚠️ ' + msg + ' He vuelto a leer los datos: revisa el último cambio y repítelo si falta.';
    var x = document.createElement('button'); x.textContent = '✕'; x.title = 'Cerrar';
    x.style.cssText = 'position:absolute;top:6px;right:8px;background:none;border:0;color:#fff;font-size:18px;cursor:pointer';
    x.onclick = function () { d.remove(); }; d.appendChild(x);
  } catch (e) {}
}

/* Mientras quede algo por guardar, cerrar la pestaña pide confirmación */
var PENDIENTES_ = 0;
window.addEventListener('beforeunload', function (ev) { if (PENDIENTES_ > 0) { ev.preventDefault(); ev.returnValue = ''; } });

function ejecutar_(fn, args, reintento) {
  var f = API_[fn];
  if (fn === 'getData' && args && args[0]) VIEJO_ = true;        // ↻ releer todo de Supabase
  if (!f) return Promise.reject(new Error('La web no sabe hacer «' + fn + '»'));
  var antes = VIEJO_ ? recargarTodo_() : Promise.resolve();
  return antes.then(function () { return cargar_(false); }).then(function () {
    var r, error = null;
    TRABAJOS_ = [];
    // Cada intento trabaja con una copia de lo que manda la página (como en Apps Script): así, si hay que repetir,
    // no arrastra el número que se le puso en el intento anterior.
    var copia = args;
    try { copia = typeof structuredClone === 'function' ? structuredClone(args) : JSON.parse(JSON.stringify(args)); } catch (e) {}
    try { r = f.apply(null, copia); } catch (e) { error = e; }
    if (error && /^FALTA:/.test(error.message) && !reintento) { SALIDA_ = []; TRABAJOS_ = []; VIEJO_ = true; return ejecutar_(fn, args, true); }
    var asincrono = r && typeof r.then === 'function';
    return (asincrono ? r : Promise.resolve(r)).then(function (x) { r = x; }, function (e) { error = error || e; }).then(function () {
      if (error) {
        // La operación ha fallado: no se guarda nada a medias y la copia en memoria vuelve a ser la de Supabase
        SALIDA_ = []; TRABAJOS_ = []; VIEJO_ = true;
        throw error;
      }
      try { dbFlush_(); } catch (e) {
        SALIDA_ = []; TRABAJOS_ = []; VIEJO_ = true;
        avisoError_('No se ha podido preparar el guardado (' + (e && e.message || e) + ').');
        throw e;
      }
      var borrarArch = TRABAJOS_; TRABAJOS_ = [];
      return enviar_().then(function () {
        if (borrarArch.length) SB.storage.from(BUCKET_ADJ_).remove(borrarArch).then(function () {}, function () {});
        return r;
      }, function (e) {
        VIEJO_ = true; SALIDA_ = [];
        // Otra persona ha creado algo con el mismo número a la vez: se vuelve a leer todo y se repite con un número nuevo
        if (choque_(e) && !reintento) return ejecutar_(fn, args, true);
        var msg = 'No se ha podido guardar: ' + (e && e.message ? e.message : e);
        avisoError_(msg);
        throw new Error(msg);
      });
    });
  });
}

/* ---------- Tiempo real: lo que cambia fuera (Claude, Cooking, la app de Apps Script) entra solo ---------- */
var TABLA_A_HOJA_ = {};

function aplicarCambio_(tabla, ev) {
  var nombre = TABLA_A_HOJA_[tabla]; if (!nombre) return false;
  var st = DB_[nombre];
  if (!st) { if (RAW_[nombre]) { dbStore_(nombre); st = DB_[nombre]; } else return false; }
  var def = DB_DEF_[nombre], pk = def.pk, c = st.cab.indexOf(pk);
  var busca = function (k) { for (var i = 0; i < st.rows.length; i++) if (String(st.rows[i][c]).trim() === k) return i; return -1; };
  if (ev.eventType === 'DELETE') {
    var kd = String((ev.old || {})[pk]); var id = busca(kd);
    if (id < 0) return false;
    st.rows.splice(id, 1); st.ids.splice(id, 1); delete st.orig[kd]; return true;
  }
  var row = ev.new || {};
  // ⚠️ Supabase no manda las columnas largas que no han cambiado (p. ej. notas de más de ~2 KB):
  // si una columna no viene en el aviso, se conserva la que ya teníamos (si no, la nota se quedaría vacía)
  var i0 = busca(String(row[pk] == null ? '' : row[pk]).trim()), prev = i0 >= 0 ? st.rows[i0] : null;
  var fila = st.cab.map(function (col, n) { return (prev && !(col in row)) ? prev[n] : dbACelda_(row[col], def.tipos[col] || 'text'); });
  var o = dbFilaABase_(nombre, st.cab, fila); if (!o) return false;
  var k = String(o[pk]), ser = JSON.stringify(o);
  if (st.orig[k] === ser) return false;
  var i = busca(k);
  if (i >= 0) st.rows[i] = fila; else { st.rows.push(fila); st.ids.push(null); }
  st.orig[k] = ser;
  return true;
}
var CAMBIO_T_ = null;
function escuchar_() {
  tablas_().forEach(function (n) { TABLA_A_HOJA_[DB_DEF_[n].tabla] = n; });
  var canal = SB.channel(CONF.solo ? 'biblioteca' : 'conocimientos');
  Object.keys(TABLA_A_HOJA_).forEach(function (t) {
    canal.on('postgres_changes', { event: '*', schema: 'public', table: t }, function (ev) {
      enFila_(function () {
        if (aplicarCambio_(t, ev) && AL_CAMBIAR_) { clearTimeout(CAMBIO_T_); CAMBIO_T_ = setTimeout(AL_CAMBIAR_, 400); }
      });
    });
  });
  canal.subscribe(function (estado) { if (estado === 'CHANNEL_ERROR' || estado === 'TIMED_OUT') VIEJO_ = true; });
}

return {
  iniciar: function (conf, sb, alCambiar) { Object.assign(CONF, conf); SB = sb; AL_CAMBIAR_ = alCambiar; VIEJO_ = true; escuchar_(); },
  llamar: function (fn, args) {
    args = args || [];
    if (SIN_COLA_[fn] && API_[fn]) return sinCola_(fn, args);
    var lee = fn === 'getData' || fn === 'bib_getAll';
    if (!lee) PENDIENTES_++;
    var p = enFila_(function () { return ejecutar_(fn, args, false); });
    if (!lee) p.then(function () { PENDIENTES_--; }, function () { PENDIENTES_--; });
    return p;
  },
  estado: function () { return funcion_({ accion: 'estado' }).then(function (r) { CONF.tieneClave = !!(r.resultado && r.resultado.tieneClave); return CONF.tieneClave; }, function () { return CONF.tieneClave; }); },
  viejo: function () { VIEJO_ = true; },
  _prueba: { aplicarCambio: aplicarCambio_, DB: function () { return DB_; }, getData: function () { return getData(); } }
};
})();
