import { caps, sensor, tts } from "./sys.js";
import { load, save, loadUnit, saveUnit, saveSession } from "./store.js";
import { newCard } from "./srs.js";
import { unit, phaseOf, canAdvance, nextUnit, loadCurriculum } from "./plan.js";
import { listenTurn, stopTurn, forceEnd } from "./turn.js";

const cats = "genero concordancia articulo orden vocabulario pronunciacion conjugacion otro";
let running = null, lastArabic = [];

export async function askSample(prompt, opts = {}) {
  const samp = caps.samp || (typeof window !== "undefined" ? window.__MOCK__?.samp : null);
  if (!samp) throw new Error("Claude no disponible");
  if (opts.json && samp.json) return samp.json(prompt, { modelTier: opts.modelTier || "default" });
  const res = await samp(prompt, { modelTier: opts.modelTier || "default", onText: opts.onText, cache: opts.cache ?? false, signal: opts.signal, ...(caps.movil && opts.profesora ? { profesora: true } : {}) });
  return opts.json ? (res?.text ?? res) : res;
}

export async function prepareUnit(unitId) {
  const cached = await loadUnit(unitId); if (cached) return cached;
  const u = unit(unitId) || { id: unitId, title: unitId, body: "", pairs: [], dialog: [] };
  const prompt = `Prepara material de árabe para una clase. Devuelve solo JSON válido con {"titulo_es":"","objetivos":[""],"vocab":[{"ar":"árabe vocalizado con harakat","tr":"","es":""}],"frases":[{"ar":"","tr":"","es":""}],"gramatica":"máximo 80 palabras en español","tarea_slp":"tarea EO/CE/CO que entrena","hotwords":"palabras árabes sin harakat separadas por espacios"}. vocab: 8-15 elementos; frases: 4-8 útiles.\nUnidad: ${u.title}\nContenido: ${String(u.body || "").trim().slice(0, 2500)}\nPares: ${JSON.stringify(u.pairs || [])}\nDiálogo: ${JSON.stringify(u.dialog || [])}`;
  const samp = caps.samp || (typeof window !== "undefined" ? window.__MOCK__?.samp : null);
  const value = samp?.json ? await samp.json(prompt, { modelTier: "default" }) : await askSample(prompt, { modelTier: "default" });
  const data = typeof value === "string" ? JSON.parse(value) : value;
  await saveUnit(unitId, data); return data;
}

export function buildPrompt(ctx) {
  const compact = { titulo_es: ctx.prep?.titulo_es, objetivos: ctx.prep?.objetivos, vocab: ctx.prep?.vocab, frases: ctx.prep?.frases, gramatica: ctx.prep?.gramatica, tarea_slp: ctx.prep?.tarea_slp };
  return `Eres Samira, profesora de árabe estándar moderno (fusḥà) para un hispanohablante que prepara el examen SLP (STANAG 6001), nivel casi cero; llegó a A1.3 y lo olvidó. Usa aproximadamente ${ctx.phase?.esPct ?? 60}% de español: explica, corrige y responde dudas en español; modela y practica en árabe.\nFlujo: 1 presentar vocabulario/frases en bloques pequeños con significado español; 2 practicar, pide repetir o responder una cosa cada vez; 3 producir mini diálogo o role-play SLP de esta fase; 4 cierre breve. Cada turno máximo 3 líneas y 40 palabras. Las líneas AR siempre en fusḥà plenamente vocalizada y nunca letras latinas. En las líneas ES, cada palabra o frase árabe va SIEMPRE escrita en letras árabes vocalizadas y, si das transliteración, entre paréntesis justo después, p. ej. «مَرْحَبًا (marḥaban) significa hola». Nunca escribas una palabra árabe solo en letras latinas. Texto plano: nada de markdown, asteriscos, guiones bajos, almohadillas, emojis ni acotaciones entre asteriscos. Corrige repitiendo bien en árabe, breve explicación española si hace falta y pide repetir. Si habla español o pregunta, responde brevemente en español y vuelve al ejercicio. Ante (silencio), anima y simplifica. Recicla el repaso. Máximo una pregunta por turno. Si quedan ≤2 minutos, cierra ahora.\nFormato ESTRICTO: cada línea hablada empieza AR: o ES:. Puedes añadir ## NUEVO: ar|tr|es; ... por cada elemento nuevo; ## ERR: categoria|lo_que_dijo|correccion (categorías: ${cats}); ## PASO: n en CADA respuesta (paso actual de la clase: 1 repaso, 2 presentación, 3 práctica guiada, 4 producción libre). Al terminar escribe ## NOTA: 1-5 y ## FIN. Nada fuera del formato.\nUnidad: ${JSON.stringify(compact)}\nFase: ${ctx.phase?.name || "Reactivación"}. Minutos restantes: ${ctx.left}. Errores recientes: ${JSON.stringify(ctx.errors || [])}. Repaso: ${JSON.stringify(ctx.review || [])}. Conversación reciente:\n${ctx.history || ""}\nAlumno: ${ctx.input}`;
}

