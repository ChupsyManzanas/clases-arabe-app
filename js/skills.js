import { tts, sensor } from "./sys.js";
import { load, save, loadUnit } from "./store.js";
import { due, review, canAsk, wordCount } from "./srs.js";
import { band } from "./plan.js";
import { askSample } from "./tutor.js";
import { listenTurn, forceEnd, turnState } from "./turn.js";
import { attachArabicKeyboard } from "./kbd.js";

const el = (tag, text, cls) => { const x = document.createElement(tag); if (text != null) x.textContent = text; if (cls) x.className = cls; return x; };
const btn = (label, fn, cls = "btn") => { const b = el("button", label, cls); b.type = "button"; b.addEventListener("click", fn); return b; };
const ar = (text, cls = "ar") => { const x = el("div", text, cls); x.dir = "rtl"; return x; };
const clear = x => { x.replaceChildren(); };
const today = () => new Date().toISOString();

export function normalizeAr(value) {
  return String(value || "").normalize("NFC").replace(/[\u064b-\u0652\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/[\p{P}\p{S}]/gu, " ").replace(/\s+/g, " ").trim();
}
// Letra a letra (sin vocales): marca en lo escrito lo que sobra o está mal y en la forma correcta lo que faltaba.
export function spellDiff(given, target) {
  const bare = t => [...String(t || "").normalize("NFC").replace(/[\u064b-\u0652\u0670\u0640]/g, "").replace(/\s+/g, " ").trim()], key = ch => ch.replace(/[أإآٱ]/, "ا").replace("ى", "ي").replace("ة", "ه");
  const a = bare(given), b = bare(target), L = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = key(a[i]) === key(b[j]) ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const inA = [], inB = []; let i = 0, j = 0;
  while (i < a.length && j < b.length) { if (key(a[i]) === key(b[j])) { inA.push([a[i++], 0]); inB.push([b[j++], 0]); } else if (L[i + 1][j] >= L[i][j + 1]) inA.push([a[i++], 1]); else inB.push([b[j++], 1]); }
  while (i < a.length) inA.push([a[i++], 1]); while (j < b.length) inB.push([b[j++], 1]);
  const paint = (parts, cls) => { const span = document.createElement("span"); span.className = `ar-diff ${cls}`; span.dir = "rtl"; let run = "", mark = 0; const flush = () => { if (!run) return; if (mark) { const m = document.createElement("mark"); m.textContent = run; span.append(m); } else span.append(run); run = ""; }; for (const [ch, m] of parts) { if (m !== mark || ch === " ") { flush(); mark = m; } run += ch; } flush(); return span; };
  return { given: paint(inA, "wrong-ar"), target: paint(inB, "right-ar"), same: !inA.some(x => x[1]) && !inB.some(x => x[1]) };
}
// La respuesta vale aunque falte o sobre la hamza (إسم / اسم), pero se avisa.
export function hamzaSlip(given, target) { const bare = s => String(s || "").normalize("NFC").replace(/[\u064b-\u0652\u0670\u0640]/g, "").replace(/ٱ/g, "ا").replace(/[\p{P}\p{S}]/gu, " ").replace(/\s+/g, " ").trim(); const a = bare(given), b = bare(target); return a !== b && /[أإ]/.test(a + b) && a.replace(/[أإ]/g, "ا") === b.replace(/[أإ]/g, "ا"); }
export function similarity(a, b, near = false) {
  const x = normalizeAr(a).split(" ").filter(Boolean), y = normalizeAr(b).split(" ").filter(Boolean);
  if (!x.length && !y.length) return 1;
  const same = near ? closeWord : (p, q) => p === q, row = Array(y.length + 1).fill(0);
  for (const w of x) { let prev = 0; for (let j = 1; j <= y.length; j++) { const old = row[j]; row[j] = same(w, y[j - 1]) ? prev + 1 : Math.max(row[j], row[j - 1]); prev = old; } }
  return 2 * row[y.length] / (x.length + y.length);
}
// Una palabra vale con una letra de diferencia (dos si es larga): «الحل» por «الحال» sí, «قاليلة» por «سيئة» no.
function edits(a, b) { let row = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; }
const closeWord = (a, b) => a === b || Math.min(a.length, b.length) >= 3 && edits(a, b) <= (Math.min(a.length, b.length) >= 6 ? 2 : 1);
// Correcta si casi todas las palabras están (todas en frases de 2 o 3); «casi» si alguna tiene una letra mal.
export function gradeWritten(given, target) { const score = similarity(given, target, true); return { ok: score >= .75, exact: similarity(given, target) >= .999, score }; }

// Ejercicios a medias: se guarda el punto exacto y, si se cierra la app o se sale, se sigue por ahí el mismo día.
const dayKey = () => new Date().toLocaleDateString("sv-SE");
const half = { get(k) { try { const d = JSON.parse(localStorage.getItem("ca:medias:" + k) || "null"); return d?.date === dayKey() ? d : null; } catch { return null; } }, set(k, v) { try { localStorage.setItem("ca:medias:" + k, JSON.stringify({ ...v, date: dayKey() })); } catch (e) { console.warn("Sin sitio para guardar el punto", e); } }, clear(k) { localStorage.removeItem("ca:medias:" + k); } };
const clock = () => globalThis.caActiveClock?.() || 0;

// unit: practicar las palabras de esa unidad (las menos dominadas primero) aunque hoy no les toque repaso.
// Las tres opciones falsas más parecidas a la buena: comparten palabras en árabe (هِيَ ... / عُمْرِي ...) o en español,
// tienen una longitud parecida y son de la misma unidad. Se elige al azar entre las seis más parecidas.
const words = s => String(s || "").toLocaleLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\(.*?\)/g, " ").split(/[^a-zñ\u0621-\u064a]+/).filter(w => w.length > 1);
export function lookAlikes(c, pool, n = 3) {
  const arW = new Set(words(normalizeAr(c.ar))), esW = new Set(words(c.es)), len = words(c.es).length, key = String(c.es || "").toLocaleLowerCase();
  const score = x => { const a = words(normalizeAr(x.ar)), e = words(x.es); return 3 * a.filter(w => arW.has(w)).length + 2 * e.filter(w => esW.has(w)).length + (x.unit && x.unit === c.unit ? 2 : 0) - Math.abs(e.length - len) * 1.3 + (e[0] && e[0] === words(c.es)[0] ? 1.5 : 0) + Math.random() * .8; };
  const senses = s => String(s || "").toLocaleLowerCase().split(/[\/;,()]/).map(t => words(t).join(" ")).filter(Boolean), taken = new Set(senses(c.es)), arKey = normalizeAr(c.ar);
  const seen = new Set([key]), cands = pool.filter(x => { const k = String(x.es || "").toLocaleLowerCase(), xs = senses(x.es); if (!x.es || seen.has(k) || words(x.es).join(" ") === words(c.es).join(" ") || xs.some(t => taken.has(t)) || (x.ar && normalizeAr(x.ar) === arKey)) return false; seen.add(k); xs.forEach(t => taken.add(t)); return true; }).map(x => [score(x), x.es]).sort((a, b) => b[0] - a[0]).slice(0, 6).map(x => x[1]);
  for (let j = cands.length - 1; j > 0; j--) { const k = Math.floor(Math.random() * (j + 1)); [cands[j], cands[k]] = [cands[k], cands[j]]; }
  return cands.slice(0, n);
}
export async function runReview(container, { max = 40, unit = null, title = null, ids = null, theory = null, onDone = () => {} } = {}) {
  const spot = ids ? "debiles" : unit ? `vocabulario:${unit}` : "repaso";
  const token = {}; container._reviewToken = token; const active = () => container._reviewToken === token;
  const data = await load("srs", { cards: [] }); if (!active()) return;
  const pool = data.cards || [], dueNow = new Set(due(pool).map(c => c.id)), askable = canAsk(pool), original = (ids ? pool.filter(c => ids.includes(c.id) && askable(c)) : unit ? pool.filter(c => c.unit === unit && askable(c)).sort((a, b) => (dueNow.has(b.id) - dueNow.has(a.id)) || (a.stab || 0) - (b.stab || 0)) : due(pool)).slice(0, max), queue = original.slice(); let total = original.length;
  // Opciones: frases de la misma familia (misma estructura, mismas palabras, misma unidad) para que no se descarten con saber una sola palabra.
  const distractors = new Map(); const addD = (x, unitId) => { if (x?.es && !distractors.has(x.es.toLocaleLowerCase())) distractors.set(x.es.toLocaleLowerCase(), { es: x.es, ar: x.ar || "", unit: x.unit || unitId || "" }); };
  (data.cards || []).forEach(c => addD(c));
  for (const id of new Set((data.cards || []).map(c => c.unit).filter(Boolean))) { try { const u = await loadUnit(id); (u?.vocab || []).forEach(x => addD(x, id)); } catch {} }
  ["hola", "gracias", "casa", "agua", "libro", "mañana", "coche", "comida", "escuela", "trabajo", "amigo", "ciudad"].forEach(es => addD({ es }));
  if (!active()) return;
  // El teclado árabe sale abierto; si el alumno lo cierra, sigue cerrado (también otro día) hasta que lo vuelva a abrir.
  let kbdOpen = localStorage.getItem("ca:teclado") !== "0";
  let i = 0, correct = 0; const failed = [], repeated = new Set(), firstAnswered = new Set();
  // Punto guardado: se recuperan la cola, la tarjeta, los aciertos y el tiempo.
  const shown = !!container.offsetParent; let t0 = clock(), msBefore = 0; const ms = () => msBefore + clock() - t0, byId = new Map(pool.map(c => [c.id, c])), cards = list => (list || []).map(id => byId.get(id)).filter(Boolean);
  const saved = half.get(spot), resumed = !!saved && saved.i > 0 && saved.i < saved.queue.length && saved.queue.every(id => byId.has(id));
  if (resumed) { queue.splice(0, queue.length, ...cards(saved.queue)); i = saved.i; correct = saved.correct; total = saved.total; msBefore = saved.ms || 0; failed.push(...cards(saved.failed)); cards(saved.repeated).forEach(c => repeated.add(c)); cards(saved.answered).forEach(c => firstAnswered.add(c)); }
  const keepSpot = () => { const id = c => c.id; if (i < queue.length) half.set(spot, { queue: queue.map(id), i, correct, total, ms: ms(), failed: failed.map(id), repeated: [...repeated].map(id), answered: [...firstAnswered].map(id) }); else half.clear(spot); };
  // Corta el audio anterior antes de sonar el siguiente: nunca dos audios encadenados al pasar rápido de tarjeta.
  const voiced = card => ({ text: spokenVowels(card.ar, card.tr), lang: "ar", speed: 0.85 });
  const say = card => Promise.resolve().then(() => { try { tts.cut?.(); globalThis.speechSynthesis?.cancel?.(); } catch {} return tts.say([voiced(card)]); }).catch(() => {});
  // Los audios de la tanda se preparan al empezar: una tarjeta con texto nuevo ya no tarda en sonar.
  try { void tts.prefetch?.(queue.slice(i).map(voiced)); } catch {}
  const progress = () => { container._card = queue[i] || null; container.dispatchEvent(new CustomEvent("review-progress", { bubbles: true, detail: { left: Math.max(0, queue.length - i), done: i, answered: firstAnswered.size, correct, cards: data.cards } })); };
  const feedback = (c, ok, given) => { const box = el("div", ok ? "¡Correcto!" : given === null ? "No lo sabías" : "Incorrecto", `fb ${ok ? "ok" : "bad"}`); if (!ok && typeof given === "string" && given) { const p = el("p", "Tu respuesta: "); p.append(el("span", given, "wrong")); box.append(p); } if (ok && typeof given === "string") { if (hamzaSlip(given, c.ar)) box.append(el("p", "Ojo con la hamza: compara la alif de tu respuesta con la de abajo.", "muted")); else if (/[\u0621-\u064A]/.test(given) && !gradeWritten(given, c.ar).exact) { const d = spellDiff(given, c.ar); if (!d.same) { const p = el("p", "Casi: revisa la ortografía (en color, lo que cambia). Escribiste ", "muted spell-diff"); p.append(d.given, " · se escribe ", d.target); box.append(p); } } } container.append(box, ar(c.ar, "ar good")); if (c.tr) container.append(el("p", c.tr, "good")); container.append(el("p", c.es, "good")); };
  container.tabIndex = 0;
  const keyHandler = e => { if (!active() || e.repeat) return; const k = e.key, grades = container.querySelector(".grades"), typing = /^(INPUT|TEXTAREA)$/.test(e.target?.tagName || ""); if (k === " " && !typing) { const again = container.querySelector(".again"); if (again) { e.preventDefault(); again.click(); return; } } if (grades && (k === "2" || k.toLowerCase() === "d")) { const b = grades.querySelector(".hard"); if (b) { e.preventDefault(); b.click(); return; } } if ((k === "0" || k.toLowerCase() === "n") && container.querySelector(".nose:not(:disabled)")) { container.querySelector(".nose:not(:disabled)").click(); return; } if (/^[1-4]$/.test(k)) { const b = container.querySelectorAll(".opt:not(:disabled)")[Number(k) - 1]; if (b) b.click(); } else if (k === "Enter") { e.preventDefault(); const b = container.querySelector(".done-go") || grades?.querySelector(".pri") || grades?.querySelector('[data-grade="3"]') || grades?.querySelector("button"); if (b) b.click(); } };
  container.onkeydown = keyHandler;
  const docKeys = e => { if (!active()) return document.removeEventListener("keydown", docKeys); if ((e.target === document.body || e.target === document.documentElement) && container.offsetParent) keyHandler(e); };
  document.addEventListener("keydown", docKeys);
  const finish = () => { if (!active()) return; progress(); clear(container); container.append(el("h2", "Repaso terminado"), el("p", `Repaso terminado: ${correct} de ${total} correctas`)); if (failed.length) { container.append(el("h3", "Palabras para repasar")); [...new Map(failed.map(c => [c.ar, c])).values()].forEach(c => container.append(el("p", `${c.ar} · ${c.es}`))); } container.append(btn("Continuar (Intro)", () => { if (active()) onDone({ n: total, correct, ms: ms() }); }, "btn pri done-go")); container.focus({ preventScroll: true }); };
  const step = () => {
    if (!active()) return; clear(container);
    if (i >= queue.length) return finish();
    progress();
    const c = queue[i], listening = c.kind === "escuchar", saying = c.kind === "decir";
    const head = el("div", null, "review-head"), pbar = el("div", null, "progress"), fill = el("i"); fill.style.width = `${Math.min(100, (i + 1) / Math.max(1, queue.length) * 100)}%`; pbar.append(fill); head.append(el("span", `${Math.min(i + 1, queue.length)} / ${queue.length}`), pbar, el("span", `Correctas: ${correct}`)); container.append(head);
    if (listening) { container.append(el("p", "Escucha y elige qué significa")); const again = btn("Escuchar otra vez (Espacio)", () => { if (active()) void say(c); }, "btn again"); container.append(again); void say(c); }
    else if (!saying) container.append(ar(c.ar, "ar big"), el("p", "¿Qué significa?"));
    if (!saying) {
      const opts = [c.es, ...lookAlikes(c, [...distractors.values()])]; for (let j = opts.length - 1; j > 0; j--) { const k = Math.floor(Math.random() * (j + 1)); [opts[j], opts[k]] = [opts[k], opts[j]]; }
      const box = el("div", null, "row"), answered = { yes: false }; container.append(box);
      const answer = (v, given) => { if (!active() || answered.yes) return; answered.yes = true; const ok = v === c.es; [...box.children].forEach((b, n) => { b.disabled = true; if (opts[n] === c.es) b.classList.add("ok"); else if (given !== null && opts[n] === given) b.classList.add("bad"); }); nose.disabled = true; if (!firstAnswered.has(c)) { firstAnswered.add(c); if (ok) correct++; else failed.push(c); } feedback(c, ok, given); void say(c); grade(c, ok ? 3 : 1, ok); };
      opts.forEach((v, j) => box.append(btn(`${j + 1}. ${v}`, () => answer(v, v), "btn opt")));
      const nose = btn("No lo sé", () => answer(null, null), "btn nose"); container.append(nose);
      const f = document.activeElement; if (!container.contains(f) || f === document.body) container.focus({ preventScroll: true });
    } else if (saying && wordCount(c.ar) > 3 && (c.reps || 0) < 2) {
      // Frase larga y aún nueva: se monta ordenando sus palabras. En cuanto la ha acertado dos veces, se escribe entera como las demás.
      const q = el("p", "Ordena las palabras para decirlo en árabe: "); q.append(el("b", c.es || "")); container.append(q);
      const target = String(c.ar).split(/\s+/).filter(Boolean), tiles = target.map((w, k) => ({ w, k })), picked = [];
      for (let t = 0; t < 8; t++) { tiles.sort(() => Math.random() - .5); if (tiles.some((x, j) => x.w !== target[j])) break; }
      const line = el("div", null, "order-line"), pool = el("div", null, "order-bank"); line.dir = "rtl"; pool.dir = "rtl";
      const locked = () => !!container.querySelector(".grades");
      const paint = () => { line.replaceChildren(...picked.map((t, j) => btn(t.w, () => { if (locked()) return; picked.splice(j, 1); paint(); }, "chip ar"))); if (!picked.length) line.append(el("span", "Toca las palabras en orden", "muted")); pool.replaceChildren(...tiles.filter(t => !picked.includes(t)).map(t => btn(t.w, () => { if (locked()) return; picked.push(t); paint(); }, "chip ar"))); };
      const checkOrder = noIdea => { if (!active() || locked()) return; const given = noIdea ? null : picked.map(t => t.w).join(" "), ok = !noIdea && picked.length === target.length && picked.every((t, j) => t.w === target[j]); if (!firstAnswered.has(c)) { firstAnswered.add(c); if (ok) correct++; else failed.push(c); } go.disabled = true; nose.disabled = true; feedback(c, ok, given); void say(c); grade(c, ok ? 3 : 1, ok); };
      const go = btn("Comprobar", () => checkOrder(false), "btn pri"), nose = btn("No lo sé", () => checkOrder(true), "btn nose"), row = el("div", null, "row"); row.append(go, nose);
      paint(); container.append(line, pool, row);
    } else {
      const q = el("p", "Escribe o di en árabe: "); q.append(el("b", c.es || "")); container.append(q); const input = el("input"); input.type = "text"; input.placeholder = "Escribe tu respuesta en árabe"; input.dir = "rtl"; const kbd = attachArabicKeyboard(input), entry = el("div", null, "entry"); entry.append(input, btn("Enviar", () => check(false), "btn pri"), kbd.button); kbd.setOpen(kbdOpen); kbd.button.addEventListener("click", () => { kbdOpen = kbd.isOpen(); localStorage.setItem("ca:teclado", kbdOpen ? "1" : "0"); }); container.append(entry, kbd); setTimeout(() => { if (active()) input.focus(); });
      const check = async noIdea => { if (!active() || container.querySelector(".grades")) return; kbd.setOpen(false); const given = noIdea ? null : input.value, graded = noIdea ? null : gradeWritten(input.value, c.ar), score = graded?.score || 0, ok = !!graded?.ok; if (!firstAnswered.has(c)) { firstAnswered.add(c); if (ok) correct++; else failed.push(c); } feedback(c, ok, given); void say(c); grade(c, score >= .5 ? (score >= .8 ? 3 : 2) : 1, ok); };
      input.addEventListener("keydown", e => { if (e.key !== "Enter" || e.repeat) return; e.preventDefault(); e.stopPropagation(); const next = container.querySelector(".grades .pri"); if (next) next.click(); else void check(false); });
      // «Hablar» se pone en rojo mientras escucha (en árabe); otra pulsación termina; lo que va oyendo aparece en la caja.
      const talk = btn("Hablar", async () => { if (talk.classList.contains("listening")) { forceEnd(); if (turnState.listening) talk.textContent = "Transcribiendo…"; return; } const prev = sensor.lang, hint = input.placeholder; sensor.setLang("ar"); talk.classList.add("listening"); const label = () => { if (talk.textContent !== "Transcribiendo…") talk.textContent = sensor.waitingHeadset ? "Conectando el micro de los cascos…" : "● Escuchando… pulsa para terminar"; }; label(); sensor.on("mic", label); try { const r = await listenTurn({ lang: "ar", base: 1500, onPartial: t => { if (active()) input.value = t; } }); if (!active()) return; if (r?.text) input.value = r.text; else { input.placeholder = "No te he oído: prueba otra vez o escribe"; setTimeout(() => { input.placeholder = hint; }, 4000); } } finally { sensor.off("mic", label); if (prev && prev !== "ar") sensor.setLang(prev); talk.classList.remove("listening"); talk.textContent = "Hablar"; if (active()) input.focus(); } }, "btn talk");
      entry.append(talk, btn("No lo sé", () => check(true), "btn"));
    }
  };
  const grade = (c, suggested, ok) => { if (!active()) return; const box = el("div", null, "row grades"); container.append(box); const f = document.activeElement; if (!container.contains(f) || f.disabled) container.focus({ preventScroll: true }); const saveGrade = async n => { if (!active()) return; const ix = data.cards.findIndex(x => x.id === c.id); if (ix >= 0) data.cards[ix] = review(c, n); if (n === 1 && !repeated.has(c)) { repeated.add(c); queue.push(c); } i++; keepSpot(); await save("srs", data); if (!active()) return; step(); }; if (!ok) { box.append(btn("Siguiente (Intro)", () => saveGrade(1), "btn pri")); progress(); return; }
    let hardOn = suggested === 2; const hard = btn("", () => { hardOn = !hardOn; paintHard(); }, "btn hard"), paintHard = () => { hard.textContent = `${hardOn ? "☑" : "☐"} Difícil (D)`; hard.classList.toggle("on", hardOn); hard.setAttribute("aria-pressed", String(hardOn)); };
    paintHard(); box.append(btn("Siguiente (Intro)", () => saveGrade(hardOn ? 2 : 3), "btn pri"), hard); progress(); };
  clear(container); container.append(el("h2", title || "Repaso"));
  if (resumed) {
    container.append(el("p", `Lo dejaste en la tarjeta ${i + 1} de ${queue.length}, con ${correct} correctas de ${firstAnswered.size}. Sigues justo por ahí.`), btn("Seguir donde lo dejé (Intro)", () => { if (active()) { if (!shown) t0 = clock(); step(); } }, "btn pri done-go"));
    if (container.offsetParent) container.focus({ preventScroll: true }); return;
  }
  // Antes de las preguntas: la teoría de la unidad y las palabras nuevas (aún no vistas en el repaso), para estudiarlas primero.
  const strip = s => String(s || "").replace(/[\u064B-\u0652\u0670\u0640]/g, "").replace(/^ال/, "").trim();
  const fresh = original.filter(c => !c.reps).slice(0, 8), unitIds = [...new Set((unit ? [unit] : fresh.map(c => c.unit)).filter(Boolean))].slice(0, 2);
  if (fresh.length || theory || unit) {
    const intro = el("section", null, "intro"); intro.append(el("h3", theory ? "Lo que más te cuesta" : "Antes de empezar")); container.append(intro);
    if (theory) { const t = el("p", "Samira está preparando la explicación…", "intro-theory"); intro.append(t); Promise.resolve(theory(x => { if (active() && x) t.textContent = x; })).then(x => { if (active() && x) t.textContent = x; }, e => { t.textContent = `No he podido preparar la explicación: ${e.message || e}`; }); }
    const frases = [];
    for (const id of unitIds) { try { const u = await loadUnit(id); if (!active()) return; frases.push(...(u?.frases || [])); if (u?.gramatica && !theory) { const d = el("details", null, "intro-more"); d.open = id === unitIds[0]; d.append(el("summary", `${id} · ${u.titulo_es || ""}`, "intro-unit"), el("p", u.gramatica, "intro-theory")); intro.append(d); } } catch {} }
    if (fresh.length) { intro.append(el("p", "Palabras nuevas: pulsa cada una para oírla y fíjate en cómo se escribe antes de las preguntas.", "muted")); const grid = el("div", null, "intro-words");
      fresh.forEach(c => { const w = btn("", () => void say(c), "intro-word"); w.append(ar(c.ar), el("span", c.tr || "", "muted"), el("b", c.es)); const k = strip(c.ar), ex = k.length > 1 && frases.find(f => strip(f.ar).includes(k)); if (ex) { w.title = `${ex.ar}\n${ex.es}`; w.append(el("small", `Ej.: ${ex.es}`, "muted")); } grid.append(w); }); intro.append(grid); }
  }
  if (!total) { container.append(el("p", ids ? "Ahora no hay tarjetas falladas que repasar." : "No tienes tarjetas pendientes hoy."), btn("Continuar (Intro)", () => { if (active()) onDone({ n: 0, correct: 0 }); }, "btn pri done-go")); return; }
  const introShown = !!container.querySelector(".intro");
  container.append(el("p", ids ? `${total} tarjetas que has fallado otras veces: van ahora, después de la explicación.` : unit ? `${total} palabras de ${unit}, empezando por las que menos dominas, aunque hoy no les toque repaso.` : `Tienes ${total} tarjetas pendientes.`));
  if (!introShown) container.append(el("p", "Escuchar: oirás una palabra en árabe y eliges qué significa. Leer: ves la palabra escrita y eliges su significado. Decir: ves el español y escribes o dices la palabra en árabe."));
  container.append(btn(introShown ? "Empezar las preguntas (Intro)" : "Empezar repaso (Intro)", () => { if (active()) { if (!shown) t0 = clock(); step(); } }, "btn pri done-go"));
}

