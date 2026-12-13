import { caps, paths, initCaps, diag, installDeps, sensor, tts, lastErrors, onLocalEvent } from "./sys.js";
import { onConnection } from "./local.js";
import { arrancarNube, nube, sincronizar } from "./nube.js";
import { load, save, addReport, recoverPending } from "./store.js";
import { due, retention } from "./srs.js";
import { loadCurriculum, units, unit, path, phaseOf, todayPlan, streak, canAdvance, studyDays, CLASS_MIN, SKILLS } from "./plan.js";
import { prepareUnit, startClass, stopClass, askSample } from "./tutor.js";
import { typeTurn, forceEnd } from "./turn.js";
import { runReview, runQuiz, runWriting, runSimulacro, spokenVowels, mixedLines } from "./skills.js";
import { attachArabicKeyboard } from "./kbd.js";
import { areaChart, donut, ring, stackBars, hbars, dataTable, RAMP } from "./charts.js";
import { runGuidedWriting } from "./guided.js";
import { readGeminiKey, readGeminiKeys, saveGeminiKeys, startLiveClass, stopLiveClass, liveActive, liveTooShort, liveReconnect, recoverPendingClass, recoverPhoneClasses, liveSend, liveEndTurn, testLive, LIVE_MODELS, LIVE_VOICES } from "./live.js";

const $ = (s, root = document) => root.querySelector(s);
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
const btn = (label, fn, cls = "btn") => { const b = el("button", label, cls); b.type = "button"; b.addEventListener("click", fn); return b; };
const today = () => new Date().toLocaleDateString("sv-SE"); // fecha local (antes UTC: de 0 a 1 h contaba como el día anterior)
let progreso, srs, errores, ajustes, activePlan = [], planIndex = 0, prepCache = null, classStarted = false, timerId;
let session = { active: false, index: 0, results: [], done: false, started: false }, pendingLesson = null;
// Plan de hoy y bloques hechos, guardados en localStorage: sobreviven a recargas y lo hecho queda bloqueado hasta mañana.
let planDone = [];
// Rondas extra: el plan del día ya terminado se guarda aparte y Hoy lo sigue enseñando como hecho; la ronda va en segundo plano.
let basePlan = null;
const shownPlan = () => basePlan || { plan: activePlan, hechos: planDone };
const DAY_KEY = "ca:sesion";
// Reloj de tiempo activo: solo avanza si ha habido actividad (teclado, ratón, voz en clase) en el último minuto.
const ACT = { last: Date.now(), total: 0 }; const bump = () => { ACT.last = Date.now(); };
["pointerdown", "keydown", "wheel", "pointermove", "touchstart"].forEach(ev => addEventListener(ev, bump, { passive: true, capture: true }));
setInterval(() => { if (Date.now() - ACT.last < 60000 && !document.hidden) ACT.total += 1000; }, 1000);
const activeClock = () => ACT.total; globalThis.caActiveClock = activeClock;
const activeMinutes = since => Math.max(1, Math.ceil((activeClock() - since) / 60000));
/* En el móvil el plan solo tiene lo que se hace en el móvil (repaso y clase); destrezas y simulacro, en el PC. */
const onPhone = b => !caps.movil || (b.block !== "simulacro" && !(b.block === "destreza" && b.kind !== "eo"));
function loadDay() { try { const d = JSON.parse(localStorage.getItem(DAY_KEY) || "null"); if (d && caps.movil && !d.started && !(d.hechos || []).length && !(d.plan || []).every(onPhone)) return null; return d && d.date === today() ? d : null; } catch { return null; } }
function saveDay() { localStorage.setItem(DAY_KEY, JSON.stringify({ date: today(), plan: activePlan, hechos: planDone, index: session.index, results: session.results, started: session.started, done: session.done, base: basePlan, skipped: session.skipped || [] })); }
function planBlocks() { return activePlan.filter(b => b.block !== "cierre"); }
function nextPending(from) { const n = planBlocks().length, open = i => !planDone.includes(i) && !(session.skipped || []).includes(i); let i = from + 1; while (i < n && !open(i)) i++; if (i < n || from < 0 || !caps.movil) return i; for (let j = 0; j < Math.min(from, n); j++) if (open(j)) return j; return n; }
/* Móvil: pulsar una tarjeta del plan empieza por ese bloque (el orden es libre); al terminarlo sigue con los que falten. */
function startBlockAt(i, plan) {
  if (planDone.includes(i)) return; if (session.started && session.active && session.index === i && !session.done) { switchView(sessionView() || "hoy"); return; }
  if (classStarted || liveActive()) return toast("Termina primero la clase que está en marcha.");
  if (!session.started) { activePlan = plan; session = { active: true, index: i, results: [], done: false, started: true }; } else { session.active = true; session.index = i; session.done = false; }
  saveDay(); renderSessionBar(); renderHoy(); launchPlanBlock();
}
function restoreDay() {
  const d = loadDay(); if (!d) return; activePlan = d.plan || []; planDone = d.hechos || []; basePlan = d.base || null; if (d.started) session = { active: false, index: d.index || 0, results: d.results || [], done: !!d.done, started: true, skipped: d.skipped || [] };
  // Planes guardados por la versión anterior: la expresión oral ya no es una destreza y la ronda extra había tapado el plan terminado.
  const n = planBlocks().length; if (d.base === undefined && d.started && n && localStorage.getItem("ca:sesionHecha") === today() && planDone.length < n) basePlan = { plan: activePlan.slice(), hechos: [...Array(n).keys()] };
  const eo = planBlocks().findIndex(b => b.block === "destreza" && b.kind === "eo"); if (eo >= 0) { activePlan = activePlan.map(b => b.block === "destreza" && b.kind === "eo" ? { ...b, kind: nextSkill() || "co" } : b); if (!session.results[eo]) planDone = planDone.filter(i => i !== eo); if (session.index === eo) session.done = false; saveDay(); }
}
// La destreza sigue a la última que se hizo de verdad: lo adelantado en una ronda extra cuenta para el día siguiente.
function nextSkill() { const last = localStorage.getItem("ca:ultimaDestreza"); return last ? SKILLS[(SKILLS.indexOf(last) + 1) % SKILLS.length] : null; }
function freshPlan() { const k = nextSkill(); return todayPlan(progreso, srs.cards, Date.now(), errores?.items).map(b => b.block === "destreza" && k ? { ...b, kind: k } : b).filter(onPhone); }
function markPlanBlock(kind, r) { if (session.active || !r?.n) return; const i = planBlocks().findIndex(b => b.block === kind); if (i < 0 || planDone.includes(i)) return; planDone.push(i); saveDay(); renderHoy(); }
const views = ["hoy", "clase", "repaso", "destrezas", "simulacro", "progreso", "sistema"];

function toast(message) { const t = $("#toast"); t.textContent = message; t.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, 4200); }
function safely(fn) { return (...args) => Promise.resolve(fn(...args)).catch(e => toast(e?.message || String(e))); }
function sessionView() { const b = session.active ? activePlan.filter(x => x.block !== "cierre")[session.index] : null; return b ? (b.block === "destreza" && b.kind === "eo" ? "clase" : BLOCK_VIEW[b.block]) : null; }
function switchView(name, { plan = false } = {}) {
  if (!views.includes(name)) name = "hoy";
  if (name === "hoy" && sessionView() && !plan) name = sessionView(); /* en el móvil la pestaña Hoy (plan: true) siempre enseña el plan */
  document.querySelectorAll(".view").forEach(v => v.classList.toggle("active", v.id === `v-${name}`));
  const inSes = name === sessionView(); document.querySelectorAll(".view").forEach(v => v.classList.toggle("in-session", inSes && v.id === `v-${name}`));
  document.querySelectorAll(".tab").forEach(t => t.setAttribute("aria-selected", String(t.dataset.view === (inSes ? "hoy" : name))));
  localStorage.setItem("ca:lastTab", name);
  renderSessionBar();
}
// La barra de la sesión solo se ve en la pantalla del paso en curso. En otra pantalla solo aparece un aviso
// si hay algo a medias (repaso, ejercicio de destrezas o clase), con un botón para volver.
const BLOCK_VIEW = { repaso: "repaso", vocabulario: "repaso", debiles: "repaso", clase: "clase", destreza: "destrezas", simulacro: "simulacro" };
const currentView = () => document.querySelector(".view.active")?.id?.replace(/^v-/, "") || "hoy";
function halfDone() {
  const out = [], rv = $("#review-run .review-head span"), qz = [...document.querySelectorAll("#skill-run p.muted")].find(x => /^\d+\/\d+$/.test(x.textContent.trim()));
  if (rv) out.push(["repaso", `Repaso ${rv.textContent.replace(/\s+/g, " ")}`]);
  if (qz && /^\d+\/\d+$/.test(qz.textContent.trim())) out.push(["destrezas", `Destrezas ${qz.textContent.trim()}`]);
  if (liveActive()) out.push(["clase", "Clase en marcha"]);
  return out;
}
function renderSessionBar() {
  let bar = $("#session-bar"); if (!bar) { bar = el("div"); bar.id = "session-bar"; $(".main").insertBefore(bar, $(".view")); }
  bar.replaceChildren(); bar.classList.remove("slim");
  const view = currentView(), blocks = session.active ? activePlan.filter(b => b.block !== "cierre") : [], b = blocks[session.index];
  const here = b && (b.block === "destreza" && b.kind === "eo" ? "clase" : BLOCK_VIEW[b.block]) === view;
  if (!here) {
    const open = halfDone().filter(([v]) => v !== view); bar.hidden = !open.length; if (!open.length) return;
    bar.classList.add("slim"); bar.append(el("span", "A medias:", "muted")); open.forEach(([v, label]) => bar.append(btn(`${label} · Volver`, () => switchView(v), "btn"))); return;
  }
  bar.hidden = false;
  bar.append(el("strong", `${basePlan ? "Ronda extra" : "Sesión de hoy"} · Paso ${session.index + 1} de ${blocks.length}: ${({repaso:"Repaso",clase:"Clase",destreza:"Destreza",vocabulario:"Vocabulario",debiles:"Puntos débiles",simulacro:"Simulacro"})[b.block] || b.block}`));
  const dots = el("div", null, "step-dots"); blocks.forEach((_, i) => { const d = el("i", null, i < session.index ? "done" : i === session.index ? "current" : ""); dots.append(d); }); bar.append(dots);
  if (session.done) bar.append(el("span", "Paso terminado"), btn(session.index + 1 >= blocks.length ? "Ver resumen" : `Siguiente: ${({repaso:"Repaso",clase:"Clase",destreza:"Destreza",vocabulario:"Vocabulario",debiles:"Puntos débiles",simulacro:"Simulacro"})[blocks[session.index + 1].block] || blocks[session.index + 1].block}`, advanceSession, "btn pri"));
  else bar.append(btn("Saltar este paso", () => completeBlock(null, true), "btn"));
  bar.append(btn("Salir de la sesión", () => { session.active = false; pendingLesson = null; saveDay(); renderSessionBar(); renderHoy(); switchView("hoy"); }, "btn"));
}
function header(title, subtitle) { const h = el("header"); h.append(el("h1", title)); if (subtitle) h.append(el("p", subtitle, "muted")); return h; }
function card(title) { const c = el("article", null, "card"); if (title) c.append(el("h2", title)); return c; }
const dias = n => `${n} ${n === 1 ? "día" : "días"}`;
const WEEK_GOAL = 5;   // objetivo: estudiar 5 de cada 7 días
function vocabState(cards = []) { const s = [0, 0, 0]; cards.forEach(c => s[!c.reps ? 0 : (c.stab || 0) >= 7 ? 2 : 1]++); return s; }
// El 9-12-2026 se apuntaron 230 min porque entonces contaba el tiempo con la ventana abierta sin hacer nada
// (ese mismo día se pasó a contar solo el tiempo con actividad). Se deja en lo que llevó de verdad: 50 tarjetas, una clase y destrezas.
function fixMinutes() { const m = progreso.minutos; if (m && Number(m["2026-12-09"]) > 120) { m["2026-12-09"] = 60; void save("progreso", progreso); } }
const VOCAB_NAMES = ["Nuevas", "Aprendiendo", "Consolidadas"];
function minutesSeries(days) { return [...Array(days)].map((_, k) => { const d = new Date(); d.setDate(d.getDate() - (days - 1 - k)); const key = d.toLocaleDateString("sv-SE"); return { label: dateLabel(key), value: Number(progreso.minutos?.[key] || 0) }; }); }
// La semana va de lunes a hoy (antes eran los últimos 7 días: el mismo objetivo daba 6/5 un día y 5/5 al siguiente).
function weekKeys() { const d = new Date(); d.setHours(12, 0, 0, 0); const back = (d.getDay() + 6) % 7; return [...Array(back + 1)].map((_, k) => { const x = new Date(d); x.setDate(d.getDate() - back + k); return x.toLocaleDateString("sv-SE"); }); }
function weekDays() { return weekKeys().filter(k => Number(progreso.minutos?.[k] || 0) > 0).length; }
function weekMinutes() { return weekKeys().reduce((a, k) => a + Number(progreso.minutos?.[k] || 0), 0); }
function logReview(r) { if (!r?.n) return; progreso.repasos ||= {}; const d = progreso.repasos[today()] ||= { n: 0, ok: 0 }; d.n += r.n; d.ok += r.correct || 0; }
function unitDone(id) { const data = progreso.unidades?.[id] || {}; return data.nota >= 3 && canAdvance(progreso, srs.cards, id).ok; }
function currentUnit() { return unit(progreso.unidad) || { id: progreso.unidad || "—", title: "Unidad" }; }
function arabicTitle(u) { return u.ar || u.title_ar || u.title || u.id; }
function dateLabel(date) { return new Date(date + "T12:00:00").toLocaleDateString("es-ES", { day: "numeric", month: "short" }); }

