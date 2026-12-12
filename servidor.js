/* =====================================================================
 *  🗄️ Conocimientos · Nivel 2 — «el servidor dentro de la página»
 *
 *  Aquí corre en el navegador el MISMO código que la app de Apps Script (Code.gs y BaseDatos.gs),
 *  pero en vez de pedir cada cosa a Google, trabaja con una copia de los datos en memoria y guarda
 *  en Supabase solo lo que cambia. Lo que no puede hacer una página (Gemini, leer otras webs, traer
 *  imágenes) lo hace la función «conocimientos» de Supabase.
 * ===================================================================== */
var SERVIDOR = (function () {

var CONF = { url: '', key: '', appUrl: '', tieneClave: false };
var SB = null;                 // cliente de supabase-js (sesión, tiempo real y archivos)
var TRABAJOS_ = [];            // archivos de Storage que hay que borrar tras guardar
var SALIDA_ = [];              // peticiones a Supabase pendientes de enviar (las prepara dbFlush_)
var RAW_ = {};                 // filas recién descargadas de Supabase, aún sin convertir
var VIEJO_ = false;            // hay que volver a descargar todo antes de la próxima operación
var AL_CAMBIAR_ = null;        // la página quiere saber cuándo llega algo de fuera (móvil, Claude, Cooking…)

/* ---------------- Lo justo de Apps Script para que Code.gs funcione aquí ---------------- */
var FMT_ = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
var Utilities = {
  formatDate: function (d, tz, fmt) {
    var p = {}; FMT_.formatToParts(d).forEach(function (x) { p[x.type] = x.value; });
    return fmt.replace(/'T'/g, 'T').replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute).replace('ss', p.second);
  },
  getUuid: function () { return (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function () { return Math.floor(Math.random() * 16).toString(16); }); },
  sleep: function () {}
};
var LockService = { getScriptLock: function () { return { waitLock: function () {}, tryLock: function () { return true; }, releaseLock: function () {}, hasLock: function () { return true; } }; } };
var CACHE_ = {};
var CacheService = { getScriptCache: function () { return {
  get: function (k) { return CACHE_[k] || null; }, put: function (k, v) { CACHE_[k] = v; }, remove: function (k) { delete CACHE_[k]; }, removeAll: function (ks) { ks.forEach(function (k) { delete CACHE_[k]; }); },
  getAll: function (ks) { var o = {}; ks.forEach(function (k) { if (CACHE_[k]) o[k] = CACHE_[k]; }); return o; }, putAll: function (o) { Object.assign(CACHE_, o); } }; } };
var PROPS_ = {};
var PropertiesService = { getScriptProperties: function () { return {
  getProperty: function (k) { if (k === 'USAR_SUPABASE') return 'si'; if (k === 'GEMINI_KEY') return CONF.tieneClave ? 'si' : null; return PROPS_[k] === undefined ? null : PROPS_[k]; },
  setProperty: function (k, v) { PROPS_[k] = String(v); }, deleteProperty: function (k) { delete PROPS_[k]; } }; } };
var SpreadsheetApp = { getActive: function () { return { getUrl: function () { return ''; }, getSheetByName: function () { return null; }, getId: function () { return 'conocimientos'; } }; }, flush: function () {} };
var ScriptApp = { getService: function () { return { getUrl: function () { return CONF.appUrl; } }; }, getProjectTriggers: function () { return []; } };
var Session = { getScriptTimeZone: function () { return 'Europe/Madrid'; }, getActiveUser: function () { return { getEmail: function () { return ''; } }; }, getEffectiveUser: function () { return { getEmail: function () { return ''; } }; } };
// Borrar el archivo de un adjunto: los de Storage los borra la web; los antiguos de Drive se quedan en tu Drive
var DriveApp = { getFileById: function (id) { return { setTrashed: function () {
  id = String(id);
  if (/^sb:/.test(id)) TRABAJOS_.push(id.slice(3));
} }; } };
var UrlFetchApp = { fetch: function () { throw new Error('Esto lo hace la función de Supabase'); }, fetchAll: function () { throw new Error('Esto lo hace la función de Supabase'); } };
var HtmlService = {};

/* ===================== Code.gs y BaseDatos.gs (tal cual) ===================== */

/**
 * 🧠 CONOCIMIENTOS — App de Juan Diego
 * Fuentes · Cursos · Podcasts · YouTube · Libros (enlazado con la Biblioteca) · Ideas · IA (Prompts, Creaciones, Herramientas) · Informática
 * Hoja de Google "Conocimientos" + Apps Script.
 * 📚 Lleva dentro también la app Biblioteca (archivos Biblioteca.gs y Bib*.html), con su propia hoja y su configuración.
 *
 * Adjuntos y notas (igual que en la app Tareas):
 *   · Columna «notas» en cada colección y en Episodios/Fichas: texto libre con entradas (aaaammdd-hhmm resumen…) y correos pegados.
 *   · Hoja Adjuntos: archivos (en la carpeta de Drive «Conocimientos – adjuntos») y enlaces de cada elemento.
 *   · Hoja NotasLargas: notas de más de 45.000 caracteres, en trozos; en la celda queda «§NL§» + el principio.
 */

const ESQUEMA = {
  Cursos:       ['id','nombre','plataforma','profesor','url','tema','estado','progreso','fecha_inicio','fecha_fin','precio','certificado','valoracion','favorito','notas','creado','fuente_id'],
  Podcasts:     ['id','nombre','autor','plataforma','url','tema','estado','valoracion','favorito','notas','creado','fuente_id'],
  Youtube:      ['id','nombre','url','tema','estado','valoracion','favorito','notas','creado','fuente_id'],
  Ideas:        ['id','titulo','descripcion','tema','estado','prioridad','favorito','creado','notas'],
  Prompts:      ['id','titulo','prompt','tema','ia','etiquetas','favorito','usos','notas','creado'],
  Creaciones:   ['id','nombre','tipo','ia','url','estado','tema','descripcion','favorito','notas','creado'],
  Herramientas: ['id','nombre','url','categoria','plan','precio','valoracion','favorito','notas','creado'],
  Informatica:  ['id','titulo','seccion','tipo','contenido','url','etiquetas','favorito','creado','notas'],
  Musica:       ['id','titulo','tipo','artista','album','anio','tema','url','portada','valoracion','favorito','etiquetas','notas','creado'],
  Notas:        ['id','coleccion','padre_id','titulo','contenido','url','ref','fecha','favorito'],
  Episodios:    ['id','coleccion','padre_id','titulo','numero','fecha','url','duracion','invitado','estado','valoracion','favorito','creado','tema','descripcion','miniatura','notas','prioridad','canal'],
  Secciones:    ['id','nombre','icono','descripcion','orden'],
  Fichas:       ['id','seccion_id','titulo','tema','fuente','url','descripcion','etiquetas','favorito','creado','notas','fuente_id'],
  Fuentes:      ['id','nombre','tipo','tema','descripcion','web','youtube','blog','newsletter','instagram','x','linkedin','tiktok','facebook','otros_enlaces','valoracion','favorito','notas','creado'],
  Apuntes:      ['id','padre_tipo','padre_id','tipo','titulo','texto','ref','orden','fecha','por'],
  Temas:        ['id','ambito','nombre','orden'],
  Temario:      ['id','curso_id','tipo','padre','orden','titulo','url','estado','fecha','notas','creado'],
  PromptsResumen: ['id','nombre','version','texto','notas','fecha'],
  Adjuntos:     ['id','coleccion','padre_id','tipo','nombre','url','file_id','mime','tamano','fecha'],
  NotasLargas:  ['hoja','padre_id','parte','texto']
};
/* Hojas cuyas filas tienen notas con entradas */
const CON_NOTAS = ['Fuentes','Cursos','Podcasts','Youtube','Ideas','Prompts','Creaciones','Herramientas','Informatica','Musica','Episodios','Fichas','Notas','Temario'];
/* columna con las entradas: «notas», salvo en los apuntes (hoja Notas), que es «contenido» */
function campoNota_(n) { return n === 'Notas' ? 'contenido' : 'notas'; }

/* Hoja de la app Biblioteca (para los aprendizajes de libros) */
const BIBLIOTECA_ID = '1H6PZYbwHNQe-d3GkzxXI-TCsJjGkBZlfqkqTmYEgtCw';

/* ---------- Web app (Conocimientos + Biblioteca en una sola app) ----------
 * · ?app=bib → Biblioteca (para toda la familia).
 * · Sin parámetro → Conocimientos, que está protegido con TU CLAVE:
 *   la página guarda la clave en cada dispositivo y la manda en cada llamada (función llamar).
 *   Así no dependemos de que Google nos diga el correo de quien entra (con «Ejecutar como: Yo» no lo da).
 * · ?app=bib&libro=ID abre directamente la ficha de un libro.
 */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.app === 'bib') return bibPagina_(p, false);
  preparar_(); dbFlush_();
  return HtmlService.createHtmlOutputFromFile('Index')
    .append('<script>window.APP_URL=' + JSON.stringify(ScriptApp.getService().getUrl()) + ';</script>')
    .setTitle('Conocimientos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/* ---------- 🔑 Clave de Conocimientos ---------- */
let LLAVE_OK_ = false;   // se pone a true dentro de llamar() cuando la clave es buena (vale solo para esa llamada)
function hashLlave_(t) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'conoc|' + String(t || ''), Utilities.Charset.UTF_8)
    .map(b => ('0' + (b & 255).toString(16)).slice(-2)).join('');
}
function llaveValida_(t) {
  const h = PropertiesService.getScriptProperties().getProperty('LLAVE_DUENO');
  return !!h && !!t && hashLlave_(t) === h;
}
/* ¿Eres tú? Por la clave o, si Google lo da, por el correo */
function esYo_() {
  if (LLAVE_OK_) return true;
  try { const a = Session.getActiveUser().getEmail(); return !!a && a === Session.getEffectiveUser().getEmail(); }
  catch (e) { return false; }
}
function soloYo_() { if (!esYo_()) throw new Error('LLAVE: esta parte de la app es privada'); }

/** La página de Conocimientos llama a todo a través de aquí, con tu clave */
const PERMITIDAS_ = ['getData', 'guardar', 'guardarLote', 'importarTemario', 'borrar', 'guardarApunte', 'borrarApunte', 'importarApuntes', 'usarPrompt',
  'guardarClaveGemini', 'datosEnlace', 'resumirConIA', 'subirImagen', 'imagenDeUrl', 'portadaLibro', 'subirAdjunto', 'anadirEnlace', 'borrarAdjunto', 'importarLibro'];
function llamar(llave, fn, args) {
  if (!llaveValida_(llave)) throw new Error('LLAVE: clave incorrecta');
  if (PERMITIDAS_.indexOf(fn) < 0) throw new Error('Función no permitida: ' + fn);
  LLAVE_OK_ = true;
  try { return globalThis[fn].apply(null, args || []); }
  finally { dbFlush_(); }   // 🗄️ con Supabase: guarda lo que haya quedado pendiente
}
/** ¿Hay clave creada? ¿Es buena la que tiene este dispositivo? */
function estadoLlave(llave) {
  const hay = !!PropertiesService.getScriptProperties().getProperty('LLAVE_DUENO');
  return { hay: hay, ok: hay && llaveValida_(llave) };
}
/** Crea la clave (solo si todavía no hay ninguna) */
function crearLlave(llave) {
  llave = String(llave || '');
  if (llave.length < 6) throw new Error('La clave debe tener al menos 6 caracteres');
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const p = PropertiesService.getScriptProperties();
    if (p.getProperty('LLAVE_DUENO')) throw new Error('Ya hay una clave creada');
    p.setProperty('LLAVE_DUENO', hashLlave_(llave));
    return true;
  } finally { lock.releaseLock(); }
}
/** Si olvidas la clave: ejecuta esto desde el editor y la app te dejará crear otra */
function borrarClave() { PropertiesService.getScriptProperties().deleteProperty('LLAVE_DUENO'); Logger.log('Clave borrada: abre la app y crea una nueva'); }

/** Ejecútalo UNA vez desde el editor: crea las pestañas y los temas iniciales. */
function setup() {
  asegurarHojas_();
  sembrar_();
  getBiblioteca_(); // pide el permiso para leer la Biblioteca
  dbFlush_();
}

/* ---------- Lectura ---------- */
/* ⚡ Velocidad:
   · Las pestañas, prompts y temas iniciales se comprueban UNA vez (y otra vez solo si cambia el ESQUEMA), no en cada carga.
   · Todo lo leído se guarda en la caché del script. Se vuelve a leer la hoja solo si ha cambiado algo:
     cualquier guardado desde la app, o un cambio hecho a mano / por Claude en la hoja o en la Biblioteca (fecha de modificación del archivo).
   · Se devuelve como texto JSON (viaja más rápido que un objeto). */
function getData(fresco) { soloYo_();
  preparar_();
  const p = PropertiesService.getScriptProperties();
  if (fresco) {   /* ↻: volver a leerlo todo de las hojas */
    ['C_GEN', 'B_GEN'].forEach(k => p.setProperty(k, String(Number(p.getProperty(k) || 0) + 1)));
    CacheService.getScriptCache().removeAll(['LU_' + ss_().getId(), 'LU_' + BIBLIOTECA_ID]);
  }
  const gC = genDe_('C', ss_().getId()), vB = verBib_();
  const verh = JSON.parse(p.getProperty('C_VERH') || '{}');
  const nombres = Object.keys(ESQUEMA).filter(n => n !== 'NotasLargas');
  const kTot = 'D' + gC + '_' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, JSON.stringify(verh))).slice(0, 12) + '_' + vB;
  let s = fresco ? null : cacheLeer_(kTot);
  if (!s) {
    /* Cada pestaña tiene su trozo de caché: solo se lee de la hoja lo que ha cambiado */
    const claves = nombres.map(n => 'H' + gC + '_' + n + '_' + (Number(verh[n]) || 0));
    const kb = 'B' + vB;
    const en = fresco ? {} : cacheLeerVarios_(claves.concat([kb]));
    let hojas = null, largas = null;
    const partes = nombres.map((n, i) => {
      let t = en[claves[i]];
      if (t == null) {
        if (!hojas) { hojas = {}; ss_().getSheets().forEach(sh => hojas[sh.getName()] = sh); }
        const o = {}; o[n] = leer_(hojas[n]);
        if (CON_NOTAS.indexOf(n) >= 0 && o[n].some(x => String(x[campoNota_(n)] || '').indexOf(MARCA_NL) === 0)) { if (!largas) largas = leer_(hojas.NotasLargas); expandirNotas_(o, largas); }
        t = JSON.stringify(o[n]); cacheGuardar_(claves[i], t);
      }
      return JSON.stringify(n) + ':' + t;
    });
    let b = en[kb];
    if (b == null) {
      try { b = JSON.stringify(getBiblioteca_()); cacheGuardar_(kb, b); }
      catch (e) { b = JSON.stringify({ error: String(e.message || e), libros: [], apuntes: [] }); }
    }
    s = '{' + partes.join(',') + ',"Biblio":' + b + '}';
    cacheGuardar_(kTot, s);
  }
  const clave = !!p.getProperty('GEMINI_KEY');
  dbFlush_();   // 🗄️ preparar_() puede haber creado prompts o temas
  return s.slice(0, -1) + ',"hoy":"' + hoy_() + '","tieneClave":' + clave + '}';
}

/* Comprueba pestañas, prompts y temas solo cuando hace falta */
function preparar_() {
  const p = PropertiesService.getScriptProperties();
  const firma = Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, 'prep1|' + JSON.stringify(ESQUEMA)));
  if (p.getProperty('PREP') === firma) return;
  asegurarHojas_();
  asegurarPromptCurso_();
  asegurarPromptsEpisodios_();
  asegurarTemasMusica_();
  if (typeof cargarTemarioMaster_ === 'function') cargarTemarioMaster_();
  p.setProperty('PREP', firma);
  subeVersion_(null);
}