async function askJson(prompt) {
  const raw = await askSample(prompt, { modelTier: "default", json: true });
  if (typeof raw !== "string") return raw;
  return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
}
const spec = (kind, level) => kind === "co" ? (level === 1 ? "anuncios, diálogos breves, mensajes telefónicos y temas cotidianos" : "noticias, entrevistas e informes") : (level === 1 ? "avisos, señales, correos breves y anuncios" : "párrafos de noticias y opiniones");
const BANK_V = 4;   // v4: como en las guías del SLP: título, frase incompleta con «...» y opciones أ ب ج د que la completan
// v3: pregunta y opciones en árabe · v2: N1 solo con el vocabulario ya estudiado y textos muy cortos (los ítems anteriores eran de anuncios de tren y tienda)
const promptBeginner = (kind, vocab) => `Genera 8 ítems de comprensión ${kind === "co" ? "ORAL (el texto se escuchará)" : "ESCRITA (el texto se leerá)"} para un alumno PRINCIPIANTE ABSOLUTO de árabe (A1 inicial) que prepara el SLP nivel 1.
Usa EXCLUSIVAMENTE este vocabulario que ya ha estudiado (árabe = español):
${vocab}
Solo puedes añadir partículas y palabras muy básicas: وَ، فِي، مِنْ، هٰذَا، هٰذِهِ، أَنَا، أَنْتَ، أَنْتِ، هُوَ، هِيَ، نَعَمْ، لَا y los números del 1 al 10. Nada de anuncios de tren o de tienda, noticias ni vocabulario fuera de la lista.
Cada texto: un diálogo de 2 a 4 intervenciones muy cortas o 1-2 frases, entre 6 y 20 palabras en total, plenamente vocalizado. Como en el examen SLP, la pregunta y las opciones van EN ÁRABE, plenamente vocalizadas y muy cortas, con el mismo vocabulario (puedes usar مَنْ، مَا، أَيْنَ، كَيْفَ، هَلْ). Como en el examen, cada texto lleva un título muy corto y la pregunta es el comienzo de una frase sobre el texto que termina en «...» (por ejemplo «إِنَّ أَبِي...» o «صَدِيقِي...»): las cuatro opciones la completan. La respuesta correcta aparece tal cual en el texto.
Devuelve solo JSON: {"items":[{"id":"","kind":"${kind}","level":1,"texto":"árabe vocalizado","titulo":"título muy corto en árabe vocalizado","pregunta":"comienzo de frase en árabe vocalizado que termina en ...","pregunta_es":"su traducción","opciones":["árabe","árabe","árabe","árabe"],"opciones_es":["traducción","traducción","traducción","traducción"],"correcta":0,"explicacion":"en español, con la frase clave traducida"}]}. Cuatro opciones; una sola correcta.`;
async function studiedVocab() {
  const cards = (await load("srs", { cards: [] })).cards || [], seen = new Map();
  for (const c of cards) if (c.ar && c.es && !seen.has(c.ar)) seen.set(c.ar, c.es);
  return [...seen].slice(-120).map(([a, e]) => `${a} = ${e}`).join("\n");
}
const inflight = new Map();
const promptBank = (kind, level) => `Genera 10 ítems para práctica SLP de comprensión ${kind.toUpperCase()} nivel ${level}. Contextos: ${spec(kind, level)}. Devuelve solo JSON: {"items":[{"id":"","kind":"${kind}","level":${level},"texto":"árabe${level === 1 ? " plenamente vocalizado" : " sin harakat"}","titulo":"título corto en árabe","pregunta":"comienzo de frase en árabe que termina en ...","pregunta_es":"su traducción","opciones":["árabe","árabe","árabe","árabe"],"opciones_es":["traducción","traducción","traducción","traducción"],"correcta":0,"explicacion":"en español","usado":0}]}. Texto aproximado ${level === 1 ? "35" : "70"} palabras. Como en el examen SLP, todo en árabe${level === 1 ? " vocalizado" : ""}: cada texto lleva un título corto y la pregunta es el comienzo de una frase sobre el texto terminado en «...»; las cuatro opciones la completan. Una respuesta correcta; distractores plausibles y basados en el texto.`;
// Pulsaciones simultáneas reciben los mismos ítems: los intentos descartados no gastan ejercicios del banco.
const calls = new Map();
export function getItems(kind, level, n) {
  const key = `${kind}${level}${n}`;
  if (!calls.has(key)) calls.set(key, takeItems(kind, level, n).finally(() => calls.delete(key)));
  return calls.get(key);
}
async function takeItems(kind, level, n) {
  const bank = await load("banco", { co: [], ce: [] }); bank[kind] ||= [];
  const fits = x => !x.usado && x.level === level && x.v === BANK_V;
  let unused = bank[kind].filter(fits);
  if (unused.length < n) {
    // Varias pulsaciones seguidas comparten la misma generación en vez de lanzar una cada una.
    const key = `${kind}${level}`;
    if (!inflight.has(key)) inflight.set(key, (async () => { const vocab = level === 1 ? await studiedVocab() : "";
      const result = await askJson(level === 1 && vocab ? promptBeginner(kind, vocab) : promptBank(kind, level)), generated = (result.items || []).filter(x => x?.texto && Array.isArray(x.opciones) && x.opciones.length === 4);
      if (!generated.length) { console.warn("banco vacío", JSON.stringify(result).slice(0, 800)); throw new Error("Claude no ha devuelto ejercicios válidos"); }
      const stamp = Date.now(); return generated.map((x, i) => ({ ...x, id: `${kind}-${level}-${stamp}-${i}`, kind, level, v: BANK_V, usado: 0 })); })().finally(() => inflight.delete(key)));
    const made = await inflight.get(key), have = new Set(bank[kind].map(x => x.id));
    bank[kind].push(...made.filter(x => !have.has(x.id))); await save("banco", bank); unused = bank[kind].filter(fits);
  }
  const items = unused.slice(0, n);
  for (const item of items) item.usado = (item.usado || 0) + 1;
  await save("banco", bank); return items;
}

