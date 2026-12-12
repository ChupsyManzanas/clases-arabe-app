// Sincronización con la nube (Cloudflare) entre la app del PC y la del móvil. Sin configuración no hace nada:
// en el PC la configuración está en clases-arabe\nube.json (la crea tools\vincular.py); en el móvil, la trae el QR.
// Cada archivo de datos es una clave «d:<nombre>». Si los dos aparatos cambian el mismo archivo sin haberse sincronizado,
// se mezclan a tres bandas con la última versión común (base): se suman los minutos, se unen las listas y, si un mismo
// dato cambió en los dos, gana este aparato.
import { caps, paths } from "./sys.js";

const BASE = "ca:nube:base:", SEQ = "ca:nube:seq", CFG = "ca:nube:cfg", DEV = "ca:nube:dev";
const SKIP = new Set(["clase-pendiente"]);
const MOVIL_NAMES = /^(ajustes|banco|errores|memoria|progreso|srs|reportes|clases-movil|[a-z0-9-]+)$|^unidades\/[A-Za-z0-9._-]+$/;
export const nube = { cfg: null, ok: false, last: 0, error: "" };
let busy = null, timer = null, state = null;
// Última versión común de cada archivo y por dónde va la nube. En el PC va en un archivo (el localStorage cambia con el puerto).
async function loadState() {
  if (state) return state;
  if (caps.movil) { state = { seq: Number(ls.get(SEQ) || 0), base: {} }; for (const k of Object.keys(localStorage)) if (k.startsWith(BASE)) state.base[k.slice(BASE.length)] = ls.get(k); return state; }
  try { const f = paths.dir + "\\nube-estado.json"; state = await caps.desk.fs.exists(f) ? JSON.parse(await caps.desk.fs.readFile(f, "utf8")) : null; } catch { state = null; }
  state = { seq: 0, base: {}, ...(state || {}) }; return state;
}
async function saveState() {
  if (caps.movil) { ls.set(SEQ, String(state.seq)); for (const [k, v] of Object.entries(state.base)) if (ls.get(BASE + k) !== v) ls.set(BASE + k, v); return; }
  await caps.desk.fs.writeFile(paths.dir + "\\nube-estado.json", JSON.stringify(state), "utf8");
}

const ls = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { console.warn("Sin sitio para", k, e); } } };
const device = () => { let d = ls.get(DEV); if (!d) { d = (caps.movil ? "movil-" : "pc-") + Math.random().toString(36).slice(2, 10); ls.set(DEV, d); } return d; };

async function readConfig() {
  if (caps.movil) { try { return JSON.parse(ls.get(CFG) || "null"); } catch { return null; } }
  if (!caps.desk?.fs || !paths.dir) return null;
  try { const f = paths.dir + "\\nube.json"; return await caps.desk.fs.exists(f) ? JSON.parse(await caps.desk.fs.readFile(f, "utf8")) : null; } catch { return null; }
}

// Archivos locales: en el PC, los de datos\ (y datos\unidades\); en el móvil, las claves «ca:<nombre>» de localStorage.
const isData = name => !SKIP.has(name) && (/^[a-z0-9-]+$/.test(name) || /^unidades\/[A-Za-z0-9._-]+$/.test(name));
const filePath = name => paths.datos + "\\" + name.replace("/", "\\") + ".json";
async function localNames() {
  if (caps.movil) return Object.keys(localStorage).filter(k => k.startsWith("ca:")).map(k => k.slice(3)).filter(n => MOVIL_NAMES.test(n) && isData(n) && !n.startsWith("nube"));
  const list = async dir => { try { return (await caps.desk.api("/api/fs", { op: "list", path: dir })).data || []; } catch { return []; } };
  const top = (await list(paths.datos)).filter(f => f.endsWith(".json")).map(f => f.slice(0, -5));
  const units = (await list(paths.datos + "\\unidades")).filter(f => f.endsWith(".json")).map(f => "unidades/" + f.slice(0, -5));
  return [...top, ...units].filter(isData);
}
async function readLocal(name) {
  if (caps.movil) return ls.get("ca:" + name);
  try { const f = filePath(name); return await caps.desk.fs.exists(f) ? await caps.desk.fs.readFile(f, "utf8") : null; } catch { return null; }
}
async function writeLocal(name, text) {
  if (caps.movil) return ls.set("ca:" + name, text);
  if (name.startsWith("unidades/")) await caps.desk.fs.mkdir(paths.datos + "\\unidades");
  await caps.desk.fs.writeFile(filePath(name), text, "utf8");
}

