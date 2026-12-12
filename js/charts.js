// Gráficos SVG de la app: un solo verde para series únicas y una rampa verde (oscuro→claro) para estados ordenados.
// Todos llevan tooltip al pasar el ratón y aria-label con el resumen.
const NS = "http://www.w3.org/2000/svg";
const svgEl = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); if (parent) parent.append(n); return n; };
const el = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = text; if (cls) n.className = cls; return n; };
export const SERIES = "#5fa47e";
export const RAMP = ["#3d6e52", "#5fa47e", "#a7d9bb"];   // validada sobre #161816 (monótona, 1 tono, contraste ≥3:1)
const SURFACE = "var(--surf)";

function tooltip(box) {
  const t = el("div", null, "ch-tip"); t.hidden = true; t.setAttribute("role", "status"); box.append(t);
  return {
    show(rows, x, y) { t.replaceChildren(...rows.map(([k, v]) => { const r = el("div"); r.append(el("span", k), el("b", v)); return r; })); t.hidden = false; const w = box.clientWidth || 300; t.style.left = `${Math.min(Math.max(x, 70), w - 70)}px`; t.style.top = `${y}px`; },
    hide() { t.hidden = true; }
  };
}
const nice = max => { if (max <= 5) return 5; const p = 10 ** Math.floor(Math.log10(max)), m = max / p; return (m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };

// points: [{label, value}] (value null = sin dato). opts: {width, height, unit, max, line (solo línea con marcadores), title}
export function areaChart(points, { width = 600, height = 150, unit = "", max = null, line = false, title = "" } = {}) {
  const box = el("div", null, "chart"), tip = tooltip(box);
  const pad = { l: 30, r: 10, t: 10, b: 20 }, W = width - pad.l - pad.r, H = height - pad.t - pad.b;
  const vals = points.map(p => p.value).filter(v => v != null), top = max ?? nice(Math.max(1, ...vals));
  const x = i => pad.l + (points.length < 2 ? W / 2 : i * W / (points.length - 1)), y = v => pad.t + H - v / top * H;
  const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${title}: ${vals.length ? `${vals.reduce((a, b) => a + b, 0)} ${unit} en total, máximo ${Math.max(...vals)} ${unit}` : "sin datos"}` }); box.append(svg);
  for (const f of [0, .5, 1]) { svgEl("line", { x1: pad.l, x2: width - pad.r, y1: y(top * f), y2: y(top * f), class: f ? "ch-grid" : "ch-base" }, svg); svgEl("text", { x: pad.l - 6, y: y(top * f) + 3, class: "ch-ax", "text-anchor": "end" }, svg).textContent = Math.round(top * f); }
  const idx = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  idx.forEach(i => { if (points[i]) svgEl("text", { x: x(i), y: height - 5, class: "ch-ax", "text-anchor": i === 0 ? "start" : i === points.length - 1 ? "end" : "middle" }, svg).textContent = points[i].label; });
  const known = points.map((p, i) => [i, p.value]).filter(([, v]) => v != null);
  if (known.length) {
    const d = known.map(([i, v], k) => `${k ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
    if (!line) { const gid = `g${Math.random().toString(36).slice(2, 8)}`; const grad = svgEl("linearGradient", { id: gid, x1: 0, x2: 0, y1: 0, y2: 1 }, svgEl("defs", {}, svg)); svgEl("stop", { offset: 0, "stop-color": SERIES, "stop-opacity": .38 }, grad); svgEl("stop", { offset: 1, "stop-color": SERIES, "stop-opacity": .02 }, grad);
      svgEl("path", { d: `${d}L${x(known.at(-1)[0])},${y(0)}L${x(known[0][0])},${y(0)}Z`, fill: `url(#${gid})` }, svg); }
    svgEl("path", { d, fill: "none", stroke: SERIES, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
    const marks = line ? known : [known.at(-1)];
    marks.forEach(([i, v]) => svgEl("circle", { cx: x(i), cy: y(v), r: 4, fill: SERIES, stroke: SURFACE, "stroke-width": 2 }, svg));
  }
  const cross = svgEl("line", { y1: pad.t, y2: pad.t + H, class: "ch-cross", visibility: "hidden" }, svg), dot = svgEl("circle", { r: 4.5, fill: SERIES, stroke: SURFACE, "stroke-width": 2, visibility: "hidden" }, svg);
  const hit = svgEl("rect", { x: pad.l, y: 0, width: W, height, fill: "transparent" }, svg);
  const move = e => { const r = svg.getBoundingClientRect(), px = (e.clientX - r.left) / r.width * width; const i = Math.max(0, Math.min(points.length - 1, Math.round((px - pad.l) / (W / Math.max(1, points.length - 1))))); const p = points[i]; cross.setAttribute("x1", x(i)); cross.setAttribute("x2", x(i)); cross.setAttribute("visibility", "visible");
    if (p.value != null) { dot.setAttribute("cx", x(i)); dot.setAttribute("cy", y(p.value)); dot.setAttribute("visibility", "visible"); } else dot.setAttribute("visibility", "hidden");
    tip.show([[p.label, p.value == null ? "sin datos" : `${p.value} ${unit}`.trim()], ...(p.extra || [])], x(i) / width * r.width, y(p.value ?? 0) / height * r.height - 10); };
  hit.addEventListener("pointermove", move); hit.addEventListener("pointerleave", () => { tip.hide(); cross.setAttribute("visibility", "hidden"); dot.setAttribute("visibility", "hidden"); });
  return box;
}

// Rosco de partes de un todo con leyenda a la derecha. parts: [{label, value, color}]
export function donut(parts, { size = 120, thick = 14, center = "", sub = "", title = "" } = {}) {
  const box = el("div", null, "chart donut"), tip = tooltip(box), total = parts.reduce((a, p) => a + p.value, 0);
  const r = (size - thick) / 2, c = size / 2, L = 2 * Math.PI * r, gap = total && parts.filter(p => p.value).length > 1 ? 2.5 : 0;
  const svg = svgEl("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: "img", "aria-label": `${title}: ${parts.map(p => `${p.label} ${p.value}`).join(", ")}` });
  svgEl("circle", { cx: c, cy: c, r, fill: "none", stroke: "var(--line)", "stroke-width": thick }, svg);
  let acc = 0; parts.forEach(p => { if (!p.value) return; const len = p.value / total * L; const arc = svgEl("circle", { cx: c, cy: c, r, fill: "none", stroke: p.color, "stroke-width": thick, "stroke-dasharray": `${Math.max(0, len - gap)} ${L}`, "stroke-dashoffset": -acc, transform: `rotate(-90 ${c} ${c})`, class: "ch-seg" }, svg); acc += len;
    arc.addEventListener("pointermove", e => { const b = box.getBoundingClientRect(); tip.show([[p.label, `${p.value} · ${Math.round(p.value / total * 100)}%`]], e.clientX - b.left, e.clientY - b.top - 12); }); arc.addEventListener("pointerleave", () => tip.hide()); });
  svgEl("text", { x: c, y: c + (sub ? 1 : 6), "text-anchor": "middle", class: "ch-big" }, svg).textContent = center;
  if (sub) svgEl("text", { x: c, y: c + 16, "text-anchor": "middle", class: "ch-ax" }, svg).textContent = sub;
  const legend = el("ul", null, "ch-legend"); parts.forEach(p => { const li = el("li"); const sw = el("i"); sw.style.background = p.color; li.append(sw, el("span", p.label), el("b", String(p.value))); legend.append(li); });
  box.append(svg, legend); return box;
}

// Anillo de objetivo: valor sobre meta.
export function ring(value, goal, { size = 96, thick = 9, label = "", sub = "" } = {}) {
  const box = el("div", null, "chart ring"), r = (size - thick) / 2, c = size / 2, L = 2 * Math.PI * r, f = Math.max(0, Math.min(1, goal ? value / goal : 0));
  const svg = svgEl("svg", { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: "img", "aria-label": `${label}: ${value} de ${goal}` });
  svgEl("circle", { cx: c, cy: c, r, fill: "none", stroke: "var(--line)", "stroke-width": thick }, svg);
  if (f) svgEl("circle", { cx: c, cy: c, r, fill: "none", stroke: SERIES, "stroke-width": thick, "stroke-linecap": "round", "stroke-dasharray": `${f * L} ${L}`, transform: `rotate(-90 ${c} ${c})` }, svg);
  svgEl("text", { x: c, y: c + 6, "text-anchor": "middle", class: "ch-big" }, svg).textContent = `${value}/${goal}`;
  box.append(svg, el("b", label), el("small", sub, "muted")); box.title = `${label}: ${value} de ${goal}${sub ? ` · ${sub}` : ""}`; return box;
}

// Barras horizontales apiladas (una por fila) con la rampa. rows: [{label, parts:[n...], note}], names: nombres de las partes
export function stackBars(rows, names, { colors = RAMP } = {}) {
  const box = el("div", null, "chart stack"), tip = tooltip(box), maxT = Math.max(1, ...rows.map(r => r.parts.reduce((a, b) => a + b, 0)));
  const legend = el("ul", null, "ch-legend row-legend"); names.forEach((n, i) => { const li = el("li"); const sw = el("i"); sw.style.background = colors[i]; li.append(sw, el("span", n)); legend.append(li); }); box.append(legend);
  rows.forEach(r => { const row = el("div", null, "st-row"), total = r.parts.reduce((a, b) => a + b, 0); row.append(el("span", r.label, "st-label")); const track = el("div", null, "st-track"); track.style.width = `${Math.max(4, total / maxT * 100)}%`;
    r.parts.forEach((v, i) => { if (!v) return; const seg = el("i"); seg.style.flex = String(v); seg.style.background = colors[i]; seg.addEventListener("pointermove", e => { const b = box.getBoundingClientRect(); tip.show([[r.label, ""], [names[i], `${v} de ${total}`]], e.clientX - b.left, e.clientY - b.top - 12); }); seg.addEventListener("pointerleave", () => tip.hide()); track.append(seg); });
    const bar = el("div", null, "st-bar"); bar.append(track); row.append(bar, el("span", r.note ?? String(total), "st-note")); box.append(row); });
  return box;
}

// Barras horizontales de una sola serie (p. ej. errores por tipo).
export function hbars(rows, { unit = "" } = {}) {
  const box = el("div", null, "chart stack"), tip = tooltip(box), max = Math.max(1, ...rows.map(r => r.value));
  rows.forEach(r => { const row = el("div", null, "st-row"); row.append(el("span", r.label, "st-label")); const track = el("div", null, "st-track"); track.style.width = `${Math.max(3, r.value / max * 100)}%`; const seg = el("i"); seg.style.flex = "1"; seg.style.background = SERIES; track.append(seg);
    track.addEventListener("pointermove", e => { const b = box.getBoundingClientRect(); tip.show([[r.label, `${r.value} ${unit}`.trim()]], e.clientX - b.left, e.clientY - b.top - 12); }); track.addEventListener("pointerleave", () => tip.hide());
    const bar = el("div", null, "st-bar"); bar.append(track); row.append(bar, el("span", String(r.value), "st-note")); box.append(row); });
  return box;
}

// Tabla con los datos del gráfico (accesibilidad), plegada.
export function dataTable(head, rows) { const d = el("details", null, "ch-table"); d.append(el("summary", "Ver datos")); const t = el("table"), tr = el("tr"); head.forEach(h => tr.append(el("th", h))); t.append(tr); rows.forEach(r => { const x = el("tr"); r.forEach(v => x.append(el("td", String(v)))); t.append(x); }); d.append(t); return d; }
