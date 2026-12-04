'use strict';

const $ = (id) => document.getElementById(id);
let config = null;
let me = null;
let shownCount = null;

async function api(path, opts = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    ...opts,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(body.error || 'Request failed'), { status: res.status });
  return body;
}

function showError(el, msg) {
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- Theme ----------
function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }
$('theme-toggle').addEventListener('click', () => {
  const next = isDark() ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('theme', next); } catch (e) {}
  if (me && !me.loggedIn) renderGoogleButton();
});

// ---------- Sign-in ----------
let gsiReady = false;
function renderGoogleButton() {
  if (!window.google || !google.accounts || !google.accounts.id) {
    return setTimeout(renderGoogleButton, 150);
  }
  if (!config.clientId) {
    return showError($('login-error'), 'Sign-in is not configured yet (GOOGLE_CLIENT_ID missing).');
  }
  if (!gsiReady) {
    google.accounts.id.initialize({
      client_id: config.clientId,
      callback: onCredential,
      hd: config.domain,
      ux_mode: 'popup',
      auto_select: false,
    });
    gsiReady = true;
  }
  $('gsi-button').innerHTML = '';
  google.accounts.id.renderButton($('gsi-button'), {
    theme: isDark() ? 'filled_black' : 'outline',
    size: 'large',
    shape: 'pill',
    text: 'signin_with',
  });
}

// First name for the greeting. It is read from Google's sign-in token right here in the
// browser and kept only in this browser's storage; the server never stores it.
const NAME_KEY = 'p2t_first_name';
function rememberFirstName(credential) {
  try {
    const b64 = credential.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(atob(b64).split('').map(c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0')).join(''));
    const p = JSON.parse(json);
    const first = String(p.given_name || (p.name || '').split(' ')[0] || '').trim().slice(0, 40);
    if (first) localStorage.setItem(NAME_KEY, first); else localStorage.removeItem(NAME_KEY);
  } catch { /* greeting falls back to plain "Howdy!" */ }
}
function renderHowdy() {
  let first = '';
  try { first = localStorage.getItem(NAME_KEY) || ''; } catch {}
  $('howdy').textContent = first ? `Howdy, ${first}!` : 'Howdy!';
}

async function onCredential(response) {
  showError($('login-error'), '');
  try {
    await api('/auth/google', { method: 'POST', body: JSON.stringify({ credential: response.credential }) });
    rememberFirstName(response.credential);
    await loadMe();
    refreshCount();
    showDoggo();
  } catch (e) {
    if (e.status === 403 && /stopped/i.test(e.message)) return loadMe(true);
    showError($('login-error'), e.message);
  }
}

function trackingStopped() {
  return config && Date.now() >= new Date(config.deadline).getTime();
}

$('logout').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  try { localStorage.removeItem(NAME_KEY); } catch {}
  if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
  await loadMe();
});

// ---------- Counter (public) ----------
function animateCount(to) {
  const el = $('count');
  $('count-noun').textContent = to === 1 ? 'person has' : 'people have';
  const from = shownCount == null ? 0 : shownCount;
  shownCount = to;
  if (from === to) { el.textContent = to.toLocaleString('en-IN'); return; }
  const start = performance.now();
  const dur = 700;
  const step = (now) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = Math.round(from + (to - from) * eased).toLocaleString('en-IN');
    if (t < 1) requestAnimationFrame(step);
    else { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
  };
  requestAnimationFrame(step);
}

function timeAgo(iso) {
  if (!iso) return 'No one yet. Be the first.';
  const sec = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (sec < 60) return 'Last change just now';
  if (sec < 3600) return `Last change ${Math.round(sec / 60)} min ago`;
  if (sec < 86400) return `Last change ${Math.round(sec / 3600)} h ago`;
  return `Last change ${Math.round(sec / 86400)} d ago`;
}

async function refreshCount() {
  try {
    const { count, lastUpdate } = await api('/api/count');
    animateCount(count);
    $('updated').textContent = timeAgo(lastUpdate);
  } catch (e) { /* keep last value */ }
}

// ---------- Your status ----------
function renderStatus() {
  const btn = $('toggle');
  btn.disabled = false;
  if (me.answered) {
    $('status-text').innerHTML = '<span class="ok">✓</span> You\'re counted';
    btn.textContent = 'Undo: I haven\'t answered';
    btn.className = 'ghost';
  } else {
    $('status-text').textContent = 'You\'re not counted';
    btn.textContent = 'I\'ve answered in the bot';
    btn.className = 'primary';
  }
  if (Date.now() > new Date(config.deadline).getTime()) {
    btn.disabled = true;
    btn.textContent = 'Tracking has stopped';
  }
}

