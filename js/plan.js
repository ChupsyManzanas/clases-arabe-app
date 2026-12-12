import { retention, due } from "./srs.js";

export const PHASES = [
  { id: 0, name: "Reactivación", meta: "Recuperar los fundamentos y reactivar el árabe aprendido.", esPct: 60 },
  { id: 1, name: "Supervivencia", meta: "Resolver situaciones básicas y cotidianas con autonomía inicial.", esPct: 60 },
  { id: 2, name: "Cotidiano", meta: "Comunicarse en situaciones cotidianas con mayor soltura.", esPct: 35 },
  { id: 3, name: "Funcional N2", meta: "Usar el árabe de forma funcional en contextos variados.", esPct: 15 }
];

export const CLASS_MIN = 25, SKILLS = ["co", "ce", "ee"];
let curriculum;
let pathIds = [];

// Refresco: A1 partes 1 y 2 ya se estudiaron hace tiempo. En vez de repetirlas unidad a unidad, se repasan en 8 bloques
// que mezclan sus temas; al dominar cada bloque se pasa al siguiente y, tras el último, a A1.3.01.
const REFRESH = [
  ["La escritura árabe: letras, vocales y signos", ["A1.1.01", "A1.1.02", "A1.1.03", "A1.1.04", "A1.1.05", "A1.1.06", "A1.1.07", "A1.1.08", "A1.1.09", "A1.1.10", "A1.1.11", "A1.1.12"]],
  ["Saludos, presentarse y preguntar cómo está", ["A1.1.15", "A1.1.16", "A1.1.18", "A1.1.21"]],
  ["Adjetivos, masculino y femenino; vocabulario variado", ["A1.1.13", "A1.1.19", "A1.1.20"]],
  ["Números del 0 al 20", ["A1.1.14", "A1.2.11"]],
  ["Países, nacionalidades; él y ella", ["A1.2.01", "A1.2.02", "A1.2.03", "A1.2.04"]],
  ["El trabajo y la oficina; este y esta", ["A1.2.05", "A1.2.06", "A1.2.07", "A1.2.09"]],
  ["La familia, los posesivos y los plurales", ["A1.1.17", "A1.2.08", "A1.2.10", "A1.2.12", "A1.2.13", "A1.2.14", "A1.2.15"]],
  ["Verbos, preguntas y negación; los idiomas", ["A1.2.16", "A1.2.17", "A1.2.18", "A1.2.19", "A1.2.20"]]
];
export const isRefresh = id => /^REF\./.test(id || "");
function refreshUnits(all) {
  return REFRESH.map(([es, members], i) => {
    const parts = members.map(id => all.find(u => u.id === id)).filter(Boolean), share = Math.floor(2400 / Math.max(1, parts.length));
    return { id: `REF.${i + 1}`, level: "Refresco A1.1–A1.2", refresh: true, members, title: `Refresco ${i + 1}/${REFRESH.length}: ${es} (${parts.map(u => u.title).join(" · ")})`, ar: `${es}`,
      body: parts.map(u => `## ${u.id} ${u.title}\n${String(u.body || "").trim().slice(0, share)}`).join("\n\n"),
      pairs: parts.flatMap(u => u.pairs || []), dialog: parts.flatMap(u => u.dialog || []) };
  });
}

export async function loadCurriculum() {
  if (!curriculum) {
    const response = await fetch("curriculum.json");
    if (!response.ok) throw new Error(`No se pudo cargar curriculum.json (${response.status})`);
    curriculum = await response.json();
    const refreshed = new Set(REFRESH.flatMap(([, m]) => m)), extra = refreshUnits(curriculum.units);
    curriculum.units = [...extra, ...curriculum.units];
    pathIds = [...extra.map(u => u.id), ...curriculum.units.filter(u => ["A1", "A2", "B1", "B2"].includes(u.level) && !refreshed.has(u.id)).map(u => u.id)];
  }
  return curriculum;
}

export function units() { return curriculum?.units || []; }
export function unit(id) { return units().find(u => u.id === id) || null; }
export function path() { return pathIds.slice(); }

function phaseIndex(id) {
  if (!id || isRefresh(id)) return 0;
  if (/^A1\.1\.(0[1-9]|1[0-4])$/.test(id)) return 0;
  if (id.startsWith("A1.")) return 1;
  if (id.startsWith("A2.")) return 2;
  if (id.startsWith("B1.") || id.startsWith("B2.")) return 3;
  return 0;
}