function questionView(container, item, state, { explain = true } = {}) {
  const q = el("section", null, "card"); container.append(q);
  if (item.titulo) q.append(ar(item.titulo, "ar q-title"));
  if (item.kind === "ce") q.append(ar(item.texto));
  const isAr = s => /[\u0600-\u06ff]/.test(String(s || "")), qAr = isAr(item.pregunta), qEl = qAr ? ar(item.pregunta, "ar q-ar") : el("p", item.pregunta); q.append(qEl);
  // Las cuatro opciones iguales y alineadas: en una fila si son cortas, en una columna si alguna es larga.
  const long = item.opciones.some(o => String(o).length > 30), opts = el("div", null, `row q-opts ${long ? "q-col" : "q-row"}${item.opciones.some(isAr) ? " q-rtl" : ""}`); q.append(opts);
  const reveal = (idx, noIdea = false) => { if (state.answered) return; state.answered = true; state.correct += !noIdea && idx === item.correcta ? 1 : 0;
    [...opts.children].forEach((b, j) => { b.disabled = true; if (j === item.correcta) b.classList.add("ok"); else if (!noIdea && j === idx) b.classList.add("bad"); }); nose.disabled = true;
    const fb = el("div", noIdea ? "No lo sabías. La respuesta correcta es:" : idx === item.correcta ? "¡Correcto! La respuesta correcta es:" : "Incorrecto. La respuesta correcta es:", `fb ${!noIdea && idx === item.correcta ? "ok" : "bad"}`); fb.append(mixedLines(`${item.opciones[item.correcta]}${item.opciones_es?.[item.correcta] ? `\n${item.opciones_es[item.correcta]}` : ""}`, "mx good")); if (qAr && item.pregunta_es) fb.append(el("p", `Pregunta: ${item.pregunta_es}`, "muted")); if (item.opciones_es) [...opts.children].forEach((b, j) => { if (item.opciones_es[j]) b.title = item.opciones_es[j]; b.append(el("small", item.opciones_es[j] || "", "opt-es")); }); q.append(fb);
    const more = el("div", null, "q-after"); more.append(ar(item.texto, "ar q-text")); if (explain && item.explicacion) more.append(mixedLines(item.explicacion, "mx muted")); const go = el("div", null, "fb-col"); go.append(fb, btn("Siguiente (Intro)", () => state.advance(), "btn pri")); const after = el("div", null, "q-result"); after.append(go, more); q.append(after); after.scrollIntoView?.({ block: "nearest" }); };
  item.opciones.forEach((v, idx) => { const b = btn("", () => reveal(idx), `opt${isAr(v) ? " opt-ar" : ""}`); const n = el("span", null, "opt-n"); if (isAr(v)) n.append(el("b", "أبجد"[idx] || ""), el("kbd", String(idx + 1))); else n.textContent = `${idx + 1}.`; b.append(n, el("span", v, isAr(v) ? "ar" : null)); if (isAr(v)) b.lastChild.dir = "rtl"; opts.append(b); });
  const nose = btn("No lo sé", () => reveal(-1, true), "btn nose"); q.append(nose);
  return q;
}