function drawIcon(canvas, size) {
  canvas.width = canvas.height = size; const x = canvas.getContext("2d");
  x.clearRect(0, 0, size, size); x.fillStyle = "#1b5e3b"; x.beginPath(); x.arc(size / 2, size / 2, size / 2 - 1, 0, Math.PI * 2); x.fill();
  x.fillStyle = "white"; x.font = `bold ${size * .6}px "Segoe UI", Arial, sans-serif`; x.textAlign = "center"; x.textBaseline = "alphabetic"; const m = x.measureText("ع"); x.fillText("ع", size / 2, size / 2 + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
  return canvas.toDataURL("image/png");
}

function renderHoy() {
  const v = $("#v-hoy"); v.replaceChildren(); const u = currentUnit(), phase = phaseOf(progreso), minutes = Object.values(progreso.minutos || {}).reduce((a, n) => a + Number(n || 0), 0);
  const week = weekMinutes();
  const hero = el("div", null, "hero"); hero.append(el("p", "Clases de árabe SLP", "muted"), el("h1", `Hola, hoy toca ${phase.name.toLowerCase()}`), el("p", phase.meta));
  const facts = el("div", null, "facts"); facts.append(el("span", `Fase ${phase.id + 1} · ${phase.name}`, "fact"), el("span", `${u.id} · ${arabicTitle(u)}`, "fact"), el("span", `${dias(streak(progreso))} de racha`, "fact"), el("span", `${week} min esta semana`, "fact")); hero.append(facts); v.append(hero);
  const day = loadDay(); if (!day && !session.active) { planDone = []; basePlan = null; session = { active: false, index: 0, results: [], done: false, started: false }; } const p = session.started ? activePlan : day?.plan?.length ? day.plan : freshPlan(); activePlan = p; if (!day) saveDay(); const shown = shownPlan(), extra = !!basePlan;
  const box = card("Plan de hoy"); const list = el("div", null, "plan-cards");
  const labels = { repaso: "Repaso", clase: "Clase", destreza: "Destreza", vocabulario: "Vocabulario", debiles: "Puntos débiles", simulacro: "Simulacro", cierre: "Cierre" };
  const blocks = shown.plan.filter(b => b.block !== "cierre"); blocks.forEach((b, i) => { const status = shown.hechos.includes(i) ? "Hecho" : session.started && session.active && i === session.index ? "En curso" : "Pendiente"; const kinds = { nueva: "unidad nueva", refuerzo: "refuerzo", minitest: "mini examen", co: "comprensión oral", ce: "comprensión escrita", ee: "expresión escrita", eo: "expresión oral", mixto: "comprensión oral" }; const card = planCard(b, i, status, labels[b.block] || b.block, b.kind ? kinds[b.kind] || b.kind : ""); if (caps.movil && status !== "Hecho" && !extra) { card.tabIndex = 0; card.setAttribute("role", "button"); card.title = `Empezar por ${labels[b.block] || b.block}`; card.style.cursor = "pointer"; const go = () => startBlockAt(i, p); card.addEventListener("click", go); card.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } }); } list.append(card); }); const allDone = blocks.length > 0 && blocks.every((_, i) => shown.hechos.includes(i)), going = extra && session.started;
  const go = btn(going ? `Plan de hoy completado · Seguir con la ronda extra (paso ${Math.min(session.index + 1, planBlocks().length)} de ${planBlocks().length})` : allDone ? "Plan de hoy completado · Seguir estudiando hoy" : session.active || session.started ? "Continuar sesión" : "Empezar sesión", () => { if (allDone && !going) return moreToday(); if (!session.started) { activePlan = p; session = { active: true, index: nextPending(-1), results: [], done: false, started: true }; } else session.active = true; saveDay(); renderSessionBar(); renderHoy(); if (session.done) advanceSession(); else launchPlanBlock(); }, "btn pri"); if (allDone) go.title = "Una ronda extra con lo siguiente: vocabulario, clase y otra destreza. Lo que hagas ya cuenta para mañana."; box.append(list, go); v.append(box);
  const side = el("aside", null, "hoy-side side-col"); const st = el("div", null, "stats"); [["Racha", dias(streak(progreso))], ["Esta semana", `${week} min`], ["En total", `${minutes} min`], ["Unidad", u.id]].forEach(([k, val]) => { const d = el("div"); d.append(el("span", k), el("b", val)); st.append(d); }); side.append(st);
  const act = el("div", null, "side-chart"); act.append(el("span", "Actividad · últimos 14 días", "ch-k"), areaChart(minutesSeries(14), { width: 320, height: 92, unit: "min", title: "Minutos por día" })); side.append(act);
  const vs = vocabState(srs.cards), duo = el("div", null, "side-duo");
  duo.append(ring(weekDays(), WEEK_GOAL, { size: 78, thick: 8, label: "Objetivo semanal", sub: "días de lunes a hoy" }), donut(VOCAB_NAMES.map((label, i) => ({ label, value: vs[i], color: RAMP[i] })), { size: 78, thick: 10, center: String(vs[0] + vs[1] + vs[2]), sub: "palabras", title: "Vocabulario" }));
  side.append(duo); v.append(side);
  const existing = v.querySelector(".closing-card"); if (existing) existing.remove(); renderSessionBar();
}
// Tarjeta cuadrada del plan de hoy: oscura, borde fino, motivo geométrico de líneas en el centro y etiquetas en mono (estilo tarjeta coleccionable, sin brillo ni movimiento).
// Iconos vectoriales de línea que representan cada bloque (y cada destreza).
const PLAN_ART = {
  debiles: '<circle cx="50" cy="48" r="28"/><circle cx="50" cy="48" r="16"/><circle cx="50" cy="48" r="4"/><path d="M50 12v12M50 72v12M14 48h12M74 48h12"/>',
  vocabulario: '<rect x="18" y="20" width="64" height="44" rx="6"/><path d="M30 34h18M30 43h26M30 52h12"/><path d="m62 34 8 8-8 8"/><path d="M24 72h52M32 80h36"/>',
  repaso: '<rect x="22" y="30" width="44" height="30" rx="4" transform="rotate(-8 44 45)" opacity=".45"/><rect x="30" y="34" width="46" height="32" rx="4"/><path d="M42 46h22M42 54h14"/><path d="M70 78a16 16 0 0 1-30 2"/><path d="m38 74 2 6 6-2"/><path d="M28 24a16 16 0 0 1 28-4"/><path d="m58 14-2 6-6-1"/>',
  clase: '<rect x="14" y="20" width="58" height="40" rx="3"/><path d="M24 32h24M24 40h34M24 48h18"/><path d="M43 60v8M33 74l10-6 10 6"/><circle cx="80" cy="50" r="6"/><path d="M70 80c0-8 4.5-13 10-13s10 5 10 13"/><path d="m72 54-9-9"/>',
  co: '<path d="M24 58V48a26 26 0 0 1 52 0v10"/><rect x="18" y="56" width="14" height="22" rx="5"/><rect x="68" y="56" width="14" height="22" rx="5"/><path d="M42 64v4M50 58v16M58 62v8"/>',
  ce: '<path d="M50 30c-8-6-20-7-32-5v48c12-2 24-1 32 5 8-6 20-7 32-5V25c-12-2-24-1-32 5Z"/><path d="M50 30v48"/><path d="M26 38h16M26 46h16M26 54h12M58 38h16M58 46h16M58 54h12"/>',
  ee: '<path d="M62 18H28a4 4 0 0 0-4 4v58a4 4 0 0 0 4 4h40a4 4 0 0 0 4-4V48"/><path d="M34 34h20M34 44h24M34 54h16M34 64h12"/><path d="m78 22 6 6-24 24-9 3 3-9Z"/>',
  eo: '<rect x="40" y="16" width="20" height="38" rx="10"/><path d="M30 46a20 20 0 0 0 40 0"/><path d="M50 66v12M38 80h24"/><path d="M20 36v12M80 36v12"/>',
  simulacro: '<rect x="20" y="16" width="44" height="64" rx="4"/><path d="M34 12h16v8H34z"/><path d="m28 34 3 3 6-6M42 34h14M28 48l3 3 6-6M42 48h14M28 62h9M42 62h10"/><circle cx="72" cy="68" r="12"/><path d="M72 61v7l5 3M70 52h4"/>'
};
const PLAN_AR = { debiles: "صُعُوبَات", vocabulario: "مُفْرَدَات", repaso: "مُرَاجَعَة", clase: "دَرْس", destreza: "مَهَارَة", simulacro: "اِخْتِبَار" };
function planCard(b, i, status, title, kind) {
  const c = el("article", null, `plan-card${status === "Hecho" ? " done" : status === "En curso" ? " current" : ""}`);
  const top = el("div", null, "pc-top"), ar = el("span", PLAN_AR[b.block] || "", "pc-ar ar"); ar.dir = "rtl"; top.append(ar, el("span", status === "Hecho" ? "✓" : "+", "pc-mark"));
  const art = el("div", null, "pc-art"); art.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true"><g class="pc-shape">${PLAN_ART[b.block === "destreza" ? (b.kind === "mixto" ? "co" : b.kind) : b.block] || PLAN_ART.repaso}</g></svg>`;
  const sub = [`${b.min} min`, b.block === "repaso" && b.n ? `${b.n} tarjetas` : "", b.block === "vocabulario" && b.unit ? `${b.n || 10} palabras · ${b.unit}` : "", kind, b.block === "clase" && b.unit ? b.unit : ""].filter(Boolean).join(" · ");
  const body = el("div", null, "pc-body"); body.append(el("h3", title), el("p", sub));
  const foot = el("div", null, "pc-foot"); foot.append(el("span", `Bloque ${String(i + 1).padStart(2, "0")}`), el("span", status === "Hecho" ? "Completado" : status)); if (status === "Hecho") { c.setAttribute("aria-disabled", "true"); c.title = "Completado hoy. Se desbloquea mañana."; }
  c.append(top, art, body, foot); return c;
}
// Puntos débiles: las tarjetas que más has fallado y una explicación de la profesora sobre los errores que más repites (clases y escritura).
function weakCardIds(n = 8) { return (srs.cards || []).filter(c => (c.lapses || 0) >= 1).sort((a, b) => (b.lapses || 0) - (a.lapses || 0) || (a.stab || 0) - (b.stab || 0)).slice(0, n).map(c => c.id); }
function recentErrors(days = 14) { const lim = Date.now() - days * 86400000; return (errores?.items || []).filter(x => { const t = Date.parse(x.fecha); return isNaN(t) || t >= lim; }); }
async function weakTheory(onText) {
  const errs = recentErrors(), cards = weakCardIds(8).map(id => srs.cards.find(c => c.id === id)).filter(Boolean), counts = {};
  errs.forEach(x => counts[x.cat || "otro"] = (counts[x.cat || "otro"] || 0) + (x.n || 1)); const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 2).map(x => x[0]);
  const key = `ca:debiles2:${today()}:${top.join(",")}:${cards.map(c => c.id).join(",")}`, cached = localStorage.getItem(key); if (cached) return cached;
  const ejemplos = errs.filter(x => top.includes(x.cat || "otro")).slice(-6).map(x => `- (${x.cat}) dijo «${x.frase}»; lo correcto: ${x.corr}`).join("\n");
  const prompt = `Eres Samira, profesora de árabe de un alumno hispanohablante principiante (A1) que prepara el SLP. Antes de un repaso de sus puntos débiles, explícale en español, en un máximo de 150 palabras y sin markdown, qué le está fallando y la regla o el truco para hacerlo bien, con uno o dos ejemplos en árabe vocalizado y su pronunciación. Hablas de ti en femenino. No te presentes ni saludes (él ya sabe quién eres): empieza directamente por lo que le falla.\nErrores que más repite (${top.join(", ") || "ninguno registrado"}):\n${ejemplos || "(ninguno)"}\nPalabras que más ha fallado en el repaso: ${cards.map(c => `${c.ar} = ${c.es}`).join("; ") || "(ninguna)"}`;
  const r = await askSample(prompt, { modelTier: "default", onText: x => onText?.(x.text) }); const text = (typeof r === "string" ? r : r?.text || "").trim(); if (text) localStorage.setItem(key, text); return text;
}
function launchReview(opts) {
  switchView("repaso"); const mount = $("#review-run"); if (!mount) return;
  void runReview(mount, { ...opts, onDone: r => { void (async () => { srs = await load("srs", { cards: [] }); const mins = Math.max(1, Math.min(Math.ceil((r.ms || 0) / 60000), Math.ceil((r.n || 0) * 1.5) + 2)); /* como mucho minuto y medio por tarjeta */ progreso.minutos ||= {}; progreso.minutos[today()] = Number(progreso.minutos[today()] || 0) + mins; logReview(r); await save("progreso", progreso); completeBlock({ ...r, minutes: mins }); renderRepaso(); advanceSession(); })(); } });
}
function launchPlanBlock() {
  if (!session.active) return; const b = activePlan.filter(x => x.block !== "cierre")[session.index]; if (!b) return showClosing();
  if (b.block === "repaso") { launchReview({ max: b.n || 40 }); }
  else if (b.block === "vocabulario") { launchReview({ max: b.n || 10, unit: b.unit, title: `Vocabulario · ${b.unit}` }); }
  else if (b.block === "debiles") { launchReview({ max: 8, ids: weakCardIds(b.n || 8), theory: weakTheory, title: "Puntos débiles" }); }
  else if (b.block === "clase" || b.block === "destreza" && b.kind === "eo") { switchView("clase"); const idx = session.index; pendingLesson = { blockIndex: idx, plan: activePlan, minutes: b.min, kind: b.block === "destreza" ? "eo-n1" : b.kind, onEnd: r => { if (!session.active || session.index !== idx || session.done) return; if (r?.corta) { pendingLesson = lastLessonOpts; tooShort(); } else completeBlock(r); } }; classState("Pulsa «Empezar clase» cuando estés listo"); const tr = $("#transcript"); if (tr) tr.replaceChildren(el("p", b.block === "destreza" ? "Tarea de expresión oral tipo examen: Samira te planteará una situación en árabe y tendrás que hablar tú la mayor parte del tiempo. Al final te dará una nota y las correcciones. Pulsa «Empezar clase» cuando estés listo." : "Samira te presentará el vocabulario de la unidad en árabe y te lo explicará en español. Te pedirá que repitas y que respondas: habla cuando el estado diga «escuchando» o escribe abajo. Usa «Repite despacio» si no lo entiendes y «Terminar clase» para acabar.", "muted")); }
  else if (b.block === "destreza") { switchView("destrezas"); const kind = b.kind === "mixto" ? "co" : b.kind, mount = $("#skill-run"); mount.replaceChildren(); const title = kind === "co" ? "Comprensión oral: escucharás textos cortos en árabe y responderás preguntas en español." : kind === "ce" ? "Comprensión escrita: leerás textos cortos en árabe y responderás preguntas en español." : "Expresión escrita guiada: montarás un texto corto frase a frase, eligiendo entre modelos y escribiéndolos tú."; mount.append(el("p", title), btn("Empezar", () => { const t0 = activeClock(), done = r => { const mins = activeMinutes(t0); progreso.minutos ||= {}; progreso.minutos[today()] = Number(progreso.minutos[today()] || 0) + mins; void save("progreso", progreso); completeBlock({ ...r, minutes: mins }); }; if (kind === "ee") void runGuidedWriting(mount, { onDone: r => { done(r); advanceSession(); } /* «Terminar» pasa al paso siguiente o al resumen */, onFree: () => void runWriting(mount, { level: 1, onDone: done }) }); else void runQuiz(mount, { kind, level: 1, n: 6, onDone: done, onNext: () => advanceSession(), onExit: () => { mount.append(el("p", "Has salido del ejercicio. Pulsa «Saltar este paso» arriba o vuelve a empezarlo.", "muted")); } }); }, "btn pri")); }
  else if (b.block === "simulacro") { switchView("simulacro"); const mount = $("#sim-run"); mount.replaceChildren(); }
}
// Otra ronda el mismo día: se recalcula el plan con el progreso actual (unidad, vocabulario flojo, tarjetas pendientes) y la destreza cambia.
// Los días siguientes se adaptan solos, porque el plan sale siempre del progreso guardado.
function moreToday() {
  const prevKind = planBlocks().find(b => b.block === "destreza")?.kind, next = nextSkill() || SKILLS[(SKILLS.indexOf(prevKind) + 1) % SKILLS.length];
  basePlan ||= { plan: activePlan.slice(), hechos: planDone.slice() };
  const plan = todayPlan(progreso, srs.cards, Date.now(), errores?.items).filter(b => b.block !== "simulacro" && b.block !== "cierre").map(b => b.block === "destreza" ? { ...b, kind: next } : b).filter(onPhone);
  if (!plan.some(b => b.block === "destreza") && !caps.movil) plan.push({ block: "destreza", min: 10, kind: next });
  activePlan = [...plan, { block: "cierre", min: 1 }]; planDone = []; session = { active: true, index: 0, results: [], done: false, started: true, ronda: (session.ronda || 1) + 1 };
  saveDay(); renderSessionBar(); renderHoy(); launchPlanBlock();
}
function completeBlock(result, skipped = false) { if (!session.active || session.done) return; if (!skipped) { session.results[session.index] = result; if (!planDone.includes(session.index)) planDone.push(session.index); const b = planBlocks()[session.index]; if (b?.block === "destreza") localStorage.setItem("ca:ultimaDestreza", SKILLS.includes(b.kind) ? b.kind : "co"); } else if (caps.movil && !(session.skipped ||= []).includes(session.index)) session.skipped.push(session.index); session.done = true; saveDay(); pendingLesson = null; renderSessionBar(); renderHoy(); }
function advanceSession() { if (!session.active) return; session.index = nextPending(session.index); session.done = false; saveDay(); if (session.index >= planBlocks().length) return showClosing(); renderSessionBar(); renderHoy(); launchPlanBlock(); }
function showClosing() { localStorage.setItem("ca:sesionHecha", today()); const finishedPlan = activePlan.slice(), results = session.results.slice(); session = { active: false, index: 0, results: [], done: false, started: false }; saveDay(); renderHoy(); const v = $("#v-hoy"); v.querySelector(".closing-card")?.remove(); const c = card("Cierre de sesión"); c.classList.add("closing-card"); finishedPlan.filter(x => x.block !== "cierre").forEach((b, i) => { const r = results[i]; if (!r) return void c.append(el("p", `${({ repaso: "Repaso", clase: "Clase", destreza: "Destreza", vocabulario: "Vocabulario", simulacro: "Simulacro" })[b.block] || b.block}: ${planDone.includes(i) ? "hecho" : "saltado"}`, planDone.includes(i) ? null : "muted")); const label = b?.block === "vocabulario" ? `Vocabulario ${b.unit || ""}: ${r.correct}/${r.n} correctas` : b?.block === "repaso" ? `Repaso ${r.correct}/${r.n} correctas` : b?.block === "clase" || b?.kind === "eo" ? `Clase: nota ${r.nota ?? "—"}, ${r.nuevos?.length || 0} nuevos, ${r.errores?.length || 0} errores` : b?.block === "destreza" ? (r.guiada ? `Destreza: escritura guiada, ${r.escritas}/${r.total} frases escritas por ti` : `Destreza: ${r.pct ?? "—"}%`) : `Simulacro: ${r.pct ?? r.ee ?? "—"}`; c.append(el("p", label)); }); c.append(el("h3", "Plan de mañana")); const tomorrow = todayPlan(progreso, srs.cards, Date.now() + 86400000); c.append(el("p", tomorrow.map(x => `${x.block} (${x.min} min)`).join(" · "), "muted")); v.append(c); renderSessionBar(); switchView("hoy"); }

