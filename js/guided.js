// Expresión escrita guiada: el texto se monta frase a frase con modelos y huecos para elegir.
// En cada paso se explica qué va ahí, se elige una frase (y las palabras de sus huecos), se escucha y se escribe.
import { tts } from "./sys.js";
import { similarity, spokenVowels } from "./skills.js";
import { attachArabicKeyboard } from "./kbd.js";
import { askSample } from "./tutor.js";

const el = (tag, text, cls) => { const x = document.createElement(tag); if (text != null) x.textContent = text; if (cls) x.className = cls; return x; };
const btn = (label, fn, cls = "btn") => { const b = el("button", label, cls); b.type = "button"; b.addEventListener("click", fn); return b; };
const arDiv = (text, cls = "ar") => { const x = el("div", text, cls); x.dir = "rtl"; return x; };

const DIAS = [["يَوْمَ الأَحَدِ", "el domingo"], ["يَوْمَ الِاثْنَيْنِ", "el lunes"], ["غَدًا", "mañana"]];
const DIAS2 = [["يَوْمَ الثُّلَاثَاءِ", "el martes"], ["يَوْمَ الأَرْبِعَاءِ", "el miércoles"], ["بَعْدَ غَدٍ", "pasado mañana"]];
const SALUDO = { title: "Saludo", tip: "Empieza siempre saludando. A un amigo: «مَرْحَبًا يَا…» (Hola, …) o «عَزِيزِي…» (Querido …). A alguien que no conoces: «السَّلَامُ عَلَيْكُمْ».",
  options: [{ ar: "مَرْحَبًا يَا أَحْمَدُ،", es: "Hola, Ahmed:" }, { ar: "عَزِيزِي أَحْمَدُ،", es: "Querido Ahmed:" }, { ar: "السَّلَامُ عَلَيْكُمْ،", es: "Buenos días (formal)" }] };
const DESPEDIDA = { title: "Despedida", tip: "Cierra con una fórmula fija. Son siempre las mismas: apréndete una y úsala en todos los textos.",
  options: [{ ar: "مَعَ السَّلَامَةِ.", es: "Adiós." }, { ar: "إِلَى اللِّقَاءِ.", es: "Hasta pronto." }, { ar: "مَعَ تَحِيَّاتِي.", es: "Un saludo." }] };

