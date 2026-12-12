export const WHISPER = "small";
import { webSttAvailable, startWebStt } from "./webstt.js";
import { pickMicId } from "./mic.js";

export const caps = { desk: null, samp: null };
caps.local = false;
import { connectLocal, onEvent as onLocalEvent, offEvent } from "./local.js";
export { onLocalEvent };
export const paths = { home: "", dir: "", py: "", pyTts: "", datos: "", audio: "", modelos: "" };
const listeners = new Map();
const errors = { sensor: [], tts: [] };
let sensorProc, ttsProc, webStt = null, ctrlState = {}, ctrlTimer, sensorSession = 0, restarted = false, saySeq = 0;
const pending = new Map();

export async function initCaps() {
  const local = await connectLocal();
  if (local) { caps.desk = local.desk; caps.samp = local.samp; caps.local = true; paths.home = await caps.desk.os.homedir(); paths.dir = paths.home + "\\clases-arabe"; paths.py = paths.dir + "\\venv\\Scripts\\python.exe"; paths.pyTts = paths.dir + "\\venv-tts\\Scripts\\python.exe"; paths.datos = paths.dir + "\\datos"; paths.audio = paths.dir + "\\audio"; paths.modelos = paths.dir + "\\modelos"; return caps; }
  if (typeof window === "undefined" || !window.claude) return caps;
  const timeout = new Promise(resolve => setTimeout(() => resolve(null), 12000));
  try {
    const result = await Promise.race([(async () => {
      const desk = await window.claude?.use("desktop");
      const samp = await window.claude?.use("sample");
      return { desk: desk?.fs ? desk : null, samp: typeof samp === "function" ? samp : null };
    })(), timeout]);
    if (result) {
      caps.desk = result.desk; caps.samp = result.samp;
      if (caps.desk) {
        paths.home = await caps.desk.os.homedir();
        paths.dir = paths.home + "\\clases-arabe";
        paths.py = paths.dir + "\\venv\\Scripts\\python.exe";
        paths.pyTts = paths.dir + "\\venv-tts\\Scripts\\python.exe";
        paths.datos = paths.dir + "\\datos"; paths.audio = paths.dir + "\\audio"; paths.modelos = paths.dir + "\\modelos";
      }
    }
  } catch { /* Runtime capabilities are optional. */ }
  return caps;
}

function emit(type, data) { for (const fn of listeners.get(type) || []) { try { fn(data); } catch (e) { console.error(e); } } }
function on(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); if (type === "stt") sttWanted(true); }
function off(type, fn) { listeners.get(type)?.delete(fn); if (type === "stt" && !listeners.get("stt")?.size) sttWanted(false); }
// El micrófono solo se transcribe mientras alguien escucha (clase clásica o botón «Hablar»).
// Los cascos Bluetooth pasan a modo llamada mientras su micrófono está abierto: el sensor solo lo abre al hablar y lo suelta 8 s después.
let headsetTimer = null;
function headsetMic(want) {
  if (!sensor.running) return; clearTimeout(headsetTimer);
  if (want && sensor.btPref !== "portatil") sensor.ctrl({ headset: true });
  else if (!want) headsetTimer = setTimeout(() => sensor.ctrl({ headset: false }), 8000);
}
function sttWanted(want) { headsetMic(want); if (webStt) webStt.want(want); else if (sensor.running) sensor.ctrl({ stt_on: want }); }
const EMPTY_KEY = "ca:stt-vacio", dayKey = () => new Date().toLocaleDateString("sv-SE");
let toWhisper = null;
function keepError(kind, line) { const a = errors[kind]; a.push(line); if (a.length > 30) a.shift(); console.warn(line); }
export function lastErrors(kind) { return [...(errors[kind] || [])]; }
function lines(proc, kind, event) {
  let buf = "";
  proc.stdout.on("data", chunk => {
    buf += chunk;
    let n;
    while ((n = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, n).trim(); buf = buf.slice(n + 1);
      if (!line) continue;
      try { const obj = JSON.parse(line); emit(event, obj); if (kind === "sensor") emit(obj.t, obj); else { emit("tts:" + obj.t, obj); if (obj.t === "start") tts.speaking = true; if (obj.t === "done") { tts.speaking = false; tts.lastEnd = performance.now(); const p = pending.get(obj.id); if (p) { pending.delete(obj.id); p({ stopped: !!obj.stopped }); } } } } catch { /* Ignore malformed stdout. */ }
    }
  });
  proc.stderr.on("data", chunk => String(chunk).split(/\r?\n/).filter(Boolean).forEach(s => keepError(kind, s)));
}
const mock = (kind) => typeof window !== "undefined" ? window.__MOCK__?.[kind] : null;