function renderClase() {
  const v = $("#v-clase"); v.replaceChildren(); v.append(header("Clase", "Practica árabe con Samira, por voz o por texto."));
  const layout = el("div", null, "layout2"), left = el("div"), right = el("aside");
  const session = card(); const top = el("div", null, "class-top row"); top.append(el("h2", `${currentUnit().id} · ${arabicTitle(currentUnit())}`)); const step = el("span", "PASO 1 / 4", "pill"); step.id = "class-step"; top.append(step); const timer = el("span", `${CLASS_MIN}:00`, "pill"); timer.id = "class-timer"; top.append(timer); const reconnectBtn = btn("Reconectar", () => { if (liveReconnect()) toast("Reconectando con Samira: la clase sigue donde estaba."); else toast("No hay ninguna clase en marcha."); }, "btn"); reconnectBtn.title = "Si Samira se queda callado o colgado, vuelve a conectar sin perder la clase"; top.append(reconnectBtn); top.append(btn("Terminar clase", () => { closeClass(); }, "btn danger")); session.append(top);
  const board = el("div", null, "board"); board.id = "board"; board.append(el("span", "Pizarra", "board-empty")); session.append(board);
  const state = el("span", "Listo", "state idle"); state.id = "class-state"; session.append(state);
  const transcript = el("div", null, "transcript"); transcript.id = "transcript"; session.append(transcript);
  const controls = el("div", null, "actions"); const startBtn = btn("Empezar clase", safely(() => { const opts = pendingLesson; pendingLesson = null; startLesson(opts || {}); }), "btn pri"), resetBtn = btn("↺ Reiniciar clase", safely(resetClass), "btn"); resetBtn.hidden = true;
  // Mientras hay clase, «Empezar» se cambia por «Reiniciar» (empieza de cero sin guardar la clase a medias). «Repite despacio» y «No lo sé» se piden con la voz.
  setInterval(() => { const on = classStarted || liveActive(); startBtn.hidden = on; resetBtn.hidden = !on; }, 400);
  controls.append(startBtn, resetBtn, btn("Terminar mi turno (Espacio)", () => liveActive() ? liveEndTurn() : forceEnd(), "btn"));
  const micLang = btn("", () => { sensor.setLang(sensor.lang === "es" ? "ar" : "es"); updateMicLang(); }, "btn"); micLang.id = "mic-lang"; const updateMicLang = () => { micLang.textContent = sensor.lang === "es" ? "Micro: español" : "Micro: árabe"; micLang.title = "Idioma en que se escribe lo que dices. Espacio (o L) lo cambia durante la clase"; micLang.hidden = !(sensor.engine === "edge" || caps.local); }; updateMicLang(); controls.append(micLang); session.append(controls);
  if (caps.local) setInterval(updateMicLang, 500);
  const entry = el("form", null, "entry"), input = el("input"); input.placeholder = "Escribe en español o árabe…"; input.setAttribute("aria-label", "Tu respuesta"); const send = btn("Enviar", () => {}, "btn pri"); send.type = "submit"; const kbd = attachArabicKeyboard(input); entry.append(input, send, kbd.button); entry.addEventListener("submit", e => { e.preventDefault(); if (!input.value.trim()) return; if (liveActive()) liveSend(input.value.trim(), true); else typeTurn(input.value.trim()); input.value = ""; }); session.append(entry); session.append(kbd); left.append(session);
  const notes = card("Apuntes de la clase"); notes.id = "class-notes"; const vocabHead = el("h3", "Vocabulario"), vocab = el("div", null, "notes-vocab"); vocab.id = "notes-vocab"; vocab.append(el("p", "Se irá llenando con lo que aprendas en la clase.", "muted notes-placeholder")); const notesHead = el("h3", "Notas"), notesText = el("div", null, "notes-text"); notesText.id = "notes-text"; notes.append(vocabHead, vocab, notesHead, notesText); right.append(notes); layout.append(left, right); v.append(layout);
  document.addEventListener("keydown", e => { spaceEnd(e); if (e.key.toLowerCase() === "l" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName) && !e.ctrlKey && !e.altKey && !e.metaKey) { const b = $("#mic-lang"); if (b && !b.hidden) b.click(); } });
}
// Espacio en la clase: con Samira en vivo cambia el micro entre árabe y español; en la clase por turnos termina el turno.
function spaceEnd(e) {
  if (e.code !== "Space" || e.repeat || !$("#v-clase").classList.contains("active")) return; const a = document.activeElement, tag = a?.tagName, mic = $("#mic-lang");
  if (["INPUT", "TEXTAREA", "SELECT"].includes(tag) || a?.isContentEditable || a?.closest?.("#report-box")) return;
  if (liveActive() && mic && !mic.hidden) { e.preventDefault(); if (tag === "BUTTON") a.blur(); mic.click(); return; } // también con otro botón enfocado: el espacio no lo pulsa
  if (tag !== "BUTTON") { e.preventDefault(); forceEnd(); }
}
function addLine(line, b = null, live = false) { const tr = $("#transcript"); if (!tr || !line || (!live && !line.text)) return b; if (line.who === "yo") bump(); if (!b) { b = el("div"); tr.append(b); } b.className = `bubble ${line.who === "yo" ? "yo" : "prof"}`; b.replaceChildren(); String(line.text).split(/([\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]+(?:[\s\u060c\u061b\u061f.,!?:]+[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]+)*[\u060c\u061b\u061f.!?]?)/).forEach((part, k) => { const t = part.trim().replace(/\s*«$/, "").replace(/^»\s*/, ""); if (!t || (k % 2 === 0 && !/\p{L}|\d/u.test(t))) return; const d = el("div", t, k % 2 ? "ar" : null); if (k % 2) d.dir = "rtl"; b.append(d); }); if (line.who === "prof" && line.lang === "ar") b.append(el("small", "Profesor · árabe")); else if (line.who === "prof") b.append(el("small", "Profesor · español")); tr.scrollTop = tr.scrollHeight; return b; }
const liveLang = t => (String(t).match(/[\u0600-\u06ff]/g) || []).length > (String(t).match(/[a-záéíóúñü]/gi) || []).length ? "ar" : "es";
function renderBoard() { const b = $("#board"); if (!b) return; b.replaceChildren(); if (!boardItems.length) return b.append(el("span", "Pizarra", "board-empty")); boardItems.forEach(item => { const line = el("div", null, "board-line"), ar = el("div", item.ar, "ar"); ar.dir = "rtl"; line.append(ar, el("div", `${item.tr || ""}${item.tr && item.es ? " · " : ""}${item.es || ""}`, "board-meaning")); b.append(line); }); }
let boardItems = [], noteItems = [], vocabItems = [];
function renderNotes() { const v = $("#notes-vocab"), n = $("#notes-text"); if (v) { v.replaceChildren(); if (!vocabItems.length) v.append(el("p", "Se irá llenando con lo que aprendas en la clase.", "muted notes-placeholder")); vocabItems.forEach(x => { const item = btn("", () => tts.say([{ text: spokenVowels(x.ar, x.tr), lang: "ar", speed: ajustes.velAr }]), "notes-vocab-item"); const ar = el("div", x.ar, "ar"); ar.dir = "rtl"; item.append(ar, el("small", `${x.tr || ""}${x.tr && x.es ? " · " : ""}${x.es || ""}`)); v.append(item); }); } if (n) { n.replaceChildren(); if (!noteItems.length) n.append(el("p", "Se irá llenando con lo que aprendas en la clase.", "muted notes-placeholder")); noteItems.forEach(x => { const line = el("p", x.text, "note-line"); if (x.ar) { const ar = el("span", ` ${x.ar}`, "ar"); ar.dir = "rtl"; line.append(ar); } n.append(line); }); } }
function addNote(x) { if (!x?.texto) return; noteItems.push({ text: x.texto, ar: x.ar || "" }); renderNotes(); }
function handleBoard({ action, item } = {}) { if (action === "clear") boardItems = []; else if (item && (action === "write" || action === "add")) { // Solo lo que se está hablando: dos líneas como mucho, y las de hace más de 40 s se van al añadir otra.
    const now = Date.now(); boardItems = action === "write" ? [] : boardItems.filter(x => now - x.at < 40000 && x.ar !== item.ar); boardItems = [...boardItems, { ...item, at: now }].slice(-2); if (!item.auto && !vocabItems.some(x => x.ar === item.ar)) vocabItems.push(item); renderNotes(); } renderBoard(); }
