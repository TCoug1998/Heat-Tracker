/* Heat Tracker - display app. Reads the data repository filled by the collector. */
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const HOUR = 3600e3, DAY = 24 * HOUR, GRID = 5 * 60e3, HOLD = 3 * HOUR; // same hold as the collector
const LOCAL = new URLSearchParams(location.search).get('local'); // dev: read files from a folder
const DEFAULT_ON = ['heating', 'heat', 'hot', 'open', 'opened', 'on', 'working', 'work', 'true', '1'];
const DEFAULT_CFG = { boiler_kw: 24, load_factor: 0.6, gas_price_eur_kwh: 0.12, m3_to_kwh: 11.2, dju_base: 18,
  use_calibration: true, tuya_trial_expires: '', reminders: [], subscription_eur_year: 0, car_kwh: 0, elec_price_eur_kwh: 0, elec_subscription_eur_year: 0,
  alerts: { low_in: { on: false, value: 15 }, high_in: { on: false, value: 24 }, long_heat: { on: false, value: 3 } }, mapping: { temp_in: '', temp_set: '', heating: '', heating_on_values: [] } };

const S = { cfg: { ...DEFAULT_CFG }, state: {}, daily: [], meter: [], elecDaily: [], weatherDaily: [], gasDaily: [], energy: 'total', elecGroup: 'day', totalGroup: 'day', totalUnit: 'eur', barUnit: 'kwh', usageMode: 'month', usageMonth: new Date(Date.now() - new Date().getTimezoneOffset() * 60e3).toISOString().slice(0, 7), usageUnit: 'eur', house: null, houseEdit: null, months: new Map(), charts: {},
  view: 'now', histDays: '7', histOffset: 0, histMore: 0, consoDays: '30', group: 'day', dayDate: null };

/* ------------------------------------------------------------------ formatting */
const nf1 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf5 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 5 });
const ok = v => v !== null && v !== undefined && v !== '' && !Number.isNaN(v);
const fT = v => ok(v) ? nf1.format(v) + ' °C' : '–';
const fT0 = v => ok(v) ? nf1.format(v) + '°' : '–';
const dT = (x, y) => ok(x) && ok(y) ? (y >= x ? '+' : '') + nf1.format(y - x) + '°' : '–';
const fH = h => { if (!ok(h)) return '–'; const m = Math.round(h * 60); return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };
const fKwh = v => ok(v) ? (v < 100 ? nf1 : nf0).format(v) + ' kWh' : '–';
const fEur = v => ok(v) ? nf2.format(v) + ' €' : '–';
const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseDate = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fDay = s => parseDate(s).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
const fDayShort = s => parseDate(s).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' });
const fClock = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const ago = ms => { const m = Math.round((Date.now() - ms) / 60e3); if (m < 1) return "à l'instant"; if (m < 60) return `il y a ${m} min`;
  const h = Math.floor(m / 60); if (h < 48) return `il y a ${h} h ${pad(m % 60)}`; return `il y a ${Math.floor(h / 24)} j`; };
const css = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function toast(msg, ms = 3200) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}

/* ------------------------------------------------------------------ theme */
const THEME_BG = { light: '#f6f4f1', dark: '#12100e' };
const themePref = () => localStorage.getItem('ht.theme') || 'auto';
function applyTheme() {
  const p = themePref();
  const t = p === 'auto' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p;
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').setAttribute('content', THEME_BG[t]);
  $$('#theme-seg button').forEach(b => b.classList.toggle('on', b.dataset.themeSet === p));
}

/* ------------------------------------------------------------------ data access */
const conn = { get() { try { return JSON.parse(localStorage.getItem('ht.conn')) || null; } catch { return null; } },
  set(v) { localStorage.setItem('ht.conn', JSON.stringify(v)); } };

function ghUrl(path) { const c = conn.get(); return `https://api.github.com/repos/${c.owner}/${c.repo}/${path}`; }
function ghHeaders(accept) { return { Authorization: 'Bearer ' + conn.get().token, Accept: accept, 'X-GitHub-Api-Version': '2022-11-28' }; }