/* La caché admite ~100 KB por valor: el texto se guarda en trozos */
const CACHE_TROZO = 30000;
function cacheLeer_(k) {
  try {
    const c = CacheService.getScriptCache(), n = Number(c.get(k + '_n') || 0);
    if (!n) return null;
    const ks = []; for (let i = 0; i < n; i++) ks.push(k + '_' + i);
    const v = c.getAll(ks); let s = '';
    for (const x of ks) { if (v[x] == null) return null; s += v[x]; }
    return s;
  } catch (e) { return null; }
}
/* Lee muchos valores de la caché en solo 2 llamadas (en vez de 2 por valor) */
function cacheLeerVarios_(ks) {
  const out = {};
  try {
    const c = CacheService.getScriptCache(), ns = c.getAll(ks.map(k => k + '_n')), trozos = [];
    ks.forEach(k => { const n = Number(ns[k + '_n'] || 0); for (let i = 0; i < n; i++) trozos.push(k + '_' + i); });
    const v = trozos.length ? c.getAll(trozos) : {};
    ks.forEach(k => { const n = Number(ns[k + '_n'] || 0); if (!n) return; let s = ''; for (let i = 0; i < n; i++) { const x = v[k + '_' + i]; if (x == null) return; s += x; } out[k] = s; });
  } catch (e) { }
  return out;
}
function cacheGuardar_(k, s) {
  try {
    const c = CacheService.getScriptCache(), o = {}; let n = 0;
    for (let i = 0; i < s.length; i += CACHE_TROZO) o[k + '_' + (n++)] = s.slice(i, i + CACHE_TROZO);
    c.putAll(o, 21600);
    c.put(k + '_n', String(n), 21600);
  } catch (e) { }
}

function getBiblioteca_() {
  const ss = bibSS_();
  const libros = leer_(ss.getSheetByName('Libros')).map(l => ({ id: l.id, titulo: l.titulo, autor: l.autor, estado: l.estado, portada: l.portada, tema: l.tema, genero: l.genero, serie: l.serie }));
  const apuntes = leer_(ss.getSheetByName('Apuntes'));
  /* 📖 Lo que estás leyendo tú (para el Inicio común) */
  const leyendo = leer_(ss.getSheetByName('Lecturas')).filter(x => x.lector === 'Juan Diego' && x.estado === 'Leyendo').map(x => String(x.libro_id));
  /* 🧠 Última versión del prompt «Resumen de libro» (para la ficha común) */
  const pr = leer_(ss.getSheetByName('Prompts')).filter(p => p.nombre === 'Resumen de libro').sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0))[0];
  return { libros: libros, apuntes: apuntes, leyendo: leyendo, prompt: pr ? { texto: pr.texto, version: pr.version } : null };
}

function leer_(sh) {
  if (!sh) return [];
  const v = sh.getDataRange().getValues();   // una sola llamada por hoja
  if (v.length < 2) return [];
  const h = v.shift();
  const tz = Session.getScriptTimeZone();
  return v.filter(r => r.some(x => x !== '')).map(r => {
    const o = {};
    h.forEach((k, i) => {
      if (!k) return;
      let x = r[i];
      if (x instanceof Date) x = Utilities.formatDate(x, tz, 'yyyy-MM-dd');
      o[k] = x;
    });
    return o;
  });
}

/* ---------- Escritura ---------- */
function guardar(n, obj) { soloYo_();
  return conLockH_([n], () => {
    const cn = campoNota_(n);
    const larga = CON_NOTAS.indexOf(n) >= 0 && obj[cn] !== undefined ? String(obj[cn] || '') : null;
    if (larga !== null && larga.length > notaMax_()) obj[cn] = MARCA_NL + larga.slice(0, 1000);
    const r = guardar_(hoja_(n), obj, false);
    if (larga !== null) {
      borrarNotaLarga_(n, r.id);
      if (larga.length > notaMax_()) { guardarNotaLarga_(n, r.id, larga); r[cn] = larga; }
    }
    return r;
  });
}
/* 📚 Temario pegado de golpe: todas las filas en una sola escritura */
function importarTemario(cursoId, filas) { soloYo_();
  return conLockH_(['Temario'], () => { anadir_('Temario', filas.map(f => Object.assign({}, f, { curso_id: cursoId }))); return filas.length; });
}
function borrarTemarioDe_(campo, valor) {
  const sh = hoja_('Temario'); if (!sh) return;
  const filas = leer_(sh).filter(x => String(x[campo]) === String(valor));
  filas.forEach(x => { borrarDonde_('Apuntes', 'padre_id', x.id); borrarAdjuntosDe_(x.id); borrarNotaLarga_('Temario', x.id); });
  if (filas.length) borrarDonde_('Temario', campo, valor);
}
function guardarLote(n, lista) { soloYo_(); return conLockH_([n], () => lista.map(o => guardar_(hoja_(n), o, false))); }
function borrar(n, id) { soloYo_();
  return conLock_(() => {
    const sh = hoja_(n);
    const f = buscarFila_(sh, id);
    if (f) sh.deleteRow(f);
    if (n === 'Podcasts' || n === 'Youtube') {
      leer_(hoja_('Episodios')).filter(e => String(e.padre_id) === String(id)).forEach(e => { borrarDonde_('Apuntes', 'padre_id', e.id); borrarAdjuntosDe_(e.id); borrarNotaLarga_('Episodios', e.id); });
      borrarDonde_('Episodios', 'padre_id', id);
    }
    if (CON_NOTAS.indexOf(n) >= 0) { borrarAdjuntosDe_(id); borrarNotaLarga_(n, id); }
    if (n === 'Episodios' || n === 'Fichas' || n === 'Cursos' || n === 'Temario') borrarDonde_('Apuntes', 'padre_id', id);
    /* 📚 Temario: al borrar un módulo se van sus lecciones; al borrar un curso, todo su temario */
    if (n === 'Temario' || n === 'Cursos') borrarTemarioDe_(n === 'Temario' ? 'padre' : 'curso_id', id);
    if (n === 'Fuentes') quitarFuente_(id);
    if (n !== 'Notas' && n !== 'Apuntes') {
      leer_(hoja_('Notas')).filter(x => String(x.padre_id) === String(id)).forEach(x => { borrarAdjuntosDe_(x.id); borrarNotaLarga_('Notas', x.id); });
      borrarDonde_('Notas', 'padre_id', id);
    }
    return true;
  });
}

/** Al borrar una fuente, sus podcasts, canales, cursos y fichas se quedan sin fuente (no se borran). */
function quitarFuente_(id) {
  ['Cursos', 'Podcasts', 'Youtube', 'Fichas'].forEach(n => {
    const sh = hoja_(n), lr = sh.getLastRow(); if (lr < 2) return;
    const c = cabecera_(sh).indexOf('fuente_id'); if (c < 0) return;
    const r = sh.getRange(2, c + 1, lr - 1, 1), v = r.getValues();
    let cambia = false; v.forEach(x => { if (String(x[0]) === String(id)) { x[0] = ''; cambia = true; } });
    if (cambia) r.setValues(v);
  });
}

/** Aprendizajes de libros: se guardan en la pestaña Apuntes de la Biblioteca. */
function guardarApunte(obj) { soloYo_();
  return conLockH_('B', () => {
    const sh = bibSS_().getSheetByName('Apuntes');
    if (!obj.id) { obj.fecha = obj.fecha || hoy_(); obj.por = obj.por || 'Juan Diego'; }
    return guardar_(sh, obj, true);
  });
}
function borrarApunte(id) { soloYo_();
  return conLockH_('B', () => {
    const sh = bibSS_().getSheetByName('Apuntes');
    const f = buscarFila_(sh, id);
    if (f) sh.deleteRow(f);
    return true;
  });
}

/** 📥 Importa el resumen de un LIBRO (desde la ficha común) a los Apuntes de la Biblioteca.
 *  Si se pide sustituir, quita antes lo importado de esos mismos apartados (lo hecho por una IA), nunca lo que escribiste tú. */
function importarLibro(libroId, lista, reemplazar) {
  soloYo_();
  const IAS_ = ['Claude', 'ChatGPT', 'Gemini', 'Copilot', 'Otra'];
  if (reemplazar) conLockH_('B', () => {
    const sh = bibSS_().getSheetByName('Apuntes'), lr = sh.getLastRow();
    if (lr < 2) return;
    const hd = cabecera_(sh), v = sh.getRange(2, 1, lr - 1, hd.length).getValues();
    const il = hd.indexOf('libro_id'), it = hd.indexOf('tipo'), ip = hd.indexOf('por');
    const tipos = {}; lista.forEach(a => tipos[a.tipo] = 1);
    for (let i = v.length - 1; i >= 0; i--)
      if (String(v[i][il]) === String(libroId) && tipos[v[i][it]] && IAS_.indexOf(String(v[i][ip])) >= 0) sh.deleteRow(i + 2);
  });
  const r = BIB.saveApuntesLote(lista);
  marcaEscrito_('B');
  return { apuntes: r.apuntes.length, libros: r.libros.length };
}

/** Importa los apartados de un resumen (sustituye los mismos apartados si se pide). */
function importarApuntes(pt, pid, lista, reemplazar) { soloYo_();
  return conLockH_(['Apuntes'], () => {
    if (reemplazar) {
      const tipos = {}; lista.forEach(a => tipos[a.tipo] = 1);
      const sh = hoja_('Apuntes'), lr = sh.getLastRow();
      if (lr > 1) {
        const hd = cabecera_(sh), v = sh.getRange(2, 1, lr - 1, hd.length).getValues();
        const ip = hd.indexOf('padre_id'), it = hd.indexOf('tipo');
        for (let i = v.length - 1; i >= 0; i--) if (String(v[i][ip]) === String(pid) && tipos[v[i][it]] && v[i][it] !== 'nota') sh.deleteRow(i + 2);
      }
    }
    const hoy = hoy_();
    anadir_('Apuntes', lista.map((a, i) => Object.assign({ padre_tipo: pt, padre_id: pid, orden: i + 1, fecha: hoy }, a)));
    return lista.length;
  });
}

/** Crea el prompt "Resumen de curso" si aún no existe (secciones como en Biblioteca, sin cómic). */
function asegurarPromptCurso_() {
  const sh = hoja_('PromptsResumen');
  if (leer_(sh).some(p => p.nombre === 'Resumen de curso')) return;
  const texto = 'Actúa como un experto en aprendizaje y editor de resúmenes. Tu objetivo es que yo entienda, recuerde y APLIQUE lo que he aprendido en este curso.\n\n' +
    'CURSO: [título]\nPLATAFORMA: [plataforma]\nPROFESOR: [profesor]\nENLACE: [enlace]\n\n' +
    'MIS APUNTES DEL CURSO (úsalos como fuente principal; si faltan partes, complétalas solo con lo que conozcas de verdad del curso):\n[apuntes]\n\n' +
    'REGLA DE ORO: nunca inventes citas textuales, nombres ni recursos. Si no estás seguro de algo, escribe "(no verificado)".\n\n' +
    'Entrégame esto, en este orden:\n\n' +
    '1. FICHA RÁPIDA\n   - Tema, profesor, a quién va dirigido y nivel.\n   - La idea central en una sola frase.\n   - Resumen de 3 líneas.\n\n' +
    '2. RESUMEN POR MÓDULOS\n   - Tabla: Módulo / lección | Idea principal (2-3 frases y el ejemplo que use).\n\n' +
    '3. LAS ENSEÑANZAS CLAVE (de 5 a 10)\n   - Cada una con: qué dice, por qué importa y cómo aplicarla esta semana (acción concreta).\n\n' +
    '4. FRASES DESTACADAS\n   - Hasta 10 frases del curso o de mis apuntes. Solo citas reales; marca las paráfrasis.\n\n' +
    '5. LIBROS RECOMENDADOS\n   - Tabla: Libro o recurso | Autor | En qué contexto se menciona | ¿Merece la pena? (por qué).\n   - Solo lo que se menciona de verdad; si no hay, propón 3 libros relacionados marcados como "(sugerencia)".\n\n' +
    '6. CONCEPTOS Y MODELOS MENTALES\n   - Términos, frameworks o métodos explicados en 1-2 líneas.\n\n' +
    '7. CRÍTICA HONESTA\n   - Puntos débiles, ideas discutibles o lo que falta.\n\n' +
    '8. PLAN DE ACCIÓN DE 7 DÍAS\n   - Un hábito o ejercicio por día para practicar lo aprendido.\n\n' +
    '9. MAPA MENTAL\n   - En Markdown: # título, ## ramas principales, ### subramas, - hojas. En un bloque de código para pegar en XMind.\n\n' +
    '10. AUTOEVALUACIÓN\n    - 8 preguntas para comprobar que lo he entendido (respuestas al final).\n\n' +
    '11. FLASHCARDS\n    - 20 tarjetas con los conceptos y enseñanzas clave.\n    - Formato: "Pregunta;Respuesta", una por línea, listo para importar en Anki o Quizlet.\n\n' +
    '12. CUENTOS Y FÁBULAS\n    - Historias, anécdotas, casos o ejemplos del curso (o una fábula que ilustre la idea central). De cada uno: título, la historia en 3-5 líneas y su moraleja.\n\n' +
    'FORMATO (para importarlo en Conocimientos):\n' +
    '- Cada apartado con su título numerado tal cual: "## 1. 📇 Ficha rápida", "## 2. 🧭 Resumen por módulos", "## 3. 💡 Enseñanzas", "## 4. 💬 Frases destacadas", "## 5. 📚 Libros recomendados", "## 6. 🧩 Conceptos y modelos mentales", "## 7. ⚖️ Crítica honesta", "## 8. 📅 Plan de acción", "## 9. 🗺️ Mapa mental", "## 10. ❓ Autoevaluación", "## 11. 🃏 Flashcards", "## 12. 📖 Cuentos y fábulas".\n' +
    '- En la ficha rápida, una línea que empiece por "Idea central en una frase:".\n' +
    '- Usa tablas Markdown para: resumen por módulos, enseñanzas (# | Enseñanza | Por qué importa | Acción concreta), libros y plan de 7 días (Día | Ejercicio).\n' +
    '- Conceptos en lista con el formato "- **Concepto:** explicación".\n' +
    '- Dentro de cada apartado no uses títulos "##" (usa "###" si lo necesitas).\n\n' +
    'Tono: claro, directo, en español de España, sin relleno ni frases motivacionales vacías.';
  anadir_('PromptsResumen', [{ nombre: 'Resumen de curso', version: 1, fecha: hoy_(), notas: 'Secciones como en Biblioteca (sin cómic); incluye tus apuntes del curso', texto }]);
}