// «Terminar clase» la cierra del todo y al momento: se calla, suelta el micrófono y limpia la pantalla. Lo hecho se guarda por detrás.
let lessonId = 0;
const tooShort = () => toast("La clase ha sido muy corta y no cuenta: el paso sigue pendiente. Puedes empezarla otra vez o saltarla.");
// Estado de la clase: en rojo y fijo cuando ya está cerrada (micrófono y Gemini desconectados); en verde y con pulso solo mientras hay clase.
function classState(text) { const s = $("#class-state"); if (!s) return; s.textContent = text; s.classList.toggle("ended", /^Clase terminada/.test(text)); s.classList.toggle("idle", /^(Listo|Pulsa|Error|No se pudo)/.test(text)); }
function closeClass() {
  const on = classStarted || liveActive(), inSession = session.active && !session.done;
  // Sin clase empezada no hay nada que terminar: el paso sigue pendiente (antes se marcaba como hecho).
  if (!on) { if (inSession) toast("No hay ninguna clase en marcha. Pulsa «Empezar clase», o «Saltar este paso» si hoy no quieres hacerla."); else if (session.active) classContinue(); else switchView("hoy"); return; }
  const short = liveActive() && liveTooShort(); lessonId++; classStarted = false; clearInterval(timerId);
  if (liveActive()) void stopLiveClass(); else void stopClass();
  tts.cut?.(); boardItems = []; noteItems = []; vocabItems = []; renderBoard(); renderNotes(); $("#transcript")?.replaceChildren();
  const state = $("#class-state"), timer = $("#class-timer"); if (state) classState("Clase terminada · Gemini desconectado"); if (timer) timer.textContent = `${CLASS_MIN}:00`;
  if (session.active) { if (inSession && short) { pendingLesson = lastLessonOpts; tooShort(); } else if (inSession) completeBlock(null); classContinue(); } else switchView("hoy");
  if (!(inSession && short)) toast("Clase cerrada.");
}
// Resultado de una clase ya cerrada con el botón: se actualizan los datos sin tocar lo que haya ahora en pantalla.
async function lateEnd(result, opts) {
  progreso = { ...progreso, ...(await load("progreso", progreso)) }; srs = await load("srs", srs); renderProgreso();
  const i = opts.blockIndex; if (i != null && opts.plan === activePlan && planDone.includes(i) && !session.results[i] && !result?.corta) { session.results[i] = result; saveDay(); }
  if (result?.movil) toast("Clase guardada. Claude la revisará y sumará los minutos cuando abras la app en el PC."); else if (!result?.corta) toast(`Clase guardada${result?.nuevos?.length ? `: ${result.nuevos.length} palabras nuevas al repaso` : ""}.`);
}
function endClassAndContinue() { if (liveActive()) void stopLiveClass(); else if (classStarted) stopClass(); else if (!session.active) switchView("hoy"); }
function classContinue() { const tr = $("#transcript"); if (!tr || !session.active || !session.done) return; tr.querySelector(".class-next")?.remove(); const row = el("div", null, "class-next row"), go = btn("Continuar (Intro)", () => { row.remove(); advanceSession(); }, "btn pri"); row.append(el("span", "Clase terminada.", "muted"), go); tr.append(row); tr.scrollTop = tr.scrollHeight; go.focus(); }
function startTimer(minutes) { const start = Date.now(); clearInterval(timerId); timerId = setInterval(() => { const diff = minutes * 60000 - (Date.now() - start), left = Math.abs(diff); $("#class-timer").textContent = `${diff < 0 ? "+" : ""}${String(Math.floor(left / 60000)).padStart(2, "0")}:${String(Math.floor(left / 1000) % 60).padStart(2, "0")}`; }, 500); }
let lastLessonOpts = {};
async function resetClass() {
  if (!classStarted && !liveActive()) return;
  const opts = lastLessonOpts;
  if (liveActive()) await stopLiveClass({ discard: true }); else await stopClass();
  classStarted = false; clearInterval(timerId); toast("Clase reiniciada desde el principio");
  await startLesson(opts);
}
async function startLesson(opts = {}) {
  if (classStarted) return; const lesson = ++lessonId; lastLessonOpts = opts; classStarted = true; switchView("clase"); $("#transcript")?.replaceChildren(); const state = $("#class-state"); classState("Cargando voz y reconocimiento…");
  try {
    prepCache = await prepareUnit(progreso.unidad); if (lesson !== lessonId) return; boardItems = []; noteItems = []; vocabItems = []; renderBoard(); renderNotes();
    const liveKey = (ajustes.motor || "gemini") === "gemini" ? await readGeminiKey() : ""; if (lesson !== lessonId) return;
    if (liveKey) {
      const minutes = opts.minutes || CLASS_MIN; classState("Conectando con Gemini…");
      try {
        await startLiveClass(progreso.unidad, { minutes, kind: opts.kind || "nueva", onLine: l => addLine({ ...l, lang: liveLang(l.text) }, null, true), onLineUpdate: (b, l) => addLine({ ...l, lang: liveLang(l.text) }, b, true), onBoard: handleBoard, onNote: addNote, onFinish: () => endClassAndContinue(), onState: s => { if (lesson === lessonId) classState(s); }, onNew: addNoteVocabulary, onErr: () => {}, onEnd: result => { if (lesson !== lessonId) { void lateEnd(result, opts); return; } classStarted = false; void load("progreso", progreso).then(p => { const moved = p.unidad !== progreso.unidad; progreso = { ...progreso, ...p }; renderProgreso(); if (moved) toast(`Dominado: ${arabicTitle(unit(p.avance?.de) || { id: p.avance?.de || "bloque" })}. Pasas a ${arabicTitle(unit(p.unidad) || { id: p.unidad })}.`); }); clearInterval(timerId); classState("Clase terminada · Gemini desconectado"); if (result?.movil) toast("Clase guardada. Claude la revisará y sumará los minutos cuando abras la app en el PC."); else if (!result?.corta) toast(`Clase guardada${result?.nuevos?.length ? `: ${result.nuevos.length} palabras nuevas al repaso` : ""}.`); opts.onEnd?.(result); classContinue(); } });
        if (lesson !== lessonId) { if (liveActive() && !classStarted) void stopLiveClass({ discard: true }); return; }
        startTimer(minutes); return;
      } catch (e) { if (e.cancelled || lesson !== lessonId) return; toast(`Gemini no disponible (${e.message}). Sigo con el profesor clásico.`); }
    }
    if (!tts.ready && !tts.running) await tts.start(); let sensorUsable = sensor.running || sensor.ready;
    if (!sensor.running && !sensor.ready && caps.desk) { await sensor.start("auto"); sensorUsable = true; }
    else if (sensorUsable) sensorUsable = true;
    else { try { await sensor.start("auto"); sensorUsable = sensor.ready; } catch { sensorUsable = false; } }
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline && caps.desk && (!tts.ready || (sensorUsable && !sensor.ready))) await new Promise(r => setTimeout(r, 350));
    if (lesson !== lessonId) return;
    if (caps.desk && (!tts.ready || (sensorUsable && !sensor.ready))) { classState("No se pudo iniciar voz/micrófono. Revisa Sistema."); toast("Comprueba los componentes en Sistema; puedes continuar escribiendo."); }
    else classState(sensorUsable ? "escuchando" : "Modo escrito · micrófono no disponible");
    const minutes = opts.minutes || CLASS_MIN; startTimer(minutes);
    await startClass(progreso.unidad, { minutes, kind: opts.kind || "nueva", silence: ajustes.silencio, onLine: addLine, onState: s => { if (lesson === lessonId) classState(s); }, onStep: n => { const st = $("#class-step"); if (st) st.textContent = `PASO ${n} / 4`; }, onNew: addNoteVocabulary, onErr: () => {}, onEnd: result => { if (lesson !== lessonId) { void lateEnd(result, opts); return; } classStarted = false; void load("progreso", progreso).then(p => { const moved = p.unidad !== progreso.unidad; progreso = { ...progreso, ...p }; renderProgreso(); if (moved) toast(`Dominado: ${arabicTitle(unit(p.avance?.de) || { id: p.avance?.de || "bloque" })}. Pasas a ${arabicTitle(unit(p.unidad) || { id: p.unidad })}.`); }); clearInterval(timerId); classState("Clase terminada"); opts.onEnd?.(result); classContinue(); } });
  } catch (e) { if (lesson !== lessonId) return; classStarted = false; classState("Error al preparar la clase"); toast(e.message || String(e)); }
}
function addNoteVocabulary(x) { if (x?.ar && !vocabItems.some(y => y.ar === x.ar)) { vocabItems.push(x); renderNotes(); } }