// {0}, {1}… son huecos: se rellenan con una de las opciones de slots[n].
export const TEXT_TYPES = [
  { id: "cita", name: "Cambiar una cita", task: "Escribe un mensaje para cambiar una cita.", match: /cita/i, steps: [SALUDO,
    { title: "El problema", tip: "Di que no puedes ir. «لَا أَسْتَطِيعُ أَنْ…» = no puedo… Elige también el día.",
      options: [{ ar: "لَا أَسْتَطِيعُ أَنْ أَحْضُرَ {0}.", es: "No puedo ir {0}.", slots: [DIAS] }, { ar: "عِنْدِي عَمَلٌ {0}.", es: "Tengo trabajo {0}.", slots: [DIAS] }] },
    { title: "La propuesta", tip: "Propón otro día. Una pregunta con «هَلْ» (¿…?) suena amable.",
      options: [{ ar: "هَلْ يُمْكِنُ أَنْ نَلْتَقِيَ {0}؟", es: "¿Podemos vernos {0}?", slots: [DIAS2] }, { ar: "أَنَا مُتَفَرِّغٌ {0}.", es: "Estoy libre {0}.", slots: [DIAS2] }] },
    { title: "La disculpa", tip: "Una frase corta para disculparte o agradecer.",
      options: [{ ar: "آسِفٌ جِدًّا.", es: "Lo siento mucho." }, { ar: "شُكْرًا عَلَى تَفَهُّمِكَ.", es: "Gracias por tu comprensión." }] }, DESPEDIDA] },
  { id: "gracias", name: "Agradecer", task: "Escribe una nota para agradecer una invitación.", match: /agradec/i, steps: [SALUDO,
    { title: "El agradecimiento", tip: "Lo primero es dar las gracias: «شُكْرًا جَزِيلًا عَلَى…» = muchas gracias por…",
      options: [{ ar: "شُكْرًا جَزِيلًا عَلَى {0}.", es: "Muchas gracias por {0}.", slots: [[["الدَّعْوَةِ", "la invitación"], ["الهَدِيَّةِ", "el regalo"], ["مُسَاعَدَتِكَ", "tu ayuda"]]] }] },
    { title: "Un detalle", tip: "Di qué te gustó. «كَانَ / كَانَتْ» = fue, estuvo (con femenino se usa كَانَتْ).",
      options: [{ ar: "كَانَ العَشَاءُ لَذِيذًا جِدًّا.", es: "La cena estuvo muy rica." }, { ar: "كَانَتِ الحَفْلَةُ جَمِيلَةً جِدًّا.", es: "La fiesta fue muy bonita." }, { ar: "كَانَ يَوْمًا جَمِيلًا.", es: "Fue un día bonito." }] },
    { title: "Un deseo", tip: "Termina con buen deseo antes de despedirte.",
      options: [{ ar: "أَتَمَنَّى أَنْ نَلْتَقِيَ قَرِيبًا.", es: "Espero que nos veamos pronto." }, { ar: "أَنْتَ صَدِيقٌ كَرِيمٌ.", es: "Eres un amigo generoso." }] }, DESPEDIDA] },
  { id: "invitar", name: "Invitar", task: "Envía un mensaje para invitar a un amigo.", match: /invitar/i, steps: [SALUDO,
    { title: "La invitación", tip: "«أُرِيدُ أَنْ أَدْعُوَكَ إِلَى…» = quiero invitarte a…",
      options: [{ ar: "أُرِيدُ أَنْ أَدْعُوَكَ إِلَى {0}.", es: "Quiero invitarte a {0}.", slots: [[["العَشَاءِ", "cenar"], ["بَيْتِي", "mi casa"], ["حَفْلَةِ عِيدِ مِيلَادِي", "mi fiesta de cumpleaños"]]] }] },
    { title: "Cuándo", tip: "Día y hora. «فِي السَّاعَةِ…» = a las… (las horas van con ordinales: السَّابِعَة = la séptima).",
      options: [{ ar: "نَلْتَقِي {0} فِي السَّاعَةِ {1} مَسَاءً.", es: "Nos vemos {0} a las {1} de la tarde.", slots: [[["يَوْمَ الجُمُعَةِ", "el viernes"], ["يَوْمَ السَّبْتِ", "el sábado"]], [["السَّابِعَةِ", "siete"], ["الثَّامِنَةِ", "ocho"]]] }] },
    { title: "La pregunta", tip: "Pregunta si puede venir o di que esperas respuesta.",
      options: [{ ar: "هَلْ تَسْتَطِيعُ أَنْ تَأْتِيَ؟", es: "¿Puedes venir?" }, { ar: "أَنْتَظِرُ رَدَّكَ.", es: "Espero tu respuesta." }] }, DESPEDIDA] },
  { id: "tarde", name: "Llegar tarde", task: "Escribe una nota explicando por qué llegas tarde.", match: /tarde/i, steps: [SALUDO,
    { title: "El aviso", tip: "«سَأَتَأَخَّرُ» = voy a llegar tarde. Añade cuánto.",
      options: [{ ar: "سَأَتَأَخَّرُ {0}.", es: "Voy a llegar {0} tarde.", slots: [[["قَلِيلًا", "un poco"], ["نِصْفَ سَاعَةٍ", "media hora"], ["سَاعَةً", "una hora"]]] }] },
    { title: "El motivo", tip: "«لِأَنَّ…» = porque… Fíjate: después de لِأَنَّ la palabra que sigue cambia su final (ـًا, ـَ).",
      options: [{ ar: "لِأَنَّ الطَّرِيقَ مُزْدَحِمٌ.", es: "Porque hay atasco." }, { ar: "لِأَنَّ السَّيَّارَةَ مُعَطَّلَةٌ.", es: "Porque el coche está averiado." }, { ar: "لِأَنَّ عِنْدِي اجْتِمَاعًا.", es: "Porque tengo una reunión." }] },
    { title: "La disculpa", tip: "Discúlpate o pide que te esperen.",
      options: [{ ar: "آسِفٌ جِدًّا.", es: "Lo siento mucho." }, { ar: "أَرْجُو أَنْ تَنْتَظِرَنِي.", es: "Por favor, espérame." }] }, DESPEDIDA] },
  { id: "presentarse", name: "Presentarte", task: "Escribe un correo presentándote: de dónde eres, dónde vives y a qué te dedicas.", match: /formulario|datos|rutina|present/i, steps: [SALUDO,
    { title: "De dónde eres", tip: "«أَنَا مِنْ…» = soy de… Sin verbo «ser»: en árabe no hace falta.",
      options: [{ ar: "أَنَا مِنْ إِسْبَانِيَا.", es: "Soy de España." }, { ar: "أَنَا إِسْبَانِيٌّ.", es: "Soy español." }] },
    { title: "Dónde vives", tip: "«أَسْكُنُ فِي…» = vivo en…",
      options: [{ ar: "أَسْكُنُ فِي {0}.", es: "Vivo en {0}.", slots: [[["مَدْرِيدَ", "Madrid"], ["بَرْشَلُونَةَ", "Barcelona"], ["إِشْبِيلِيَةَ", "Sevilla"]]] }] },
    { title: "Tu trabajo", tip: "«أَنَا…» + profesión.",
      options: [{ ar: "أَنَا {0}.", es: "Soy {0}.", slots: [[["ضَابِطٌ", "oficial"], ["مُوَظَّفٌ", "empleado"], ["طَالِبٌ", "estudiante"]]] }] },
    { title: "Los idiomas", tip: "Cuenta qué hablas o qué estudias.",
      options: [{ ar: "أَتَكَلَّمُ الإِسْبَانِيَّةَ وَقَلِيلًا مِنَ العَرَبِيَّةِ.", es: "Hablo español y un poco de árabe." }, { ar: "أَدْرُسُ اللُّغَةَ العَرَبِيَّةَ.", es: "Estudio la lengua árabe." }] }, DESPEDIDA] },
  { id: "postal", name: "Postal", task: "Envía una postal contando cómo es la ciudad donde estás.", match: /postal|ciudad|viaje/i, steps: [SALUDO,
    { title: "Dónde estás", tip: "«أَنَا الآنَ فِي…» = ahora estoy en…",
      options: [{ ar: "أَنَا الآنَ فِي {0}.", es: "Ahora estoy en {0}.", slots: [[["القَاهِرَةِ", "El Cairo"], ["عَمَّانَ", "Amán"], ["تُونِسَ", "Túnez"]]] }] },
    { title: "Cómo es", tip: "Describe con un adjetivo. «المَدِينَةُ» es femenina: el adjetivo lleva ـَة.",
      options: [{ ar: "المَدِينَةُ {0} جِدًّا.", es: "La ciudad es muy {0}.", slots: [[["جَمِيلَةٌ", "bonita"], ["كَبِيرَةٌ", "grande"], ["قَدِيمَةٌ", "antigua"]]] }] },
    { title: "El tiempo", tip: "«الجَوُّ…» = el tiempo (clima) es…",
      options: [{ ar: "الجَوُّ {0}.", es: "Hace {0}.", slots: [[["حَارٌّ", "calor"], ["جَمِيلٌ", "buen tiempo"], ["بَارِدٌ", "frío"]]] }] }, DESPEDIDA] },
];

