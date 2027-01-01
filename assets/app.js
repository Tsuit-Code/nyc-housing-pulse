"use strict";
// Draws the dashboard from data/housing.json (made by pipeline/build_data.py). No libraries.

const CITY = "New York City";
const BOROS = ["Manhattan", "Brooklyn", "Queens", "Bronx", "Staten Island"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const n0 = v => v == null ? "–" : Math.round(v).toLocaleString("en-US");
const usd = v => v == null ? "–" : "$" + n0(v);
const usdShort = v => v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e4 ? `$${Math.round(v / 1e3)}K` : usd(v);
const signed = v => v == null ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const mLabel = m => `${MON[+m.slice(5) - 1]} ${m.slice(0, 4)}`;
const addMonths = (m, k) => { const i = +m.slice(0, 4) * 12 + +m.slice(5) - 1 + k; return `${Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}`; };

const PLACE_IN = { [CITY]: "New York City", Bronx: "the Bronx" };
const inPlace = p => PLACE_IN[p] || p;

let D, GEO;
const state = { place: CITY, mode: "homes", zip: null, sort: "homes", dir: -1, find: "" };

// ------------------------------------------------------------ tooltip
const tip = $("tip");
function showTip(html, x, y) {
  tip.innerHTML = html;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(6, Math.min(x + 14, innerWidth - w - 6)) + "px";
  tip.style.top = (y + h + 20 > innerHeight ? y - h - 12 : y + 14) + "px";
}
const hideTip = () => { tip.hidden = true; };
addEventListener("scroll", hideTip, { passive: true });

// ------------------------------------------------------------ chart helpers
function niceTicks(lo, hi, count = 4) {
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find(s => s * mag >= raw) * mag;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v < hi + step * .999; v += step) out.push(v);
  return out;
}
const width = el => Math.max(280, el.clientWidth);
const table = (head, rows) => `<table><thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ""}>${esc(h)}</th>`).join("")}</tr></thead>` +
  `<tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ""}>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

// Column with a rounded top and a square foot.
function column(x, y, w, h, fill, extra = "") {
  const r = Math.min(4, w / 2, h);
  return `<path d="M${x},${y + h}V${y + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${y + h}z" fill="${fill}" ${extra}/>`;
}

