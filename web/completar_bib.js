// ===================== 🔍 Completar datos de los libros (portada, autor, ISBN, páginas, año, idioma) =====================
// Busca en Open Library y en Google Books directamente desde la página, te enseña lo que encuentra
// y solo guarda lo que marques. Nunca cambia un dato que ya tenga el libro: solo rellena lo que falta.
(function () {
  var CAMPOS = [['portada', '🖼️ Portada'], ['autor', '✍️ Autor'], ['isbn', '🔢 ISBN'], ['paginas', '📄 Páginas'], ['anio', '📅 Año'], ['idioma', '🌐 Idioma']];
  var IDI = { spa: 'Español', eng: 'Inglés', fre: 'Francés', ita: 'Italiano', por: 'Portugués', cat: 'Catalán', ger: 'Alemán' };
  var LOTE = 20;
  var C = { campo: '', cola: [], props: [], hechos: 0, parar: false, buscando: false };
  var e$ = function (id) { return document.getElementById(id); };
  var vacio = function (v) { return v === undefined || v === null || String(v).trim() === ''; };
  var nt = function (s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(); };
  var sinArt = function (s) { return nt(s).replace(/^(el|la|los|las|un|una|the|a)\s+/, ''); };
  function parecido(a, b) {   // 0..1: cuántas palabras del título coinciden
    var x = sinArt(a).split(' ').filter(function (w) { return w.length > 2; }), y = sinArt(b).split(' ').filter(function (w) { return w.length > 2; });
    if (!x.length || !y.length) return sinArt(a) === sinArt(b) ? 1 : 0;
    var comunes = x.filter(function (w) { return y.indexOf(w) >= 0; }).length;
    return comunes / Math.max(x.length, Math.min(y.length, x.length + 2));
  }
  function autorCuadra(libro, encontrado) {
    if (vacio(libro.autor) || vacio(encontrado)) return true;
    var a = nt(libro.autor).split(' ').filter(function (w) { return w.length > 2; });
    var b = nt(encontrado);
    return a.some(function (w) { return b.indexOf(w) >= 0; });
  }
  var NO_ENC = {};
  try { NO_ENC = JSON.parse(localStorage.getItem('bib_cmp_no') || '{}'); } catch (e) {}
  function guardaNoEnc() { try { localStorage.setItem('bib_cmp_no', JSON.stringify(NO_ENC)); } catch (e) {} }

  function falta(l) { return CAMPOS.filter(function (c) { return vacio(l[c[0]]); }).map(function (c) { return c[0]; }); }
  function candidatos() {
    return LIBROS.filter(function (l) {
      if (NO_ENC[l.id]) return false;
      var f = falta(l);
      return C.campo ? f.indexOf(C.campo) >= 0 : f.length > 0;
    });
  }

  /* ---------- buscar un libro ---------- */
  function buscarOL(l) {
    var isbn = String(l.isbn || '').replace(/[^0-9Xx]/g, '');
    var q = isbn.length >= 10 ? 'isbn=' + isbn : 'title=' + encodeURIComponent(l.titulo) + (vacio(l.autor) ? '' : '&author=' + encodeURIComponent(String(l.autor).split(/[,;/]/)[0]));
    return fetch('https://openlibrary.org/search.json?' + q + '&fields=title,author_name,first_publish_year,number_of_pages_median,isbn,cover_i,language&limit=5')
      .then(function (r) { if (r.status === 404) return { docs: [] }; if (!r.ok) throw new Error("Open Library " + r.status); return r.json(); })
      .then(function (j) {
        return (j.docs || []).map(function (d) {
          var lang = d.language || [];
          return { fuente: 'Open Library', titulo: d.title, autor: (d.author_name || []).slice(0, 2).join(', '), anio: d.first_publish_year || '',
            paginas: d.number_of_pages_median || '', isbn: (d.isbn || []).find(function (x) { return x.length === 13; }) || (d.isbn || [])[0] || '',
            idioma: lang.indexOf('spa') >= 0 ? 'Español' : (lang.length === 1 ? (IDI[lang[0]] || '') : ''),
            portada: d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : '' };
        });
      });
  }
  function buscarGB(l) {
    var isbn = String(l.isbn || '').replace(/[^0-9Xx]/g, '');
    var q = isbn.length >= 10 ? 'isbn:' + isbn : 'intitle:' + l.titulo + (vacio(l.autor) ? '' : ' inauthor:' + String(l.autor).split(/[,;/]/)[0]);
    return fetch('https://www.googleapis.com/books/v1/volumes?maxResults=5&q=' + encodeURIComponent(q))
      .then(function (r) { if (r.status === 404) return { items: [] }; if (!r.ok) throw new Error("Google Books " + r.status); return r.json(); })
      .then(function (j) {
        return (j.items || []).map(function (it) {
          var v = it.volumeInfo || {}, ids = v.industryIdentifiers || [];
          var i13 = ids.find(function (x) { return x.type === 'ISBN_13'; }) || ids.find(function (x) { return x.type === 'ISBN_10'; });
          var img = (v.imageLinks || {}).thumbnail || (v.imageLinks || {}).smallThumbnail || '';
          return { fuente: 'Google Books', titulo: v.title + (v.subtitle ? '. ' + v.subtitle : ''), autor: (v.authors || []).slice(0, 2).join(', '),
            anio: String(v.publishedDate || '').slice(0, 4), paginas: v.pageCount || '', isbn: i13 ? i13.identifier : '',
            idioma: ({ es: 'Español', en: 'Inglés', fr: 'Francés', it: 'Italiano', pt: 'Portugués', ca: 'Catalán', de: 'Alemán' })[v.language] || '',
            portada: img ? img.replace(/^http:/, 'https:').replace('&edge=curl', '') : '' };
        });
      });
  }
  function mejor(l, lista) {
    var top = null;
    lista.forEach(function (b) {
      var p = parecido(l.titulo, b.titulo) + (autorCuadra(l, b.autor) ? 0.2 : -0.5) + (b.portada ? 0.05 : 0);
      if (!top || p > top.p) top = { p: p, b: b };
    });
    return top;
  }
  function buscarUno(l) {
    var quiere = C.campo ? [C.campo] : falta(l);
    // Si una de las dos fuentes falla (sin conexión, límite de Google…) se usa la otra; si fallan las dos, el libro NO se
    // apunta como «no encontrado»: se vuelve a intentar la próxima vez.
    var fallos = 0;
    return buscarOL(l).then(null, function () { fallos++; return []; }).then(function (ol) {
      var t = mejor(l, ol);
      var huecos = t ? quiere.filter(function (k) { return vacio(t.b[k]); }) : quiere;
      if (t && t.p >= 0.75 && !huecos.length) return t;
      return buscarGB(l).then(null, function () { fallos++; return []; }).then(function (gb) {
        if (fallos === 2) throw new Error("sin conexión");
        var g = mejor(l, gb);
        if (!t) return g;
        if (!g) return t;
        // lo mejor de cada uno: lo que no traiga uno, del otro (si los dos se parecen)
        var base = g.p > t.p ? g : t, otro = base === g ? t : g;
        if (otro.p >= 0.6) quiere.forEach(function (k) { if (vacio(base.b[k]) && !vacio(otro.b[k])) { base.b[k] = otro.b[k]; base.b.fuente = 'Open Library + Google Books'; } });
        return base;
      });
    }).then(function (t) {
      var cambios = {};
      if (t) quiere.forEach(function (k) { if (!vacio(t.b[k])) cambios[k] = t.b[k]; });
      // sin nada nuevo: si alguna fuente ha fallado, no es «no encontrado» (se reintentará); si no, sí
      if (!Object.keys(cambios).length) { if (fallos) throw new Error('búsqueda incompleta'); return null; }
      // ✅ solo si el título casa de verdad; si el libro no tiene autor, el título tiene que ser prácticamente igual
      var tit = parecido(l.titulo, t.b.titulo), igual = sinArt(l.titulo) === sinArt(t.b.titulo);
      var ok = tit >= 0.8 && autorCuadra(l, t.b.autor) && (!vacio(l.autor) ? true : (igual && sinArt(l.titulo).length >= 8));
      return { libro: l, b: t.b, p: t.p, cambios: cambios, ok: ok };
    });
  }

  /* ---------- pantalla ---------- */
  function ventana(html) {
    var v = e$('cmp');
    if (!v) {
      v = document.createElement('div'); v.id = 'cmp';
      v.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(15,23,42,.45);display:flex;align-items:flex-start;justify-content:center;padding:4vh 10px;overflow:auto';
      v.onclick = function (ev) { if (ev.target === v) cerrarCmp(); };
      document.body.appendChild(v);
    }
    v.innerHTML = '<div style="background:var(--card);border-radius:16px;max-width:760px;width:100%;padding:18px 18px 14px;box-shadow:0 10px 40px rgba(0,0,0,.25)">' + html + '</div>';
  }
  function cerrarCmp() { C.parar = true; var v = e$('cmp'); if (v) v.remove(); }
  function cuenta(k) { return LIBROS.filter(function (l) { return vacio(l[k]); }).length; }

  window.abrirCompletar = function () {
    C.parar = false;
    var opts = '<option value="">Todo lo que falte</option>' + CAMPOS.map(function (c) { return '<option value="' + c[0] + '" ' + (C.campo === c[0] ? 'selected' : '') + '>Solo ' + c[1] + ' (' + cuenta(c[0]) + ')</option>'; }).join('');
    var n = candidatos().length, nno = Object.keys(NO_ENC).length;
    ventana('<div style="display:flex;align-items:center;gap:8px"><h3 style="margin:0;flex:1">🔍 Completar datos de los libros</h3><button class="btn sec sm" onclick="cerrarCompletar()">✕</button></div>' +
      '<div class="muted" style="margin:6px 0 12px">Busco en <b>Open Library</b> y <b>Google Books</b> los datos que les faltan a tus libros. Te enseño lo que encuentro y <b>solo guardo lo que marques</b>. Nunca cambio un dato que ya tenga el libro.</div>' +
      '<div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(110px,1fr));margin-bottom:12px">' +
      CAMPOS.map(function (c) { return '<div class="stat" style="cursor:default"><b>' + cuenta(c[0]) + '</b><small>sin ' + c[1].split(' ').slice(1).join(' ').toLowerCase() + '</small></div>'; }).join('') + '</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center"><select id="cmpCampo" onchange="cmpCampo(this.value)" style="flex:1;min-width:200px">' + opts + '</select>' +
      '<button class="btn" onclick="cmpBuscar()" ' + (n ? '' : 'disabled') + '>▶ Buscar ' + Math.min(LOTE, n) + ' libros</button></div>' +
      '<div class="muted" style="margin-top:6px">' + n + ' libros por revisar' + (nno ? ' · ' + nno + ' que no encontré otras veces (no los repito; <a href="#" onclick="cmpOlvidar();return false">volver a intentarlo</a>)' : '') + '</div>' +
      '<div id="cmpRes" style="margin-top:12px"></div>');
  };
  window.cerrarCompletar = cerrarCmp;
  window.cmpCampo = function (v) { C.campo = v; abrirCompletar(); };
  window.cmpOlvidar = function () { NO_ENC = {}; guardaNoEnc(); abrirCompletar(); };

  window.cmpBuscar = function () {
    if (C.buscando) return;
    C.cola = candidatos().slice(0, LOTE); C.props = []; C.hechos = 0; C.fallos = 0; C.parar = false; C.buscando = true;
    var total = C.cola.length;
    function pinta() {
      var r = e$('cmpRes'); if (!r) return;
      r.innerHTML = '<div class="muted" style="margin-bottom:8px">' + (C.buscando ? '⏳ Buscando ' + C.hechos + ' de ' + total + '… <a href="#" onclick="cmpParar();return false">parar</a>' : '✅ Revisados ' + C.hechos + ': ' + C.props.length + ' con datos nuevos.' + (C.fallos ? ' ⚠️ ' + C.fallos + ' no se han podido buscar (sin conexión o límite de Google Books): se volverán a intentar.' : '')) + '</div>' + listaProps();
    }
    function sig() {
      if (C.parar || !C.cola.length) { C.buscando = false; pinta(); return; }
      var l = C.cola.shift();
      buscarUno(l).then(function (pr) {
        C.hechos++;
        if (pr) C.props.push(pr); else { NO_ENC[l.id] = 1; guardaNoEnc(); }
        pinta();
        setTimeout(sig, 350);   // sin agobiar a Open Library
      }, function () { C.hechos++; C.fallos++; pinta(); setTimeout(sig, 1500); });   // fallo de conexión: no se apunta, y se espera un poco más
    }
    pinta(); sig();
  };
  window.cmpParar = function () { C.parar = true; };

  function listaProps() {
    if (!C.props.length) return '';
    var h = C.props.map(function (pr, i) {
      var l = pr.libro, b = pr.b;
      var filas = Object.keys(pr.cambios).map(function (k) {
        var v = pr.cambios[k];
        return '<div style="font-size:13px"><span class="muted">' + (CAMPOS.find(function (c) { return c[0] === k; }) || [k, k])[1] + ':</span> ' + (k === 'portada' ? '<span class="muted">nueva</span>' : escB(v)) + '</div>';
      }).join('');
      return '<label style="display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line);border-radius:12px;padding:10px;margin-bottom:8px;background:' + (pr.ok ? 'var(--card)' : '#fffbeb') + ';cursor:pointer">' +
        '<input type="checkbox" data-i="' + i + '" ' + (pr.ok ? 'checked' : '') + ' style="margin-top:4px;width:18px;height:18px">' +
        (pr.cambios.portada || l.portada ? '<img src="' + escB(pr.cambios.portada || l.portada) + '" style="width:46px;height:68px;object-fit:cover;border-radius:4px;flex:none" loading="lazy">' : '<div class="ph" style="width:46px;height:68px;flex:none">?</div>') +
        '<div style="flex:1;min-width:0"><div style="font-weight:600">' + escB(l.titulo) + (vacio(l.autor) ? '' : ' <span class="muted" style="font-weight:400">· ' + escB(l.autor) + '</span>') + '</div>' +
        '<div class="muted" style="font-size:12px;margin:2px 0 4px">' + (pr.ok ? '✅' : '⚠️ revisa: puede no ser el mismo libro —') + ' encontrado en ' + escB(b.fuente) + ' como «' + escB(b.titulo) + '»' + (b.autor ? ' de ' + escB(b.autor) : '') + '</div>' + filas + '</div></label>';
    }).join('');
    return h + (C.buscando ? '' : '<div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:10px;position:sticky;bottom:0;background:var(--card);padding-top:8px">' +
      '<button class="btn sec" onclick="cmpMarcar(true)">Marcar todos</button><button class="btn sec" onclick="cmpMarcar(false)">Desmarcar</button>' +
      '<button class="btn" onclick="cmpGuardar()">💾 Guardar marcados</button></div>');
  }
  window.cmpMarcar = function (on) { document.querySelectorAll('#cmpRes input[type=checkbox]').forEach(function (c) { c.checked = on; }); };

  window.cmpGuardar = function () {
    var marcados = [];
    document.querySelectorAll('#cmpRes input[type=checkbox]').forEach(function (c) { if (c.checked) marcados.push(C.props[+c.dataset.i]); });
    var noMarcados = C.props.filter(function (p) { return marcados.indexOf(p) < 0; });
    noMarcados.forEach(function (p) { NO_ENC[p.libro.id] = 1; }); guardaNoEnc();   // los que descartas no te los vuelvo a proponer
    if (!marcados.length) { toast('No has marcado ninguno'); abrirCompletar(); return; }
    var r = e$('cmpRes'); if (r) r.innerHTML = '<div class="muted">💾 Guardando ' + marcados.length + '…</div>';
    var p = Promise.resolve(), ok = 0, mal = [];
    marcados.forEach(function (pr) {
      p = p.then(function () {
        // Justo antes de guardar se mira el libro tal como está ahora: si alguien ha rellenado un dato mientras tanto, no se toca
        var ahora = LIBROS.find(function (x) { return String(x.id) === String(pr.libro.id); });
        if (!ahora) return;
        var datos = { id: pr.libro.id };
        Object.keys(pr.cambios).forEach(function (k) { if (vacio(ahora[k])) datos[k] = pr.cambios[k]; });
        if (Object.keys(datos).length === 1) return;
        if (datos.paginas) datos.paginas = Number(datos.paginas) || '';
        if (datos.anio) datos.anio = Number(String(datos.anio).slice(0, 4)) || '';
        return run('saveBook', datos).then(function (fila) {
          var o = aObj(fila), i = LIBROS.findIndex(function (x) { return String(x.id) === String(o.id); });
          if (i >= 0) LIBROS[i] = o; ok++;
        });
      }).catch(function (e) { mal.push(pr.libro.titulo + ': ' + (e && e.message || e)); });
    });
    p.then(function () {
      if (typeof derivar === 'function') derivar(); if (typeof pintar === 'function') pintar();
      toast('✅ ' + ok + ' libros completados' + (mal.length ? ' · ⚠️ ' + mal.length + ' sin guardar' : ''));
      abrirCompletar();
      if (mal.length) { var r2 = e$('cmpRes'); if (r2) r2.innerHTML = '<div style="color:#b91c1c;font-size:13px">⚠️ No se han podido guardar:<br>' + mal.map(escB).join('<br>') + '</div>'; }
    });
  };
  function escB(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- el botón, en la pantalla de Libros ---------- */
  var vLibrosOrig = window.vLibros;
  if (typeof vLibrosOrig === 'function') {
    window.vLibros = function () {
      vLibrosOrig.apply(this, arguments);
      var m = e$('main'); if (!m || e$('bCmp') || !window.ES_YO) return;   // completar datos: solo Juan Diego
      var b = document.createElement('button'); b.id = 'bCmp'; b.className = 'volver'; b.style.marginLeft = '6px';
      b.textContent = '🔍 Completar datos'; b.onclick = abrirCompletar;
      var v = m.querySelector('.volver'); if (v) v.after(b); else m.prepend(b);
    };
  }
})();
