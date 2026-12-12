import { sensor, tts } from "./sys.js";
import { load } from "./store.js";

const ECHO_MS = 900;   // los auriculares Bluetooth suenan ~0,3 s después de enviarles el audio
const HALLU_AR = /^(?:ترجمة نانسي قنقر|اشتركوا? في القناة|شكرا للمشاهدة|الحمد لله|موسيقى|\[موسيقى\]|سبحان الله)[\s.,!؟…]*$/;
const HALLU_ES = /^(?:gracias(?: por ver(?: el v[ií]deo)?)?|subt[ií]tulos.*|suscr[ií]bete.*|m[uú]sica)[\s.,!?¡¿…]*$/i;
const CONT = new Set("y o pero porque que de el la un una en con و في من إلى على لكن لأن ثم أو".split(" "));
export const turnState = { listening: false, text: "" };
let active = null;

function unfinished(text) {
  const t = text.trim();
  if (/[，,;:…-]$/.test(t)) return true;
  return CONT.has((t.match(/[\p{L}]+$/u) || [""])[0].toLowerCase());
}
function silenceFor(text, base) {
  if (!text.trim()) return null;
  let ms = base + (unfinished(text) ? 1200 : 0) + (text.trim().split(/\s+/).length < 4 ? 800 : 0);
  return Math.min(6000, ms);
}
function ar(text) { return /[\u0600-\u06ff]/.test(text); }

export function listenTurn({ lang = "auto", maxMs = 120000, waitMs = 15000, base = null, onPartial } = {}) {
  if (active) finish(null);
  const started = performance.now();
  const task = { text: "", lang, ms: 0, dur: 0, lastFinalAt: 0, lastSpeech: 0, pending: false, heard: false, started, resolve: null };
  active = task; turnState.listening = true; turnState.text = "";
  const configured = base ?? (load("ajustes", {}).then(a => a?.silencio || 3000));
  task.promise = new Promise(resolve => { task.resolve = resolve; });
  task.cfg = Promise.resolve(configured).then(v => { task.base = Number(v) || 3000; });
  const onStt = m => {
    if (active !== task) return;
    const text = String(m?.text || "").trim();
    if (!m?.final) { task.pending = !!text; if (m?.eos && text) onPartial?.(text); return; }
    task.pending = false;
    if (text) onPartial?.(text);
    const segStart = performance.now() - (m.ms || 0) - (m.dur || 0);
    const speaking = !!tts.speaking || (!!tts.lastEnd && segStart <= tts.lastEnd + ECHO_MS);
    if (task.ending && (!text || HALLU_AR.test(text) || HALLU_ES.test(text))) return finish(null);
    if (!text || HALLU_AR.test(text) || HALLU_ES.test(text) || speaking && text.split(/\s+/).length <= 6 || tts.speaking) return;
    task.text = (task.text + " " + text).trim(); task.lang = m.lang || lang; task.ms = m.ms || 0; task.dur = m.dur || 0;
    task.lastFinalAt = performance.now(); turnState.text = task.text;
    if (task.ending) finish(result(task));
  };
  const onAudio = m => {
    if (active !== task) return;
    const voice = m?.vp != null ? m.vp > 0.5 : (m?.db > -45 && m?.f0 > 0);
    if (voice) { task.lastSpeech = performance.now(); task.heard = true; }
  };
  const keydown = e => {
    if (e.code !== "Space" || e.repeat) return;
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === "input" || tag === "textarea" || e.target?.isContentEditable) return;
    e.preventDefault(); forceEnd();
  };
  task.cleanup = () => { sensor.off("stt", onStt); sensor.off("a", onAudio); if (typeof document !== "undefined") document.removeEventListener("keydown", keydown); clearInterval(task.timer); };
  sensor.on("stt", onStt); sensor.on("a", onAudio);
  if (typeof document !== "undefined") document.addEventListener("keydown", keydown);
  task.timer = setInterval(async () => {
    await task.cfg;
    if (active !== task) return;
    const now = performance.now(), limit = silenceFor(task.text, task.base);
    if (now - started >= maxMs) return finish(task.text ? result(task) : null);
    if (!task.text.trim() && now - started >= waitMs && !task.heard) return finish(null);
    if (limit != null && !task.pending && now - task.lastFinalAt >= limit && now - task.lastSpeech >= limit) finish(result(task));
  }, 100);
  return task.promise;
}
function result(t) { return { text: t.text, lang: t.lang, ms: t.ms, dur: t.dur }; }
function finish(value) { const t = active; if (!t) return; active = null; turnState.listening = false; t.cleanup?.(); t.resolve?.(value); }
// El reconocimiento local tarda unos segundos: si ya has hablado, se espera a su texto en vez de perderlo (otra pulsación cancela).
export function forceEnd() {
  const t = active; if (!t) return;
  if (!t.text.trim() && t.heard && !t.ending && sensor.engine === "whisper") { t.ending = true; setTimeout(() => { if (active === t) finish(null); }, 15000); return; }
  finish(t.text.trim() ? result(t) : null);
}
export function typeTurn(text) { if (active) finish({ text: String(text), lang: ar(String(text)) ? "ar" : "es", typed: true }); }
export function stopTurn() { finish(null); }
