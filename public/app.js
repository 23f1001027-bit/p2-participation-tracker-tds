'use strict';

const $ = (id) => document.getElementById(id);
let config = null;
let me = null;
let shownCount = null;
let pollTimer = null;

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

function show(view) {
  $('view-login').hidden = view !== 'login';
  $('view-app').hidden = view !== 'app';
  $('user').hidden = view !== 'app';
}

function showError(el, msg) {
  el.textContent = msg || '';
  el.hidden = !msg;
}

// ---------- Sign-in ----------
function renderGoogleButton() {
  if (!window.google || !google.accounts || !google.accounts.id) {
    return setTimeout(renderGoogleButton, 150);
  }
  if (!config.clientId) {
    return showError($('login-error'), 'Sign-in is not configured yet (GOOGLE_CLIENT_ID missing).');
  }
  google.accounts.id.initialize({
    client_id: config.clientId,
    callback: onCredential,
    hd: config.domain,           // hint Google to show only this domain's accounts
    ux_mode: 'popup',
    auto_select: false,
  });
  google.accounts.id.renderButton($('gsi-button'), {
    theme: 'filled_black',
    size: 'large',
    shape: 'pill',
    text: 'signin_with',
    logo_alignment: 'left',
  });
}

async function onCredential(response) {
  showError($('login-error'), '');
  try {
    await api('/auth/google', { method: 'POST', body: JSON.stringify({ credential: response.credential }) });
    await boot();
  } catch (e) {
    showError($('login-error'), e.message);
  }
}

$('logout').addEventListener('click', async () => {
  await api('/auth/logout', { method: 'POST', body: '{}' }).catch(() => {});
  if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
  clearInterval(pollTimer);
  shownCount = null;
  await boot();
});

// ---------- Counter ----------
function animateCount(to) {
  const el = $('count');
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
  if (!iso) return 'No one yet';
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
  } catch (e) {
    if (e.status === 401) { clearInterval(pollTimer); return boot(); }
  }
}

function renderStatus() {
  const btn = $('toggle');
  btn.disabled = false;
  if (me.answered) {
    $('status-text').innerHTML = '<span class="ok">✓</span> You\'re counted';
    btn.textContent = 'Undo: I haven\'t answered';
    btn.className = 'ghost';
  } else {
    $('status-text').textContent = 'You\'re not counted yet';
    btn.textContent = 'I\'ve answered in the bot';
    btn.className = 'primary';
  }
  if (Date.now() > new Date(config.deadline).getTime()) {
    btn.disabled = true;
    btn.textContent = 'Deadline passed';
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
async function boot() {
  if (!config) config = await api('/api/config');
  $('domain-label').textContent = '@' + config.domain;
  me = await api('/api/me');
  if (!me.loggedIn) {
    show('login');
    renderGoogleButton();
    return;
  }
  show('app');
  $('user-name').textContent = me.name;
  renderStatus();
  await refreshCount();
  clearInterval(pollTimer);
  pollTimer = setInterval(refreshCount, 15000);
}

setInterval(() => config && tick(), 1000);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && me && me.loggedIn) refreshCount();
});
boot().then(tick).catch(() => {
  show('login');
  showError($('login-error'), 'Could not reach the server. Refresh in a moment (free servers take ~30s to wake up).');
});
