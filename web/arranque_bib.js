// ===================== 📚 Mi Biblioteca (nivel 2): entrar con Google y hablar directamente con Supabase =====================
// Pueden entrar Juan Diego, Toñi, Alba y Sofía (lo decide la base de datos con mt_familia()). Cada uno ve y apunta lo suyo.
var SB_URL = 'https://dpfmkwdoyoqyiiuvbubk.supabase.co';
var SB_KEY = 'sb_publishable_PXryF7wUWI9ppgXf6J8GCA_9AecWnkW';   // clave pública: está pensada para ir en la web (los datos los protege Supabase)
var SBC = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: 'kb-auth' } });
var RAIZ = location.origin + location.pathname.replace(/biblioteca\/?(index\.html)?$/, '');   // la web de Conocimientos
window.APP_URL = RAIZ; window.ES_YO = false; window.ES_TODO = false;
window.LIBRO_INI = (new URLSearchParams(location.search).get('libro') || '').replace(/[^\w-]/g, '');
var ICONO_G = '<svg viewBox="0 0 48 48" width="20" height="20"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';
function $b(id) { return document.getElementById(id); }
function escB(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function pantallaEntrar() {
  var e = $b('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">📚</div><h1>Mi Biblioteca</h1><p>Entra con tu cuenta de Google.</p>' +
    '<button class="google" id="bG">' + ICONO_G + 'Entrar con Google</button>';
  $b('bG').onclick = function () {
    try { if (window.LIBRO_INI) localStorage.setItem('bib_libro_ini', window.LIBRO_INI); } catch (x) {}
    SBC.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
  };
}
function pantallaSinAcceso(email) {
  var e = $b('entrada'); e.style.display = '';
  e.innerHTML = '<div style="font-size:54px">🔒</div><h1>Sin acceso</h1><p>La cuenta <b>' + escB(email) + '</b> no puede entrar en la Biblioteca. Pídele a Juan Diego que la añada.</p>' +
    '<button class="sec" id="bS">Entrar con otra cuenta</button>';
  $b('bS').onclick = function () { SBC.auth.signOut().then(function () { location.href = location.origin + location.pathname; }); };
}
var REF_T = null;
function refrescoDeFuera() {   // algo ha cambiado (otro de casa, Claude…): se vuelve a leer, sin molestar si estás editando
  clearTimeout(REF_T);
  REF_T = setTimeout(function () { if (typeof cargar === 'function') cargar(); }, 600);
}
function arrancarWeb() {
  SERVIDOR.iniciar({ url: SB_URL, key: SB_KEY, appUrl: RAIZ, solo: 'B' }, SBC, refrescoDeFuera);
  SBC.auth.getSession().then(function (r) {
    var s = r.data && r.data.session;
    if (!s) { pantallaEntrar(); return; }
    SBC.rpc('mt_familia').then(function (x) {
      var nombre = x && !x.error ? x.data : null;
      if (!nombre) { pantallaSinAcceso(s.user && s.user.email); return; }
      window.ES_YO = window.ES_TODO = (nombre === 'Juan Diego');
      // Siempre entras con tu nombre (aunque en este navegador haya entrado antes otra persona).
      // La familia no puede apuntar como otro (la base de datos tampoco se lo permite); Juan Diego sí puede cambiarlo.
      if (!window.ES_YO) window.YO_FIJO = nombre;
      YO = nombre;
      try { localStorage.setItem('bib_yo', nombre); } catch (e) {}
      try { var li = localStorage.getItem('bib_libro_ini'); if (li) { localStorage.removeItem('bib_libro_ini'); if (!window.LIBRO_INI) window.LIBRO_INI = li; } } catch (e) {}
      if (window.ES_TODO) { var a = $b('aCon'); if (a) a.style.display = ''; }
      $b('entrada').style.display = 'none';
      if (location.search) history.replaceState(null, '', location.pathname);
      window.ARRANCA_BIB();
    });
  });
  SBC.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') pantallaEntrar(); });
  var oculta = 0;
  document.addEventListener('visibilitychange', function () { if (document.hidden) oculta = Date.now(); else if (oculta && Date.now() - oculta > 5 * 60000) { SERVIDOR.viejo(); refrescoDeFuera(); } });
}
var google = { script: { run: null } };