function columns(el, items, { fmt = n0, marks = [], label }) {
  const W = width(el), H = 230, L = 44, R = 6, T = marks.length ? 34 : 14, B = 26;
  const ticks = niceTicks(0, Math.max(...items.map(d => d.v))), max = ticks.at(-1);
  const y = v => T + (H - T - B) * (1 - v / max), slot = (W - L - R) / items.length, bw = Math.min(24, slot - 2);
  let s = ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--${t ? "grid" : "axis"})"/>` +
    `<text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${max >= 10000 ? (t ? t / 1000 + "K" : 0) : n0(t)}</text>`).join("");
  marks.forEach(m => {
    const i = items.findIndex(d => d.key === m.at);
    if (i < 0) return;
    const x = L + slot * (i + m.frac);
    s += `<line x1="${x}" x2="${x}" y1="${T - 12}" y2="${H - B}" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="6 4"/>` +
      `<text x="${x + 5}" y="${T - 14}">${esc(W < 400 ? m.short : m.text)}</text>`;
  });
  items.forEach((d, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    s += column(x, y(d.v), bw, H - B - y(d.v), "var(--s1)");
    if (d.key.endsWith("Q1")) s += `<text x="${x}" y="${H - 8}">${d.key.slice(0, 4)}</text>`;
    s += `<rect data-i="${i}" x="${L + slot * i}" y="${T}" width="${slot}" height="${H - T - B}" fill="transparent"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${s}</svg>`;
  el.onpointermove = e => {
    const d = items[e.target.dataset?.i];
    d ? showTip(`<b>${d.key}</b>${fmt(d.v)}`, e.clientX, e.clientY) : hideTip();
  };
  el.onpointerleave = hideTip;
}

// Lines sharing one axis. `focus` is drawn in color; the rest are gray context, named at their ends.
function lines(el, series, { focus, fmt, label, names = true, H = 300 }) {
  const W = width(el), L = 54, R = names ? (W < 480 ? 96 : 118) : 14, T = 12, B = 26;
  const months = Object.keys(series.find(s => s.name === focus).data).sort();
  const all = series.flatMap(s => months.map(m => s.data[m]).filter(v => v != null));
  const ticks = niceTicks(Math.min(...all), Math.max(...all)), lo = ticks[0], hi = ticks.at(-1);
  const x = i => L + (W - L - R) * i / (months.length - 1), y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  let s = ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)"/>` +
    `<text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${fmt(t)}</text>`).join("");
  months.forEach((m, i) => { if (m.endsWith("-01")) s += `<text x="${x(i)}" y="${H - 8}" text-anchor="${i ? "middle" : "start"}">${W < 480 ? "’" + m.slice(2, 4) : m.slice(0, 4)}</text>`; });
  const order = [...series].sort((a, b) => (a.name === focus) - (b.name === focus));
  for (const r of order) {
    const on = r.name === focus;
    const pts = months.map((m, i) => r.data[m] == null ? null : `${x(i).toFixed(1)},${y(r.data[m]).toFixed(1)}`).filter(Boolean);
    s += `<polyline points="${pts.join(" ")}" fill="none" stroke="var(--${on ? "s1" : "mute"})" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
    if (on) s += `<circle cx="${x(months.length - 1)}" cy="${y(r.data[months.at(-1)])}" r="5" fill="var(--s1)" stroke="var(--surface)" stroke-width="2"/>`;
  }
  if (names) {   // spread end labels so close lines stay readable
    const ends = series.map(r => ({ r, y0: y(r.data[months.at(-1)]) })).sort((a, b) => a.y0 - b.y0);
    ends.forEach((e, i) => { e.y = i ? Math.max(e.y0, ends[i - 1].y + 16) : e.y0; });
    for (let i = ends.length - 1, floor = H - B; i >= 0; i--) { ends[i].y = Math.min(ends[i].y, floor); floor = ends[i].y - 16; }
    for (const e of ends) {
      if (Math.abs(e.y - e.y0) > 3) s += `<line x1="${W - R + 7}" x2="${W - R + 13}" y1="${e.y0}" y2="${e.y}" stroke="var(--axis)"/>`;
      s += `<text x="${W - R + 15}" y="${e.y + 4}" class="${e.r.name === focus ? "strong" : ""}">${esc(e.r.name === CITY ? "Citywide" : e.r.name)}</text>`;
    }
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">${s}<line class="hair" y1="${T}" y2="${H - B}" stroke="var(--ink2)" visibility="hidden"/></svg>`;
  const hair = el.querySelector(".hair");
  el.onpointermove = e => {
    const px = (e.clientX - el.getBoundingClientRect().left) * W / el.clientWidth;
    const i = Math.max(0, Math.min(months.length - 1, Math.round((px - L) / (W - L - R) * (months.length - 1)))), m = months[i];
    hair.setAttribute("x1", x(i)); hair.setAttribute("x2", x(i)); hair.setAttribute("visibility", "visible");
    const rows = series.filter(r => r.data[m] != null).sort((a, b) => b.data[m] - a.data[m])
      .map(r => r.name === focus && names ? `<strong>${esc(r.name)} ${fmt(r.data[m])}</strong>` : names ? `${esc(r.name)} ${fmt(r.data[m])}` : fmt(r.data[m]));
    showTip(`<b>${mLabel(m)}</b>${rows.join("<br>")}`, e.clientX, e.clientY);
  };
  el.onpointerleave = () => { hideTip(); hair.setAttribute("visibility", "hidden"); };
}