$('toggle').addEventListener('click', async () => {
  const btn = $('toggle');
  btn.disabled = true;
  showError($('app-error'), '');
  try {
    const r = await api('/api/answered', { method: 'POST', body: JSON.stringify({ answered: !me.answered }) });
    me.answered = r.answered;
    animateCount(r.count);
    $('updated').textContent = 'Last change just now';
  } catch (e) {
    showError($('app-error'), e.message);
    if (e.status === 401) return loadMe();
  }
  renderStatus();
});

// ---------- Countdown ----------
function tick() {
  const left = Math.max(0, new Date(config.deadline).getTime() - Date.now());
  const s = Math.floor(left / 1000);
  $('d').textContent = Math.floor(s / 86400);
  $('h').textContent = String(Math.floor((s % 86400) / 3600)).padStart(2, '0');
  $('m').textContent = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  $('s').textContent = String(s % 60).padStart(2, '0');
}

// ---------- Boot ----------
async function loadMe(forceStopped) {
  me = await api('/api/me');
  const stopped = forceStopped === true || trackingStopped();
  $('view-stopped').hidden = !stopped;
  if (stopped) {
    $('count-title').textContent = 'Final count';
    $('live-badge').hidden = true;
  }
  if (stopped && !me.loggedIn) {
    $('view-login').hidden = true;
    $('view-app').hidden = true;
    $('user').hidden = true;
    return;
  }
  $('view-login').hidden = me.loggedIn;
  $('view-app').hidden = !me.loggedIn;
  $('user').hidden = !me.loggedIn;
  if (me.loggedIn) renderHowdy();
  if (me.loggedIn) {
    renderStatus();
    tick();
  } else {
    renderGoogleButton();
  }
}

async function boot() {
  config = await api('/api/config');
  $('domain-label').textContent = '@' + config.domain;
  await Promise.all([loadMe(), refreshCount()]);
}

let stoppedShown = false;
setInterval(() => {
  if (!config) return;
  tick();
  // Switch the page over the moment tracking stops, without a reload.
  if (!stoppedShown && trackingStopped()) {
    stoppedShown = true;
    loadMe(true).catch(() => {});
    refreshCount();
  }
}, 1000);
setInterval(refreshCount, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCount(); });
boot().catch(() => {
  $('view-login').hidden = false;
  showError($('login-error'), 'Could not reach the server. Refresh in a moment (the free server takes ~30s to wake up).');
});

// ---------- Spread the word ----------
(function setupShare() {
  const url = location.origin + '/';
  const text = 'How many of us will answer the TDS Project 2 Participation question? '
    + 'See the live count, and add yourself once you\'ve answered in the bot (IITM BS students only):';
  $('share-wa').href = 'https://wa.me/?text=' + encodeURIComponent(text + ' ' + url);
  $('share-tg').href = 'https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text);

  const status = (msg) => {
    $('share-status').textContent = msg;
    clearTimeout(status.t);
    status.t = setTimeout(() => { $('share-status').textContent = ''; }, 3000);
  };
  async function copy() {
    try { await navigator.clipboard.writeText(url); status('Link copied! Paste it in your groups.'); }
    catch (e) { status('Copy this link: ' + url); }
  }
  $('share-copy').addEventListener('click', copy);
  $('share-native').addEventListener('click', async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'P2 Participation Tracker', text, url }); } catch (e) { /* closed */ }
    } else {
      copy();
    }
  });
})();

// ---------- Count over time (read-only chart) ----------
const IST = 'Asia/Kolkata';
const fmtDay = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short' });
const fmtHour = new Intl.DateTimeFormat('en-IN', { timeZone: IST, hour: 'numeric', hour12: true });
const fmtFull = new Intl.DateTimeFormat('en-IN', { timeZone: IST, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const IST_OFFSET = 330 * 60000;
const DAY = 86400000;
let chartData = null;

function niceMax(v) {
  if (v <= 4) return 4;
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  for (const m of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * pow >= v) return m * pow;
  return 10 * pow;
}
function people(n) { return n.toLocaleString('en-IN') + (n === 1 ? ' person' : ' people'); }
function svgEl(tag, attrs, parent) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) el.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(el);
  return el;
}