// La voz lee en forma pausal: al final de la frase se come la vocal breve y el tanwin (kitābun → kitāb, sayyiʾatun → sayyiʾa).
// Para que se oigan, solo en lo que se manda a la voz (nunca en pantalla):
// - ante pausa, la vocal breve final se alarga un poco y el tanwin -un/-in se escribe «ُونّ / ِينّ»;
// - en medio de la frase, la vocal de -ka/-ki/-ta/-ti/-tu y la de la ة (al-qahwatu).
// Las grafías se eligieron comprobando qué se oía. No se tocan los que ya suenan: -an con ا final (شُكْرًا) y tanwin con shadda (مِصْرِيٌّ).
export function spokenVowels(text, tr = "") {
  const LONG = { "\u064E": "ا", "\u064F": "و", "\u0650": "ي" }, TAN = { "\u064C": "\u064Fونْ", "\u064D": "\u0650ينْ" }, LAT = { "\u064E": "a", "\u064F": "u", "\u0650": "i", "\u064C": "un", "\u064D": "in" }, W = "\u0621-\u065F\u0670\u0671";
  // Al final de cada tramo (antes de coma, punto o interrogación) manda la transcripción: «sayyiʾatun» lleva tanwin,
  // «amrīkiyya», «lillāh» o «s-sāʿa» se leen en pausa. Sin transcripción, en pausa.
  const src = String(text || "").normalize("NFC"), groups = String(tr || "").split(/[,.;:!?¿¡،؟]+/).map(g => g.trim()).filter(Boolean), arGroups = src.split(/[,.;:!?¿¡،؟]+/).filter(g => new RegExp(`[${W}]`).test(g)).length;
  const ends = groups.length === arGroups ? groups.map(g => (g.split(/\s+/).at(-1) || "").toLowerCase().normalize("NFD").replace(/[^a-z]/g, "")) : [];
  let g = 0;
  return src.replace(new RegExp(`([${W}]+)([^${W}]*)`, "g"), (m, w, sep, at, all) => {
    const next = all.slice(at + m.length), pause = !next || /[^\s]/.test(sep), end = pause ? ends[g++] : null, t = w.match(/^(.*)([\u0621-\u064A])(\u0651?)([\u064C-\u0650])$/);
    if (!t) return m;
    const [, head, letter, shadda, v] = t, base = head + (letter === "ة" ? "ت" : letter) + shadda;
    if (pause) { const said = end && end.endsWith((letter === "ة" ? "t" : "") + LAT[v]) && !(v === "\u064E" && /an$/.test(end)); return !said ? m : TAN[v] ? (shadda ? m : base + TAN[v] + sep) : LONG[v] ? base + v + LONG[v] + sep : m; }
    if (TAN[v] || !LONG[v]) return m;
    if (/[تك]/.test(letter) || letter === "ة" && !/^[اٱ]/.test(next)) return base + v + LONG[v] + sep;
    return m;
  });
}
// Textos que mezclan árabe y letras latinas: cada tramo en su línea, para que no se lía el orden de lectura.
export function mixedLines(text, cls = "mx") {
  const box = el("div", null, cls), isAr = s => /[\u0621-\u064A]/.test(s), isLat = s => /[A-Za-zÀ-ÿ]/.test(s);
  for (const raw of String(text || "").split(/\n/)) {
    const group = el("div", null, "mx-g"); box.append(group); if (!raw.trim()) continue;
    if (!(isAr(raw) && isLat(raw))) { const d = el("div", raw.trim(), isAr(raw) ? "mx-ar" : null); d.dir = "auto"; group.append(d); continue; }
    const runs = raw.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+(?:[\s،؛]+[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+)*[؟!.،]?|[^\u0600-\u06FF]+/g) || [raw]; let carry = "";
    runs.forEach(r => { if (!isAr(r) && !isLat(r)) { carry += r; return; } const t = isAr(r) ? r.trim() : (carry.replace(/[,;:.\s]+$/, "") + r).replace(/^[\s,;:.»”"')]+/, "").replace(/[\s«“"(]+$/, "").trim(); carry = ""; if (!t) return; const d = el("div", t, isAr(r) ? "mx-ar" : null); d.dir = isAr(r) ? "rtl" : "ltr"; group.append(d); });
  }
  return box;
}
// Reproductor de comprensión oral: empezar, pausar, volver al principio y ver cuánto queda.
// La duración llega de la voz («line» con dur); hasta entonces se estima por la longitud del texto.
function audioPlayer(text, { voice } = {}) {
  const box = el("div", null, "player"), play = btn("▶ Escuchar", () => toggle(), "btn pri pl-play"), bar = el("div", null, "pl-bar"), fill = el("i"), time = el("span", "0:00", "pl-time"), again = btn("↺ Desde el principio", () => start(), "btn pl-again");
  bar.append(fill); box.append(play, bar, time, again);
  const fmt = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
  let id = null, playing = false, paused = false, dur = 0, done = 0, since = 0, plays = 0;
  const estimate = () => Math.max(2, String(text).replace(/[\u064B-\u065F\u0670]/g, "").length * 0.085);
  const elapsed = () => Math.min(dur, done + (playing && !paused && since ? (performance.now() - since) / 1000 : 0));
  const paint = () => { const e = elapsed(); fill.style.width = `${dur ? Math.min(100, e / dur * 100) : 0}%`; time.textContent = !dur ? "0:00" : `${fmt(e)} / ${fmt(dur)} · quedan ${fmt(dur - e)}`; play.textContent = playing && !paused ? "⏸ Pausar" : paused ? "▶ Seguir" : plays ? "▶ Escuchar otra vez" : "▶ Escuchar"; box.classList.toggle("on", playing && !paused); };
  const onLine = x => { if (x.id !== id) return; if (x.dur) dur = x.dur; done = 0; since = performance.now(); paint(); };
  const finish = () => { playing = false; paused = false; done = dur; since = 0; paint(); };
  tts.on("line", onLine);
  const start = () => { try { tts.cut(); } catch {} id = "co" + Date.now(); playing = true; paused = false; plays++; dur = estimate(); done = 0; since = 0; paint(); const mine = id;
    Promise.resolve(tts.say([{ text, lang: "ar", voice: voice || (plays % 2 ? "ar-SA-HamedNeural" : "ar-SA-ZariyahNeural") }], { id: mine })).catch(() => {}).finally(() => { if (id === mine) finish(); }); };
  const toggle = () => { if (!playing) return start(); if (paused) { paused = false; since = performance.now(); try { tts.resume?.(); globalThis.speechSynthesis?.resume?.(); } catch {} } else { done = elapsed(); paused = true; since = 0; try { tts.pause?.(); globalThis.speechSynthesis?.pause?.(); } catch {} } paint(); };
  const timer = setInterval(() => { if (box.isConnected && !box.offsetParent && playing) { playing = false; paused = false; since = 0; try { tts.cut(); } catch {} paint(); } if (!box.isConnected) { clearInterval(timer); tts.off("line", onLine); if (playing) { try { tts.cut(); } catch {} } playing = false; return; } if (playing) paint(); }, 200);
  paint(); return { box, start };
}
export async function runQuiz(outer, { kind, level, n = 6, onDone = () => {}, onExit = null, onNext = null }) {
  // Una sola ejecución a la vez: otra pulsación (o cambiar de destreza) deja sin efecto la anterior y corta su audio.
  try { tts.cut(); } catch {}
  const container = el("div", null, "quiz"), token = {}; outer._quizToken = token; outer.replaceChildren(container); const active = () => outer._quizToken === token && container.isConnected;
  const wait = el("div", null, "quiz-wait"); wait.append(el("span", null, "spin"), el("span", kind === "co" ? "Preparando los audios con tu vocabulario… la primera vez puede tardar un minuto." : "Preparando los textos con tu vocabulario… la primera vez puede tardar un minuto.")); container.append(wait);
  const spot = `destreza:${kind}`, saved = half.get(spot), back = saved?.level === level && saved.i > 0 && saved.i < saved.items?.length ? saved : null; if (back) wait.lastChild.textContent = "Siguiendo donde lo dejaste…";
  let items; try { items = back ? back.items : await getItems(kind, level, n); } catch (e) { if (active()) { container.replaceChildren(el("p", `No se han podido preparar los ejercicios: ${e.message || e}`, "fb bad"), btn("Reintentar", () => runQuiz(outer, { kind, level, n, onDone }), "btn pri")); } return; }
  if (!active()) return; let i = back?.i || 0; const state = { answered: false, correct: back?.correct || 0, advance: () => {} };
  const exitBar = () => { const bar = el("div", null, "quiz-exit"), out = btn("Salir del ejercicio", () => ask(), "btn"); bar.append(out);
    const ask = () => { bar.replaceChildren(el("span", "¿Salir? Se guarda por dónde vas: hoy puedes seguir desde aquí.", "muted"), btn("Sí, salir", () => { outer._quizToken = null; try { tts.cut(); } catch {} outer.replaceChildren(); if (onExit) onExit(); else outer.append(el("p", "Has salido del ejercicio. Elige otra destreza cuando quieras.", "muted")); }, "btn danger"), btn("Seguir", () => bar.replaceChildren(out), "btn pri")); };
    return bar; };
  container.tabIndex = 0; const docKeys = e => { if (!active()) return document.removeEventListener("keydown", docKeys); const t = e.target; if (container.offsetParent && !container.contains(t) && !/^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName || "") && !t?.isContentEditable) container.onkeydown(e); }; document.addEventListener("keydown", docKeys);
  container.onkeydown = e => { if (e.repeat) return; if (e.key === "Enter") { const go = container.querySelector(".done-go"); if (go) { e.preventDefault(); go.click(); return; } const next = container.querySelector(".fb + .ar + .muted + .btn.pri, .card .btn.pri"); if (state.answered) { const b = [...container.querySelectorAll(".card .btn.pri")].at(-1); b?.click(); } return; } if (e.key === " " && state.player && !/^(INPUT|TEXTAREA)$/.test(e.target?.tagName || "")) { e.preventDefault(); state.player.start(); return; } if (e.key === "0" || e.key.toLowerCase() === "n") { container.querySelector(".nose:not(:disabled)")?.click(); return; } if (/^[1-4]$/.test(e.key)) { const b = container.querySelectorAll(".opt:not(:disabled)")[Number(e.key) - 1]; b?.click(); } };
  const step = () => {
    if (!active()) return; clear(container);
    if (i >= items.length) return finish();
    state.answered = false; container.append(el("p", `${i + 1}/${items.length}`, "muted"), exitBar());
    const item = items[i];
    state.player = null; if (kind === "co") { const player = audioPlayer(item.texto); state.player = player; container.append(player.box); player.start(); }
    state.advance = () => { if (!state.answered || !active()) return; i++; if (i < items.length) half.set(spot, { level, items, i, correct: state.correct }); else half.clear(spot); if (i < items.length) step(); else { clear(container); finish(); } };
    questionView(container, item, state);
  };
  const finish = () => { const pct = items.length ? Math.round(state.correct / items.length * 100) : 0; container.append(el("h3", "Ejercicio terminado"), el("p", `Has acertado ${state.correct} de ${items.length} (${pct}%).`)); onDone({ kind, level, pct });
    container.append(btn(onNext ? "Continuar (Intro)" : "Otra tanda (Intro)", () => { if (!active()) return; if (onNext) onNext(); else void runQuiz(outer, { kind, level, n, onDone, onExit }); }, "btn pri done-go")); container.focus({ preventScroll: true }); };
  step();
}