// ------------------------------------------------------------ sections
function drawTiles() {
  const p = D.places[state.place], t = D.through;
  const tile = (k, v, change, period) => `<div class="tile"><div class="k">${k}</div><div class="v">${v}</div>` +
    `<div class="d">${change > 0 ? "▲" : change < 0 ? "▼" : ""} ${signed(change)} from a year earlier</div><div class="p">${period}</div></div>`;
  $("tiles").innerHTML =
    tile("Typical asking rent", usd(p.rent.now), p.rent.change, mLabel(t.rent)) +
    tile("Homes proposed", n0(p.homes.now), p.homes.change, `12 months to ${mLabel(t.dob)}`) +
    tile("Building permits", n0(p.permits.now), p.permits.change, `12 months to ${mLabel(t.dob)}`) +
    tile("Median sale price", usdShort(p.sales.now), p.sales.change, `12 months to ${mLabel(t.sales)}`);
}

function drawBands() {
  const el = $("bands"), rows = D.sizeBands, W = width(el), H = 250, L = 40, R = 6, T = 22, B = 28;
  const now = rows.at(-1), low = rows.reduce((a, r) => r.b90_99 < a.b90_99 ? r : a);
  const yr = r => r.end.endsWith("-12") ? r.end.slice(0, 4) : `Year to ${mLabel(r.end)}`;
  $("bands-sub").textContent = `Citywide, ${now.b90_99} buildings with 90 to 99 homes were proposed in the 12 months to ${mLabel(now.end)}, up from ${low.b90_99} in ` +
    `${low.end.endsWith("-12") ? low.end.slice(0, 4) : "the year to " + mLabel(low.end)}. Only ${now.b100_109} had 100 to 109.`;
  const keys = [["b90_99", "90 to 99 homes", "--s1"], ["b100_109", "100 to 109 homes", "--s2"]];
  $("bands-legend").innerHTML = keys.map(k => `<span><i style="background:var(${k[2]})"></i>${k[1]}</span>`).join("");
  const ticks = niceTicks(0, now.b90_99), y = v => T + (H - T - B) * (1 - v / ticks.at(-1)), slot = (W - L - R) / rows.length;
  let s = ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--${t ? "grid" : "axis"})"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("");
  rows.forEach((r, i) => {
    const mid = L + slot * (i + .5);
    keys.forEach(([k, , c], j) => {
      const x = mid + (j ? 1 : -25);
      s += column(x, y(r[k]), 24, H - B - y(r[k]), `var(${c})`) + `<text class="strong" x="${x + 12}" y="${y(r[k]) - 6}" text-anchor="middle">${r[k]}</text>`;
    });
    s += `<text x="${mid}" y="${H - 8}" text-anchor="middle">${W < 520 ? r.end.slice(0, 4) : yr(r)}</text><rect data-i="${i}" x="${mid - slot / 2}" y="${T}" width="${slot}" height="${H - T - B}" fill="transparent"/>`;
  });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Buildings proposed per year with 90 to 99 homes and with 100 to 109 homes">${s}</svg>`;
  el.onpointermove = e => { const r = rows[e.target.dataset?.i]; r ? showTip(`<b>${yr(r)}</b>90–99 homes: ${r.b90_99}<br>100–109 homes: ${r.b100_109}<br><span class="muted">100 or more: ${r.b100_plus}</span>`, e.clientX, e.clientY) : hideTip(); };
  el.onpointerleave = hideTip;
  $("bands-table").innerHTML = table(["12 months to", "80–89 homes", "90–99 homes", "100–109 homes", "100 or more"], rows.map(r => [mLabel(r.end), r.b80_89, r.b90_99, r.b100_109, r.b100_plus]));
}

const verb = c => c == null ? "changed" : Math.abs(c) < 1 ? "barely moved" : c > 0 ? `rose ${Math.abs(c).toFixed(1)}%` : `fell ${Math.abs(c).toFixed(1)}%`;

