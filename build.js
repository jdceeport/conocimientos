// Construye la página de Conocimientos (nivel 2) y la de la Biblioteca a partir del código de Apps Script
// (repo conocimientos-biblioteca). Uso:  node build.js <carpeta del repo conocimientos-biblioteca>
// La primera vez: npm install (trae «acorn», que sirve para leer el JavaScript y ordenar servidor.js).
const fs = require('fs'), path = require('path'), crypto = require('crypto');
let acorn; try { acorn = require('acorn'); } catch (e) { console.error('Falta «acorn»: ejecuta  npm install  en esta carpeta'); process.exit(1); }
const B = __dirname;
const SRC = path.resolve(process.argv[2] || path.join(B, '..', 'conocimientos-biblioteca'));
const leer = (p) => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const escribir = (p, t) => fs.writeFileSync(p, t, 'utf8');
const md5 = (t) => crypto.createHash('md5').update(t, 'utf8').digest('hex').slice(0, 8);
function fallo(m) { console.error(m); process.exit(1); }
function rep(s, a, b, n = 1) {
  const c = s.split(a).length - 1;
  if (c !== n) fallo('No encuentro (' + c + ' veces): ' + JSON.stringify(a.slice(0, 90)));
  return s.split(a).join(b);
}
const src = leer(path.join(SRC, 'Index.html'));
const code = leer(path.join(SRC, 'Code.gs'));
const bd = leer(path.join(SRC, 'BaseDatos.gs')) + '\n' + leer(path.join(SRC, 'Biblioteca.gs'));
const ini = leer(path.join(B, 'web/servidor_ini.js'));
const fin = leer(path.join(B, 'web/servidor_fin.js'));
const arr = leer(path.join(B, 'web/arranque.js'));

/* servidor.js = el código de Apps Script + lo propio de la web. Algunas funciones de Apps Script tienen en
   web/servidor_fin.js su versión para la web, que es la que vale. Aquí se quitan las versiones de Apps Script
   que quedan tapadas, para que en servidor.js cada función esté una sola vez. Si aparece una función repetida
   que NO sea «la web sustituye a Apps Script», la construcción se para: sería un error. */
function ordenarServidor(partes) {
  const texto = partes.map(p => p.t).join('\n');
  let ini = 0; const lim = partes.map(p => { const a = ini; ini += p.t.length + 1; return { n: p.n, a: a, b: ini }; });
  const parteDe = pos => lim.find(l => pos >= l.a && pos < l.b).n;
  const ast = acorn.parse(texto, { ecmaVersion: 'latest', sourceType: 'script' });
  const iife = ast.body.find(s => s.type === 'VariableDeclaration' && s.declarations[0].id.name === 'SERVIDOR');
  if (!iife) fallo('No encuentro «var SERVIDOR = (function () {…})()»');
  let f = iife.declarations[0].init; if (f.type === 'CallExpression') f = f.callee;
  const decl = {};
  f.body.body.forEach(s => { if (s.type === 'FunctionDeclaration') (decl[s.id.name] = decl[s.id.name] || []).push({ ini: s.start, fin: s.end, parte: parteDe(s.start) }); });
  const quitar = [], sustituidas = [];
  Object.keys(decl).forEach(n => {
    const L = decl[n]; if (L.length < 2) return;
    const ultima = L[L.length - 1];
    if (ultima.parte !== 'web' || L.slice(0, -1).some(x => x.parte === 'web'))
      fallo('Función repetida que no es una versión web: ' + n + ' (' + L.map(x => x.parte).join(', ') + ')');
    L.slice(0, -1).forEach(x => quitar.push(Object.assign({ nombre: n }, x)));
    sustituidas.push(n);
  });
  quitar.sort((a, b) => b.ini - a.ini);
  let out = texto;
  quitar.forEach(x => { out = out.slice(0, x.ini) + '/* ' + x.nombre + ': su versión para la web está en web/servidor_fin.js */' + out.slice(x.fin); });
  acorn.parse(out, { ecmaVersion: 'latest', sourceType: 'script' });   // sigue siendo JavaScript válido
  console.log('servidor.js: ' + sustituidas.length + ' funciones de Apps Script sustituidas por su versión web');
  return out;
}
const servidor = ordenarServidor([{ n: 'ini', t: ini }, { n: 'Code.gs', t: code }, { n: 'BaseDatos/Biblioteca', t: bd }, { n: 'web', t: fin }]);