const writingPrompts = [
  "Escribe una nota para agradecer una invitación.", "Envía una postal contando cómo es tu ciudad.", "Escribe un mensaje para cambiar una cita.", "Completa un formulario con tus datos y preferencias.",
  "Escribe una nota explicando por qué llegas tarde.", "Describe tu rutina en un correo breve.", "Escribe una postal sobre un viaje reciente.", "Envía un mensaje para invitar a un amigo.",
  "Escribe una carta contando una experiencia importante.", "Redacta un correo narrando un problema durante un viaje.", "Describe en una carta tu trabajo y tus planes.", "Escribe un correo contando cómo fue una celebración."
];
export async function runWriting(container, { level, onDone = () => {} }) {
  clear(container); const task = writingPrompts[Math.floor(Math.random() * 12) + (level === 2 ? 8 : 0)];
  container.append(el("p", `${task} (${level === 1 ? "40-80" : "120-170"} palabras)`));
  const input = el("textarea"); input.dir = "rtl"; input.rows = 8; container.append(input, attachArabicKeyboard(input)); setTimeout(() => input.focus());
  const count = el("p", "0 palabras", "muted"); container.append(count);
  input.addEventListener("input", () => { count.textContent = `${input.value.trim().split(/\s+/).filter(Boolean).length} palabras`; });
  container.append(btn("Corregir", async () => {
    const result = await askJson(`Corrige esta producción escrita de árabe SLP nivel ${level}. Devuelve JSON con {"nota_1a5":1,"nivel_estimado":"0","errores":[{"cat":"","original":"","correccion":"","explicacion_es":""}],"version_corregida":"árabe","comentario_es":""}. Consigna: ${task}\nTexto: ${input.value}`);
    const errors = await load("errores", { items: [] }); errors.items ||= [];
    for (const e of result.errores || []) errors.items.push({ fecha: today(), cat: e.cat, frase: e.original, corr: e.correccion, n: 1 }); await save("errores", errors);
    clear(container); container.append(el("p", `Nota: ${result.nota_1a5}/5 · nivel ${result.nivel_estimado}`), el("p", result.comentario_es));
    for (const e of result.errores || []) { container.append(el("p", e.cat)); const line = el("p"); line.append(el("span", e.original, "wrong"), document.createTextNode(" → "), el("span", e.correccion, "good")); container.append(line, el("p", e.explicacion_es, "muted")); }
    container.append(ar(result.version_corregida, "ar good"), btn("Terminar", () => onDone(result)));
  }, "btn pri"));
}