/** Nueva versión de "Resumen de vídeo" y "Resumen de podcast" con las secciones de Biblioteca (sin cómic) y tus notas. */
function asegurarPromptsEpisodios_() {
  const MARCA = 'Secciones como en Biblioteca (sin cómic)';
  const ps = leer_(hoja_('PromptsResumen'));
  const cuerpo = que =>
    'MIS NOTAS DEL EPISODIO (si hay, tenlas en cuenta y dime si algo no cuadra con el contenido):\n[apuntes]\n\n' +
    'REGLA DE ORO: si no tienes acceso al contenido completo, dilo. Nunca inventes citas textuales, minutos, nombres ni recursos. Si no estás seguro de algo, escribe "(no verificado)".\n\n' +
    'Entrégame esto, en este orden:\n\n' +
    '1. FICHA RÁPIDA\n   - Quién habla, tema, a quién va dirigido y nivel.\n   - La idea central en una sola frase.\n   - Resumen de 3 líneas.\n\n' +
    '2. RESUMEN POR PARTES\n   - Tabla: Minuto | Parte | Idea principal (2-3 frases y el ejemplo que use).\n\n' +
    '3. LAS ENSEÑANZAS CLAVE (de 5 a 10)\n   - Cada una con: qué dice, por qué importa y cómo aplicarla esta semana (acción concreta).\n\n' +
    '4. FRASES DESTACADAS\n   - Hasta 10 citas textuales con su minuto. Solo citas reales; si no tienes el contenido literal, dilo y marca las paráfrasis.\n\n' +
    '5. LIBROS RECOMENDADOS\n   - Tabla: Libro o recurso | Autor | En qué contexto lo menciona | ¿Merece la pena? (por qué).\n   - Primero los libros; después otros recursos (herramientas, webs, cursos…). Solo lo que se menciona de verdad.\n\n' +
    '6. CONCEPTOS Y MODELOS MENTALES\n   - Términos, frameworks o métodos explicados en 1-2 líneas.\n\n' +
    '7. CRÍTICA HONESTA\n   - Puntos débiles, ideas discutibles, lo que falta o lo que otros expertos contradicen.\n\n' +
    '8. PLAN DE ACCIÓN DE 7 DÍAS\n   - Un hábito o ejercicio por día basado en ' + que + '.\n\n' +
    '9. MAPA MENTAL\n   - En Markdown: # título, ## ramas principales, ### subramas, - hojas. En un bloque de código para pegar en XMind.\n\n' +
    '10. AUTOEVALUACIÓN\n    - 5 preguntas para comprobar que lo he entendido (respuestas al final).\n\n' +
    '11. FLASHCARDS\n    - 15 tarjetas con los conceptos y enseñanzas clave.\n    - Formato: "Pregunta;Respuesta", una por línea, listo para importar en Anki o Quizlet.\n\n' +
    '12. CUENTOS Y FÁBULAS\n    - Historias, anécdotas, casos reales o ejemplos que se cuentan. De cada uno: título, la historia en 3-5 líneas y su moraleja.\n\n' +
    'FORMATO (para importarlo en Conocimientos):\n' +
    '- Cada apartado con su título numerado tal cual: "## 1. 📇 Ficha rápida", "## 2. 🧭 Resumen por partes", "## 3. 💡 Enseñanzas", "## 4. 💬 Frases destacadas", "## 5. 📚 Libros recomendados", "## 6. 🧩 Conceptos y modelos mentales", "## 7. ⚖️ Crítica honesta", "## 8. 📅 Plan de acción", "## 9. 🗺️ Mapa mental", "## 10. ❓ Autoevaluación", "## 11. 🃏 Flashcards", "## 12. 📖 Cuentos y fábulas".\n' +
    '- En la ficha rápida, una línea que empiece por "Idea central en una frase:".\n' +
    '- Usa tablas Markdown para: resumen por partes, enseñanzas (# | Enseñanza | Por qué importa | Acción concreta), libros y plan de 7 días (Día | Ejercicio).\n' +
    '- Conceptos en lista con el formato "- **Concepto:** explicación".\n' +
    '- Dentro de cada apartado no uses títulos "##" (usa "###" si lo necesitas).\n\n' +
    'Tono: claro, directo, en español de España, sin relleno ni frases motivacionales vacías.';
  const nuevos = [
    { nombre: 'Resumen de vídeo', texto: 'Actúa como un experto en aprendizaje y editor de resúmenes. Tu objetivo es que yo entienda y APLIQUE las ideas de este vídeo sin tener que verlo entero.\n\nVÍDEO: [título]\nCANAL: [canal]\nENLACE: [enlace]\nDURACIÓN: [duración]\nFUENTE: [te pego la transcripción / mira el vídeo del enlace]\n\n' + cuerpo('el vídeo') },
    { nombre: 'Resumen de podcast', texto: 'Actúa como un experto en aprendizaje y editor de resúmenes. Tu objetivo es que yo entienda y APLIQUE las ideas de este episodio sin tener que escucharlo entero.\n\nEPISODIO: [título]\nPODCAST: [canal]\nINVITADO: [invitado]\nENLACE: [enlace]\nDURACIÓN: [duración]\nFUENTE: [te pego la transcripción / usa la descripción del episodio]\n\n' + cuerpo('el episodio') }
  ].filter(n => !ps.some(p => p.nombre === n.nombre && String(p.notas).indexOf(MARCA) >= 0))
   .map(n => Object.assign(n, { version: ps.filter(p => p.nombre === n.nombre).reduce((m, p) => Math.max(m, Number(p.version) || 0), 0) + 1, fecha: hoy_(), notas: MARCA + '; incluye tus notas' }));
  if (nuevos.length) anadir_('PromptsResumen', nuevos);
}

/** 🎵 Géneros iniciales de la sección Música (solo la primera vez; luego se añaden solos al guardar) */
function asegurarTemasMusica_() {
  if (leer_(hoja_('Temas')).some(t => t.ambito === 'musica')) return;
  anadir_('Temas', ['Rock', 'Pop', 'Pop español', 'Indie', 'Electrónica', 'Hip hop / Rap', 'Flamenco', 'Rumba', 'Jazz', 'Blues', 'Clásica', 'Bandas sonoras', 'Para entrenar']
    .map((n, i) => ({ ambito: 'musica', nombre: n, orden: i + 1 })));
}

/** Suma un uso a un prompt (al copiarlo). */
function usarPrompt(id) { soloYo_();
  return conLockH_(['Prompts'], () => {
    const sh = hoja_('Prompts');
    const f = buscarFila_(sh, id);
    if (!f) return 0;
    const h = cabecera_(sh), c = h.indexOf('usos') + 1;
    const v = (Number(sh.getRange(f, c).getValue()) || 0) + 1;
    sh.getRange(f, c).setValue(v);
    return v;
  });
}

/* ---------- Internos ---------- */
function ss_() { return dbActivo_() ? dbLibro_('C') : SpreadsheetApp.getActive(); }   // 🗄️ con Supabase, la «hoja» es BaseDatos.gs
function hoja_(n) { return ss_().getSheetByName(n); }
function hoy_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'); }
function nuevoId_() { return 'x' + Utilities.getUuid().replace(/-/g, '').slice(0, 9); }
function limpiar_(v) { return (v === undefined || v === null) ? '' : v; }
function cabecera_(sh) { return sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]; }

/* ⚡ Todas las escrituras pasan por aquí.
 *  conLock_(fn): cambia cosas en varias pestañas → se renueva toda la caché de Conocimientos.
 *  conLockH_(['Hoja'], fn): solo cambia esas pestañas → se renueva solo su trozo de caché (lo demás sigue al instante).
 *  conLockH_('B', fn): escribe en la Biblioteca → se renueva solo la caché de la Biblioteca. */
function conLock_(fn) { return conLockH_(null, fn); }
function conLockH_(hojas, fn) {
  const lock = dbLock_();   // 🗄️ con Supabase: datos frescos al cogerlo y se guardan al soltarlo
  lock.waitLock(20000);
  try {
    const r = fn();
    if (hojas === 'B') marcaEscrito_('B');
    else { marcaEscrito_('C'); subeVersion_(hojas); }
    return r;
  }
  finally { lock.releaseLock(); }
}

/* ---------- ⚡ Versiones de los datos (para saber qué hay que volver a leer) ----------
 * C = hoja Conocimientos · B = hoja Biblioteca.
 * GEN: sube cuando algo cambia «desde fuera» (a mano, Claude, el menú de la hoja…) → se relee todo.
 * VERH: versión de cada pestaña de Conocimientos → al guardar se relee solo la pestaña tocada.
 * La fecha de modificación del archivo se mira como mucho cada 45 s (cada consulta a Drive cuesta tiempo). */
function ultimaMod_(id) {
  const c = CacheService.getScriptCache(), k = 'LU_' + id, v = c.get(k);
  if (v) return Number(v);
  let t = 0; try { t = dbActivo_() ? dbSello_(id === BIBLIOTECA_ID ? 'B' : 'C') : DriveApp.getFileById(id).getLastUpdated().getTime(); } catch (e) { }
  c.put(k, String(t), 45);
  return t;
}
function genDe_(pref, id) {
  const p = PropertiesService.getScriptProperties();
  const L = ultimaMod_(id), visto = Number(p.getProperty(pref + '_VISTO') || 0), esc = Number(p.getProperty(pref + '_ESC') || 0);
  let gen = Number(p.getProperty(pref + '_GEN') || 0);
  if (L > visto) {
    const mia = esc && L >= esc - 5000 && L - esc < 20000;   // el cambio lo hizo la propia app hace un momento
    if (!mia) { gen++; p.setProperty(pref + '_GEN', String(gen)); }
    p.setProperty(pref + '_VISTO', String(L));
  }
  return gen;
}
function marcaEscrito_(pref) {
  const p = PropertiesService.getScriptProperties();
  p.setProperty(pref + '_ESC', String(Date.now()));
  if (pref === 'B') p.setProperty('B_VER', Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36));   // único aunque haya dos guardados a la vez
}
function subeVersion_(hojas) {
  const p = PropertiesService.getScriptProperties();
  if (!hojas) { p.setProperty('C_GEN', String(Number(p.getProperty('C_GEN') || 0) + 1)); return; }
  const v = JSON.parse(p.getProperty('C_VERH') || '{}');
  hojas.forEach(n => v[n] = (Number(v[n]) || 0) + 1);
  p.setProperty('C_VERH', JSON.stringify(v));
}
function verBib_() { return genDe_('B', BIBLIOTECA_ID) + '_' + (PropertiesService.getScriptProperties().getProperty('B_VER') || '0'); }

function buscarFila_(sh, id) {
  const lr = sh.getLastRow();
  if (lr < 2) return 0;
  const ids = sh.getRange(2, 1, lr - 1, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 2;
  return 0;
}

function guardar_(sh, obj, idNumerico) {
  const h = cabecera_(sh);
  if (!obj.id) {
    if (idNumerico) {
      const lr = sh.getLastRow();
      const ids = lr > 1 ? sh.getRange(2, 1, lr - 1, 1).getValues().map(r => Number(r[0]) || 0) : [0];
      obj.id = Math.max.apply(null, ids.concat([0])) + 1;
    } else obj.id = nuevoId_();
  }
  const fila = buscarFila_(sh, obj.id);
  if (fila) {
    const actual = sh.getRange(fila, 1, 1, h.length).getValues()[0];
    const row = h.map((k, i) => obj.hasOwnProperty(k) ? limpiar_(obj[k]) : actual[i]);
    sh.getRange(fila, 1, 1, h.length).setValues([row]);
  } else {
    sh.appendRow(h.map(k => obj.hasOwnProperty(k) ? limpiar_(obj[k]) : ''));
  }
  return obj;
}

function borrarDonde_(n, campo, valor) {
  const sh = hoja_(n);
  const lr = sh.getLastRow();
  if (lr < 2) return;
  const c = cabecera_(sh).indexOf(campo) + 1;
  const vals = sh.getRange(2, c, lr - 1, 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) if (String(vals[i][0]) === String(valor)) sh.deleteRow(i + 2);
}

function anadir_(n, objs) {
  if (!objs.length) return;
  const sh = hoja_(n), h = cabecera_(sh);
  const rows = objs.map(o => { if (!o.id) o.id = nuevoId_(); return h.map(k => limpiar_(o[k])); });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, h.length).setValues(rows);
}

function asegurarHojas_() {
  const ss = ss_();
  Object.keys(ESQUEMA).forEach(n => {
    let sh = ss.getSheetByName(n);
    if (!sh) {
      sh = ss.insertSheet(n);
      sh.getRange(1, 1, 1, ESQUEMA[n].length).setValues([ESQUEMA[n]]).setFontWeight('bold');
      sh.setFrozenRows(1);
    } else {
      const head = sh.getRange(1, 1, 1, Math.max(1, sh.getLastColumn())).getValues()[0];
      ESQUEMA[n].forEach(c => { if (head.indexOf(c) < 0) sh.getRange(1, sh.getLastColumn() + 1).setValue(c).setFontWeight('bold'); });
    }
  });
  ['Hoja 1', 'Sheet1', 'Hoja1'].forEach(nm => {
    const h = ss.getSheetByName(nm);
    if (h && h.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(h);
  });
}

/* ---------- Datos iniciales ---------- */
function sembrarPrompts_() {
  if (leer_(hoja_('PromptsResumen')).length) return;
  const comun = (que, fuente, minutos) =>
    'REGLA DE ORO: si no tienes acceso al contenido completo, dilo. Nunca inventes citas textuales, ' + (minutos ? 'minutos, ' : '') + 'nombres ni recursos. Si no estás seguro de algo, escribe "(no verificado)".\n\n' +
    'Entrégame esto, en este orden:\n\n' +
    '1. FICHA RÁPIDA\n   - Quién habla, tema, a quién va dirigido y nivel.\n   - La idea central en una sola frase.\n   - Resumen de 3 líneas.\n\n' +
    '2. RESUMEN POR PARTES\n   - Tabla: ' + (minutos ? 'Minuto | ' : '') + 'Parte | Idea principal (2-3 frases y el ejemplo que use).\n\n' +
    '3. LAS ENSEÑANZAS CLAVE (de 5 a 10)\n   - Cada una con: qué dice, por qué importa y cómo aplicarla esta semana (acción concreta).\n\n' +
    '4. FRASES DESTACADAS\n   - Hasta 10 citas textuales' + (minutos ? ' con su minuto' : '') + '. Solo citas reales; si no tienes el contenido literal, dilo y marca las paráfrasis.\n\n' +
    '5. RECURSOS Y RECOMENDACIONES\n   - Tabla: Referencia | Tipo (libro, herramienta, web, canal, curso…) | En qué contexto lo menciona | ¿Merece la pena? (por qué).\n   - Solo lo que se menciona de verdad.\n\n' +
    '6. CONCEPTOS Y MODELOS MENTALES\n   - Términos, frameworks o métodos explicados en 1-2 líneas.\n\n' +
    '7. CRÍTICA HONESTA\n   - Puntos débiles, ideas discutibles, lo que falta o lo que otros expertos contradicen.\n\n' +
    '8. PLAN DE ACCIÓN DE 7 DÍAS\n   - Un hábito o ejercicio por día basado en ' + que + '.\n\n' +
    '9. MAPA MENTAL\n   - En Markdown: # título, ## ramas principales, ### subramas, - hojas. En un bloque de código para pegar en XMind.\n\n' +
    '10. AUTOEVALUACIÓN\n    - 5 preguntas para comprobar que lo he entendido (respuestas al final).\n\n' +
    '11. FLASHCARDS\n    - 15 tarjetas con los conceptos y enseñanzas clave.\n    - Formato: "Pregunta;Respuesta", una por línea, listo para importar en Anki o Quizlet.\n\n' +
    '12. GUION DE CÓMIC-RESUMEN\n    - 6 viñetas: escena, personaje, texto del bocadillo (máx. 12 palabras) y enseñanza de cada una.\n    - La viñeta 1 presenta el problema y la 6 cierra con la lección principal.\n    - Debajo, el prompt listo para generar la imagen del cómic.\n\n' +
    '13. HISTORIAS Y EJEMPLOS\n    - Anécdotas, casos reales o ejemplos que se cuentan. De cada uno: título, la historia en 3-5 líneas y su enseñanza.\n\n' +
    'FORMATO (para importarlo en Conocimientos):\n' +
    '- Cada apartado con su título numerado tal cual: "## 1. 📇 Ficha rápida", "## 2. 🧭 Resumen por partes", "## 3. 💡 Enseñanzas", "## 4. 💬 Frases destacadas", "## 5. 📚 Recursos y recomendaciones", "## 6. 🧩 Conceptos y modelos mentales", "## 7. ⚖️ Crítica honesta", "## 8. 📅 Plan de acción", "## 9. 🗺️ Mapa mental", "## 10. ❓ Autoevaluación", "## 11. 🃏 Flashcards", "## 12. 🎨 Cómic-resumen", "## 13. 📖 Historias y ejemplos".\n' +
    '- En la ficha rápida, una línea que empiece por "Idea central en una frase:".\n' +
    '- Usa tablas Markdown para: resumen por partes, enseñanzas (# | Enseñanza | Por qué importa | Acción concreta), recursos y plan de 7 días (Día | Ejercicio).\n' +
    '- Conceptos en lista con el formato "- **Concepto:** explicación".\n' +
    '- Dentro de cada apartado no uses títulos "##" (usa "###" si lo necesitas).\n\n' +
    'Tono: claro, directo, en español de España, sin relleno ni frases motivacionales vacías.';
  const hoy = hoy_();
  anadir_('PromptsResumen', [
    { nombre: 'Resumen de vídeo', version: 1, fecha: hoy, notas: 'Adaptado del prompt v2 de libros (13 apartados)',
      texto: 'Actúa como un experto en aprendizaje y editor de resúmenes. Tu objetivo es que yo entienda y APLIQUE las ideas de este vídeo sin tener que verlo entero.\n\nVÍDEO: [título]\nCANAL: [canal]\nENLACE: [enlace]\nDURACIÓN: [duración]\nFUENTE: [te pego la transcripción / mira el vídeo del enlace]\n\n' + comun('el vídeo', 1, true) },
    { nombre: 'Resumen de podcast', version: 1, fecha: hoy, notas: 'Adaptado del prompt v2 de libros (13 apartados)',
      texto: 'Actúa como un experto en aprendizaje y editor de resúmenes. Tu objetivo es que yo entienda y APLIQUE las ideas de este episodio sin tener que escucharlo entero.\n\nEPISODIO: [título]\nPODCAST: [canal]\nINVITADO: [invitado]\nENLACE: [enlace]\nDURACIÓN: [duración]\nFUENTE: [te pego la transcripción / usa la descripción del episodio]\n\n' + comun('el episodio', 1, true) },
    { nombre: 'Resumen de contenido', version: 1, fecha: hoy, notas: 'Para fichas de tus secciones (artículos, documentales, charlas…)',
      texto: 'Actúa como un experto en aprendizaje y editor de resúmenes. Tu objetivo es que yo entienda y APLIQUE las ideas de este contenido.\n\nCONTENIDO: [título]\nFUENTE: [fuente]\nENLACE: [enlace]\n(te pego el texto / usa el enlace / usa tu conocimiento)\n\n' + comun('el contenido', 1, false) }
  ]);
}

function sembrar_() {
  sembrarPrompts_();
  if (!leer_(hoja_('Secciones')).length) {
    anadir_('Secciones', [{ id: 'general', nombre: 'Conocimientos generales', icono: '📖', descripcion: 'Historia, ciencia, cultura, curiosidades… todo lo que no encaja en otra sección.', orden: 1 }]);
    anadir_('Temas', ['Historia', 'Ciencia', 'Geografía', 'Arte y cultura', 'Economía', 'Psicología', 'Curiosidades'].map((n, i) => ({ ambito: 'sec:general', nombre: n, orden: i + 1 })));
  }
  if (leer_(hoja_('Temas')).filter(t => t.ambito === 'general').length) return;
  const T = [];
  const add = (ambito, lista) => lista.forEach((n, i) => T.push({ ambito: ambito, nombre: n, orden: i + 1 }));
  add('general', ['IA', 'Informática', 'Negocio y ventas', 'Diseño 3D / CAD', 'Productividad', 'Desarrollo personal', 'Salud y deporte', 'Finanzas', 'Cocina']);
  add('prompts', ['Trabajo', 'Resúmenes', 'Escritura y correos', 'Programación', 'Imágenes', 'Marketing / SEO', 'Aprendizaje', 'Personal']);
  add('informatica', ['Windows', 'Redes', 'Hardware', 'Servidores y NAS', 'Software', 'Comandos y scripts', 'Seguridad', 'Móvil', 'Google / Apps Script']);
  add('herramientas', ['Chat / asistente', 'Imágenes', 'Vídeo', 'Audio / voz', 'Automatización', 'Programación', 'Búsqueda / investigación', 'Ofimática']);
  anadir_('Temas', T);

  if (!leer_(hoja_('Creaciones')).length) {
    const c = (nombre, tipo, ia, descripcion, estado) => ({ nombre: nombre, tipo: tipo, ia: ia, descripcion: descripcion, estado: estado || 'Funcionando', tema: 'IA', creado: hoy_() });
    anadir_('Creaciones', [
      c('Deporte', 'App (Apps Script)', 'Claude', 'MTB, caminar, gym, bicis, talleres, rutas, club y checklist de salida.'),
      c('Conocimientos', 'App (Apps Script)', 'Claude', 'Cursos, podcasts, YouTube, libros, ideas, IA e informática.'),
      c('Mondraker Co-Pilot', 'Canvas / Artefacto', 'Gemini', 'Checklist de preparación de salidas en bici (versión inicial).', 'Sustituido'),
      c('brief', 'Skill', 'Claude', 'Brief diario con calendario, correo y vistas HOY / FOCO de ClickUp.'),
      c('onenote-imagenes-a-ticktick', 'Skill', 'Claude', 'Pasa a TickTick las imágenes de páginas de OneNote ya migradas.'),
      c('Gmail Copiar Historial', 'Extensión Chrome', '', 'Copia el contenido de hilos de Gmail a las notas de tareas de TickTick.')
    ]);
  }
}


/* =====================================================================
   ✨ IA (Gemini) y lectura de enlaces
   ===================================================================== */

function guardarClaveGemini(clave) { soloYo_();
  clave = String(clave || '').trim();
  const props = PropertiesService.getScriptProperties();
  if (!clave) { props.deleteProperty('GEMINI_KEY'); return 'borrada'; }
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': clave }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Gemini no acepta esa clave (' + r.getResponseCode() + ')');
  props.setProperty('GEMINI_KEY', clave);
  props.deleteProperty('GEMINI_MODEL'); props.deleteProperty('GEMINI_MODELS');
  return modelo_();
}