function reviewTotals(cards) { const ids = [...new Set(cards.map(c => c.unit))]; return { due: due(cards).length, n: cards.length, units: ids.length, ret: Math.round(ids.reduce((a, id) => a + (retention(cards, id) || 0), 0) / Math.max(1, ids.length) * 100) }; }
function paintReviewStats(stats, cards, s) {
  const t = reviewTotals(cards || []), head = el("div", null, "st-head"); head.append(el("span", ""), el("small", "Esta sesión"), el("small", "Total"));
  const rows = [["Pendientes", s ? s.left : "—", t.due], ["Tarjetas", s ? `${s.answered} hechas` : "—", t.n], ["Aciertos", s && s.answered ? `${s.correct}/${s.answered}` : "—", "—"], ["Unidades", "—", t.units], ["Retención media", s && s.answered ? `${Math.round(s.correct / s.answered * 100)}%` : "—", `${t.ret}%`]];
  stats.replaceChildren(head, ...rows.map(([a, x, y]) => { const d = el("div"); d.append(el("span", a), el("small", String(x)), el("b", String(y))); return d; }));
}
document.addEventListener("review-progress", e => { const st = $("#repaso-stats"); if (!st || !e.detail) return; srs = { ...srs, cards: e.detail.cards }; paintReviewStats(st, e.detail.cards, e.detail); });
// Caja para preguntar al profesor durante el repaso (sobre la tarjeta que está en pantalla).
function helpChat(getMount = () => $("#review-run"), what = "el repaso de vocabulario", cls = "rv-chat") {
  const box = el("aside", null, `${cls} help-chat gw-chat`), log = el("div", null, "gw-log"), q = el("textarea"), send = btn("Preguntar", () => void ask(), "btn pri"), row = el("div", null, "gw-ask"), history = [];
  q.rows = 2; q.placeholder = "Pregunta lo que no entiendas de lo que tienes en pantalla: una palabra, la gramática, cómo se pronuncia…"; row.append(q, send); box.append(el("h3", "Pregunta a la profesora"), log, row);
  q.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); void ask(); } else e.stopPropagation(); });
  const bubble = (who, text) => { const b = el("div", text, `gw-msg ${who}`); b.dir = "auto"; log.append(b); log.scrollTop = log.scrollHeight; return b; };
  const write = (b, text) => { b.dir = "ltr"; b.replaceChildren(mixedLines(text)); log.scrollTop = log.scrollHeight; };
  const ask = async () => { const text = q.value.trim(); if (!text || send.disabled) return; q.value = ""; bubble("me", text); const out = bubble("bot", "…"); send.disabled = true;
    const m = getMount(), c = m?._card, seen = String(m?.innerText || "").replace(/\n{2,}/g, "\n").slice(0, 1500), ctx = `Está haciendo ${what}.${c ? ` Tarjeta en pantalla: ${c.ar}${c.tr ? ` (${c.tr})` : ""} = ${c.es}.` : ""}\nLo que ve ahora en pantalla:\n${seen || "(nada)"}`;
    const prompt = `Eres Samira, la profesora de árabe de un alumno hispanohablante principiante (A1) que prepara el SLP. ${ctx}\nSi en pantalla hay una pregunta que aún no ha respondido, ayúdale a entenderla (palabras, gramática) sin decirle cuál es la opción correcta.\nConversación previa:\n${history.slice(-6).join("\n") || "(ninguna)"}\nPregunta del alumno: ${text}\nResponde en español, claro y breve (máximo 90 palabras), sin markdown. Cada palabra o frase en árabe va sola en su línea, con su pronunciación y su traducción en la línea siguiente; no mezcles árabe y español en la misma línea. Escribe el árabe siempre vocalizado y, si ayuda, la pronunciación entre paréntesis. Explica la gramática con ejemplos de su nivel.`;
    try { const r = await askSample(prompt, { modelTier: "default", profesora: true, onText: x => write(out, x.text) }); const answer = (typeof r === "string" ? r : r?.text || out.textContent).trim(); write(out, answer); history.push(`Alumno: ${text}`, `Profesor: ${answer}`); }
    catch (e) { out.textContent = `No he podido responder: ${e.message || e}`; out.classList.add("err"); } finally { send.disabled = false; q.focus(); } };
  return box;
}
const halfReview = () => { try { return JSON.parse(localStorage.getItem("ca:medias:repaso") || "null")?.date === new Date().toLocaleDateString("sv-SE"); } catch { return false; } };
function renderRepaso() {
  const v = $("#v-repaso"); v.replaceChildren(); v.append(header("Repaso", "Consolida palabras y expresiones con repetición espaciada.")); const stats = el("div", null, "stats");
  stats.id = "repaso-stats"; paintReviewStats(stats, srs.cards, null); v.append(stats); v.append(helpChat());
  const run = card("Sesión de repaso"); const mount = el("div"); mount.id = "review-run"; run.append(mount); v.append(run); if (session.active) { const b = activePlan.filter(x => x.block !== "cierre")[session.index]; if (session.done && b?.block === "repaso") mount.append(el("p", "Repaso hecho. Pulsa «Siguiente» en la barra de arriba para continuar con la sesión.", "muted")); } else if (!halfReview() && shownPlan().plan.some((b, i) => b.block === "repaso" && shownPlan().hechos.includes(i))) mount.append(el("p", "Repaso de hoy completado. Vuelve mañana para el siguiente.", "muted")); else void runReview(mount, { max: 40, onDone: async r => { srs = await load("srs", { cards: [] }); logReview(r); await save("progreso", progreso); markPlanBlock("repaso", r); renderRepaso(); } });
}
async function awaitLoadSrs() { srs = await load("srs", { cards: [] }); }
let selectedLevel = 1;
function renderDestrezas() {
  const v = $("#v-destrezas"); v.replaceChildren(); v.append(helpChat(() => $("#skill-run"), "un ejercicio de destrezas del examen SLP", "side-help")); v.append(header("Destrezas", "Comprensión oral, comprensión escrita y expresión escrita. La expresión oral se practica en la clase.")); const level = el("div", null, "row"); [1, 2].forEach(n => level.append(btn(`N${n}`, () => { selectedLevel = n; level.querySelectorAll("button").forEach(b => b.classList.toggle("pri", b.textContent === `N${n}`)); }, `btn${n === selectedLevel ? " pri" : ""}`))); v.append(level);
  const tiles = el("div", null, "tiles"); [["CO", "Comprensión oral", "co"], ["CE", "Comprensión escrita", "ce"], ["EE", "Expresión escrita", "ee"]].forEach(([label, desc, kind]) => { const t = btn("", () => {}, "tile"); t.replaceChildren(el("b", label), el("span", desc, "muted")); t.addEventListener("click", () => kind === "ee" ? (selectedLevel === 1 ? runGuidedWriting($("#skill-run"), { onDone: renderDestrezas, onFree: () => runWriting($("#skill-run"), { level: 1, onDone: renderDestrezas }) }) : runWriting($("#skill-run"), { level: selectedLevel, onDone: renderDestrezas })) : launchSkill(kind, selectedLevel)); tiles.append(t); }); v.append(tiles); const mount = el("div", null, "card"); mount.id = "skill-run"; v.append(mount);
}
function launchSkill(kind, level, done = () => {}) { const mount = $("#skill-run"); if (!mount) return done(); mount.replaceChildren(); const fn = kind === "ee" ? (level === 1 ? runGuidedWriting(mount, { onDone: done, onFree: () => runWriting(mount, { level, onDone: done }) }) : runWriting(mount, { level, onDone: done })) : runQuiz(mount, { kind, level, n: 6, onDone: done }); Promise.resolve(fn).catch(e => toast(e.message || String(e))); }
function renderSimulacro() {
  const v = $("#v-simulacro"); v.replaceChildren(); v.append(helpChat(() => $("#sim-run"), "un simulacro del examen SLP", "side-help")); v.append(header("Simulacro SLP Funcional", "Practica el formato de examen por destrezas.")); const c = card("Estructura y bandas");
  c.append(el("p", "CO: 35 preguntas / 60′ · EO: ~15′ · CE: 30 textos / 60′ · EE: 60′, 200–250 palabras.")); c.append(el("p", "Bandas: <30 = 0 · 30–40 = 0+ · 40–60 = 1 · 60–70 = 1+ · ≥70 = 2", "muted")); const mount = el("div"); mount.id = "sim-run"; const start = btn("Empezar simulacro", safely(() => runSimulacro(mount, { onDone: r => { if (session.active) completeBlock(r); else renderSimulacro(); } })), "btn pri"); start.id = "sim-start"; c.append(start, mount); v.append(c);
  const past = card("Simulacros anteriores"); (progreso.simulacros || []).slice().reverse().forEach(x => past.append(el("p", `${x.fecha || "Fecha"} · CO ${x.co ?? "—"}% · CE ${x.ce ?? "—"}% · EE ${x.ee ?? "—"}/5`))); if (!progreso.simulacros?.length) past.append(el("p", "Todavía no hay resultados.", "muted")); v.append(past);
}
function renderProgreso() {
  const v = $("#v-progreso"); v.replaceChildren(); v.append(header("Progreso", "Tu recorrido de aprendizaje y actividad reciente.")); const groups = new Map();
  path().forEach(id => { const u = unit(id); const key = u?.level || id.split(".")[0]; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(id); });
  const cards = srs.cards || [], vs = vocabState(cards), total = Object.values(progreso.minutos || {}).reduce((a, n) => a + Number(n || 0), 0);
  const firstPhase = [...groups.values()][0] || [], doneUnits = firstPhase.filter(unitDone).length;
  const reps = Object.entries(progreso.repasos || {}).sort(([a], [b]) => a.localeCompare(b)), last7 = reps.filter(([d]) => Date.now() - Date.parse(d + "T00:00:00") < 7 * 86400000), acc = last7.reduce((a, [, x]) => [a[0] + x.ok, a[1] + x.n], [0, 0]);
  const kpis = el("div", null, "kpis"); [["Minutos en total", String(total)], ["Racha", dias(streak(progreso))], ["Unidades terminadas", `${doneUnits}/${firstPhase.length}`], ["Palabras consolidadas", `${vs[2]}/${cards.length}`], ["Acierto en el repaso · 7 días", acc[1] ? `${Math.round(acc[0] / acc[1] * 100)}%` : "—"]].forEach(([k, val]) => { const d = el("div"); d.append(el("span", k), el("b", val)); kpis.append(d); }); v.append(kpis);
  const grid = el("div", null, "prog-grid");
  const activity = card("Minutos por día · últimos 28 días"), series = minutesSeries(28); activity.append(areaChart(series, { width: 640, height: 170, unit: "min", title: "Minutos por día, últimos 28 días" }), dataTable(["Día", "Minutos"], series.filter(p => p.value).map(p => [p.label, p.value]))); activity.classList.add("wide"); grid.append(activity);
  const goals = card("Objetivos"), dailyPlan = activePlan.reduce((a, b) => a + Number(b.min || 0), 0) || 35, weekMin = weekMinutes(), rings = el("div", null, "rings");
  rings.append(ring(weekDays(), WEEK_GOAL, { label: "Días esta semana", sub: `meta: ${WEEK_GOAL} de 7` }), ring(weekMin, WEEK_GOAL * dailyPlan, { label: "Minutos esta semana", sub: `meta: ${WEEK_GOAL} × ${dailyPlan} min` }), ring(doneUnits, firstPhase.length, { label: "Unidades de la fase", sub: "terminadas" })); goals.append(rings); grid.append(goals);
  const vocab = card("Vocabulario por unidad"), byUnit = new Map(); cards.forEach(c => { if (!byUnit.has(c.unit)) byUnit.set(c.unit, [0, 0, 0]); byUnit.get(c.unit)[!c.reps ? 0 : (c.stab || 0) >= 7 ? 2 : 1]++; });
  if (cards.length) { const rows = [...byUnit].map(([id, parts]) => ({ label: id, parts, note: progreso.unidades?.[id]?.nota ? `clase ${progreso.unidades[id].nota}/5` : `${parts.reduce((a, b) => a + b, 0)}` })); const top = el("div", null, "vocab-top"); top.append(donut(VOCAB_NAMES.map((label, i) => ({ label, value: vs[i], color: RAMP[i] })), { size: 110, center: String(cards.length), sub: "palabras", title: "Vocabulario total" })); vocab.append(top, stackBars(rows, VOCAB_NAMES), dataTable(["Unidad", ...VOCAB_NAMES], rows.map(r => [r.label, ...r.parts]))); vocab.append(el("p", "Consolidada: la recuerdas con seguridad durante una semana o más. «Clase 4/5»: nota de la última clase de esa unidad, de 1 (muy flojo) a 5 (perfecto). La unidad se da por dominada con un 3 o más (4 en los bloques REF) y el 85 % de su vocabulario recordado en el repaso.", "muted small")); } else vocab.append(el("p", "Todavía no hay palabras en el repaso.", "muted"));
  grid.append(vocab);
  const accuracy = card("Acierto en el repaso"); if (reps.length) { const pts = reps.slice(-14).map(([d, x]) => ({ label: dateLabel(d), value: Math.round(x.ok / x.n * 100), extra: [["Tarjetas", `${x.ok} de ${x.n}`]] })); accuracy.append(areaChart(pts, { width: 420, height: 150, unit: "%", max: 100, line: true, title: "Porcentaje de acierto por día" })); } else accuracy.append(el("p", "Se irá llenando con tus repasos: cada repaso terminado añade un punto.", "muted")); grid.append(accuracy);
  const cats = card("Errores frecuentes"), counts = {}; (errores.items || []).forEach(x => counts[x.cat || "otro"] = (counts[x.cat || "otro"] || 0) + (x.n || 1)); const top = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 8); if (top.length) cats.append(hbars(top.map(([label, value]) => ({ label, value })), { unit: "errores" })); else cats.append(el("p", "Todavía no hay errores registrados.", "muted")); grid.append(cats);
  v.append(grid);
  for (const [phase, ids] of groups) { const c = card(`Fase ${phase}`), list = el("div", null, "list"); ids.forEach(id => { const u = unit(id), data = progreso.unidades?.[id] || {}, status = data.nota >= 3 && canAdvance(progreso, srs.cards, id).ok ? "Terminada" : id === progreso.unidad ? "En curso" : "Pendiente"; const row = el("div", null, `list-row ${status === "Terminada" ? "status-done" : id === progreso.unidad ? "status-current" : ""}`); row.append(el("span", `${id} · ${arabicTitle(u)} — ${status}${data.nota ? ` · nota ${data.nota}` : ""}`)); if (id === progreso.unidad) row.append(btn("Ir a esta unidad", () => { progreso.unidad = id; save("progreso", progreso); renderHoy(); }, "btn")); list.append(row); }); c.append(list); v.append(c); }
  if (caps.desk?.shell?.showItemInFolder) v.append(btn("Abrir carpeta de datos", () => caps.desk.shell.showItemInFolder(paths.datos), "btn"));
}
function renderSistema() {
  const v = $("#v-sistema"); v.replaceChildren(); v.append(header("Sistema", "Estado de voz, reconocimiento y preferencias.")); const c = card("Diagnóstico"), list = el("ul", null, "diag"); c.append(list); const refresh = async () => { list.replaceChildren(); const items = await diag(); if (caps.local) items.sort((a, b) => (a.id === "energia" ? -1 : 0) - (b.id === "energia" ? -1 : 0)); for (const item of items) { const li = el("li"), dot = el("i", null, `dot ${item.ok === true ? "ok" : item.ok === false ? "bad" : "wait"}`); li.append(dot, el("span", null)); li.lastChild.append(el("b", item.label), el("small", item.detail || "")); if (caps.local && item.id === "energia") li.lastChild.append(el("small", "Si la CPU va lenta: Fn+Q o Lenovo Vantage → modo Rendimiento, y cargador original")); list.append(li); } }; void refresh();
  if (caps.local) { c.append(btn("Abrir carpeta de registros", () => caps.desk.api("/api/open", { what: "logs" }), "btn"), btn("Cerrar programa", safely(async () => { await caps.desk.api("/api/shutdown"); window.close(); }), "btn")); }
  const log = el("pre", "Listo."); c.append(btn("Instalar componentes", safely(async () => { log.textContent = "Instalando…"; const result = await installDeps(line => { log.textContent += `\n${line}`; }); log.textContent += `\n${result.ok ? "Instalación completada" : "Instalación fallida"}\n${result.out || ""}`; await refresh(); }), "btn pri"), log); v.append(c);
  const engines = card("Motores de voz"); engines.append(el("p", JSON.stringify(tts.engines || "Sin información hasta iniciar TTS"))); const errorsCard = card("Últimos errores"); errorsCard.append(el("h3", "Sensor"), el("pre", lastErrors("sensor").join("\n") || "Sin errores"), el("h3", "TTS"), el("pre", lastErrors("tts").join("\n") || "Sin errores")); v.append(engines, errorsCard);
  const gem = card("Conversación por voz · Gemini Live"); gem.id = "gemini";
  gem.append(el("p", "Conversación fluida en tiempo real: puedes interrumpir al profesor y te responde al momento. Claude sigue preparando las unidades, las correcciones y el repaso.", "muted"));
  const gform = el("form", null, "list");
  const motorL = el("label", "Motor de conversación"), motor = document.createElement("select"); [["gemini", "Gemini Live (fluido, recomendado)"], ["claude", "Claude (clásico, por turnos)"]].forEach(([x, t]) => { const o = el("option", t); o.value = x; motor.append(o); }); motor.value = ajustes.motor || "gemini"; motorL.append(motor);
  const slots = [1, 2, 3].map(n => { const l = el("label", n === 1 ? "Clave 1 (principal)" : `Clave ${n} (reserva)`), i = document.createElement("input"); i.type = "password"; i.autocomplete = "off"; i.style.flex = "1"; const slot = { l, i, stored: false, removed: false }; const q = btn("Quitar", () => { slot.removed = true; i.value = ""; i.placeholder = "Se quitará al guardar"; }, "btn"); Object.assign(l.style, { display: "flex", alignItems: "center", gap: ".8em" }); l.append(i, q); return slot; });
  const espL = el("label", "Espera antes de que responda"), esp = document.createElement("select"); [[600, "Muy corta (0,6 s)"], [900, "Corta (0,9 s, recomendada)"], [1200, "Media (1,2 s)"], [1600, "Larga (1,6 s): me da tiempo a pensar"]].forEach(([x, t]) => { const o = el("option", t); o.value = x; esp.append(o); }); esp.value = String(ajustes.liveSilencio || 900); espL.append(esp);
  const vozL = el("label", "Voz del profesor"), voz = document.createElement("select"); LIVE_VOICES.forEach(x => { const o = el("option", x); o.value = x; voz.append(o); }); voz.value = ajustes.liveVoice || "Kore"; vozL.append(voz);
  const gstate = el("div", "Comprobando claves…", "muted");
  const showSlots = keys => slots.forEach((x, n) => { x.stored = !!keys[n]; x.removed = false; x.i.value = ""; x.i.placeholder = x.stored ? "Guardada ✓ — deja vacío para mantenerla" : "Pega aquí la clave"; });
  void readGeminiKeys().then(keys => { showSlots(keys); gstate.textContent = keys.length ? `${keys.length} clave(s) guardada(s).` : "Aún no hay clave: pégala arriba y pulsa «Guardar y probar»."; });
  const gsave = btn("Guardar y probar", safely(async () => { const old = await readGeminiKeys(); const keys = slots.map((x, n) => x.i.value.trim() || (x.removed ? "" : old[n] || "")).filter(Boolean); await saveGeminiKeys(keys); ajustes.motor = motor.value; ajustes.liveVoice = voz.value; ajustes.liveSilencio = Number(esp.value); await save("ajustes", ajustes); showSlots(keys); if (!keys.length) { gstate.textContent = "Ajustes guardados, pero no hay ninguna clave."; return; } gstate.textContent = "Probando las claves con Gemini…"; const lines = []; for (const [n, key] of keys.entries()) { let r; for (const m of LIVE_MODELS) { r = await testLive(key, m); if (r.ok) break; } lines.push(r.ok ? `Clave ${n + 1}: correcta ✓ (modelo ${r.model})` : `Clave ${n + 1}: no funciona — ${r.error}`); } gstate.replaceChildren(...lines.map(t => el("p", t))); toast(lines.every(t => t.includes("✓")) ? "Claves de Gemini listas" : "Revisa las claves de Gemini"); }), "btn pri");
  gform.addEventListener("submit", e => e.preventDefault()); [motorL, vozL, espL].forEach(l => Object.assign(l.style, { display: "flex", alignItems: "center", gap: ".8em" })); gform.append(motorL, ...slots.map(x => x.l), vozL, espL, gsave); gem.append(gform, gstate, el("p", "Cada clave debe ser de un proyecto o cuenta de Google distinto: las claves del mismo proyecto comparten la cuota. Si una se queda sin cuota durante la clase, se pasa sola a la siguiente con un resumen de lo hecho.", "muted"), el("p", "Plan gratuito: Google puede usar estas conversaciones para mejorar sus productos.", "muted")); v.append(gem);
  const cfg = card("Ajustes"); const form = el("form", null, "list");
  const vel = fieldRange("Velocidad árabe", "velAr", .6, 1, .05, ajustes.velAr), silence = fieldRange("Silencio fin de turno (ms)", "silencio", 1500, 6000, 250, ajustes.silencio);
  ajustes.modelos ||= { quick: "haiku", default: "sonnet", ...(ajustes.modelos || {}) };
  const modelSelect = (label, name, values, selected) => { const l = el("label", label), s = document.createElement("select"); s.name = name; values.forEach(x => { const o = el("option", x); o.value = x; s.append(o); }); s.value = selected; l.append(s); return s; };
  const quickModel = caps.local ? modelSelect("Modelo de clase", "modelQuick", ["haiku", "sonnet"], ajustes.modelos.quick) : null, defaultModel = caps.local ? modelSelect("Preparación y correcciones", "modelDefault", ["sonnet", "opus"], ajustes.modelos.default) : null, sttModel = caps.local ? modelSelect("Reconocimiento de voz (edge rápido, online · small/turbo locales)", "modelStt", ["edge", "small", "turbo"], ajustes.modelos.stt || "edge") : null;
  const voiceLabel = el("label", "Voz árabe"); const voice = document.createElement("select"); voice.name = "vozAr"; ["ar-SA-HamedNeural", "ar-SA-ZariyahNeural", "ar-EG-SalmaNeural", "ar-EG-ShakirNeural"].forEach(x => { const o = el("option", x); o.value = x; voice.append(o); }); voice.value = ajustes.vozAr; voiceLabel.append(voice);
  const themeLabel = el("label", "Tema"); const theme = document.createElement("select"); theme.name = "tema"; [["auto", "Automático"], ["dark", "Oscuro"], ["light", "Claro"]].forEach(([x, t]) => { const o = el("option", t); o.value = x; theme.append(o); }); theme.value = ajustes.tema; themeLabel.append(theme);
  const btMic = caps.local ? modelSelect("Con cascos Bluetooth, hablar por el micrófono de (el de los cascos baja la calidad del sonido mientras está abierto)", "micBt", ["cascos", "portatil"], ajustes.micBt || "cascos") : null;
  form.append(vel, silence, voiceLabel); if (btMic) form.append(btMic); if (quickModel) form.append(quickModel, defaultModel, sttModel); form.append(btn("Guardar ajustes", e => {}, "btn pri")); form.addEventListener("submit", e => e.preventDefault()); const saveBtn = form.querySelector("button"); saveBtn.addEventListener("click", e => { e.preventDefault(); ajustes.velAr = Number(form.elements.velAr.value); ajustes.silencio = Number(form.elements.silencio.value); ajustes.vozAr = voice.value; ajustes.tema = theme.value; if (btMic) { ajustes.micBt = btMic.value; sensor.btPref = btMic.value; } if (quickModel) { ajustes.modelos.quick = quickModel.value; ajustes.modelos.default = defaultModel.value; if ((ajustes.modelos.stt || "edge") !== sttModel.value) { ajustes.modelos.stt = sttModel.value; void save("ajustes", ajustes).then(() => { sensor.stop(); return sensor.start("auto"); }); } } applyTheme(); void save("ajustes", ajustes); toast("Ajustes guardados"); }); cfg.append(form); v.append(cfg);
}
function fieldRange(label, name, min, max, step, value) { const l = el("label", `${label} · ${value}`); const i = document.createElement("input"); i.type = "range"; i.name = name; i.min = min; i.max = max; i.step = step; i.value = value; i.addEventListener("input", () => { l.firstChild.textContent = `${label} · ${i.value}`; }); l.append(i); return l; }
// La app usa solo el tema oscuro (estilo C).
function applyTheme() { document.documentElement.dataset.theme = "dark"; }