function drawPlace() {
  const name = state.place, p = D.places[name], where = inPlace(name);
  const series = [CITY, ...BOROS].map(b => ({ name: b, data: D.places[b].rent.monthly }));
  $("rent-title").textContent = `Rents in ${where} ${verb(p.rent.change)} over the past year`;
  lines($("rent"), series, { focus: name, fmt: usd, label: `Typical asking rent by borough, monthly. ${name} is highlighted.` });
  const months = Object.keys(p.rent.monthly).sort().reverse();
  $("rent-table").innerHTML = table(["Month", "Citywide", ...BOROS], months.map(m => [mLabel(m), ...series.map(s => usd(s.data[m]))]));

  const q = r => r.quarterly.map(d => ({ key: d.q, v: d.v }));
  const qTable = r => table(["Quarter", "Count"], r.quarterly.slice().reverse().map(d => [d.q, n0(d.v)]));
  $("homes-title").textContent = `Homes proposed in ${where} ${verb(p.homes.change)}`;
  columns($("homes"), q(p.homes), { label: `Homes proposed per quarter in ${where}`, fmt: v => `${n0(v)} homes`,
    marks: [{ at: "2022 Q2", frac: .83, text: "421-a tax break ends", short: "421-a ends" }, { at: "2024 Q2", frac: .2, text: "485-x begins", short: "485-x" }] });
  $("homes-table").innerHTML = qTable(p.homes);
  $("permits-title").textContent = `Building permits in ${where} ${verb(p.permits.change)}`;
  columns($("permits"), q(p.permits), { label: `Building permits per quarter in ${where}`, fmt: v => `${n0(v)} permits` });
  $("permits-table").innerHTML = qTable(p.permits);

  $("types-sub").textContent = `Permits in ${where}, 12 months to ${mLabel(D.through.dob)}`;
  drawTypes(p.permits.types);
  $("sales-title").textContent = `Sale prices in ${where} ${verb(p.sales.change)}`;
  lines($("sales"), [{ name, data: p.sales.monthly }], { focus: name, fmt: usdShort, names: false, H: 268, label: `Median sale price by month in ${where}` });
  $("sales-table").innerHTML = table(["Month", "Median price"], Object.keys(p.sales.monthly).sort().reverse().map(m => [mLabel(m), usd(p.sales.monthly[m])]));
}

function drawTypes(types) {
  const el = $("types"), rows = types.slice(0, 8), W = width(el), rh = 31, L = 150, R = 52, H = rows.length * rh + 4, max = rows[0].now;
  const chg = t => t.before ? signed((t.now / t.before - 1) * 100) : "–";
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Permits by type of work">` + rows.map((t, i) => {
    const w = Math.max(5, (W - L - R) * t.now / max), y = i * rh + 6;
    return `<text x="${L - 10}" y="${y + 14}" text-anchor="end">${esc(t.type)}</text><path d="M${L},${y}h${w - 4}q4,0 4,4v${12}q0,4 -4,4h${4 - w}z" fill="var(--s1)"/>` +
      `<text class="strong" x="${L + w + 7}" y="${y + 14}">${n0(t.now)}</text><rect data-i="${i}" x="0" y="${i * rh}" width="${W}" height="${rh}" fill="transparent"/>`;
  }).join("") + `</svg>`;
  el.onpointermove = e => { const t = rows[e.target.dataset?.i]; t ? showTip(`<b>${esc(t.type)}</b>${n0(t.now)} permits<br><span class="muted">${n0(t.before)} the year before (${chg(t)})</span>`, e.clientX, e.clientY) : hideTip(); };
  el.onpointerleave = hideTip;
  $("types-table").innerHTML = table(["Work", "Past 12 months", "Year before", "Change"], types.map(t => [t.type, n0(t.now), n0(t.before), chg(t)]));
}

