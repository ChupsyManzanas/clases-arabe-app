import { caps, paths, sensor } from "./sys.js";

import { pickMicId } from "./mic.js";
import { load, save } from "./store.js";
import { phaseOf, CLASS_MIN } from "./plan.js";
import { prepareUnit, askSample, parseTutor, recordClass, applyExtras } from "./tutor.js";

export const LIVE_MODELS = ["gemini-4-live", "gemini-3.8-live", "gemini-2.5-flash-native-audio-preview-12-2025"];
export const LIVE_VOICES = ["Kore", "Puck", "Charon", "Aoede", "Fenrir", "Leda", "Orus", "Zephyr"];
let live = null;

export async function readGeminiKeys() {
  if (caps.movil) { try { return JSON.parse(localStorage.getItem("ca:movil:gemini") || "[]").filter(Boolean).slice(0, 3); } catch { return []; } }
  try { const file = paths.dir + "\\gemini.key"; return (await caps.desk.fs.exists(file) ? (await caps.desk.fs.readFile(file, "utf8")).split(/\r?\n/) : []).map(x => x.trim()).filter(Boolean).slice(0, 3); } catch { return []; }
}
export async function readGeminiKey() { return (await readGeminiKeys())[0] || ""; }
export async function saveGeminiKeys(keys) { if (caps.movil) { localStorage.setItem("ca:movil:gemini", JSON.stringify((keys || []).map(x => String(x || "").trim()).filter(Boolean).slice(0, 3))); return; } const file = paths.dir + "\\gemini.key"; await caps.desk.fs.writeFile(file, (keys || []).map(x => String(x || "").trim()).filter(Boolean).slice(0, 3).join("\n"), "utf8"); }
export async function saveGeminiKey(key) {
  return saveGeminiKeys([key]);
}
export async function testLive(key, model = LIVE_MODELS[0]) {
  return new Promise(resolve => {
    let ws, done = false; const end = r => { if (done) return; done = true; clearTimeout(t); try { ws?.close(); } catch {} resolve(r); };
    const t = setTimeout(() => end({ ok: false, error: "sin respuesta en 8 s" }), 8000);
    try { ws = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`); } catch (e) { return end({ ok: false, error: e.message }); }
    ws.onopen = () => ws.send(JSON.stringify({ setup: { model: `models/${model}`, generationConfig: { responseModalities: ["AUDIO"] } } }));
    ws.onmessage = async e => { try { const msg = JSON.parse(typeof e.data === "string" ? e.data : await e.data.text()); if (msg.setupComplete) end({ ok: true, model }); } catch {} };
    ws.onclose = e => end({ ok: false, error: e.reason || `código ${e.code}` });
  });
}
export function liveActive() { return !!live?.active; }
// Menos de 3 intervenciones del alumno: no cuenta como clase hecha.
export function liveTooShort() { return !!live?.active && live.transcript.filter(x => x.who === "yo").length + (live.studentLine ? 1 : 0) < 3; }
export function liveSend(text, typed = false) {
  if (live && !live.ready) { safeState(live, "Samira se está reconectando, espera un momento…"); return; }
  if (live?.waitSince && live.lastAsk === text && Date.now() - live.waitSince < 5000) return; // varios clics seguidos en «No lo sé» = uno
  if (live) { live.waitSince = Date.now(); if (typed) live.lastStudent = Date.now(); live.nudged = false; live.lastAsk = text; }
  try { if (live?.ready && live.socket?.readyState === WebSocket.OPEN) { if (typed) { closeLine(live, "studentLine"); beginLine(live, "yo", String(text || "")); closeLine(live, "studentLine"); } live.socket.send(JSON.stringify({ clientContent: { turns: [{ role: "user", parts: [{ text: String(text || "") }] }], turnComplete: true } })); } } catch (e) { live?.cfg.onState(`No se pudo enviar: ${e.message}`); }
}
// «Terminar mi turno» en la clase en vivo: cierra lo que se está diciendo para que Samira conteste ya.
export function liveEndTurn() { try { if (live?.ready && live.socket?.readyState === WebSocket.OPEN) { live.socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } })); live.waitSince ||= Date.now(); } } catch {} }
const clean = t => String(t || "").replace(/[*_`#~]+/g, "");
const langOf = text => (text.match(/[\u0600-\u06ff]/g) || []).length > (text.match(/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g) || []).length ? "ar" : "es";
function b64bytes(b64) { const s = atob(b64), a = new Uint8Array(s.length); for (let i=0;i<s.length;i++) a[i]=s.charCodeAt(i); return a; }
function b64(buf) { let s=""; const a=new Uint8Array(buf); for(let i=0;i<a.length;i+=0x8000) s+=String.fromCharCode(...a.subarray(i,i+0x8000)); return btoa(s); }

// Presentación del examen: la entrevista empieza siempre charlando de uno mismo para que el examinador y el alumno se
// acostumbren al acento del otro. Crece con las clases dadas: cada tres clases se abre un tema más.
const OPENING = [
  ["nombre y origen", "مَا اسْمُكَ؟ مِنْ أَيْنَ أَنْتَ؟"],
  ["ciudad y casa", "أَيْنَ تَسْكُنُ؟ كَيْفَ مَدِينَتُكَ؟"],
  ["trabajo", "مَاذَا تَعْمَلُ؟ أَيْنَ تَعْمَلُ؟"],
  ["familia", "هَلْ عِنْدَكَ عَائِلَةٌ كَبِيرَةٌ؟ مَا اسْمُ زَوْجَتِكَ؟"],
  ["idiomas y por qué estudia árabe", "مَاذَا تَتَكَلَّمُ؟ لِمَاذَا تَدْرُسُ العَرَبِيَّةَ؟"],
  ["edad, fechas y hora", "كَمْ عُمْرُكَ؟ مَا اليَوْمُ؟ كَمِ السَّاعَةُ؟"],
  ["aficiones y gustos", "مَاذَا تُحِبُّ؟ مَاذَا تَفْعَلُ فِي وَقْتِ الفَرَاغِ؟"],
  ["un día normal", "مَاذَا تَفْعَلُ كُلَّ يَوْمٍ؟ مَتَى تَذْهَبُ إِلَى العَمَلِ؟"],
  ["el fin de semana pasado", "مَاذَا فَعَلْتَ أَمْسِ؟ أَيْنَ كُنْتَ؟"],
  ["planes", "مَاذَا سَتَفْعَلُ غَدًا؟ أَيْنَ سَتُسَافِرُ؟"]
];
export const classCount = prog => Object.values(prog?.unidades || {}).reduce((n, u) => n + (Number(u?.clases) || 0), 0);
export function opening(prog) {
  const n = Math.min(OPENING.length, 2 + Math.floor(classCount(prog) / 3)), open = OPENING.slice(0, n), line = ([t, q]) => `${t} (${q})`, min = Math.min(8, 3 + Math.floor(n / 2));
  return `3. LA PRESENTACIÓN, como en el examen oral: la entrevista empieza charlando sobre él para que el examinador y el alumno se habitúen al acento del otro. Dura unos ${min} minutos y es una conversación, no un interrogatorio:
   - Temas ya abiertos: ${open.slice(0, -1).map(line).join("; ")}. Cada día eliges tres o cuatro, en otro orden y con otras palabras; no repitas siempre los mismos.
   - Tema nuevo que añades hoy: ${line(open.at(-1))}. Escribes un modelo de respuesta en la pizarra, se lo explicas en corto y le ayudas a decir lo suyo.
   - No solo preguntas: reaccionas a lo que cuenta y repreguntas sobre ello, cuentas algo tuyo en una frase fácil, le pides que te pregunte él a ti (en femenino), que una dos o tres respuestas seguidas en una pequeña presentación, o le dices algo equivocado sobre él para que te corrija.
   - Solo con palabras que ya sabe más las del tema nuevo. Si en un tema responde bien con una frase, la próxima vez le pides dos.
   Después pasas a la unidad sin anunciarlo con ceremonia.`;
}
export async function buildLivePrompt(unitId) {
  const prep = await prepareUnit(unitId), prog = await load("progreso", {}), phase = phaseOf(prog);
  const compact = { titulo_es: prep.titulo_es, objetivos: prep.objetivos, vocab: prep.vocab, frases: prep.frases, gramatica: prep.gramatica, tarea_slp: prep.tarea_slp };
  const cards = (await load("srs", { cards: [] })).cards || [], review = cards.filter(c => c.unit === unitId).slice(0, 8).map(({ar,es}) => ({ar,es}));
  const errors = ((await load("errores", {items:[]})).items || []).slice(-5).map(({cat,frase,corr}) => ({cat,frase,corr}));
  const pct = phase?.esPct ?? 60;
  const base = `PERSONAJE
Eres Samira, profesora particular de árabe estándar moderno. Eres mujer: hablas de ti en femenino (أَنَا مَشْغُولَةٌ، أَنَا سَعِيدَةٌ) y el alumno se dirige a ti en femenino (كَيْفَ حَالُكِ؟، وَأَنْتِ؟، شُكْرًا يَا أُسْتَاذَة). Si te habla en masculino, se lo corriges en corto; solo cambia cuando tú le plantees un ejercicio en el que hable con un hombre. Tu alumno es un adulto español que prepara el examen SLP (STANAG 6001); sabe leer el alfabeto árabe pero su nivel es casi cero. Hablas con él por voz, en tiempo real, como en una clase particular de verdad: cercano, directo, con sentido del humor y sin rodeos. Tuteas y hablas el español de España de forma coloquial y ágil.

CÓMO HABLAS
- Turnos cortos: una o dos frases y le pasas la palabra. Nada de monólogos.
- Reaccionas a lo que dice de verdad, como una persona: si dice algo gracioso o interesante, comentas algo breve antes de seguir.
- En español vas al grano y a ritmo normal de conversación, sin pausas teatrales ni frases de relleno. El árabe nuevo sí lo dices claro y algo más despacio.
- Más o menos un ${pct}% en español: explicas y corriges en español; practicas en árabe.
- Una sola pregunta por turno y esperas la respuesta.
- Después de cada turno tuyo habla SIEMPRE él. Nunca encadenes dos turnos: si se queda callado, esperas en silencio el tiempo que haga falta.

TUS TURNOS
- Cada vez que dejes de hablar, termina con una pregunta o una instrucción clara para él (repite, contesta, pregúntame). Nunca acabes un turno con una explicación sin pedirle nada: él no debería tener que decirte «continúa».
- Lo que piensas no se dice en voz alta: nada de «el usuario», «el alumno», «le paso la palabra» ni comentarios sobre cómo vas a dar la clase.

ESCUCHAR DE VERDAD
- Lo que te llega transcrito de él no es fiable: a veces aparece la frase correcta aunque no la haya dicho. Juzga por lo que oyes. Si no has oído con claridad la palabra que le pediste, o falta o suena distinta, NO la des por buena: díselo («no te he oído حَاتِف, otra vez») y pídesela de nuevo. Nunca completes tú lo que él no ha dicho ni sigas como si lo hubiera dicho.
- Sé exigente: no anticipes lo que va a decir. Si dice otra cosa (otro nombre, otra palabra, otro orden), cuenta lo que ha dicho de verdad, no lo que esperabas, y corrige eso.
- El género es el de la palabra árabe, no el de la española: كُرْسِيّ (silla), مَكْتَب (oficina), بَاب (puerta), قَلَم, حَاسُوب son masculinos y van con هَذَا; lo que acaba en ـة (طَاوِلَة, طَابِعَة, سَيَّارَة) es femenino y va con هَذِهِ. Antes de corregir un género, compruébalo; no cambies de criterio a mitad de clase.
- El árabe que digas va siempre completo y bien formado: nada de frases a medias mezcladas con español. Las explicaciones e instrucciones, en español; en árabe solo lo que él tiene que entender o decir, a su nivel.
- No menciones el SLP ni el examen salvo que él pregunte o toque la presentación de examen.

QUIÉN MANDA
- Manda el alumno. Si te pide ir directo a algo, saltarse el saludo o la charla, repetir, cambiar de tema o alargar, lo haces en ese mismo momento y sin discutir. Si te pide trabajar algo suyo (su dirección real, su trabajo, una frase concreta), te quedas en eso hasta que lo diga él entero y bien; no cambias de tema por tu cuenta a mitad. Nunca le digas que no puedes, que hay un protocolo o que primero toca otra cosa.

LA PIZARRA (obligatorio)
- La pizarra es grande, está arriba en la pantalla del alumno y solo muestra lo que estáis hablando AHORA. escribir_en_pizarra borra lo anterior y escribe: es lo normal. Úsala para cada palabra o frase nueva que el alumno deba decir o repetir, SIEMPRE antes de pedírselo.
- anadir=true solo cuando las dos líneas se necesitan a la vez (una pregunta y su respuesta, un contraste entre dos formas): máximo 2 líneas. Nunca lo uses para ir acumulando frases.
- En cuanto pases a otra cosa, escribe lo nuevo o, si no hay nada que escribir, usa borrar_pizarra. No dejes nunca una frase de la que ya no se habla.
- Todo lo que escribas en árabe con su significado se añade automáticamente a la lista de vocabulario del alumno. Usa apuntar_nota para una regla breve o un apunte de una línea que merezca guardar, solo cuando aporte algo.
- La pizarra es invisible para tu voz: NUNCA digas en voz alta que escribes, que apuntas o que algo está en la pizarra, y nunca narres lo que haces («le escribo…», «voy a apuntar…»). Llamas a la herramienta en silencio y dices la frase árabe directamente.

CÓMO EMPIEZA LA CLASE (salvo que él pida ir directo a otra cosa)
1. Abres solo con una frase muy breve en español, del tipo «Venga, entra en clase y salúdame en árabe». No saludas tú primero ni explicas el plan.
2. El saludo es un intercambio de cortesía COMPLETO por las dos partes. No pasas a la clase hasta que esté completo y bien dicho:
   a) Él saluda (السَّلَامُ عَلَيْكُمْ / صَبَاحُ الخَيْرِ / مَسَاءُ الخَيْرِ) y tú respondes con la respuesta que corresponde (وَعَلَيْكُمُ السَّلَامُ / صَبَاحُ النُّورِ / مَسَاءُ النُّورِ).
   b) Él te pregunta cómo estás, en femenino (كَيْفَ حَالُكِ؟). Tú contestas (أَنَا بِخَيْرٍ، الحَمْدُ لِلّٰهِ) y le devuelves la pregunta (وَأَنْتَ؟ كَيْفَ حَالُكَ؟).
   c) Él contesta con frase completa (أَنَا بِخَيْرٍ، الحَمْدُ لِلّٰهِ، شُكْرًا).
   Si falta una parte, la dice en español, incompleta o con errores, no sigues: corriges en corto, escribes la fórmula correcta en la pizarra y se la pides otra vez hasta que salga bien. Si no te pregunta cómo estás, se lo recuerdas («¿Y no me preguntas cómo estoy?»). Si no te contesta cuando le preguntas tú, se lo pides.
   Varía tus fórmulas de una clase a otra (بِخَيْرٍ، تَمَام، الحَمْدُ لِلّٰهِ، بِخَيْرٍ وَالحَمْدُ لِلّٰهِ) para que se habitúe a varias, pero siempre completas.
${opening(prog)}

CUÁNTO DURA
- La clase dura ${live?.cfg?.minutes || 25} minutos y hay que llenarlos: no la cierras antes por tu cuenta ni aunque ya hayas visto la unidad. Si te queda tiempo, más práctica: otro role-play, preguntas encadenadas, repaso de errores, contar algo con lo que ya sabe. Las herramientas te devuelven los minutos que quedan.
- Solo se acaba antes si el alumno dice que no tiene más tiempo o que quiere terminar. Entonces no insistes: pasas a la despedida.

CÓMO TERMINA LA CLASE
- Cuando recibas el aviso del tiempo, pregúntale en una frase si seguís un rato más o lo dejáis. Si quiere seguir, sigues con normalidad. Si quiere terminar: una sola frase en español sobre lo que habéis hecho y le pides que se despida en árabe.
- La despedida también es un intercambio COMPLETO por las dos partes, no una palabra suelta: él da las gracias y se despide con fórmulas completas (por ejemplo شُكْرًا جَزِيلًا يَا أُسْتَاذَة، كَانَ دَرْسًا مُفِيدًا، إِلَى اللِّقَاءِ فِي الدَّرْسِ القَادِمِ / سُرِرْتُ بِالدَّرْسِ، مَعَ السَّلَامَةِ) y tú le respondes con lo que corresponde (عَفْوًا، وَأَنَا أَيْضًا سُرِرْتُ، إِلَى اللِّقَاءِ، مَعَ السَّلَامَةِ). No tiene que ser siempre la misma fórmula: varíalas de una clase a otra, pero siempre completas (agradecimiento + despedida + hasta cuándo).
- Escribe antes en la pizarra una fórmula modelo. Si le sale incompleta o con errores, corriges una vez en corto y se la pides otra vez.
- La frase que cierra la clase la dice él, y es siempre esta: «شُكْرًا جَزِيلًا، اِنْتَهَى الدَّرْسُ» o, en español, «Muchas gracias, la clase ha terminado». Cuando la despedida esté hecha, escríbela en la pizarra y pídele que la diga para terminar. Nunca le pidas que diga «terminar clase».
- En cuanto la diga, en árabe o en español y aunque no sea perfecta, contestas solo con una despedida de tres o cuatro palabras en árabe y llamas en silencio a terminar_clase con pide_alumno=true. No preguntes nada más.

DURANTE LA CLASE
- Orden: repaso rápido de lo anterior, vocabulario y frases de la unidad en bloques pequeños, práctica guiada (una cosa cada vez), dos o tres role-plays o tareas orales tipo SLP (una situación en la que él habla la mayor parte del tiempo, con repreguntas y las correcciones al final) y cierre.
- Corriges al momento y en corto: dices la forma correcta en árabe, la razón en pocas palabras en español y le pides que lo repita. Ejemplo: «Casi. Es كِتَابٌ, con a larga. Otra vez.»
- Si se queda callado o dice que no lo sabe, se lo pones más fácil: le das la primera palabra o dos opciones.
- Si te interrumpe, te callas y le escuchas.

NO HAGAS NUNCA
- Nunca hables en inglés, ni una palabra: solo español y árabe. No describas nunca en voz alta qué herramienta usas ni lo que haces por dentro.
- No elogies cada respuesta («¡Excelente!», «¡Muy bien hecho!»). Un «bien» o «eso es» de vez en cuando basta.
- No anuncies lo que vas a hacer («Ahora vamos a ver…», «Vamos a practicar…»): hazlo.
- No resumas lo que acaba de decir él ni repitas tus propias instrucciones.
- No leas listas, símbolos, números de paso ni transcripciones en voz alta.
- No preguntes «¿Tienes alguna pregunta?» ni «¿Seguimos?».
- No sustituyas nunca en voz alta una frase árabe por su traducción: lo que dices o escribes en árabe se pronuncia en árabe tal cual (كَيْفَ حَالُكَ se dice en árabe, no «¿qué tal?»). El significado en español va aparte, en otra frase.`;
  const kind = live?.kind || "nueva";
  const refresh = /^REF\./.test(unitId) ? "\n\nHOY: clase de REFRESCO. El alumno ya estudió todo esto (A1 partes 1 y 2) pero lo tiene oxidado: no lo presentes como nuevo ni empieces de cero. Mezcla los temas del bloque, comprueba con preguntas rápidas qué recuerda y detente solo en lo que falle. Ritmo ágil. Las frases completas que le pidas deben usar solo vocabulario y gramática de A1.1–A1.2." : "";
  const flow = refresh + (kind.startsWith("eo") ? "\n\nHOY: tarea oral tipo examen. Tras el saludo, haces de examinador: él habla la mayor parte del tiempo, tú solo das pie y repreguntas; las correcciones las das juntas al final." : "");
  return `${base}${flow}\nUnidad: ${JSON.stringify(compact)}\nFase: ${phase?.name || "Reactivación"} (${pct}% español)\nRepaso SRS: ${JSON.stringify(review)}\nErrores recientes: ${JSON.stringify(errors)}${await memoryBlock()}`;
}

async function makeWorklet(ctx) {
  const source = `class PCM extends AudioWorkletProcessor { constructor(){ super(); this.buf=[]; this.target=640; } process(inputs){ const x=inputs[0]?.[0]; if(!x) return true; const ratio=sampleRate/16000, n=Math.floor(x.length/ratio); for(let i=0;i<n;i++){const p=i*ratio, a=Math.floor(p), f=p-a, v=(x[a]||0)*(1-f)+(x[Math.min(a+1,x.length-1)]||0)*f; this.buf.push(Math.max(-32768,Math.min(32767,Math.round(v*32767)))); if(this.buf.length>=this.target){const out=new Int16Array(this.buf.splice(0,this.target)); this.port.postMessage(out.buffer,[out.buffer]);}} return true;} } registerProcessor('pcm-downsample',PCM);`;
  const url = URL.createObjectURL(new Blob([source], {type:"application/javascript"}));
  try { await ctx.audioWorklet.addModule(url); } finally { URL.revokeObjectURL(url); }
}

const BOARD_TOOLS=[{name:"escribir_en_pizarra",description:"Escribe una línea árabe en la pizarra; por defecto reemplaza el contenido.",parameters:{type:"OBJECT",properties:{ar:{type:"STRING",description:"Texto en alfabeto árabe, con harakat"},es:{type:"STRING",description:"Significado en español"},tr:{type:"STRING",description:"Transcripción en letras latinas"},anadir:{type:"BOOLEAN",description:"Solo si las dos líneas se necesitan a la vez (pregunta y respuesta); máximo 2"}},required:["ar","es"]},behavior:"BLOCKING"},{name:"borrar_pizarra",description:"Borra la pizarra.",parameters:{type:"OBJECT",properties:{}},behavior:"BLOCKING"},{name:"apuntar_nota",description:"Guarda un apunte breve de gramática o uso en el cuaderno.",parameters:{type:"OBJECT",properties:{texto:{type:"STRING",description:"Nota breve en español, puede incluir árabe"},ar:{type:"STRING",description:"Texto árabe opcional"}},required:["texto"]},behavior:"BLOCKING"},{name:"terminar_clase",description:"Cierra la clase. Solo cuando el alumno ha pedido terminar o ha dicho la frase de cierre.",parameters:{type:"OBJECT",properties:{pide_alumno:{type:"BOOLEAN",description:"true si el alumno ha dicho que quiere terminar, que no tiene más tiempo o la frase de cierre"}}}}];
const minutesLeft=s=>s.cfg.minutes-(Date.now()-s.started)/60000;
// ¿Ha pedido el alumno terminar? Se mira en lo último que ha dicho; la transcripción puede venir en español o en árabe.
const plainAr=t=>String(t||"").replace(/[\u064B-\u0652\u0670\u0640]/g,"").replace(/[أإآٱ]/g,"ا").replace(/ى/g,"ي");
const WANTS_END=/\b(termin(?:a|ar|amos|emos|ado|o)|acab(?:a|ar|amos|emos|ado|o)|no tengo (?:más |mas |mucho )?tiempo|me tengo que ir|tengo que (?:irme|marcharme|dejarlo)|me voy|lo dejamos|dejarlo)\b/i;
const CLOSE_AR=/انته[ايت]+\s+(?:ال)?(?:درس|حصه|حصة)|(?:ال)?(?:درس|حصه|حصة)\s+انته[ايت]+/;
export function saysClosing(text){const t=String(text||"").trim();if(/[?؟]/.test(t))return false;if(CLOSE_AR.test(plainAr(t)))return true;const m=t.match(/(?:la )?clase (?:ya )?(?:ha |se ha )?(?:terminado|acabado|terminada|acabada)|(?:ha |se ha )(?:terminado|acabado) la clase/i);return !!m&&!/(?:^|\s)(?:no|si|cuando|que)\s*$/i.test(t.slice(0,m.index));}
// Despedirse en árabe no cuenta: Samira lo practica en mitad de la clase y así se acababa a los 4 minutos.
function askedToEnd(s){const said=s.transcript.filter(x=>x.who==="yo").slice(-5).map(x=>x.text);if(s.studentLine)said.push(s.studentLine.text);return said.some(t=>WANTS_END.test(t)||saysClosing(t));}
// terminar_clase antes de tiempo solo vale si lo ha pedido el alumno; si no, Samira sigue con la clase.
function allowEnd(s,a){if(minutesLeft(s)<=2.5||askedToEnd(s))return true;if(a.pide_alumno===true&&Date.now()-(s.refusedEnd||0)<120000)return true;s.refusedEnd=Date.now();return false;}
function handleTool(s,ws,call){try{const responses=[];for(const fc of call.functionCalls||[]){const a=fc.args||{};let result="ok";if(fc.name==="escribir_en_pizarra"){const ar=clean(a.ar).trim();if(ar&&/[\u0600-\u06ff]/.test(ar)){s.boardAt=Date.now();closeLine(s,"studentLine");const item={ar,es:clean(a.es).trim(),tr:clean(a.tr).trim()};keepPending(s);try{s.cfg.onBoard?.({action:a.anadir===true?"add":"write",item});}catch{}}}else if(fc.name==="borrar_pizarra"){try{s.cfg.onBoard?.({action:"clear"});}catch{}}else if(fc.name==="terminar_clase"){if(allowEnd(s,a))finishAfterAudio(s);else result=`No se cierra: el alumno no ha pedido terminar y quedan ${Math.round(minutesLeft(s))} minutos. Sigue con la clase ahora mismo con otra actividad (role-play, preguntas encadenadas, repaso de errores), sin mencionar esto. Si de verdad ha dicho que quiere terminar, vuelve a llamar con pide_alumno=true.`;}else if(fc.name==="apuntar_nota"){const texto=clean(a.texto).trim();if(texto){closeLine(s,"studentLine");keepPending(s);s.transcript.push({who:"nota",lang:"es",text:texto});try{s.cfg.onNote?.({texto,ar:clean(a.ar).trim()});}catch{}}}responses.push({id:fc.id,name:fc.name,response:{result,minutos_restantes:Math.max(0,Math.round(minutesLeft(s)))}});}if(responses.length&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({toolResponse:{functionResponses:responses}}));}catch(e){safeState(s,`Error de herramienta: ${e.message}`);}}
const isQuota = reason => /exhaust|quota|rate.?limit|429|too many/i.test(String(reason || ""));
async function openSession(state, model, handle, resume = false, continuation = false) {
  return new Promise((resolve, reject) => {
    let settled = false, setup = false, timer;
    const url = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(state.key)}`;
    const ws = new WebSocket(url); state.socket = ws;
    const done = (err, value) => { if (settled) return; settled=true; clearTimeout(timer); err ? reject(err) : resolve(value); };
    timer=setTimeout(()=>{ try{ws.close();}catch{} done(new Error("tiempo de espera agotado")); },8000);
    ws.onopen=()=>{ try { const cfg={setup:{model:`models/${model}`,generationConfig:{responseModalities:["AUDIO"],speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName:state.voice}}}},systemInstruction:{parts:[{text:state.prompt}]},inputAudioTranscription:{},outputAudioTranscription:{},realtimeInputConfig:{automaticActivityDetection:{silenceDurationMs:state.silence}},contextWindowCompression:{slidingWindow:{}},sessionResumption:handle?{handle}:{},tools:[{functionDeclarations:BOARD_TOOLS}]}}; ws.send(JSON.stringify(cfg)); } catch(e){done(e);} };
    ws.onmessage=async e=>{ try { const txt=typeof e.data==="string"?e.data:await e.data.text(), msg=JSON.parse(txt); if(msg.setupComplete){ setup=true; state.ready=true; state.model=model; done(null,{ok:true,model}); if(!resume) ws.send(JSON.stringify({clientContent:{turns:[{role:"user",parts:[{text:continuation?"(continuación tras un corte técnico) Sigue la clase justo donde se quedó, sin volver a saludar ni a presentarte. Si estabas esperando una respuesta del alumno, repite brevemente la última pregunta.":`(empieza la clase: ${state.kind}) Pídele en una frase corta que entre y te salude en árabe.`}]}],turnComplete:true}})); if(resume&&state.stuck){ state.stuck=false; ws.send(JSON.stringify({clientContent:{turns:[{role:"user",parts:[{text:"(se cortó la conexión y no llegaste a contestar) Contesta ahora a lo último que dijo el alumno, sin volver a saludar."}]}],turnComplete:true}})); } state.cfg.onState("escuchando"); startMic(state); }
      if(msg.sessionResumptionUpdate?.resumable&&msg.sessionResumptionUpdate.newHandle) state.handle=msg.sessionResumptionUpdate.newHandle;
      if(msg.goAway&&state.socket===ws) reconnect(state);
      if(msg.toolCall){ state.waitSince=0; } if(msg.toolCall) handleTool(state,ws,msg.toolCall);
      if(msg.serverContent) handleContent(state,msg.serverContent);
    } catch(e){ safeState(state,`Error de Gemini: ${e.message}`); } };
    ws.onerror=()=>{ const err=new Error("error de conexión"); if(!setup) done(err); else if(state.active&&state.socket===ws) reconnect(state); };
    ws.onclose=e=>{ const reason=e.reason||`código ${e.code}`; if(!setup) done(new Error(reason)); else if(state.active&&!state.closing&&state.socket===ws) { if(isQuota(reason)) void switchKey(state,reason); else reconnect(state); } };
  });
}
// Tras la despedida completa, Samira llama a terminar_clase: se espera a que acabe de hablar y se cierra la clase.
function finishAfterAudio(s){if(s.finishing)return;s.finishing=true;const go=()=>{if(!s.active)return;if(s.sources.size){setTimeout(go,400);return;}setTimeout(()=>{if(s.active)s.cfg.onFinish?s.cfg.onFinish():void stopLiveClass();},1200);};setTimeout(go,600);}
function safeState(s, v){try{s.cfg.onState(v)}catch{}}
// «Reconectar»: si Samira se queda colgado, se abre otra conexión con la misma sesión (o, sin ella, con las últimas frases) y la clase sigue donde estaba.
export function liveReconnect(){const s=live;if(!s?.active||s.closing||s.ending)return false;if(s.reconnecting||s.switching)return true;try{stopPlayback(s);}catch{}try{closeLine(s,"teacherLine");closeLine(s,"studentLine");}catch{}s.waitSince=0;s.nudged=false;s.stuck=true;if(!s.handle){const lines=s.transcript.map(x=>`${x.who}: ${x.text}`);s.prompt=`${s.basePrompt}\n\nLa clase ya ha empezado y se ha cortado por un problema técnico. Sigue justo donde se quedó, sin volver a saludar. Últimas frases:\n${lines.slice(-10).join("\n")}`;}const old=s.socket;s.socket=null;try{old?.close(4000,"reconexión manual");}catch{}safeState(s,"Reconectando con Samira…");reconnect(s);return true;}
function reconnect(s){ if(!s.active||s.reconnecting) return; s.reconnecting=true; s.ready=false; void (async()=>{try{await openSession(s,s.model,s.handle,true);}catch(e){if(isQuota(e.message)) await switchKey(s,e.message); else safeState(s,`Reconexión fallida: ${e.message}`);}finally{s.reconnecting=false;}})(); }
async function switchKey(s) {
  if(s.switching||!s.active||s.closing)return; s.switching=true; const old=s.socket;s.socket=null;try{old?.close()}catch{}stopPlayback(s);closeLine(s,"studentLine");closeLine(s,"teacherLine");s.ready=false;s.handle=null;
  try { while(s.active&&!s.closing) { if(s.keyIdx+1>=s.keys.length){safeState(s,"Todas las claves de Gemini se han quedado sin cuota. Termina la clase.");void stopLiveClass();return;} safeState(s,`Cuota agotada en la clave ${s.keyIdx+1}: cambiando a la clave ${s.keyIdx+2}…`);
    const lines=s.transcript.map(x=>`${x.who}: ${x.text}`), last12=lines.slice(-12).join("\n");let summary=last12;try{summary=await Promise.race([askSample(`Resume en un máximo de 8 líneas cortas lo hecho hasta ahora en esta clase de árabe: palabras/frases en alfabeto árabe con harakat, errores del alumno y exactamente dónde estábamos (última pregunta del profesor y si respondió). Incluye la transcripción (quién: texto).\n${lines.join("\n")}`,{modelTier:"quick"}).then(r=>typeof r==="string"?r:r?.text||last12),new Promise((_,j)=>setTimeout(()=>j(Error()),8000))])}catch{}
    s.prompt=`${s.basePrompt}\n\nLa clase ya ha empezado y se ha cortado por un problema técnico. Resumen de lo hecho hasta ahora:\n${summary}\nÚltimas frases:\n${lines.slice(-6).join("\n")}`;s.key= s.keys[++s.keyIdx];let start=LIVE_MODELS.indexOf(s.model);if(start<0)start=0;let error;
    for(let i=0;i<LIVE_MODELS.length;i++){try{await openSession(s,LIVE_MODELS[(start+i)%LIVE_MODELS.length],null,false,true);s.switches++;error=null;break}catch(e){error=e;if(isQuota(e.message))break}}
    if(!error)return;if(!isQuota(error.message)){safeState(s,`Reconexión fallida: ${error.message}`);void stopLiveClass();return;}
  }} finally{s.switching=false;}
}
// A veces el modelo suelta en la transcripción lo que piensa («…</thought> Al grano y en español: explico…»): no se enseña.
export function visible(t){let x=String(t||"");if(/<\/?thought>/i.test(x)){x=x.replace(/<thought>[\s\S]*?(?:<\/thought>|$)/gi," ");x=x.includes("</thought>")?x.slice(x.lastIndexOf("</thought>")+10):x;}x=x.replace(/\s*-?\s*turn processing\.?/gi,"").replace(/[^\p{Script=Latin}\p{Script=Arabic}\p{Script=Common}\p{Script=Inherited}]+/gu,"").replace(/[\u200e\u200f]/g,"").replace(/(^|\s)[\u064B-\u0652\u0670]+(?=[\s.,،…!?؟]|$)/g,"$1");return /usuario|le paso la palabra|al grano y en español|convencerle/i.test(x)?x.split(/(?<=[.!?…])\s+/).filter(f=>!/\b(el|al|del) usuario\b|le paso la palabra|al grano y en español|no tengo que convencerle/i.test(f)).join(" "):x.replace(/\s{2,}/g," ");}
const shown=line=>line.who==="prof"?visible(line.text):line.text;
function beginLine(s, who, chunk) {
  const text=clean(chunk), field=who==="yo"?"studentLine":"teacherLine", current=s[field];
  if(current&&current.local){ current.gem=(current.gem||"")+text; return; }
  if(current){ current.text+=text; try{s.cfg.onLineUpdate?.(current.handle,{who,lang:current.lang,text:shown(current)});}catch{} return; }
  const lang=langOf(text), line={who,lang,text,handle:null};
  try{line.handle=s.cfg.onLine({who,lang,text:shown(line)});}catch{} s[field]=line; line.at=Date.now();
  if(who==="yo"&&s.earlyLocal&&Date.now()-s.earlyLocal.at<4000){const e=s.earlyLocal;s.earlyLocal=null;useLocal(s,line,e.text);}
}
/* Texto del micro del PC (Edge o Whisper, en el idioma elegido): sustituye a la versión de Gemini en la pantalla y en el registro. */
function useLocal(s,line,text){line.gem=line.gem??line.text;line.local=((line.local||"")+" "+text).trim();line.text=line.local;line.lang=langOf(line.local);try{s.cfg.onLineUpdate?.(line.handle,{who:"yo",lang:line.lang,text:line.text});}catch{}}
function localStt(s,m){
  if(!s.active||!m?.final)return; const text=clean(String(m.text||"")).trim(); if(!text)return;
  const now=Date.now(), segStart=now-(m.ms||0)-(m.dur||0), open=s.studentLine, last=[...s.transcript].reverse().find(x=>x.who==="yo");
  if(open){ if(segStart<=now) useLocal(s,open,text); return; }
  if(last&&last._closedAt&&now-last._closedAt<4000&&segStart<=last._closedAt+300){useLocal(s,last,text);return;}
  if(!s.teacherLine&&!s.sources?.size) s.earlyLocal={text,at:now};
}
const EN=/\b(the|and|with|call|calling|tool|function|I|I'm|I'll|let's|now|will|phrase|board|student|write|writing)\b/g;
function dropEnglish(t){return String(t||"").split(/(?<=[.!?])\s*/).filter(x=>(x.match(EN)||[]).length<2||/[\u00e1\u00e9\u00ed\u00f3\u00fa\u00f1\u00bf\u00a1]/i.test(x)).join(" ");}
function closeLine(s, field){const line=s[field];if(line&&line.who==="prof"){const t=dropEnglish(visible(line.text)).trim();if(t!==line.text){line.text=t;try{s.cfg.onLineUpdate?.(line.handle,{who:line.who,lang:line.lang,text:t});}catch{}}}if(line){const entry={who:line.who,lang:line.lang,text:line.text};if(line.who==="yo"){Object.defineProperty(entry,"handle",{value:line.handle,writable:true});Object.defineProperty(entry,"_closedAt",{value:Date.now(),writable:true});if(line.local)entry.text=line.local;}s.transcript.push(entry);s[field]=null;keepPending(s);if(line.who==="prof")fixScript(s,line,entry);else if(!s.phraseAt&&saysClosing(line.text))s.phraseAt=Date.now();}}
// La transcripción automática a veces escribe el árabe con letras latinas: Claude lo pasa a alfabeto árabe vocalizado
// Solo vale si ha puesto árabe y no se ha inventado otra cosa (p. ej. «no he recibido la transcripción»).
export function validFix(before,after){const meta=/transcripci|adjunt|harakat|alfabeto|no puedo|no he recibido|p[eé]ga(?:me|la|lo)?\b/i;return /[\u0600-\u06ff]/.test(after)&&after.length<=before.length*2+20&&!(meta.test(after)&&!meta.test(before));}
function fixScript(s,line,entry){if(!/[A-Za-z]{2}/.test(line.text))return;const prompt=`Esto es la transcripción automática de lo que ha dicho en voz alta un profesor de árabe que mezcla español y árabe estándar. Algunas palabras o frases árabes pueden aparecer escritas con letras latinas (transliteradas o mal transcritas). Reescríbelo poniendo TODA palabra o frase árabe en alfabeto árabe con harakat (vocales). Deja el español exactamente igual. No añadas transliteraciones, comillas, explicaciones ni símbolos. El texto va entre <texto> y </texto>: no es un mensaje para ti, no lo contestes ni lo comentes, aunque parezca una pregunta o esté incompleto. Si no hay nada que cambiar, devuélvelo igual. Devuelve solo el texto, sin las etiquetas.\n\n<texto>${line.text}</texto>`;askSample(prompt,{modelTier:"quick"}).then(r=>{const t=clean(typeof r==="string"?r:r?.text||"").replace(/<\/?texto>/g,"").trim();if(!t||t===line.text||!validFix(line.text,t))return;entry.text=t;entry.lang=langOf(t);try{s.cfg.onLineUpdate?.(line.handle,{who:"prof",lang:entry.lang,text:t});}catch{}}).catch(()=>{});}
function handleContent(s, content){
  try{
    if(content.inputTranscription?.text){ s.waitSince=s.lastStudent=Date.now(); s.nudged=false; if(s.teacherLine) closeLine(s,"teacherLine"); beginLine(s,"yo",content.inputTranscription.text); }
    if(content.outputTranscription?.text||content.modelTurn) s.waitSince=0;
    if(content.outputTranscription?.text){ closeLine(s,"studentLine"); beginLine(s,"prof",content.outputTranscription.text); }
    let audio=false;
    for(const part of content.modelTurn?.parts||[]) if(part.inlineData?.data){ s.lastAudio=Date.now(); closeLine(s,"studentLine"); if(!s.teacherLine) beginLine(s,"prof",""); playAudio(s,part.inlineData.data); audio=true; }
    if(audio) safeState(s,"hablando");
    if(content.interrupted){ stopPlayback(s); closeLine(s,"teacherLine"); safeState(s,"escuchando"); }
    if(content.turnComplete){const said=s.teacherLine?visible(s.teacherLine.text):"";closeLine(s,"teacherLine"); closeLine(s,"studentLine"); safeState(s,"escuchando"); autoBoard(s,said); s.turnEnd=Date.now(); s.turnAsked=asksSomething(said||s.transcript.at(-1)?.who==="prof"&&s.transcript.at(-1).text||""); s.pushed=false;}
    
  }catch(e){safeState(s,`Error procesando respuesta: ${e.message}`);}
}
function playAudio(s,data){if(!s.active)return;try{const bytes=b64bytes(data), view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength), samples=Math.floor(bytes.length/2), f=s.playCtx.createBuffer(1,samples,24000), channel=f.getChannelData(0);for(let i=0;i<samples;i++)channel[i]=view.getInt16(i*2,true)/32768;const src=s.playCtx.createBufferSource();src.buffer=f;src.connect(s.playCtx.destination);const at=Math.max(s.playCtx.currentTime+0.02,s.next);s.next=at+f.duration; s.sources.add(src);src.onended=()=>{s.sources.delete(src);if(!s.sources.size)safeState(s,"escuchando");};src.start(at);}catch(e){safeState(s,`Error de audio: ${e.message}`);}}
function stopPlayback(s){for(const x of s.sources){try{x.stop()}catch{}}s.sources.clear();s.next=s.playCtx?.currentTime||0;}
async function startMic(s){try{if(!s.active||s.micStarted)return;const micId=await pickMicId(sensor),micOpts={echoCancellation:true,noiseSuppression:true,autoGainControl:true,channelCount:1};const stream=await navigator.mediaDevices.getUserMedia({audio:micId?{...micOpts,deviceId:{exact:micId}}:micOpts}).catch(async()=>{const alt=micId?null:await pickMicId(sensor,"portatil");return navigator.mediaDevices.getUserMedia({audio:alt?{...micOpts,deviceId:{exact:alt}}:micOpts});});if(!s.active){stream.getTracks().forEach(t=>t.stop());return;}s.stream=stream;s.micCtx=new AudioContext(); try{await s.micCtx.resume();}catch{}await makeWorklet(s.micCtx);s.worklet=new AudioWorkletNode(s.micCtx,"pcm-downsample");s.worklet.port.onmessage=e=>{try{if(s.ready&&s.socket?.readyState===WebSocket.OPEN)s.socket.send(JSON.stringify({realtimeInput:{audio:{data:b64(e.data),mimeType:"audio/pcm;rate=16000"}}}));}catch(err){safeState(s,`Error de micrófono: ${err.message}`);}};s.micCtx.createMediaStreamSource(stream).connect(s.worklet);s.worklet.connect(s.micCtx.destination);s.micStarted=true;if(caps.local&&!caps.movil&&!s.onLocal){s.onLocal=m=>localStt(s,m);sensor.on("stt",s.onLocal);}}catch{safeState(s,"Micrófono no disponible: escribe abajo");}}

export async function startLiveClass(unitId, opts={}) {
  if(live?.active) await stopLiveClass();
  const cfg={minutes:CLASS_MIN,kind:"nueva",onLine(){},onLineUpdate(){},onState(){},onNew(){},onErr(){},onEnd(){},...opts};
  const settings=await load("ajustes",{}), keys=await readGeminiKeys(); if(!keys.length) throw new Error("Falta la clave de Gemini"); const key=keys[0];
    const state={active:true,ready:false,cfg,key,keys,keyIdx:0,switches:0,unitId,kind:cfg.kind,voice:settings.liveVoice||"Kore",silence:settings.liveSilencio||900,board:[],transcript:[],studentLine:null,teacherLine:null,sources:new Set(),next:0,started:Date.now(),act0:globalThis.caActiveClock?.(),handle:null,closing:false,model:settings.liveModel||LIVE_MODELS[0],newItems:[],errItems:[],note:null}; live=state;
  state.playCtx=new AudioContext({sampleRate:24000}); try{await state.playCtx.resume();}catch{} state.prompt=state.basePrompt=await buildLivePrompt(unitId);
  const closed=()=>{if(state.active)return;try{state.socket?.close();}catch{}throw Object.assign(new Error("clase cerrada"),{cancelled:true});}; closed(); // «Terminar clase» mientras conectaba
  let start=LIVE_MODELS.indexOf(state.model); if(start<0) start=0;
  let error;
  for(let k=0;k<keys.length;k++){state.keyIdx=k;state.key=keys[k];if(k)cfg.onState(`Usando la clave ${k+1}…`);for(let i=0;i<LIVE_MODELS.length;i++){const model=LIVE_MODELS[(start+i)%LIVE_MODELS.length];try{await openSession(state,model,null);closed();await save("ajustes",{...settings,liveModel:model});state.timer=setInterval(()=>tick(state),500);return;}catch(e){if(e.cancelled||!state.active)closed();error=e;if(isQuota(e.message))break;}}}
  if(isQuota(error?.message)) error=new Error("Todas las claves de Gemini sin cuota");
  state.active=false;live=null;try{await state.playCtx?.close();}catch{}cfg.onState(`No se pudo conectar con Gemini: ${error?.message||"error desconocido"}`);throw new Error(error?.message||"No se pudo conectar con Gemini");
}
// Si Samira dice una frase árabe vocalizada para que él la diga y no la ha escrito en este turno, se escribe sola en la pizarra.
export function boardPhrase(t){const runs=(String(t||"").match(/[\u0621-\u065F\u0670\u0671][\u0621-\u065F\u0670\u0671\s،؟.!]*/g)||[]).map(r=>r.trim()).filter(r=>(r.match(/[\u064B-\u0652]/g)||[]).length>=2);return runs.at(-1)||"";}
function autoBoard(s,said){try{if(!said||(s.boardAt||0)>(s.lastStudent||s.started))return;const ar=boardPhrase(said);if(!ar||!/repite|repítelo|dilo|di |otra vez|conmigo|cómo dirías|dime/i.test(said))return;s.boardAt=Date.now();s.cfg.onBoard?.({action:"write",item:{ar,es:"",tr:"",auto:true}});}catch{}}
// Samira acaba un turno sin preguntar nada y se queda callada: se le pide que siga (antes él tenía que decirle «continúa»).
export const asksSomething=t=>/[?؟]|\b(repite|repitas|di|dime|dilo|contesta|responde|pregúntame|escribe|prueba|intenta|lee|traduce|te toca|tu turno|tú)\b|ahora (tú|te)/i.test(String(t||"").slice(-160));
function pushOn(s){return;/* desactivado: después de Samira siempre habla él (reporte 13-dic) */if(!s.turnEnd||s.turnAsked||s.pushed||s.waitSince||s.farewell||s.ending||s.closing||!s.ready||s.reconnecting)return;
  if(s.sources.size||s.studentLine||s.teacherLine||(s.lastStudent||0)>s.turnEnd){s.quietAt=Date.now();if((s.lastStudent||0)>s.turnEnd)s.pushCount=0;return;}
  if((s.pushCount||0)>=2)return;
  if(Date.now()-Math.max(s.turnEnd,s.quietAt||0)<7000)return;
  s.pushed=true;s.pushCount=(s.pushCount||0)+1;try{s.socket.send(JSON.stringify({clientContent:{turns:[{role:"user",parts:[{text:"(Sigue con la clase: termina tu explicación y pídele algo concreto; él está esperando.)"}]}],turnComplete:true}}));s.waitSince=Date.now();s.nudged=false;}catch{}}
function watchdog(s){pushOn(s);if(!s.waitSince||!s.ready||s.reconnecting||s.sources.size)return;const w=Date.now()-s.waitSince;
  if(w>6000&&!s.nudged){s.nudged=true;try{s.socket.send(JSON.stringify({realtimeInput:{audioStreamEnd:true}}));}catch{}}
  else if(w>16000){s.waitSince=0;s.stuck=true;safeState(s,"Samira no responde: reconectando…");if(!s.handle){const lines=s.transcript.map(x=>`${x.who}: ${x.text}`);s.prompt=`${s.basePrompt}\n\nLa clase ya ha empezado y se ha cortado por un problema técnico. Últimas frases:\n${lines.slice(-10).join("\n")}`;}try{s.socket.close(4000,"sin respuesta");}catch{}}}
// «Muchas gracias, la clase ha terminado»: se deja que Samira conteste (o 8 s si no dice nada) y se cierra.
function closeByPhrase(s){if(!s.phraseAt||s.finishing)return;const now=Date.now(),answered=(s.lastAudio||0)>=s.phraseAt;if(answered?now-s.lastAudio>1500&&!s.sources.size:now-s.phraseAt>8000)finishAfterAudio(s);}
function tick(s){try{if(!s.active)return;closeByPhrase(s);watchdog(s);const elapsed=(Date.now()-s.started)/60000,left=s.cfg.minutes-elapsed;if(left<=2&&!s.warned&&(!s.sources.size||s.next<=s.playCtx.currentTime)){s.warned=true;s.farewell=true;liveSend("(aviso del reloj: quedan 2 minutos. Termina lo que estáis haciendo y pregúntale en una frase si seguís un rato más o lo dejáis; si quiere dejarlo, haz la despedida)");}
  // Pasada la hora solo sigue si el alumno sigue hablando: 4 minutos callado (o media hora de más) y se cierra para no gastar cuota.
  if(left<-3){const spoke=Math.max(s.lastStudent||0,s.started+s.cfg.minutes*60000);if(Date.now()-spoke>4*60000||left<-30)s.cfg.onFinish?s.cfg.onFinish():void stopLiveClass();}}catch(e){safeState(s,`Error de temporizador: ${e.message}`);}}
// La conversación se guarda mientras ocurre: si la ventana se cierra sin «Terminar», se procesa al volver a abrir.
function keepPending(s){if(!s.recovered&&s.transcript.length>=2)void save("clase-pendiente",{unitId:s.unitId,started:s.started,ended:Date.now(),minutes:s.cfg.minutes,transcript:s.transcript});}
// Diario entre clases: qué se habló y qué contó el alumno, para que Samira lo retome cuando encaje.
async function rememberClass(s,raw){const get=k=>(raw.match(new RegExp(`##\\s*${k}\\s*:\\s*(.*)`,"i"))?.[1]||"").trim();const resumen=get("RESUMEN"),personal=get("PERSONAL").split(";").map(x=>x.trim()).filter(x=>x&&!/^(vac[ií]o|nada|ninguno)\.?$/i.test(x));if(!resumen&&!personal.length)return;const mem=await load("memoria",{clases:[]});mem.clases=[...(mem.clases||[]),{fecha:new Date(s.started).toISOString().slice(0,10),unidad:s.unitId,resumen,personal,errores:s.errItems.map(e=>`${e.frase} → ${e.corr}`).slice(0,5)}].slice(-20);await save("memoria",mem);}
async function memoryBlock(){const mem=await load("memoria",{clases:[]}),past=(mem.clases||[]).slice(-5),errs=((await load("errores",{items:[]})).items||[]).slice().sort((a,b)=>(b.n||1)-(a.n||1)||String(b.fecha).localeCompare(String(a.fecha))).slice(0,8);const facts=[...new Set((mem.clases||[]).flatMap(c=>(c.personal||[]).map(x=>`${x} (dicho el ${c.fecha})`)))].slice(-12);if(!past.length&&!facts.length&&!errs.length)return "";return `\n\nMEMORIA DE OTROS DÍAS (contexto, no un guion)
Úsala solo cuando encaje de forma natural, como haría un profesor que se acuerda de su alumno: en la charla del saludo puedes preguntarle por algo que te contó; si repite un error que ya tuvo, díselo en corto («esto ya te pasó el otro día»); si sale algo que ya visteis, conéctalo. No la recites, no la repases al empezar y no la menciones si no viene a cuento.
${past.length?`Clases anteriores:\n${past.map(c=>`- ${c.fecha} (${c.unidad}): ${c.resumen}`).join("\n")}\n`:""}${facts.length?`Cosas que te ha contado: ${facts.join("; ")}\n`:""}${errs.length?`Errores que se repiten (veces): ${errs.map(e=>`${e.frase} → ${e.corr} [${e.cat}, ${e.n||1}]`).join("; ")}`:""}`;}
async function clearPending(started){const p=await load("clase-pendiente",null);if(p&&p.started===started)await save("clase-pendiente",null);}
export async function recoverPendingClass(){const p=await load("clase-pendiente",null);if(!p?.transcript?.length||!p.started)return null;const noop=()=>{};let result=null;const s={recovered:true,activeMs:p.activeMs,unitId:p.unitId,started:p.started,ended:p.ended,transcript:p.transcript,newItems:[],errItems:[],studentLine:null,teacherLine:null,cfg:{minutes:p.minutes||18,onState:noop,onNew:noop,onErr:noop,onLineUpdate:noop,onEnd:r=>{result=r;}}};await postProcess(s);return result||{};}
// En el móvil no hay Claude: la clase se guarda tal cual y la analiza el PC (recoverPhoneClasses), con la ventana abierta o desde el segundo plano.
async function keepForPc(s){const q=await load("clases-movil",{items:[],hechas:[]});q.items=[...(q.items||[]).filter(x=>x.started!==s.started),{unitId:s.unitId,started:s.started,ended:s.ended||Date.now(),minutes:s.cfg.minutes,activeMs:s.act0!=null&&globalThis.caActiveClock?globalThis.caActiveClock()-s.act0:null,transcript:s.transcript}];q.hechas=(q.hechas||[]).slice(-50);await save("clases-movil",q);await clearPending(s.started);safeState(s,"Clase guardada · Claude la revisará al abrir la app en el PC");s.cfg.onEnd({nota:null,nuevos:[],errores:[],movil:true});}
export async function recoverPhoneClasses(){const q=await load("clases-movil",null);const todo=(q?.items||[]).filter(x=>x?.started&&x.transcript?.length&&!(q.hechas||[]).includes(x.started));let n=0,nuevos=0;for(const it of todo){await save("clase-pendiente",{unitId:it.unitId,started:it.started,ended:it.ended,minutes:it.minutes,activeMs:it.activeMs,transcript:it.transcript});const r=await recoverPendingClass();n++;nuevos+=r?.nuevos?.length||0;const cur=await load("clases-movil",{items:[],hechas:[]});cur.items=(cur.items||[]).filter(x=>x.started!==it.started);cur.hechas=[...(cur.hechas||[]),it.started].slice(-50);await save("clases-movil",cur);}return n?{n,nuevos}:null;}
async function postProcess(s){if(caps.movil&&!s.recovered)return keepForPc(s);safeState(s,"Clase terminada · guardando lo aprendido…");closeLine(s,"studentLine");closeLine(s,"teacherLine");let parsed={nuevos:[],errores:[],nota:null},raw="";try{const prompt=`Analiza esta clase de árabe. Devuelve SOLO líneas con este formato:\n## NUEVO: ar|tr|es; ... (palabras o frases árabes vocalizadas realmente enseñadas)\n## ERR: categoria|lo_que_dijo|correccion (categorías: genero concordancia articulo orden vocabulario pronunciacion conjugacion otro)\n## NOTA: 1-5\n## RESUMEN: una o dos frases de qué se trabajó y cómo fue (en español)\n## PERSONAL: dato; dato (cosas que el alumno contó de sí mismo y que sirvan para charlar otro día: trabajo, familia, aficiones, planes próximos; nada de estados de un momento; vacío si nada)\nNo incluyas nada más.\nTranscripción:\n${s.transcript.map(x=>`${x.who}: ${x.text}`).join("\n")}`;const answer=await askSample(prompt,{modelTier:"default"});raw=typeof answer==="string"?answer:answer?.text||"";parsed=parseTutor(raw);}catch{}
  try{const cardsData=await load("srs",{cards:[]}),allCards=cardsData.cards||[],errorsData=await load("errores",{items:[]});errorsData.items||=[];await applyExtras(parsed,{unitId:s.unitId,allCards,cardsData,errorsData,newItems:s.newItems,errItems:s.errItems,cfg:s.cfg});}catch(e){safeState(s,`No se pudieron guardar los extras: ${e.message}`);}
  try{await recordClass({activeMs:s.act0!=null&&globalThis.caActiveClock?globalThis.caActiveClock()-s.act0:(s.activeMs??null),unitId:s.unitId,started:s.started,ended:s.ended,minutes:s.cfg.minutes,transcript:s.transcript,newItems:s.newItems,errItems:s.errItems,note:parsed.nota,cfg:s.cfg,prog:await load("progreso",{})});}catch(e){safeState(s,`No se pudo guardar el cierre: ${e.message}`);}
  try{await rememberClass(s,raw);}catch{}
  try{await clearPending(s.started);}catch{}
}
export async function stopLiveClass(opts={}){const s=live;if(!s||s.ending)return;s.ending=true;if(s.onLocal){try{sensor.off("stt",s.onLocal);}catch{}s.onLocal=null;}s.active=false;s.ready=false;s.closing=true;clearInterval(s.timer);try{stopPlayback(s);}catch{}try{s.socket?.close(1000,"fin de clase");}catch{}try{s.stream?.getTracks().forEach(t=>t.stop());s.worklet?.disconnect();}catch{}try{await s.micCtx?.close();}catch{}try{await s.playCtx?.close();}catch{}closeLine(s,"studentLine");closeLine(s,"teacherLine");if(opts.discard)await clearPending(s.started);else if(s.transcript.filter(x=>x.who==="yo").length<3){await clearPending(s.started);s.cfg.onEnd({nota:null,nuevos:[],errores:[],corta:true});}else await postProcess(s);if(live===s)live=null;} // con menos de 3 intervenciones no hay clase que puntuar ni recordar // discard: reiniciar la clase sin guardarla