// La «versión» de la página: cambia solo si cambia algo de lo que se publica
const BUILD = String(parseInt(md5(src + servidor + arr + leer(path.join(SRC, 'BibIndex.html'))
  + ['BibApp1', 'BibApp2', 'BibApp3', 'BibFotos'].map(n => leer(path.join(SRC, n + '.html'))).join('')
  + leer(path.join(B, 'web/arranque_bib.js')) + leer(path.join(B, 'web/completar_bib.js'))
  + fs.readFileSync(__filename, 'utf8')), 16));
function autoActualiza(html, rutaVersion) {
  // GitHub guarda la página en caché unos minutos: si hay una versión más nueva, se recarga sola (una vez).
  // Para saberlo lee version.json (unos bytes) en vez de volver a descargar la página entera.
  const js = '<script>/*build:' + BUILD + '*/(function(){try{var B="' + BUILD + '";'
    + 'fetch("' + rutaVersion + '?t="+Date.now(),{cache:"no-store"}).then(function(r){return r.json()}).then(function(j){'
    + 'var m=j&&String(j.build);if(m&&m!==B&&sessionStorage.getItem("kb_rec")!==m){sessionStorage.setItem("kb_rec",m);location.reload()}'
    + '}).catch(function(){})}catch(e){}})();</script>';
  return html.replace('<head>', '<head>\n' + js);
}

let h = src;
h = rep(h, '</head>', `<meta name="theme-color" content="#0F766E">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="icon.svg">
<link rel="manifest" href="manifest.json">
<style>
.entrada{position:fixed;inset:0;z-index:200;background:#F6F7FB;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.entrada h1{margin:0;font-size:24px}.entrada p{margin:0;color:#6B7385;max-width:340px;line-height:1.5}
.entrada .google{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #E4E7EE;border-radius:12px;padding:12px 20px;font-weight:600;font-size:15px;box-shadow:0 2px 8px #0001;cursor:pointer}
.entrada .google svg{width:20px;height:20px}
.entrada .sec{background:none;border:1px solid #E4E7EE;border-radius:10px;padding:8px 14px;cursor:pointer}
</style>
</head>`);
if (!h.includes('<title>')) h = rep(h, '<meta name="theme-color"', '<title>Conocimientos</title>\n<meta name="theme-color"');
h = rep(h, '<body>', '<body>\n<div class="entrada" id="entrada"><div style="font-size:54px">🧠</div><h1>Conocimientos</h1><p>Cargando…</p></div>');
const i = h.indexOf('<script>\n/* ================= 🔑 Tu clave');
if (i < 0) fallo('no encuentro el primer script');
escribir(path.join(B, 'servidor.js'), servidor);
escribir(path.join(B, 'arranque.js'), arr);
const v = md5(servidor + arr);
// supabase-js 2.120.0 servido desde la propia web (web/supabase.js), no desde cdn.jsdelivr.net: algunos operadores
// españoles bloquean jsDelivr (p. ej. en los partidos de LaLiga) y entonces la app no abría. La huella SRI es la del
// paquete oficial; si el archivo cambia, la construcción se para.
const SRI_SUPA = 'sha384-52qrr4g2otI6DO3GY9aVkrMvpcIQmZsUFXzMF3SqV/x7cWDxfdXmNBaNj1lio1MV';
{ const bytes = fs.readFileSync(path.join(B, 'web/supabase.js'));
  if ('sha384-' + crypto.createHash('sha384').update(bytes).digest('base64') !== SRI_SUPA) fallo('web/supabase.js no es el supabase-js 2.120.0 oficial');
  fs.writeFileSync(path.join(B, 'supabase.js'), bytes); }