export async function runSimulacro(container, { onDone = () => {} } = {}) {
  const scores = { ce: [], co: [] }, sequence = [];
  for (const kind of ["ce", "co"]) for (const level of [1, 2]) sequence.push(...(await getItems(kind, level, 5)).map(item => ({ ...item, kind, level })));
  let index = 0;
  // Sustituye la vista de opciones por una que no muestre explicaciones hasta el cierre.
  const writing = async () => {
    clear(container); const task = writingPrompts[0]; container.append(el("p", `${task} (40-80 palabras)`));
    const input = el("textarea"); input.dir = "rtl"; input.rows = 7; container.append(input, attachArabicKeyboard(input)); setTimeout(() => input.focus());
    container.append(btn("Finalizar EE", async () => {
      const ee = await askJson(`Evalúa árabe escrito SLP N1, tarea: ${task}. Devuelve JSON {"nota_1a5":1,"nivel_estimado":"0","errores":[],"version_corregida":"","comentario_es":""}. Texto: ${input.value}`);
      const p = await load("progreso", {}), avg = k => scores[k].length ? Math.round(scores[k].reduce((a, b) => a + b, 0) / scores[k].length * 100) : 0;
      const summary = { ce: avg("ce"), co: avg("co"), ce_band: band(avg("ce")), co_band: band(avg("co")), ee: ee.nota_1a5, ee_band: band(Number(ee.nota_1a5) * 20), fecha: today(), eo: null };
      p.simulacros ||= []; p.simulacros.push(summary); await save("progreso", p);
      clear(container); const table = el("table"); for (const [k, v] of [["CE", `${summary.ce}% · banda ${summary.ce_band}`], ["CO", `${summary.co}% · banda ${summary.co_band}`], ["EE", `${ee.nota_1a5}/5 · banda ${summary.ee_band}`], ["EO", "—"]]) { const tr = el("tr"); tr.append(el("th", k), el("td", v)); table.append(tr); } container.append(table); onDone(summary);
    }, "btn pri"));
  };
  // Usa listener delegable para mantener la secuencia del simulacro sin feedback inmediato.
  const simStep = () => {
    clear(container); if (index >= sequence.length) return writing(); const item = sequence[index];
    container.append(el("p", `${index + 1}/${sequence.length} · ${item.kind.toUpperCase()} N${item.level}`));
    if (item.kind === "co") { let plays = 0; const play = () => { if (plays >= 2) return; plays++; void tts.say([{ text: item.texto, lang: "ar", voice: plays % 2 ? "ar-SA-HamedNeural" : "ar-SA-ZariyahNeural" }]); }; play(); container.append(btn("Escuchar otra vez", play)); } else container.append(ar(item.texto));
    if (item.titulo) container.append(ar(item.titulo, "ar q-title")); container.append(/[\u0600-\u06ff]/.test(item.pregunta || "") ? ar(item.pregunta, "ar q-ar") : el("p", item.pregunta)); const box = el("div", null, "row"); container.append(box);
    const simOpt = (v, j, fn) => { const a = /[\u0600-\u06ff]/.test(v), b = btn(a ? `${"أبجد"[j]}. ${v}` : `${j + 1}. ${v}`, fn, "opt"); if (a) b.dir = "rtl"; return b; };
    item.opciones.forEach((v, j) => box.append(simOpt(v, j, () => { [...box.children].forEach(b => b.disabled = true); noIdea.disabled = true; scores[item.kind].push(j === item.correcta ? 1 : 0); index++; simStep(); }, "opt"))); const noIdea = btn("No lo sé", () => { [...box.children].forEach(b => b.disabled = true); noIdea.disabled = true; scores[item.kind].push(0); index++; simStep(); }, "btn nose"); container.append(noIdea);
  };
  simStep();
}