export const sensor = {
  ready: false, running: false, engine: "whisper", btPref: "cascos", on, off,
  // Los cascos tardan un momento en abrir su micrófono: lo que se diga antes se pierde.
  get waitingHeadset() { return sensor.btPref !== "portatil" && !!sensor.headsetDefault && !sensor.micBt; },
  get lang() { return ctrlState.lang || "ar"; },
  async start(lang = "auto") {
    const m = mock("sensor"); if (!caps.desk && m) return m.start?.(lang);
    if (!caps.desk && !caps.movil) throw new Error("Sin micrófono local: abre la app instalada");
    // Móvil: reconocimiento de voz de Chrome, abierto solo mientras alguien escucha.
    if (caps.movil) { if (sensor.running) return; sensor.engine = "edge"; sensor.running = true; ctrlState = { ...ctrlState, lang: ctrlState.lang || "ar" }; sensorSession++; webStt = startWebStt(emit, () => ctrlState.lang, () => pickMicId(sensor)); if (listeners.get("stt")?.size) webStt.want(true); return; }
    if (sensor.running) return;
    const sttPref = async () => { try { return JSON.parse(await caps.desk.fs.readFile(paths.dir + "\\datos\\ajustes.json", "utf8")).modelos?.stt || "edge"; } catch { return "edge"; } };
    sensor.engine = caps.local && webSttAvailable() && (await sttPref()) === "edge" && localStorage.getItem(EMPTY_KEY) !== dayKey() ? "edge" : "whisper";
    ctrlState = sensor.engine === "edge" ? { ...ctrlState, lang: ctrlState.lang || "ar" } : { ...ctrlState, lang };
    sensor.running = true;
    await writeScripts();
    const ctrlPath = paths.dir + "\\ctrl.json";
    if (!await caps.desk.fs.exists(ctrlPath)) await caps.desk.fs.writeFile(ctrlPath, JSON.stringify(ctrlState, null, 2), "utf8");
    sensor.ctrl({ headset: false });
    sensorSession++; restarted = false; sensor.ready = false;
    if (sensor.engine === "edge") { webStt = startWebStt(emit, () => ctrlState.lang, () => pickMicId(sensor)); if (listeners.get("stt")?.size) webStt.want(true); }
    else sensor.ctrl({ lang: "auto", stt_on: !!listeners.get("stt")?.size });
    const launch = () => {
      const args = ["-u", paths.dir + "\\sensor.py", "--lang", lang, "--ctrl", ctrlPath]; if (sensor.engine === "edge") args.push("--no-stt");
      sensorProc = caps.desk.childProcess.spawn(paths.py, args, { cwd: paths.dir });
      lines(sensorProc, "sensor", "sensor:event");
      sensorProc.on("exit", () => {
        if (!caps.local) sensor.running = false; // en local el servidor relanza el proceso
        sensor.ready = false; emit("exit", {});
        if (sensorSession && !restarted && !caps.local) { restarted = true; setTimeout(launch, 500); }
      });
      sensorProc.on("error", e => keepError("sensor", String(e)));
    };
    launch();
    toWhisper = () => { if (sensor.engine !== "edge" || !sensor.running) return; localStorage.setItem(EMPTY_KEY, dayKey()); sensor.engine = "whisper"; webStt?.stop(); webStt = null; sensor.ctrl({ stt_on: !!listeners.get("stt")?.size }); launch(); };
  },
  stop() { sensorSession = 0; sensor.ready = false; sensor.running = false; webStt?.stop(); webStt = null; if (mock("sensor") && !caps.desk) return mock("sensor").stop?.(); sensorProc?.kill(); sensorProc = null; },
  ctrl(obj) {
    if (!caps.desk && mock("sensor")) return mock("sensor").ctrl?.(obj);
    ctrlState = { ...ctrlState, ...obj }; clearTimeout(ctrlTimer);
    if (obj.lang !== undefined && webStt) webStt.setLang(ctrlState.lang);
    ctrlTimer = setTimeout(() => caps.desk?.fs.writeFile(paths.dir + "\\ctrl.json", JSON.stringify(ctrlState, null, 2), "utf8"), 150);
  },
  setLang(lang) { sensor.ctrl({ lang }); }
};
on("stt_ready", () => { sensor.ready = true; });
on("stt_empty", () => toWhisper?.());
on("mic", x => { sensor.mic = x.name || ""; sensor.micBt = !!x.bt; sensor.headsetDefault = !!x.def; sensor.btNames = x.btNames || []; });
on("err", x => { if (x.where === "edge-stt") { sensor.ready = false; keepError("sensor", x.msg); } });

