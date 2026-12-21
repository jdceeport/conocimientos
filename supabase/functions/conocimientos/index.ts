// 🧠 Conocimientos · función de Supabase (nivel 2)
// Lo que la página no puede hacer sola desde el navegador:
//   · gemini   → llamar a Gemini con tu clave (GEMINI_KEY, guardada como secreto en Supabase)
//   · enlace   → leer los datos de un enlace (YouTube con su API oficial; Spotify, podcasts, webs) y que la IA proponga tema
//   · imagen   → traer una imagen de un enlace (imagen directa, miniatura de YouTube u og:image) y guardarla en el cajón «conocimientos-img»
//   · probar   → comprobar la clave y decir qué modelo se usa
// Solo responde al dueño (y a la familia, solo para «imagen»): lo comprueba la propia base de datos con mt_familia() y la sesión de quien llama.
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

/* ¿Quién llama? «Juan Diego» = el dueño (todo); Toñi, Alba o Sofía = la familia (solo lo de la Biblioteca); null = nadie */
async function quien(req: Request): Promise<string | null> {
  const auth = req.headers.get("Authorization") || "";
  if (!auth) return null;
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, { global: { headers: { Authorization: auth } } });
  const r = await sb.rpc("mt_familia");
  return r.error || !r.data ? null : String(r.data);
}

/* ---------------- Gemini ---------------- */
const GK = () => { const k = Deno.env.get("GEMINI_KEY"); if (!k) throw new Error("Falta la clave de Gemini en Supabase (Funciones de borde › Secretos › GEMINI_KEY)"); return k; };
let MODELOS: string[] | null = null, MODELOS_T = 0, ULTIMO = "";
async function modelosFlash(): Promise<string[]> {
  if (MODELOS && Date.now() - MODELOS_T < 6 * 3600e3) return MODELOS;
  let ms: string[] = [];
  try {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=200", { headers: { "x-goog-api-key": GK() } });
    const d = await r.json();
    ms = (d.models || []).filter((m: any) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m: any) => String(m.name).replace("models/", "")).filter((n: string) => /^gemini-[\d.]+-flash$/.test(n));
    const ver = (n: string) => n.match(/[\d.]+/)![0].split(".").map(Number);
    ms.sort((a, b) => { const x = ver(a), y = ver(b); for (let i = 0; i < 3; i++) if ((y[i] || 0) !== (x[i] || 0)) return (y[i] || 0) - (x[i] || 0); return 0; });
  } catch { /* sin lista: se usan los de siempre */ }
  if (!ms.length) ms = ["gemini-2.5-flash"];
  MODELOS = ms; MODELOS_T = Date.now();
  return ms;
}
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function gemini(parts: unknown[], esJson: boolean, conBusqueda = false): Promise<any> {
  const inicio = Date.now();
  const modelos = (await modelosFlash()).slice(0, 3);
  const body: any = { contents: [{ parts }], generationConfig: { temperature: conBusqueda ? 0.1 : 0.4 } };
  if (esJson && !conBusqueda) body.generationConfig.responseMimeType = "application/json";
  if (conBusqueda) body.tools = [{ google_search: {} }];
  let ultimo = "";
  for (const modelo of modelos) {
    for (let intento = 0; intento < 3; intento++) {
      if (Date.now() - inicio > 130000) break;
      const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + modelo + ":generateContent", {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": GK() }, body: JSON.stringify(body),
      });
      const txt = await r.text();
      if (r.status === 200) {
        const d = JSON.parse(txt);
        const out = ((d.candidates || [])[0] || {}).content;
        const t = out && out.parts ? out.parts.filter((p: any) => p.text && !p.thought).map((p: any) => p.text).join("") : "";
        if (!t) { ultimo = "Gemini no ha devuelto texto" + (d.promptFeedback ? " (" + JSON.stringify(d.promptFeedback) + ")" : ""); break; }
        ULTIMO = modelo;
        if (!esJson) return t;
        return JSON.parse(t.replace(/^[\s\S]*?(\{|\[)/, "$1").replace(/(\}|\])[^}\]]*$/, "$1").trim());
      }
      let msg = txt; try { msg = JSON.parse(txt).error.message; } catch { /* */ }
      ultimo = "Gemini " + modelo + " (" + r.status + "): " + String(msg).slice(0, 250);
      if (r.status === 404) break;
      if (r.status === 429 && /quota|cuota|limit/i.test(msg)) break;
      if ([500, 503, 429, 504].includes(r.status)) { await dormir([3000, 8000, 15000][intento]); continue; }
      throw new Error(ultimo);
    }
  }
  if (/429/.test(ultimo)) throw new Error("Has llegado al límite gratuito de Gemini por ahora. Prueba más tarde. (" + ultimo + ")");
  if (/50[034]/.test(ultimo)) throw new Error("Gemini está saturado ahora mismo. Prueba en unos minutos. (" + ultimo + ")");
  throw new Error(ultimo || "Gemini no ha respondido");
}

