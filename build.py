# Construye la página de Conocimientos (nivel 2) a partir del código de Apps Script (repo conocimientos-biblioteca)
import re, sys, pathlib
B = pathlib.Path(__file__).parent
SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/home/claude/conocimientos-biblioteca')
src = (SRC/'Index.html').read_text(encoding='utf-8')
code = (SRC/'Code.gs').read_text(encoding='utf-8')
bd = (SRC/'BaseDatos.gs').read_text(encoding='utf-8') + '\n' + (SRC/'Biblioteca.gs').read_text(encoding='utf-8')
ini = (B/'web/servidor_ini.js').read_text(encoding='utf-8')
fin = (B/'web/servidor_fin.js').read_text(encoding='utf-8')
arr = (B/'web/arranque.js').read_text(encoding='utf-8')
BIB = (B/'web/bib_url.txt').read_text().strip() if (B/'web/bib_url.txt').exists() else ''
arr = arr.replace('%BIB_URL%', BIB)
servidor = ini + '\n' + code + '\n' + bd + '\n' + fin

def rep(s, a, b, n=1):
    c = s.count(a)
    if c != n: sys.exit('No encuentro (%d veces): %r' % (c, a[:90]))
    return s.replace(a, b)

import time
BUILD = str(int(time.time()))
def autoActualiza(html):
    # GitHub guarda la página en caché unos minutos: si hay una versión más nueva, se recarga sola (una vez)
    js = ('<script>/*build:' + BUILD + '*/(function(){try{var B="' + BUILD + '";'
          'fetch(location.pathname,{cache:"no-cache"}).then(function(r){return r.text()}).then(function(t){'
          'var m=t.match(/\\/\\*build:(\\d+)\\*\\//);if(m&&m[1]!==B&&sessionStorage.getItem("kb_rec")!==m[1]){sessionStorage.setItem("kb_rec",m[1]);location.reload()}'
          '}).catch(function(){})}catch(e){}})();</script>')
    return html.replace('<head>', '<head>\n' + js, 1)

h = src
h = rep(h, '</head>', '''<meta name="theme-color" content="#0F766E">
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
</head>''')
if '<title>' not in h: h = rep(h, '<meta name="theme-color"', '<title>Conocimientos</title>\n<meta name="theme-color"')
h = rep(h, '<body>', '<body>\n<div class="entrada" id="entrada"><div style="font-size:54px">🧠</div><h1>Conocimientos</h1><p>Cargando…</p></div>')
# supabase-js + el «servidor» + el arranque, antes del primer script de la página
i = h.index('<script>\n/* ================= 🔑 Tu clave')
(B/'servidor.js').write_text(servidor, encoding='utf-8')
(B/'arranque.js').write_text(arr, encoding='utf-8')
import hashlib
v = hashlib.md5((servidor + arr).encode()).hexdigest()[:8]
inyec = ('<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>\n<script src="servidor.js?v=' + v + '"></script>\n<script src="arranque.js?v=' + v + '"></script>\n')
h = h[:i] + inyec + h[i:]
# gsr(): en vez de google.script.run.llamar(LLAVE…), el servidor de la página
old = re.search(r"    return \(\.\.\.a\) => \{\n      let r = google\.script\.run;.*?r\.llamar\(LLAVE, k, a\);\n    \};\n", h, re.S)
if not old: sys.exit('no gsr')
h = h[:old.start()] + "    return (...a) => { SERVIDOR.llamar(k, a).then(x => { if (ok) ok(x, uo); }, e => { if (ko) ko(e, uo); else console.error(e); }); };\n" + h[old.end():]
# arranque: primero entrar con Google
h = rep(h, "if (LLAVE) arrancar(); else pideLlave();", "arrancarWeb();")
# el botón ↻ dice «de la base de datos»
h = rep(h, 'title="Volver a leer todo de la hoja"', 'title="Volver a leer todo de la base de datos"')
h = rep(h, 'Se guardan en tu Drive, en «Mis Apps › Conocimientos – adjuntos».', 'Se guardan en Supabase (privados: solo los abres tú).')
# si el aviso es nuestro (vídeo largo → transcripción), se enseña tal cual
h = rep(h, ": 'Gemini ha devuelto un error.'}</p>", ": /transcripci/i.test(msg) ? esc(msg) : 'Gemini ha devuelto un error.'}</p>")
# los enlaces a la Biblioteca llevan la versión: así el navegador nunca abre una copia vieja guardada en caché
h = h.replace("window.APP_URL+'?app=bib", "window.APP_URL+'?v=" + BUILD + "&app=bib")
(B/'index.html').write_text(autoActualiza(h), encoding='utf-8')
print('OK', len(h))

# ================= 📚 Biblioteca → biblioteca/index.html =================
bib = (SRC/'BibIndex.html').read_text(encoding='utf-8')
for n in ['BibApp1', 'BibApp2', 'BibApp3', 'BibFotos']:
    bib = rep(bib, "<?!= bibIncluir_('" + n + "') ?>", (SRC/(n + '.html')).read_text(encoding='utf-8'))