// Monotone cubic interpolation (Fritsch–Carlson) -> SVG path
function smoothPath(p) {
  const n = p.length;
  if (n < 3) return 'M' + p.map((q) => q.join(',')).join(' L');
  const dx = [], m = [], t = new Array(n);
  for (let i = 0; i < n - 1; i++) { dx[i] = p[i + 1][0] - p[i][0]; m[i] = dx[i] ? (p[i + 1][1] - p[i][1]) / dx[i] : 0; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], h = a * a + b * b;
    if (h > 9) { const k = 3 / Math.sqrt(h); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${p[i][0] + h},${p[i][1] + t[i] * h} ${p[i + 1][0] - h},${p[i + 1][1] - t[i + 1] * h} ${p[i + 1][0]},${p[i + 1][1]}`;
  }
  return d;
}

function drawChart() {
  const host = $('chart');
  const pts = chartData && chartData.points;
  if (!pts || pts.length < 2) return;
  host.innerHTML = '';
  const W = Math.max(280, host.clientWidth);
  const H = W < 520 ? 220 : 280;
  const m = { top: 16, right: W < 520 ? 56 : 64, bottom: 30, left: 40 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const yMax = niceMax(Math.max(...pts.map((p) => p.n)));
  const x = (t) => m.left + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * iw);
  const y = (n) => m.top + ih - (n / yMax) * ih;

  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img',
    'aria-label': `Line chart of the count over time, from ${people(pts[0].n)} on ${fmtFull.format(t0)} to ${people(pts[pts.length - 1].n)} on ${fmtFull.format(t1)}.` }, host);

  // Gridlines + y labels (clean steps)
  const ySteps = 4;
  for (let i = 0; i <= ySteps; i++) {
    const v = (yMax / ySteps) * i;
    const yy = Math.round(y(v)) + 0.5;
    svgEl('line', { x1: m.left, x2: W - m.right, y1: yy, y2: yy, class: i === 0 ? 'c-base' : 'c-grid' }, svg);
    const lab = svgEl('text', { x: m.left - 8, y: yy + 4, class: 'c-label', 'text-anchor': 'end' }, svg);
    lab.textContent = Math.round(v).toLocaleString('en-IN');
  }

  // X labels: one per IST day, or every 6 hours for short ranges
  const span = t1 - t0;
  const every = span > 1.5 * DAY ? DAY : 6 * 3600000;
  let tick = Math.ceil((t0 + IST_OFFSET) / every) * every - IST_OFFSET;
  const minGap = 64;
  let lastX = -Infinity;
  for (; tick <= t1; tick += every) {
    const xx = x(tick);
    if (xx - lastX < minGap || xx > W - m.right - 10) continue;
    lastX = xx;
    svgEl('line', { x1: Math.round(xx) + 0.5, x2: Math.round(xx) + 0.5, y1: m.top + ih, y2: m.top + ih + 5, class: 'c-base' }, svg);
    const lab = svgEl('text', { x: xx, y: H - 8, class: 'c-label', 'text-anchor': 'middle' }, svg);
    lab.textContent = every === DAY ? fmtDay.format(tick).replace(/,/g, '') : fmtHour.format(tick);
  }

  // Smooth line + soft area. Monotone curve: it bends smoothly but never overshoots,
  // so it can't suggest a dip or a peak the data doesn't have.
  const xy = pts.map((p) => [x(p.t), y(p.n)]);
  const d = smoothPath(xy);
  svgEl('path', { d: `${d} L${xy[xy.length - 1][0]},${y(0)} L${xy[0][0]},${y(0)} Z`, class: 'c-area' }, svg);
  svgEl('path', { d, class: 'c-line' }, svg);
  // One small dot per 6-hour block (skip if points get too dense to read)
  if (iw / pts.length >= 14) {
    for (let i = 0; i < pts.length - 1; i++) svgEl('circle', { cx: xy[i][0], cy: xy[i][1], r: 3.5, class: 'c-pt' }, svg);
  }

  // End marker + direct label
  const last = pts[pts.length - 1];
  svgEl('circle', { cx: x(last.t), cy: y(last.n), r: 5, class: 'c-dot' }, svg);
  const endLab = svgEl('text', { x: x(last.t) + 10, y: y(last.n) + 5, class: 'c-end' }, svg);
  endLab.textContent = last.n.toLocaleString('en-IN');

  // Hover / touch / keyboard readout (read-only: no filters or zoom)
  const hair = svgEl('line', { y1: m.top, y2: m.top + ih, class: 'c-hair', visibility: 'hidden' }, svg);
  const hdot = svgEl('circle', { r: 5, class: 'c-dot', visibility: 'hidden' }, svg);
  const tip = document.createElement('div');
  tip.className = 'c-tip';
  tip.hidden = true;
  host.appendChild(tip);
  const hit = svgEl('rect', { x: m.left, y: m.top, width: iw, height: ih, fill: 'transparent' }, svg);
  let idx = pts.length - 1;
  function show(i) {
    idx = Math.max(0, Math.min(pts.length - 1, i));
    const p = pts[idx];
    const px = x(p.t), py = y(p.n);
    hair.setAttribute('x1', px); hair.setAttribute('x2', px); hair.setAttribute('visibility', 'visible');
    hdot.setAttribute('cx', px); hdot.setAttribute('cy', py); hdot.setAttribute('visibility', 'visible');
    tip.innerHTML = `<strong>${people(p.n)}</strong><span>${fmtFull.format(p.t)}</span>`;
    tip.hidden = false;
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(Math.max(px - tw / 2, 0), W - tw) + 'px';
    tip.style.top = Math.max(py - 64, 0) + 'px';
  }
  function hide() {
    hair.setAttribute('visibility', 'hidden'); hdot.setAttribute('visibility', 'hidden'); tip.hidden = true;
  }
  function nearest(evt) {
    const r = svg.getBoundingClientRect();
    const px = ((evt.clientX - r.left) / r.width) * W;
    const t = t0 + ((px - m.left) / iw) * (t1 - t0);
    let best = 0;
    for (let i = 1; i < pts.length; i++) if (Math.abs(pts[i].t - t) < Math.abs(pts[best].t - t)) best = i;
    return best;
  }
  hit.addEventListener('pointermove', (e) => show(nearest(e)));
  hit.addEventListener('pointerdown', (e) => show(nearest(e)));
  hit.addEventListener('pointerleave', hide);
  host.tabIndex = 0;
  host.onkeydown = (e) => {
    if (e.key === 'ArrowLeft') { show(idx - 1); e.preventDefault(); }
    if (e.key === 'ArrowRight') { show(idx + 1); e.preventDefault(); }
    if (e.key === 'Escape') hide();
  };
  host.onblur = hide;
}

function fillChartText() {
  const pts = chartData.points;
  const last = pts[pts.length - 1];
  const dayAgo = last.t - DAY;
  let before = pts[0];
  for (const p of pts) if (p.t <= dayAgo) before = p;
  const diff = last.n - before.n;
  const since = before === pts[0] && pts[0].t > dayAgo ? 'since tracking began' : 'in the last 24 hours';
  $('chart-summary').textContent = diff > 0
    ? `${people(diff)} added ${since}. Each dot shows the count at that time (one every 6 hours).`
    : `No change ${since}.`;
  // Table: only rows where the count changed, plus the latest
  const rows = [];
  pts.forEach((p, i) => { if (i === 0 || p.n !== pts[i - 1].n || i === pts.length - 1) rows.push(p); });
  $('chart-rows').innerHTML = rows.map((p) => `<tr><td>${fmtFull.format(p.t)}</td><td>${p.n.toLocaleString('en-IN')}</td></tr>`).join('');
}

async function loadChart() {
  try {
    const data = await api('/api/history');
    if (!data.enabled || !data.points || data.points.length < 2) { $('chart-box').hidden = true; return; }
    chartData = data;
    $('chart-box').hidden = false;
    fillChartText();
    drawChart();
  } catch (e) { /* keep last chart */ }
}
loadChart();
setInterval(loadChart, 120000);
if (window.ResizeObserver) {
  let lastW = 0;
  new ResizeObserver((entries) => {
    const w = Math.round(entries[0].contentRect.width);
    if (w !== lastW) { lastW = w; drawChart(); }
  }).observe($('chart'));
}

// ---------- Carlos the site doggo (thank-you after every sign-in) ----------
let doggoLastFocus = null;
function showDoggo() {
  const el = $('doggo');
  doggoLastFocus = document.activeElement;
  el.hidden = false;
  el.classList.remove('play'); void el.offsetWidth; el.classList.add('play');
  setTimeout(() => $('doggo-close').focus(), 50);
}
function hideDoggo() {
  $('doggo').hidden = true;
  $('doggo').classList.remove('play');
  if (doggoLastFocus && doggoLastFocus.focus) doggoLastFocus.focus();
}
$('doggo-close').addEventListener('click', hideDoggo);
$('doggo').addEventListener('click', (e) => { if (e.target === $('doggo')) hideDoggo(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('doggo').hidden) hideDoggo(); });
// Tapping Carlos makes him yip again
document.querySelector('.doggo-stage').addEventListener('click', () => {
  const el = $('doggo'); el.classList.remove('play'); void el.offsetWidth; el.classList.add('play');
});

// ---------- Head pats for Carlos (hover on desktop, tap on phones) ----------
(function () {
  const btn = $('pat-carlos');
  const wrap = btn.closest('.pat-wrap');
  let t = null;
  function pat() {
    wrap.classList.remove('patted'); void wrap.offsetWidth; wrap.classList.add('patted');
    clearTimeout(t);
    t = setTimeout(() => wrap.classList.remove('patted'), 2600);
  }
  btn.addEventListener('click', pat);
  btn.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') pat(); });
})();