// Mezcla a tres bandas de JSON. Las listas se unen por id (o frase, ar, started); lo borrado en un lado se queda borrado.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const isObj = x => x && typeof x === "object" && !Array.isArray(x);
const idOf = x => isObj(x) ? String(x.id ?? x.started ?? x.frase ?? x.ar ?? JSON.stringify(x)) : JSON.stringify(x);
export function merge3(b, l, r, path = []) {
  if (same(l, b)) return r; if (same(r, b) || same(l, r)) return l;
  if (l === undefined) return same(r, b) ? undefined : r;
  if (r === undefined) return same(l, b) ? undefined : l;
  if (path.includes("minutos") && typeof l === "number" && typeof r === "number") return Math.max(0, l + r - (typeof b === "number" ? b : 0));
  if (Array.isArray(l) && Array.isArray(r)) {
    const base = new Map((Array.isArray(b) ? b : []).map(x => [idOf(x), x])), right = new Map(r.map(x => [idOf(x), x])), out = [], seen = new Set();
    for (const x of l) { const id = idOf(x); seen.add(id); if (right.has(id)) out.push(merge3(base.get(id), x, right.get(id), path)); else if (!base.has(id) || !same(base.get(id), x)) out.push(x); }
    for (const x of r) { const id = idOf(x); if (!seen.has(id) && (!base.has(id) || !same(base.get(id), x))) out.push(x); }
    return out;
  }
  if (isObj(l) && isObj(r)) {
    const out = {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) { const v = merge3(isObj(b) ? b[k] : undefined, l[k], r[k], [...path, k]); if (v !== undefined) out[k] = v; }
    return out;
  }
  return l;
}
export function mergeText(b, l, r) {
  try { const v = merge3(b == null ? undefined : JSON.parse(b), JSON.parse(l), JSON.parse(r)); return JSON.stringify(v, null, 2); } catch { return l; }
}

async function api(path, init = {}) {
  const c = nube.cfg, res = await fetch(`${c.url}/e/${c.space}${path}`, { ...init, headers: { "Content-Type": "application/json", Authorization: "Bearer " + c.token, ...(init.headers || {}) } });
  const j = await res.json().catch(() => ({})); if (!res.ok) throw Object.assign(Error(j.error || `HTTP ${res.status}`), { status: res.status }); return j;
}

// Los fallos que se reportan en el móvil se guardan aparte (store.js) hasta que llegan a reportes.
function absorbReports() {
  if (!caps.movil) return; let pend = []; try { pend = JSON.parse(ls.get("ca:reportes-pendientes") || "[]"); } catch {}
  if (!pend.length) return; let list = []; try { list = JSON.parse(ls.get("ca:reportes") || "[]"); } catch {}
  const ids = new Set(list.map(x => x.id)); ls.set("ca:reportes", JSON.stringify([...list, ...pend.filter(x => !ids.has(x.id)).map(x => ({ ...x, movil: true }))], null, 2)); ls.set("ca:reportes-pendientes", "[]");
}

// Baja lo nuevo, mezcla y sube lo cambiado. Devuelve los nombres que se han cambiado en este aparato.
export async function sincronizar({ pull = true } = {}) {
  if (busy) return busy;
  busy = (async () => {
    if (!nube.cfg) nube.cfg = await readConfig(); if (!nube.cfg) return [];
    const changed = [], dev = device(), st = await loadState(), before = JSON.stringify([st.seq, st.base]); absorbReports();
    if (pull) {
      const since = st.seq, snap = await api(`/datos?since=${since}`);
      for (const rec of snap.records || []) {
        const name = rec.k.slice(2); if (!isData(name) || !rec.v || typeof rec.v.t !== "string") continue;
        const remote = rec.v.t, local = await readLocal(name), base = st.base[name];
        if (local === remote) { st.base[name] = remote; continue; }
        const next = local == null || local === base ? remote : mergeText(base, local, remote);
        if (next !== local) { await writeLocal(name, next); changed.push(name); }
        st.base[name] = remote;
      }
      st.seq = snap.seq || since;
    }
    const out = [];
    for (const name of await localNames()) { const t = await readLocal(name); if (t != null && t !== st.base[name]) out.push({ name, t }); }
    for (let i = 0; i < out.length; i += 20) {
      const part = out.slice(i, i + 20);
      await api("/datos", { method: "POST", body: JSON.stringify({ changes: part.map(x => ({ k: "d:" + x.name, v: { t: x.t, at: Date.now(), dev } })) }) });
      part.forEach(x => { st.base[x.name] = x.t; });
    }
    if (JSON.stringify([st.seq, st.base]) !== before) await saveState();
    nube.ok = true; nube.error = ""; nube.last = Date.now();
    return changed;
  })().catch(e => { nube.ok = false; nube.error = e.message || String(e); console.warn("Nube:", nube.error); return []; }).finally(() => { busy = null; });
  return busy;
}