// ------------------------------------------------------------ map and ZIP table
const MODES = {
  homes: { name: "Homes proposed", key: "homes", fmt: n0, breaks: [100, 500, 1000, 2000], sub: () => `Homes in new-building applications, ${mLabel(D.through.homesFrom)} to ${mLabel(D.through.dob)}` },
  rent: { name: "Rent", key: "rent", fmt: usd, breaks: [2600, 3200, 3800, 4600], sub: () => `Typical asking rent, ${mLabel(D.through.rent)}` },
  rentChange: { name: "Rent change", key: "rentChange", fmt: signed, breaks: [0, 3, 6, 9], sub: () => `Change in asking rent, year to ${mLabel(D.through.rent)}` },
  permits: { name: "Permits", key: "permits", fmt: n0, breaks: [250, 500, 750, 1000], sub: () => `Building permits, 12 months to ${mLabel(D.through.dob)}` },
};
const ramp = m => m === "rentChange" ? ["--neg", "--r1", "--r2", "--r3", "--r4"] : ["--r1", "--r2", "--r3", "--r4", "--r5"];
const inBoro = z => state.place === CITY || z.boro === state.place;
function zipFill(z) {
  const m = MODES[state.mode], v = z[m.key];
  return v == null ? "var(--none)" : `var(${ramp(state.mode)[m.breaks.filter(b => v >= b).length]})`;
}
function buildMap() {
  const k = Math.cos(40.7 * Math.PI / 180), pts = GEO.areas.flatMap(a => a.rings.flat());
  const ext = f => pts.reduce(([a, b], p) => [Math.min(a, f(p)), Math.max(b, f(p))], [Infinity, -Infinity]);
  const [x0, x1] = ext(p => p[0] * k), [y0, y1] = ext(p => p[1]), W = 600, s = W / (x1 - x0), H = (y1 - y0) * s;
  const d = rings => rings.map(r => "M" + r.map(p => `${((p[0] * k - x0) * s).toFixed(1)},${((y1 - p[1]) * s).toFixed(1)}`).join("L") + "Z").join("");
  $("map").innerHTML = `<svg viewBox="-2 -2 ${W + 4} ${H.toFixed(0) * 1 + 4}" role="img" aria-label="Map of New York City ZIP codes. The table beside it has the same numbers.">` +
    GEO.areas.map(a => `<path data-zip="${a.zip}" fill-rule="evenodd" d="${d(a.rings)}"/>`).join("") + `</svg>`;
  $("map").onpointermove = e => {
    const z = D.zips.find(z => z.zip === e.target.dataset?.zip);
    if (!z) return hideTip();
    showTip(`<b>${z.zip} · ${esc(z.boro || "")}</b>Rent: ${usd(z.rent)} (${signed(z.rentChange)})<br>Homes proposed: ${n0(z.homes)}<br>Permits: ${n0(z.permits)}<br><span class="muted">Population: ${n0(z.pop)}</span>`, e.clientX, e.clientY);
  };
  $("map").onpointerleave = hideTip;
  $("map").onclick = e => pickZip(e.target.dataset?.zip, true);
}
function pickZip(zip, scroll) {
  if (!zip) return;
  state.zip = state.zip === zip ? null : zip;
  if (state.zip) { state.find = ""; $("zip-search").value = ""; }
  drawZips();
  if (scroll && state.zip) {
    const row = $("zip-table").querySelector("tr.on");
    if (row) $("zip-table").scrollTop = row.offsetTop - 60;
  }
}
function drawZips() {
  const m = MODES[state.mode];
  $("map-sub").textContent = m.sub();
  $("map-mode").innerHTML = Object.entries(MODES).map(([k, v]) => `<button data-k="${k}" aria-pressed="${k === state.mode}">${v.name}</button>`).join("");
  const byZip = Object.fromEntries(D.zips.map(z => [z.zip, z]));
  document.querySelectorAll("#map path").forEach(p => {
    const z = byZip[p.dataset.zip];
    p.setAttribute("fill", zipFill(z));
    p.setAttribute("class", `${inBoro(z) ? "" : "off"} ${z.zip === state.zip ? "on" : ""}`);
  });
  const on = document.querySelector("#map path.on");
  if (on) on.parentNode.appendChild(on);   // outline above its neighbors
  const b = m.breaks, c = ramp(state.mode);
  const f = state.mode === "rentChange" ? v => v + "%" : m.fmt;
  const names = [state.mode === "rentChange" ? "Falling" : `Under ${f(b[0])}`, ...b.slice(1).map((v, i) => `${f(b[i])} to ${f(v)}`), `${f(b.at(-1))} or more`];
  const used = D.zips.some(z => z[m.key] == null);
  $("ramp").innerHTML = names.map((n, i) => `<span><i style="background:var(${c[i]})"></i>${n}</span>`).join("") + (used ? `<span><i style="background:var(--none)"></i>No rent data</span>` : "");

  const cols = [["zip", "ZIP", z => z.zip], ["boro", "Borough", z => z.boro || "–"], ["rent", "Rent", z => usd(z.rent)], ["rentChange", "Change", z => signed(z.rentChange)],
    ["homes", "New homes", z => n0(z.homes)], ["permits", "Permits", z => n0(z.permits)]];
  const rows = D.zips.filter(z => inBoro(z) && z.zip.startsWith(state.find)).sort((a, b) => {
    const x = a[state.sort], y = b[state.sort];
    if (x == null || y == null) return (x == null) - (y == null);
    return (x < y ? -1 : x > y ? 1 : 0) * state.dir;
  });
  $("zip-table").innerHTML = `<table><thead><tr>${cols.map(([k, t], i) => `<th class="${i > 1 ? "n" : ""}" aria-sort="${state.sort === k ? (state.dir > 0 ? "ascending" : "descending") : "none"}"><button data-s="${k}">${t}${state.sort === k ? (state.dir > 0 ? " ↑" : " ↓") : ""}</button></th>`).join("")}</tr></thead><tbody>` +
    (rows.map(z => `<tr data-zip="${z.zip}" class="${z.zip === state.zip ? "on" : ""}">${cols.map(([, , f], i) => `<td class="${i > 1 ? "n" : ""}">${esc(f(z))}</td>`).join("")}</tr>`).join("") || `<tr><td colspan="6">No ZIP code starts with ${esc(state.find)} here.</td></tr>`) + `</tbody></table>`;
}

