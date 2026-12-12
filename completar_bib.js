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
  var NO_ENC = {};
  try { NO_ENC = JSON.parse(localStorage.getItem('bib_cmp_no2') || '{}'); } catch (e) {}
  // Dudosos del barrido: se guardan en este navegador para revisarlos cuando quieras, aunque cierres la ventana
  var DUDAS = {};
  try { DUDAS = JSON.parse(localStorage.getItem('bib_cmp_dudas') || '{}'); } catch (e) {}
  function guardaDudas() { try { localStorage.setItem('bib_cmp_dudas', JSON.stringify(DUDAS)); } catch (e) {} }
  function guardaNoEnc() { try { localStorage.setItem('bib_cmp_no2', JSON.stringify(NO_ENC)); } catch (e) {} }

  function falta(l) { return CAMPOS.filter(function (c) { return vacio(l[c[0]]); }).map(function (c) { return c[0]; }); }
  function candidatos() {
    return LIBROS.filter(function (l) {
      if (NO_ENC[l.id] || DUDAS[l.id] || !pareceLibro(l)) return false;   // apuntes, capturas, archivos con código: no se buscan
      var f = falta(l);
      return C.campo ? f.indexOf(C.campo) >= 0 : f.length > 0;
    });
  }

  /* ---------- 🧹 títulos sacados de nombres de archivo → títulos de verdad ---------- */
  // «Cinco Semanas En Globo (Spanish Edition)» → «Cinco Semanas En Globo»; «El lado oscuro de la Tierra2» → «… Tierra»;
  // «5 La mano del diablo» → «La mano del diablo»; «Técnicas de Liderazgo _Trucos» → «Técnicas de Liderazgo Trucos»
  function limpiarTitulo(t) {
    t = String(t || '')
      .replace(/\.(pdf|epub|mobi|azw3?|docx?|rtf|txt|pub|rar|zip|djvu)$/i, '')
      .replace(/\((?:[^()]*(?:edition|edición|edicion|ed\.|spanish|español|english|ebook|kindle|\d{4})[^()]*)\)/gi, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[_]+/g, ' ')
      .replace(/([a-záéíóúñ]{3,})\d+\b/gi, '$1')            // «Tierra2» → «Tierra»
      .replace(/^\s*\d{1,3}\s*[-.)]?\s+(?=\D)/, '')       // «5 La mano…» → «La mano…»
      .replace(/\s+/g, ' ').trim();
    return t;
  }
  // Variantes para buscar, de la más fiel a la más libre
  function titulosPosibles(titulo) {
    var limpio = limpiarTitulo(titulo);
    var sinPar = limpio.replace(/\([^()]*\)/g, ' ').replace(/\s+/g, ' ').trim();   // «Las llanuras del transito (Plains…)» → sin paréntesis
    var out = [sinPar || limpio];
    if (sinPar && sinPar !== limpio) out.push(limpio);
    var partes = sinPar.split(/\s+[-–—:]\s+/);
    if (partes.length === 2) {   // «El Laberinto Mágico 01 - Campo Cerrado»: serie y título
      out.push(partes[1].trim());
      out.push(partes[0].replace(/\s+\d+$/, '').trim());
    }
    return out.filter(function (x, i) { return x && x.length >= 3 && out.indexOf(x) === i; });
  }
  // Lo que no es un libro publicado (apuntes, capturas, archivos con código) no se busca
  function pareceLibro(l) {
    var t = String(l.titulo || '').trim();
    if (!t || /https?:|www\./i.test(t)) return false;
    if (/[._-]\w*\d|\d[._]\w|^[A-F0-9-]{8,}/i.test(t) && !/\s/.test(t.replace(/[._-]/g, ''))) return false;   // «PFI_Mod-1», «ALTERA.p7.0»
    if (/^(?:\w\s){4,}\w$/.test(t)) return false;                                // «C A R L G U S T A V…»
    var palabras = limpiarTitulo(t).split(/\s+/).filter(function (w) { return w.length > 1; });
    return palabras.length > 0;
  }
  window.debeBuscarse = function (l) { return pareceLibro(l); };

  function palabras(s) { return sinArt(s).split(' ').filter(function (w) { return w.length > 2; }); }
  function parecido(a, b) {   // 0..1: cuántas palabras del título coinciden (se compara con el título limpio)
    a = limpiarTitulo(a); b = limpiarTitulo(b);
    var x = palabras(a), y = palabras(b);
    if (!x.length || !y.length) return sinArt(a) === sinArt(b) ? 1 : 0;
    var comunes = x.filter(function (w) { return y.indexOf(w) >= 0; }).length;
    return comunes / Math.max(x.length, Math.min(y.length, x.length + 2));
  }
  function autorCuadra(autor, encontrado) {   // por palabras enteras: «Ana» ya no casa con «Mariana»
    if (vacio(autor) || vacio(encontrado)) return true;
    var a = palabras(autor), b = palabras(encontrado);
    return a.some(function (w) { return b.indexOf(w) >= 0; });
  }
  // ¿El «autor» guardado parece más bien un título? («César vidal» / «Los masones»)
  function autorPareceTitulo(l) {
    var a = String(l.autor || '').trim();
    return a.split(/\s+/).length >= 5 || /^(el|la|los|las|lo|un|una|mis|mi|my|or|the|de|del|como|cómo)\s/i.test(a) || /\s(y|en|con|para|of|in|and|vol)\s/i.test(a);
  }

  /* ---------- buscar un libro ---------- */
  var IDI_GB = { es: 'Español', en: 'Inglés', fr: 'Francés', it: 'Italiano', pt: 'Portugués', ca: 'Catalán', de: 'Alemán' };
  // Google Books sin clave usa un cupo compartido que se agota casi a diario («429»). Entonces se sigue solo con
  // Open Library: no cuenta como fallo, y no se vuelve a pedir a Google en esta sesión.
  var GB_AGOTADO = false;
  function pedirJson(url) {
    return fetch(url).then(function (r) { if (r.status === 404) return {}; if (r.status === 429 && url.indexOf('googleapis') >= 0) { GB_AGOTADO = true; return {}; } if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  // q: { isbn } o { titulo, autor } o { libre }. Se pide también la EDICIÓN que mejor casa con la búsqueda: así
  // «Autobiografía de un Yogui» llega con el título, el ISBN, el idioma y la portada de la edición en español,
  // aunque la obra esté registrada como «Autobiography of a Yogi».
  function buscarOL(q) {
    var texto = q.isbn ? 'isbn:' + q.isbn
      : q.libre ? q.libre
      : q.titulo + (vacio(q.autor) ? '' : ' ' + String(q.autor).split(/[,;/]/)[0]);
    return pedirJson('https://openlibrary.org/search.json?q=' + encodeURIComponent(texto) + '&lang=es&limit=5&fields=' +
        'key,title,subtitle,author_name,first_publish_year,number_of_pages_median,cover_i,language,editions,editions.key,editions.title,editions.language,editions.isbn,editions.cover_i,editions.publish_date')
      .then(function (j) {
        return (j.docs || []).map(function (d) {
          var ed = ((d.editions || {}).docs || [])[0] || null, lang = (ed && ed.language) || [];
          var isbns = (ed && ed.isbn) || [];
          var anioEd = ed && String((ed.publish_date || [])[0] || '').match(/\d{4}/);
          return { fuente: 'Open Library', titulo: ed && ed.title ? ed.title : d.title + (d.subtitle ? '. ' + d.subtitle : ''),
            otroTitulo: d.title, autor: (d.author_name || []).slice(0, 2).join(', '),
            anio: anioEd ? anioEd[0] : (d.first_publish_year || ''),
            paginas: d.number_of_pages_median || '',
            isbn: isbns.find(function (x) { return x.length === 13; }) || isbns[0] || (q.isbn || ''),   // solo el de la edición encontrada
            idioma: lang.length ? (IDI[lang[0]] || '') : '',
            portada: (ed && ed.cover_i) ? 'https://covers.openlibrary.org/b/id/' + ed.cover_i + '-M.jpg'
              : d.cover_i ? 'https://covers.openlibrary.org/b/id/' + d.cover_i + '-M.jpg' : '' };
        });
      });
  }
  function buscarGB(q) {
    var p = q.isbn ? 'isbn:' + q.isbn : q.libre ? q.libre : 'intitle:' + q.titulo + (vacio(q.autor) ? '' : ' inauthor:' + String(q.autor).split(/[,;/]/)[0]);
    return pedirJson('https://www.googleapis.com/books/v1/volumes?maxResults=5&q=' + encodeURIComponent(p))
      .then(function (j) {
        return (j.items || []).map(function (it) {
          var v = it.volumeInfo || {}, ids = v.industryIdentifiers || [];
          var i13 = ids.find(function (x) { return x.type === 'ISBN_13'; }) || ids.find(function (x) { return x.type === 'ISBN_10'; });
          var img = (v.imageLinks || {}).thumbnail || (v.imageLinks || {}).smallThumbnail || '';
          return { fuente: 'Google Books', titulo: v.title + (v.subtitle ? '. ' + v.subtitle : ''), autor: (v.authors || []).slice(0, 2).join(', '),
            anio: String(v.publishedDate || '').slice(0, 4), paginas: v.pageCount || '', isbn: i13 ? i13.identifier : '',
            idioma: IDI_GB[v.language] || '',
            portada: img ? img.replace(/^http:/, 'https:').replace('&edge=curl', '') : '' };
        });
      });
  }
  // Valora un resultado frente a lo que se buscó
  function valorar(b, titulo, autor) {
    // se compara también con la parte antes de «/» o «:» («Como descubrimos los números / How Did We Find Out…»)
    var cortos = [b.titulo, b.otroTitulo].filter(Boolean).reduce(function (L, x) { return L.concat([x, String(x).split(/\s*[\/:;]\s*/)[0]]); }, []);
    var tit = Math.max.apply(null, cortos.map(function (x) { return parecido(titulo, x); })), ac = autorCuadra(autor, b.autor);
    return { b: b, tit: tit, autorOk: ac, p: tit + (ac ? (vacio(autor) ? 0 : 0.2) : -0.6) + (b.portada ? 0.05 : 0) };
  }
  function buscarUno(l) {
    var quiere = C.campo ? [C.campo] : falta(l);
    var isbn = String(l.isbn || '').replace(/[^0-9Xx]/g, '');
    var titulos = titulosPosibles(l.titulo);
    var autor = autorPareceTitulo(l) ? '' : l.autor;
    var base = titulos[0] || l.titulo;
    // Intentos, de más a menos fiable. Se para en cuanto hay uno claro (máximo 6 consultas por libro).
    var intentos = [];
    if (isbn.length >= 10) { intentos.push({ f: buscarOL, q: { isbn: isbn }, t: base, a: autor }); intentos.push({ f: buscarGB, q: { isbn: isbn }, t: base, a: autor }); }
    titulos.slice(0, 3).forEach(function (t) { intentos.push({ f: buscarOL, q: { titulo: t, autor: autor }, t: t, a: autor }); });
    intentos.push({ f: buscarGB, q: { titulo: base, autor: autor }, t: base, a: autor });
    if (!vacio(autor)) intentos.push({ f: buscarOL, q: { libre: base }, t: base, a: autor });   // por si el autor está escrito de otra forma
    if (!vacio(l.autor) && autorPareceTitulo(l))   // título y autor al revés
      intentos.push({ f: buscarOL, q: { titulo: limpiarTitulo(l.autor), autor: l.titulo }, t: limpiarTitulo(l.autor), a: l.titulo, alReves: true });
    intentos = intentos.slice(0, 6);
    var mejores = [], fallos = 0, hechos = 0;
    function claro(v) { return v && v.tit >= 0.8 && v.autorOk; }
    function sig(i) {
      if (i >= intentos.length) return Promise.resolve();
      var it = intentos[i];
      if (it.f === buscarGB && GB_AGOTADO) return sig(i + 1);
      return it.f(it.q).then(function (lista) {
        hechos++;
        lista.forEach(function (b) { var v = valorar(b, it.t, it.a); v.alReves = !!it.alReves; v.buscado = it.t; mejores.push(v); });
      }, function () { fallos++; }).then(function () {
        mejores.sort(function (x, y) { return y.p - x.p; });
        var top = mejores[0];
        if (claro(top) && quiere.every(function (k) { return !vacio(top.b[k]); })) return;   // ya está todo
        return new Promise(function (ok) { setTimeout(ok, 250); }).then(function () { return sig(i + 1); });
      });
    }
    return sig(0).then(function () {
      if (!hechos) throw new Error('sin conexión');
      var top = mejores[0];
      var cambios = {};
      if (top && top.p > 0.3) {
        quiere.forEach(function (k) { if (!vacio(top.b[k])) cambios[k] = top.b[k]; });
        // lo que no traiga el mejor, de otro resultado que también sea claramente el mismo libro;
        // ISBN e idioma van juntos (de la misma edición) para no mezclar ediciones
        mejores.slice(1).forEach(function (v) {
          if (!claro(v)) return;
          quiere.forEach(function (k) {
            if (!vacio(cambios[k]) || vacio(v.b[k])) return;
            if (k === 'isbn' || k === 'idioma') {
              if (!vacio(cambios.isbn) || !vacio(cambios.idioma)) return;
              if (quiere.indexOf('isbn') >= 0 && !vacio(v.b.isbn)) cambios.isbn = v.b.isbn;
              if (quiere.indexOf('idioma') >= 0 && !vacio(v.b.idioma)) cambios.idioma = v.b.idioma;
              return;
            }
            cambios[k] = v.b[k];
          });
        });
      }
      if (!Object.keys(cambios).length) { if (fallos) throw new Error('búsqueda incompleta'); return null; }
      // ✅ solo si el título casa de verdad con el autor; si el libro no tiene autor, el título tiene que ser prácticamente igual
      var igual = sinArt(top.buscado) === sinArt(limpiarTitulo(top.b.titulo).split(/\s*[.:\/]\s*/)[0]);
      var ok = !top.alReves && top.tit >= 0.8 && top.autorOk && (!vacio(autor) || (igual && sinArt(top.buscado).length >= 8));
      return { libro: l, b: top.b, p: top.p, cambios: cambios, ok: ok, alReves: top.alReves };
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
      '<button class="btn" onclick="cmpBuscar()" ' + (n ? '' : 'disabled') + '>▶ Buscar ' + Math.min(LOTE, n) + ' libros</button>' +
      '<button class="btn" style="background:#059669" onclick="cmpBuscar(true)" ' + (n ? '' : 'disabled') + ' title="Repasa todos y guarda solo los seguros (✅). Los dudosos te los enseño al final.">🚀 Repasar los ' + n + ' y guardar los seguros</button></div>' +
      '<div class="muted" style="margin-top:6px">' + n + ' libros por revisar' + (nno ? ' · ' + nno + ' que no encontré otras veces (no los repito; <a href="#" onclick="cmpOlvidar();return false">volver a intentarlo</a>)' : '') + '</div>' +
      (Object.keys(DUDAS).length ? '<div style="margin-top:10px"><button class="btn sec" onclick="cmpRevisar()">⚠️ Revisar los ' + Object.keys(DUDAS).length + ' dudosos que tengo apartados</button></div>' : '') +
      '<div id="cmpRes" style="margin-top:12px"></div>');
  };
  window.cerrarCompletar = cerrarCmp;
  window.cmpCampo = function (v) { C.campo = v; abrirCompletar(); };
  window.cmpOlvidar = function () { NO_ENC = {}; guardaNoEnc(); abrirCompletar(); };

  // todo = false: un lote de 20 que revisas tú. todo = true: barrido de todos; los seguros (✅) se guardan solos
  // al momento y los dudosos (⚠️) se enseñan al final para que decidas. Se puede parar cuando quieras.
  window.cmpBuscar = function (todo) {
    if (C.buscando) return;
    C.todo = !!todo; C.guardados = 0; C.malGuardar = [];
    C.cola = todo ? candidatos() : candidatos().slice(0, LOTE); C.props = []; C.hechos = 0; C.fallos = 0; C.parar = false; C.buscando = true;
    var total = C.cola.length;
    function pinta() {
      var r = e$('cmpRes'); if (!r) return;
      var resumenTodo = C.todo ? ' 💾 ' + C.guardados + ' guardados (seguros) · ⚠️ ' + C.props.length + ' para revisar' +
        (C.malGuardar.length ? ' · <span style="color:#b91c1c">' + C.malGuardar.length + ' sin poder guardar</span>' : '') : '';
      r.innerHTML = '<div class="muted" style="margin-bottom:8px">' + (C.buscando ? '⏳ Buscando ' + C.hechos + ' de ' + total + '…' + resumenTodo + ' <a href="#" onclick="cmpParar();return false">parar</a>' +
          (C.todo ? '<br><small>Deja esta pestaña abierta. Puedes pararlo y seguir otro día: no repite lo ya repasado.</small>' : '')
        : '✅ Revisados ' + C.hechos + (C.todo ? '.' + resumenTodo : ': ' + C.props.length + ' con datos nuevos.') + (GB_AGOTADO ? ' <br>ℹ️ Google Books no responde hoy (límite diario): he buscado solo en Open Library.' : '') + (C.fallos ? ' ⚠️ ' + C.fallos + ' no se han podido buscar (sin conexión o límite de Google Books): se volverán a intentar.' : '')) + '</div>' +
        (!C.todo ? listaProps() : C.buscando || !Object.keys(DUDAS).length ? '' :
          '<button class="btn sec" onclick="cmpRevisar()">⚠️ Revisar ahora los ' + Object.keys(DUDAS).length + ' dudosos</button> <span class="muted">o más tarde: quedan apartados</span>');
    }
    function sig() {
      if (C.parar || !C.cola.length) {
        C.buscando = false;
        if (C.todo && C.guardados) { if (typeof derivar === 'function') derivar(); if (typeof pintar === 'function') pintar(); toast('✅ ' + C.guardados + ' libros completados'); }
        pinta();
        if (C.malGuardar.length) { var r3 = e$('cmpRes'); if (r3) r3.insertAdjacentHTML('afterbegin', '<div style="color:#b91c1c;font-size:13px;margin-bottom:8px">⚠️ No se han podido guardar:<br>' + C.malGuardar.map(escB).join('<br>') + '</div>'); }
        return;
      }
      var l = C.cola.shift();
      buscarUno(l).then(function (pr) {
        C.hechos++;
        if (!pr) { NO_ENC[l.id] = 1; guardaNoEnc(); pinta(); setTimeout(sig, 350); return; }
        if (C.todo && !pr.ok) { DUDAS[l.id] = { b: pr.b, cambios: pr.cambios }; guardaDudas(); C.props.push(pr); pinta(); setTimeout(sig, 350); return; }
        if (!C.todo) { C.props.push(pr); pinta(); setTimeout(sig, 350); return; }   // 350 ms: sin agobiar a Open Library
        // barrido: el seguro se guarda ya
        guardarUno(pr).then(function (g) { if (g) C.guardados++; NO_ENC[l.id] = 1; guardaNoEnc(); },
          function (e) { C.malGuardar.push(l.titulo + ': ' + (e && e.message || e)); })
          .then(function () { pinta(); setTimeout(sig, 350); });
      }, function () { C.hechos++; C.fallos++; pinta(); setTimeout(sig, 1500); });   // fallo de conexión: no se apunta, y se espera un poco más
    }
    pinta(); sig();
  };
  window.cmpParar = function () { C.parar = true; };
  window.cmpRevisar = function () {
    if (C.buscando) return;
    C.todo = false;
    C.props = Object.keys(DUDAS).map(function (id) {
      var l = LIBROS.find(function (x) { return String(x.id) === String(id); });
      if (!l) { delete DUDAS[id]; return null; }
      return { libro: l, b: DUDAS[id].b, cambios: DUDAS[id].cambios, ok: false };
    }).filter(Boolean);
    guardaDudas();
    var r = e$('cmpRes'); if (!r) return;
    r.innerHTML = '<div class="muted" style="margin-bottom:8px">⚠️ ' + C.props.length + ' dudosos. Marca los que sean el mismo libro y pulsa «Guardar marcados»; los demás se descartan.</div>' + listaProps();
  };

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

  // Guarda lo propuesto para un libro. Justo antes se mira el libro tal como está ahora: si alguien ha rellenado
  // un dato mientras tanto, no se toca. Devuelve true si ha guardado algo.
  function guardarUno(pr) {
    var ahora = LIBROS.find(function (x) { return String(x.id) === String(pr.libro.id); });
    if (!ahora) return Promise.resolve(false);
    var datos = { id: pr.libro.id };
    Object.keys(pr.cambios).forEach(function (k) { if (vacio(ahora[k])) datos[k] = pr.cambios[k]; });
    if (Object.keys(datos).length === 1) return Promise.resolve(false);
    if (datos.paginas) datos.paginas = Number(datos.paginas) || '';
    if (datos.anio) datos.anio = Number(String(datos.anio).slice(0, 4)) || '';
    return run('saveBook', datos).then(function (fila) {
      var o = aObj(fila), i = LIBROS.findIndex(function (x) { return String(x.id) === String(o.id); });
      if (i >= 0) LIBROS[i] = o;
      return true;
    });
  }
  window.cmpGuardar = function () {
    var marcados = [];
    document.querySelectorAll('#cmpRes input[type=checkbox]').forEach(function (c) { if (c.checked) marcados.push(C.props[+c.dataset.i]); });
    var noMarcados = C.props.filter(function (p) { return marcados.indexOf(p) < 0; });
    noMarcados.forEach(function (p) { NO_ENC[p.libro.id] = 1; delete DUDAS[p.libro.id]; }); guardaNoEnc(); guardaDudas();   // los que descartas no te los vuelvo a proponer
    if (!marcados.length) { toast('No has marcado ninguno'); abrirCompletar(); return; }
    var r = e$('cmpRes'); if (r) r.innerHTML = '<div class="muted">💾 Guardando ' + marcados.length + '…</div>';
    var p = Promise.resolve(), ok = 0, mal = [];
    marcados.forEach(function (pr) {
      p = p.then(function () {
        return guardarUno(pr).then(function (g) { if (g) ok++; NO_ENC[pr.libro.id] = 1; guardaNoEnc(); delete DUDAS[pr.libro.id]; guardaDudas(); });   // ya repasado: no se vuelve a buscar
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