async function boot() {
  await initCaps(); caps.fondo = !caps.movil && new URLSearchParams(location.search).get("fondo") === "1"; /* página invisible del servidor: sin voz ni micrófono */ await recoverPending(); try { await arrancarNube({ busyNow: () => classStarted || liveActive() }); } catch (e) { console.warn("Nube", e); } await loadCurriculum();
  const defaults = { inicio: today(), fase: 0, unidad: path()[0], unidades: {}, simulacros: [], minutos: {} };
  progreso = { ...defaults, ...(await load("progreso", defaults)) }; fixMinutes(); if (!path().includes(progreso.unidad)) { progreso.unidad = path()[0]; save("progreso", progreso); } // A1.1–A1.2 se repasan en los bloques de refresco
  srs = await load("srs", { cards: [] }); srs.cards ||= []; errores = await load("errores", { items: [] }); errores.items ||= [];
  ajustes = { velAr: .85, silencio: 3000, vozAr: "ar-SA-HamedNeural", tema: "auto", modelos: { quick: "haiku", default: "sonnet" }, ...(await load("ajustes", {})) }; ajustes.modelos = { quick: "haiku", default: "sonnet", ...(ajustes.modelos || {}) }; applyTheme();
  const canvas = $("#brand-icon"), url = drawIcon(canvas, 36); if (caps.desk?.app?.dock?.setIcon) { const icon = document.createElement("canvas"); const iconUrl = drawIcon(icon, 256); caps.desk.app.dock.setIcon(iconUrl); }
  if (!caps.desk && !caps.movil) { $("#browser-banner").hidden = false; $("#install-app").addEventListener("click", safely(async () => { const desk = await window.claude?.use("desktop"); const install = desk?.install; if (!install) return toast("Abre esta página en la app de escritorio para instalarla."); const state = await install.state?.(); if (state?.installed) return install.open?.(); await install.request?.(); })); }
  $("#rail-streak").textContent = `Racha · ${dias(streak(progreso))}`;
  document.querySelectorAll(".tab").forEach(t => t.addEventListener("click", () => switchView(t.dataset.view, { plan: !!caps.movil })));
  restoreDay(); renderHoy(); renderClase(); renderRepaso(); renderDestrezas(); renderSimulacro(); renderProgreso(); renderSistema();
  if (caps.local) { const status = el("small", "Preparando profesor…"), audioStatus = el("small", "Preparando voz…"), micStatus = el("small", "Preparando micrófono…"); $(".rail-foot").prepend(micStatus, audioStatus, status); onLocalEvent("claude", x => { if (x.tier === "quick") status.textContent = x.warm ? "Profesor listo" : "Preparando profesor…"; }); setInterval(() => { audioStatus.textContent = tts.ready ? (tts.salida ? `Voz · ${tts.salida}` : "Voz lista") : "Preparando voz…"; audioStatus.title = tts.salida ? `La voz sale por: ${tts.salida}` : ""; micStatus.textContent = sensor.ready ? (sensor.engine === "edge" ? "Micrófono listo (Edge)" : sensor.micBt ? "Micro de los cascos: voz peor" : sensor.mic ? `Micro · ${sensor.mic.replace(/\s*\(.*$/, "")}` : "Micrófono listo") : "Preparando micrófono…"; micStatus.title = sensor.micBt ? "Solo hay el micrófono de los auriculares Bluetooth: al usarlo pasan a modo manos libres y la voz suena como un teléfono. Con un micrófono del PC, webcam o USB se oye mejor." : sensor.mic ? `Micrófono en uso: ${sensor.mic}` : ""; }, 1000); }
  sensor.btPref = ajustes.micBt || "cascos";
  sensor.on("stt_empty", () => toast("Edge no devuelve texto al hablar: paso al reconocimiento de este PC. Espera unos segundos y repite."));
  if (caps.desk) { void (async () => { if (!caps.fondo) { try { await tts.start(); } catch (e) { toast("No se pudo iniciar la voz"); } try { await sensor.start("auto"); } catch (e) { toast("No se pudo iniciar el micrófono"); } } try { await prepareUnit(progreso.unidad); const ids = path(), at = ids.indexOf(progreso.unidad), ahead = nube.cfg ? 5 : 1; for (const next of ids.slice(at + 1, at + 1 + ahead)) await prepareUnit(next); if (nube.cfg) void sincronizar({ pull: false }); } catch (e) { console.warn("Preparación anticipada", e); } })(); }
  const hashView = location.hash.slice(1); switchView(views.includes(hashView) ? hashView : session.started ? "hoy" : (localStorage.getItem("ca:lastTab") || "hoy"));   // con la sesión a medias se abre en Hoy, donde está «Continuar sesión»
  if (hashView === "sistema") setTimeout(() => document.getElementById("gemini")?.scrollIntoView({ block: "start" }), 300);
}
// Errores del navegador al log de disco, para poder diagnosticarlos después.
const navLog = []; function logNav(msg) { navLog.push(`${new Date().toISOString()} ${String(msg).slice(0, 600)}`); navLog.splice(0, navLog.length - 80); if (caps.desk?.fs && paths.dir) void caps.desk.fs.writeFile(paths.dir + "\\logs\\navegador.log", navLog.join("\n") + "\n", "utf8").catch(() => {}); }
addEventListener("error", e => logNav(`ERROR ${e.message} @ ${e.filename}:${e.lineno}`)); addEventListener("unhandledrejection", e => logNav(`PROMESA ${e.reason?.stack || e.reason}`));
const origToast = toast; toast = message => { logNav(`AVISO ${message}`); origToast(message); };
// Reportar fallos: guarda en datos\reportes.json lo que cuenta el alumno, la pantalla en ese momento y lo último que pasó (clics, Intro, audios), para corregirlo luego con Claude Code («corrige los errores reportados»).
const activeView = () => document.querySelector(".view.active")?.id?.replace("v-", "") || "?";
document.addEventListener("click", e => { const b = e.target.closest?.("button, a, summary"); if (b && !b.closest("#report-box")) logNav(`CLIC [${activeView()}] ${(b.textContent || b.title || "").trim().slice(0, 80)}`); }, true);
document.addEventListener("keydown", e => { const a = document.activeElement; if (e.key === "Enter" && !e.repeat && !a?.closest?.("#report-box")) logNav(`INTRO [${activeView()}] en ${a?.tagName || "?"}${a?.value ? ` «${String(a.value).slice(0, 60)}»` : ""}`); }, true);
{ const origSay = tts.say.bind(tts); tts.say = (lines, opts) => { logNav(`AUDIO [${activeView()}] ${(lines || []).map(l => l.text).join(" | ").slice(0, 120)}`); return origSay(lines, opts); }; }
function openReport() {
  if ($("#report-box")) return $("#report-box textarea")?.focus();
  const vista = activeView(), pantalla = (() => { const v = document.querySelector(".view.active"); if (!v) return ""; const keys = [...v.querySelectorAll(".kbd-keys")].filter(k => !k.hidden); keys.forEach(k => { k.hidden = true; }); const t = v.innerText; keys.forEach(k => { k.hidden = false; }); return t; })().replace(/\n{2,}/g, "\n").slice(0, 1500), rastro = navLog.slice(-40), iso = new Date().toISOString();
  const box = el("div", null, "card report-box"); box.id = "report-box"; const ta = el("textarea"); ta.rows = 4; ta.placeholder = "¿Qué ha fallado? Ej.: en el repaso sonaron dos audios seguidos";
  const close = () => box.remove();
  const send = btn("Guardar", () => { const texto = ta.value.trim(); if (!texto) return ta.focus(); void (async () => { send.disabled = true; const ok = await addReport({ id: Date.now(), fecha: new Date(iso).toLocaleString("es-ES"), iso, vista, texto, pantalla, rastro, estado: "pendiente" }); close(); toast(caps.movil ? "Fallo guardado. Llegará al PC con la siguiente sincronización (aunque ahora esté apagado)." : ok ? "Fallo guardado. Cuando abras Claude Code en la carpeta del proyecto, dile «corrige los errores reportados»." : "Sin conexión con el programa: el fallo queda en esta ventana y pasará al disco cuando la cierres y la vuelvas a abrir."); })(); }, "btn pri");
  ta.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  const row = el("div", null, "row"); row.append(send, btn("Cancelar", close, "btn"));
  box.append(el("h3", "Reportar un fallo"), el("p", `Se guarda con la pantalla en la que estás (${vista}), la hora y lo último que ha pasado.`, "muted"), ta, row); document.body.append(box); ta.focus();
}
$("#report-btn")?.addEventListener("click", openReport);
// Si se pierde la conexión con el programa durante más de unos segundos, se dice claramente.
{ let timer = null; const bar = el("div", "Se ha perdido la conexión con el programa: la voz y la profesora no responden. Cierra esta ventana y vuelve a abrir la app; la sesión de hoy sigue por el paso en el que estabas.", "conn-lost"); bar.hidden = true; bar.setAttribute("role", "alert"); document.body.append(bar);
  onConnection(ok => { if (ok) { clearTimeout(timer); timer = null; bar.hidden = true; } else if (!timer) timer = setTimeout(() => { bar.hidden = false; }, 8000); }); }
