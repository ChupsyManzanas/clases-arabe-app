import { caps, paths } from "./sys.js";

const timers = new Map();
const queued = new Map();
const key = name => "ca:" + name;

async function ensureDir(path) { await caps.desk.fs.mkdir(path, { recursive: true }); }
function diskName(name) { return paths.datos + "\\" + name + ".json"; }

// Nada se da por guardado si no ha llegado al disco. Si falla una escritura, queda en localStorage y se reintenta;
// si falla una lectura se usa lo último conocido, nunca datos vacíos (que luego machacarían los buenos).
const PEND = "ca:pend:", REPS = "ca:reportes-pendientes";
const cache = new Map(), inflight = new Map(), failed = new Map(), chain = new Map();
const wait = ms => new Promise(r => setTimeout(r, ms));
const stash = (name, json, at) => { try { localStorage.setItem(PEND + name, JSON.stringify({ json, at })); } catch (e) { console.error("Sin sitio para guardar", name, e); } };

export async function load(name, def = null) {
  if (queued.has(name)) return JSON.parse(JSON.stringify(queued.get(name)));
  if (caps.desk?.fs) {
    const file = diskName(name); let error;
    for (let i = 0; i < 3; i++) {
      if (inflight.has(name)) return JSON.parse(inflight.get(name));
      if (failed.has(name)) return JSON.parse(failed.get(name).json);
      try {
        if (!await caps.desk.fs.exists(file)) return def;
        const raw = await caps.desk.fs.readFile(file, "utf8");
        try { const val = JSON.parse(raw); cache.set(name, raw); return val; } catch (e) { console.warn("Archivo dañado", file, e); return cache.has(name) ? JSON.parse(cache.get(name)) : def; }
      } catch (e) { error = e; if (i < 2) await wait(300); }
    }
    console.warn("No se pudo leer", file, error);
    if (cache.has(name)) return JSON.parse(cache.get(name));
    throw new Error("No hay conexión con el programa. Cierra la ventana y ábrela de nuevo.");
  }
  try { const raw = localStorage.getItem(key(name)); return raw === null ? def : JSON.parse(raw); } catch { return def; }
}

async function writeJson(name, json, at = Date.now()) {
  if (!caps.desk?.fs) { localStorage.setItem(key(name), json); return; }
  inflight.set(name, json);
  const run = (chain.get(name) || Promise.resolve()).then(async () => { await ensureDir(paths.datos); await caps.desk.fs.writeFile(diskName(name), json, "utf8"); });
  chain.set(name, run.catch(() => {}));
  try {
    await run; cache.set(name, json);
    if (failed.has(name) && failed.get(name).at <= at) { failed.delete(name); localStorage.removeItem(PEND + name); }
  } catch (e) {
    if (!failed.has(name) || failed.get(name).at <= at) { failed.set(name, { json, at }); stash(name, json, at); }
    throw e;
  } finally { if (inflight.get(name) === json) inflight.delete(name); }
}
const write = (name, obj) => writeJson(name, JSON.stringify(obj, null, 2));

export async function save(name, obj) {
  queued.set(name, obj);
  clearTimeout(timers.get(name));
  timers.set(name, setTimeout(() => { const val = queued.get(name); queued.delete(name); timers.delete(name); write(name, val).catch(e => console.error("No se pudo guardar", name, e)); }, 400));
}

export async function flush() {
  const writes = [];
  for (const [name, obj] of queued) { clearTimeout(timers.get(name)); writes.push(write(name, obj)); }
  queued.clear(); timers.clear(); await Promise.all(writes);
}

// Los fallos reportados se guardan primero en el navegador y solo se borran de ahí cuando están en el disco.
const pendingReports = () => { try { return JSON.parse(localStorage.getItem(REPS) || "[]"); } catch { return []; } };
async function flushReports() {
  const pend = pendingReports(); if (!pend.length || !caps.desk?.fs) return !pend.length;
  const file = diskName("reportes"), list = await caps.desk.fs.exists(file) ? JSON.parse(await caps.desk.fs.readFile(file, "utf8")) : [];
  const ids = new Set(list.map(x => x.id)), add = pend.filter(x => !ids.has(x.id));
  if (add.length) { await ensureDir(paths.datos); await caps.desk.fs.writeFile(file, JSON.stringify([...list, ...add], null, 2), "utf8"); }
  const done = new Set(pend.map(x => x.id)); localStorage.setItem(REPS, JSON.stringify(pendingReports().filter(x => !done.has(x.id))));
  return true;
}
let reportChain = Promise.resolve();
const syncReports = () => { const r = reportChain.then(flushReports); reportChain = r.catch(() => {}); return r; };
// true si el reporte ya está en el disco; false si se queda a la espera de recuperar la conexión.
export async function addReport(report) {
  localStorage.setItem(REPS, JSON.stringify([...pendingReports(), report]));
  try { return await syncReports(); } catch (e) { console.warn("Reporte pendiente de guardar", e); return false; }
}

// Al arrancar: pasa al disco lo que se quedó sin guardar en la ventana anterior, si es más reciente que el archivo.
export async function recoverPending() {
  if (!caps.desk?.fs?.mtime) return;
  for (const k of Object.keys(localStorage).filter(k => k.startsWith(PEND))) {
    const name = k.slice(PEND.length);
    try { const { json, at } = JSON.parse(localStorage.getItem(k)); JSON.parse(json); if (at > await caps.desk.fs.mtime(diskName(name))) await writeJson(name, json, at); localStorage.removeItem(k); }
    catch (e) { console.warn("No se pudo recuperar", name, e); }
  }
  try { await syncReports(); } catch (e) { console.warn("Reportes pendientes", e); }
}
if (typeof window !== "undefined") setInterval(() => {
  for (const [name, f] of failed) if (!queued.has(name) && !inflight.has(name)) writeJson(name, f.json, f.at).catch(() => {});
  if (pendingReports().length) syncReports().catch(() => {});
}, 5000);

export async function saveSession(md, fecha = new Date()) {
  const d = fecha instanceof Date ? fecha : new Date(fecha);
  const stamp = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}-${String(d.getHours()).padStart(2,"0")}${String(d.getMinutes()).padStart(2,"0")}`;
  const folder = paths.datos + "\\sesiones";
  if (caps.desk?.fs) { await ensureDir(folder); await caps.desk.fs.writeFile(folder + "\\" + stamp + ".md", md, "utf8"); }
  else localStorage.setItem(key("sesiones/" + stamp), md);
  return "datos\\sesiones\\" + stamp + ".md";
}

export async function loadUnit(id) {
  if (caps.desk?.fs) {
    const file = paths.datos + "\\unidades\\" + id + ".json";
    try { if (await caps.desk.fs.exists(file)) return JSON.parse(await caps.desk.fs.readFile(file, "utf8")); } catch (e) { console.warn("No se pudo leer", file, e); }
    return null;
  }
  try { const raw = localStorage.getItem(key("unidades/" + id)); return raw === null ? null : JSON.parse(raw); } catch { return null; }
}

export async function saveUnit(id, obj) {
  const json = JSON.stringify(obj, null, 2);
  if (caps.desk?.fs) { const folder = paths.datos + "\\unidades"; await ensureDir(folder); await caps.desk.fs.writeFile(folder + "\\" + id + ".json", json, "utf8"); }
  else localStorage.setItem(key("unidades/" + id), json);
}

if (typeof window !== "undefined") window.addEventListener("beforeunload", () => { const at = Date.now(); if (caps.desk?.fs) for (const [name, obj] of queued) stash(name, JSON.stringify(obj, null, 2), at); void flush().catch(() => {}); });
