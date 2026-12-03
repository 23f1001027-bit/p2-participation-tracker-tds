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

async function onCredential(response) {
  showError($('login-error'), '');
  try {
    await api('/auth/google', { method: 'POST', body: JSON.stringify({ credential: response.credential }) });
    await loadMe();
    refreshCount();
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
  if (me.loggedIn) {
    $('user-name').textContent = me.name;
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
setInterval(refreshCount, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCount(); });
boot().catch(() => {
  $('view-login').hidden = false;
  showError($('login-error'), 'Could not reach the server. Refresh in a moment (the free server takes ~30s to wake up).');
});