// Enunciado tipo examen (SLP, expresión escrita N1) y nombre árabe del tipo de texto.
const EXAMS = {
  cita: { title: "Mensaje para cambiar una cita", ar: "رِسَالَةٌ لِتَغْيِيرِ مَوْعِدٍ", sit: "Había quedado con su amigo Ahmed el lunes para tomar un café, pero le ha surgido un imprevisto en el trabajo y no puede ir.", pts: ["salude a Ahmed;", "explique que no puede ir y por qué;", "proponga otro día;", "se disculpe;", "se despida."] },
  gracias: { title: "Nota de agradecimiento", ar: "رِسَالَةُ شُكْرٍ", sit: "Ayer su amigo Ahmed le invitó a cenar en su casa con su familia.", pts: ["salude a Ahmed;", "le dé las gracias por la invitación;", "comente algo que le gustó;", "exprese un deseo para el futuro;", "se despida."] },
  invitar: { title: "Mensaje de invitación", ar: "رِسَالَةُ دَعْوَةٍ", sit: "Quiere celebrar su cumpleaños y le gustaría que su amigo Ahmed viniera.", pts: ["salude a Ahmed;", "le invite y diga a qué;", "indique el día y la hora;", "le pregunte si puede venir;", "se despida."] },
  tarde: { title: "Nota para avisar de un retraso", ar: "رِسَالَةُ اعْتِذَارٍ عَنِ التَّأَخُّرِ", sit: "Tiene una reunión con su compañero Ahmed, pero va a llegar tarde.", pts: ["salude a Ahmed;", "avise de que llegará tarde y cuánto;", "explique el motivo;", "se disculpe o le pida que le espere;", "se despida."] },
  presentarse: { title: "Correo para presentarse", ar: "التَّعْرِيفُ بِالنَّفْسِ", sit: "Va a empezar un curso de árabe y el profesor, Ahmed, le pide que se presente por correo.", pts: ["salude al profesor;", "diga de dónde es;", "diga dónde vive;", "diga a qué se dedica;", "hable de los idiomas que habla o estudia;", "se despida."] },
  postal: { title: "Postal desde un viaje", ar: "بِطَاقَةٌ بَرِيدِيَّةٌ", sit: "Está de viaje en un país árabe y quiere escribir a su amigo Ahmed.", pts: ["salude a Ahmed;", "diga dónde está;", "describa la ciudad;", "hable del tiempo que hace;", "se despida."] },
};
TEXT_TYPES.forEach(t => Object.assign(t, EXAMS[t.id]));