bib = rep(bib, '<a href="<?= url ?>" class="yo cambia" id="aCon"', '<a href="../" class="yo cambia" id="aCon"')
bib = rep(bib, "window.APP_URL=<?!= JSON.stringify(url) ?>;window.ES_YO=<?!= yo ? 'true' : 'false' ?>;window.LIBRO_INI=<?!= JSON.stringify(libro) ?>;\n(function(){var k='';try{k=localStorage.getItem('conoc_llave')||''}catch(e){}window.ES_TODO=!!(window.ES_YO||k);})();\n", '')
bib = rep(bib, "<script>(function(){var k='';try{k=localStorage.getItem('conoc_llave')||''}catch(e){}if(window.ES_TODO)document.getElementById('aCon').style.display='';})();</script>", '')
bib = rep(bib, "function run(fn,...args){return new Promise((ok,ko)=>google.script.run.withSuccessHandler(ok).withFailureHandler(ko)['bib_'+fn](...args))}",
          "function run(fn,...args){return SERVIDOR.llamar('bib_'+fn,args)}")
bib = rep(bib, "cargar(window.LIBRO_INI?()=>{if(porId(window.LIBRO_INI))abrir(window.LIBRO_INI,'apuntes')}:null);",
          "window.ARRANCA_BIB=()=>cargar(window.LIBRO_INI?()=>{if(porId(window.LIBRO_INI))abrir(window.LIBRO_INI,'apuntes')}:null);\narrancarWeb();")
(B/'arranque_bib.js').write_text((B/'web/arranque_bib.js').read_text(encoding='utf-8'), encoding='utf-8')
vb = hashlib.md5((servidor + (B/'arranque_bib.js').read_text()).encode()).hexdigest()[:8]
bib = rep(bib, '</head>', '''<title>Mi Biblioteca</title>
<meta name="theme-color" content="#ffffff">
<link rel="icon" href="icon.svg"><link rel="apple-touch-icon" href="icon.svg"><link rel="manifest" href="manifest.json">
<style>
.entrada{position:fixed;inset:0;z-index:200;background:#f6f1e9;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.entrada h1{margin:0;font-size:24px;color:#2b211b}.entrada p{margin:0;color:#7a6a5d;max-width:340px;line-height:1.5}
.entrada .google{display:flex;align-items:center;gap:10px;background:#fff;border:1px solid #e6dccf;border-radius:12px;padding:12px 20px;font-weight:600;font-size:15px;box-shadow:0 2px 8px #0001;cursor:pointer}
.entrada .sec{background:none;border:1px solid #e6dccf;border-radius:10px;padding:8px 14px;cursor:pointer}
</style>
<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>
<script src="../servidor.js?v=''' + vb + '''"></script>
<script src="../arranque_bib.js?v=''' + vb + '''"></script>
</head>''')
bib = rep(bib, '<body>', '<body>\n<div class="entrada" id="entrada"><div style="font-size:54px">📚</div><h1>Mi Biblioteca</h1><p>Cargando…</p></div>')
bib = bib.replace('<base target="_top">\n', '')
# 🎨 Colores claros (como Conocimientos) en vez de los sepia de antes
COLORES = {'#f6f1e9':'#f6f7fb','#fffdf9':'#ffffff','#2b211b':'#1c1c1e','#7a6a5d':'#6b7280','#e6dccf':'#e5e7eb','#8a4b2a':'#6d4aff',
  '#c9853f':'#f59e0b','#eee4d8':'#eef0f5','#fffaf2':'#f9fafb','#fff7ea':'#fffbeb','#f3d9c4':'#ede9ff','#d9c9b5':'#d1d5db',
  '#e3d3bf':'#e5e7eb','#d9c7b0':'#ede9ff','#b99b7c':'#c4b5fd','#f3e6d4':'#f3f4f6','#f1dcc2':'#ede9ff','#efe4d6':'#f3f4f6',
  '#fbefe2':'#f5f3ff','#fdebd3':'#f5f3ff','#fdf0dd':'#fefce8','#f7e3c4':'#ede9ff','#d6c8b6':'#d1d5db','#cdb89c':'#d1d5db',
  '#d9a066':'#fbbf24','#efd2a9':'#fde68a','#fff7e0':'#fefce8'}
import re as _re
bib = _re.sub(r'#[0-9a-fA-F]{6}\b', lambda m: COLORES.get(m.group(0).lower(), m.group(0)), bib)
bib = rep(bib, '</head>', '''<style>
/* cabecera clara */
header{background:#fff!important;color:var(--ink)!important;border-bottom:1px solid var(--line)}
header .tnav button{color:var(--ink)!important;opacity:.7}
header .tnav button.on{opacity:1;background:#ede9ff!important;color:var(--acc)!important}
header .sync{color:var(--soft)}
.yo{border:1px solid var(--line)!important;background:#fff!important;color:var(--ink)!important}
.fab{background:var(--acc)!important;box-shadow:0 4px 14px rgba(109,74,255,.35)!important}
</style>
</head>''')
(B/'biblioteca').mkdir(exist_ok=True)
(B/'completar_bib.js').write_text((B/'web/completar_bib.js').read_text(encoding='utf-8'), encoding='utf-8')
vc = hashlib.md5((B/'completar_bib.js').read_bytes()).hexdigest()[:8]
bib = rep(bib, "arrancarWeb();", "arrancarWeb();\n</script>\n<script src=\"../completar_bib.js?v=" + vc + "\"></script>\n<script>")
bib = bib.replace("window.APP_URL+'?q='", "window.APP_URL+'?v=" + BUILD + "&q='").replace('onclick="this.href=window.APP_URL"', 'onclick="this.href=window.APP_URL+\'?v=' + BUILD + '\'"')
(B/'biblioteca/index.html').write_text(autoActualiza(bib), encoding='utf-8')
print('BIB OK', len(bib))