/** Elige el modelo Flash estable más reciente (se recuerda 7 días). */
function modelo_(forzar) {
  const props = PropertiesService.getScriptProperties();
  const cache = props.getProperty('GEMINI_MODEL'), cuando = Number(props.getProperty('GEMINI_MODEL_T') || 0);
  if (cache && !forzar && Date.now() - cuando < 7 * 864e5) return cache;
  let elegido = 'gemini-3.8-flash';
  try {
    const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': clave_() }, muteHttpExceptions: true });
    const ms = (JSON.parse(r.getContentText()).models || [])
      .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
      .map(m => m.name.replace('models/', ''))
      .filter(n => /^gemini-[\d.]+-flash$/.test(n));
    const ver = n => n.match(/[\d.]+/)[0].split('.').map(Number);
    ms.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) { if ((y[i] || 0) !== (x[i] || 0)) return (y[i] || 0) - (x[i] || 0); } return 0; });
    if (ms.length) elegido = ms[0];
  } catch (e) { }
  props.setProperty('GEMINI_MODEL', elegido);
  props.setProperty('GEMINI_MODEL_T', String(Date.now()));
  return elegido;
}

function clave_() {
  const k = PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!k) throw new Error('Falta la clave de Gemini: ponla en ⚙️ Ajustes IA');
  return k;
}

/** Modelos Flash disponibles, del más nuevo al más antiguo (se recuerdan 7 días). */
function modelosFlash_() {
  const props = PropertiesService.getScriptProperties();
  const c = props.getProperty('GEMINI_MODELS'), t = Number(props.getProperty('GEMINI_MODELS_T') || 0);
  if (c && Date.now() - t < 7 * 864e5) return JSON.parse(c);
  let ms = [];
  try {
    const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': clave_() }, muteHttpExceptions: true });
    ms = (JSON.parse(r.getContentText()).models || [])
      .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
      .map(m => m.name.replace('models/', ''))
      .filter(n => /^gemini-[\d.]+-flash$/.test(n));
    const ver = n => n.match(/[\d.]+/)[0].split('.').map(Number);
    ms.sort((a, b) => { const x = ver(a), y = ver(b); for (let k = 0; k < 3; k++) { if ((y[k] || 0) !== (x[k] || 0)) return (y[k] || 0) - (x[k] || 0); } return 0; });
  } catch (e) { }
  if (!ms.length) ms = ['gemini-3.8-flash', 'gemini-2.5-flash'];
  props.setProperty('GEMINI_MODELS', JSON.stringify(ms)); props.setProperty('GEMINI_MODELS_T', String(Date.now()));
  return ms;
}

/** Llama a Gemini con reintentos: si un modelo está saturado, espera y prueba; luego cambia de modelo. */
function gemini_(parts, json) {
  const inicio = Date.now();
  const preferido = modelo_();
  const modelos = [preferido].concat(modelosFlash_().filter(m => m !== preferido)).slice(0, 3);
  const body = { contents: [{ parts: parts }], generationConfig: { temperature: 0.4 } };
  if (json) body.generationConfig.responseMimeType = 'application/json';
  let ultimo = '';
  for (const modelo of modelos) {
    for (let intento = 0; intento < 3; intento++) {
      if (Date.now() - inicio > 270000) break;
      const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelo + ':generateContent', {
        method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': clave_() },
        payload: JSON.stringify(body), muteHttpExceptions: true
      });
      const code = r.getResponseCode(), txt = r.getContentText();
      if (code === 200) {
        const d = JSON.parse(txt);
        const out = ((d.candidates || [])[0] || {}).content;
        const t = out && out.parts ? out.parts.filter(p => p.text && !p.thought).map(p => p.text).join('') : '';
        if (!t) { ultimo = 'Gemini no ha devuelto texto' + (d.promptFeedback ? ' (' + JSON.stringify(d.promptFeedback) + ')' : ''); break; }
        PropertiesService.getScriptProperties().setProperty('GEMINI_ULTIMO', modelo);
        if (!json) return t;
        return JSON.parse(t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim());
      }
      let msg = txt; try { msg = JSON.parse(txt).error.message; } catch (e) { }
      ultimo = 'Gemini ' + modelo + ' (' + code + '): ' + String(msg).slice(0, 250);
      if (code === 404) break;                                   // modelo no disponible → siguiente
      if (code === 429 && /quota|cuota|limit/i.test(msg)) { intento = 99; break; } // cuota agotada → siguiente modelo
      if (code === 500 || code === 503 || code === 429 || code === 504) { Utilities.sleep([3000, 8000, 15000][intento]); continue; }
      throw new Error(ultimo);                                   // otros errores (clave, petición…) no se arreglan reintentando
    }
  }
  if (/429/.test(ultimo)) throw new Error('Has llegado al límite gratuito de Gemini por ahora. Prueba más tarde. (' + ultimo + ')');
  if (/50[034]/.test(ultimo)) throw new Error('Gemini está saturado ahora mismo (he probado ' + modelos.length + ' modelos varias veces). Prueba en unos minutos. (' + ultimo + ')');
  throw new Error(ultimo || 'Gemini no ha respondido');
}

/* ---------- Leer datos de un enlace ---------- */
function esYoutube_(u) { return /(youtube\.com|youtu\.be)\//i.test(u); }

function datosEnlace(url, coleccion) { soloYo_();
  url = String(url || '').trim();
  if (!/^https?:/i.test(url)) url = 'https://' + url;
  const d = { url: url, titulo: '', canal: '', fecha: '', duracion: '', descripcion: '', miniatura: '', invitado: '', numero: '', tema: '' };
  const ua = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36', 'Accept-Language': 'es-ES,es;q=0.9', 'Cookie': 'CONSENT=YES+cb; SOCS=CAI' };

  const diag = [];
  const pedir = (u, opts) => {
    try { const r = UrlFetchApp.fetch(u, Object.assign({ muteHttpExceptions: true, followRedirects: true }, opts || {})); const c = r.getResponseCode(); if (c !== 200) diag.push(u.split('?')[0].replace(/^https?:..(www\.)?/, '') + ' → ' + c); return c === 200 ? r.getContentText() : ''; }
    catch (e) { diag.push(u.split('?')[0].replace(/^https?:..(www\.)?/, '') + ' → ' + String(e.message || e).slice(0, 120)); return ''; }
  };

  if (esYoutube_(url)) {
    /* 1) API oficial de YouTube (servicio avanzado "YouTube Data API v3") */
    const vid = idYoutube_(url);
    if (typeof YouTube === 'undefined') diag.push('API de YouTube no activada en Apps Script (Servicios → YouTube Data API v3)');
    else {
      try {
        if (vid) {
          const it = (YouTube.Videos.list('snippet,contentDetails', { id: vid }).items || [])[0];
          if (it) {
            const s = it.snippet || {};
            d.titulo = s.title || ''; d.canal = s.channelTitle || ''; d.fecha = String(s.publishedAt || '').slice(0, 10);
            d.descripcion = s.description || ''; d.duracion = it.contentDetails ? iso8601_(it.contentDetails.duration) : '';
            const th = s.thumbnails || {}; d.miniatura = ((th.maxres || th.high || th.medium || th.default) || {}).url || '';
          } else diag.push('YouTube API: vídeo no encontrado (¿privado o borrado?)');
        } else {
          const hm = url.match(/youtube\.com\/(@[^\/?#]+)/i), cm = url.match(/\/channel\/(UC[\w-]+)/i);
          const q = hm ? { forHandle: decodeURIComponent(hm[1]) } : cm ? { id: cm[1] } : null;
          if (q) {
            const ch = (YouTube.Channels.list('snippet', q).items || [])[0];
            if (ch) { d.titulo = ch.snippet.title; d.canal = ch.snippet.title; d.descripcion = ch.snippet.description || ''; const th = ch.snippet.thumbnails || {}; d.miniatura = ((th.high || th.medium || th.default) || {}).url || ''; }
          }
        }
      } catch (e) { diag.push('YouTube API: ' + String(e.message || e).slice(0, 160)); }
    }
    /* 2) oEmbed (y su espejo noembed) */
    if (!d.titulo) {
      let t = pedir('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(url));
      if (!t) t = pedir('https://noembed.com/embed?url=' + encodeURIComponent(url));
      try { if (t) { const o = JSON.parse(t); if (!o.error) { d.titulo = o.title || ''; d.canal = o.author_name || ''; d.miniatura = o.thumbnail_url || ''; } } } catch (e) { }
    }
  }
  if (/open\.spotify\.com\//i.test(url)) {
    const t = pedir('https://open.spotify.com/oembed?url=' + encodeURIComponent(url));
    try { if (t) { const o = JSON.parse(t); d.titulo = o.title || ''; d.miniatura = o.thumbnail_url || ''; } } catch (e) { }
  }
  let html = '';
  if (!esYoutube_(url) || !d.fecha || !d.duracion) html = pedir(url, { headers: ua });
  if (html) {
    const meta = n => { const m = html.match(new RegExp('<meta[^>]+(?:property|name|itemprop)=["\']' + n + '["\'][^>]*content=["\']([^"\']*)["\']', 'i')) || html.match(new RegExp('<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name|itemprop)=["\']' + n + '["\']', 'i')); return m ? decodificar_(m[1]) : ''; };
    if (esYoutube_(url)) {
      const ls = html.match(/"lengthSeconds":"(\d+)"/); if (ls && !d.duracion) d.duracion = duracionTexto_(Number(ls[1]));
      const fp = html.match(/"(?:publishDate|uploadDate)":"(\d{4}-\d{2}-\d{2})/) || [null, meta('datePublished').slice(0, 10)];
      d.fecha = d.fecha || fp[1] || '';
      const sd = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
      if (sd && !d.descripcion) { try { d.descripcion = JSON.parse('"' + sd[1] + '"'); } catch (e) { } }
      if (!d.titulo) d.titulo = meta('og:title') || meta('title');
      if (!d.canal) { const c = html.match(/"ownerChannelName":"((?:[^"\\]|\\.)*)"/); if (c) d.canal = JSON.parse('"' + c[1] + '"'); }
    } else {
      /* Podcasts y otras webs: JSON-LD + etiquetas og */
      const lds = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) || [];
      lds.forEach(b => {
        try {
          let j = JSON.parse(b.replace(/<script[^>]*>|<\/script>/gi, ''));
          const lista = [].concat(j['@graph'] || j);
          lista.forEach(x => {
            if (!x || typeof x !== 'object') return;
            const tipo = String(x['@type'] || '');
            if (!/Episode|VideoObject|AudioObject|CreativeWork|Article|PodcastEpisode/i.test(tipo) && !x.datePublished) return;
            d.titulo = d.titulo || x.name || x.headline || '';
            d.fecha = d.fecha || String(x.datePublished || x.uploadDate || '').slice(0, 10);
            if (!d.duracion && (x.duration || x.timeRequired)) d.duracion = iso8601_(x.duration || x.timeRequired);
            d.descripcion = d.descripcion || x.description || '';
            const serie = x.partOfSeries || x.isPartOf || x.author || x.publisher;
            if (!d.canal && serie) d.canal = [].concat(serie)[0].name || '';
            if (!d.numero && x.episodeNumber) d.numero = x.episodeNumber;
            if (!d.miniatura && x.image) d.miniatura = typeof x.image === 'string' ? x.image : ([].concat(x.image)[0].url || '');
          });
        } catch (e) { }
      });
      d.titulo = d.titulo || meta('og:title') || meta('twitter:title');
      d.descripcion = d.descripcion || meta('og:description') || meta('description');
      d.miniatura = d.miniatura || meta('og:image');
      d.fecha = d.fecha || (meta('music:release_date') || meta('article:published_time') || meta('og:release_date')).slice(0, 10);
      if (!d.duracion) { const s = Number(meta('music:duration') || 0); if (s) d.duracion = duracionTexto_(s); }
      if (!d.canal) d.canal = meta('og:site_name');
    }
  }
  /* 3) Plan B: Gemini busca el vídeo/episodio en Google */
  const tieneClave = !!PropertiesService.getScriptProperties().getProperty('GEMINI_KEY');
  if (!d.titulo && tieneClave) {
    try {
      const t = geminiBusqueda_('Busca en Google esta página y dame sus datos: ' + url + '\nDevuelve SOLO un JSON {"titulo":"","canal":"","fecha":"AAAA-MM-DD","duracion":"","descripcion":"resumen de 2 líneas","invitado":"","numero":""}. Si no encuentras un dato, déjalo vacío. No inventes.');
      const j = JSON.parse(t.replace(/^[\s\S]*?\{/, '{').replace(/\}[^}]*$/, '}'));
      ['titulo', 'canal', 'fecha', 'duracion', 'descripcion', 'invitado', 'numero'].forEach(k => { if (!d[k] && j[k]) d[k] = j[k]; });
      if (d.titulo) diag.push('Datos obtenidos con Gemini (búsqueda en Google): revísalos');
    } catch (e) { diag.push('Gemini: ' + String(e.message || e).slice(0, 160)); }
  }
  d.diag = diag;
  d.titulo = decodificar_(d.titulo); d.descripcion = String(d.descripcion || '').slice(0, 4000);

  /* 🎵 Música: la IA separa canción / artista / álbum, el año y propone el género */
  if (coleccion === 'musica') {
    if (tieneClave && d.titulo) {
      try {
        const generos = leer_(hoja_('Temas')).filter(t => t.ambito === 'musica').map(t => t.nombre);
        const r = gemini_([{ text: 'Identifica este contenido musical.\nEnlace: ' + url + '\nTítulo: ' + d.titulo + '\nCanal / autor: ' + d.canal + '\nFecha: ' + d.fecha + '\nDescripción: ' + String(d.descripcion).slice(0, 1500) +
          '\n\nGéneros disponibles: ' + generos.join(', ') +
          '\nDevuelve SOLO JSON {"tipo":"","titulo":"","artista":"","album":"","anio":"","genero":""}.' +
          '\n"tipo": uno de Canción, Artista, Álbum, Vídeo, Playlist, Concierto (un videoclip o actuación en YouTube es "Vídeo"; un concierto entero, "Concierto").' +
          '\n"titulo": solo el nombre de la canción, disco, playlist o concierto, sin el artista ni coletillas como (Official Video), (Lyrics), Remastered…; si es un artista, su nombre.' +
          '\n"artista": intérprete principal (sin "- Topic" ni "VEVO"). "album": disco si lo sabes de verdad. "anio": año de publicación original (4 cifras) si lo sabes.' +
          '\n"genero": uno de los disponibles si encaja; si no, propón uno corto en español. Si no estás seguro de un dato, déjalo vacío. No inventes.' }], true);
        d.musica = r || {};
      } catch (e) { d.avisoIA = String(e.message || e); }
    }
    d.titulo = decodificar_(d.titulo);
    return d;
  }

  /* La IA propone tema (e invitado en podcasts) */
  if (tieneClave && d.titulo) {
    try {
      const temas = leer_(hoja_('Temas')).filter(t => t.ambito === 'general').map(t => t.nombre);
      const r = gemini_([{ text: 'Clasifica este ' + (coleccion === 'podcasts' ? 'episodio de podcast' : 'vídeo') + '.\nTítulo: ' + d.titulo + '\nCanal: ' + d.canal + '\nDescripción: ' + d.descripcion.slice(0, 1500) +
        '\n\nTemas disponibles: ' + temas.join(', ') + '\nDevuelve SOLO JSON {"tema": "...", "invitado": "..."}. "tema": uno de los disponibles si encaja; si ninguno encaja, propón uno nuevo corto en español. "invitado": nombre del invitado o entrevistado si lo hay, si no "".' }], true);
      d.tema = r.tema || ''; if (!d.invitado) d.invitado = r.invitado || '';
    } catch (e) { d.avisoIA = String(e.message || e); }
  }
  return d;
}

function idYoutube_(u) {
  const m = String(u).match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([\w-]{11})/);
  return m ? m[1] : '';
}

/** Gemini con búsqueda de Google (para datos de páginas que no se dejan leer). */
function geminiBusqueda_(texto) {
  const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + modelo_() + ':generateContent', {
    method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': clave_() }, muteHttpExceptions: true,
    payload: JSON.stringify({ contents: [{ parts: [{ text: texto }] }], tools: [{ google_search: {} }], generationConfig: { temperature: 0.1 } })
  });
  if (r.getResponseCode() !== 200) throw new Error('búsqueda ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 150));
  const c = ((JSON.parse(r.getContentText()).candidates || [])[0] || {}).content;
  return c && c.parts ? c.parts.filter(p => p.text && !p.thought).map(p => p.text).join('') : '';
}

function decodificar_(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)));
}
function duracionTexto_(s) { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? h + ' h ' + String(m).padStart(2, '0') + ' min' : m + ' min ' + String(x).padStart(2, '0') + ' s'; }
function iso8601_(p) {
  const m = String(p).match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return String(p);
  return duracionTexto_((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0));
}

