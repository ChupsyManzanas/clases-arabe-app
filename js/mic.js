// Micrófono para hablar. Por defecto, el predeterminado de Windows (con cascos, el de los propios cascos): null.
// Con el ajuste «portatil» se evita el de los cascos Bluetooth, que al abrirse los pasa a modo llamada y suenan a teléfono.
export async function pickMicId(sensor, pref = sensor.btPref) {
  if (pref !== "portatil") return null;
  try {
    for (let i = 0; i < 12 && !sensor.mic; i++) await new Promise(r => setTimeout(r, 250)); // el sensor dice qué micrófonos son Bluetooth
    const norm = t => String(t || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === "audioinput" && d.label), list = inputs.filter(d => !["default", "communications"].includes(d.deviceId));
    const bt = (sensor.btNames || []).map(norm).filter(Boolean);
    const isBt = d => /bluetooth|hands-?free|manos libres/i.test(d.label) || bt.some(b => norm(d.label).includes(b));
    const want = sensor.micBt ? "" : norm(sensor.mic);
    const same = want && list.find(d => norm(d.label).startsWith(want) && !isBt(d));
    if (same) return same.deviceId;
    const byDefault = inputs.find(d => d.deviceId === "default");
    if (byDefault && !isBt(byDefault) && !sensor.micBt) return null;   // el predeterminado de Windows vale: se usa tal cual
    const safe = list.find(d => !isBt(d));
    return safe?.deviceId || null;
  } catch { return null; }
}