function drawProjects() {
  const rows = D.projects.filter(p => state.place === CITY || p.boro === state.place).slice(0, 15);
  $("projects-sub").textContent = `Filed in the 12 months to ${mLabel(D.through.dob)} in ${inPlace(state.place)}. Many are still under city review and may change or never be built.`;
  $("projects").innerHTML = `<table><thead><tr><th>Address</th><th>Borough</th><th>ZIP</th><th class="n">Homes</th><th class="n">Floors</th><th>Filed</th><th>City status</th></tr></thead><tbody>` +
    (rows.map(p => `<tr><td>${esc(p.address)}</td><td>${esc(p.boro)}</td><td>${esc(p.zip)}</td><td class="n">${n0(p.homes)}</td><td class="n">${p.floors || "–"}</td><td>${mLabel(p.filed.slice(0, 7))}</td><td>${esc(p.status)}</td></tr>`).join("") ||
      `<tr><td colspan="7">No new buildings were proposed in ${esc(inPlace(state.place))}.</td></tr>`) + `</tbody></table>`;
}

function drawNotes() {
  const c = D.cleaning, share = Math.round(c.permit_rows_removed / c.permit_rows * 100);
  $("notes").innerHTML = [
    `<b>Permits count new permits only.</b> The city adds a row each time a permit is renewed. Renewals and similar rows were ${share}% of the past year's records (${n0(c.permit_rows_removed)}), so counting every row would badly overstate construction.`,
    `<b>Proposed homes are plans, not finished buildings.</b> Withdrawn and incomplete applications are removed (${n0(c.withdrawn_or_incomplete)} since 2022), and a building filed more than once counts once (${n0(c.repeat_filings)} removed). Recent filings have had less time to be withdrawn, so recent totals may come down.`,
    `<b>Comparisons use full 12-month periods.</b> Charts show complete quarters only. Permit and filing counts start in 2022 because the city moved to its current filing system during 2021.`,
    `<b>Rent is the asking price on new leases</b>, smoothed by Zillow. People in existing or rent-stabilized leases usually pay something different. ZIP codes with few listings can swing sharply.`,
    `<b>Sale prices leave out transfers of $10,000 or less</b>, which are mostly not market sales. When one buyer takes a whole building, the city repeats the full price for every unit, so each deal is counted once (${n0(c.repeat_sales)} repeated rows removed since 2021). The newest month is held back because sales are recorded late. Medians also move when the mix of homes sold changes.`,
    `<b>ZIP code areas</b> follow the city health department's map, which merges some small ZIP codes into a neighbor.`,
  ].map(t => `<li>${t}</li>`).join("");
}