export async function writeScripts() {
  if (!caps.desk || caps.local) return;
  for (const [url, dest] of [["sensor.py.txt", paths.dir + "\\sensor.py"], ["tts_server.py.txt", paths.dir + "\\tts_server.py"]]) {
    const text = await (await fetch(url)).text();
    if (!await caps.desk.fs.exists(dest) || await caps.desk.fs.readFile(dest, "utf8") !== text) await caps.desk.fs.writeFile(dest, text, "utf8");
  }
}

export function installCmd() {
  const q = s => `"${s}"`, v = paths.dir + "\\venv", vt = paths.dir + "\\venv-tts", m = paths.modelos;
  const steps = [`if not exist ${q(v)} python -m venv ${q(v)}`, `${q(v + "\\Scripts\\python.exe")} -m pip install faster-whisper sounddevice onnxruntime soundfile`, `if not exist ${q(vt)} python -m venv ${q(vt)}`, `${q(vt + "\\Scripts\\python.exe")} -m pip install kokoro-onnx sounddevice edge-tts piper-tts miniaudio`, `if not exist ${q(m)} mkdir ${q(m)}`];
  const get = (name, url) => `if not exist ${q(m + "\\" + name)} curl -L -o ${q(m + "\\" + name)} ${url}`;
  steps.push(get("kokoro-v1.0.int8.onnx", "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.int8.onnx"), get("voices-v1.0.bin", "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin"), get("ar_JO-kareem-medium.onnx", "https://huggingface.co/rhasspy/piper-voices/resolve/main/ar/ar_JO/kareem/medium/ar_JO-kareem-medium.onnx"), get("ar_JO-kareem-medium.onnx.json", "https://huggingface.co/rhasspy/piper-voices/resolve/main/ar/ar_JO/kareem/medium/ar_JO-kareem-medium.onnx.json"), get("silero_vad.onnx", "https://github.com/snakers4/silero-vad/raw/master/src/silero_vad/data/silero_vad.onnx"));
  steps.push(`${q(paths.py)} -c "from faster_whisper import WhisperModel as W; W('${WHISPER}',device='cpu',compute_type='int8')"`);
  return steps.join(" && ");
}
export async function installDeps(onLog = () => {}) {
  if (caps.local) return new Promise(async (resolve, reject) => { const fn = x => { if (x.line) onLog(x.line); if (typeof x.done === "boolean") { offEvent("install", fn); resolve({ ok: x.ok !== false, out: "" }); } }; onLocalEvent("install", fn); try { await caps.desk.api("/api/install"); } catch (e) { offEvent("install", fn); reject(e); } });
  const fs = caps.desk.fs;
  for (const p of [paths.dir, paths.datos, paths.audio, paths.modelos]) await fs.mkdir(p, { recursive: true });
  const r = await caps.desk.childProcess.exec(installCmd(), { cwd: paths.dir, timeout: 3600000 });
  onLog((r.stdout || "").slice(-5000)); return { ok: r.code === 0, out: r.stdout || "" };
}
export async function diag() {
  if (caps.local) { const r = await fetch("/api/diag", { headers: { "X-Token": sessionStorage.getItem("ca:token") } }); const items = await r.json(); return [{ id: "local", label: "Programa local", ok: true, detail: "Servidor 127.0.0.1" }, ...items]; }
  const checks = [];
  const add = (id, label, ok, detail) => checks.push({ id, label, ok, detail });
  add("desktop", "Escritorio Claude", !!caps.desk, caps.desk ? "Disponible" : "No disponible");
  add("sample", "Claude Sample", !!caps.samp, caps.samp ? "Disponible" : "No disponible");
  if (!caps.desk) return checks;
  const fs = caps.desk.fs;
  add("carpeta", "Carpeta de datos", await fs.exists(paths.dir), paths.dir);
  let p = await caps.desk.childProcess.exec("python --version", { cwd: paths.dir, timeout: 10000 }); add("python", "Python", p.code === 0, p.stdout || p.stderr);
  for (const [id,label,path] of [["venv","Entorno de transcripción",paths.py],["venv-tts","Entorno de voz",paths.pyTts]]) add(id,label,await fs.exists(path),path);
  for (const [id,label,name] of [["kokoro","Modelo Kokoro","kokoro-v1.0.int8.onnx"],["piper","Voz Piper","ar_JO-kareem-medium.onnx"],["vad","Modelo VAD","silero_vad.onnx"]]) add(id,label,await fs.exists(paths.modelos+"\\"+name),name);
  add("sensor", "Sensor", !!sensorProc, sensor.ready ? "Listo" : "Detenido / iniciando"); add("tts", "Voz TTS", !!ttsProc, tts.ready ? "Listo" : "Detenido / iniciando");
  return checks;
}