async function readFile(path) {
  if (LOCAL) {
    const r = await fetch(`${LOCAL}/${path}?t=${Date.now()}`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  }
  if (!conn.get()) throw new Error('not-configured');
  const r = await fetch(ghUrl('contents/' + path), { headers: ghHeaders('application/vnd.github.raw+json'), cache: 'no-store' });
  if (r.status === 404) return null;
  if (r.status === 401 || r.status === 403) throw new Error('Accès refusé : vérifie le jeton dans Réglages.');
  if (!r.ok) throw new Error(`GitHub HTTP ${r.status}`);
  return r.text();
}
async function writeFile(path, text, message) {
  if (LOCAL) throw new Error('Mode local : écriture désactivée');
  const meta = await fetch(ghUrl('contents/' + path), { headers: ghHeaders('application/vnd.github+json'), cache: 'no-store' });
  const sha = meta.ok ? (await meta.json()).sha : undefined;
  const bytes = new TextEncoder().encode(text);
  let bin = ''; bytes.forEach(b => (bin += String.fromCharCode(b)));
  const r = await fetch(ghUrl('contents/' + path), { method: 'PUT', headers: ghHeaders('application/vnd.github+json'),
    body: JSON.stringify({ message, content: btoa(bin), sha }) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 404
    ? "Écriture refusée : le jeton doit avoir l'accès « Contents : Read and write »." : `GitHub HTTP ${r.status}`);
}
async function dispatchCollect() {
  if (LOCAL) throw new Error('Mode local');
  const r = await fetch(ghUrl('actions/workflows/collect.yml/dispatches'), { method: 'POST',
    headers: ghHeaders('application/vnd.github+json'), body: JSON.stringify({ ref: 'main' }) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 404
    ? "Le jeton doit avoir l'accès « Actions : Read and write »." : `GitHub HTTP ${r.status}`);
}

function parseCsv(text) {
  if (!text) return [];
  const lines = text.trim().split(/\r?\n/); const head = lines.shift().split(',');
  return lines.filter(Boolean).map(l => { const v = l.split(','); const o = {}; head.forEach((h, i) => (o[h] = v[i] ?? '')); return o; });
}
const num = v => (v === '' || v === undefined || v === null) ? null : (Number.isFinite(+v) ? +v : null);

async function loadAll() {
  try {
    const [cfg, state, daily, meter, elec, wd, gd] = await Promise.all([
      readFile('config.json'), readFile('data/state.json'), readFile('data/daily.json'), readFile('data/meter.csv'),
      readFile('data/elec_daily.csv').catch(() => null), readFile('data/weather_daily.csv').catch(() => null), readFile('data/gas_daily.csv').catch(() => null)]);
    S.elecDaily = parseCsv(elec).filter(r => r.date && num(r.kwh) !== null).map(r => ({ date: r.date, kwh: num(r.kwh) }));
    S.weatherDaily = parseCsv(wd).filter(r => r.date && num(r.t_out) !== null).map(r => ({ date: r.date, t_out: num(r.t_out) }));
    S.gasDaily = parseCsv(gd).filter(r => r.date && num(r.kwh) !== null).map(r => ({ date: r.date, kwh: num(r.kwh), m3: num(r.m3) }));
    S.cfg = { ...DEFAULT_CFG, ...(cfg ? JSON.parse(cfg) : {}) };
    S.state = state ? JSON.parse(state) : {};
    S.daily = daily ? JSON.parse(daily) : [];
    seeTemps(S.daily.flatMap(d => [d.t_in_min, d.t_in_max, d.t_out_min, d.t_out_max]));
    S.meter = parseCsv(meter).filter(r => r.date && num(r.index_m3) !== null).sort((a, b) => a.date.localeCompare(b.date));
    S.months.clear();
    try { localStorage.setItem('ht.cache', JSON.stringify({ cfg: S.cfg, state: S.state, daily: S.daily, meter: S.meter, elecDaily: S.elecDaily, weatherDaily: S.weatherDaily, gasDaily: S.gasDaily })); } catch {}
    S.offline = false;
  } catch (e) {
    if (e.message === 'not-configured') { S.notConfigured = true; return; }
    const c = JSON.parse(localStorage.getItem('ht.cache') || 'null');
    if (c) Object.assign(S, c);
    S.offline = e.message;
  }
}

async function getMonth(key) {
  if (S.months.has(key)) return S.months.get(key);
  const p = Promise.all(['events', 'samples', 'weather', 'elec'].map(k => readFile(`data/${key}/${k}.csv`).catch(() => null)))
    .then(([e, s, w, el]) => ({ events: parseCsv(e), samples: parseCsv(s), weather: parseCsv(w), elec: parseCsv(el) }));
  S.months.set(key, p);
  return p;
}
const monthKey = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

/* ------------------------------------------------------------------ series */
function mapping() {
  const m = { ...(S.state.mapping || {}) };
  const forced = S.cfg.mapping || {};
  ['temp_in', 'temp_set', 'heating'].forEach(k => { if (forced[k]) m[k] = forced[k]; });
  const on = (forced.heating_on_values && forced.heating_on_values.length) ? forced.heating_on_values : (m.heating_on_values || DEFAULT_ON);
  m.on = on.map(v => String(v).toLowerCase());
  return m;
}

async function seriesBetween(a, b) {
  const keys = new Set([monthKey(a - DAY), monthKey(a), monthKey(b)]);
  const parts = await Promise.all([...keys].map(getMonth));
  const ev = parts.flatMap(p => p.events), sm = parts.flatMap(p => p.samples), we = parts.flatMap(p => p.weather);
  const m = mapping();
  const build = (code, field, conv) => {
    const pts = new Map();
    sm.forEach(s => { const v = conv(s[field]); if (v !== null) pts.set(+s.ts, v); });
    ev.forEach(e => { if (e.code === code) { const v = conv(e.value); if (v !== null) pts.set(+e.ts, v); } });
    return [...pts.entries()].sort((x, y) => x[0] - y[0]);
  };
  const tin = build(m.temp_in, 'temp_in', num), tset = build(m.temp_set, 'temp_set', num);
  let heat;
  if (m.heating) heat = build(m.heating, 'heating', v => (v === '' || v == null) ? null : (v === '1' || m.on.includes(String(v).toLowerCase()) ? 1 : 0));
  else {
    // No relay info (e.g. Garza): heating = thermostat on AND indoor temp below set point,
    // re-evaluated at every change of temperature, set point or on/off switch.
    const sw = build(m.switch || 'switch', 'switch', v => (v === '' || v == null) ? null : (['false', '0', 'off'].includes(String(v).toLowerCase()) ? 0 : 1));
    const times = [...new Set([...tin, ...tset, ...sw].map(p => p[0]))].sort((x, y) => x - y);
    heat = [];
    times.forEach(t => {
      const on = sw.length ? stepAt(sw, t, Infinity) : 1;
      if (on === 0) { heat.push([t, 0]); return; }
      const v = stepAt(tin, t), s = stepAt(tset, t);
      if (v !== null && s !== null) heat.push([t, v < s - 0.2 ? 1 : 0]);
    });
  }
  // Hot water vs radiators: a burner run that starts with the room below the set point is the thermostat
  // calling (radiators, until the burner stops); a run that starts at or above the set point is hot water.
  // A restart within 3 min of the end of a radiator run is the same call (burner relight, e.g. 20/12 13:18).
  const dhw = [], RELIGHT = 3 * 60e3;
  let prev = 0, isDhw = 0, radEnd = -Infinity;
  heat.forEach(([t, v]) => {
    if (v === 1 && prev !== 1) {
      const ti = stepAt(tin, t), ts = stepAt(tset, t);
      isDhw = m.heating && t - radEnd > RELIGHT && ti !== null && ts !== null && ti >= ts ? 1 : 0;
    }
    if (v !== 1 && prev === 1 && !isDhw) radEnd = t;
    if (v !== 1) isDhw = 0;
    dhw.push([t, v === null ? null : isDhw]); prev = v;
  });
  const out = we.map(w => [+w.ts, num(w.temp_out)]).filter(p => p[1] !== null).sort((x, y) => x[0] - y[0]);
  seeTemps(tin.map(p => p[1]), out.map(p => p[1]));
  return { tin, tset, heat, dhw, out, estimated: !m.heating };
}
function stepAt(pts, t, hold = HOLD) {
  let lo = 0, hi = pts.length - 1, k = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (pts[mid][0] <= t) { k = mid; lo = mid + 1; } else hi = mid - 1; }
  if (k < 0 || t - pts[k][0] > hold) return null;
  return pts[k][1];
}
function linAt(pts, t) {
  let k = -1; for (let i = 0; i < pts.length; i++) { if (pts[i][0] <= t) k = i; else break; }
  if (k < 0) return null;
  if (k === pts.length - 1) return t - pts[k][0] <= 2 * HOUR ? pts[k][1] : null;
  const [t0, v0] = pts[k], [t1, v1] = pts[k + 1];
  if (t1 - t0 > 3 * HOUR) return null;
  return v0 + (v1 - v0) * (t - t0) / (t1 - t0);
}
function resample(s, a, b) {
  const xs = [], tin = [], tset = [], out = [], heat = [], dhw = [];
  for (let t = Math.ceil(a / GRID) * GRID; t <= b; t += GRID) {
    xs.push(t); tin.push(stepAt(s.tin, t)); tset.push(stepAt(s.tset, t)); out.push(linAt(s.out, t)); heat.push(stepAt(s.heat, t));
    dhw.push(s.dhw ? stepAt(s.dhw, t) : 0);
  }
  return { xs, tin, tset, out, heat, dhw };
}
// Exact burner hours over [a, b], same rule as the collector (the 5-min grid is only for drawing).
function heatHours(pts, a, b) {
  let ms = 0, known = 0;
  pts.forEach(([t, v], i) => { const e = Math.min(i + 1 < pts.length ? pts[i + 1][0] : b, t + HOLD, b), s = Math.max(t, a);
    if (e > s) { known += e - s; if (v === 1) ms += e - s; } });
  return known ? ms / HOUR : null;
}
function statsOf(g) {
  const vals = a => a.filter(ok);
  const avg = a => { const v = vals(a); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };
  const heatH = vals(g.heat).reduce((x, y) => x + y, 0) * GRID / HOUR;
  const tin = vals(g.tin), out = vals(g.out);
  return { tin: avg(g.tin), tinMin: tin.length ? Math.min(...tin) : null, tinMax: tin.length ? Math.max(...tin) : null,
    out: avg(g.out), outMin: out.length ? Math.min(...out) : null, outMax: out.length ? Math.max(...out) : null,
    heatH: vals(g.heat).length ? heatH : null };
}

/* ------------------------------------------------------------------ energy model */
function meterPeriods() {
  const byDate = new Map(S.daily.map(d => [d.date, d])), grdf = new Map(S.gasDaily.map(d => [d.date, d.kwh]));
  const k = +S.cfg.m3_to_kwh || 11.2, base = (+S.cfg.boiler_kw || 0) * (+S.cfg.load_factor || 0);
  const out = [];
  for (let i = 1; i < S.meter.length; i++) {
    const p = S.meter[i - 1], q = S.meter[i];
    const m3 = num(q.index_m3) - num(p.index_m3);
    let h = 0, full = true, n = 0, gk = 0, gn = 0;
    for (let d = parseDate(p.date); isoDate(d) < q.date; d.setDate(d.getDate() + 1)) {
      const r = byDate.get(isoDate(d)); n++;
      if (grdf.has(isoDate(d))) { gk += grdf.get(isoDate(d)); gn++; }
      if (!r || r.heat_h == null || (r.coverage ?? 1) < 0.8) full = false; else h += r.heat_h;
    }
    out.push({ from: p.date, to: q.date, days: n, m3, kwh: gn === n ? gk : m3 * k, heatH: h, full, est: h * base });
  }
  return out;
}
// kW while the burner runs = GRDF kWh / burner hours, refitted at every import on the last 14 measured days fully tracked by
// the plug (from cfg.model_from: burner hours before the 2nd radiator / new valve settings are not comparable).
// Fallback: meter periods, then boiler_kw x load_factor.
function energyModel() {
  const base = (+S.cfg.boiler_kw || 0) * (+S.cfg.load_factor || 0), sum = (a, k) => a.reduce((s, d) => s + d[k], 0);
  const by = new Map(S.daily.map(d => [d.date, d]));
  const fit = S.gasDaily.filter(d => d.date >= (S.cfg.model_from || '0000')).map(d => ({ ...d, h: by.get(d.date) }))
    .filter(d => d.h && ok(d.h.heat_h) && (d.h.coverage ?? 0) > 0.95).map(d => ({ kwh: d.kwh, heatH: d.h.heat_h, days: 1 })).slice(-14);
  const src = fit.length >= 2 ? fit : meterPeriods().filter(p => p.full && p.heatH > 0 && p.m3 >= 0);
  const h = sum(src, 'heatH'), cal = h > 5 ? { kw: sum(src, 'kwh') / h, days: sum(src, 'days') } : null;
  const useCal = S.cfg.use_calibration && cal;
  return { kw: useCal ? cal.kw : base, base, cal, calibrated: !!useCal };
}
const kwhOf = (h, em = energyModel()) => ok(h) ? h * em.kw : null;
// Prices change over time: S.cfg.tariffs = { gas: [{ from, price, sub }], elec: [...] }, sorted by date. Each day is costed
// at the price in force that day; the flat settings (current price) are only the fallback.
function tariff(kind, date = todayIso()) {
  const l = S.cfg.tariffs?.[kind];
  if (l?.length) return l.filter(t => t.from <= date).pop() || l[0];
  return kind === 'gas' ? { price: +S.cfg.gas_price_eur_kwh || 0, sub: +S.cfg.subscription_eur_year || 0 }
    : { price: +S.cfg.elec_price_eur_kwh || 0, sub: +S.cfg.elec_subscription_eur_year || 0 };
}
// The gas price is indexed and changes every month: true while the current month has no price of its own.
const gasPriceLate = () => { const l = S.cfg.tariffs?.gas; return !!l?.length && l[l.length - 1].from < todayIso().slice(0, 7) + '-01'; };
// Cost of a set of days ({ date, kwh }): energy and subscription, each day at its own price.
function costOf(kind, rows) {
  const o = { energy: 0, sub: 0, eur: 0 };
  rows.forEach(d => { const t = tariff(kind, d.date); o.energy += d.kwh * t.price; o.sub += t.sub / 365; });
  o.eur = o.energy + o.sub; return o;
}
// Cost of kWh over n days that all share the price of `date` (one day, or days of one month).
const gasEur = (kwh, date = todayIso(), days = 1) => { const t = tariff('gas', date); return ok(kwh) ? kwh * t.price + days * t.sub / 365 : null; };
const elecEur = (kwh, date = todayIso(), days = 1) => { const t = tariff('elec', date); return ok(kwh) ? kwh * t.price + days * t.sub / 365 : null; };
const splitTxt = (kind, c) => c.sub ? `${kind === 'gas' ? 'gaz' : 'élec.'} ${fEur(c.energy)} + abo. ${fEur(c.sub)}` : '';
const daySplit = (kwh, date = todayIso()) => ok(kwh) ? splitTxt('gas', costOf('gas', [{ date, kwh }])) : '';
const priceTxt = kind => { const t = tariff(kind); return `${nf5.format(t.price)} €/kWh${t.sub ? ` + abonnement ${nf2.format(t.sub)} €/an (${fEur(t.sub / 365)}/jour)` : ''}${kind === 'gas' && gasPriceLate() ? ' (prix du mois à confirmer)' : ''}`; };

function rangeStart(sel) {
  if (sel === 'all') return '0000';
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (sel === 'season') return isoDate(new Date(today.getMonth() >= 6 ? today.getFullYear() : today.getFullYear() - 1, 9, 1));
  const d = new Date(today); d.setDate(d.getDate() - (+sel - 1)); return isoDate(d);
}
// Outdoor daily mean: hourly weather of the collector when it exists, otherwise the Open-Meteo archive backfill.
const outDaily = () => new Map([...S.weatherDaily.map(d => [d.date, d.t_out]), ...S.daily.filter(d => ok(d.t_out)).map(d => [d.date, d.t_out])]);
// One row per day in [from, to): kWh measured by GRDF when available, otherwise heating hours x model.
function gasRows(from, to, em) {
  const base = +S.cfg.dju_base || 18, outBy = outDaily(), inRange = d => d.date >= from && d.date < to;
  const heatBy = new Map(S.daily.filter(d => d.date && ok(d.heat_h) && inRange(d)).map(d => [d.date, d]));
  const gasBy = new Map(S.gasDaily.filter(inRange).map(d => [d.date, d.kwh]));
  return [...new Set([...heatBy.keys(), ...gasBy.keys()])].sort().map(date => {
    const h = heatBy.get(date), m = gasBy.get(date), t = outBy.get(date);
    // Past day with a hole in the plug data: burner hours scaled to 24 h.
    const cov = h ? h.coverage ?? 1 : 1, scale = date < todayIso() && cov >= 0.5 && cov < 0.99 ? 1 / cov : 1;
    // DJU from the daily mean for every day (older days only have the mean), so that periods are comparable.
    return { date, measured: ok(m), kwh: ok(m) ? m : h.heat_h * scale * em.kw, heat_h: h ? h.heat_h : null, t_out: t,
      dju: ok(t) ? Math.max(0, base - t) : null, coverage: cov };
  });
}
const tomorrowIso = () => { const d = new Date(); d.setDate(d.getDate() + 1); return isoDate(d); };
function rangeDays(sel) {
  const days = S.daily.filter(d => d.date);
  if (sel === 'all') return days;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let start;
  if (sel === 'season') start = new Date(today.getMonth() >= 6 ? today.getFullYear() : today.getFullYear() - 1, 9, 1);
  else { start = new Date(today); start.setDate(start.getDate() - (+sel - 1)); }
  const s = isoDate(start);
  return days.filter(d => d.date >= s);
}

/* ------------------------------------------------------------------ charts */
const AXIS_W = 40;
function baseOpts() {
  const sec = css('--text-secondary'), grid = css('--grid');
  return { responsive: true, maintainAspectRatio: false, animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: { legend: { display: false },
      tooltip: { backgroundColor: css('--surface-2'), titleColor: css('--text-primary'), bodyColor: css('--text-primary'),
        borderColor: css('--border'), borderWidth: 1, padding: 9, boxWidth: 10, boxHeight: 3, usePointStyle: false } },
    scales: { x: { grid: { display: false }, ticks: { color: sec, font: { size: 10 }, maxRotation: 0, autoSkipPadding: 12 }, border: { color: grid } },
      y: { grid: { color: grid }, ticks: { color: sec, font: { size: 10 } }, border: { display: false }, afterFit: s => (s.width = AXIS_W) } } };
}
const crosshair = { id: 'crosshair', afterDatasetsDraw(c) {
  const a = c.tooltip && c.tooltip.getActiveElements(); if (!a || !a.length) return;
  const x = a[0].element.x, { top, bottom } = c.chartArea, ctx = c.ctx;
  ctx.save(); ctx.strokeStyle = css('--text-secondary'); ctx.globalAlpha = .5; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, bottom); ctx.stroke(); ctx.restore(); } };

function put(id, cfg) {
  if (S.charts[id]) S.charts[id].destroy();
  S.charts[id] = new Chart(document.getElementById(id), cfg);
  return S.charts[id];
}
function legendHtml(items) { return items.map(([label, color, kind]) =>
  `<span><i class="${kind === 1 ? 'dash' : kind === 'band' ? 'band' : ''}" style="background:${color}"></i>${label}</span>`).join(''); }
function drawLegends() {
  $$('[data-legend="temps"]').forEach(el => (el.innerHTML = legendHtml([['Intérieur', css('--series-in')], ['Consigne', '', 1], ['Extérieur', css('--series-out')], ['Radiateurs (min/h)', css('--series-heat') + 'aa', 'band'], ['Eau chaude', css('--series-dhw'), 'band']])));
  $$('[data-legend="total"]').forEach(el => (el.innerHTML = legendHtml([['Gaz', css('--series-heat') + 'aa', 'band'], ['Électricité', css('--series-elec') + 'bb', 'band'], ['Extérieur moy.', css('--series-out')]])));
  $$('[data-legend="elec"]').forEach(el => (el.innerHTML = legendHtml([['Intérieur moy.', css('--series-in')], ['Extérieur moy.', css('--series-out')], ['Électricité', css('--series-elec') + 'bb', 'band']])));
  $$('[data-legend="conso"]').forEach(el => (el.innerHTML = legendHtml([['Mesuré GRDF', css('--series-heat') + 'aa', 'band'], ['Estimé', css('--series-heat') + '55', 'band'], ['Intérieur moy.', css('--series-in')], ['Ext. moyenne', css('--series-out')]])));
  $$('[data-legend="daily"]').forEach(el => (el.innerHTML = legendHtml([['Intérieur moy.', css('--series-in')], ['Consigne moy.', '', 1], ['Extérieur moy.', css('--series-out')], ['Chauffe (h)', css('--series-heat') + 'aa', 'band']])));
}

// Round axis range split into exactly n intervals, so two axes can share the same grid lines.
function niceRange(vals, n = 6, floorZero = false) {
  const v = vals.filter(ok);
  let lo = v.length ? Math.min(...v) : 0, hi = v.length ? Math.max(...v) : 1;
  if (floorZero) lo = Math.min(0, lo);
  if (hi - lo < 1e-9) hi = lo + 1;
  for (const step of [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000]) {
    const min = floorZero && lo >= 0 ? 0 : Math.floor(lo / step) * step;
    if (min + n * step >= hi) return { min, max: min + n * step, ticks: { stepSize: step, count: n + 1 } };
  }
  return { min: lo, max: hi };
}
// One temperature scale for every chart: fitted to the coldest and warmest indoor/outdoor values
// ever seen (set point ignored), only ever widens, remembered on the device.
// Values outside -30..45 °C are treated as sensor glitches and ignored.
let T_SEEN = (() => { try { const v = JSON.parse(localStorage.getItem('ht.tseen2')); if (Array.isArray(v) && v.length === 2) return v; } catch {} return [null, null]; })();
function seeTemps(...arrs) {
  let [lo, hi] = T_SEEN, changed = false;
  arrs.flat().forEach(v => { v = num(v); if (v === null || v < -30 || v > 45) return;
    if (lo === null || v < lo) { lo = v; changed = true; } if (hi === null || v > hi) { hi = v; changed = true; } });
  if (changed) { T_SEEN = [lo, hi]; try { localStorage.setItem('ht.tseen2', JSON.stringify(T_SEEN)); } catch {} }
}
// Tightest round range with 4 or 6 grid intervals (right axes then use the same count).
function tRange() {
  const v = [T_SEEN[0] ?? 0, T_SEEN[1] ?? 20];
  let best = null;
  [4, 6].forEach(n => { const r = niceRange(v, n); r.n = n; if (!best || r.max - r.min < best.max - best.min) best = r; });
  return best;
}
function applyRange(axis, r) { axis.min = r.min; axis.max = r.max; if (r.ticks) Object.assign(axis.ticks, r.ticks); }

// Value labels drawn above bars (fmt returns '' to skip a bar).
function barLabels(fmt) {
  return { id: 'barLabels', afterDatasetsDraw(c) {
    const ctx = c.ctx; ctx.save(); ctx.font = '600 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillStyle = css('--text-primary');
    c.data.datasets.forEach((ds, di) => {
      if ((ds.type || c.config.type) !== 'bar' || !c.isDatasetVisible(di)) return;
      const els = c.getDatasetMeta(di).data; if (els.length > 16) return;
      els.forEach((el, i) => { const t = fmt(ds.data[i]); if (t) ctx.fillText(t, el.x, el.y - 2); });
    });
    ctx.restore();
  } };
}
const fHshort = h => { if (!ok(h) || h <= 0) return ''; const m = Math.round(h * 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`; };

const SLOT = HOUR; // tap selects one clock hour (same as the bars)
// Heating minutes per clock hour, from the 5-min grid.
function heatPerHour(g, a, b) {
  const h0 = Math.floor(a / HOUR) * HOUR, out = [];
  for (let t = h0; t < b; t += HOUR) out.push({ t, min: 0, dhw: 0, known: false });
  g.xs.forEach((x, i) => {
    const k = Math.floor((x - h0) / HOUR); if (k < 0 || k >= out.length) return;
    if (g.heat[i] !== null && g.heat[i] !== undefined) out[k].known = true;
    if (g.heat[i] === 1) { out[k].min += GRID / 60e3; if (g.dhw && g.dhw[i] === 1) out[k].dhw += GRID / 60e3; }
  });
  return out;
}
// Interaction mode: the touched x snaps to the start of its hour; returns the line points there.
Chart.Interaction.modes.slotHour = function (chart, e) {
  const sl = chart.$slot; if (!sl) return [];
  const p = Chart.helpers.getRelativePosition(e, chart), ca = chart.chartArea;
  if (p.x < ca.left || p.x > ca.right) return [];
  const t = Math.floor(chart.scales.x.getValueForPixel(p.x) / SLOT) * SLOT, i = sl.idx.get(t);
  if (i === undefined) return [];
  sl.t = t;
  return [0, 1, 2].map(d => ({ element: chart.getDatasetMeta(d).data[i], datasetIndex: d, index: i })).filter(it => it.element);
};
// Shades the selected hour.
const slotShade = { id: 'slotShade', beforeDatasetsDraw(c) {
  const a = c.tooltip && c.tooltip.getActiveElements(); if (!a || !a.length || !c.$slot) return;
  const xs = c.scales.x, { top, bottom, left, right } = c.chartArea, t = c.$slot.t, ctx = c.ctx;
  const x0 = Math.max(left, xs.getPixelForValue(t)), x1 = Math.min(right, xs.getPixelForValue(t + SLOT));
  ctx.save(); ctx.fillStyle = css('--text-secondary'); ctx.globalAlpha = .18; ctx.fillRect(x0, top, x1 - x0, bottom - top); ctx.restore();
} };

// One chart: temperatures (left axis, °C) + heating minutes per hour (right axis, bars). Tap snaps to whole hours.
function timeTempChart(id, g, a, b) {
  const o = baseOpts(), span = b - a, hours = heatPerHour(g, a, b);
  const tick = v => { const d = new Date(v); return span > 30 * HOUR ? `${pad(d.getDate())}/${pad(d.getMonth() + 1)}` : `${pad(d.getHours())}h`; };
  o.interaction = { mode: 'slotHour', intersect: false };
  o.scales.x = { ...o.scales.x, type: 'linear', min: a, max: b, ticks: { ...o.scales.x.ticks, stepSize: 3 * HOUR, callback: tick } };
  o.scales.y.ticks.callback = v => v + '°';
  const tr = tRange(); applyRange(o.scales.y, tr);
  o.scales.y1 = { position: 'right', min: 0, max: 60, stacked: true, grid: { display: false }, border: { display: false },
    ticks: { color: css('--series-heat'), font: { size: 10 }, stepSize: 60 / tr.n, count: tr.n + 1, callback: v => v }, afterFit: s => (s.width = AXIS_W) };
  o.plugins.tooltip.callbacks = { title: it => `${fClock(g.xs[it[0].dataIndex])} – ${fClock(g.xs[it[0].dataIndex] + SLOT)}`,
    label: it => ` ${it.dataset.label} : ${fT(it.parsed.y)}`,
    afterBody: it => {
      const x = g.xs[it[0].dataIndex], hr = hours.find(h => x >= h.t && x < h.t + HOUR);
      if (!hr || !hr.known) return '';
      const hh = t => pad(new Date(t).getHours()) + 'h';
      if (!hr.min) return ` Chaudière à l’arrêt ${hh(hr.t)}–${hh(hr.t + HOUR)}`;
      const rad = hr.min - hr.dhw, lines = [];
      if (rad) lines.push(` 🔥 Radiateurs ${hh(hr.t)}–${hh(hr.t + HOUR)} : ${rad} min`);
      if (hr.dhw) lines.push(` 🚿 Eau chaude ${hh(hr.t)}–${hh(hr.t + HOUR)} : ${hr.dhw} min`);
      return lines;
    } };
  const line = (label, data, color, extra = {}) => ({ type: 'line', label, data: g.xs.map((x, i) => ({ x, y: data[i] })), borderColor: color,
    backgroundColor: color, yAxisID: 'y', order: 0, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, spanGaps: false, tension: 0.25, ...extra });
  // Stacked bars per hour: radiators (red) at the bottom, hot water (pale blue) on top.
  const bar = (label, val, color, top) => ({ type: 'bar', label, yAxisID: 'y1', order: 1, stack: 'heat',
    data: hours.map(h => ({ x: h.t + HOUR / 2, y: val(h) || null })), backgroundColor: color,
    borderRadius: h => (top(hours[h.dataIndex]) ? { topLeft: 2, topRight: 2 } : 0), borderSkipped: 'bottom',
    barPercentage: 0.9, categoryPercentage: 1, grouped: false });
  const radBars = bar('Radiateurs', h => h.min - h.dhw, css('--series-heat') + 'aa', h => h && !h.dhw);
  const dhwBars = bar('Eau chaude', h => h.dhw, css('--series-dhw'), h => !!h);
  const ch = put(id, { type: 'bar', options: o, plugins: [slotShade], data: { datasets: [
    line('Intérieur', g.tin, css('--series-in')),
    line('Consigne', g.tset, css('--setpoint'), { borderDash: [5, 4], borderWidth: 1.5, stepped: true, tension: 0 }),
    line('Extérieur', g.out, css('--series-out')),
    radBars, dhwBars ] } });
  ch.$slot = { idx: new Map(g.xs.map((x, i) => [x, i])), t: null };
}

/* ------------------------------------------------------------------ views */
async function renderNow() {
  const st = S.state, lt = st.latest || {};
  $('#now-in').textContent = ok(lt.temp_in) ? nf1.format(lt.temp_in) + '°' : '–';
  $('#now-set').textContent = 'Consigne ' + fT(lt.temp_set);
  $('#now-out').textContent = fT(lt.temp_out);
  const hs = $('#now-heat');
  // Thermostats without relay info (Garza): estimate from switch + temperature vs set point.
  let heating = lt.heating, est = false;
  if (heating == null && lt.temp_in != null && lt.temp_set != null) {
    est = true;
    heating = String(lt.switch).toLowerCase() === 'false' ? 0 : (lt.temp_in < lt.temp_set - 0.2 ? 1 : 0);
  }
  hs.className = 'state ' + (heating === 1 ? 'on' : heating === 0 ? 'off' : '');
  hs.textContent = String(lt.switch).toLowerCase() === 'false' ? 'Thermostat éteint'
    : heating === 1 ? (est ? 'Chauffe (estimée)' : 'Chauffe en cours')
    : heating === 0 ? (est ? 'À l’arrêt (estimé)' : 'À l’arrêt') : 'État inconnu';
  $('#now-age').textContent = lt.ts ? 'Relevé ' + ago(lt.ts) : '';

  const now = Date.now(), midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const a = now - DAY;
  const s = await seriesBetween(a, now);
  const g = resample(s, a, now);
  timeTempChart('c-24h', g, a, now);
  const ti = g.xs.findIndex(x => x >= +midnight);
  const today = statsOf({ tin: g.tin.slice(ti), out: g.out.slice(ti), heat: g.heat.slice(ti) });
  today.heatH = heatHours(s.heat, +midnight, now);
  const em = energyModel(), kwh = kwhOf(today.heatH, em);
  $('#today-heat').textContent = fH(today.heatH);
  $('#today-kwh').textContent = fKwh(kwh);
  $('#today-eur').textContent = fEur(gasEur(kwh));
  $('#today-eur-sub').textContent = daySplit(kwh);
  S.runH = currentRunH(g); renderReminder();
  $('#today-avg').innerHTML = `${fT0(today.tin)} <small>/</small> ${fT0(today.out)}`;
  await renderNowElec();
}

// History window: S.histDays days ending S.histOffset days before today ('all' = everything).
function histWindow() {
  const all = S.daily.filter(d => d.date), first = all[0]?.date || todayIso();
  if (S.histDays === 'all') return { days: all, start: first, end: todayIso(), first };
  const n = +S.histDays, end = new Date(); end.setHours(0, 0, 0, 0); end.setDate(end.getDate() - S.histOffset);
  const start = new Date(end); start.setDate(start.getDate() - (n - 1));
  const s = isoDate(start), e = isoDate(end);
  return { days: all.filter(d => d.date >= s && d.date <= e), start: s, end: e, first };
}
function renderHistory() {
  const w = histWindow(), days = w.days, nav = $('#hist-nav');
  nav.hidden = S.histDays === 'all';
  $('#hist-title').textContent = `${fDayShort(w.start)} – ${fDayShort(w.end)}`;
  $('#hist-next').disabled = S.histOffset <= 0;
  $('#hist-prev').disabled = w.start <= w.first;
  const labels = days.map(d => fDayShort(d.date));
  // One chart, two axes: temperatures (lines, left, °C) and heating hours (bars, right, h).
  const em = energyModel(), o = baseOpts();
  const gr = gasRows('0000', tomorrowIso(), em), est = new Set(gr.filter(d => !d.measured).map(d => d.date)), q = d => est.has(d) ? '≈ ' : '';
  const gasBy = new Map(gr.map(d => [d.date, d.kwh])); // GRDF when known, else estimated
  const maxH = Math.max(1, ...days.map(d => d.heat_h || 0));
  o.scales.y.ticks.callback = v => v + '°';
  const tr = tRange(); applyRange(o.scales.y, tr);
  o.scales.y1 = { position: 'right', grid: { display: false }, border: { display: false },
    ticks: { color: css('--series-heat'), font: { size: 10 }, callback: v => nf1.format(v) + ' h' }, afterFit: s => (s.width = AXIS_W) };
  applyRange(o.scales.y1, niceRange([maxH * 1.15], tr.n, true));
  o.plugins.tooltip.callbacks = { title: it => fDay(days[it[0].dataIndex].date),
    label: it => it.dataset.yAxisID === 'y1'
      ? [` Chauffe : ${fH(it.parsed.y)}`, `   ${q(days[it.dataIndex].date)}${fKwh(gasBy.get(days[it.dataIndex].date))} · ${fEur(gasEur(gasBy.get(days[it.dataIndex].date), days[it.dataIndex].date))}`]
      : ` ${it.dataset.label} : ${fT(it.parsed.y)}` };
  const ln = (label, key, color, extra = {}) => ({ type: 'line', label, data: days.map(d => d[key]), borderColor: color, backgroundColor: color,
    yAxisID: 'y', order: 0, borderWidth: 2, pointRadius: days.length > 40 ? 0 : 3, pointHoverRadius: 5, tension: 0.25, ...extra });
  put('c-hist-temp', { type: 'bar', options: o, plugins: [crosshair, barLabels(fHshort)], data: { labels, datasets: [
    ln('Intérieur moy.', 't_in', css('--series-in')),
    ln('Consigne moy.', 't_set', css('--setpoint'), { borderDash: [5, 4], borderWidth: 1.5, pointRadius: 0 }),
    ln('Extérieur moy.', 't_out', css('--series-out')),
    { type: 'bar', label: 'Chauffe', data: days.map(d => d.heat_h), yAxisID: 'y1', order: 1,
      backgroundColor: css('--series-heat') + 'aa', borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom',
      maxBarThickness: 26, categoryPercentage: .8, barPercentage: .9 } ] } });

  const elecBy = new Map(S.elecDaily.map(d => [d.date, d.kwh]));
  // Electricity per day, same days and same x positions as the chart above (right axis kept for alignment).
  const ek = days.map(d => elecBy.has(d.date) ? elecBy.get(d.date) : null);
  $('#hist-elec-card').hidden = !ek.some(ok);
  if (ek.some(ok)) {
    const eo = baseOpts();
    eo.scales.y.ticks.callback = v => nf0.format(v);
    applyRange(eo.scales.y, niceRange([Math.max(1, ...ek.filter(ok)) * 1.15], tr.n, true));
    eo.scales.y1 = { position: 'right', grid: { display: false }, border: { display: false }, ticks: { display: false }, afterFit: s => (s.width = AXIS_W) };
    eo.plugins.tooltip.callbacks = { title: it => fDay(days[it[0].dataIndex].date),
      label: it => ok(it.parsed.y) ? ` ${fKwh(it.parsed.y)} · ${fEur(elecEur(it.parsed.y, days[it.dataIndex].date))}` : ' pas encore reçu (arrive le lendemain matin)' };
    put('c-hist-elec', { type: 'bar', options: eo, plugins: [crosshair, barLabels(v => ok(v) && v > 0 ? nf1.format(v) : '')], data: { labels, datasets: [
      { type: 'bar', label: 'Électricité', data: ek, yAxisID: 'y', backgroundColor: css('--series-elec') + 'bb', borderRadius: { topLeft: 4, topRight: 4 },
        borderSkipped: 'bottom', maxBarThickness: 26, categoryPercentage: .8, barPercentage: .9 },
      { type: 'line', data: [], yAxisID: 'y1' }] } });
  }
  // Gas per day: GRDF when known, otherwise the estimate. Total = same rule as Conso > Total (both energies known).
  const totBy = new Map(totalRows('0000', tomorrowIso(), em).map(d => [d.date, d.geur + d.eeur]));
  $('#day-list').innerHTML = `<div class="day-row day-head"><span>Jour</span><span class="c">Int.</span><span class="c">Ext.</span><span class="c">Chauffe</span><span class="c">Élec.</span><span class="c">Total</span></div>` +
    [...days, ...(S.histMore ? S.daily.filter(d => d.date && d.date < w.start).slice(-S.histMore) : [])].sort((x, y) => y.date.localeCompare(x.date)).map(d => `<div class="day-row" data-date="${d.date}"><span class="d">${fDay(d.date)}</span>
      <span class="c">${fT0(d.t_in)}<small>${fT0(d.t_in_min)} – ${fT0(d.t_in_max)}</small></span>
      <span class="c">${fT0(d.t_out)}<small>${fT0(d.t_out_min)} – ${fT0(d.t_out_max)}</small></span>
      <span class="c">${fH(d.heat_h)}<small>${q(d.date)}${fKwh(gasBy.get(d.date))}</small>${gasBy.has(d.date) ? `<small class="eur">${q(d.date)}${fEur(gasEur(gasBy.get(d.date), d.date))}</small>` : ''}</span>
      <span class="c">${elecBy.has(d.date) ? `${nf1.format(elecBy.get(d.date))}<small>kWh</small><small class="eur">${fEur(elecEur(elecBy.get(d.date), d.date))}</small>` : '–'}</span>
      <span class="c tot">${totBy.has(d.date) ? q(d.date) + fEur(totBy.get(d.date)) : '–'}</span></div>`).join('');
  const older = S.daily.filter(d => d.date && d.date < w.start).length;
  $('#hist-more').hidden = !S.histMore ? older === 0 : older <= S.histMore;
}

async function renderDay() {
  const date = S.dayDate, d0 = parseDate(date), a = +d0, d1 = new Date(d0); d1.setDate(d1.getDate() + 1);
  const b = Math.min(+d1, Date.now());
  $('#day-title').textContent = d0.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  $('#day-next').disabled = isoDate(d1) > isoDate(new Date());
  const s = await seriesBetween(a, b), g = resample(s, a, b);
  const st = { ...statsOf(g), heatH: heatHours(s.heat, a, b) }, row = S.daily.find(r => r.date === date) || {};
  const heatH = date < todayIso() ? row.heat_h ?? st.heatH : st.heatH ?? row.heat_h, em = energyModel(), grdf = S.gasDaily.find(r => r.date === date);
  const kwh = grdf ? grdf.kwh : date < todayIso() ? gasRows(date, isoDate(d1), em)[0]?.kwh : kwhOf(heatH, em); // GRDF when known, as in the day list
  $('#day-tiles').innerHTML = [
    ['Intérieur moy.', fT(row.t_in ?? st.tin), `${fT0(st.tinMin)} – ${fT0(st.tinMax)}`],
    ['Extérieur moy.', fT(row.t_out ?? st.out), `${fT0(st.outMin)} – ${fT0(st.outMax)}`],
    ['Chauffe', fH(heatH), ok(heatH) ? nf0.format(heatH / 24 * 100) + ' % du temps' : ''],
    [grdf ? 'Gaz · mesuré' : 'Gaz · estimé', (grdf ? '' : '≈ ') + fKwh(kwh), `${fEur(gasEur(kwh, date))}${daySplit(kwh, date) ? ' <small>(' + daySplit(kwh, date) + ')</small>' : ''}`],
  ].map(([l, v, s]) => `<div class="tile"><div class="label">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
  timeTempChart('c-day', g, a, +d1);
  elecDayChart(a, +d1, date);
}

function groupKey(date, g) {
  const d = parseDate(date);
  if (g === 'month') return date.slice(0, 7);
  if (g === 'week') { const m = new Date(d); m.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDate(m); }
  return date;
}
// Chart start pulled back to the first day of its week or month, so that the first bar is a full one.
function groupStart(date, g) {
  if (!date || date === '0000' || g === 'day') return date;
  return g === 'month' ? date.slice(0, 7) + '-01' : groupKey(date, g);
}
function groupLabel(k, g) {
  if (g === 'month') { const [y, m] = k.split('-'); return new Date(+y, +m - 1, 1).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit' }); }
  if (g === 'week') return 'sem. ' + fDayShort(k);
  return fDayShort(k);
}

// Unit of the gas and electricity bars (shared by both charts): updates the switch and the axis title, true when euros.
function barUnit(id) {
  const eur = S.barUnit === 'eur';
  $$(`#${id}-unit button`).forEach(b => b.classList.toggle('on', b.dataset.u === S.barUnit));
  $(`#${id}-axis`).textContent = eur ? '€' : 'kWh';
  return eur;
}
function renderConso() {
  $('#conso-gas').hidden = S.energy !== 'gas'; $('#conso-elec').hidden = S.energy !== 'elec'; $('#conso-total').hidden = S.energy !== 'total';
  $$('#energy-seg button').forEach(b => b.classList.toggle('on', b.dataset.energy === S.energy));
  // Range chips sit next to what they drive: in Total, under the usage card (which has its own month/year period).
  const chips = $('.chips[data-range="conso"]');
  if (S.energy === 'total') $('#total-tiles').before(chips); else $('#energy-seg').after(chips);
  if (S.energy === 'elec') { renderElec(); return; }
  if (S.energy === 'total') { renderTotal(); return; }
  const days = rangeDays(S.consoDays).filter(d => ok(d.heat_h)), em = energyModel();
  const base = +S.cfg.dju_base || 18, gdays = gasRows(rangeStart(S.consoDays), tomorrowIso(), em);
  const H = days.reduce((s, d) => s + d.heat_h, 0), kwh = gdays.reduce((s, d) => s + d.kwh, 0), gc = costOf('gas', gdays);
  const nMes = gdays.filter(d => d.measured).length, nEst = gdays.length - nMes;
  const dd = gdays.filter(d => ok(d.dju) && d.date < todayIso()), dju = dd.reduce((s, d) => s + d.dju, 0), kwhDju = dd.reduce((s, d) => s + d.kwh, 0);
  $('#conso-tiles').innerHTML = [
    ['Chauffe', fH(H), `${days.length} jour${days.length > 1 ? 's' : ''} suivi${days.length > 1 ? 's' : ''} par le thermostat`],
    ['Énergie', fKwh(kwh), nMes ? `${nMes} j mesurés GRDF${nEst ? ` · ${nEst} j estimés` : ''}` : (em.calibrated ? 'estimée, calée sur compteur' : 'estimée, modèle chaudière')],
    ['Coût', fEur(gc.eur), splitTxt('gas', gc) || priceTxt('gas')],
    ['kWh par DJU', dju > 0 ? nf1.format(kwhDju / dju) : '–', `${nf0.format(dju)} DJU (base ${base})`],
  ].map(([l, v, s]) => `<div class="tile"><div class="label">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');

  const groups = new Map(), inBy = new Map(S.daily.map(d => [d.date, d.t_in]));
  gdays.forEach(d => { const k = groupKey(d.date, S.group); const o = groups.get(k) || { h: 0, n: 0, ts: 0, tn: 0, is: 0, in: 0, mes: 0, est: 0, eur: 0 }; o.h += d.heat_h || 0; o.n++; o.eur += gasEur(d.kwh, d.date);
    const ti = inBy.get(d.date); if (ok(ti)) { o.is += ti; o.in++; }
    if (d.measured) o.mes += d.kwh; else o.est += d.kwh;
    if (ok(d.t_out)) { o.ts += d.t_out; o.tn++; } groups.set(k, o); });
  const eur = barUnit('conso'), val = k => { const g = groups.get(k); return eur ? g.eur : g.mes + g.est; };
  const keys = [...groups.keys()].sort();
  const o = baseOpts();
  o.scales.y.ticks.callback = v => nf0.format(v);
  const tr = tRange();
  applyRange(o.scales.y, niceRange(keys.map(k => val(k) * 1.15), tr.n, true));
  o.scales.y1 = { position: 'right', grid: { display: false }, border: { display: false },
    ticks: { color: css('--series-out'), font: { size: 10 }, callback: v => v + '°' }, afterFit: s => (s.width = AXIS_W) };
  applyRange(o.scales.y1, tr);
  o.plugins.tooltip.callbacks = { label: it => { const g = groups.get(keys[it.dataIndex]);
    return it.dataset.yAxisID === 'y1' ? ` ${it.dataset.label} : ${fT(it.parsed.y)}`
      : [` ${fKwh(g.mes + g.est)} · ${fEur(g.eur)}`,
        ...(g.mes && g.est ? [` dont mesuré GRDF : ${fKwh(g.mes)}`, ` dont estimé : ${fKwh(g.est)}`] : [g.mes ? ' Mesuré GRDF' : ' Estimé']),
        ...(g.h ? [` Chauffe : ${fH(g.h)}`] : [])]; } };
  put('c-conso', { type: 'bar', options: o, plugins: [crosshair, barLabels(v => v > 0 ? nf0.format(v) : '')], data: { labels: keys.map(k => groupLabel(k, S.group)), datasets: [
    { type: 'line', label: 'Intérieur moy.', yAxisID: 'y1', order: 0, data: keys.map(k => { const g = groups.get(k); return g.in ? g.is / g.in : null; }),
      borderColor: css('--series-in'), backgroundColor: css('--series-in'), borderWidth: 2, pointRadius: keys.length > 40 ? 0 : 3, tension: 0.25, spanGaps: true },
    { type: 'line', label: 'Ext. moyenne', yAxisID: 'y1', order: 0, data: keys.map(k => { const g = groups.get(k); return g.tn ? g.ts / g.tn : null; }),
      borderColor: css('--series-out'), backgroundColor: css('--series-out'), borderWidth: 2, pointRadius: keys.length > 40 ? 0 : 3, tension: 0.25 },
    { type: 'bar', label: eur ? '€' : 'kWh', yAxisID: 'y', order: 1,
    data: keys.map(val),
    backgroundColor: keys.map(k => css('--series-heat') + (groups.get(k).est ? '55' : 'aa')), borderRadius: { topLeft: 4, topRight: 4 },
    borderSkipped: 'bottom', maxBarThickness: 28, categoryPercentage: .8, barPercentage: .9 }] } });
  $('#conso-method').textContent = (nMes ? 'Barres pleines = consommation mesurée par le compteur (GRDF). Barres claires = jours pas encore transmis, estimés. ' : '') + (em.calibrated
    ? `Estimation = heures de chauffe × ${nf1.format(em.kw)} kW (puissance moyenne mesurée grâce au compteur).`
    : `Estimation = heures de chauffe × ${nf1.format(+S.cfg.boiler_kw)} kW × ${nf0.format((+S.cfg.load_factor) * 100)} % de charge. Ajoute des relevés compteur pour la caler.`);

  const pts = gdays.filter(d => ok(d.dju) && d.date < todayIso() && (d.measured || (d.coverage ?? 1) > 0.8));
  const so = baseOpts();
  so.interaction = { mode: 'nearest', intersect: true };
  so.scales.x = { ...so.scales.x, type: 'linear', title: { display: true, text: 'DJU (froid du jour)', color: css('--text-secondary'), font: { size: 10 } },
    grid: { color: css('--grid') } };
  so.scales.y.title = { display: true, text: 'kWh', color: css('--text-secondary'), font: { size: 10 } };
  so.plugins.tooltip.callbacks = { title: it => fDay(pts[it[0].dataIndex].date),
    label: it => ` ${nf1.format(it.parsed.x)} DJU · ${fKwh(it.parsed.y)}` };
  put('c-dju', { type: 'scatter', options: so, data: { datasets: [{ label: 'Jours', data: pts.map(d => ({ x: d.dju, y: d.kwh })),
    backgroundColor: pts.map(d => css('--series-heat') + (d.measured ? 'b3' : '55')), borderColor: css('--surface-1'), borderWidth: 2, pointRadius: 5, pointHoverRadius: 7 }] } });

  renderCompare(em);
  renderEstimate(em);
  renderMeter(em);
}

// Same-length period just before the selected one, compared on heating, energy, cost and cold.
function periodStats(days) {
  const hd = days.filter(d => ok(d.heat_h) && d.coverage > 0.95), kwh = days.reduce((s, d) => s + d.kwh, 0);
  const outs = days.map(d => d.t_out).filter(ok), dd = days.filter(d => ok(d.dju)), dju = dd.reduce((s, d) => s + d.dju, 0);
  return { n: days.length, mes: days.filter(d => d.measured).length, heatPerDay: hd.length ? hd.reduce((s, d) => s + d.heat_h, 0) / hd.length : null,
    kwh, eur: costOf('gas', days).eur, out: outs.length ? outs.reduce((a, b) => a + b, 0) / outs.length : null,
    dju, perDju: dju > 0 ? dd.reduce((s, d) => s + d.kwh, 0) / dju : null };
}
function renderCompare(em) {
  const box = $('#compare'), sel = S.consoDays;
  if (sel === 'all') { box.innerHTML = '<p class="hint">Choisis 7 j, 30 j ou Saison pour comparer avec la période précédente.</p>'; return; }
  const w = comparePeriods(sel), cur = gasRows(w.from, w.to, em);
  if (!cur.length) { box.innerHTML = '<p class="hint">Pas encore de données sur cette période.</p>'; return; }
  const prev = gasRows(w.prev, w.from, em);
  if (!prev.length) { box.innerHTML = '<p class="hint">Pas encore de période précédente à comparer.</p>'; return; }
  const a = periodStats(prev), b = periodStats(cur);
  const pct = (x, y) => ok(x) && ok(y) && x ? (y >= x ? '+' : '') + nf0.format((y / x - 1) * 100) + ' %' : '–';
  const cls = (x, y) => ok(x) && ok(y) && x ? (y > x ? 'up' : y < x ? 'down' : '') : '';
  const row = (l, x, y, f, good = 'down') => `<tr><td>${l}</td><td>${f(x)}</td><td>${f(y)}</td><td class="${cls(x, y) === good ? 'good' : cls(x, y) ? 'bad' : ''}">${pct(x, y)}</td></tr>`;
  const perDay = (s, k) => s[k] / Math.max(1, s.n);
  box.innerHTML = `<table class="periods"><tr><th></th><th>Avant<br>${a.n} j</th><th>Après<br>${b.n} j</th><th>Écart</th></tr>
    ${row('Chauffe / jour', a.heatPerDay, b.heatPerDay, fH)}
    ${row('Énergie / jour', perDay(a, 'kwh'), perDay(b, 'kwh'), fKwh)}
    ${row('Coût / jour', perDay(a, 'eur'), perDay(b, 'eur'), fEur)}
    <tr><td>Ext. moyenne</td><td>${fT0(a.out)}</td><td>${fT0(b.out)}</td><td>${dT(a.out, b.out)}</td></tr>
    ${row('kWh par DJU', a.perDju, b.perDju, v => ok(v) ? nf1.format(v) : '–')}</table>
    <p class="hint">${ok(a.perDju) && ok(b.perDju) ? `À froid égal, tu consommes <b>${pct(a.perDju, b.perDju)}</b> par rapport à la période précédente.` : 'Comparaison à froid égal disponible quand les deux périodes ont des DJU.'} Énergie mesurée par GRDF (${a.mes + b.mes} j), sinon estimée (${a.n + b.n - a.mes - b.mes} j).</p>`;
}
// Bill estimate, like the supplier app: this month so far, end-of-month projection, contract reference.
/* ------------------------------------------------------------------ electricity (Linky) */
function elecRange(sel) {
  if (sel === 'all') return S.elecDaily;
  const first = rangeDays(sel)[0]?.date, today = new Date(); today.setHours(0, 0, 0, 0);
  let s = first;
  if (sel !== 'season') { const d = new Date(today); d.setDate(d.getDate() - (+sel - 1)); s = isoDate(d); }
  return S.elecDaily.filter(d => d.date >= (s || '0000'));
}
// 30-min Linky curve of the last 14 days -> base load (W): power that never stops (fridge, box, standby).
async function baseLoadW() {
  const b = Date.now(), a = b - 14 * DAY, keys = new Set([monthKey(a), monthKey(b)]);
  const w = (await Promise.all([...keys].map(getMonth))).flatMap(p => p.elec || []).filter(r => +r.ts >= a).map(r => +r.w).filter(Number.isFinite).sort((x, y) => x - y);
  return w.length >= 48 ? w[Math.floor(w.length * 0.1)] : null;
}
async function renderElec() {
  const box = $('#conso-elec');
  if (!S.elecDaily.length) {
    $('#elec-tiles').innerHTML = ''; $('#elec-chart-card').hidden = true; $('#elec-estimate-card').hidden = true;
    $('#elec-empty').hidden = false; return;
  }
  $('#elec-empty').hidden = true; $('#elec-chart-card').hidden = false; $('#elec-estimate-card').hidden = false;
  const days = elecRange(S.consoDays), kwh = days.reduce((s, d) => s + d.kwh, 0), n = days.length, ec = costOf('elec', days);
  const base = await baseLoadW();
  $('#elec-tiles').innerHTML = [
    ['Électricité', fKwh(kwh), `${n} jour${n > 1 ? 's' : ''} · compteur Linky`],
    ['Coût', fEur(ec.eur), splitTxt('elec', ec) || priceTxt('elec')],
    ['Par jour', fKwh(n ? kwh / n : null), n ? fEur(ec.eur / n) + ' / jour' : ''],
    ['Talon', ok(base) ? nf0.format(base) + ' W' : '–', ok(base) ? `≈ ${fKwh(base * 24 / 1000)} / jour en continu` : 'courbe 30 min pas encore reçue'],
  ].map(([l, v, s]) => `<div class="tile"><div class="label">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');

  const outBy = outDaily(), inBy = new Map(S.daily.map(d => [d.date, d.t_in]));
  const groups = new Map(), from = groupStart(days[0]?.date, S.elecGroup);
  S.elecDaily.filter(d => d.date >= from && (S.elecGroup !== 'day' || days.includes(d))).forEach(d => { const k = groupKey(d.date, S.elecGroup); const o = groups.get(k) || { kwh: 0, eur: 0, n: 0, ts: 0, tn: 0, is: 0, in: 0 }; o.kwh += d.kwh; o.eur += elecEur(d.kwh, d.date); o.n++;
    const t = outBy.get(d.date); if (ok(t)) { o.ts += t; o.tn++; }
    const ti = inBy.get(d.date); if (ok(ti)) { o.is += ti; o.in++; } groups.set(k, o); });
  const eur = barUnit('elec'), val = k => eur ? groups.get(k).eur : groups.get(k).kwh;
  const keys = [...groups.keys()].sort(), o = baseOpts(), tr = tRange();
  o.scales.y.ticks.callback = v => nf0.format(v);
  applyRange(o.scales.y, niceRange(keys.map(k => val(k) * 1.15), tr.n, true));
  o.scales.y1 = { position: 'right', grid: { display: false }, border: { display: false },
    ticks: { color: css('--series-out'), font: { size: 10 }, callback: v => v + '°' }, afterFit: s => (s.width = AXIS_W) };
  applyRange(o.scales.y1, tr);
  o.plugins.tooltip.callbacks = { label: it => { const g = groups.get(keys[it.dataIndex]);
    return it.dataset.yAxisID === 'y1' ? ` ${it.dataset.label} : ${fT(it.parsed.y)}` : ` ${fKwh(g.kwh)} · ${fEur(g.eur)}`; } };
  put('c-elec', { type: 'bar', options: o, plugins: [crosshair, barLabels(v => v > 0 ? (v < 100 ? nf1 : nf0).format(v) : '')], data: { labels: keys.map(k => groupLabel(k, S.elecGroup)), datasets: [
    { type: 'line', label: 'Intérieur moy.', yAxisID: 'y1', order: 0, data: keys.map(k => { const g = groups.get(k); return g.in ? g.is / g.in : null; }),
      borderColor: css('--series-in'), backgroundColor: css('--series-in'), borderWidth: 2, pointRadius: keys.length > 40 ? 0 : 3, tension: 0.25, spanGaps: true },
    { type: 'line', label: 'Extérieur moy.', yAxisID: 'y1', order: 0, data: keys.map(k => { const g = groups.get(k); return g.tn ? g.ts / g.tn : null; }),
      borderColor: css('--series-out'), backgroundColor: css('--series-out'), borderWidth: 2, pointRadius: keys.length > 40 ? 0 : 3, tension: 0.25 },
    { type: 'bar', label: eur ? '€' : 'kWh', yAxisID: 'y', order: 1, data: keys.map(val), backgroundColor: css('--series-elec') + 'bb',
      borderRadius: { topLeft: 4, topRight: 4 }, borderSkipped: 'bottom', maxBarThickness: 28, categoryPercentage: .8, barPercentage: .9 }] } });

  // Month estimate, electricity alone and gas + electricity.
  const now = new Date(), mk = todayIso().slice(0, 7), monthDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const mine = S.elecDaily.filter(d => d.date.startsWith(mk)), soFar = mine.reduce((s, d) => s + d.kwh, 0);
  const recent = S.elecDaily.slice(-7), avg = recent.length ? recent.reduce((s, d) => s + d.kwh, 0) / recent.length : null;
  const month = ok(avg) ? soFar + avg * (monthDays - mine.length) : null;
  const line = (l, k, eur, note) => `<tr><td>${l}${note ? `<span class="note">${note}</span>` : ''}</td><td>${fKwh(k)}</td><td><b>${fEur(eur)}</b></td></tr>`;
  $('#elec-estimate').innerHTML = `<table class="periods"><tr><th></th><th>Énergie</th><th>Coût</th></tr>
    ${line(`${now.toLocaleDateString('fr-FR', { month: 'long' }).replace(/^./, c => c.toUpperCase())} à ce jour`, soFar, elecEur(soFar, todayIso(), mine.length), `${mine.length} jour${mine.length > 1 ? 's' : ''} relevé${mine.length > 1 ? 's' : ''} (jusqu'à hier)`)}
    ${ok(month) ? line('Fin du mois', month, elecEur(month, todayIso(), monthDays), `rythme des ${recent.length} derniers jours`) : ''}
    </table>
    <p class="hint">Coût = ${priceTxt('elec')}. Données du compteur Linky, celles de la veille arrivent chaque matin vers 8 h.</p>`;
}
// Gas this month: days so far (GRDF measured or estimated) + the rest at the pace of the last 7 complete days.
function gasMonth(em) {
  const now = new Date(), mk = todayIso().slice(0, 7), monthDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const mine = gasRows(mk + '-01', tomorrowIso(), em), kwhSoFar = mine.reduce((s, d) => s + d.kwh, 0);
  const back = new Date(); back.setDate(back.getDate() - 40);
  const recent = gasRows(isoDate(back), todayIso(), em).slice(-7);
  const avg = recent.length ? recent.reduce((s, d) => s + d.kwh, 0) / recent.length : null;
  // Projection = complete days + every other day of the month (today included) at the recent pace.
  const full = mine.filter(d => d.date < todayIso());
  return { mine, recent, kwhSoFar, kwhMonth: ok(avg) ? full.reduce((s, d) => s + d.kwh, 0) + avg * (monthDays - full.length) : null };
}
/* ------------------------------------------------------------------ gas + electricity */
function elecMonth() {
  const now = new Date(), mk = todayIso().slice(0, 7), monthDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const mine = S.elecDaily.filter(d => d.date.startsWith(mk)), soFar = mine.reduce((s, d) => s + d.kwh, 0);
  const recent = S.elecDaily.slice(-7), avg = recent.length ? recent.reduce((s, d) => s + d.kwh, 0) / recent.length : null;
  return { mine, soFar, month: ok(avg) ? soFar + avg * (monthDays - mine.length) : null, monthDays };
}
// Days where both meters are known: gas (GRDF or estimate) and electricity (Linky). Costs include both subscriptions.
function totalRows(from, to, em) {
  const elecBy = new Map(S.elecDaily.filter(d => d.date >= from && d.date < to).map(d => [d.date, d.kwh]));
  return gasRows(from, to, em).filter(d => elecBy.has(d.date)).map(d => {
    const ekwh = elecBy.get(d.date);
    return { ...d, ekwh, geur: gasEur(d.kwh, d.date), eeur: elecEur(ekwh, d.date) };
  });
}
// Total printed above a stack of bars.
function stackTotals(fmt) {
  return { id: 'stackTotals', afterDatasetsDraw(c) {
    const bars = c.data.datasets.map((ds, di) => [ds, di]).filter(([ds, di]) => (ds.type || c.config.type) === 'bar' && c.isDatasetVisible(di));
    const n = c.data.labels.length; if (!bars.length || n > 16) return;
    const ctx = c.ctx; ctx.save(); ctx.font = '600 10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillStyle = css('--text-primary');
    for (let i = 0; i < n; i++) {
      const sum = bars.reduce((s, [ds]) => s + (ds.data[i] || 0), 0);
      const top = Math.min(...bars.map(([, di]) => c.getDatasetMeta(di).data[i]?.y ?? Infinity));
      const t = fmt(sum); if (t && Number.isFinite(top)) ctx.fillText(t, c.getDatasetMeta(bars[0][1]).data[i].x, top - 2);
    }
    ctx.restore();
  } };
}
function renderTotal() {
  renderUsage().catch(e => console.error(e));
  const em = energyModel(), start = rangeStart(S.consoDays), rows = totalRows(start, tomorrowIso(), em), n = rows.length;
  const sum = k => rows.reduce((s, d) => s + d[k], 0);
  const G = sum('geur'), E = sum('eeur'), gk = sum('kwh'), ek = sum('ekwh'), T = G + E;
  const share = v => T ? nf0.format(v / T * 100) + ' %' : '–';
  $('#total-tiles').innerHTML = !n ? '' : [
    ['Total', fEur(T), `${fKwh(gk + ek)} · ${n} jour${n > 1 ? 's' : ''}`],
    ['Gaz', fEur(G), `${share(G)} du total · ${fKwh(gk)}`],
    ['Électricité', fEur(E), `${share(E)} du total · ${fKwh(ek)}`],
    ['Par jour', fEur(T / n), `gaz ${fEur(G / n)} · élec. ${fEur(E / n)}`],
  ].map(([l, v, s]) => `<div class="tile"><div class="label">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
  $('#total-empty').hidden = !!n; $('#total-chart-card').hidden = !n;

  const eur = S.totalUnit === 'eur', fv = v => eur ? fEur(v) : fKwh(v);
  $$('#total-unit button').forEach(b => b.classList.toggle('on', b.dataset.u === S.totalUnit));
  $('#total-axis').textContent = eur ? '€' : 'kWh';
  const groups = new Map();
  const crows = S.totalGroup === 'day' ? rows : totalRows(groupStart(start, S.totalGroup), tomorrowIso(), em);
  crows.forEach(d => { const k = groupKey(d.date, S.totalGroup); const o = groups.get(k) || { g: 0, e: 0, n: 0, ts: 0, tn: 0, est: 0 };
    o.g += eur ? d.geur : d.kwh; o.e += eur ? d.eeur : d.ekwh; o.n++; if (!d.measured) o.est++;
    if (ok(d.t_out)) { o.ts += d.t_out; o.tn++; } groups.set(k, o); });
  const keys = [...groups.keys()].sort(), o = baseOpts(), tr = tRange();
  o.scales.x.stacked = true; o.scales.y.stacked = true;
  o.scales.y.ticks.callback = v => nf0.format(v);
  applyRange(o.scales.y, niceRange(keys.map(k => (groups.get(k).g + groups.get(k).e) * 1.15), tr.n, true));
  o.scales.y1 = { position: 'right', grid: { display: false }, border: { display: false },
    ticks: { color: css('--series-out'), font: { size: 10 }, callback: v => v + '°' }, afterFit: s => (s.width = AXIS_W) };
  applyRange(o.scales.y1, tr);
  o.plugins.tooltip.callbacks = {
    label: it => it.dataset.yAxisID === 'y1' ? ` ${it.dataset.label} : ${fT(it.parsed.y)}` : ` ${it.dataset.label} : ${fv(it.parsed.y)}`,
    footer: it => { const g = groups.get(keys[it[0].dataIndex]); return g ? `Total : ${fv(g.g + g.e)}${g.est ? ` (gaz estimé ${g.est} j)` : ''}` : ''; } };
  const bar = (label, k, color) => ({ type: 'bar', label, yAxisID: 'y', order: 1, stack: 's', data: keys.map(x => groups.get(x)[k]),
    backgroundColor: color, borderSkipped: 'bottom', maxBarThickness: 28, categoryPercentage: .8, barPercentage: .9 });
  put('c-total', { type: 'bar', options: o, plugins: [crosshair, stackTotals(v => v > 0 ? nf0.format(v) : '')], data: { labels: keys.map(k => groupLabel(k, S.totalGroup)), datasets: [
    { type: 'line', label: 'Extérieur moy.', yAxisID: 'y1', order: 0, data: keys.map(k => { const g = groups.get(k); return g.tn ? g.ts / g.tn : null; }),
      borderColor: css('--series-out'), backgroundColor: css('--series-out'), borderWidth: 2, pointRadius: keys.length > 40 ? 0 : 3, tension: 0.25 },
    bar('Gaz', 'g', css('--series-heat') + 'aa'),
    { ...bar('Électricité', 'e', css('--series-elec') + 'bb'), borderRadius: { topLeft: 4, topRight: 4 } }] } });

  // Bill: this month so far and end-of-month projection, per energy and together.
  const now = new Date(), today = now.getDate(), gm = gasMonth(em), el = elecMonth(), md = el.monthDays;
  const gNow = gasEur(gm.kwhSoFar, todayIso(), today), gEnd = ok(gm.kwhMonth) ? gasEur(gm.kwhMonth, todayIso(), md) : null;
  const eNow = elecEur(el.soFar, todayIso(), el.mine.length), eEnd = ok(el.month) ? elecEur(el.month, todayIso(), md) : null;
  const cell = (e, k) => `<td><b>${fEur(e)}</b><span class="note">${fKwh(k)}</span></td>`;
  const both = (a, b) => ok(a) && ok(b) ? a + b : null;
  $('#total-estimate').innerHTML = `<table class="periods"><tr><th></th><th>${now.toLocaleDateString('fr-FR', { month: 'long' }).replace(/^./, c => c.toUpperCase())} à ce jour</th><th>Fin du mois</th></tr>
    <tr><td>Gaz</td>${cell(gNow, gm.kwhSoFar)}${cell(gEnd, gm.kwhMonth)}</tr>
    <tr><td>Électricité</td>${cell(eNow, el.soFar)}${cell(eEnd, el.month)}</tr>
    <tr><td><b>Total</b></td>${cell(both(gNow, eNow), both(gm.kwhSoFar, el.soFar))}${cell(both(gEnd, eEnd), both(gm.kwhMonth, el.month))}</tr></table>
    <p class="hint">Abonnements compris. Gaz : jours mesurés par GRDF, sinon estimés. Électricité : compteur Linky jusqu'à hier. Fin du mois au rythme des 7 derniers jours.</p>`;

  // Same-length period just before.
  const box = $('#total-compare'), sel = S.consoDays;
  if (sel === 'all') { box.innerHTML = '<p class="hint">Choisis 7 j, 30 j ou Saison pour comparer avec la période précédente.</p>'; return; }
  const w = comparePeriods(sel), prev = totalRows(w.prev, w.from, em), cur = totalRows(w.from, w.to, em);
  if (!cur.length || !prev.length) { box.innerHTML = '<p class="hint">Pas encore de période précédente avec les deux compteurs.</p>'; return; }
  const st = r => { const m = r.length, s = k => r.reduce((a, d) => a + d[k], 0), outs = r.map(d => d.t_out).filter(ok);
    return { m, g: s('geur') / m, e: s('eeur') / m, t: (s('geur') + s('eeur')) / m, k: (s('kwh') + s('ekwh')) / m, out: outs.length ? outs.reduce((a, b) => a + b, 0) / outs.length : null }; };
  const a = st(prev), b = st(cur);
  const pct = (x, y) => ok(x) && ok(y) && x ? (y >= x ? '+' : '') + nf0.format((y / x - 1) * 100) + ' %' : '–';
  const cls = (x, y, good) => !(ok(x) && ok(y) && x) || x === y ? '' : ((y < x) === (good === 'down') ? 'good' : 'bad');
  const row = (l, x, y, f, good = 'down') => `<tr><td>${l}</td><td>${f(x)}</td><td>${f(y)}</td><td class="${cls(x, y, good)}">${pct(x, y)}</td></tr>`;
  box.innerHTML = `<table class="periods"><tr><th></th><th>Avant<br>${a.m} j</th><th>Après<br>${b.m} j</th><th>Écart</th></tr>
    ${row('Gaz / jour', a.g, b.g, fEur)}${row('Électricité / jour', a.e, b.e, fEur)}${row('<b>Total / jour</b>', a.t, b.t, fEur)}
    ${row('Énergie / jour', a.k, b.k, fKwh)}<tr><td>Ext. moyenne</td><td>${fT0(a.out)}</td><td>${fT0(b.out)}</td><td>${dT(a.out, b.out)}</td></tr></table>`;
}
/* ------------------------------------------------------------------ house: contracts, meters, equipment */
const HOUSE_GROUPS = ['Logement', 'Contrats', 'Compteurs', 'Chauffage', 'Électroménager et multimédia', 'Maison connectée', 'Autres'];
async function loadHouse() {
  if (S.house) return S.house;
  const t = await readFile('house.json').catch(() => null);
  S.house = t ? JSON.parse(t) : { items: [] };
  return S.house;
}
async function saveHouse(msg) { await writeFile('house.json', JSON.stringify(S.house, null, 1) + '\n', msg); }
function houseAuto(it) {
  if (it.auto === 'elec') return [['Prix', `${nf5.format(tariff('elec').price)} € TTC / kWh`], ['Abonnement', `${nf2.format(tariff('elec').sub / 12)} € TTC / mois`]];
  if (it.auto === 'gas') return [['Prix', `${nf5.format(tariff('gas').price)} € TTC / kWh`], ['Abonnement', `${nf2.format(tariff('gas').sub / 12)} € TTC / mois`]];
  return [];
}
async function renderHouse() {
  const box = $('#house-list');
  try { await loadHouse(); } catch (e) { box.innerHTML = `<p class="hint">${esc(e.message)}</p>`; return; }
  const items = S.house.items || [], groups = [...new Set([...HOUSE_GROUPS, ...items.map(i => i.group)])];
  box.innerHTML = groups.filter(g => items.some(i => i.group === g)).map(g => `<h2>${esc(g)}</h2>` + items.filter(i => i.group === g).map(it => {
    if (S.houseEdit === it.id) return houseForm(it, groups);
    const rows = [...(it.fields || []), ...houseAuto(it)];
    return `<div class="card house-card"><div class="card-head"><h3>${esc(it.title)}</h3><button class="btn ghost small" data-edit="${esc(it.id)}">Modifier</button></div>
      ${rows.length ? `<dl class="kv">${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>` : ''}
      ${it.notes ? `<p class="hint">${esc(it.notes).replace(/\n/g, '<br>')}</p>` : ''}</div>`;
  }).join('')).join('') + (S.houseEdit === 'new' ? houseForm({ id: 'new', group: 'Autres', title: '', fields: [], notes: '' }, groups) : '');
  $('#house-add').hidden = S.houseEdit === 'new';
}
function houseForm(it, groups) {
  return `<form class="card form house-form" data-id="${esc(it.id)}">
    <label>Nom<input name="title" required value="${esc(it.title)}"></label>
    <label>Rubrique<input name="group" list="house-groups" value="${esc(it.group)}"></label>
    <datalist id="house-groups">${groups.map(g => `<option value="${esc(g)}">`).join('')}</datalist>
    <label>Informations <span class="hint inline">une par ligne : Nom : valeur</span><textarea name="fields" rows="7">${esc((it.fields || []).map(([k, v]) => `${k} : ${v}`).join('\n'))}</textarea></label>
    <label>Notes<textarea name="notes" rows="3">${esc(it.notes || '')}</textarea></label>
    <div class="row-actions"><button class="btn" type="submit">Enregistrer</button><button class="btn ghost" type="button" data-cancel>Annuler</button>
      ${it.id !== 'new' ? '<button class="btn ghost danger" type="button" data-delete>Supprimer</button>' : ''}</div></form>`;
}
function houseEvents() {
  const box = $('#house-list');
  box.addEventListener('click', async e => {
    const ed = e.target.closest('[data-edit]'); if (ed) { S.houseEdit = ed.dataset.edit; renderHouse(); return; }
    if (e.target.closest('[data-cancel]')) { S.houseEdit = null; renderHouse(); return; }
    if (e.target.closest('[data-delete]')) {
      const id = e.target.closest('form').dataset.id, it = S.house.items.find(i => i.id === id);
      if (!it || !confirm(`Supprimer « ${it.title} » ?`)) return;
      const before = S.house.items; S.house.items = before.filter(i => i.id !== id);
      try { await saveHouse('house: remove ' + it.title); S.houseEdit = null; renderHouse(); toast('Supprimé.'); }
      catch (err) { S.house.items = before; toast(err.message, 5000); }
    }
  });
  box.addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, id = f.dataset.id;
    const fields = f.fields.value.split('\n').map(l => l.trim()).filter(Boolean).map(l => { const i = l.indexOf(':'); return i > 0 ? [l.slice(0, i).trim(), l.slice(i + 1).trim()] : ['', l]; });
    const data = { title: f.title.value.trim(), group: f.group.value.trim() || 'Autres', fields, notes: f.notes.value.trim() };
    const before = JSON.parse(JSON.stringify(S.house));
    if (id === 'new') S.house.items.push({ id: 'h' + Date.now().toString(36), ...data });
    else Object.assign(S.house.items.find(i => i.id === id), data);
    try { await saveHouse('house: ' + data.title); S.houseEdit = null; renderHouse(); toast('Enregistré.'); }
    catch (err) { S.house = before; toast(err.message, 5000); }
  });
  $('#house-add').addEventListener('click', () => { S.houseEdit = 'new'; renderHouse(); });
}

/* ------------------------------------------------------------------ usage breakdown */
// Gas used without heating (hot water + cooking): median of the summer days measured by GRDF.
function gasBaseKwh() {
  const v = S.gasDaily.filter(d => /-0[6-9]-/.test(d.date)).map(d => d.kwh).sort((a, b) => a - b);
  return v.length >= 20 ? v[Math.floor(v.length / 2)] : 2;
}
function usagePeriod() {
  if (S.usageMode === 'year') { const y = +S.usageMonth.slice(0, 4); return { from: `${y}-01-01`, to: `${y + 1}-01-01`, label: String(y) }; }
  const [y, m] = S.usageMonth.split('-').map(Number);
  return { from: `${S.usageMonth}-01`, to: isoDate(new Date(y, m, 1)),
    label: new Date(y, m - 1, 1).toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }).replace(/^./, c => c.toUpperCase()) };
}
// Electricity split from the 30-min Linky curve: base load (always on), big appliances (more than 800 W above
// the base load for half an hour: oven, hob, washing), the rest (lighting, multimedia, small use).
async function elecSplit(from, to, days) {
  const a = +parseDate(from), b = +parseDate(to), keys = new Set([monthKey(Date.now() - 14 * DAY), monthKey(Date.now())]);
  for (let t = a; t < b; t += 27 * DAY) keys.add(monthKey(t));
  keys.add(monthKey(b - 1));
  const curve = (await Promise.all([...keys].map(getMonth))).flatMap(p => p.elec || []).map(r => [+r.ts, +r.w]).filter(r => Number.isFinite(r[1]));
  if (curve.length < 48) return null;
  const p10 = w => { const s = [...w].sort((x, y) => x - y); return s[Math.floor(s.length * 0.1)]; };
  const inP = curve.filter(([t]) => t >= a && t < b);
  const base = p10(inP.length >= 48 * 5 ? inP.map(r => r[1]) : curve.map(r => r[1]));
  const byDay = new Map();
  curve.forEach(([t, w]) => { const k = isoDate(new Date(t)); const o = byDay.get(k) || { big: 0, n: 0 }; o.n++;
    if (w - base > 800) o.big += (w - base) * 0.5 / 1000; byDay.set(k, o); });
  let ratioBig = 0, ratioN = 0;
  byDay.forEach((o, k) => { if (o.n >= 44) { const d = S.elecDaily.find(x => x.date === k); const rest = d ? d.kwh - base * 24 / 1000 : 0;
    if (rest > 0) { ratioBig += Math.min(o.big, rest) / rest; ratioN++; } } });
  ratioBig = ratioN ? ratioBig / ratioN : 0.3;
  let talon = 0, big = 0, small = 0, curveDays = 0;
  days.forEach(d => { const t = Math.min(d.kwh, base * 24 / 1000), rest = d.kwh - t, o = byDay.get(d.date);
    const bg = o && o.n >= 44 ? Math.min(o.big, rest) : rest * ratioBig; if (o && o.n >= 44) curveDays++;
    talon += t; big += bg; small += rest - bg; });
  return { base, talon, big, small, curveDays };
}
// Days missing inside the Linky history (Enedis never sent 13/07 - 11/08/2026).
function elecHoles(from, to) {
  const l = S.elecDaily.map(d => d.date), have = new Set(l); let n = 0;
  if (!l.length) return 0;
  for (const d = parseDate(from > l[0] ? from : l[0]), end = to < l[l.length - 1] ? to : l[l.length - 1]; isoDate(d) < end; d.setDate(d.getDate() + 1)) if (!have.has(isoDate(d))) n++;
  return n;
}
async function renderUsage() {
  const p = usagePeriod(), em = energyModel(), lim = tomorrowIso(), to = p.to < lim ? p.to : lim;
  const first = [S.gasDaily[0]?.date, S.elecDaily[0]?.date].filter(Boolean).sort()[0] || todayIso();
  $('#usage-title').textContent = p.label;
  $('#usage-next').disabled = p.to > todayIso();
  $('#usage-prev').disabled = p.from <= first;
  $$('#usage-mode button').forEach(b => b.classList.toggle('on', b.dataset.m === S.usageMode));
  $$('#usage-unit button').forEach(b => b.classList.toggle('on', b.dataset.u === S.usageUnit));
  const gas = gasRows(p.from, to, em), elec = S.elecDaily.filter(d => d.date >= p.from && d.date < to);
  if (!gas.length && !elec.length) {
    $('#usage-ring').hidden = true; $('#usage-list').innerHTML = '<p class="hint">Pas de données sur cette période.</p>'; return;
  }
  $('#usage-ring').hidden = false;
  const B = gasBaseKwh(); let heat = 0, dhw = 0, heatEur = 0, dhwEur = 0;
  gas.forEach(d => { const w = Math.min(d.kwh, B); dhw += w; heat += d.kwh - w; const p = tariff('gas', d.date).price; dhwEur += w * p; heatEur += (d.kwh - w) * p; });
  const es = await elecSplit(p.from, to, elec), ek = elec.reduce((s, d) => s + d.kwh, 0);
  const days = new Set([...gas.map(d => d.date), ...elec.map(d => d.date)]).size;
  const ec = costOf('elec', elec), ep = ek ? ec.energy / ek : 0, eur = S.usageUnit === 'eur';
  const gSub = costOf('gas', gas).sub, eSub = ec.sub;
  const items = [
    { name: 'Chauffage', tag: 'Gaz', kwh: heat, eur: heatEur, color: css('--series-heat'), note: 'gaz au-delà de la consommation d’été' },
    { name: 'Eau chaude et cuisson', tag: 'Gaz', kwh: dhw, eur: dhwEur, color: css('--series-heat') + '70', note: `≈ ${nf1.format(B)} kWh / jour, comme en été` },
    ...(es ? [
      { name: 'Appareils toujours allumés', tag: 'Élec.', kwh: es.talon, eur: es.talon * ep, color: css('--series-elec'), note: `talon ${nf0.format(es.base)} W : frigo, box, veilles…` },
      { name: 'Gros appareils', tag: 'Élec.', kwh: es.big, eur: es.big * ep, color: css('--series-elec') + 'a0', note: 'four, plaques, lavage… (pics de plus de 800 W)' },
      { name: 'Éclairage et petits usages', tag: 'Élec.', kwh: es.small, eur: es.small * ep, color: css('--series-elec') + '55', note: 'lumière, multimédia, chargeurs…' },
    ] : [{ name: 'Électricité', tag: 'Élec.', kwh: ek, eur: ek * ep, color: css('--series-elec'), note: 'détail dès que la courbe 30 min est reçue' }]),
    ...(eur ? [{ name: 'Abonnements', tag: 'Gaz + élec.', kwh: 0, eur: gSub + eSub, color: css('--setpoint'), note: `gaz ${fEur(gSub)} · élec. ${fEur(eSub)}` }] : []),
  ].filter(i => (eur ? i.eur : i.kwh) > 0.005);
  const val = i => eur ? i.eur : i.kwh, tot = items.reduce((s, i) => s + val(i), 0), fv = v => eur ? fEur(v) : fKwh(v);
  const dates = [...new Set([...gas.map(d => d.date), ...elec.map(d => d.date)])], avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const outBy = outDaily(), inBy = new Map(S.daily.map(d => [d.date, d.t_in]));
  const temps = dates.map(d => outBy.get(d)).filter(ok), tins = dates.map(d => inBy.get(d)).filter(ok);
  $('#usage-total').textContent = fv(tot);
  $('#usage-temp').textContent = temps.length ? `Extérieur moy. ${fT0(avg(temps))}` : '';
  $('#usage-tin').textContent = tins.length ? `Intérieur moy. ${fT0(avg(tins))}` : '';
  put('c-usage', { type: 'doughnut', data: { labels: items.map(i => i.name), datasets: [{ data: items.map(val), backgroundColor: items.map(i => i.color),
    borderColor: css('--surface-1'), borderWidth: 3, borderRadius: 4 }] },
    options: { responsive: true, maintainAspectRatio: false, animation: false, cutout: '70%',
      plugins: { legend: { display: false }, tooltip: { ...baseOpts().plugins.tooltip, callbacks: { label: it => ` ${fv(it.parsed)} · ${nf0.format(it.parsed / tot * 100)} %` } } } } });
  const pct = v => { const x = v / tot * 100; return x < 1 ? '< 1 %' : nf0.format(x) + ' %'; };
  $('#usage-list').innerHTML = items.map(i => `<div class="usage-row"><i style="background:${i.color}"></i>
    <div><div class="n">${i.name}<em>${i.tag}</em></div><div class="s">${pct(val(i))} ${eur ? 'de la facture' : 'de l’énergie'} · ${i.note}</div></div>
    <div class="v">${fv(val(i))}</div></div>`).join('') +
    `<p class="hint">${gas.length} j de gaz (${gas.filter(d => d.measured).length} mesurés GRDF) · ${elec.length} j d’électricité${elecHoles(p.from, to) ? `, ${elecHoles(p.from, to)} j jamais transmis par Enedis (non comptés)` : ''}${elec.some(d => S.cfg.elec_spread && d.date >= S.cfg.elec_spread.from && d.date <= S.cfg.elec_spread.to) ? ', dont 30 j répartis d’après l’index du compteur' : ''}${es ? ` (${es.curveDays} avec la courbe 30 min, les autres répartis comme la moyenne)` : ''}. Répartition estimée : le gaz d’été sert de référence pour l’eau chaude et la cuisson, la courbe Linky sépare talon, gros appareils et petits usages.</p>`;
}

// Now view: electricity block (Linky data stop at yesterday).
async function renderNowElec() {
  const has = S.elecDaily.length > 0;
  $('#now-elec-title').hidden = !has; $('#now-elec').hidden = !has;
  if (!has) return;
  const last = S.elecDaily[S.elecDaily.length - 1], y = new Date(); y.setDate(y.getDate() - 1);
  const el = elecMonth(), wk = S.elecDaily.slice(-7), avg = wk.reduce((s, d) => s + d.kwh, 0) / wk.length, base = await baseLoadW();
  $('#now-elec-title').textContent = last.date === isoDate(y) ? 'Électricité · hier' : `Électricité · ${fDay(last.date)}`;
  $('#now-elec').innerHTML = [
    ['Consommation', fKwh(last.kwh), fEur(elecEur(last.kwh, last.date))],
    ['Ce mois', fKwh(el.soFar), fEur(elecEur(el.soFar, todayIso(), el.mine.length))],
    ['Moyenne 7 j', fKwh(avg), fEur(elecEur(avg)) + ' / jour'],
    ['Talon', ok(base) ? nf0.format(base) + ' W' : '–', ok(base) ? `≈ ${fKwh(base * 24 / 1000)} / jour` : ''],
  ].map(([l, v, s]) => `<div class="tile"><div class="label">${l}</div><div class="val">${v}</div><div class="sub">${s}</div></div>`).join('');
}

// Day view: Linky consumption per clock hour (sum of the two 30-min intervals).
async function elecDayChart(a, b, date) {
  const keys = new Set([monthKey(a), monthKey(b - 1)]);
  const rows = (await Promise.all([...keys].map(getMonth))).flatMap(p => p.elec || []).filter(r => +r.ts >= a && +r.ts < b);
  const card = $('#day-elec-card');
  if (!rows.length) { card.hidden = true; return; }
  card.hidden = false;
  const kwh = new Array(24).fill(null);
  rows.forEach(r => { const h = new Date(+r.ts).getHours(); kwh[h] = (kwh[h] || 0) + (+r.w) * 0.5 / 1000; });
  const total = kwh.reduce((s, v) => s + (v || 0), 0);
  $('#day-elec-total').textContent = `${fKwh(total)} · ${fEur(elecEur(total, date))}`;
  const o = baseOpts(); o.interaction = { mode: 'index', intersect: false };
  o.scales.y.ticks.callback = v => nf1.format(v);
  applyRange(o.scales.y, niceRange([Math.max(0.2, ...kwh.map(v => v || 0)) * 1.15], 4, true));
  o.plugins.tooltip.callbacks = { title: it => `${pad(it[0].dataIndex)}h – ${pad(it[0].dataIndex + 1)}h`,
    label: it => ` ${nf2.format(it.parsed.y)} kWh · ${fEur((it.parsed.y || 0) * tariff('elec', date).price)}` };
  put('c-day-elec', { type: 'bar', options: o, plugins: [crosshair], data: { labels: kwh.map((_, h) => h + 'h'), datasets: [
    { label: 'kWh', data: kwh, backgroundColor: css('--series-elec') + 'bb', borderRadius: { topLeft: 3, topRight: 3 }, borderSkipped: 'bottom',
      categoryPercentage: .9, barPercentage: .9 }] } });
}

function renderEstimate(em) {
  const now = new Date(), y = now.getFullYear(), m = now.getMonth(), mk = isoDate(new Date(y, m, 1)).slice(0, 7);
  const monthDays = new Date(y, m + 1, 0).getDate(), today = now.getDate();
  const { mine, recent, kwhSoFar, kwhMonth } = gasMonth(em), nMes = mine.filter(d => d.measured).length, nEst = mine.length - nMes;
  const car = +S.cfg.car_kwh || 0;
  const line = (l, kwh, days, note) => `<tr><td>${l}${note ? `<span class="note">${note}</span>` : ''}</td><td>${fKwh(kwh)}</td><td><b>${fEur(gasEur(kwh, todayIso(), days))}</b></td></tr>`;
  $('#estimate').innerHTML = `<table class="periods"><tr><th></th><th>Énergie</th><th>Coût</th></tr>
    ${line(`${now.toLocaleDateString('fr-FR', { month: 'long' }).replace(/^./, c => c.toUpperCase())} à ce jour`, kwhSoFar, today, [nMes ? `${nMes} j mesurés GRDF` : '', nEst ? `${nEst} j estimés` : ''].filter(Boolean).join(' · '))}
    ${ok(kwhMonth) ? line('Fin du mois', kwhMonth, monthDays, recent.length > 1 ? `rythme des ${recent.length} derniers jours` : 'rythme du dernier jour') : ''}
    ${car ? line('Contrat sur 1 an', car, 365, 'conso de référence') : ''}</table>
    <p class="hint">Coût = gaz à ${priceTxt('gas')}. Jours mesurés par GRDF, sinon estimés à partir des heures de chauffe ; fin du mois au rythme des derniers jours.</p>`;
}

function renderMeter(em) {
  const per = meterPeriods();
  $('#meter-periods').innerHTML = per.length ? `<table class="periods"><tr><th>Période</th><th>m³</th><th>kWh compteur</th><th>kWh estimés*</th><th>Écart</th></tr>` +
    per.slice(-8).reverse().map(p => `<tr><td style="white-space:normal">${fDayShort(p.from)} → ${fDayShort(p.to)}</td><td>${nf1.format(p.m3)}</td><td>${nf0.format(p.kwh)}</td>
      <td>${p.full ? nf0.format(p.est) : '–'}</td><td>${p.full && p.est ? (p.kwh >= p.est ? '+' : '') + nf0.format((p.kwh / p.est - 1) * 100) + ' %' : '–'}</td></tr>`).join('') +
    `</table><p class="hint">* modèle chaudière seul (${nf1.format(em.base)} kW en chauffe). « – » = données thermostat incomplètes sur la période.</p>`
    : '<p class="hint">Ajoute au moins deux relevés pour comparer avec l\'estimation.</p>';
  $('#calib').innerHTML = em.cal
    ? `Puissance moyenne réelle en chauffe : <b>${nf1.format(em.cal.kw)} kW</b> (sur ${em.cal.days} jours) contre ${nf1.format(em.base)} kW dans les réglages.
       ${S.cfg.use_calibration ? 'Les estimations utilisent cette valeur.' : 'Active « Caler l\'estimation » dans Réglages pour l\'utiliser.'}
       <br><span class="hint">Si l'eau chaude ou la cuisson sont au gaz, elles sont comptées dedans.</span>`
    : 'Calage : pas encore assez de relevés couvrant des jours complets de données thermostat.';
  $('#meter-list').innerHTML = [...S.meter].reverse().map(r => `<div class="mrow"><span>${fDay(r.date)}</span><span>${nf1.format(num(r.index_m3))} m³</span>
    <button class="btn link" data-del="${r.date}">Supprimer</button></div>`).join('') || '<p class="hint">Aucun relevé.</p>';
}

function renderSettings() {
  const c = conn.get() || {};
  const f = $('#conn-form'); f.owner.value = c.owner || ''; f.repo.value = c.repo || 'Heat-Tracker-Data'; f.token.value = c.token || '';
  const g = $('#cfg-form'); g.boiler_kw.value = S.cfg.boiler_kw; g.load_pct.value = Math.round(S.cfg.load_factor * 100);
  const tg = tariff('gas'), te = tariff('elec'); g.gas_price_eur_kwh.value = tg.price; g.m3_to_kwh.value = S.cfg.m3_to_kwh;
  g.subscription_eur_year.value = tg.sub || ''; g.car_kwh.value = S.cfg.car_kwh || '';
  g.elec_price_eur_kwh.value = te.price || ''; g.elec_subscription_eur_year.value = te.sub || '';
  const al = { ...DEFAULT_CFG.alerts, ...(S.cfg.alerts || {}) }, af = $('#alert-form');
  Object.keys(DEFAULT_CFG.alerts).forEach(k => { af[k + '_on'].checked = !!al[k].on; af[k].value = al[k].value; }); g.use_calibration.checked = !!S.cfg.use_calibration;
  $('#price-list').innerHTML = [['gas', 'Gaz'], ['elec', 'Électricité']].map(([k, n]) => { const l = S.cfg.tariffs?.[k] || []; return !l.length ? '' :
    `<table class="periods"><tr><th>${n}</th><th>€ / kWh</th><th>Abo. € / an</th></tr>${[...l].reverse().map(t => `<tr><td>${fDayShort(t.from)}/${t.from.slice(0, 4)}</td><td>${t.approx ? '≈ ' : ''}${nf5.format(t.price)}</td><td>${t.sub_unsure ? '? ' : ''}${nf2.format(t.sub)}</td></tr>`).join('')}</table>`; }).join('')
    + (Object.values(S.cfg.tariffs || {}).flat().some(t => t.approx || t.sub_unsure) ? '<p class="hint">≈ lu sur le graphique ENGIE (± 0,0005 €). ? à confirmer sur le contrat.</p>' : '<p class="hint">Prix relevés sur l’espace client ENGIE.</p>');
  renderReminderList();
  const tf = $('#tuya-form'); tf.tuya_trial_expires.value = S.cfg.tuya_trial_expires || '';
  $('#tuya-status').textContent = tuyaLine(tuyaStatus());
  const raw = S.state.raw_status || {}, m = S.cfg.mapping || {}, auto = S.state.mapping || {};
  const mf = $('#map-form');
  ['temp_in', 'temp_set', 'heating'].forEach(k => {
    mf[k].innerHTML = `<option value="">auto${auto[k] ? ' (' + esc(auto[k]) + ')' : ''}</option>` +
      Object.keys(raw).map(code => `<option value="${esc(code)}" ${m[k] === code ? 'selected' : ''}>${esc(code)} = ${esc(JSON.stringify(raw[code]))}</option>`).join('');
  });
  mf.heating_on_values.value = (m.heating_on_values || []).join(', ');
  const st = S.state, t = v => v ? new Date(v).toLocaleString('fr-FR') : '–';
  $('#diag').textContent = [
    `Appareil : ${st.device ? [st.device.name, st.device.product_name, st.device.category].filter(Boolean).join(' · ') : '–'}`,
    `Dernier passage : ${t(st.last_run)}`, `Dernière lecture Tuya OK : ${t(st.last_tuya_ok)}`,
    `Historique Tuya : ${st.logs_api ? 'API ' + st.logs_api : 'indisponible (relevés toutes les heures seulement)'}`,
    `Prise chaudière : ${st.plug ? `${st.plug.last_w} W (chauffe au-delà de ${st.plug.threshold_w} W)` : 'aucune (chauffe estimée)'}`,
    `Correspondance : ${JSON.stringify(st.mapping ? { temp_in: st.mapping.temp_in, temp_set: st.mapping.temp_set, heating: st.mapping.heating } : {})}`,
    `Dernier état brut : ${JSON.stringify(raw, null, 1)}`,
    `Erreurs : ${(st.errors || []).join(' | ') || 'aucune'}`, `Avertissements : ${(st.warnings || []).join(' | ') || 'aucun'}`,
    `Jours enregistrés : ${S.daily.length}`, LOCAL ? `Mode local : ${LOCAL}` : '',
  ].filter(Boolean).join('\n');
}

/* ------------------------------------------------------------------ Tuya subscription reminder */
const TUYA_REMIND_DAYS = 21;
const TUYA_HOWTO = `<ol>
  <li>Ouvre <a href="https://platform.tuya.com/" target="_blank" rel="noopener">platform.tuya.com</a> (ex-iot.tuya.com) et connecte-toi avec ton compte développeur Tuya.</li>
  <li>Menu <b>Cloud → Cloud Services</b>, puis le service <b>IoT Core</b> (data center : <b>Central Europe</b>).</li>
  <li>Onglet <b>My Subscriptions</b> : sur la ligne <b>IoT Core</b>, clique <b>Extend Trial Period</b>.</li>
  <li>Remplis le petit formulaire (usage : projet personnel de maison connectée) et valide. La prolongation (1, 3 ou 6 mois) est en général accordée sous 1 à 2 jours ouvrés.</li>
  <li>Vérifie la nouvelle <b>Expiration Date</b>, puis reporte-la ici dans <b>Réglages → Abonnement Tuya</b>.</li>
</ol>
<p>Projet Tuya : « Heat Tracker » · Smart Home · Central Europe Data Center · appareils « Thermostat » (Garza) et « Prise Thermostat » (prise chaudière).</p>
<p>Si l'abonnement expire, les relevés du thermostat et de la prise s'arrêtent (la météo continue). Rien n'est perdu : une fois prolongé, le collecteur récupère automatiquement les 7 derniers jours d'historique Tuya.</p>`;

function tuyaStatus() {
  const exp = S.cfg.tuya_trial_expires;
  const errExpired = (S.state.errors || []).some(e => /expired|subscription|28841002|28841101/i.test(e));
  if (!exp) return { exp: null, days: null, errExpired, show: errExpired };
  const end = new Date(exp + 'T00:00:00'), today = new Date(); today.setHours(0, 0, 0, 0);
  const days = Math.round((end - today) / DAY);
  return { exp: end, days, errExpired, show: errExpired || days <= TUYA_REMIND_DAYS };
}
function tuyaLine(t) {
  if (!t.exp) return t.errExpired ? 'Abonnement Tuya expiré (date non renseignée).' : 'Date de fin non renseignée.';
  const d = t.exp.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  if (t.days < 0) return `Abonnement Tuya expiré depuis le ${d}.`;
  if (t.days === 0) return `L'abonnement Tuya expire aujourd'hui (${d}).`;
  return `L'abonnement Tuya expire le ${d}, dans ${t.days} jour${t.days > 1 ? 's' : ''}.`;
}
const daysAgo = n => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return isoDate(d); };
// Two periods of the same length, complete days only (today is still running): the last N days and the N days before.
function comparePeriods(sel) {
  const n = sel === 'season' ? Math.max(1, Math.round((parseDate(todayIso()) - parseDate(rangeStart(sel))) / DAY)) : +sel;
  return { from: daysAgo(n), to: todayIso(), prev: daysAgo(2 * n) };
}
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const reminders = () => (Array.isArray(S.cfg.reminders) ? S.cfg.reminders : []).filter(r => r && r.date && r.title);

// Alerts set in Settings, checked against the latest reading (and the current heating run).
function currentRunH(g) {
  let i = g.heat.length - 1; while (i >= 0 && g.heat[i] == null) i--;
  if (i < 0 || g.heat[i] !== 1) return 0;
  let s = i; while (s > 0 && g.heat[s - 1] === 1) s--;
  return (g.xs[i] - g.xs[s] + GRID) / HOUR;
}
function activeAlerts() {
  const al = { ...DEFAULT_CFG.alerts, ...(S.cfg.alerts || {}) }, lt = S.state.latest || {}, out = [];
  if (al.low_in.on && ok(lt.temp_in) && lt.temp_in < al.low_in.value) out.push(`Intérieur à ${fT(lt.temp_in)}, sous ton seuil de ${fT(al.low_in.value)}.`);
  if (al.high_in.on && ok(lt.temp_in) && lt.temp_in > al.high_in.value) out.push(`Intérieur à ${fT(lt.temp_in)}, au-dessus de ton seuil de ${fT(al.high_in.value)}.`);
  if (al.long_heat.on && S.runH >= al.long_heat.value) out.push(`La chaudière chauffe sans arrêt depuis ${fH(S.runH)} (seuil ${fH(al.long_heat.value)}). Fenêtre ouverte ou panne ?`);
  return out;
}
function renderReminder() {
  const r = $('#reminder'), cards = [];
  activeAlerts().forEach(t => cards.push(`<div class="reminder late"><h4>⚠️ Alerte</h4><div>${esc(t)}</div></div>`));
  const t = tuyaStatus();
  if (t.show) {
    const late = t.errExpired || (t.days !== null && t.days <= 7);
    cards.push(`<div class="reminder${late ? ' late' : ''}"><h4>⏰ Renouveler l'abonnement Tuya</h4><div>${esc(tuyaLine(t))}${t.errExpired ? ' Les relevés Tuya sont bloqués.' : ''}</div>
      <details${late ? ' open' : ''}><summary>Marche à suivre</summary><div class="howto">${TUYA_HOWTO}</div></details>
      <button class="btn small" type="button" data-goto-tuya>C'est fait : mettre à jour la date</button></div>`);
  }
  if (gasPriceLate()) cards.push(`<div class="reminder"><h4>€ Prix du gaz de ${new Date().toLocaleDateString('fr-FR', { month: 'long' })} à mettre à jour</h4>
      <div>Les coûts du mois utilisent encore ${nf5.format(tariff('gas').price)} €/kWh. Relève le nouveau prix dans l’appli ENGIE (« Historique prix gaz »), puis saisis-le dans Réglages, ou donne la capture à Claude avec l’export GRDF.</div></div>`);
  const today = todayIso();
  reminders().filter(x => x.date <= today).sort((a, b) => a.date.localeCompare(b.date)).forEach(x => {
    cards.push(`<div class="reminder"><h4>📌 ${esc(x.title)}</h4>${x.text ? `<div class="rem-text">${esc(x.text)}</div>` : ''}
      <button class="btn small" type="button" data-rem-done="${esc(x.id)}">Fait</button></div>`);
  });
  r.hidden = !cards.length || !!S.notConfigured;
  r.className = '';
  r.innerHTML = cards.join('');
}
function renderReminderList() {
  const today = todayIso(), list = reminders().sort((a, b) => a.date.localeCompare(b.date));
  $('#rem-list').innerHTML = list.length ? list.map(x => `<div class="rem-row"><span><span class="${x.date <= today ? 'due' : ''}">${fDay(x.date)}</span> · ${esc(x.title)}</span>
    <button class="btn ghost small" type="button" data-rem-done="${esc(x.id)}" aria-label="Supprimer le rappel">✕</button></div>`).join('')
    : '<p class="hint">Aucun rappel.</p>';
}
async function saveReminders(list, message) {
  const cfg = { ...S.cfg, reminders: list };
  await writeFile('config.json', JSON.stringify(cfg, null, 1) + '\n', message);
  S.cfg = cfg; renderChrome(); renderReminderList();
}

function renderChrome() {
  const st = S.state, p = $('#freshness');
  if (st.last_run) { const stale = Date.now() - st.last_run > 135 * 60e3; /* hourly runs + GitHub delays */ p.className = 'pill ' + (stale ? 'stale' : 'ok'); p.textContent = ago(st.last_run); }
  else { p.className = 'pill'; p.textContent = '–'; }
  const b = $('#banner'); let html = '', info = false;
  if (S.notConfigured) { html = 'Bienvenue ! Renseigne la connexion à ton dépôt de données ci-dessous.'; info = true; }
  else if (S.offline) html = `<b>Hors ligne</b> – affichage des dernières données connues. (${esc(S.offline)})`;
  else if ((st.errors || []).length) html = `<b>Problème au dernier relevé</b><br>${st.errors.map(esc).join('<br>')}`;
  else if (st.last_tuya_ok && Date.now() - st.last_tuya_ok > 3 * HOUR) html = `<b>Pas de lecture Tuya depuis ${ago(st.last_tuya_ok).replace('il y a ', '')}.</b>`;
  b.hidden = !html; b.className = 'banner' + (info ? ' info' : ''); b.innerHTML = html;
  renderReminder();
}

async function show(view) {
  S.view = view;
  $$('.view').forEach(v => (v.hidden = v.id !== 'view-' + view));
  $$('.tabs button').forEach(t => t.classList.toggle('on', t.dataset.view === (view === 'day' ? 'history' : view)));
  renderChrome();
  try {
    if (view === 'now') await renderNow();
    if (view === 'history') renderHistory();
    if (view === 'day') await renderDay();
    if (view === 'conso') renderConso();
    if (view === 'settings') renderSettings();
    if (view === 'house') await renderHouse();
  } catch (e) { console.error(e); toast('Erreur d’affichage : ' + e.message); }
}

/* ------------------------------------------------------------------ actions */
function meterCsv(rows) { return 'date,index_m3,note\n' + rows.map(r => `${r.date},${r.index_m3},${(r.note || '').replace(/[,\n]/g, ' ')}`).join('\n') + '\n'; }
async function saveMeter(rows, msg) {
  const map = new Map(rows.map(r => [r.date, r])); const sorted = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  await writeFile('data/meter.csv', meterCsv(sorted), msg);
  S.meter = sorted; renderConso();
}
function parseMeterImport(text) {
  const out = [];
  text.split(/\r?\n/).forEach(line => {
    const sep = line.includes(';') ? ';' : line.includes('\t') ? '\t' : ',';
    const cells = line.split(sep).map(c => c.trim().replace(/^"|"$/g, ''));
    let date = null, idx = null;
    for (const c of cells) {
      let m;
      if (!date && (m = c.match(/^(\d{4})-(\d{2})-(\d{2})/))) date = `${m[1]}-${m[2]}-${m[3]}`;
      else if (!date && (m = c.match(/^(\d{2})[/.-](\d{2})[/.-](\d{4})/))) date = `${m[3]}-${m[2]}-${m[1]}`;
      else if (date && idx === null) { const v = parseFloat(c.replace(/\s/g, '').replace(',', '.')); if (Number.isFinite(v)) idx = v; }
    }
    if (date && idx !== null) out.push({ date, index_m3: idx, note: 'import' });
  });
  return out;
}

function bind() {
  $$('.tabs button').forEach(b => b.addEventListener('click', () => show(b.dataset.view)));
  $$('.chips[data-range] button').forEach(b => b.addEventListener('click', () => {
    const box = b.parentElement; $$('button', box).forEach(x => x.classList.toggle('on', x === b));
    if (box.dataset.range === 'history') { S.histDays = b.dataset.days; S.histOffset = 0; S.histMore = 0; renderHistory(); } else { S.consoDays = b.dataset.days; renderConso(); }
  }));
  $$('#energy-seg button').forEach(b => b.addEventListener('click', () => { S.energy = b.dataset.energy; renderConso(); }));
  $$('#total-group button').forEach(b => b.addEventListener('click', () => {
    $$('#total-group button').forEach(x => x.classList.toggle('on', x === b)); S.totalGroup = b.dataset.g; renderTotal(); }));
  $$('#total-unit button').forEach(b => b.addEventListener('click', () => { S.totalUnit = b.dataset.u; renderTotal(); }));
  $$('#elec-unit button, #conso-unit button').forEach(b => b.addEventListener('click', () => { S.barUnit = b.dataset.u; renderConso(); }));
  $$('#usage-mode button').forEach(b => b.addEventListener('click', () => { S.usageMode = b.dataset.m; renderUsage(); }));
  $$('#usage-unit button').forEach(b => b.addEventListener('click', () => { S.usageUnit = b.dataset.u; renderUsage(); }));
  const usageShift = k => { const [y, m] = S.usageMonth.split('-').map(Number);
    const d = S.usageMode === 'year' ? new Date(y + k, m - 1, 1) : new Date(y, m - 1 + k, 1);
    S.usageMonth = `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; renderUsage(); };
  $('#usage-prev').addEventListener('click', () => usageShift(-1));
  $('#usage-next').addEventListener('click', () => usageShift(1));
  houseEvents();
  $$('#elec-group button').forEach(b => b.addEventListener('click', () => {
    $$('#elec-group button').forEach(x => x.classList.toggle('on', x === b)); S.elecGroup = b.dataset.g; renderElec(); }));
  $$('#conso-group button').forEach(b => b.addEventListener('click', () => {
    $$('#conso-group button').forEach(x => x.classList.toggle('on', x === b)); S.group = b.dataset.g; renderConso(); }));
  $('#day-list').addEventListener('click', e => { const r = e.target.closest('[data-date]'); if (r) { S.dayDate = r.dataset.date; show('day'); } });
  $('#day-back').addEventListener('click', () => show('history'));
  const histShift = k => { S.histOffset = Math.max(0, S.histOffset + k * (+S.histDays)); S.histMore = 0; renderHistory(); };
  $('#hist-prev').addEventListener('click', () => histShift(1));
  $('#hist-next').addEventListener('click', () => histShift(-1));
  $('#hist-more').addEventListener('click', () => { S.histMore += 7; renderHistory(); });
  const shift = n => { const d = parseDate(S.dayDate); d.setDate(d.getDate() + n); S.dayDate = isoDate(d); show('day'); };
  $('#day-prev').addEventListener('click', () => shift(-1));
  $('#day-next').addEventListener('click', () => shift(1));

  $('#btn-refresh').addEventListener('click', async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      await dispatchCollect(); toast('Relevé demandé – résultat dans 1 à 2 minutes.', 5000);
      for (const wait of [75e3, 60e3, 60e3]) {
        await new Promise(r => setTimeout(r, wait)); const before = S.state.last_run;
        await loadAll(); if (S.view === 'now') await show('now'); if (S.state.last_run !== before) { toast('Données à jour.'); break; }
      }
    } catch (err) { toast(err.message, 5000); }
    btn.disabled = false;
  });

  $('#conn-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    conn.set({ owner: f.owner.value.trim(), repo: f.repo.value.trim(), token: f.token.value.trim() });
    $('#conn-result').textContent = 'Test en cours…'; S.notConfigured = false;
    await loadAll();
    $('#conn-result').textContent = S.offline ? '✗ ' + S.offline : `✓ Connecté – ${S.daily.length} jours de données.`;
    renderChrome(); renderSettings();
  });
  $('#cfg-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const cfg = { ...S.cfg, boiler_kw: +f.boiler_kw.value, load_factor: (+f.load_pct.value) / 100,
      gas_price_eur_kwh: +f.gas_price_eur_kwh.value, m3_to_kwh: +f.m3_to_kwh.value, use_calibration: f.use_calibration.checked,
      subscription_eur_year: +f.subscription_eur_year.value || 0, car_kwh: +f.car_kwh.value || 0,
      elec_price_eur_kwh: +f.elec_price_eur_kwh.value || 0, elec_subscription_eur_year: +f.elec_subscription_eur_year.value || 0 };
    // A changed price applies from the 1st of this month; earlier days keep theirs.
    const from = todayIso().slice(0, 7) + '-01', tariffs = { ...(S.cfg.tariffs || {}) };
    [['gas', cfg.gas_price_eur_kwh, cfg.subscription_eur_year], ['elec', cfg.elec_price_eur_kwh, cfg.elec_subscription_eur_year]].forEach(([k, price, sub]) => {
      const cur = tariff(k); if (cur.price === price && cur.sub === sub) return;
      const l = tariffs[k]?.length ? tariffs[k] : [{ from: '2000-01-01', price: cur.price, sub: cur.sub }];
      tariffs[k] = [...l.filter(t => t.from !== from), { from, price, sub }].sort((x, y) => x.from.localeCompare(y.from)); });
    cfg.tariffs = tariffs;
    try { await writeFile('config.json', JSON.stringify(cfg, null, 1) + '\n', 'settings: boiler & tariff'); S.cfg = cfg; toast('Réglages enregistrés.'); }
    catch (err) { toast(err.message, 5000); }
  });
  $('#alert-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target, alerts = {};
    Object.keys(DEFAULT_CFG.alerts).forEach(k => (alerts[k] = { on: f[k + '_on'].checked, value: +f[k].value }));
    const cfg = { ...S.cfg, alerts };
    try { await writeFile('config.json', JSON.stringify(cfg, null, 1) + '\n', 'settings: alerts'); S.cfg = cfg; renderChrome(); toast('Alertes enregistrées.'); }
    catch (err) { toast(err.message, 5000); }
  });
  document.querySelectorAll('[data-tuya-howto]').forEach(el => (el.innerHTML = TUYA_HOWTO));
  $('#tuya-form').addEventListener('submit', async e => {
    e.preventDefault(); const v = e.target.tuya_trial_expires.value;
    const cfg = { ...S.cfg, tuya_trial_expires: v };
    try { await writeFile('config.json', JSON.stringify(cfg, null, 1) + '\n', `settings: Tuya subscription until ${v || 'unknown'}`);
      S.cfg = cfg; toast('Date enregistrée.'); renderSettings(); renderChrome(); }
    catch (err) { toast(err.message, 5000); }
  });
  $('#rem-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const item = { id: 'r' + Date.now().toString(36), date: f.date.value, title: f.title.value.trim(), text: '' };
    try { await saveReminders([...reminders(), item], `reminder: ${item.date}`); f.reset(); toast('Rappel ajouté.'); }
    catch (err) { toast(err.message, 5000); }
  });
  document.addEventListener('click', async e => {
    const done = e.target.closest('[data-rem-done]');
    if (done) {
      const id = done.dataset.remDone;
      try { await saveReminders(reminders().filter(x => x.id !== id), `reminder done: ${id}`); toast('Rappel retiré.'); }
      catch (err) { toast(err.message, 5000); }
    }
  });
  document.addEventListener('click', e => {
    if (e.target.closest('[data-goto-tuya]')) { show('settings'); setTimeout(() => $('#tuya-form').scrollIntoView({ behavior: 'smooth' }), 50); }
  });
  $('#map-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    const mapping = { temp_in: f.temp_in.value, temp_set: f.temp_set.value, heating: f.heating.value,
      heating_on_values: f.heating_on_values.value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean) };
    const cfg = { ...S.cfg, mapping };
    try { await writeFile('config.json', JSON.stringify(cfg, null, 1) + '\n', 'settings: thermostat mapping'); S.cfg = cfg; S.months.clear();
      toast('Enregistré – appliqué dès le prochain relevé.'); }
    catch (err) { toast(err.message, 5000); }
  });
  $('#meter-form').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target;
    try { await saveMeter([...S.meter, { date: f.date.value, index_m3: +f.index.value, note: '' }], `meter: ${f.date.value}`);
      f.index.value = ''; toast('Relevé ajouté.'); } catch (err) { toast(err.message, 5000); }
  });
  $('#meter-file').addEventListener('change', async e => {
    const file = e.target.files[0]; if (!file) return;
    const rows = parseMeterImport(await file.text()); e.target.value = '';
    if (!rows.length) return toast('Aucune ligne « date ; index » reconnue dans ce fichier.', 5000);
    try { await saveMeter([...S.meter, ...rows], `meter: import ${rows.length} rows`); toast(`${rows.length} relevés importés.`); }
    catch (err) { toast(err.message, 5000); }
  });
  $('#meter-list').addEventListener('click', async e => {
    const d = e.target.dataset.del; if (!d || !confirm('Supprimer le relevé du ' + fDay(d) + ' ?')) return;
    try { await saveMeter(S.meter.filter(r => r.date !== d), `meter: delete ${d}`); } catch (err) { toast(err.message, 5000); }
  });
  const f = $('#meter-form'); f.date.value = isoDate(new Date());
  const rerender = () => { applyTheme(); drawLegends(); show(S.view); };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (themePref() === 'auto') rerender(); });
  $$('#theme-seg button').forEach(b => b.addEventListener('click', () => { localStorage.setItem('ht.theme', b.dataset.themeSet); rerender(); }));
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible' && Date.now() - (S.loadedAt || 0) > 10 * 60e3) { await refreshData(); }
  });
}

async function refreshData() { await loadAll(); S.loadedAt = Date.now(); await show(S.view); autoCollect(); }
async function autoCollect() {
  const last = S.state.last_run, prev = +localStorage.getItem('ht.autoRun') || 0;
  if (LOCAL || !last || Date.now() - last < 80 * 60e3 || Date.now() - prev < 30 * 60e3) return;
  localStorage.setItem('ht.autoRun', Date.now());
  try { await dispatchCollect(); } catch { return; }   // token without Actions access: stay silent
  toast('Dernier relevé ancien : nouveau relevé demandé.', 4000);
  setTimeout(async () => { await loadAll(); S.loadedAt = Date.now(); await show(S.view); }, 100e3);
}

async function init() {
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  applyTheme(); bind(); drawLegends();
  if (!LOCAL && !conn.get()) { S.notConfigured = true; return show('settings'); }
  await loadAll(); S.loadedAt = Date.now();
  if (S.notConfigured) return show('settings');
  await show('now');
}
document.addEventListener('gesturestart', e => e.preventDefault());  // iPhone ignores user-scalable=no
if ('serviceWorker' in navigator && !LOCAL) navigator.serviceWorker.register('sw.js').catch(() => {});
init();
