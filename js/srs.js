const W = [0.4072, 1.1829, 3.1262, 15.4722, 7.2102, 0.5316, 1.0651, 0.0234, 1.616, 0.1544, 1.0824, 1.9813, 0.0953, 0.2975, 2.2042, 0.2407, 2.9466, 0.5034, 0.6567];
const DECAY = -0.5;
const FACTOR = 19 / 81;
const DAY = 86400000;

function hash(value) {
  let h = 2166136261;
  for (const c of value) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

export function newCard(item) {
  const now = Date.now();
  return {
    id: item.id || hash(`${item.unit || item.unidad || ""}|${item.kind || ""}|${item.ar || ""}`),
    unit: item.unit || item.unidad,
    ar: item.ar,
    tr: item.tr,
    es: item.es,
    kind: item.kind || "escuchar",
    due: now,
    stab: 0,
    diff: 0,
    reps: 0,
    lapses: 0,
    last: null
  };
}

export function review(card, grade, now = Date.now()) {
  const g = Math.max(1, Math.min(4, Math.trunc(grade)));
  let stab, diff;
  if (!card.reps) {
    stab = W[g - 1];
    diff = Math.max(1, Math.min(10, W[4] - Math.exp(W[5] * (g - 1)) + 1));
  } else {
    const elapsed = Math.max(0, (now - (card.last ?? now)) / DAY);
    const oldStab = Math.max(0.1, card.stab || W[0]);
    const retrievability = Math.pow(1 + FACTOR * elapsed / oldStab, DECAY);
    const oldDiff = card.diff || 5;
    const meanReversion = W[7] * W[4] + (1 - W[7]) * oldDiff;
    diff = Math.max(1, Math.min(10, meanReversion - W[6] * (g - 3)));
    if (g >= 3) {
      stab = oldStab * (1 + Math.exp(W[8]) * (11 - diff) * Math.pow(oldStab, -W[9]) *
      (Math.exp((1 - retrievability) * W[10]) - 1) * (g === 3 ? W[15] : W[16]));
    } else {
      stab = W[11] * Math.pow(diff, -W[12]) * (Math.pow(oldStab + 1, W[13]) - 1) *
        Math.exp((1 - retrievability) * W[14]);
      stab = Math.min(stab, oldStab);
    }
  }
  stab = Math.max(0.1, stab);
  const interval = Math.max(1, Math.min(365, Math.round(stab / FACTOR * (Math.pow(0.9, 1 / DECAY) - 1))));
  let due = now + interval * DAY;
  if (g === 1) due = now + 10 * 60 * 1000;
  else if (g === 2 && card.reps < 2) due = now + DAY;
  return { ...card, due, stab, diff, reps: (card.reps || 0) + 1,
    lapses: (card.lapses || 0) + (g === 1 ? 1 : 0), last: now };
}

const words = t => String(t || "").replace(/[؟?!.,،؛]/g, " ").trim().split(/\s+/).filter(Boolean).length;
// Escribir o decir de memoria solo se pide con vocabulario corto (hasta 3 palabras) que ya se reconoce al oírlo:
// su tarjeta de escuchar lleva al menos 2 repasos y está asentada. Las frases largas se repiten en clase, pero no se piden por escrito.
// Una frase larga sí se pide cuando ya se reconoce al oírla y todas sus palabras son vocabulario ya asentado.
const norm = w => w.replace(/[\u064B-\u065F\u0670\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي");
const bare = w => w.replace(/^و(?=..)/, "").replace(/^(ال|لل)(?=..)/, "");
const tokens = t => String(t || "").replace(/[؟?!.,،؛]/g, " ").trim().split(/\s+/).filter(Boolean).map(norm);
const settled = c => c && c.reps >= 2 && (c.stab || 0) >= 1;
export function producible(card, byAr, known = new Set()) {
  if (card.kind !== "decir") return true;
  const heard = byAr.get(card.ar);
  if (words(card.ar) <= 3) return !heard || settled(heard);
  return settled(heard) && tokens(card.ar).every(w => known.has(w) || known.has(bare(w)));
}

export function canAsk(cards) {
  const list = cards || [], byAr = new Map(list.filter(c => c.kind === "escuchar").map(c => [c.ar, c])), known = new Set();
  for (const c of list) if (c.kind === "escuchar" && words(c.ar) <= 3 && settled(c)) for (const w of tokens(c.ar)) { known.add(w); known.add(bare(w)); }
  return card => producible(card, byAr, known);
}
export const wordCount = words;

export function due(cards, now = Date.now()) {
  const list = cards || [], ok = canAsk(list);
  return list.filter(card => card.due <= now && ok(card)).sort((a, b) => a.due - b.due);
}

export function retention(cards, unitId) {
  const reviewed = (cards || []).filter(card => card.unit === unitId && card.last != null && card.stab > 0);
  if (!reviewed.length) return null;
  const now = Date.now();
  return reviewed.filter(card => Math.pow(1 + FACTOR * Math.max(0, now - card.last) / DAY / card.stab, DECAY) >= 0.85).length / reviewed.length;
}

export function stats(cards, now = Date.now()) {
  const list = cards || [];
  return { total: list.length, due: due(list, now).length,
    nuevas: list.filter(card => !card.reps).length,
    maduras: list.filter(card => (card.stab || 0) >= 21).length };
}
