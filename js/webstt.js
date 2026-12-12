export function webSttAvailable() { return typeof window !== "undefined" && !!(window.SpeechRecognition || window.webkitSpeechRecognition); }

// Solo tiene el micrófono abierto mientras alguien escucha (want). Antes estaba siempre encendido con el micrófono predeterminado
// de Windows: con cascos Bluetooth eso los deja en modo manos libres (voz de teléfono) y da un golpe seco en cada reinicio.
const LINGER = 8000;
export function startWebStt(emit, getLang, getMicId = async () => null) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const rec = new Recognition();
  rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 1;
  let stopped = false, fatal = false, started = false, networkRetries = 0, retryDelay = 150, segStart = 0, restartTimer = null, wanted = false, running = false, starting = false, idleTimer = null, stream = null, gotText = false, empties = 0;
  const release = () => { stream?.getTracks().forEach(t => t.stop()); stream = null; };
  const langCode = () => getLang() === "es" ? "es-ES" : "ar-SA";
  const setRecLang = () => { rec.lang = langCode(); };
  setRecLang();
  rec.onstart = () => { started = true; };
  setTimeout(() => emit("stt_ready", { t: "stt_ready", dev: "edge", model: "edge", load: 0, vad: true }), 0);
  rec.onresult = e => {
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const result = e.results[i], text = result[0].transcript.trim(), lang = rec.lang.startsWith("es") ? "es" : "ar";
      // En algunos PC Edge oye la frase pero devuelve el texto vacío: se avisa para pasar al reconocimiento local.
      if (text) gotText = true; else if (result.isFinal && !gotText && ++empties >= 2) { empties = 0; emit("stt_empty", { t: "stt_empty" }); return; }
      if (result.isFinal) { const now = Date.now(); emit("stt", { t: "stt", final: true, text, lang, ms: now - (segStart || now), dur: 0, engine: "edge" }); segStart = 0; networkRetries = 0; }
      else { if (!segStart) segStart = Date.now(); emit("stt", { t: "stt", final: false, text, lang, engine: "edge" }); }
    }
  };
  rec.onerror = e => {
    if (e.error === "no-speech" || e.error === "aborted") return;
    if (e.error === "network" && networkRetries < 3) { networkRetries++; retryDelay = 1000; return; }
    if (["not-allowed", "service-not-allowed", "network"].includes(e.error)) { fatal = true; emit("err", { t: "err", where: "edge-stt", msg: e.error }); }
  };
  const begin = async () => {
    if (stopped || fatal || !wanted || running || starting) return;
    starting = true;
    try {
      setRecLang();
      if (!(stream && stream.getAudioTracks()[0]?.readyState === "live")) {
        release(); const id = await getMicId();
        if (id) { try { stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: id }, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); } catch { stream = null; } }
      }
      if (stopped || !wanted) return release();
      if (stream) rec.start(stream.getAudioTracks()[0]); else { release(); rec.start(); }
      running = true;
    } catch { if (!stopped && wanted) { clearTimeout(restartTimer); restartTimer = setTimeout(begin, 400); } }
    finally { starting = false; }
  };
  rec.onend = () => {
    running = false;
    if (stopped || fatal || !wanted) return release();
    clearTimeout(restartTimer); const delay = retryDelay; retryDelay = 150; restartTimer = setTimeout(begin, delay);
  };
  return {
    // Se apaga unos segundos después del último turno, para no reabrir el micrófono en cada frase.
    want(on) {
      clearTimeout(idleTimer);
      if (on) { wanted = true; void begin(); }
      else idleTimer = setTimeout(() => { wanted = false; clearTimeout(restartTimer); if (running) { try { rec.abort(); } catch { release(); } } else release(); }, LINGER);
    },
    stop() { stopped = true; wanted = false; clearTimeout(restartTimer); clearTimeout(idleTimer); try { rec.stop(); } catch { /* Already stopped. */ } release(); },
    setLang(lang) { if ((lang === "es" ? "es" : "ar") === (rec.lang.startsWith("es") ? "es" : "ar")) return; rec.lang = lang === "es" ? "es-ES" : "ar-SA"; try { rec.abort(); } catch { /* onend will restart when possible. */ } }
  };
}