export function phaseOf(progreso = {}) {
  return PHASES[phaseIndex(progreso.unidad || pathIds[0])];
}

export function canAdvance(progreso = {}, srsCards = [], unitId = progreso.unidad) {
  const nota = progreso.unidades?.[unitId]?.nota;
  const r = retention(srsCards, unitId);
  const reasons = [];
  if (!(r >= 0.85 || (r === null && nota >= 4))) reasons.push("retencion");
  if (!(nota >= (isRefresh(unitId) ? 4 : 3))) reasons.push("nota"); // un bloque de refresco se da por dominado con un 4
  return { ok: reasons.length === 0, reasons };
}

export function nextUnit(id) {
  const i = pathIds.indexOf(id);
  return i >= 0 && i + 1 < pathIds.length ? pathIds[i + 1] : null;
}

export function studyDays(progreso = {}) {
  return Object.keys(progreso.minutos || {}).filter(day => Number(progreso.minutos[day]) > 0).sort();
}

export function streak(progreso = {}, now = Date.now()) {
  const days = new Set(studyDays(progreso));
  const cursor = new Date(now);
  const local = d => d.toLocaleDateString("sv-SE");
  let key = local(cursor);
  if (!days.has(key)) { cursor.setDate(cursor.getDate() - 1); key = local(cursor); }
  let count = 0;
  while (days.has(key)) {
    count++;
    cursor.setDate(cursor.getDate() - 1);
    key = local(cursor);
  }
  return count;
}

function dateValue(value) {
  if (typeof value === "number") return value;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

export function todayPlan(progreso = {}, cards = [], now = Date.now(), errs = []) {
  const dueCount = due(cards, now).length;
  const plan = [];
  if (dueCount) plan.push({ block: "repaso", min: Math.min(10, Math.max(6, Math.ceil(dueCount / 8))), n: Math.min(40, dueCount) });
  // Puntos débiles: si hay tarjetas falladas o errores repetidos en las dos últimas semanas, 6 min con la explicación de la profesora y esas tarjetas.
  const weakCards = cards.filter(c => (c.lapses || 0) >= 1).length, recentErrs = (errs || []).filter(x => { const t = Date.parse(x.fecha); return isNaN(t) || now - t < 14 * 86400000; }).length;
  if (weakCards >= 3 || recentErrs >= 3) plan.push({ block: "debiles", min: 6, n: Math.min(8, weakCards) });
  const days = studyDays(progreso);
  const dayIndex = days.length;
  const unitId = progreso.unidad || pathIds[0] || "";
  const progress = progreso.unidades?.[unitId] || {};
  const claseKind = dayIndex % 7 === 6 ? "minitest" : (!canAdvance(progreso, cards, unitId).ok && (progress.clases || 0) >= 2 ? "refuerzo" : "nueva");
  const lastSimulation = (progreso.simulacros || []).map(s => dateValue(s.fecha)).filter(v => v !== null).sort((a, b) => b - a)[0];
  const simulationDue = lastSimulation === undefined
    ? days.length >= 28
    : now - lastSimulation >= 28 * 86400000;
  // Vocabulario de la unidad en curso (o la última con palabras ya dadas): 5 min de calentamiento antes de la clase.
  const here = pathIds.indexOf(unitId), weak = id => cards.filter(c => c.unit === id && !(c.reps && (c.stab || 0) >= 7)).length;
  const vocabUnit = (here >= 0 ? pathIds.slice(0, here + 1) : [unitId]).reverse().find(id => weak(id) >= 4);
  if (!simulationDue && vocabUnit) plan.push({ block: "vocabulario", min: 5, unit: vocabUnit, n: 10 });
  if (simulationDue) plan.push({ block: "simulacro", min: 40 });
  else {
    plan.push({ block: "clase", min: CLASS_MIN, kind: claseKind, unit: unitId });
    // La expresión oral no es una destreza aparte: es lo que se hace en la clase.
    plan.push({ block: "destreza", min: 10, kind: SKILLS[dayIndex % SKILLS.length] });
  }
  plan.push({ block: "cierre", min: 1 });
  return plan;
}

export function band(pct) {
  if (pct < 30) return "0";
  if (pct < 40) return "0+";
  if (pct < 60) return "1";
  if (pct < 70) return "1+";
  return "2";
}
