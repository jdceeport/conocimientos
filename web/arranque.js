// ===================== 🔐 Nivel 2: entrar con Google y hablar directamente con Supabase =====================
var SB_URL = 'https://dpfmkwdoyoqyiiuvbubk.supabase.co';
var SB_KEY = 'sb_publishable_PXryF7wUWI9ppgXf6J8GCA_9AecWnkW';   // clave pública: está pensada para ir en la web (los datos los protege Supabase)
var SBC = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'kb-auth' } });
window.APP_URL = location.origin + location.pathname.replace(/index\.html$/, '') + 'biblioteca/';   // la web de la Biblioteca (?app=bib&libro=… abre un libro)
var ICONO_G = '<svg viewBox="0 0 48 48"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
function $e(id) { return document.getElementById(id); }
function escE(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pantallaEntrar() {
  var e = $e('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">🧠</div><h1>Conocimientos</h1><p>Entra con tu cuenta de Google.</p>' +
    '<button class="google" id="bG">' + ICONO_G + 'Entrar con Google</button>';
  $e('bG').onclick = function () {
    try { var q = new URLSearchParams(location.search); if (q.get('adj')) localStorage.setItem('kb_adj', q.get('adj')); if (q.get('q')) localStorage.setItem('kb_q', q.get('q')); } catch (x) {}
    SBC.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
  };
}
function pantallaSinAcceso(email) {
  var e = $e('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">🔒</div><h1>Sin acceso</h1><p>La cuenta <b>' + escE(email) + '</b> no puede entrar en Conocimientos.</p>' +
    '<button class="sec" id="bS">Entrar con otra cuenta</button>';
  $e('bS').onclick = salirWeb;
}
function salirWeb() { SBC.auth.signOut().then(function () { location.href = location.origin + location.pathname; }); }

/* 📎 ?adj=ruta : abre un adjunto guardado en Supabase Storage (con un enlace temporal) */
function abrirAdjuntoWeb(ruta) {
  var e = $e('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">📎</div><h1>Abriendo el archivo…</h1>';
  SBC.storage.from('adjuntos').createSignedUrl(ruta, 600).then(function (r) {
    if (r.error || !r.data) { e.innerHTML = '<div style="font-size:54px">⚠️</div><h1>No se ha podido abrir</h1><p>' + escE(r.error ? r.error.message : '') + '</p>'; return; }
    location.replace(r.data.signedUrl);
  });
}

/* google.script.url de Apps Script → la dirección de la página */
var google = { script: { url: { getLocation: function (cb) {
  var p = {}; new URLSearchParams(location.search).forEach(function (v, k) { p[k] = v; });
  try { var g = localStorage.getItem('kb_q'); if (g) { localStorage.removeItem('kb_q'); if (!p.q) p.q = g; } } catch (e) {}
  cb({ parameter: p });
} } } };

/* Algo ha cambiado fuera (Claude, Cooking, la app de Apps Script…): se vuelve a pintar */
var REF_T = null;
function refrescoDeFuera() {
  clearTimeout(REF_T);
  var m = document.getElementById('modal');
  if (m && m.innerHTML.trim()) { REF_T = setTimeout(refrescoDeFuera, 2000); return; }   // no molestar si estás editando
  if (typeof recargar === 'function') recargar();
}

function arrancarWeb() {
  var clave = false; try { clave = localStorage.getItem('kb_tiene_clave') !== '0'; } catch (e) {}
  SERVIDOR.iniciar({ url: SB_URL, key: SB_KEY, appUrl: location.origin + location.pathname, tieneClave: clave }, SBC, refrescoDeFuera);
  SBC.auth.getSession().then(function (r) {
    var s = r.data && r.data.session;
    if (!s) { pantallaEntrar(); return; }
    SBC.rpc('mt_soy_yo').then(function (x) {
      if (x.error || x.data !== true) { pantallaSinAcceso(s.user && s.user.email); return; }
      var adj = new URLSearchParams(location.search).get('adj');
      try { if (!adj) { adj = localStorage.getItem('kb_adj'); localStorage.removeItem('kb_adj'); } } catch (e) {}
      if (adj) { abrirAdjuntoWeb(adj); return; }
      $e('entrada').style.display = 'none';
      if (location.search && !/[?&]q=/.test(location.search)) history.replaceState(null, '', location.pathname);
      // Se pinta ya (con lo último que se sabía de la clave de Gemini) y, a la vez, se pregunta a Supabase si hay clave:
      // la función de Supabase puede tardar unos segundos en despertar y no hace falta esperarla para enseñar tus datos.
      arrancar();
      SERVIDOR.estado().then(function (hay) {
        try { localStorage.setItem('kb_tiene_clave', hay ? '1' : '0'); } catch (e) {}
        if (typeof D !== 'undefined' && D && D.tieneClave !== hay) { D.tieneClave = hay; if (typeof render === 'function') render(); }
      });
    });
  });
  SBC.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') pantallaEntrar(); });
  var oculta = 0;   // si la página ha estado un buen rato en segundo plano, la próxima vez se lee todo fresco
  document.addEventListener('visibilitychange', function () { if (document.hidden) oculta = Date.now(); else if (oculta && Date.now() - oculta > 5 * 60000) { SERVIDOR.viejo(); refrescoDeFuera(); } });
}