export function parseTutor(text) {
  const out = { lines: [], nuevos: [], errores: [], paso: null, nota: null, fin: false };
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim(); let m;
    if ((m = line.match(/^(AR|ES)\s*:\s*(.*)$/i))) out.lines.push({ lang: m[1].toLowerCase() === "ar" ? "ar" : "es", text: m[2].trim() });
    else if ((m = line.match(/^##\s*NUEVO\s*:\s*(.*)$/i))) for (const item of m[1].split(";").map(x => x.trim()).filter(Boolean)) { const p = item.split("|").map(x => x.trim()); if (p.length >= 3) out.nuevos.push({ ar: p[0], tr: p[1], es: p.slice(2).join("|") }); }
    else if ((m = line.match(/^##\s*ERR\s*:\s*([^|]+)\|([^|]*)\|(.*)$/i))) out.errores.push({ cat: m[1].trim().toLowerCase(), frase: m[2].trim(), corr: m[3].trim() });
    else if ((m = line.match(/^##\s*PASO\s*:\s*(\d+)/i))) out.paso = Math.max(1, Math.min(4, Number(m[1])));
    else if ((m = line.match(/^##\s*NOTA\s*:\s*(\d+)/i))) out.nota = Math.max(1, Math.min(5, Number(m[1])));
    else if (/^##\s*FIN\b/i.test(line)) out.fin = true;
  }
  return out;
}

function detectLang(text) { return /[\u0600-\u06ff]/.test(text) ? "ar" : "es"; }
function today() { return new Date().toLocaleDateString("sv-SE"); }

export async function applyExtras(parsed, { unitId, allCards, cardsData, errorsData, newItems, errItems, cfg }) {
  for (const item of parsed.nuevos || []) {
    newItems.push(item);
    for (const kind of ["escuchar", "decir"]) if (!allCards.some(c => c.ar === item.ar && c.kind === kind)) allCards.push(newCard({ ...item, unit: unitId, kind }));
    cfg.onNew(item);
  }
  if (newItems.length) await save("srs", { ...cardsData, cards: allCards });
  for (const e of parsed.errores || []) {
    const old = (errorsData.items || []).find(x => x.cat === e.cat && x.frase === e.frase && x.corr === e.corr);
    if (old) old.n = (old.n || 1) + 1;
    else errorsData.items.push({ fecha: new Date().toISOString(), ...e, n: 1 });
    errItems.push(e); cfg.onErr(e);
  }
  if ((parsed.errores || []).length) await save("errores", errorsData);
}

export async function recordClass({ unitId, started, ended, minutes, transcript, newItems, errItems, note, cfg, prog, activeMs = null }) {
  const end = ended || Date.now(), day = new Date(end).toLocaleDateString("sv-SE");
  // Solo cuenta el tiempo con actividad (si te dejas la ventana abierta sin hacer nada, no suma).
  const used = Math.max(1, Math.min(minutes, Math.ceil((activeMs != null ? activeMs : end - started) / 60000)));
  prog.unidades ||= {}; prog.unidades[unitId] = { ...(prog.unidades[unitId] || {}), nota: note ?? prog.unidades[unitId]?.nota ?? 0, clases: (prog.unidades[unitId]?.clases || 0) + 1, ultima: new Date().toISOString() };
  prog.minutos ||= {}; prog.minutos[day] = (prog.minutos[day] || 0) + used;
  // Unidad dominada (nota y retención): se avanza sola a la siguiente del temario.
  try {
    await loadCurriculum(); const next = nextUnit(unitId);
    if (next && prog.unidad === unitId && canAdvance(prog, (await load("srs", { cards: [] })).cards || [], unitId).ok) { prog.unidad = next; prog.avance = { de: unitId, a: next, fecha: new Date().toISOString() }; }
  } catch (e) { console.warn("Avance de unidad", e); }
  await save("progreso", prog);
  const latencies = cfg.latencies || [];
  const avg = key => latencies.length ? Math.round(latencies.reduce((s, x) => s + x[key], 0) / latencies.length) : 0;
  const md = `# Clase ${unitId} — ${new Date(started).toLocaleString("es-ES")}\n\n## Transcripción\n${transcript.map(x => `**${x.who} (${x.lang})**: ${x.text}`).join("\n\n")}\n\n## Nuevos\n${newItems.map(x => `- ${x.ar} (${x.tr}): ${x.es}`).join("\n")}\n\n## Errores\n${errItems.map(x => `- ${x.cat}: ${x.frase} → ${x.corr}`).join("\n")}\n\nNota: ${note ?? "—"}\nLatencia media STT: ${avg("stt")} ms; tutor: ${avg("tutor")} ms.`;
  const file = await saveSession(md, new Date(started));
  cfg.onEnd({ nota: note, nuevos: newItems, errores: errItems, turns: transcript, file });
}

export async function startClass(unitId, opts = {}) {
  if (running) await stopClass();
  const cfg = { minutes: 25, kind: "nueva", onLine() {}, onState() {}, onNew() {}, onErr() {}, onEnd() {}, silence: null, ...opts };
  const controller = new AbortController(), state = { stopped: false, controller, ttsPromise: Promise.resolve() }; running = state;
  const started = Date.now(), transcript = [], latencies = [], newItems = [], errItems = [];
  let note = null, silences = 0, input = `(inicio de clase: ${cfg.kind})`, lastStudentAt = 0, firstSound = false;
  const onTtsStart = () => {
    if (lastStudentAt && !firstSound) {
      firstSound = true;
      if (latencies.length) latencies[latencies.length - 1].tutor = Math.round(performance.now() - lastStudentAt);
    }
  };
  tts.on("start", onTtsStart);
  const prep = await prepareUnit(unitId);
  const prog = await load("progreso", {}), phase = phaseOf(prog);
  const cardsData = await load("srs", { cards: [] }), allCards = cardsData.cards || [];
  const errorsData = await load("errores", { items: [] });
  errorsData.items ||= [];
  const review = allCards.filter(c => c.unit === unitId).slice(0, 5).map(c => ({ ar: c.ar, es: c.es }));
  sensor.ctrl({ prompt: (prep.vocab || []).slice(0, 30).map(v => v.ar).join(" "), hotwords: prep.hotwords || "" });
  void tts.prefetch((prep.vocab || []).map(v => ({ text: v.ar, lang: "ar", speed: 0.85 })));
  const speakLine = (lang, text) => { text = String(text || "").replace(/[*_`#~]+/g, "").replace(/\s{2,}/g, " ").trim();
    if (!text) return;
    const segments = lang === "ar" ? [{ text, lang: "ar", speed: awaitSettings?.velAr || 1 }] : [];
    if (lang !== "ar") { const re = /[؀-ۿݐ-ݿ][؀-ۿݐ-ݿ\s،؟]*/g; let at = 0, m; while ((m = re.exec(text))) { let before = text.slice(at, m.index); if (at) before = before.replace(/^([^\p{L}\s(]*)\s*\([^)]*\)/u, "$1"); if (/\p{L}/u.test(before)) segments.push({ text: before, lang: "es" }); segments.push({ text: m[0].trim(), lang: "ar", speed: awaitSettings?.velAr || 1 }); lastArabic.push(m[0].trim()); at = re.lastIndex; } const rest = text.slice(at).replace(/^([^\p{L}\s(]*)\s*\([^)]*\)/u, "$1"); if (/\p{L}/u.test(rest)) segments.push({ text: rest, lang: "es" }); }
    else lastArabic.push(text);
    cfg.onLine({ who: "prof", lang, text }); transcript.push({ who: "prof", lang, text });
    cfg.onState("hablando");
    const p = tts.say(segments);
    state.ttsPromise = Promise.resolve(p);
  };
  let awaitSettings = await load("ajustes", {});
  try {
    while (running === state && !state.stopped && (Date.now() - started) < (cfg.minutes + 2) * 60000) {
      const left = Math.max(0, cfg.minutes - (Date.now() - started) / 60000);
      const hist = transcript.slice(-16).map(x => `${x.who === "prof" ? "Profesor" : "Alumno"}: ${x.text}`).join("\n");
      const prompt = buildPrompt({ prep, phase, left, errors: (errorsData.items || []).slice(-5).map(e => ({ cat: e.cat, frase: e.frase, corr: e.corr })), review, history: hist, input });
      cfg.onState("pensando"); firstSound = false; lastArabic = [];
      // onText recibe la respuesta ENTERA hasta ahora: se dicen las líneas AR/ES completas aún no dichas
      let spoken = 0;
      const speakNew = (whole, final) => {
        const all = String(whole || "").split(/\r?\n/);
        const done = final ? all : all.slice(0, -1);
        const lines = done.map(x => x.trim().match(/^(AR|ES)\s*:\s*(.+)$/i)).filter(Boolean);
        for (; spoken < lines.length; spoken++) speakLine(lines[spoken][1].toLowerCase() === "ar" ? "ar" : "es", lines[spoken][2].trim());
      };
      const onText = ({ text } = {}) => { if (running === state && text && !/^Thinking/i.test(text)) speakNew(text, false); };
      const answer = await askSample(prompt, { modelTier: "quick", cache: false, signal: controller.signal, onText });
      if (running !== state || state.stopped) break;
      const rawAnswer = typeof answer === "string" ? answer : answer?.text || "";
      const parsed = parseTutor(rawAnswer);
      speakNew(rawAnswer, true);
      note = parsed.nota ?? note;
      if (parsed.paso) opts.onStep?.(parsed.paso);
      await applyExtras(parsed, { unitId, allCards, cardsData, errorsData, newItems, errItems, cfg });
      await state.ttsPromise;
      if (parsed.fin || running !== state || state.stopped) break;
      cfg.onState("escuchando");
      const heard = await listenTurn({ base: cfg.silence, onPartial: text => cfg.onState("escuchando") });
      if (running !== state || state.stopped) break;
      if (!heard) { silences++; input = "(silencio)"; if (silences >= 2) break; }
      else { silences = 0; input = heard.text; lastStudentAt = performance.now(); cfg.onLine({ who: "yo", lang: heard.lang || detectLang(heard.text), text: heard.text }); transcript.push({ who: "yo", lang: heard.lang || detectLang(heard.text), text: heard.text }); latencies.push({ stt: heard.ms || 0, tutor: 0 }); }
    }
  } catch (e) { if (!state.stopped) console.error("Clase interrumpida", e); }
  if (running === state) running = null;
  state.stopped = true;
  tts.off("start", onTtsStart);
  await recordClass({ unitId, started, minutes: cfg.minutes, transcript, newItems, errItems, note, cfg: { ...cfg, latencies }, prog });
}

export async function stopClass() {
  if (!running) { forceEnd(); return; }
  const s = running; s.stopped = true; s.controller.abort(); running = null; tts.cut(); forceEnd(); stopTurn();
}

export function repeatSlow() {
  if (lastArabic.length) return tts.say(lastArabic.map(text => ({ text, lang: "ar", speed: 0.7 })));
}
