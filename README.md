# Conocimientos y Biblioteca (nivel 2)
Web de Conocimientos (raíz) y de la Biblioteca (`biblioteca/`) que habla directamente con Supabase (proyecto «mis-tareas»), sin Apps Script.
- **Construir:** la primera vez `npm install`; luego `node build.js ../conocimientos-biblioteca` (el repo con el código de Apps Script). Genera `index.html`, `servidor.js`, `arranque.js`, `arranque_bib.js`, `completar_bib.js`, `biblioteca/index.html` y `version.json`. Lo que es solo de la web se edita en `web/`; el resto, en el repo de Apps Script. Si una función de Apps Script tiene su versión web en `web/servidor_fin.js`, el build quita la de Apps Script de `servidor.js` (cada función queda una sola vez) y se para si encuentra otra repetición.
- **Versión:** cada página compara su número con `version.json` y, si hay una más nueva, se recarga sola.
- `supabase/functions/conocimientos`: función de borde para Gemini, datos de enlaces e imágenes (clave GEMINI_KEY en los secretos de Supabase).
- **Permisos de la Biblioteca:** la familia ve todo, apunta sus lecturas, apuntes y objetivo con su propio nombre y añade o cambia fichas; borrar libros, unificar fichas y completar datos es solo de Juan Diego.
