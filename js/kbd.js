const rows = [
  [["º", "ذ"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"], ["5", "5"], ["6", "6"], ["7", "7"], ["8", "8"], ["9", "9"], ["0", "0"], ["'", "-"], ["¡", "="]],
  [["Q", "ض"], ["W", "ص"], ["E", "ث"], ["R", "ق"], ["T", "ف"], ["Y", "غ"], ["U", "ع"], ["I", "ه"], ["O", "خ"], ["P", "ح"], ["`", "ج"], ["+", "د"]],
  [["A", "ش"], ["S", "س"], ["D", "ي"], ["F", "ب"], ["G", "ل"], ["H", "ا"], ["J", "ت"], ["K", "ن"], ["L", "م"], ["Ñ", "ك"], ["´", "ط"]],
  [["Z", "ئ"], ["X", "ء"], ["C", "ؤ"], ["V", "ر"], ["B", "لا"], ["N", "ى"], ["M", "ة"], [",", "و"], [".", "ز"], ["-", "ظ"]]
];
const shifted = [
  [["º", "ّ"], ["1", "!"], ["2", "@"], ["3", "#"], ["4", "$"], ["5", "%"], ["6", "^"], ["7", "&"], ["8", "*"], ["9", ")"], ["0", "("], ["'", "_"], ["¡", "+"]],
  [["Q", "َ"], ["W", "ً"], ["E", "ُ"], ["R", "ٌ"], ["T", "لإ"], ["Y", "إ"], ["U", "‘"], ["I", "÷"], ["O", "×"], ["P", "؛"], ["`", "<"], ["+", ">"]],
  [["A", "ِ"], ["S", "ٍ"], ["D", "]"], ["F", "["], ["G", "لأ"], ["H", "أ"], ["J", "ـ"], ["K", "،"], ["L", "/"], ["Ñ", ":"], ["´", '"']],
  [["Z", "~"], ["X", "ْ"], ["C", "}"], ["V", "{"], ["B", "لآ"], ["N", "آ"], ["M", "’"], [",", ","], [".", "."], ["-", "؟"]]
];
const harakat = new Set(["ّ", "َ", "ً", "ُ", "ٌ", "ِ", "ٍ", "ْ"]);
const show = v => harakat.has(v) ? `◌${v}` : v;
const key = (name, value, insert, cls = "", alt = "") => {
  const b = document.createElement("button"); b.type = "button"; b.className = `k ${cls}`.trim();
  const ar = document.createElement("span"); ar.className = "ar"; ar.textContent = show(value);
  const label = document.createElement("small"); label.textContent = name; b.append(ar, label);
  // Arriba a la derecha, en pequeño: lo que sale con Mayús (o sin ella, si Mayús está activa).
  if (alt && alt !== value) { const sh = document.createElement("i"); sh.className = "k-alt ar"; sh.textContent = show(alt); b.append(sh); }
  b.addEventListener("pointerdown", e => e.preventDefault()); b.addEventListener("click", insert); return b;
};
export function attachArabicKeyboard(field) {
  // Plegado siempre al empezar; se abre solo con el botón ⌨ (details.button, que el llamador puede colocar junto a la caja).
  const details = document.createElement("div"); details.className = "kbd";
  const toggle = document.createElement("button"); toggle.type = "button"; toggle.className = "btn kbd-toggle"; toggle.textContent = "⌨"; toggle.title = "Teclado árabe en pantalla"; toggle.setAttribute("aria-label", "Teclado árabe en pantalla"); toggle.setAttribute("aria-expanded", "false");
  details.append(toggle); details.button = toggle;
  let shiftedOn = false;
  const insert = text => {
    field.focus(); const start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start;
    field.setRangeText(text, start, end, "end"); field.dispatchEvent(new Event("input", { bubbles: true }));
  };
  const keyboard = document.createElement("div"); keyboard.className = "kbd-keys"; keyboard.hidden = true; details.append(keyboard);
  const render = () => {
    keyboard.replaceChildren(); const layout = shiftedOn ? shifted : rows;
    const other = shiftedOn ? rows : shifted; layout.forEach((row, r) => { const line = document.createElement("div"); line.className = "kbd-row"; row.forEach(([name, value], c) => line.append(key(name, value, () => insert(value), "", other[r]?.[c]?.[1]))); keyboard.append(line); });
    const bottom = document.createElement("div"); bottom.className = "kbd-row kbd-bottom";
    const shift = document.createElement("button"); shift.type = "button"; shift.className = `k k-shift${shiftedOn ? " active" : ""}`; shift.textContent = "Mayús";
    shift.addEventListener("pointerdown", e => e.preventDefault()); shift.addEventListener("click", () => { shiftedOn = !shiftedOn; render(); field.focus(); }); bottom.append(shift);
    bottom.append(key("", "Espacio", () => insert(" "), "k-space"), key("", "⌫ Borrar", () => {
      field.focus(); let start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start;
      if (start === end && start > 0) { start--; if (field.value.charCodeAt(start) >= 0xDC00 && field.value.charCodeAt(start) <= 0xDFFF && start > 0) start--; }
      field.setRangeText("", start, end, "end"); field.dispatchEvent(new Event("input", { bubbles: true }));
    }), key("", "Limpiar", () => { field.focus(); field.setRangeText("", 0, field.value.length, "end"); field.dispatchEvent(new Event("input", { bubbles: true })); })); keyboard.append(bottom);
  };
  render();
  toggle.addEventListener("pointerdown", e => e.preventDefault());
  details.setOpen = open => { keyboard.hidden = !open; toggle.setAttribute("aria-expanded", String(open)); toggle.classList.toggle("active", open); if (open && field.dir !== "rtl") field.dir = "auto"; };
  details.isOpen = () => !keyboard.hidden;
  toggle.addEventListener("click", () => { details.setOpen(keyboard.hidden); field.focus(); });
  return details;
}
