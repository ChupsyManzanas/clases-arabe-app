// Arranque de la app en el móvil: el mismo código que el PC (js/), con lo que el PC hace con programas propios
// (voz, micrófono, Claude, disco) resuelto con lo que ofrece Chrome y la nube.
import { caps, sensor, tts } from "./js/sys.js";
import { sampMovil, nube, sincronizar } from "./js/nube.js";

globalThis.__CA_MOVIL__ = true; caps.movil = true; caps.samp = sampMovil;
document.documentElement.classList.add("movil");

// Vinculación por enlace de un solo uso (#c=<espacio>.<código>): el móvil canjea el código en la nube por su token y las claves.
const NUBE = "https://clases-arabe-sync.casa-toscana.workers.dev";
// Un enlace abierto con la app ya abierta solo cambia el #: sin recargar no se leería.
addEventListener("hashchange", () => { if (/^#(c|vincular)=/.test(location.hash)) location.reload(); });
const once = location.hash.match(/^#c=([A-Za-z0-9_-]{32,64})\.([A-Za-z0-9_-]{16,64})$/);
if (once) {
  history.replaceState(null, "", location.pathname);
  try {
    const res = await fetch(`${NUBE}/e/${once[1]}/canjear`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ codigo: once[2] }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw Error(j.error === "caducado" ? "El enlace ha caducado" : "El enlace ya se usó o no es válido");
    const old = JSON.parse(localStorage.getItem("ca:nube:cfg") || "null");
    if (old && old.space !== once[1]) for (const k of Object.keys(localStorage)) if (k.startsWith("ca:")) localStorage.removeItem(k);
    localStorage.setItem("ca:nube:cfg", JSON.stringify({ url: NUBE, space: once[1], token: j.token }));
    localStorage.setItem("ca:movil:gemini", JSON.stringify((j.keys || []).filter(Boolean).slice(0, 3)));
  } catch (e) { if (!localStorage.getItem("ca:nube:cfg")) { document.body.innerHTML = `<main class="pair-screen"><h1>Clases de árabe</h1><p>${e.message}. Pide en el PC un enlace nuevo («vincula el móvil»).</p></main>`; throw e; } }
}
// Vinculación antigua: el QR del PC trae la nube y las claves de Gemini en el fragmento (#), que no sale del móvil.
const pair = location.hash.match(/^#vincular=([A-Za-z0-9_-]+)/);
if (pair) {
  try {
    const raw = atob(pair[1].replace(/-/g, "+").replace(/_/g, "/")), data = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
    if (data.url && data.space && data.token) {
      const old = JSON.parse(localStorage.getItem("ca:nube:cfg") || "null");
      if (old && old.space !== data.space) for (const k of Object.keys(localStorage)) if (k.startsWith("ca:")) localStorage.removeItem(k);
      localStorage.setItem("ca:nube:cfg", JSON.stringify({ url: data.url, space: data.space, token: data.token }));
    }
    if (Array.isArray(data.keys)) localStorage.setItem("ca:movil:gemini", JSON.stringify(data.keys.filter(Boolean).slice(0, 3)));
  } catch (e) { console.warn("Vinculación", e); }
  history.replaceState(null, "", location.pathname);
}

// Voz: la del sistema (Google) en árabe y en español. Misma interfaz que el servidor de voz del PC.
const voices = () => speechSynthesis.getVoices();
const pickVoice = lang => voices().find(v => v.lang?.toLowerCase().startsWith(lang === "ar" ? "ar" : "es-es")) || voices().find(v => v.lang?.toLowerCase().startsWith(lang === "ar" ? "ar" : "es"));
let sayChain = 0;
const phoneTts = {
  start() { tts.ready = true; }, stop() { speechSynthesis.cancel(); },
  say(lines, opts = {}) {
    const run = ++sayChain;
    return new Promise(resolve => {
      const queue = [...(lines || [])];
      const next = () => {
        if (run !== sayChain) { tts.speaking = false; return resolve({ stopped: true }); }
        const x = queue.shift(); if (!x) { tts.speaking = false; tts.lastEnd = performance.now(); return resolve({ stopped: false }); }
        const u = new SpeechSynthesisUtterance(x.text); u.lang = x.lang === "ar" ? "ar-SA" : "es-ES"; const v = pickVoice(x.lang); if (v) u.voice = v;
        u.rate = Math.max(0.5, Math.min(1.5, x.speed || opts.speed || 1)); tts.speaking = true; u.onend = next; u.onerror = next; speechSynthesis.speak(u);
      };
      next();
    });
  },
  cut() { sayChain++; speechSynthesis.cancel(); tts.speaking = false; }, pause() { speechSynthesis.pause(); }, resume() { speechSynthesis.resume(); },
  play() {}, drop() {}, prefetch() {}
};
window.__MOCK__ = { ...(window.__MOCK__ || {}), tts: phoneTts };
tts.ready = true;

// Micrófono: por defecto el del móvil (el de unos cascos Bluetooth los pasa a modo llamada y suenan a teléfono).
export const micPref = () => localStorage.getItem("ca:movil:mic") === "cascos" ? "cascos" : "portatil";
Object.defineProperty(sensor, "btPref", { get: micPref, set() {}, configurable: true });
sensor.mic = "movil";

// Sin vincular no hay datos: se explica cómo hacerlo.
if (!localStorage.getItem("ca:nube:cfg")) {
  document.body.innerHTML = `<main class="pair-screen"><canvas width="0" height="0"></canvas><h1>Clases de árabe</h1><p>Para usar la app en el móvil, vincúlala con la del ordenador.</p><ol><li>En el PC, pide a Claude «vincula el móvil».</li><li>Abre en este móvil el enlace que te da (sirve una sola vez), o pégalo aquí:</li></ol><form id="pair-form"><input id="pair-link" type="url" placeholder="Pega aquí el enlace" autocomplete="off"><button type="submit">Vincular</button></form></main>`;
  document.getElementById("pair-form").addEventListener("submit", (e) => { e.preventDefault(); const m = document.getElementById("pair-link").value.trim().match(/#(c|vincular)=.+$/); if (m) { location.hash = m[0]; location.reload(); } });
  throw new Error("Sin vincular");
}

// Estado de la sincronización, abajo en la barra.
function syncBadge() {
  const foot = document.querySelector(".rail-foot"); if (!foot) return setTimeout(syncBadge, 500);
  const b = document.createElement("small"); b.id = "sync-state"; foot.prepend(b);
  const paint = () => { b.textContent = !nube.last && !nube.error ? "Sincronizando…" : nube.ok ? "Sincronizado" : "Sin conexión · se guarda en el móvil"; b.className = nube.ok ? "ok" : nube.error ? "off" : ""; };
  paint(); setInterval(paint, 2000);
}

// Pantalla encendida mientras dura la clase; al cambiar de día con la app abierta, se recarga.
let wake = null; const day = new Date().toDateString();
async function keepAwake() {
  const { liveActive } = await import("./js/live.js");
  setInterval(async () => {
    const on = liveActive() && document.visibilityState === "visible";
    if (on && !wake) { try { wake = await navigator.wakeLock.request("screen"); wake.addEventListener("release", () => { wake = null; }); } catch {} }
    else if (!on && wake) { try { await wake.release(); } catch {} wake = null; }
  }, 1500);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && new Date().toDateString() !== day && !liveActive()) location.reload(); });
}

// Selector de micrófono en la clase.
function micChip() {
  const top = document.querySelector("#v-clase .class-top"); if (!top || top.querySelector(".mic-chip")) return;
  const b = document.createElement("button"); b.type = "button"; b.className = "btn mic-chip";
  const paint = () => { b.textContent = micPref() === "cascos" ? "Micro: cascos" : "Micro: móvil"; b.title = "Con cascos Bluetooth, su micrófono baja la calidad del sonido (modo llamada)."; };
  b.addEventListener("click", () => { localStorage.setItem("ca:movil:mic", micPref() === "cascos" ? "movil" : "cascos"); paint(); }); paint(); top.append(b);
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
addEventListener("pagehide", () => { void sincronizar({ pull: false }); });
await import("./js/main.js");
/* La franja de racha y «Reportar» va arriba; dentro de la barra fija de abajo no podría. */
{ const foot = document.querySelector(".rail .rail-foot"); if (foot) document.body.append(foot); }
syncBadge(); void keepAwake();

/* Barra inferior con 5 destinos (pauta de Android: 3 a 5): Hoy, Clase, Repaso, Destrezas y «Más»,
   que abre una hoja con Simulacro, Progreso y Sistema. Las pestañas ocultas siguen ahí y se pulsan por código. */
const MAS = ["simulacro", "progreso", "sistema"];
function moreTab() {
  const nav = document.querySelector(".rail nav"); if (!nav || nav.querySelector(".tab-more")) return;
  const icon = '<svg viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>';
  const more = document.createElement("button"); more.type = "button"; more.className = "tab tab-more"; more.innerHTML = icon + "<span>Más</span>"; nav.append(more);
  const sheet = document.createElement("div"); sheet.className = "more-sheet"; sheet.hidden = true;
  sheet.innerHTML = '<div class="more-scrim"></div><div class="more-panel" role="menu"><i class="more-handle"></i>' +
    MAS.map(v => { const t = nav.querySelector(`[data-view="${v}"]`); return t ? `<button type="button" class="more-item" data-go="${v}">${t.querySelector("svg")?.outerHTML || ""}<span>${t.textContent.trim()}</span></button>` : ""; }).join("") +
    '<button type="button" class="more-item" data-go="reportar"><svg viewBox="0 0 24 24"><path d="M5 21V4h11l-1.5 4L16 12H5"/></svg><span>Reportar un fallo</span></button></div>';
  document.body.append(sheet);
  const close = () => { sheet.hidden = true; more.setAttribute("aria-expanded", "false"); };
  more.addEventListener("click", () => { sheet.hidden = !sheet.hidden; more.setAttribute("aria-expanded", String(!sheet.hidden)); });
  sheet.querySelector(".more-scrim").addEventListener("click", close);
  sheet.addEventListener("click", e => { const go = e.target.closest("[data-go]")?.dataset.go; if (!go) return; close();
    if (go === "reportar") document.getElementById("report-btn")?.click(); else nav.querySelector(`[data-view="${go}"]`)?.click(); });
  const paint = () => { const cur = nav.querySelector(".tab[aria-selected=true]")?.dataset.view; const v = String(MAS.includes(cur)); if (more.getAttribute("aria-selected") !== v) more.setAttribute("aria-selected", v); };
  new MutationObserver(paint).observe(nav, { attributes: true, subtree: true, attributeFilter: ["aria-selected"] }); paint();
}

/* Las pistas de teclado del PC («(Intro)», «(Espacio)», «(Esc)») no sirven en una pantalla táctil. */
function noKeyHints(root) {
  for (const b of root.querySelectorAll?.("button") || []) for (const n of b.childNodes)
    if (n.nodeType === 3 && /\s*\((Intro|Espacio|Esc|Enter|Space)\)/.test(n.textContent)) n.textContent = n.textContent.replace(/\s*\((Intro|Espacio|Esc|Enter|Space)\)/g, "");
}

/* Progreso: cada fase es una tarjeta plegable; abierta solo la fase en curso. */
function foldPhases() {
  for (const card of document.querySelectorAll("#v-progreso > article.card")) {
    if (card.dataset.fold) continue; const h = card.querySelector(":scope > h2"); if (!h || !card.querySelector(".list")) continue;
    card.dataset.fold = "1"; card.classList.add("fold");
    const n = card.querySelectorAll(".list-row").length, hechas = card.querySelectorAll(".list-row.status-done").length;
    h.insertAdjacentHTML("beforeend", `<small class="fold-count">${hechas}/${n}</small>`); h.setAttribute("role", "button"); h.tabIndex = 0;
    if (!card.querySelector(".status-current")) card.classList.add("closed");
    h.addEventListener("click", () => card.classList.toggle("closed"));
  }
}

/* Con el teclado del sistema abierto se esconde la barra inferior (deja sitio a lo que se escribe).
   Se detecta por el alto de la pantalla, no por el foco: así nada se mueve bajo el dedo al pulsar un botón. */
{ let full = innerHeight; const kb = () => { if (innerHeight > full) full = innerHeight;
    document.documentElement.classList.toggle("kbd-open", innerHeight < full - 150 && /INPUT|TEXTAREA/.test(document.activeElement?.tagName || "")); };
  addEventListener("resize", kb); addEventListener("orientationchange", () => { full = 0; setTimeout(kb, 300); }); }
/* «Enviar» y el teclado árabe no le quitan el foco a la casilla: el teclado sigue abierto para el siguiente mensaje. */
document.addEventListener("pointerdown", e => { if (e.target.closest("#v-clase .entry button, .kbd .k") && document.activeElement?.matches("#v-clase .entry input")) e.preventDefault(); }, true);

new MutationObserver(() => { micChip(); moreTab(); noKeyHints(document.querySelector("main") || document.body); foldPhases(); }).observe(document.body, { childList: true, subtree: true });
moreTab(); noKeyHints(document.body); foldPhases();
