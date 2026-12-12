let events;
// Avisa cuando se pierde (o vuelve) la conexión con el programa local.
const connListeners = new Set(); export function onConnection(fn) { connListeners.add(fn); }
const subscriptions = new Map(), lastClaude = {};
export function onEvent(type, fn) { if (!events) return; if (!subscriptions.has(type)) { subscriptions.set(type, new Set()); events.addEventListener(type, e => { let x; try { x = JSON.parse(e.data); } catch { return; } subscriptions.get(type)?.forEach(f => f(x)); }); } subscriptions.get(type).add(fn); if (type === "claude") Object.values(lastClaude).forEach(x => fn(x)); }
export function offEvent(type, fn) { subscriptions.get(type)?.delete(fn); }

export async function connectLocal() {
  if (globalThis.__CA_MOVIL__) return null; /* en el móvil no hay programa local */
  let token = new URLSearchParams(location.search).get("t") || sessionStorage.getItem("ca:token");
  if (token) { sessionStorage.setItem("ca:token", token); const u = new URL(location.href); u.searchParams.delete("t"); history.replaceState(null, "", u); }
  let ping;
  try { const r = await Promise.race([fetch("/api/ping"), new Promise((_, reject) => setTimeout(() => reject(Error("timeout")), 1500))]); ping = await r.json(); } catch { return null; }
  if (ping.app !== "clases-arabe" || !token) return null;
  const api = async (path, body = {}) => { const r = await fetch(path, { method: "POST", keepalive: path === "/api/proc/write", headers: { "Content-Type": "application/json", "X-Token": token }, body: JSON.stringify(body) }); const j = await r.json(); if (!r.ok) throw Error(j.error || `HTTP ${r.status}`); return j; };
  events = new EventSource(`/api/events?t=${encodeURIComponent(token)}${new URLSearchParams(location.search).get("fondo") === "1" ? "&fondo=1" : ""}`);
  events.onopen = () => connListeners.forEach(f => f(true)); events.onerror = () => connListeners.forEach(f => f(false));
  onEvent("claude", x => { lastClaude[x.tier] = x; });
  const processes = new Map();
  onEvent("proc", x => { const p = processes.get(x.name); if (!p) return; if (x.stream === "stdout") p.stdout.handlers.forEach(fn => fn(x.data + "\n")); else if (x.stream === "stderr") p.stderr.handlers.forEach(fn => fn(x.data + "\n")); else p.events.get("exit")?.forEach(fn => fn(x.data)); });
  const desk = { local: true, api, os: { homedir: () => ping.home }, fs: { exists: async path => (await api("/api/fs", { op: "exists", path })).data, readFile: async path => (await api("/api/fs", { op: "read", path })).data, writeFile: async (path, data) => api("/api/fs", { op: "write", path, data }), mkdir: async path => api("/api/fs", { op: "mkdir", path }), mtime: async path => (await api("/api/fs", { op: "mtime", path })).data },
    childProcess: { spawn(cmd, args = []) { const ix = args.findIndex(a => /(?:sensor|tts_server)\.py/.test(a)); const script = ix >= 0 ? args[ix] : ""; const name = script.includes("sensor.py") ? "sensor" : "tts"; const proc = { stdout: { handlers: [], on(e, fn) { if (e === "data") this.handlers.push(fn); } }, stderr: { handlers: [], on(e, fn) { if (e === "data") this.handlers.push(fn); } }, events: new Map(), stdin: { write: data => { const sent = proc._q.then(() => api("/api/proc/write", { name, data })); proc._q = sent.catch(() => {}); return sent; } }, _q: Promise.resolve(), on(e, fn) { if (!this.events.has(e)) this.events.set(e, []); this.events.get(e).push(fn); return this; }, kill: () => api("/api/proc/kill", { name }) }; processes.set(name, proc); api("/api/proc/start", { name, args: args.slice(ix + 1) }).catch(e => proc.events.get("error")?.forEach(fn => fn(e))); return proc; } }, shell: { showItemInFolder: () => api("/api/open", { what: "datos" }) }, app: { dock: { setIcon(url) { const icon = document.getElementById("favicon") || Object.assign(document.head.appendChild(document.createElement("link")), { id: "favicon", rel: "icon" }); icon.href = url; } } } };
  desk.childProcess.exec = () => Promise.reject(Error("exec no disponible en programa local"));
  const samp = async (prompt, opts = {}) => { const r = await fetch("/api/claude", { method: "POST", headers: { "Content-Type": "application/json", "X-Token": token }, body: JSON.stringify({ prompt, tier: opts.modelTier || "default", ...(opts.json ? { json: true } : {}) }), signal: opts.signal }); if (!r.ok) { let j = {}; try { j = await r.json(); } catch {} throw Error(j.error || `HTTP ${r.status}`); } const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "", text = "", json; while (true) { const { value, done } = await rd.read(); buf += dec.decode(value || new Uint8Array(), { stream: !done }); let n; while ((n = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, n); buf = buf.slice(n + 1); if (!line) continue; const e = JSON.parse(line); if (e.t === "text") { text = e.text; opts.onText?.({ text }); } else if (e.t === "done") { text = e.text ?? text; if (opts.json) json = e.json ?? JSON.parse(text); } else if (e.t === "error") throw Error(e.error); } if (done) break; } return opts.json ? json : { text }; };
  samp.json = (prompt, opts = {}) => samp(prompt, { ...opts, json: true });
  return { desk, samp, onEvent };
}