export function typeForTask(task) { return TEXT_TYPES.find(t => t.match.test(task || "")) || null; }
const fill = (tpl, slots, picks, k) => tpl.replace(/\{(\d)\}/g, (_, n) => (slots?.[n]?.[picks[n] || 0] || ["", ""])[k]);
const say = (text, tr) => { Promise.resolve(tts.say([{ text: spokenVowels(text, tr), lang: "ar" }])).catch(() => {}); };
// Texto a medias: se guarda tras cada frase para seguir por el mismo paso si se sale o se cierra la app ese día.
const SPOT = "ca:medias:guiada", spotDay = () => new Date().toLocaleDateString("sv-SE");
function readSpot() { try { const d = JSON.parse(localStorage.getItem(SPOT) || "null"); return d?.date === spotDay() && d.stepIx > 0 && d.type?.steps ? d : null; } catch { return null; } }

export async function runGuidedWriting(container, { typeId = null, onDone = () => {}, onFree = null } = {}) {
  // Copia del tipo para la sesión: las frases nuevas que proponga el profesor se añaden solo aquí.
  const pick = id => structuredClone(TEXT_TYPES.find(t => t.id === id) || TEXT_TYPES[Math.floor(Math.random() * TEXT_TYPES.length)]);
  const saved = readSpot(), back = saved && (!typeId || saved.type.id === typeId) ? saved : null;
  let type = back ? back.type : pick(typeId), stepIx = back?.stepIx || 0, written = back?.written || [], own = back?.own || 0, forceOpt = null; const ctx = {};
  const start = id => { type = pick(id); stepIx = 0; written = []; own = 0; render(); };
  // Caja de conversación con el profesor: dudas de significado o gramática, o pedir una frase nueva para el texto.
  const history = [], chatBox = el("section", null, "gw-chat"), log = el("div", null, "gw-log"), q = el("textarea"), send = btn("Preguntar", () => void ask(), "btn pri");
  log.setAttribute("aria-live", "polite"); q.rows = 2; q.dir = "auto"; q.placeholder = "Escribe tu duda…"; q.setAttribute("aria-label", "Pregunta al profesor");
  const askRow = el("div", null, "gw-ask"); askRow.append(q, send);
  chatBox.append(el("span", "Pregunta al profesor", "gw-k"), el("small", "Qué significa una palabra, por qué se escribe así, o pide una frase nueva para añadir a tu texto.", "muted"), log, askRow);
  q.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(); } });
  const bubble = (who, text) => { const b = el("div", text, `gw-msg ${who}`); b.dir = "auto"; log.append(b); log.scrollTop = log.scrollHeight; return b; };
  const stripFrase = t => String(t || "").replace(/^\s*FRASE\s*:.*$/gim, "").trim();
  const addPhrase = (arText, es, extra) => { if (stepIx >= type.steps.length) written.push(arText); else if (extra) type.steps.splice(stepIx + 1, 0, { title: "Frase extra", tip: "La frase que has pedido al profesor: escúchala y escríbela tú también.", options: [{ ar: arText, es }] }); else { const s = type.steps[stepIx]; s.options.push({ ar: arText, es }); forceOpt = s.options.length - 1; } render(); };
  async function ask() {
    const text = q.value.trim(); if (!text || send.disabled) return; q.value = ""; bubble("me", text); const out = bubble("bot", "…"); send.disabled = true;
    const prev = history.slice(-6).map(m => `${m.who === "me" ? "Alumno" : "Profesor"}: ${m.text}`).join("\n");
    const prompt = `Eres Samira, profesor de árabe estándar (fusḥà) de un hispanohablante principiante (nivel casi cero, repasando A1) que prepara el examen SLP. Está haciendo una práctica guiada de expresión escrita.
Tarea: ${type.title}. ${type.sit}
${ctx.step ? `Paso actual: ${ctx.step}. Frase modelo en pantalla: ${ctx.sentence} (${ctx.meaning}).` : "Ya ha terminado el texto."}
Su texto hasta ahora: ${written.join(" ") || "(vacío)"}
${prev ? `Conversación anterior:\n${prev}\n` : ""}Pregunta del alumno: ${text}
Responde en español, breve (máximo 80 palabras) y claro, sin markdown. Escribe el árabe siempre vocalizado y, cuando ayude, la pronunciación entre paréntesis. Usa solo vocabulario y gramática sencillos de nivel A1. Si el alumno quiere decir algo nuevo o pide otra frase para su texto, propón UNA frase corta y termina con una línea exacta: FRASE: <árabe vocalizado> | <traducción al español>`;
    try {
      const res = await askSample(prompt, { modelTier: "quick", onText: ({ text: t } = {}) => { if (t) { out.textContent = stripFrase(t) || "…"; log.scrollTop = log.scrollHeight; } } });
      const full = typeof res === "string" ? res : res?.text || "", m = full.match(/^\s*FRASE\s*:\s*(.+?)\s*\|\s*(.+)$/im);
      out.textContent = stripFrase(full) || (m ? "Te propongo esta frase:" : "…"); history.push({ who: "me", text }, { who: "bot", text: full });
      if (m) { const arText = m[1].trim(), es = m[2].trim(), card = el("div", null, "gw-new"), acts = el("div", null, "row"); card.append(arDiv(arText, "ar"), el("small", es, "muted")); acts.append(btn("🔊", () => say(arText), "btn")); if (stepIx < type.steps.length) acts.append(btn("Usar en este paso", () => addPhrase(arText, es, false), "btn"), btn("Añadir como frase extra", () => addPhrase(arText, es, true), "btn pri")); else acts.append(btn("Añadir al texto", () => addPhrase(arText, es, true), "btn pri")); card.append(acts); out.append(card); }
    } catch (e) { out.textContent = `El profesor no está disponible ahora (${e?.message || e}).`; out.classList.add("err"); }
    send.disabled = false; log.scrollTop = log.scrollHeight; q.focus();
  }
  const sideOf = draft => { const s = el("aside", null, "gw-side"); s.append(draft, chatBox); return s; };

  const render = () => {
    if (stepIx > 0) localStorage.setItem(SPOT, JSON.stringify({ date: spotDay(), type, stepIx, written, own })); else localStorage.removeItem(SPOT);
    container.replaceChildren(); container.classList.add("guided");
    const types = el("div", null, "gw-types"); types.append(el("span", "Tipo de texto", "gw-k"));
    TEXT_TYPES.forEach(t => { const b = btn(t.name, () => start(t.id), `chip${t.id === type.id ? " on" : ""}`); b.setAttribute("aria-pressed", String(t.id === type.id)); types.append(b); });
    const head = el("div", null, "gw-head"), titleRow = el("div", null, "gw-title"); titleRow.append(el("h2", type.title), arDiv(type.ar, "ar gw-title-ar"));
    const exam = el("div", null, "gw-exam"), pts = el("ul"); type.pts.forEach(x => pts.append(el("li", x))); exam.append(el("span", "Expresión escrita · Tarea N1", "gw-k"), el("p", type.sit), el("p", "Escriba un texto de 25 a 40 palabras en el que:", "gw-exam-ask"), pts, el("small", "Lo montamos juntos, frase a frase.", "muted"));
    head.append(titleRow, exam); container.append(types, head);
    const map = el("ol", null, "gw-map"); type.steps.forEach((s, i) => map.append(el("li", s.title, i < stepIx ? "done" : i === stepIx ? "on" : ""))); container.append(map);
    const body = el("div", null, "gw-body"); container.append(body);
    const draft = el("div", null, "gw-draft"); draft.append(el("span", "Tu texto", "gw-k")); const textBox = arDiv(written.join(" ") || "…", "ar gw-text"); draft.append(textBox, el("small", `${written.join(" ").split(/\s+/).filter(Boolean).length} palabras`, "muted"));
    if (stepIx >= type.steps.length) return finish(body, draft);
    const step = type.steps[stepIx]; let opt = Math.min(forceOpt ?? 0, step.options.length - 1), picks = []; forceOpt = null;
    body.append(el("h3", `Paso ${stepIx + 1} de ${type.steps.length} · ${step.title}`), el("p", step.tip, "gw-tip"));
    const opts = el("div", null, "gw-opts"), slotsBox = el("div", null, "gw-slots"), model = el("div", null, "gw-model");
    const sentence = () => fill(step.options[opt].ar, step.options[opt].slots, picks, 0), meaning = () => fill(step.options[opt].es, step.options[opt].slots, picks, 1);
    const paint = () => {
      ctx.step = step.title; ctx.sentence = sentence(); ctx.meaning = meaning();
      opts.replaceChildren(); step.options.forEach((o, i) => { const b = btn("", () => { opt = i; picks = []; paint(); say(sentence()); }, `gw-opt${i === opt ? " on" : ""}`); b.append(arDiv(fill(o.ar, o.slots, [], 0).replace(/\{\d\}/g, "…")), el("small", o.es.replace(/\{\d\}/g, "…"))); opts.append(b); });
      slotsBox.replaceChildren(); (step.options[opt].slots || []).forEach((slot, n) => { const row = el("div", null, "gw-slot"); row.append(el("span", "Elige:", "gw-k")); slot.forEach(([a, e], j) => { const c = btn("", () => { picks[n] = j; paint(); say(sentence()); }, `chip${(picks[n] || 0) === j ? " on" : ""}`); c.append(el("span", a, "ar"), el("small", e)); row.append(c); }); slotsBox.append(row); });
      model.replaceChildren(); const m = arDiv(sentence(), "ar gw-sentence"); if (hide.checked) m.classList.add("blur"); model.append(m, el("small", meaning(), "muted"), btn("🔊 Escuchar", () => say(sentence()), "btn"));
    };
    const hide = document.createElement("input"); hide.type = "checkbox"; const hideLabel = el("label", null, "gw-hide"); hideLabel.append(hide, document.createTextNode(" Ocultar el modelo (escribir de memoria)")); hide.addEventListener("change", paint);
    const input = el("textarea"); input.dir = "rtl"; input.rows = 2; input.placeholder = "Escribe aquí la frase en árabe…"; input.setAttribute("aria-label", "Escribe la frase");
    const kbd = attachArabicKeyboard(input), feedback = el("p", null, "gw-feedback"); kbd.setOpen(localStorage.getItem("ca:teclado") !== "0"); kbd.button.addEventListener("click", () => localStorage.setItem("ca:teclado", kbd.isOpen() ? "1" : "0")); /* abierto de entrada, como en el repaso */
    const accept = mine => { written.push(sentence()); if (mine) own++; stepIx++; render(); };
    const check = () => { const score = similarity(input.value, sentence()); if (score >= .85) { feedback.className = "gw-feedback good"; feedback.textContent = "¡Bien escrita!"; setTimeout(() => accept(true), 650); } else { feedback.className = "gw-feedback wrong"; const want = sentence().split(/\s+/), got = input.value.split(/\s+/).filter(Boolean); const miss = want.filter(w => !got.some(g => similarity(g, w) === 1)); feedback.textContent = miss.length ? `Casi. Revisa: ${miss.join(" · ")}` : "Casi. Revisa el orden de las palabras."; } };
    input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); check(); } });
    const actions = el("div", null, "row"); actions.append(btn("Comprobar", check, "btn pri"), btn("No me sale: usar la frase", () => accept(false), "btn"));
    body.append(opts, slotsBox, model, el("p", "Ahora escríbela tú (las vocales cortas no hacen falta):", "gw-k"), input, kbd, actions, feedback, hideLabel);
    paint(); container.append(sideOf(draft)); setTimeout(() => input.focus());
  };
  const finish = (body, draft) => {
    ctx.step = null; const text = written.join(" ");
    body.append(el("h3", "Texto terminado"), el("p", `Has escrito tú ${own} de ${type.steps.length} frases. Léelo en voz alta y escúchalo.`, "gw-tip"), arDiv(text, "ar gw-sentence"));
    const actions = el("div", null, "row"); actions.append(btn("🔊 Escuchar el texto", () => say(text), "btn"), btn("Otro tipo de texto", () => { const next = TEXT_TYPES[(TEXT_TYPES.findIndex(t => t.id === type.id) + 1) % TEXT_TYPES.length]; start(next.id); }, "btn"), btn("Terminar", () => { localStorage.removeItem(SPOT); onDone({ guiada: true, tipo: type.id, escritas: own, total: type.steps.length, texto: text, pct: Math.round(own / type.steps.length * 100) }); }, "btn pri"));
    body.append(actions); if (onFree) body.append(btn("Prefiero escribirlo libre", onFree, "btn ghost")); container.append(sideOf(draft));
  };
  render();
}