/* ---------- Resumen completo con Gemini (mismo prompt e importador que a mano) ---------- */
function resumirConIA(episodioId, prompt, transcripcion) { soloYo_();
  const e = leer_(hoja_('Episodios')).find(x => String(x.id) === String(episodioId));
  if (!e) throw new Error('No encuentro el episodio');
  const video = e.coleccion === 'youtube' && esYoutube_(e.url);
  let texto = prompt;
  if (transcripcion) texto += '\n\nFUENTE: usa esta TRANSCRIPCIÓN.\n\nTRANSCRIPCIÓN:\n' + String(transcripcion).slice(0, 400000);
  else if (video) texto += '\n\nFUENTE: mira el vídeo completo que te adjunto (imagen y audio).';
  else texto += '\n\nFUENTE: solo tienes esta descripción del episodio; dilo en la ficha rápida y no inventes.\n' + String(e.descripcion || '').slice(0, 4000);
  const parts = (video && !transcripcion) ? [{ file_data: { file_uri: e.url } }, { text: texto }] : [{ text: texto }];
  const salida = gemini_(parts, false);
  return { texto: salida, modelo: PropertiesService.getScriptProperties().getProperty('GEMINI_ULTIMO') || modelo_() };
}

/** Ejecútalo desde el editor para probar la clave: muestra el modelo elegido. */
function probarGemini() { Logger.log('Modelo: ' + modelo_(true)); Logger.log(gemini_([{ text: 'Di "hola Juan Diego" y nada más.' }], false)); }


/* =====================================================================
   🖼️ IMÁGENES: miniaturas, infografías y portadas (en tu Drive)
   ===================================================================== */
function carpetaImg_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('CARPETA_IMG');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { } }
  const f = DriveApp.createFolder('Conocimientos - Imágenes');
  props.setProperty('CARPETA_IMG', f.getId());
  return f;
}
function guardarImagen_(blob) {
  const f = carpetaImg_().createFile(blob);
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { }
  return 'https://lh3.googleusercontent.com/d/' + f.getId() + '=w1200';
}
/** Sube una imagen (base64) a tu Drive y devuelve su enlace */
function subirImagen(nombre, mime, base64) { soloYo_();
  return guardarImagen_(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'image/jpeg', nombre || ('imagen-' + Date.now() + '.jpg')));
}
/** Trae una imagen desde un enlace: imagen directa, miniatura de YouTube o la foto principal (og:image) de una página */
function imagenDeUrl(u) { soloYo_();
  u = String(u || '').trim(); if (!/^https?:/i.test(u)) u = 'https://' + u;
  if (/googleusercontent\.com\/d\//.test(u)) return u;
  const d = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=|thumbnail\?id=)([\w-]+)/);
  if (d) return 'https://lh3.googleusercontent.com/d/' + d[1] + '=w1200';
  const yt = idYoutube_(u); if (yt && esYoutube_(u)) u = 'https://img.youtube.com/vi/' + yt + '/hqdefault.jpg';
  const op = { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131 Safari/537.36' } };
  let r = UrlFetchApp.fetch(u, op), ct = String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || '');
  if (!/image/i.test(ct)) {
    const html = r.getContentText();
    const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i) ||
              html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
    if (!m) throw new Error('No he encontrado ninguna imagen en esa página');
    r = UrlFetchApp.fetch(decodificar_(m[1]), op);
    ct = String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || '');
    if (!/image/i.test(ct)) throw new Error('No he podido descargar la imagen de esa página');
  }
  return guardarImagen_(r.getBlob().setName('web-' + Date.now() + '.' + ((ct.split('/')[1] || 'jpg').split(';')[0])));
}
/** Cambia la portada de un libro en la Biblioteca */
function portadaLibro(id, u) { soloYo_();
  return conLockH_('B', () => {
    const sh = bibSS_().getSheetByName('Libros');
    const f = buscarFila_(sh, id); if (!f) throw new Error('No encuentro ese libro en la Biblioteca');
    const c = cabecera_(sh).indexOf('portada') + 1; if (!c) throw new Error('La Biblioteca no tiene columna portada');
    sh.getRange(f, c).setValue(u || '');
    return true;
  });
}


/* =====================================================================
   📎 ADJUNTOS y 📝 NOTAS LARGAS (igual que en la app Tareas)
   ===================================================================== */
const MAX_MB = 25;

/* Carpeta «Conocimientos – adjuntos» junto a la hoja (en Mis Apps) */
function carpetaAdjuntos_() {
  const props = PropertiesService.getScriptProperties(), id = props.getProperty('CARPETA_ADJ');
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) { } }
  const padres = DriveApp.getFileById(ss_().getId()).getParents();
  const madre = padres.hasNext() ? padres.next() : DriveApp.getRootFolder();
  const ex = madre.getFoldersByName('Conocimientos – adjuntos');
  const carpeta = ex.hasNext() ? ex.next() : madre.createFolder('Conocimientos – adjuntos');
  props.setProperty('CARPETA_ADJ', carpeta.getId());
  return carpeta;
}

