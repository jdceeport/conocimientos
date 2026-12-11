# Construye la página de Conocimientos (nivel 2) a partir del código de Apps Script (repo conocimientos-biblioteca)
import re, sys, pathlib
B = pathlib.Path(__file__).parent
SRC = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else '/home/claude/conocimientos-biblioteca')
src = (SRC/'Index.html').read_text(encoding='utf-8')
code = (SRC/'Code.gs').read_text(encoding='utf-8')
bd = (SRC/'BaseDatos.gs').read_text(encoding='utf-8')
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
# si el aviso es nuestro (vídeo largo → transcripción), se enseña tal cual
h = rep(h, ": 'Gemini ha devuelto un error.'}</p>", ": /transcripci/i.test(msg) ? esc(msg) : 'Gemini ha devuelto un error.'}</p>")
(B/'index.html').write_text(h, encoding='utf-8')
print('OK', len(h))