// Si la ventana sigue abierta de otro día (portátil suspendido), recarga para ver el plan y el repaso de hoy.
const bootDay = today(); const freshDay = () => { if (document.visibilityState === "visible" && today() !== bootDay && !liveActive()) fetch("/api/ping").then(r => { if (r.ok) location.reload(); }).catch(() => {}); }; document.addEventListener("visibilitychange", freshDay); addEventListener("focus", freshDay); setInterval(freshDay, 10 * 60 * 1000);
async function recoverClass() { try { const r = await recoverPendingClass(), m = caps.movil ? null : await recoverPhoneClasses(); if (!r && !m) return; const defaults = { inicio: today(), fase: 0, unidad: path()[0], unidades: {}, simulacros: [], minutos: {} }; progreso = { ...defaults, ...(await load("progreso", defaults)) }; srs = await load("srs", { cards: [] }); srs.cards ||= []; errores = await load("errores", { items: [] }); errores.items ||= []; renderHoy(); renderRepaso(); renderProgreso(); if (r) toast(`Guardada la clase anterior que se cerró sin «Terminar»${r.nuevos?.length ? `: ${r.nuevos.length} palabras nuevas al repaso` : ""}.`); if (m) toast(`Revisada${m.n > 1 ? `s ${m.n} clases` : " la clase"} del móvil${m.nuevos ? `: ${m.nuevos} palabras nuevas al repaso` : ""}.`); } catch (e) { logNav(`Recuperar clase: ${e.message}`); } }
boot().then(() => setTimeout(recoverClass, 3000)).catch(e => toast(`No se pudo iniciar: ${e.message || e}`));