const supa = (ruta) => '<script src="' + ruta + 'supabase.js" integrity="' + SRI_SUPA + '"></script>';
const SUPA = supa('');
const inyec = SUPA + '\n<script src="servidor.js?v=' + v + '"></script>\n<script src="arranque.js?v=' + v + '"></script>\n';
h = h.slice(0, i) + inyec + h.slice(i);
// gsr(): en vez de google.script.run.llamar(LLAVE…), el servidor de la página
const old = /    return \(\.\.\.a\) => \{\n      let r = google\.script\.run;.*?r\.llamar\(LLAVE, k, a\);\n    \};\n/s.exec(h);
if (!old) fallo('no gsr');
h = h.slice(0, old.index) + "    return (...a) => { SERVIDOR.llamar(k, a).then(x => { if (ok) ok(x, uo); }, e => { if (ko) ko(e, uo); else console.error(e); }); };\n" + h.slice(old.index + old[0].length);
h = rep(h, 'if (LLAVE) arrancar(); else pideLlave();', 'arrancarWeb();');
h = rep(h, 'title="Volver a leer todo de la hoja"', 'title="Volver a leer todo de la base de datos"');
h = rep(h, 'Se guardan en tu Drive, en «Mis Apps › Conocimientos – adjuntos».', 'Se guardan en Supabase (privados: solo los abres tú).');
h = rep(h, ": 'Gemini ha devuelto un error.'}</p>", ": /transcripci/i.test(msg) ? esc(msg) : 'Gemini ha devuelto un error.'}</p>");
h = h.split("window.APP_URL+'?app=bib").join("window.APP_URL+'?v=" + BUILD + "&app=bib");
escribir(path.join(B, 'index.html'), autoActualiza(h, 'version.json'));
console.log('OK', h.length);

// ================= 📚 Biblioteca → biblioteca/index.html =================
let bib = leer(path.join(SRC, 'BibIndex.html'));
for (const n of ['BibApp1', 'BibApp2', 'BibApp3', 'BibFotos'])
  bib = rep(bib, "<?!= bibIncluir_('" + n + "') ?>", leer(path.join(SRC, n + '.html')));
bib = rep(bib, '<a href="<?= url ?>" class="yo cambia" id="aCon"', '<a href="../" class="yo cambia" id="aCon"');
bib = rep(bib, "window.APP_URL=<?!= JSON.stringify(url) ?>;window.ES_YO=<?!= yo ? 'true' : 'false' ?>;window.LIBRO_INI=<?!= JSON.stringify(libro) ?>;\n(function(){var k='';try{k=localStorage.getItem('conoc_llave')||''}catch(e){}window.ES_TODO=!!(window.ES_YO||k);})();\n", '');
bib = rep(bib, "<script>(function(){var k='';try{k=localStorage.getItem('conoc_llave')||''}catch(e){}if(window.ES_TODO)document.getElementById('aCon').style.display='';})();</script>", '');
bib = rep(bib, "function run(fn,...args){return new Promise((ok,ko)=>google.script.run.withSuccessHandler(ok).withFailureHandler(ko)['bib_'+fn](...args))}",
  "function run(fn,...args){return SERVIDOR.llamar('bib_'+fn,args)}");
bib = rep(bib, "cargar(window.LIBRO_INI?()=>{if(porId(window.LIBRO_INI))abrir(window.LIBRO_INI,'apuntes')}:null);",
  "window.ARRANCA_BIB=()=>cargar(window.LIBRO_INI?()=>{if(porId(window.LIBRO_INI))abrir(window.LIBRO_INI,'apuntes')}:null);\narrancarWeb();");