/* Sube un archivo (base64) y lo apunta en Adjuntos. Devuelve la lista de adjuntos al día */
function subirAdjunto(coleccion, padreId, nombre, mime, base64, titulo) { soloYo_();
  if (!padreId) throw new Error('Guarda antes el elemento');
  const bytes = Utilities.base64Decode(base64);
  if (bytes.length > MAX_MB * 1024 * 1024) throw new Error('El archivo pasa de ' + MAX_MB + ' MB');
  const pref = titulo ? String(titulo).slice(0, 40).replace(/[\\/:*?"<>|]/g, ' ').trim() + ' – ' : '';
  const archivo = carpetaAdjuntos_().createFile(Utilities.newBlob(bytes, mime || 'application/octet-stream', pref + nombre));
  return conLockH_(['Adjuntos'], () => {
    anadir_('Adjuntos', [{ coleccion: coleccion, padre_id: padreId, tipo: 'archivo', nombre: nombre, url: archivo.getUrl(), file_id: archivo.getId(), mime: mime || '', tamano: bytes.length, fecha: ahoraStr_() }]);
    return leer_(hoja_('Adjuntos'));
  });
}

function anadirEnlace(coleccion, padreId, url, nombre) { soloYo_();
  url = String(url || '').trim();
  if (!url) throw new Error('Pega un enlace');
  if (!/^[a-z]+:\/\//i.test(url)) url = 'https://' + url;
  return conLockH_(['Adjuntos'], () => {
    anadir_('Adjuntos', [{ coleccion: coleccion, padre_id: padreId, tipo: 'enlace', nombre: String(nombre || '').trim() || nombreEnlace_(url), url: url, file_id: '', mime: '', tamano: 0, fecha: ahoraStr_() }]);
    return leer_(hoja_('Adjuntos'));
  });
}
function nombreEnlace_(url) {
  if (/mail\.google\./.test(url)) return 'Correo de Gmail';
  if (/drive\.google\.|docs\.google\./.test(url)) return 'Archivo de Drive';
  const m = url.match(/^[a-z]+:\/\/(?:www\.)?([^\/?#]+)/i);
  return m ? m[1] : url;
}

/* El archivo va a la papelera de Drive (30 días para recuperarlo) */
function borrarAdjunto(id) { soloYo_();
  return conLockH_(['Adjuntos'], () => {
    const sh = hoja_('Adjuntos'), f = buscarFila_(sh, id);
    if (f) {
      const a = leer_(sh).find(x => String(x.id) === String(id));
      if (a && a.file_id) { try { DriveApp.getFileById(String(a.file_id)).setTrashed(true); } catch (e) { } }
      sh.deleteRow(f);
    }
    return leer_(hoja_('Adjuntos'));
  });
}
/* Al borrar un elemento: sus archivos a la papelera y sus filas fuera */
function borrarAdjuntosDe_(padreId) {
  leer_(hoja_('Adjuntos')).filter(a => String(a.padre_id) === String(padreId))
    .forEach(a => { if (a.file_id) { try { DriveApp.getFileById(String(a.file_id)).setTrashed(true); } catch (e) { } } });
  borrarDonde_('Adjuntos', 'padre_id', padreId);
}

function ahoraStr_() { return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), "yyyy-MM-dd'T'HH:mm:ss"); }

/* ---------- Notas largas (más de lo que cabe en una celda) ---------- */
const NOTA_MAX = 45000, NOTA_TROZO = 40000, MARCA_NL = '§NL§';
function guardarNotaLarga_(hoja, id, texto) {
  const sh = hoja_('NotasLargas'), filas = [];
  for (let i = 0, n = 1; i < texto.length; i += NOTA_TROZO, n++) filas.push([hoja, id, n, texto.slice(i, i + NOTA_TROZO)]);
  sh.getRange(sh.getLastRow() + 1, 1, filas.length, 4).setNumberFormat('@').setValues(filas);
}
function borrarNotaLarga_(hoja, id) {
  const sh = hoja_('NotasLargas'), lr = sh.getLastRow();
  if (lr < 2) return;
  const v = sh.getRange(2, 1, lr - 1, 2).getValues();
  for (let i = v.length - 1; i >= 0; i--) if (String(v[i][0]) === hoja && String(v[i][1]) === String(id)) sh.deleteRow(i + 2);
}
/* En los datos que van a la app, sustituye la marca por la nota completa */
function expandirNotas_(o, largas) {
  const hay = CON_NOTAS.some(n => (o[n] || []).some(x => String(x[campoNota_(n)] || '').indexOf(MARCA_NL) === 0));
  if (!hay) return;
  const partes = {};
  (largas || leer_(hoja_('NotasLargas'))).forEach(f => { const k = f.hoja + '|' + f.padre_id; (partes[k] = partes[k] || []).push([Number(f.parte), String(f.texto)]); });
  CON_NOTAS.forEach(n => (o[n] || []).forEach(x => {
    const k = n + '|' + x.id, cn = campoNota_(n);
    if (String(x[cn] || '').indexOf(MARCA_NL) === 0 && partes[k]) x[cn] = partes[k].sort((a, b) => a[0] - b[0]).map(p => p[1]).join('');
  }));
}

/**
 * 🗄️ BaseDatos.gs — Conocimientos y la Biblioteca leyendo y escribiendo en Supabase en vez de en las hojas.
 *
 * Cómo funciona: este archivo «se hace pasar por las hojas». El resto del código (Code.gs y Biblioteca.gs) sigue igual:
 * pide la pestaña «Episodios» o «Libros», lee sus filas, cambia celdas, añade o borra filas… Pero cuando está activado,
 * esas pestañas no son las de la hoja de Google sino una copia en memoria que se carga de Supabase y, al terminar cada
 * operación (al soltar el bloqueo o al acabar la llamada), se guarda en Supabase (solo las filas que han cambiado).
 *
 * Activar / desactivar: Propiedades del script ›  USAR_SUPABASE = si   (cualquier otro valor o vacío = las hojas de siempre)
 * Necesita también:      SUPABASE_URL  y  SUPABASE_KEY (la clave secreta).
 *
 * Las pestañas de la Biblioteca se llaman aquí «B:Libros», «B:Lecturas»… para no confundirlas con las de Conocimientos
 * (las dos hojas tienen «Apuntes» y «Prompts»). NotasLargas no va a Supabase: allí no hay límite de 50.000 caracteres por celda.
 */

/* Qué tabla es cada pestaña, cuál es su clave y qué columnas son números (las demás son texto; las fechas, texto aaaa-mm-dd) */
const DB_DEF_ = {
  'Cursos': { tabla: 'conocimientos_cursos', pk: 'id', grupo: 'C', tipos: { progreso: 'num', valoracion: 'num' },
    cols: ['id','nombre','plataforma','profesor','url','tema','estado','progreso','fecha_inicio','fecha_fin','precio','certificado','valoracion','favorito','notas','creado','fuente_id'] },
  'Temario': { tabla: 'conocimientos_temario', pk: 'id', grupo: 'C', tipos: { orden: 'num' },
    cols: ['id','curso_id','tipo','padre','orden','titulo','url','estado','fecha','notas','creado'] },
  'Musica': { tabla: 'conocimientos_musica', pk: 'id', grupo: 'C', tipos: { anio: 'int', valoracion: 'num' },
    cols: ['id','titulo','tipo','artista','album','anio','tema','url','portada','valoracion','favorito','etiquetas','notas','creado'] },
  'Fuentes': { tabla: 'conocimientos_fuentes', pk: 'id', grupo: 'C', tipos: { valoracion: 'num' },
    cols: ['id','nombre','tipo','tema','descripcion','web','blog','newsletter','instagram','x','linkedin','tiktok','facebook','otros_enlaces','valoracion','favorito','notas','creado','youtube'] },
  'Adjuntos': { tabla: 'conocimientos_adjuntos', pk: 'id', grupo: 'C', tipos: { tamano: 'num' },
    cols: ['id','coleccion','padre_id','tipo','nombre','url','file_id','mime','tamano','fecha'] },
  'PromptsResumen': { tabla: 'conocimientos_promptsresumen', pk: 'id', grupo: 'C', tipos: { version: 'int' },
    cols: ['id','nombre','version','texto','notas','fecha'] },
  'Episodios': { tabla: 'conocimientos_episodios', pk: 'id', grupo: 'C', tipos: { valoracion: 'num', prioridad: 'num' },
    cols: ['id','coleccion','padre_id','titulo','numero','fecha','url','duracion','invitado','estado','valoracion','favorito','creado','tema','descripcion','miniatura','notas','prioridad','canal'] },
  'Secciones': { tabla: 'conocimientos_secciones', pk: 'id', grupo: 'C', tipos: { orden: 'num' },
    cols: ['id','nombre','icono','descripcion','orden'] },
  'Fichas': { tabla: 'conocimientos_fichas', pk: 'id', grupo: 'C', tipos: {  },
    cols: ['id','seccion_id','titulo','tema','fuente','url','descripcion','etiquetas','favorito','creado','notas','fuente_id'] },
  'Apuntes': { tabla: 'conocimientos_apuntes', pk: 'id', grupo: 'C', tipos: { orden: 'num' },
    cols: ['id','padre_tipo','padre_id','tipo','titulo','texto','ref','orden','fecha','por'] },
  'Podcasts': { tabla: 'conocimientos_podcasts', pk: 'id', grupo: 'C', tipos: { valoracion: 'num' },
    cols: ['id','nombre','autor','plataforma','url','tema','estado','valoracion','favorito','notas','creado','fuente_id'] },
  'Youtube': { tabla: 'conocimientos_youtube', pk: 'id', grupo: 'C', tipos: { valoracion: 'num' },
    cols: ['id','nombre','url','tema','estado','valoracion','favorito','notas','creado','fuente_id'] },
  'Ideas': { tabla: 'conocimientos_ideas', pk: 'id', grupo: 'C', tipos: {  },
    cols: ['id','titulo','descripcion','tema','estado','prioridad','favorito','creado','notas'] },
  'Prompts': { tabla: 'conocimientos_prompts', pk: 'id', grupo: 'C', tipos: { usos: 'int' },
    cols: ['id','titulo','prompt','tema','ia','etiquetas','favorito','usos','notas','creado'] },
  'Creaciones': { tabla: 'conocimientos_creaciones', pk: 'id', grupo: 'C', tipos: {  },
    cols: ['id','nombre','tipo','ia','url','estado','tema','descripcion','favorito','notas','creado'] },
  'Herramientas': { tabla: 'conocimientos_herramientas', pk: 'id', grupo: 'C', tipos: { valoracion: 'num' },
    cols: ['id','nombre','url','categoria','plan','precio','valoracion','favorito','notas','creado'] },
  'Informatica': { tabla: 'conocimientos_informatica', pk: 'id', grupo: 'C', tipos: {  },
    cols: ['id','titulo','seccion','tipo','contenido','url','etiquetas','favorito','creado','notas'] },
  'Notas': { tabla: 'conocimientos_notas', pk: 'id', grupo: 'C', tipos: {  },
    cols: ['id','coleccion','padre_id','titulo','contenido','url','ref','fecha','favorito'] },
  'Temas': { tabla: 'conocimientos_temas', pk: 'id', grupo: 'C', tipos: { orden: 'num' },
    cols: ['id','ambito','nombre','orden'] },
  'B:Libros': { tabla: 'biblioteca_libros', pk: 'id', grupo: 'B', tipos: { id: 'int', num_serie: 'int', valoracion: 'num', anio: 'int', paginas: 'int' },
    cols: ['id','titulo','autor','genero','tema','serie','num_serie','formato','estado','situacion','valoracion','fecha_inicio','fecha_fin','prestado_a','idioma','isbn','anio','paginas','portada','origen','notas','revisar','actualizado','auto','plataforma'] },
  'B:Lecturas': { tabla: 'biblioteca_lecturas', pk: 'id', grupo: 'B', tipos: { id: 'int', libro_id: 'int', valoracion: 'num' },
    cols: ['id','libro_id','lector','estado','fecha_inicio','fecha_fin','valoracion','opinion','actualizado'] },
  'B:Apuntes': { tabla: 'biblioteca_apuntes', pk: 'id', grupo: 'B', tipos: { id: 'int', libro_id: 'int', libro_rec_id: 'int', orden: 'num' },
    cols: ['id','libro_id','tipo','texto','pagina','autor_rec','libro_rec_id','orden','fecha','por','titulo','moraleja','respuesta','hecho','url'] },
  'B:Prompts': { tabla: 'biblioteca_prompts', pk: 'id', grupo: 'B', tipos: { id: 'int', version: 'int' },
    cols: ['id','nombre','version','texto','notas','fecha'] },
  'B:Config': { tabla: 'biblioteca_config', pk: 'clave', grupo: 'B', tipos: {  },
    cols: ['clave','valor'] },
  NotasLargas: { tabla: null, pk: null, grupo: 'C', tipos: {}, cols: ['hoja','padre_id','parte','texto'] }
};
function dbCab_(n) { return (DB_DEF_[n].cols || []).slice(); }
function dbGrupo_(g) { return Object.keys(DB_DEF_).filter(k => DB_DEF_[k].grupo === g); }
function dbNombre_(k) { return DB_DEF_[k] ? k.replace(/^B:/, '') : k; }
const DB_TZ_ = 'Europe/Madrid';
let DB_ = {};            // pestañas cargadas en esta ejecución: { nombre: { cab, rows, ids, orig } }
let DB_ON_ = null;
const DB_PROP_ = 'USAR_SUPABASE';

/* ¿Está activado Supabase? (se mira una vez por ejecución) */
function dbActivo_() {
  if (DB_ON_ === null) {
    try { DB_ON_ = String(PropertiesService.getScriptProperties().getProperty(DB_PROP_) || '').trim().toLowerCase() === 'si'; }
    catch (e) { DB_ON_ = false; }
  }
  return DB_ON_;
}

/* ---------- conexión ---------- */
function dbConf_() {
  const p = PropertiesService.getScriptProperties();
  const url = String(p.getProperty('SUPABASE_URL') || '').trim().replace(/\/+$/, '');
  const key = String(p.getProperty('SUPABASE_KEY') || '').trim();
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/i.test(url) || !key) throw new Error('Supabase no está configurado: faltan SUPABASE_URL o SUPABASE_KEY en Propiedades del script');
  return { url: url, key: key };
}
function dbPet_(metodo, ruta, cuerpo, extra) {
  const c = dbConf_();
  const h = { apikey: c.key };
  if (/^eyJ/.test(c.key)) h.Authorization = 'Bearer ' + c.key;
  Object.assign(h, extra || {});
  const o = { url: c.url + '/rest/v1/' + ruta, method: metodo, muteHttpExceptions: true, headers: h };
  if (cuerpo !== undefined) { o.contentType = 'application/json'; o.payload = JSON.stringify(cuerpo); }
  return o;
}
function dbComprueba_(r, que) {
  const code = r.getResponseCode();
  if (code >= 300) throw new Error('Base de datos (' + que + '): ' + code + ' ' + r.getContentText().slice(0, 300));
  return r;
}

/* ---------- de la base de datos a «celdas» (como las devolvería la hoja) y al revés ---------- */
function dbACelda_(v, tipo) {
  if (v === null || v === undefined) return tipo === 'activo' ? 'si' : '';
  switch (tipo) {
    case 'etiq': case 'mails': return Array.isArray(v) ? v.join(', ') : String(v);
    case 'ids': return Array.isArray(v) ? v.join(',') : String(v);
    case 'bool': return v ? 'si' : '';
    case 'activo': return v ? 'si' : 'no';
    case 'ts': return String(v).replace(' ', 'T').slice(0, 19);
    case 'ts_': return String(v).replace('T', ' ').slice(0, 19);
    case 'date': return String(v).slice(0, 10);
    case 'int': case 'num': return typeof v === 'number' ? v : Number(v);
    default: return typeof v === 'object' ? JSON.stringify(v) : String(v);
  }
}
function dbFecha_(s) {
  s = String(s).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (m) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
  return s;
}
function dbABase_(v, tipo) {
  const vacio = v === '' || v === null || v === undefined;
  const esFecha = Object.prototype.toString.call(v) === '[object Date]';
  switch (tipo) {
    case 'etiq': return vacio ? [] : String(v).split(',').map(x => x.trim().replace(/^#/, '')).filter(Boolean);
    case 'mails': return vacio ? [] : String(v).split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(Boolean);
    case 'ids': return vacio ? [] : String(v).split(/[,;\s]+/).map(x => x.trim()).filter(Boolean);
    case 'bool': return vacio ? false : /^(si|sí|1|true|x|yes)$/i.test(String(v).trim());
    case 'activo': return vacio ? true : !/^(no|n|0|false|baja)$/i.test(String(v).trim());
    case 'mail': return vacio ? null : (String(v).toLowerCase().trim() || null);
    case 'int': case 'num': {
      if (vacio) return null;
      const n = typeof v === 'number' ? v : parseFloat(String(v).replace(',', '.'));
      return isNaN(n) ? null : (tipo === 'int' ? Math.round(n) : n);
    }
    case 'date': {
      if (vacio) return null;
      const s = esFecha ? Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd') : dbFecha_(v);
      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
    }
    case 'ts': case 'ts_': {
      if (vacio) return null;
      let s = esFecha ? Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd HH:mm:ss') : String(v).trim().replace('T', ' ');
      const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(.*)$/);
      if (m) s = (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2) + m[4];
      return /^\d{4}-\d{2}-\d{2}( \d{1,2}:\d{2}(:\d{2}(\.\d+)?)?)?$/.test(s) ? s : null;
    }
    default:
      if (vacio) return null;
      if (esFecha) return Utilities.formatDate(v, DB_TZ_, 'yyyy-MM-dd');   // como la ve la app al leer la hoja
      if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1) === '' ? null : v.slice(1);   // ' delante = «texto tal cual» en la hoja
      return String(v);
  }
}
/* Una fila de «celdas» → objeto para la base de datos (null si la fila está vacía o le falta la clave) */
function dbFilaABase_(nombre, cab, fila) {
  const def = DB_DEF_[nombre], o = {};
  let algo = false;
  cab.forEach((c, i) => { const v = fila[i]; if (v !== '' && v !== null && v !== undefined) algo = true; o[c] = dbABase_(v, def.tipos[c] || 'text'); });
  if (!algo) return null;
  if (def.pk) {
    if (o[def.pk] === null || String(o[def.pk]).trim() === '') return null;
    if (!def.tipos[def.pk]) o[def.pk] = String(o[def.pk]).trim();
  }
  return o;
}

/* ---------- cargar ---------- */
function dbPeticionesCarga_(nombre, desde) {
  const def = DB_DEF_[nombre];
  return dbPet_('GET', def.tabla + '?select=*&order=pos.asc', undefined, { 'Range-Unit': 'items', Range: desde + '-' + (desde + 999) });
}
function dbMeter_(nombre, filasBase) {
  const def = DB_DEF_[nombre], cab = dbCab_(nombre);
  const st = { cab: cab, rows: [], ids: [], orig: {} };
  (filasBase || []).forEach(r => {
    const fila = cab.map(c => dbACelda_(r[c], def.tipos[c] || 'text'));
    st.rows.push(fila);
    const k = def.pk ? String(r[def.pk]) : String(r.id);
    st.ids.push(def.pk ? null : r.id);
    const o = dbFilaABase_(nombre, cab, fila);
    if (o) st.orig[k] = JSON.stringify(o);
  });
  DB_[nombre] = st;
}
/* Trae de Supabase las pestañas que falten (todas a la vez, en paralelo) */
function dbCarga_(nombres) {
  const faltan = nombres.filter(n => !DB_[n] && DB_DEF_[n]);
  if (!faltan.length) return;
  const locales = faltan.filter(n => !DB_DEF_[n].tabla);
  locales.forEach(n => { DB_[n] = { cab: dbCab_(n), rows: [], ids: [], orig: {}, local: true }; });
  let pend = faltan.filter(n => DB_DEF_[n].tabla).map(n => ({ n: n, desde: 0, filas: [] }));
  while (pend.length) {
    const rs = UrlFetchApp.fetchAll(pend.map(p => dbPeticionesCarga_(p.n, p.desde)));
    const sigue = [];
    rs.forEach((r, i) => {
      const p = pend[i];
      dbComprueba_(r, 'leer ' + p.n);
      const L = JSON.parse(r.getContentText() || '[]');
      p.filas = p.filas.concat(L);
      if (L.length === 1000) { p.desde += 1000; sigue.push(p); } else dbMeter_(p.n, p.filas);
    });
    pend = sigue;
  }
}
function dbStore_(nombre) {
  if (!DB_[nombre] && DB_DEF_[nombre]) dbCarga_(DB_DEF_[nombre].grupo === 'B' ? dbGrupo_('B') : [nombre]);   // la Biblioteca se carga entera (son 5 tablas)
  if (!DB_[nombre]) throw new Error('No conozco la pestaña «' + nombre + '»');
  return DB_[nombre];
}
/* Olvida lo cargado (la siguiente lectura vuelve a traerlo fresco de Supabase). Antes guarda lo pendiente. */
function dbRecargar_() { if (!dbActivo_()) return; dbFlush_(); DB_ = {}; }

/* ---------- guardar: solo lo que ha cambiado ---------- */
function dbFlush_() {
  if (!dbActivo_()) return;
  Object.keys(DB_).forEach(nombre => {
    const st = DB_[nombre], def = DB_DEF_[nombre];
    if (!st || st.local || !def.tabla) return;
    const ahora = {}, upserts = [], inserts = [], insertIdx = [];
    const vistos = {};
    st.rows.forEach((fila, i) => {
      const o = dbFilaABase_(nombre, st.cab, fila);
      if (!o) return;
      if (def.pk) {
        const k = o[def.pk];
        if (vistos[k]) return;            // clave repetida: vale la primera (como hace la app)
        vistos[k] = 1;
        const ser = JSON.stringify(o);
        ahora[k] = ser;
        if (st.orig[k] !== ser) upserts.push(o);
      } else {
        const id = st.ids[i];
        if (id !== null && id !== undefined && id !== '') {
          const k = String(id);
          if (vistos[k]) { inserts.push(o); insertIdx.push(i); return; }
          vistos[k] = 1;
          const ser = JSON.stringify(o);
          ahora[k] = ser;
          if (st.orig[k] !== ser) upserts.push(Object.assign({ id: id }, o));
        } else { inserts.push(o); insertIdx.push(i); }
      }
    });
    const borrar = Object.keys(st.orig).filter(k => ahora[k] === undefined);
    const pk = def.pk || 'id';
    for (let i = 0; i < upserts.length; i += 500) {
      const p = dbPet_('POST', def.tabla + '?on_conflict=' + pk, upserts.slice(i, i + 500), { Prefer: 'resolution=merge-duplicates,return=minimal' });
      dbComprueba_(UrlFetchApp.fetch(p.url, p), 'guardar ' + nombre);
    }
    if (inserts.length) {
      const p = dbPet_('POST', def.tabla, inserts, { Prefer: 'return=representation' });
      const r = dbComprueba_(UrlFetchApp.fetch(p.url, p), 'añadir ' + nombre);
      const vuelta = JSON.parse(r.getContentText() || '[]');
      vuelta.forEach((row, j) => { const i = insertIdx[j]; st.ids[i] = row.id; const o = dbFilaABase_(nombre, st.cab, st.rows[i]); if (o) ahora[String(row.id)] = JSON.stringify(o); });
    }
    for (let i = 0; i < borrar.length; i += 50) {
      const trozo = borrar.slice(i, i + 50);
      const lista = def.pk ? trozo.map(v => '"' + String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(',') : trozo.join(',');
      const p = dbPet_('DELETE', def.tabla + '?' + pk + '=in.' + encodeURIComponent('(' + lista + ')'), undefined, { Prefer: 'return=minimal' });
      dbComprueba_(UrlFetchApp.fetch(p.url, p), 'borrar ' + nombre);
    }
    st.orig = ahora;
  });
}

/* Lo que se escribe en una celda, como lo guardaría la hoja: un ' delante significa «texto tal cual» y no se guarda */
function dbEscrito_(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string' && v.charAt(0) === "'") return v.slice(1);
  return v;
}
/* ---------- la «pestaña» y sus «rangos» (lo justo que usa Code.gs) ---------- */
function dbUltima_(st) { let n = st.rows.length; while (n > 0 && st.rows[n - 1].every(v => v === '' || v === null || v === undefined)) n--; return n; }
function dbHoja_(nombre) {
  const S = () => dbStore_(nombre);
  const cambia = () => { if (typeof invalidaHoja_ === 'function') invalidaHoja_(nombre); };
  const asegura = (fila) => { const st = S(); while (st.rows.length < fila - 1) { st.rows.push(st.cab.map(() => '')); st.ids.push(null); } };
  const hoja = {
    __db: true,
    getName: () => dbNombre_(nombre),
    getLastRow: () => dbUltima_(S()) + 1,
    getLastColumn: () => S().cab.length,
    getMaxRows: () => S().rows.length + 1000,
    getMaxColumns: () => S().cab.length,
    getDataRange: () => dbRango_(hoja, nombre, 1, 1, dbUltima_(S()) + 1, S().cab.length, cambia, asegura),
    getRange: (f, c, nf, nc) => {
      if (typeof f === 'string') return dbRango_(hoja, nombre, 1, 1, 1, 1, cambia, asegura);   // notación A1: solo se usa para formatos
      return dbRango_(hoja, nombre, f, c, nf || 1, nc || 1, cambia, asegura);
    },
    appendRow: (vals) => { const st = S(), n = dbUltima_(st); asegura(n + 2); st.rows[n] = st.cab.map((_, i) => dbEscrito_(vals[i])); st.ids[n] = null; cambia(); return hoja; },
    deleteRow: (f) => { const st = S(); if (f >= 2) { st.rows.splice(f - 2, 1); st.ids.splice(f - 2, 1); } cambia(); return hoja; },
    deleteRows: (f, n) => { const st = S(); if (f >= 2) { st.rows.splice(f - 2, n); st.ids.splice(f - 2, n); } cambia(); return hoja; },
    setFrozenRows: () => hoja, insertColumnsAfter: () => hoja, setTabColor: () => hoja
  };
  return hoja;
}
function dbRango_(hoja, nombre, f, c, nf, nc, cambia, asegura) {
  const S = () => dbStore_(nombre);
  const celda = (r, k) => {
    const st = S();
    if (r === 1) return st.cab[k - 1] === undefined ? '' : st.cab[k - 1];
    const fila = st.rows[r - 2];
    return fila && fila[k - 1] !== undefined ? fila[k - 1] : '';
  };
  const pon = (r, k, v) => {
    if (r < 2) return;                       // la cabecera no se toca
    const st = S();
    if (k > st.cab.length) return;           // columnas que la base de datos no tiene
    asegura(r);
    st.rows[r - 2][k - 1] = dbEscrito_(v);
  };
  const rango = {
    getValues: () => { const out = []; for (let i = 0; i < nf; i++) { const fila = []; for (let j = 0; j < nc; j++) fila.push(celda(f + i, c + j)); out.push(fila); } return out; },
    getValue: () => celda(f, c),
    setValues: (vals) => { vals.forEach((fila, i) => fila.forEach((v, j) => pon(f + i, c + j, v))); cambia(); return rango; },
    setValue: (v) => { for (let i = 0; i < nf; i++) for (let j = 0; j < nc; j++) pon(f + i, c + j, v); cambia(); return rango; },
    clearContent: () => { for (let i = 0; i < nf; i++) for (let j = 0; j < nc; j++) if (f + i >= 2 && f + i - 2 < S().rows.length) pon(f + i, c + j, ''); cambia(); return rango; },
    getRow: () => f, getColumn: () => c, getNumRows: () => nf, getNumColumns: () => nc
  };
  // formatos, colores, negritas…: no significan nada en la base de datos
  return new Proxy(rango, { get(t, k) { if (k in t) return t[k]; return function () { return rango; }; } });
}

/* ▶ Ejecutar a mano para comprobar: carga todo de Supabase y dice cuántas filas hay de cada cosa */
function probarBaseDatos() {
  if (!dbActivo_()) { console.log('USAR_SUPABASE no está en «si»: la app usa la hoja'); return; }
  const t0 = Date.now();
  const todas = Object.keys(DB_DEF_).filter(k => DB_DEF_[k].tabla);
  dbCarga_(todas);
  const txt = '🗄️ Supabase cargado en ' + (Date.now() - t0) + ' ms\n' + todas.map(n => '  ' + n + ': ' + dbUltima_(DB_[n]) + ' filas').join('\n');
  console.log(txt);
  return txt;
}

/* ---------- el «libro» (la hoja entera): Conocimientos = 'C', Biblioteca = 'B' ---------- */
let DB_LIBROS_ = {};
function dbLibro_(g) {
  if (DB_LIBROS_[g]) return DB_LIBROS_[g];
  const keys = dbGrupo_(g);
  const libro = {
    __db: true,
    getId: () => g === 'B' ? BIBLIOTECA_ID : SpreadsheetApp.getActive().getId(),
    getName: () => g === 'B' ? 'Biblioteca' : 'Conocimientos',
    getSheetByName: n => { const k = keys.find(x => dbNombre_(x) === n); return k ? dbHoja_(k) : null; },
    getSheets: () => { dbCarga_(keys); return keys.map(k => dbHoja_(k)); },   // todas a la vez, en paralelo
    insertSheet: n => { const h = libro.getSheetByName(n); if (h) return h; throw new Error('La pestaña «' + n + '» no existe en Supabase: hay que crear su tabla'); },
    deleteSheet: () => null
  };
  return (DB_LIBROS_[g] = libro);
}
/* La hoja de la Biblioteca (o su copia en Supabase) */
function bibSS_() { return dbActivo_() ? dbLibro_('B') : SpreadsheetApp.openById(BIBLIOTECA_ID); }

/* Bloqueo que, con Supabase, trae los datos frescos al cogerlo y guarda los cambios al soltarlo */
function dbLock_() {
  const l = LockService.getScriptLock();
  if (!dbActivo_()) return l;
  return {
    waitLock: ms => { l.waitLock(ms); dbRecargar_(); },
    tryLock: ms => { const ok = l.tryLock(ms); if (ok) dbRecargar_(); return ok; },
    hasLock: () => l.hasLock(),
    releaseLock: () => { try { dbFlush_(); } finally { l.releaseLock(); } }
  };
}

/* «Fecha de última modificación» de Conocimientos (C) o de la Biblioteca (B) en Supabase:
 * la apunta la propia base de datos cada vez que algo cambia, lo cambie la app, Cooking o Claude. */
function dbSello_(g) {
  const p = dbPet_('GET', 'kb_sello?select=ms&libro=eq.' + g);
  const L = JSON.parse(dbComprueba_(UrlFetchApp.fetch(p.url, p), 'sello').getContentText() || '[]');
  return L.length ? Number(L[0].ms) || 0 : 0;
}
/* Con Supabase no hay límite de 50.000 caracteres por celda: las notas no se trocean */
function notaMax_() { return dbActivo_() ? Infinity : NOTA_MAX; }

/**
 * 📚 MI BIBLIOTECA — dentro de la app Conocimientos
 * Usa SU PROPIA hoja de Google «Biblioteca» (Libros, Lecturas, Apuntes, Prompts, Config): nada se mezcla con Conocimientos.
 *
 * Todo el código original de la Biblioteca va metido en el bloque BIB, para que sus nombres (hoja_, carpetaImg_…)
 * no choquen con los de Conocimientos. La página llama a las funciones bib_… de abajo.
 * Para volver a separarla: copia este bloque a un proyecto propio (con getActive en lugar de openById) y listo.
 *
 * El menú de la hoja «📚 Biblioteca › Completar datos y portadas» (Completar.gs) sigue en el proyecto de la hoja Biblioteca.
 */
const BIBLIOTECA_HOJA_ID = '1H6PZYbwHNQe-d3GkzxXI-TCsJjGkBZlfqkqTmYEgtCw';

/* Página de la Biblioteca (la abre doGet de Code.gs) */
function bibPagina_(p, yo) {
  const t = HtmlService.createTemplateFromFile('BibIndex');
  t.url = ScriptApp.getService().getUrl();
  t.yo = !!yo;
  t.libro = String(p.libro || '').replace(/[^\w-]/g, '');
  return t.evaluate()
    .setTitle('Mi Biblioteca')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1, maximum-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}
/* Mete BibApp1, BibApp2… dentro de BibIndex */
function bibIncluir_(nombre) { return HtmlService.createHtmlOutputFromFile(nombre).getContent(); }

const BIB = (function () {
let _ss = null;
function ss_() { return _ss || (_ss = bibSS_()); }   // 🗄️ con Supabase, la «hoja» es BaseDatos.gs
function hoja_() { return ss_().getSheetByName(HOJA); }

const HOJA = 'Libros';
const COLS = ['id','titulo','autor','genero','tema','serie','num_serie','formato','estado','situacion',
  'valoracion','fecha_inicio','fecha_fin','prestado_a','idioma','isbn','anio','paginas','portada',
  'origen','notas','revisar','actualizado','auto','plataforma'];
const FECHAS = ['fecha_inicio','fecha_fin'];
const AP_COLS = ['id','libro_id','tipo','texto','pagina','autor_rec','libro_rec_id','orden','fecha','por','titulo','moraleja','respuesta','hecho','url'];

function txt_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v === null || v === undefined ? '' : v;
}

/** Devuelve todos los libros (como filas) + configuración */
function getAll() {
  const datos = hoja_().getDataRange().getValues();
  const cab = datos.shift();
  const idx = COLS.map(c => cab.indexOf(c));
  const filas = datos
    .filter(r => r[idx[0]] !== '' && r[idx[0]] !== null)
    .map(r => idx.map(i => i < 0 ? '' : txt_(r[i])));
  return { cols: COLS, rows: filas, config: getConfig_(), apCols: AP_COLS, apuntes: getApuntes_(), prompts: getPrompts_(), lecCols: LE_COLS, lecturas: getLecturas_() };
}

/* ---------- LECTURAS (quién ha leído cada libro y cuántas veces) ---------- */
const LE_COLS = ['id','libro_id','lector','estado','fecha_inicio','fecha_fin','valoracion','opinion','actualizado'];
function hojaLe_() {
  const ss = ss_();
  let h = ss.getSheetByName('Lecturas');
  if (!h) { h = ss.insertSheet('Lecturas'); h.appendRow(LE_COLS); h.setFrozenRows(1); }
  return h;
}
function getLecturas_() {
  const v = hojaLe_().getDataRange().getValues(); const cab = v.shift();
  const idx = LE_COLS.map(c => cab.indexOf(c));
  return v.filter(r => r[0] !== '').map(r => idx.map(i => i < 0 ? '' : txt_(r[i])));
}
/** Crea o actualiza una lectura. Devuelve la fila guardada. */
function saveLectura(le) {
  const lock = dbLock_(); lock.waitLock(20000);
  try {
    const h = hojaLe_(); const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
    const ids = h.getLastRow() > 1 ? h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().map(r => String(r[0])) : [];
    let fila = le.id ? ids.indexOf(String(le.id)) : -1;
    if (fila < 0) le.id = ids.reduce((m, x) => Math.max(m, Number(x) || 0), 0) + 1;
    le.actualizado = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
    const valores = cab.map(c => { let v = le[c]; if (v === undefined || v === null) v = '';
      if ((c === 'id' || c === 'libro_id' || c === 'valoracion') && v !== '' && !isNaN(v)) v = Number(v);
      return v; });
    if (fila >= 0) h.getRange(fila + 2, 1, 1, valores.length).setValues([valores]); else h.appendRow(valores);
    h.getRange(fila >= 0 ? fila + 2 : h.getLastRow(), cab.indexOf('fecha_inicio') + 1, 1, 2).setNumberFormat('@')
     .setValues([[le.fecha_inicio || '', le.fecha_fin || '']]);
    return LE_COLS.map(c => txt_(le[c] === undefined ? '' : le[c]));
  } finally { lock.releaseLock(); }
}
function deleteLectura(id) {
  const h = hojaLe_(); if (h.getLastRow() < 2) return false;
  const ids = h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(id)); if (i >= 0) h.deleteRow(i + 2); return i >= 0;
}

/* ---------- PROMPTS (con historial de versiones) ---------- */
const PR_COLS = ['id','nombre','version','texto','notas','fecha'];
function hojaPr_() {
  const ss = ss_();
  let h = ss.getSheetByName('Prompts');
  if (!h) { h = ss.insertSheet('Prompts'); h.appendRow(PR_COLS); h.setFrozenRows(1); }
  return h;
}
function getPrompts_() {
  const v = hojaPr_().getDataRange().getValues(); const cab = v.shift();
  const idx = PR_COLS.map(c => cab.indexOf(c));
  return v.filter(r => r[0] !== '').map(r => { const o = {}; PR_COLS.forEach((c, i) => o[c] = idx[i] < 0 ? '' : txt_(r[idx[i]])); return o; });
}
/** Guarda una NUEVA versión de un prompt (nunca sobrescribe las anteriores) */
function savePrompt(p) {
  const lock = dbLock_(); lock.waitLock(20000);
  try {
    const todos = getPrompts_();
    const id = todos.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0) + 1;
    const ver = todos.filter(x => x.nombre === p.nombre).reduce((m, x) => Math.max(m, Number(x.version) || 0), 0) + 1;
    const fila = { id: id, nombre: p.nombre, version: ver, texto: p.texto, notas: p.notas || '', fecha: Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd') };
    const h = hojaPr_(); const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
    h.appendRow(cab.map(c => fila[c] === undefined ? '' : fila[c]));
    return fila;
  } finally { lock.releaseLock(); }
}

/* ---------- APUNTES (resumen, frases, enseñanzas, recomendados) ---------- */
function hojaAp_() {
  const ss = ss_();
  let h = ss.getSheetByName('Apuntes');
  if (!h) { h = ss.insertSheet('Apuntes'); h.appendRow(AP_COLS); h.setFrozenRows(1); }
  return h;
}
function getApuntes_() {
  const v = hojaAp_().getDataRange().getValues();
  const cab = v.shift();
  const idx = AP_COLS.map(c => cab.indexOf(c));
  return v.filter(r => r[0] !== '').map(r => idx.map(i => i < 0 ? '' : txt_(r[i])));
}

/** Guarda un apunte. Si es un recomendado que no está en el catálogo, crea el libro como "Por conseguir". */
function saveApunte(ap) {
  const lock = dbLock_();
  lock.waitLock(20000);
  let libroNuevo = null;
  try {
    const h = hojaAp_();
    const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
    const ids = h.getLastRow() > 1 ? h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().map(r => String(r[0])) : [];

    if (ap.tipo === 'recomendado' && !ap.libro_rec_id && ap.texto) {
      const existente = buscarEnCatalogo_(ap.texto);
      if (existente) ap.libro_rec_id = existente;
      else {
        const origen = libroTitulo_(ap.libro_id);
        lock.releaseLock();
        libroNuevo = saveBook({ titulo: ap.texto, autor: ap.autor_rec || '', estado: 'Pendiente',
          situacion: 'Por conseguir', origen: 'Recomendado en ' + origen, notas: 'Recomendado en «' + origen + '»' });
        lock.waitLock(20000);
        ap.libro_rec_id = libroNuevo[0];
      }
    }

    let fila = ap.id ? ids.indexOf(String(ap.id)) : -1;
    if (fila < 0) { ap.id = ids.reduce((m, x) => Math.max(m, Number(x) || 0), 0) + 1; ap.fecha = new Date(); }
    if (!ap.por) ap.por = 'Juan Diego';
    const valores = cab.map(c => ap[c] === undefined || ap[c] === null ? '' : ap[c]);
    if (fila >= 0) h.getRange(fila + 2, 1, 1, valores.length).setValues([valores]);
    else h.appendRow(valores);
    return { apunte: AP_COLS.map(c => txt_(valores[cab.indexOf(c)])), libroNuevo: libroNuevo };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

/** Guarda muchos apuntes de golpe (importar un resumen). Los recomendados con crear=true se añaden al catálogo. */
function saveApuntesLote(lista) {
  const nuevosLibros = [];
  lista.forEach(ap => {
    if (ap.tipo === 'recomendado' && ap.texto) {
      const ex = buscarEnCatalogo_(ap.texto);
      if (ex) ap.libro_rec_id = ex;
      else if (ap.crear) {
        const origen = libroTitulo_(ap.libro_id);
        const fila = saveBook({ titulo: ap.texto, autor: ap.autor_rec || '', estado: 'Pendiente', situacion: 'Por conseguir',
          origen: 'Recomendado en ' + origen, notas: 'Recomendado en «' + origen + '»' });
        ap.libro_rec_id = fila[0]; nuevosLibros.push(fila);
      }
    }
    delete ap.crear;
  });
  const lock = dbLock_();
  lock.waitLock(20000);
  try {
    const h = hojaAp_();
    const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
    let max = h.getLastRow() > 1 ? h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().reduce((m, r) => Math.max(m, Number(r[0]) || 0), 0) : 0;
    const ahora = new Date();
    const filas = lista.map(ap => { ap.id = ++max; ap.fecha = ahora; if (!ap.por) ap.por = 'Juan Diego';
      return cab.map(c => ap[c] === undefined || ap[c] === null ? '' : ap[c]); });
    if (filas.length) h.getRange(h.getLastRow() + 1, 1, filas.length, cab.length).setValues(filas);
    return { apuntes: filas.map(f => AP_COLS.map(c => txt_(f[cab.indexOf(c)]))), libros: nuevosLibros };
  } finally { lock.releaseLock(); }
}

function deleteApunte(id) {
  const h = hojaAp_();
  if (h.getLastRow() < 2) return false;
  const ids = h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(id));
  if (i >= 0) h.deleteRow(i + 2);
  return i >= 0;
}

function nt_(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^(el|la|los|las|un|una|the)\s+/, '').replace(/[^a-z0-9]/g, ''); }
function buscarEnCatalogo_(titulo) {
  const k = nt_(titulo); if (k.length < 3) return '';
  const v = hoja_().getRange(2, 1, hoja_().getLastRow() - 1, 2).getValues();
  const r = v.find(x => nt_(x[1]) === k);
  return r ? r[0] : '';
}
function libroTitulo_(id) {
  const v = hoja_().getRange(2, 1, hoja_().getLastRow() - 1, 2).getValues();
  const r = v.find(x => String(x[0]) === String(id));
  return r ? r[1] : '?';
}

function getConfig_() {
  const h = ss_().getSheetByName('Config');
  const cfg = { objetivo_anual: 12 };
  if (!h) return cfg;
  h.getDataRange().getValues().slice(1).forEach(r => { if (r[0]) cfg[r[0]] = r[1]; });
  return cfg;
}

function setConfig(clave, valor) {
  const ss = ss_();
  const h = ss.getSheetByName('Config') || ss.insertSheet('Config');
  if (h.getLastRow() === 0) h.appendRow(['clave', 'valor']);
  const v = h.getDataRange().getValues();
  for (let i = 1; i < v.length; i++) {
    if (v[i][0] === clave) { h.getRange(i + 1, 2).setValue(valor); return getConfig_(); }
  }
  h.appendRow([clave, valor]);
  return getConfig_();
}

/** Crea o actualiza un libro. Recibe un objeto {campo: valor}. Devuelve la fila guardada. */
function saveBook(libro) {
  const lock = dbLock_();
  lock.waitLock(20000);
  try {
    const h = hoja_();
    const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0];
    const ids = h.getRange(2, 1, Math.max(h.getLastRow() - 1, 1), 1).getValues().map(r => String(r[0]));
    let fila = -1;
    if (libro.id) fila = ids.indexOf(String(libro.id));
    if (!libro.id || fila < 0) {
      const max = ids.reduce((m, x) => Math.max(m, Number(x) || 0), 0);
      libro.id = max + 1;
      fila = -1;
    }
    libro.actualizado = new Date();
    const previos = fila >= 0 ? h.getRange(fila + 2, 1, 1, cab.length).getValues()[0] : null;
    const valores = cab.map((c, k) => {
      if (previos && libro[c] === undefined) return previos[k];   // lo que no se envía se conserva
      let v = libro[c];
      if (v === undefined || v === null) v = '';
      if (FECHAS.indexOf(c) >= 0 && v && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        const p = v.split('-'); v = new Date(+p[0], +p[1] - 1, +p[2]);
      }
      if ((c === 'valoracion' || c === 'paginas' || c === 'anio' || c === 'id') && v !== '' && !isNaN(v)) v = Number(v);
      return v;
    });
    if (fila >= 0) h.getRange(fila + 2, 1, 1, valores.length).setValues([valores]);
    else h.appendRow(valores);
    return COLS.map(c => txt_(valores[cab.indexOf(c)]));
  } finally {
    lock.releaseLock();
  }
}

/** Junta varias fichas del mismo libro en una: suma formatos, completa datos y pasa lecturas y apuntes */
function unificarLibros(principal, otros) {
  const lock = dbLock_(); lock.waitLock(30000);
  try {
    const h = hoja_(), datos = h.getDataRange().getValues(), cab = datos[0], c = n => cab.indexOf(n);
    const ids = datos.map(r => String(r[0])), ip = ids.indexOf(String(principal));
    if (ip < 1) throw new Error('No encuentro la ficha principal');
    const P = datos[ip].slice();
    const filas = otros.map(id => ids.indexOf(String(id))).filter(i => i > 0 && i !== ip);
    const fmts = [], notas = [];
    const addF = s => String(s || '').split('/').map(x => x.trim()).filter(Boolean)
      .forEach(x => { if (!fmts.some(y => y.toLowerCase() === x.toLowerCase())) fmts.push(x); });
    addF(P[c('formato')]); if (P[c('notas')]) notas.push(P[c('notas')]);
    filas.forEach(i => { const O = datos[i];
      cab.forEach((col, k) => { if (['id','formato','notas','titulo','actualizado','revisar'].indexOf(col) >= 0) return;
        if ((P[k] === '' || P[k] === null) && O[k] !== '' && O[k] !== null) P[k] = O[k]; });
      addF(O[c('formato')]); if (O[c('notas')] && notas.indexOf(O[c('notas')]) < 0) notas.push(O[c('notas')]); });
    P[c('formato')] = fmts.join(' / '); P[c('notas')] = notas.join(' · '); P[c('actualizado')] = new Date();
    h.getRange(ip + 1, 1, 1, cab.length).setValues([P]);
    const otrosIds = filas.map(i => String(datos[i][0]));
    reasignar_(hojaLe_(), 'libro_id', otrosIds, principal);
    reasignar_(hojaAp_(), 'libro_id', otrosIds, principal);
    reasignar_(hojaAp_(), 'libro_rec_id', otrosIds, principal);
    filas.sort((a, b) => b - a).forEach(i => h.deleteRow(i + 1));
    limpiarLecturas_(principal);
    return { ok: true, unidas: filas.length };
  } finally { lock.releaseLock(); }
}
function reasignar_(h, col, otrosIds, nuevo) {
  if (h.getLastRow() < 2) return;
  const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0], k = cab.indexOf(col); if (k < 0) return;
  const r = h.getRange(2, k + 1, h.getLastRow() - 1, 1), v = r.getValues(); let cambio = false;
  v.forEach(x => { if (otrosIds.indexOf(String(x[0])) >= 0) { x[0] = Number(nuevo); cambio = true; } });
  if (cambio) r.setValues(v);
}
/** Tras unificar: quita lecturas repetidas del mismo lector (mismo estado y fechas) y pendientes de un libro ya leído */
function limpiarLecturas_(libroId) {
  const h = hojaLe_(); if (h.getLastRow() < 2) return;
  const v = h.getRange(2, 1, h.getLastRow() - 1, LE_COLS.length).getValues();
  const I = n => LE_COLS.indexOf(n), mias = [];
  v.forEach((r, i) => { if (String(r[I('libro_id')]) === String(libroId)) mias.push({ i: i, r: r }); });
  const borrar = [], vistas = {};
  mias.forEach(x => { const r = x.r, lector = r[I('lector')], est = r[I('estado')];
    if (est === 'Pendiente' && mias.some(y => y.r[I('lector')] === lector && y.r[I('estado')] === 'Leído')) { borrar.push(x.i); return; }
    const k = [lector, est, txt_(r[I('fecha_inicio')]), txt_(r[I('fecha_fin')])].join('|');
    if (vistas[k] !== undefined) { const a = mias.find(y => y.i === vistas[k]);
      const info = q => (q.r[I('valoracion')] ? 1 : 0) + (q.r[I('opinion')] ? 1 : 0);
      if (info(x) > info(a)) { borrar.push(a.i); vistas[k] = x.i; } else borrar.push(x.i);
    } else vistas[k] = x.i; });
  borrar.sort((a, b) => b - a).forEach(i => h.deleteRow(i + 2));
}

function deleteBook(id) {
  const lock = dbLock_();
  lock.waitLock(20000);
  try {
    const h = hoja_();
    const ids = h.getRange(2, 1, h.getLastRow() - 1, 1).getValues().map(r => String(r[0]));
    const i = ids.indexOf(String(id));
    if (i >= 0) h.deleteRow(i + 2);
    // con el libro se van sus lecturas y sus apuntes; los apuntes de otros libros que lo recomendaban se quedan, sin el enlace
    borrarFilasDe_(hojaLe_(), "libro_id", id);
    borrarFilasDe_(hojaAp_(), "libro_id", id);
    const ha = hojaAp_();
    if (ha.getLastRow() > 1) {
      const cab = ha.getRange(1, 1, 1, ha.getLastColumn()).getValues()[0], k = cab.indexOf("libro_rec_id");
      if (k >= 0) {
        const r = ha.getRange(2, k + 1, ha.getLastRow() - 1, 1), v = r.getValues(); let cambio = false;
        v.forEach(x => { if (String(x[0]) === String(id)) { x[0] = ""; cambio = true; } });
        if (cambio) r.setValues(v);
      }
    }
    return i >= 0;
  } finally {
    lock.releaseLock();
  }
}
function borrarFilasDe_(h, col, id) {
  if (h.getLastRow() < 2) return;
  const cab = h.getRange(1, 1, 1, h.getLastColumn()).getValues()[0], k = cab.indexOf(col); if (k < 0) return;
  const v = h.getRange(2, k + 1, h.getLastRow() - 1, 1).getValues();
  const filas = []; v.forEach((x, i) => { if (String(x[0]) === String(id)) filas.push(i + 2); });
  filas.sort((a, b) => b - a).forEach(f => h.deleteRow(f));
}

/** Busca libros para "Añadir": primero Open Library (Google Books bloquea a Apps Script sin clave) */
function buscarGoogleBooks(q) { return buscarLibros(q); }
function buscarLibros(q) {
  q = String(q || '').trim();
  if (!q) return [];
  const limpio = q.replace(/[-\s]/g, '');
  const esIsbn = /^\d{9}[\dXx]$|^\d{13}$/.test(limpio);
  const campos = '&fields=title,subtitle,author_name,first_publish_year,number_of_pages_median,isbn,cover_i,language,subject&limit=12';
  const url = 'https://openlibrary.org/search.json?' + (esIsbn ? 'isbn=' + limpio : 'q=' + encodeURIComponent(q)) + campos;
  const res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, headers: { 'User-Agent': 'MiBiblioteca/1.0 (Apps Script)' } });
  if (res.getResponseCode() !== 200) return [];
  const idi = { spa: 'Español', eng: 'Inglés', fre: 'Francés', ita: 'Italiano', por: 'Portugués', cat: 'Catalán' };
  const docs = JSON.parse(res.getContentText()).docs || [];
  docs.sort((x, y) => ((y.language || []).indexOf('spa') >= 0) - ((x.language || []).indexOf('spa') >= 0) || (!!y.cover_i) - (!!x.cover_i));
  return docs.map(d => {
    const lang = d.language || [];
    return {
      titulo: d.title + (d.subtitle ? '. ' + d.subtitle : ''),
      autor: (d.author_name || []).join(', '),
      genero: '',
      anio: d.first_publish_year || '',
      paginas: d.number_of_pages_median || '',
      isbn: esIsbn ? limpio : ((d.isbn || []).find(x => x.length === 13) || (d.isbn || [])[0] || ''),
      idioma: lang.indexOf('spa') >= 0 ? 'Español' : (lang.length === 1 ? (idi[lang[0]] || '') : ''),
      portada: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : ''
    };
  });
}