/* ---------------- Datos de un enlace (como datosEnlace de Apps Script) ---------------- */
const esYoutube = (u: string) => /(youtube\.com|youtu\.be)\//i.test(u);
const idYoutube = (u: string) => { const m = String(u).match(/(?:v=|youtu\.be\/|shorts\/|live\/|embed\/)([\w-]{11})/); return m ? m[1] : ""; };
const decodificar = (s: string) => String(s || "").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCharCode(parseInt(n, 16)));
const duracionTexto = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? h + " h " + String(m).padStart(2, "0") + " min" : m + " min " + String(x).padStart(2, "0") + " s"; };
const iso8601 = (p: string) => { const m = String(p).match(/P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/); if (!m) return String(p); return duracionTexto((+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0)); };
/* ---------------- 🛡️ Descargas seguras ----------------
   Solo direcciones públicas http(s): nada de localhost, redes privadas ni los servicios internos de la nube.
   Cada redirección se vuelve a comprobar, hay límite de tiempo y se deja de leer al pasar del tamaño máximo. */
function ipPrivada(ip: string): boolean {
  ip = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const m = ip.match(/^(?:::ffff:)?(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (m) {
    const [a, b] = [+m[1], +m[2]];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (ip.includes(":")) return ip === "::" || ip === "::1" || /^::ffff:/.test(ip) || /^64:ff9b:/.test(ip) || /^f[cd]/.test(ip) || /^fe[89ab]/.test(ip);
  return false;
}
async function comprobarUrl(u: string): Promise<URL> {
  let url: URL;
  try { url = new URL(u); } catch { throw new Error("La dirección no es válida"); }
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Solo se admiten direcciones http o https");
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || host === "localhost" || /\.(localhost|local|internal|lan|home|intranet)$/.test(host) || host === "metadata.google.internal" || ipPrivada(host))
    throw new Error("Esa dirección no es pública");
  if (!/^[\d.]+$/.test(host) && !host.includes(":")) {
    try {   // también lo que hay detrás del nombre
      const ips = ([] as string[]).concat(await Deno.resolveDns(host, "A").catch(() => []), await Deno.resolveDns(host, "AAAA").catch(() => []));
      if (ips.some(ipPrivada)) throw new Error("Esa dirección no es pública");
    } catch (e) { if (/no es pública/.test(String((e as Error).message))) throw e; }
  }
  return url;
}
async function pedirSeguro(u: string, headers: Record<string, string> = {}, segundos = 15): Promise<Response> {
  let actual = u;
  for (let i = 0; i < 6; i++) {
    const url = await comprobarUrl(actual);
    const r = await fetch(url, { headers, redirect: "manual", signal: AbortSignal.timeout(segundos * 1000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { await r.body?.cancel(); actual = new URL(r.headers.get("location")!, url).toString(); continue; }
    return r;
  }
  throw new Error("Demasiadas redirecciones");
}
async function leerHasta(r: Response, max: number): Promise<Uint8Array> {
  const largo = Number(r.headers.get("content-length") || 0);
  if (largo > max) { await r.body?.cancel(); throw new Error("Demasiado grande"); }
  if (!r.body) return new Uint8Array();
  const lector = r.body.getReader(), trozos: Uint8Array[] = []; let n = 0;
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    n += value.length;
    if (n > max) { await lector.cancel(); throw new Error("Demasiado grande"); }
    trozos.push(value);
  }
  const out = new Uint8Array(n); let p = 0; for (const t of trozos) { out.set(t, p); p += t.length; }
  return out;
}
const textoHasta = async (r: Response, max: number) => new TextDecoder().decode(await leerHasta(r, max));
const MAX_HTML = 3 * 1024 * 1024, MAX_IMG = 15 * 1024 * 1024;
const TIPOS_IMG: Record<string, string> = { "image/jpeg": "jpg", "image/jpg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif" };

const UA = { "User-Agent":"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", "Accept-Language": "es-ES,es;q=0.9", "Cookie": "CONSENT=YES+cb; SOCS=CAI" };

/* ---------------- 📺 API oficial de YouTube (YouTube Data API v3) ----------------
   Clave: YOUTUBE_KEY (secreto en Supabase); si no está, se prueba con GEMINI_KEY (sirve si en ese proyecto de Google
   está activada la «YouTube Data API v3»). Rápida, exacta y sin gastar Gemini. */
async function youtubeApi(url: string, d: any, diag: string[]): Promise<string[] | null> {
  const clave = Deno.env.get("YOUTUBE_KEY") || Deno.env.get("GEMINI_KEY");
  if (!clave) { diag.push("API de YouTube: falta la clave (secreto YOUTUBE_KEY en Supabase)"); return null; }
  // Las claves nuevas de Gemini («AQ.…») no valen para YouTube: hace falta una clave normal («AIza…») en YOUTUBE_KEY
  if (!/^AIza/.test(clave)) { diag.push("API de YouTube: la clave no es de tipo «AIza…» (las de Gemini «AQ.…» no sirven): crea una clave de API en Google Cloud y guárdala en Supabase como secreto YOUTUBE_KEY"); return null; }
  const vid = idYoutube(url);
  const hm = url.match(/youtube\.com\/(@[^\/?#]+)/i), cm = url.match(/\/channel\/(UC[\w-]+)/i);
  let api = "";
  if (vid) api = "videos?part=snippet,contentDetails&id=" + vid;
  else if (hm) api = "channels?part=snippet&forHandle=" + encodeURIComponent(decodeURIComponent(hm[1]));
  else if (cm) api = "channels?part=snippet&id=" + cm[1];
  else return null;
  try {
    const r = await fetch("https://www.googleapis.com/youtube/v3/" + api + "&hl=es", { headers: { "x-goog-api-key": clave }, signal: AbortSignal.timeout(10000) });
    const txt = await r.text();
    if (r.status !== 200) {
      let msg = txt; try { msg = JSON.parse(txt).error.message; } catch { /* */ }
      diag.push("API de YouTube (" + r.status + "): " + String(msg).slice(0, 160) + (r.status === 403 || r.status === 401 ? " · Activa la «YouTube Data API v3» para esa clave o pon el secreto YOUTUBE_KEY" : ""));
      return null;
    }
    const it = (JSON.parse(txt).items || [])[0];
    if (!it) { diag.push("API de YouTube: " + (vid ? "vídeo" : "canal") + " no encontrado (¿privado o borrado?)"); return null; }
    const s = it.snippet || {}, th = s.thumbnails || {};
    if (vid) {
      d.titulo = s.title || ""; d.canal = s.channelTitle || ""; d.fecha = String(s.publishedAt || "").slice(0, 10);
      d.descripcion = s.description || ""; d.duracion = it.contentDetails ? iso8601(it.contentDetails.duration) : "";
      d.miniatura = ((th.maxres || th.high || th.medium || th.default) || {}).url || "";
    } else {
      d.titulo = s.title || ""; d.canal = s.title || ""; d.descripcion = s.description || "";
      d.miniatura = ((th.high || th.medium || th.default) || {}).url || "";
    }
    return d.titulo ? (s.tags || []) : null;
  } catch (e) { diag.push("API de YouTube: " + String((e as Error).message || e).slice(0, 160)); return null; }
}
/* Tema sin IA: el del canal si ya lo tienes guardado con tema; si no, uno de tus temas cuyo nombre salga en el título o las etiquetas */
function temaSinIA(canal: string, texto: string, temas: string[], canales: { nombre: string; tema: string }[]): string {
  const norm = (x: string) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const c = norm(canal);
  const ch = c ? canales.find((x) => norm(x.nombre) === c && String(x.tema || "").trim()) : null;
  if (ch) return String(ch.tema).trim();
  const t = " " + norm(texto).replace(/[^a-z0-9ñ]+/g, " ") + " ";
  return temas.map((n) => String(n || "").trim()).filter((n) => n.length > 2)
    .find((n) => t.indexOf(" " + norm(n).replace(/[^a-z0-9ñ]+/g, " ").trim() + " ") >= 0) || "";
}

async function datosEnlace(url: string, coleccion: string, temas: string[], generos: string[], tieneClave: boolean, canales: { nombre: string; tema: string }[] = []) {
  url = String(url || "").trim();
  if (!/^https?:/i.test(url)) url = "https://" + url;
  const d: any = { url, titulo: "", canal: "", fecha: "", duracion: "", descripcion: "", miniatura: "", invitado: "", numero: "", tema: "" };
  const diag: string[] = [];
  const pedir = async (u: string, headers?: Record<string, string>) => {
    try {
      const r = await pedirSeguro(u, headers || {});
      if (r.status !== 200) { await r.body?.cancel(); diag.push(u.split("?")[0].replace(/^https?:..(www\.)?/, "") + " → " + r.status); return ""; }
      return await textoHasta(r, MAX_HTML);
    } catch (e) { diag.push(u.split("?")[0].replace(/^https?:..(www\.)?/, "") + " → " + String((e as Error).message || e).slice(0, 120)); return ""; }
  };
  let etiquetas: string[] | null = null;   // no es null si la API de YouTube ha dado los datos (entonces no hace falta Gemini)
  if (esYoutube(url)) etiquetas = await youtubeApi(url, d, diag);
  if (esYoutube(url) && !d.titulo) {
    let t = await pedir("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent(url));
    if (!t) t = await pedir("https://noembed.com/embed?url=" + encodeURIComponent(url));
    try { if (t) { const o = JSON.parse(t); if (!o.error) { d.titulo = o.title || ""; d.canal = o.author_name || ""; d.miniatura = o.thumbnail_url || ""; } } } catch { /* */ }
  }
  if (/open\.spotify\.com\//i.test(url)) {
    const t = await pedir("https://open.spotify.com/oembed?url=" + encodeURIComponent(url));
    try { if (t) { const o = JSON.parse(t); d.titulo = o.title || ""; d.miniatura = o.thumbnail_url || ""; } } catch { /* */ }
  }
  let html = "";
  if (!esYoutube(url) || !d.fecha || !d.duracion) html = await pedir(url, UA);
  if (html) {
    const meta = (n: string) => { const m = html.match(new RegExp("<meta[^>]+(?:property|name|itemprop)=[\"']" + n + "[\"'][^>]*content=[\"']([^\"']*)[\"']", "i")) || html.match(new RegExp("<meta[^>]+content=[\"']([^\"']*)[\"'][^>]*(?:property|name|itemprop)=[\"']" + n + "[\"']", "i")); return m ? decodificar(m[1]) : ""; };
    if (esYoutube(url)) {
      const ls = html.match(/"lengthSeconds":"(\d+)"/); if (ls && !d.duracion) d.duracion = duracionTexto(Number(ls[1]));
      const fp = html.match(/"(?:publishDate|uploadDate)":"(\d{4}-\d{2}-\d{2})/) || [null, meta("datePublished").slice(0, 10)];
      d.fecha = d.fecha || fp[1] || "";
      const sd = html.match(/"shortDescription":"((?:[^"\\]|\\.)*)"/);
      if (sd && !d.descripcion) { try { d.descripcion = JSON.parse('"' + sd[1] + '"'); } catch { /* */ } }
      if (!d.titulo) d.titulo = meta("og:title") || meta("title");
      if (!d.canal) { const c = html.match(/"ownerChannelName":"((?:[^"\\]|\\.)*)"/); if (c) d.canal = JSON.parse('"' + c[1] + '"'); }
      if (!d.miniatura) { const vid = idYoutube(url); if (vid) d.miniatura = "https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg"; }
      if (!etiquetas && d.titulo) {   // sin la API: las etiquetas del propio vídeo, para elegir tema sin Gemini
        const kw = html.match(/"keywords":\[((?:"(?:[^"\\]|\\.)*",?)*)\]/);
        try { etiquetas = kw ? JSON.parse("[" + kw[1].replace(/,$/, "") + "]") : []; } catch { etiquetas = []; }
      }
    } else {
      const lds = html.match(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi) || [];
      lds.forEach((b) => {
        try {
          const j = JSON.parse(b.replace(/<script[^>]*>|<\/script>/gi, ""));
          ([] as any[]).concat(j["@graph"] || j).forEach((x: any) => {
            if (!x || typeof x !== "object") return;
            const tipo = String(x["@type"] || "");
            if (!/Episode|VideoObject|AudioObject|CreativeWork|Article|PodcastEpisode/i.test(tipo) && !x.datePublished) return;
            d.titulo = d.titulo || x.name || x.headline || "";
            d.fecha = d.fecha || String(x.datePublished || x.uploadDate || "").slice(0, 10);
            if (!d.duracion && (x.duration || x.timeRequired)) d.duracion = iso8601(x.duration || x.timeRequired);
            d.descripcion = d.descripcion || x.description || "";
            const serie = x.partOfSeries || x.isPartOf || x.author || x.publisher;
            if (!d.canal && serie) d.canal = ([] as any[]).concat(serie)[0].name || "";
            if (!d.numero && x.episodeNumber) d.numero = x.episodeNumber;
            if (!d.miniatura && x.image) d.miniatura = typeof x.image === "string" ? x.image : (([] as any[]).concat(x.image)[0].url || "");
          });
        } catch { /* */ }
      });
      d.titulo = d.titulo || meta("og:title") || meta("twitter:title");
      d.descripcion = d.descripcion || meta("og:description") || meta("description");
      d.miniatura = d.miniatura || meta("og:image");
      d.fecha = d.fecha || (meta("music:release_date") || meta("article:published_time") || meta("og:release_date")).slice(0, 10);
      if (!d.duracion) { const s = Number(meta("music:duration") || 0); if (s) d.duracion = duracionTexto(s); }
      if (!d.canal) d.canal = meta("og:site_name");
    }
  }
  if (!d.titulo && tieneClave) {
    try {
      const t = await gemini([{ text: "Busca en Google esta página y dame sus datos: " + url + '\nDevuelve SOLO un JSON {"titulo":"","canal":"","fecha":"AAAA-MM-DD","duracion":"","descripcion":"resumen de 2 líneas","invitado":"","numero":""}. Si no encuentras un dato, déjalo vacío. No inventes.' }], true, true);
      ["titulo", "canal", "fecha", "duracion", "descripcion", "invitado", "numero"].forEach((k) => { if (!d[k] && t[k]) d[k] = t[k]; });
      if (d.titulo) diag.push("Datos obtenidos con Gemini (búsqueda en Google): revísalos");
    } catch (e) { diag.push("Gemini: " + String((e as Error).message || e).slice(0, 160)); }
  }
  d.diag = diag;
  d.titulo = decodificar(d.titulo); d.descripcion = String(d.descripcion || "").slice(0, 4000);
  if (coleccion === "musica") {
    if (tieneClave && d.titulo) {
      try {
        d.musica = await gemini([{ text: "Identifica este contenido musical.\nEnlace: " + url + "\nTítulo: " + d.titulo + "\nCanal / autor: " + d.canal + "\nFecha: " + d.fecha + "\nDescripción: " + String(d.descripcion).slice(0, 1500) +
          "\n\nGéneros disponibles: " + generos.join(", ") +
          '\nDevuelve SOLO JSON {"tipo":"","titulo":"","artista":"","album":"","anio":"","genero":""}.' +
          '\n"tipo": uno de Canción, Artista, Álbum, Vídeo, Playlist, Concierto (un videoclip o actuación en YouTube es "Vídeo"; un concierto entero, "Concierto").' +
          '\n"titulo": solo el nombre de la canción, disco, playlist o concierto, sin el artista ni coletillas como (Official Video), (Lyrics), Remastered…; si es un artista, su nombre.' +
          '\n"artista": intérprete principal (sin "- Topic" ni "VEVO"). "album": disco si lo sabes de verdad. "anio": año de publicación original (4 cifras) si lo sabes.' +
          '\n"genero": uno de los disponibles si encaja; si no, propón uno corto en español. Si no estás seguro de un dato, déjalo vacío. No inventes.' }], true) || {};
      } catch (e) { d.avisoIA = String((e as Error).message || e); }
    }
    return d;
  }
  if (esYoutube(url) && d.titulo && !etiquetas) etiquetas = [];   // YouTube: aunque falle la página, el tema sin Gemini
  if (etiquetas) {   // 📺 vídeo de YouTube con sus datos: el tema, sin Gemini (más rápido)
    d.tema = temaSinIA(d.canal, [d.titulo].concat(etiquetas).join(" "), temas, canales);
    d.fuenteDatos = "youtube";
    return d;
  }
  if (tieneClave && d.titulo) {
    try {
      const r = await gemini([{ text: "Clasifica este " + (coleccion === "podcasts" ? "episodio de podcast" : "vídeo") + ".\nTítulo: " + d.titulo + "\nCanal: " + d.canal + "\nDescripción: " + d.descripcion.slice(0, 1500) +
        "\n\nTemas disponibles: " + temas.join(", ") + '\nDevuelve SOLO JSON {"tema": "...", "invitado": "..."}. "tema": uno de los disponibles si encaja; si ninguno encaja, propón uno nuevo corto en español. "invitado": nombre del invitado o entrevistado si lo hay, si no "".' }], true);
      d.tema = r.tema || ""; if (!d.invitado) d.invitado = r.invitado || "";
    } catch (e) { d.avisoIA = String((e as Error).message || e); }
  }
  return d;
}

/* ---------------- Traer una imagen de un enlace y guardarla en el cajón público ---------------- */
async function imagenDeUrl(u: string, bib = false): Promise<string> {
  u = String(u || "").trim(); if (!/^https?:/i.test(u)) u = "https://" + u;
  const yt = idYoutube(u); if (yt && esYoutube(u)) u = "https://img.youtube.com/vi/" + yt + "/hqdefault.jpg";
  const cab = { "User-Agent": UA["User-Agent"] };
  const tipo = (r: Response) => (r.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  let r = await pedirSeguro(u, cab);
  if (r.status !== 200) { await r.body?.cancel(); throw new Error("No he podido abrir esa dirección (" + r.status + ")"); }
  let ct = tipo(r);
  if (!/^image\//.test(ct)) {
    const html = await textoHasta(r, MAX_HTML).catch(() => "");
    const m = html.match(/<meta[^>]+(?:property|name)=["'](?:og:image|twitter:image)["'][^>]*content=["']([^"']+)["']/i) ||
      html.match(/<meta[^>]+content=["']([^"']+)["'][^>]*(?:property|name)=["'](?:og:image|twitter:image)["']/i);
    if (!m) throw new Error("No he encontrado ninguna imagen en esa página");
    r = await pedirSeguro(new URL(decodificar(m[1]), u).toString(), cab);
    ct = tipo(r);
    if (r.status !== 200 || !/^image\//.test(ct)) { await r.body?.cancel(); throw new Error("No he podido descargar la imagen de esa página"); }
  }
  // Solo fotos normales: un SVG puede llevar código dentro y se serviría desde nuestro cajón público
  const ext = TIPOS_IMG[ct];
  if (!ext) { await r.body?.cancel(); throw new Error("Ese tipo de imagen no se admite (" + ct + "): usa JPG, PNG, WebP, GIF o AVIF"); }
  const bytes = await leerHasta(r, MAX_IMG).catch(() => { throw new Error("La imagen es demasiado grande (máximo 15 MB)"); });
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const ruta = (bib ? "bib/" : "web/") + Date.now().toString(36) + "-" + crypto.randomUUID().slice(0, 8) + "." + ext;
  const up = await sb.storage.from("conocimientos-img").upload(ruta, bytes, { contentType: ct === "image/jpg" ? "image/jpeg" : ct, upsert: false });
  if (up.error) throw new Error("No se ha podido guardar la imagen: " + up.error.message);
  return sb.storage.from("conocimientos-img").getPublicUrl(ruta).data.publicUrl;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const q = await quien(req);
  if (!q) return json({ error: "Sin permiso" }, 403);
  try {
    const b = await req.json();
    // la familia solo puede traer imágenes (portadas de la Biblioteca); lo demás, solo el dueño
    if (q !== "Juan Diego" && b.accion !== "imagen") return json({ error: "Sin permiso" }, 403);
    const tieneClave = !!Deno.env.get("GEMINI_KEY");
    switch (b.accion) {
      case "gemini": { const r = await gemini(b.parts || [], !!b.json, !!b.busqueda); return json({ resultado: r, modelo: ULTIMO }); }
      case "enlace": return json({ resultado: await datosEnlace(b.url, b.coleccion || "", b.temas || [], b.generos || [], tieneClave, b.canales || []) });
      case "imagen": return json({ resultado: await imagenDeUrl(b.url, !!b.bib) });
      case "probar": { const ms = await modelosFlash(); const t = await gemini([{ text: 'Di "hola" y nada más.' }], false); return json({ resultado: { modelo: ULTIMO || ms[0], respuesta: t, tieneClave } }); }
      case "estado": return json({ resultado: { tieneClave } });
      // Para los resúmenes largos (vídeos) la página llama a Gemini directamente (aquí hay un límite de 150 s):
      // solo a ti (el dueño), te da la clave y los modelos a probar.
      case "acceso_gemini": return json({ resultado: { clave: GK(), modelos: (await modelosFlash()).slice(0, 3) } });
      default: return json({ error: "Acción desconocida" }, 400);
    }
  } catch (e) {
    return json({ error: String((e as Error).message || e) });
  }
});