const arrBib = leer(path.join(B, 'web/arranque_bib.js'));
escribir(path.join(B, 'arranque_bib.js'), arrBib);
const vb = md5(servidor + arrBib);
bib = rep(bib, '</head>', `<title>Mi Biblioteca</title>
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="icon.svg"><link rel="manifest" href="manifest.json">
<style>
.entrada{position:fixed;inset:0;z-index:200;background:#f6f1e9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.entrada h1{margin:0;font-size:24px;color:#2b211b}.entrada p{margin:0;color:#7a6a5d;max-width:340px;line-height:1.5}
.entrada .google{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #e6dccf;border-radius:12px;padding:12px 20px;font-weight:600;font-size:15px;box-shadow:0 2px 8px #0001;cursor:pointer}
.entrada .sec{background:none;border:1px solid #e6dccf;border-radius:10px;padding:8px 14px;cursor:pointer}
</style>
${supa('../')}
<script src="../servidor.js?v=${vb}"></script>
<script src="../arranque_bib.js?v=${vb}"></script>
</head>`);
bib = rep(bib, '<body>', '<body>\n<div class="entrada" id="entrada"><div style="font-size:54px">📚</div><h1>Mi Biblioteca</h1><p>Cargando…</p></div>');
bib = bib.split('<base target="_top">\n').join('');
// 🎨 Colores claros (como Conocimientos) en vez de los sepia de antes
const COLORES = {'#f6f1e9':'#f6f7fb','#fffdf9':'#ffffff','#2b211b':'#1c1c1e','#7a6a5d':'#6b7280','#e6dccf':'#e5e7eb','#8a4b2a':'#6d4aff',
  '#c9853f':'#f59e0b','#eee4d8':'#eef0f5','#fffaf2':'#f9fafb','#fff7ea':'#fffbeb','#f3d9c4':'#ede9ff','#d9c9b5':'#d1d5db',
  '#e3d3bf':'#e5e7eb','#d9c7b0':'#ede9ff','#b99b7c':'#c4b5fd','#f3e6d4':'#f3f4f6','#f1dcc2':'#ede9ff','#efe4d6':'#f3f4f6',
  '#fbefe2':'#f5f3ff','#fdebd3':'#f5f3ff','#fdf0dd':'#fefce8','#f7e3c4':'#ede9ff','#d6c8b6':'#d1d5db','#cdb89c':'#d1d5db',
  '#d9a066':'#fbbf24','#efd2a9':'#fde68a','#fff7e0':'#fefce8'};
bib = bib.replace(/#[0-9a-fA-F]{6}\b/g, m => COLORES[m.toLowerCase()] || m);
bib = rep(bib, '</head>', `<style>
/* cabecera clara */
header{background:#fff!important;color:var(--ink)!important;border-bottom:1px solid var(--line)}
header .tnav button{color:var(--ink)!important;opacity:.7}
header .tnav button.on{opacity:1;background:#ede9ff!important;color:var(--acc)!important}
header .sync{color:var(--soft)}
.yo{border:1px solid var(--line)!important;background:#fff!important;color:var(--ink)!important}
.fab{background:var(--acc)!important;box-shadow:0 4px 14px rgba(109,74,255,.35)!important}
</style>
</head>`);
fs.mkdirSync(path.join(B, 'biblioteca'), { recursive: true });
const comp = leer(path.join(B, 'web/completar_bib.js'));
escribir(path.join(B, 'completar_bib.js'), comp);
const vc = md5(comp);
bib = rep(bib, 'arrancarWeb();', 'arrancarWeb();\n</script>\n<script src="../completar_bib.js?v=' + vc + '"></script>\n<script>');
bib = bib.split("window.APP_URL+'?q='").join("window.APP_URL+'?v=" + BUILD + "&q='")
  .split('onclick="this.href=window.APP_URL"').join('onclick="this.href=window.APP_URL+\'?v=' + BUILD + '\'"');
escribir(path.join(B, 'biblioteca/index.html'), autoActualiza(bib, '../version.json'));
escribir(path.join(B, 'version.json'), JSON.stringify({ build: BUILD }) + '\n');
console.log('BIB OK', bib.length, 'versión', BUILD);