/* ---------- IMÁGENES (portadas, infografías y cómics) en tu Drive ---------- */
function carpetaImg_() {
  const cfg = getConfig_();
  if (cfg.carpeta_imagenes) { try { return DriveApp.getFolderById(cfg.carpeta_imagenes); } catch (e) {} }
  const f = DriveApp.createFolder('Biblioteca - Imágenes');
  setConfig('carpeta_imagenes', f.getId());
  return f;
}
function guardarImagen_(blob) {
  const f = carpetaImg_().createFile(blob);
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  return 'https://lh3.googleusercontent.com/d/' + f.getId() + '=w800';
}
/** Sube una imagen (base64) y devuelve su enlace */
function subirImagen(nombre, mime, base64) {
  return guardarImagen_(Utilities.newBlob(Utilities.base64Decode(base64), mime || 'image/jpeg', nombre || ('imagen-' + Date.now() + '.jpg')));
}
/** Trae una imagen de un enlace: imagen directa, o la foto principal (og:image) de una página (Amazon, Casa del Libro…) */
function imagenDeUrl(url) {
  url = String(url || '').trim(); if (!/^https?:/i.test(url)) url = 'https://' + url;
  if (/googleusercontent\.com\/d\//.test(url)) return url;
  const d = url.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?id=|thumbnail\?id=)([\w-]+)/);
  if (d) return 'https://lh3.googleusercontent.com/d/' + d[1] + '=w800';
  const op = { muteHttpExceptions: true, followRedirects: true, headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36' } };
  let r = UrlFetchApp.fetch(url, op), ct = String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || '');
  if (!/image/i.test(ct)) {
    const html = r.getContentText();
    const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i) ||
              html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
    if (!m) throw new Error('No he encontrado ninguna imagen en esa página');
    r = UrlFetchApp.fetch(m[1].replace(/&amp;/g, '&'), op);
    ct = String(r.getHeaders()['Content-Type'] || r.getHeaders()['content-type'] || '');
    if (!/image/i.test(ct)) throw new Error('No he podido descargar la imagen de esa página');
  }
  return guardarImagen_(r.getBlob().setName('web-' + Date.now() + '.' + ((ct.split('/')[1] || 'jpg').split(';')[0])));
}