// ------------------------------------------------------------ start
function draw() {
  $("boros").innerHTML = [CITY, ...BOROS].map(b => `<button data-b="${b}" aria-pressed="${b === state.place}">${b === CITY ? "Citywide" : b}</button>`).join("");
  drawTiles(); drawBands(); drawPlace(); drawZips(); drawProjects();
}
async function start() {
  try {
    [D, GEO] = await Promise.all(["data/housing.json", "data/zip_shapes.json"].map(async u => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`${u}: ${r.status}`);
      return r.json();
    }));
  } catch (e) {
    $("loading").textContent = location.protocol === "file:"
      ? "Browsers block data files on pages opened straight from a folder. Run “python3 -m http.server” here and open http://localhost:8000."
      : `The data didn't load (${e.message}). Try refreshing the page.`;
    return;
  }
  const built = new Date(D.built + "T12:00:00");
  $("asof").textContent = `Rents through ${mLabel(D.through.rent)}, permits and filings through ${mLabel(D.through.dob)}, sales through ${mLabel(D.through.sales)}. Updated ${MON[built.getMonth()]} ${built.getDate()}, ${built.getFullYear()}.`;
  $("loading").hidden = true;
  $("app").hidden = false;
  buildMap(); drawNotes(); draw();
  const focusBack = (box, sel) => box.querySelector(sel)?.focus();
  $("boros").onclick = e => { const b = e.target.dataset.b; if (b) { state.place = b; state.zip = null; draw(); focusBack($("boros"), `[data-b="${b}"]`); $("boros").querySelector("[aria-pressed=true]").scrollIntoView({ block: "nearest", inline: "center" }); } };
  $("map-mode").onclick = e => { const k = e.target.dataset.k; if (k) { state.mode = k; state.sort = MODES[k].key; state.dir = -1; drawZips(); focusBack($("map-mode"), `[data-k="${k}"]`); } };
  $("zip-table").onclick = e => {
    const s = e.target.dataset.s;
    if (s) { state.dir = state.sort === s ? -state.dir : (s === "zip" || s === "boro" ? 1 : -1); state.sort = s; drawZips(); return focusBack($("zip-table"), `[data-s="${s}"]`); }
    pickZip(e.target.closest("tr")?.dataset.zip);
  };
  $("zip-search").oninput = e => { state.find = e.target.value.replace(/\D/g, "").slice(0, 5); drawZips(); };
  let t, w = innerWidth;
  addEventListener("resize", () => { if (innerWidth === w) return; w = innerWidth; clearTimeout(t); t = setTimeout(() => { drawBands(); drawPlace(); }, 120); });
}
start();