// Al arrancar (con un límite de tiempo, para no bloquear la app sin conexión) y después cada cierto tiempo.
// Si llegan cambios de otro aparato con la app en reposo, se recarga para no machacarlos con lo que hay en memoria.
export async function arrancarNube({ busyNow = () => false, every = 30000 } = {}) {
  nube.cfg = await readConfig(); if (!nube.cfg) return [];
  const first = await Promise.race([sincronizar(), new Promise(r => setTimeout(() => r(null), caps.movil ? 10000 : 6000))]);
  clearInterval(timer);
  const tick = async () => { if (document.visibilityState !== "visible" && !caps.movil && !caps.fondo) return; const quiet = !busyNow(); const got = await sincronizar({ pull: quiet }); if (got.length && quiet) location.reload(); };
  timer = setInterval(tick, every);
  if (caps.movil) document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") void tick(); else void sincronizar({ pull: false }); });
  if (caps.local) void relayClaude();
  return first || [];
}

// En el PC: atiende las preguntas que el móvil le hace a Claude (con la ventana abierta o, sin ella, desde la página en segundo plano).
async function relayClaude() {
  while (nube.cfg && caps.samp) {
    try {
      const { jobs } = await api("/ia/trabajos?wait=25");
      for (const job of jobs || []) void (async () => {
        let body; await api(`/ia/trabajos/${job.id}`, { method: "POST", body: JSON.stringify({ visto: true }) }).catch(() => {});
        try { const r = await caps.samp(job.prompt, { modelTier: job.tier || "default", json: !!job.json }); body = { text: job.json ? JSON.stringify(r) : (r?.text ?? String(r ?? "")) }; }
        catch (e) { body = { error: e.message || String(e) }; }
        await api(`/ia/trabajos/${job.id}`, { method: "POST", body: JSON.stringify(body) }).catch(() => {});
      })();
    } catch (e) { if (e.status === 401) return; await new Promise(r => setTimeout(r, 15000)); }
  }
}

// En el móvil: Claude a través del PC. Si el PC no está, se avisa (no se usa otro modelo).
export async function sampMovil(prompt, opts = {}) {
  if (!nube.cfg) nube.cfg = await readConfig();
  if (!nube.cfg) throw Error("Esto necesita el PC: vincula el móvil primero");
  let r;
  if (opts.profesora && !navigator.onLine) return geminiProfesora(prompt, opts);
  /* A la profesora no se le hace esperar: si el PC no contesta en 45 s (p. ej. se acaba de cerrar), contesta Gemini. */
  const ctl = new AbortController(), timer = opts.profesora ? setTimeout(() => ctl.abort(), 45000) : null; opts.signal?.addEventListener("abort", () => ctl.abort());
  try { r = await api("/ia", { method: "POST", body: JSON.stringify({ prompt, json: !!opts.json, tier: opts.modelTier || "default" }), signal: ctl.signal }); }
  catch (e) { if (opts.signal?.aborted) throw e; if (opts.profesora && (e.status === 503 || e.message === "pc" || !e.status)) return geminiProfesora(prompt, opts); throw Error(e.status === 503 || e.message === "pc" ? "Esto necesita el PC encendido" : `Sin conexión (${e.message})`); }
  finally { clearTimeout(timer); }
  if (r.error === "pc" && opts.profesora) return geminiProfesora(prompt, opts);
  if (r.error) throw Error(r.error === "pc" ? "El PC no ha contestado: comprueba que está encendido y vuelve a probar" : r.error);
  opts.onText?.({ text: r.text });
  return opts.json ? JSON.parse(String(r.text).replace(/^```(?:json)?\s*|\s*```$/g, "")) : { text: r.text };
}

// En el móvil, con el PC apagado, las preguntas a la profesora las contesta Gemini (texto) con las claves de la vinculación.
async function geminiProfesora(prompt, opts = {}) {
  let keys = []; try { keys = JSON.parse(localStorage.getItem("ca:movil:gemini") || "[]").filter(Boolean); } catch {}
  if (!keys.length) throw Error("El PC está apagado y no hay clave de Gemini: vuelve a vincular el móvil");
  let last = "";
  for (const model of ["gemini-flash-latest", "gemini-2.5-flash"]) for (const key of keys) {
    try {
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: "POST", signal: opts.signal, headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.4 } }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { last = j.error?.message || `HTTP ${res.status}`; if (res.status === 404) break; continue; }
      const text = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim();
      if (!text) { last = "respuesta vacía"; continue; }
      const out = text + "\n\n(responde Gemini: el PC está apagado)";
      opts.onText?.({ text: out }); return { text: out };
    } catch (e) { if (e.name === "AbortError") throw e; last = e.message || String(e); }
  }
  throw Error(`Ni el PC ni Gemini han contestado (${last})`);
}