export const tts = {
  ready: false, running: false, speaking: false, lastEnd: 0, engines: null,
  on: (type, fn) => on("tts:" + type, fn), off: (type, fn) => off("tts:" + type, fn),
  async start() {
    const m = mock("tts"); if (!caps.desk && m) return m.start?.();
    if (!caps.desk) return;
    if (tts.running) return;
    tts.running = true;
    await writeScripts(); ttsProc = caps.desk.childProcess.spawn(paths.pyTts, ["-u", paths.dir + "\\tts_server.py"], { cwd: paths.dir });
    lines(ttsProc, "tts", "tts:event");
    ttsProc.on("error", e => keepError("tts", String(e)));
    ttsProc.on("exit", () => { if (!caps.local) { tts.running = false; ttsProc = null; } tts.ready = false; tts.speaking = false; for (const [id, r] of pending) { pending.delete(id); r?.({ stopped: true }); } });
  },
  stop() { tts.running = false; if (!caps.desk && mock("tts")) return mock("tts").stop?.(); ttsProc?.kill(); ttsProc = null; tts.ready = false; },
  say(lines, opts = {}) {
    const m = mock("tts"); if (!caps.desk && m) return m.say(lines, opts);
    const id = opts.id || "s" + (++saySeq);
    if (caps.desk && ttsProc) { pending.set(id, null); return new Promise(resolve => { pending.set(id, resolve); ttsProc.stdin.write(JSON.stringify({ cmd: "say", id, lines, ...opts }) + "\n"); }); }
    return new Promise(resolve => {
      const synth = typeof window !== "undefined" && window.speechSynthesis;
      if (!synth || !window.SpeechSynthesisUtterance) { resolve({ stopped: false }); return; }
      const queue = [...lines]; const next = () => { const x = queue.shift(); if (!x) { tts.speaking = false; tts.lastEnd = performance.now(); resolve({ stopped: false }); return; }
        const u = new SpeechSynthesisUtterance(x.text); u.lang = x.lang === "ar" ? "ar-SA" : "es-ES"; u.rate = x.speed || opts.speed || 1; tts.speaking = true; u.onend = next; u.onerror = next; synth.speak(u); }; next();
    });
  },
  play(id) { return command("play", { id }); }, drop(id) { return command("drop", { id }); }, cut() { return command("stop"); }, pause() { return command("pause"); }, resume() { return command("resume"); }, prefetch(lines) { return command("prefetch", { lines }); }
};
on("tts:ready", x => { tts.ready = true; tts.engines = x.engines; });
// Al cerrar la ventana se corta la voz en el acto (el servidor también la para cuando no queda ninguna ventana).
if (typeof window !== "undefined") window.addEventListener("pagehide", () => { try { tts.cut(); globalThis.speechSynthesis?.cancel?.(); } catch {} });
on("tts:salida", x => { tts.salida = String(x.name || "").replace(/^Auriculares \((.*)\)$/, "$1"); });
function command(cmd, data = {}) { const m = mock("tts"); if (!caps.desk && m) return m[cmd === "stop" ? "cut" : cmd]?.(data.id ?? data.lines); if (ttsProc) return ttsProc.stdin.write(JSON.stringify({ cmd, ...data }) + "\n"); }