return { getAll, saveLectura, deleteLectura, savePrompt, saveApunte, saveApuntesLote, deleteApunte, setConfig, saveBook, unificarLibros, deleteBook, buscarLibros, buscarGoogleBooks, subirImagen, imagenDeUrl };
})();

/* ---------- Lo que llama la página de la Biblioteca ----------
 * ⚡ getAll va con caché (se renueva al guardar desde la app o si la hoja cambia por fuera) y viaja como texto.
 * Cada escritura marca la Biblioteca como cambiada (marcaEscrito_ está en Code.gs). */
function bib_getAll() { const k = 'BA' + verBib_(); let s = cacheLeer_(k); if (!s) { s = JSON.stringify(BIB.getAll()); cacheGuardar_(k, s); } return s; }
function bib_saveLectura(le) { const r = BIB.saveLectura(le); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_deleteLectura(id) { const r = BIB.deleteLectura(id); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_savePrompt(p) { const r = BIB.savePrompt(p); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_saveApunte(ap) { const r = BIB.saveApunte(ap); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_saveApuntesLote(lista) { const r = BIB.saveApuntesLote(lista); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_deleteApunte(id) { const r = BIB.deleteApunte(id); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_setConfig(clave, valor) { const r = BIB.setConfig(clave, valor); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_saveBook(libro) { const r = BIB.saveBook(libro); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_unificarLibros(principal, otros) { const r = BIB.unificarLibros(principal, otros); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_deleteBook(id) { const r = BIB.deleteBook(id); dbFlush_(); marcaEscrito_('B'); return r; }
function bib_buscarLibros(q) { return BIB.buscarLibros(q); }
function bib_buscarGoogleBooks(q) { return BIB.buscarGoogleBooks(q); }
function bib_subirImagen(nombre, mime, base64) { return BIB.subirImagen(nombre, mime, base64); }
function bib_imagenDeUrl(url) { return BIB.imagenDeUrl(url); }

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
  return funcion_({ accion: 'enlace', url: url, coleccion: coleccion || '', temas: nombresTemas_('general'), generos: nombresTemas_('musica') })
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
  var fila = st.cab.map(function (col) { return dbACelda_(row[col], def.tipos[col] || 'text'); });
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
