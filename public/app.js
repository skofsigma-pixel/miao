// miao messenger frontend
const API = '';

const EMOJI_POOL = ['🦊','🐱','🐼','🐨','🐯','🦁','🐸','🐵','🐔','🐧','🦄','🐙','🦋','🦉','🐝','🐢','🐳','🐬','🦈','🐠','🐡','🦀','🐌','🐞','🌸','🌼','🌻','🌷','🌹','🍀','🌿','🍕','🍩','🍰','🎨','🎧','🎸','🚀','⚡','🌙','☀️','🔥','💎','🍓','🍎','🌈','⭐','🪐','🎯','🎲','🐲','🌵','🍄','🌊','❄️','🎃','🎄','🎁','🐺','🦝','🐈','🐕','🐖','🐑','🐂','🐄','🐎','🦓','🐘','🦒','🐪','🐫','🦘','🦥','🦦','🐾','🐉'];

const state = {
  token: localStorage.getItem('miao_token') || null,
  user: JSON.parse(localStorage.getItem('miao_user') || 'null'),
  view: 'feed',
  mediaRecorder: null,
  recChunks: [],
  recStream: null,
  recStart: 0,
  recTimer: null,
  recAnalyser: null,
  drawing: false,
  adminTab: 'users',
  feedTimer: null,
  sse: null,
  unread: { notif: 0, dm: 0 },
  currentDM: null,
  currentDMUser: null,
  dmMessages: [],
  commentsFor: null,
  online: new Set(),
  conversations: [],
  dmTab: 'all',
  dmSearchOpen: false,
  typingTimer: null,
  lastTypingSent: 0,
  typingFromOther: { username: null, until: 0 },
  typingHideTimer: null,
  pendingNewCount: 0
};

// ============= UTIL =============
function $(sel, root=document) { return root.querySelector(sel); }
function $$(sel, root=document) { return [...root.querySelectorAll(sel)]; }

function api(path, opts={}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers||{}) };
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  return fetch(API + path, { ...opts, headers, body: opts.body ? JSON.stringify(opts.body) : undefined })
    .then(async r => {
      let data = null;
      try { data = await r.json(); } catch (e) { data = {}; }
      if (!r.ok) throw new Error((data && data.error) || 'Request failed');
      return data;
    });
}

function toast(msg, ms=2200) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hidden'), ms);
}

function timeAgo(ts) {
  if (!ts) return '';
  const diff = Math.floor(Date.now()/1000 - ts);
  if (diff < 60) return 'только что';
  if (diff < 3600) return Math.floor(diff/60) + ' мин';
  if (diff < 86400) return Math.floor(diff/3600) + ' ч';
  return Math.floor(diff/86400) + ' дн';
}

function exactTime(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function hhmm(ts) {
  if (!ts) return '';
  const d = new Date(ts * 1000);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function dmConvTime(ts) {
  if (!ts) return '';
  const now = new Date();
  const d = new Date(ts * 1000);
  const sameDay = now.toDateString() === d.toDateString();
  if (sameDay) return hhmm(ts);
  const yest = new Date(); yest.setDate(now.getDate() - 1);
  if (yest.toDateString() === d.toDateString()) return 'вчера';
  if (now.getFullYear() === d.getFullYear()) {
    return String(d.getDate()).padStart(2,'0') + '.' + String(d.getMonth()+1).padStart(2,'0');
  }
  return String(d.getDate()).padStart(2,'0') + '.' + String(d.getMonth()+1).padStart(2,'0') + '.' + String(d.getFullYear()).slice(-2);
}

function dayLabel(ts) {
  const now = new Date();
  const d = new Date(ts * 1000);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diffDays = Math.round((today - day) / 86400000);
  if (diffDays === 0) return 'Сегодня';
  if (diffDays === 1) return 'Вчера';
  if (diffDays < 7) return d.toLocaleDateString('ru-RU', { weekday: 'long' });
  if (now.getFullYear() === d.getFullYear()) {
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
  }
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
}

function dayKey(ts) {
  const d = new Date(ts * 1000);
  return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate();
}

const URL_RE = /\b((?:https?:\/\/|www\.)[^\s<>"']+)/gi;
function linkifyEscaped(escapedText) {
  // text is already HTML-escaped; safe to wrap matches in <a>
  return escapedText.replace(URL_RE, (m) => {
    const href = m.startsWith('http') ? m : 'https://' + m;
    return `<a href="${href}" target="_blank" rel="noopener noreferrer">${m}</a>`;
  });
}

function escapeHTML(s) {
  return String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function formatBody(text) {
  return linkifyEscaped(escapeHTML(text));
}

function ownerCrown() {
  return `<svg class="crown-icon" viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-label="owner"><path d="M5 16L3 5l5.5 4L12 4l3.5 5L21 5l-2 11H5zm0 2h14v2H5v-2z"/></svg>`;
}

function userEmojiFor(user) {
  return (user && user.avatar_emoji) || (user && user.username ? userEmoji(user.username) : '🙂');
}
function userEmoji(username) {
  let h = 0;
  const s = username || 'user';
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return EMOJI_POOL[h % EMOJI_POOL.length];
}

function avatarHTML(user, extraClass='') {
  if (user.avatar) {
    return `<div class="ava ${extraClass}" style="background-image:url(${user.avatar});background-size:cover;"></div>`;
  }
  return `<div class="ava ${extraClass}">${userEmojiFor(user)}</div>`;
}

function playNotifSound() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)();
    const o = a.createOscillator();
    const g = a.createGain();
    o.connect(g); g.connect(a.destination);
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.08, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, a.currentTime + 0.18);
    o.start();
    o.stop(a.currentTime + 0.18);
  } catch (e) {}
}

function showNotifToast(n) {
  const el = $('#notifToast');
  if (!n.from_username) return;
  const fakeUser = {
    username: n.from_username,
    avatar: n.from_avatar,
    avatar_emoji: n.from_emoji,
    role: n.from_role
  };
  const text = n.type === 'like' ? '❤️ оценил твой пост'
              : n.type === 'comment' ? '💬 прокомментировал твой пост'
              : n.type === 'dm' ? '✉️ ' + escapeHTML((n.extra && n.extra.text) || 'Сообщение') : 'уведомление';
  el.innerHTML = `${avatarHTML(fakeUser)} <div class="nt-body"><b>@${escapeHTML(n.from_username)}</b><span>${text}</span></div>`;
  el.classList.remove('hidden');
  el.classList.add('show');
  clearTimeout(showNotifToast._t);
  showNotifToast._t = setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.classList.add('hidden'), 250); }, 3500);
}

function updateBadges() {
  const nb = $('#notifBadge');
  const rb = $('#notifRailBadge');
  const db = $('#dmBadge');
  if (state.unread.notif > 0) {
    nb.textContent = state.unread.notif > 99 ? '99+' : state.unread.notif;
    nb.classList.remove('hidden');
    rb.textContent = state.unread.notif > 99 ? '99+' : state.unread.notif;
    rb.classList.remove('hidden');
  } else {
    nb.classList.add('hidden');
    rb.classList.add('hidden');
  }
  if (state.unread.dm > 0) {
    db.textContent = state.unread.dm > 99 ? '99+' : state.unread.dm;
    db.classList.remove('hidden');
  } else {
    db.classList.add('hidden');
  }
}

// ============= AUTH =============
function showAuth() {
  $('#authModal').classList.remove('hidden');
  $('#sideRail').classList.add('hidden');
  $('#messenger').classList.add('hidden');
}
function hideAuth() {
  $('#authModal').classList.add('hidden');
  $('#sideRail').classList.remove('hidden');
  $('#messenger').classList.remove('hidden');
}

$$('.tab').forEach(t => t.addEventListener('click', () => {
  $$('.tab').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  const tab = t.dataset.tab;
  $('#loginForm').classList.toggle('hidden', tab !== 'login');
  $('#registerForm').classList.toggle('hidden', tab !== 'register');
  $('#loginErr').textContent = '';
  $('#registerErr').textContent = '';
}));

$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  const fd = new FormData(e.target);
  try {
    const { token, user } = await api('/api/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
    onAuth(token, user);
  } catch (err) { $('#loginErr').textContent = err.message; }
});

$('#registerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#registerErr').textContent = '';
  const fd = new FormData(e.target);
  try {
    const { token, user } = await api('/api/register', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password'), display_name: fd.get('display_name') } });
    onAuth(token, user);
  } catch (err) { $('#registerErr').textContent = err.message; }
});

function onAuth(token, user) {
  state.token = token;
  state.user = user;
  localStorage.setItem('miao_token', token);
  localStorage.setItem('miao_user', JSON.stringify(user));
  hideAuth();
  boot();
}

function logout() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('miao_token');
  localStorage.removeItem('miao_user');
  if (state.feedTimer) { clearInterval(state.feedTimer); state.feedTimer = null; }
  if (state.sse) { state.sse.close(); state.sse = null; }
  location.reload();
}
$('#logoutBtn').addEventListener('click', logout);
$('#logoutBtn2').addEventListener('click', logout);

// ============= BOOT =============
async function boot() {
  if (!state.token) { showAuth(); return; }
  try {
    const { user } = await api('/api/me');
    state.user = user;
    localStorage.setItem('miao_user', JSON.stringify(user));
  } catch (e) {
    localStorage.removeItem('miao_token');
    localStorage.removeItem('miao_user');
    state.token = null; state.user = null;
    showAuth(); return;
  }
  renderMe();
  applyAdminVisibility();
  switchView('feed');
  await loadFeed();
  await loadUnread();
  startSSE();
  if (state.feedTimer) clearInterval(state.feedTimer);
  state.feedTimer = setInterval(loadFeed, 8000);
}

function applyAdminVisibility() {
  const isOwner = state.user && state.user.role === 'owner';
  $$('.admin-only').forEach(el => el.classList.toggle('hidden', !isOwner));
}

function renderMe() {
  const u = state.user;
  if (!u) return;
  const ava = u.avatar ? `style="background-image:url(${u.avatar});background-size:cover;"` : '';
  $('#meChip').innerHTML = `
    <div class="ava" ${ava}>${u.avatar ? '' : userEmojiFor(u)}</div>
    <span>@${escapeHTML(u.username)}</span>
  `;
  $('#displayName').value = u.display_name || '';
  $('#bio').value = u.bio || '';
  $('#username').value = u.username;
  const ab = $('#avatarBig');
  const ae = $('#avatarEmoji');
  if (u.avatar) {
    ab.style.backgroundImage = `url(${u.avatar})`;
    ab.style.backgroundSize = 'cover';
    ae.style.display = 'none';
  } else {
    ab.style.backgroundImage = '';
    ae.textContent = u.avatar_emoji || userEmojiFor(u);
    ae.style.display = '';
  }
  const pb = $('#profileBanner');
  if (u.banner) pb.style.backgroundImage = `url(${u.banner})`;
  $('#setUsername').textContent = '@' + u.username;
  $('#setRole').textContent = u.role === 'owner' ? '👑 Владелец' : u.role === 'mod' ? '🛡 Модератор' : 'Пользователь';
}

// ============= VIEWS =============
$$('.rail-btn[data-view]').forEach(b => b.addEventListener('click', () => switchView(b.dataset.view)));

function switchView(name) {
  state.view = name;
  $$('.rail-btn[data-view]').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach(v => v.classList.add('hidden'));
  $('#view-' + name).classList.remove('hidden');
  if (name === 'feed') loadFeed();
  if (name === 'profile') renderMe();
  if (name === 'banner') initBannerCanvas();
  if (name === 'admin') loadAdmin();
  if (name === 'dms') { loadConversations(); }
  if (name === 'notifications') { loadNotifications(true); }
}

$('#topNotifBtn').addEventListener('click', () => switchView('notifications'));

// ============= FEED =============
async function loadFeed() {
  try {
    const { messages } = await api('/api/feed');
    renderFeed(messages);
  } catch (e) { console.error(e); }
}

function renderFeed(messages) {
  const feed = $('#feed');
  const me = state.user.id;
  const html = messages.map(m => {
    let body = '';
    if (m.type === 'text') body = `<div class="msg-text">${formatBody(m.text)}</div>`;
    else if (m.type === 'image') body = `<img class="msg-media" src="${m.media_path}" alt="" loading="lazy">`;
    else if (m.type === 'voice') body = `<audio class="msg-media voice" controls preload="metadata" src="${m.media_path}"></audio>`;
    const crown = m.role === 'owner' ? ownerCrown() : '';
    const isOwner = state.user.role === 'owner';
    const delBtn = (m.user_id === me || isOwner) ? `<button class="msg-delete" data-id="${m.id}">удалить</button>` : '';
    const liked = !!m.liked;
    const showEmojiInName = !!m.avatar;
    return `
      <div class="msg ${m.user_id === me ? 'mine' : ''} ${isOwner && m.user_id !== me ? 'highlight' : ''}" data-mid="${m.id}">
        <div class="msg-head">
          ${avatarHTML(m)}
          <div class="msg-author">
            <div class="msg-name">
              ${showEmojiInName ? `<span class="emj">${userEmojiFor(m)}</span>` : ''}
              <span class="name">@${escapeHTML(m.username)}</span>
              ${crown}
            </div>
          </div>
          <span class="time" title="${exactTime(m.created_at)}">${timeAgo(m.created_at)}</span>
          ${delBtn}
        </div>
        ${body}
        <div class="msg-actions">
          <button class="act-btn like-btn ${liked ? 'liked' : ''}" data-id="${m.id}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="${liked ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <span class="like-count">${m.like_count || 0}</span>
          </button>
          <button class="act-btn comment-btn" data-id="${m.id}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            <span class="comment-count">${m.comment_count || 0}</span>
          </button>
        </div>
      </div>
    `;
  }).join('');
  feed.innerHTML = html || '<div class="hint" style="text-align:center;margin-top:40px;">Лента пуста. Напиши первое сообщение!</div>';

  const nearBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 200;
  if (nearBottom) feed.scrollTop = feed.scrollHeight;

  $$('.msg-delete').forEach(btn => btn.addEventListener('click', async () => {
    if (!confirm('Удалить сообщение?')) return;
    try {
      await api('/api/messages/' + btn.dataset.id, { method: 'DELETE' });
      loadFeed();
    } catch (e) { toast(e.message); }
  }));

  $$('.like-btn').forEach(btn => btn.addEventListener('click', async () => {
    const id = btn.dataset.id;
    btn.disabled = true;
    try {
      const r = await api('/api/messages/' + id + '/like', { method: 'POST' });
      btn.classList.toggle('liked', !!r.liked);
      const cnt = btn.querySelector('.like-count');
      cnt.textContent = r.count;
      const svg = btn.querySelector('svg');
      svg.setAttribute('fill', r.liked ? 'currentColor' : 'none');
    } catch (e) { toast(e.message); }
    btn.disabled = false;
  }));

  $$('.comment-btn').forEach(btn => btn.addEventListener('click', () => openComments(parseInt(btn.dataset.id))));
}

// ============= COMPOSER =============
const msgInput = $('#msgInput');
msgInput.addEventListener('input', () => {
  msgInput.style.height = 'auto';
  msgInput.style.height = Math.min(msgInput.scrollHeight, 120) + 'px';
});
msgInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendText();
  }
});
$('#sendBtn').addEventListener('click', sendText);

async function sendText() {
  const text = msgInput.value.trim();
  if (!text) return;
  $('#sendBtn').disabled = true;
  try {
    await api('/api/messages', { method: 'POST', body: { type: 'text', text } });
    msgInput.value = '';
    msgInput.style.height = 'auto';
    await loadFeed();
  } catch (e) { toast(e.message); }
  $('#sendBtn').disabled = false;
}

// emoji picker
const QUICK_EMOJI = ['😀','😂','😍','🥰','😎','🤩','😭','😡','🤔','😴','🥳','🤗','👍','👎','👏','🙌','🔥','✨','💯','❤️','💔','💖','🎉','🎊','🌟','⭐','🍕','🍔','☕','🐱','🐶','🦊','🐼','🌸','🌈','☀️','🌙'];
const emojiBtn = $('#emojiBtn');
const emojiPicker = $('#emojiPicker');
emojiPicker.innerHTML = QUICK_EMOJI.map(e => `<button data-e="${e}">${e}</button>`).join('');
emojiBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  emojiPicker.classList.toggle('hidden');
});
document.addEventListener('click', (e) => {
  if (!emojiPicker.contains(e.target) && e.target !== emojiBtn && !emojiBtn.contains(e.target)) emojiPicker.classList.add('hidden');
});
emojiPicker.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  msgInput.value += b.dataset.e;
  msgInput.focus();
});

// ============= PHOTO =============
$('#attachPhoto').addEventListener('click', () => $('#photoInput').click());
$('#photoInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    toast('Загружаю фото...');
    const path = await uploadFile(file, 'media');
    await api('/api/messages', { method: 'POST', body: { type: 'image', media_path: path } });
    await loadFeed();
  } catch (err) { toast('Ошибка: ' + err.message); }
  e.target.value = '';
});

async function uploadFile(file, kind) {
  const fd = new FormData();
  fd.append('file', file);
  const r = await fetch(API + '/api/upload?kind=' + kind, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + state.token },
    body: fd
  });
  let data = {};
  try { data = await r.json(); } catch (e) {}
  if (!r.ok) throw new Error(data.error || ('HTTP ' + r.status));
  return data.path;
}

// ============= VOICE =============
$('#recordVoice').addEventListener('click', () => {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    toast('Микрофон не поддерживается');
    return;
  }
  $('#voiceModal').classList.remove('hidden');
  setupVoiceUI();
});

function setupVoiceUI() {
  const wave = $('#recWave');
  wave.classList.add('idle');
  wave.innerHTML = '';
  for (let i=0; i<40; i++) { const b = document.createElement('div'); b.className='bar'; wave.appendChild(b); }
  $('#recState').textContent = 'Готов к записи';
  $('#recState').classList.remove('recording');
  $('#recToggle').textContent = 'Записать';
}

$('#recCancel').addEventListener('click', () => {
  stopRec();
  $('#voiceModal').classList.add('hidden');
});
$('#recToggle').addEventListener('click', async () => {
  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    stopRec(true);
  } else {
    await startRec();
  }
});

async function startRec() {
  try {
    state.recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : (MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '');
    state.mediaRecorder = mime ? new MediaRecorder(state.recStream, { mimeType: mime }) : new MediaRecorder(state.recStream);
    state.recChunks = [];
    state.mediaRecorder.ondataavailable = e => { if (e.data.size) state.recChunks.push(e.data); };
    state.mediaRecorder.onstop = async () => {
      const type = state.mediaRecorder.mimeType || 'audio/webm';
      const blob = new Blob(state.recChunks, { type });
      const ext = type.includes('ogg') ? 'ogg' : 'webm';
      const file = new File([blob], 'voice.' + ext, { type });
      try {
        toast('Загружаю голосовое...');
        const path = await uploadFile(file, 'voice');
        await api('/api/messages', { method: 'POST', body: { type: 'voice', media_path: path } });
        await loadFeed();
      } catch (e) { toast('Ошибка: ' + e.message); }
      $('#voiceModal').classList.add('hidden');
      cleanupRec();
    };
    state.mediaRecorder.start();
    state.recStart = Date.now();
    $('#recState').textContent = 'Идёт запись... 0:00';
    $('#recState').classList.add('recording');
    $('#recToggle').textContent = 'Стоп';
    $('#recWave').classList.remove('idle');

    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    const src = audioCtx.createMediaStreamSource(state.recStream);
    const analyser = audioCtx.createAnalyser();
    analyser.fftSize = 64;
    src.connect(analyser);
    state.recAnalyser = analyser;
    const bars = $$('.bar', $('#recWave'));
    state.recTimer = setInterval(() => {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(data);
      bars.forEach((b, i) => {
        const v = data[i % data.length] / 255;
        b.style.height = (4 + v * 50) + 'px';
      });
      const s = Math.floor((Date.now() - state.recStart) / 1000);
      $('#recState').textContent = `Идёт запись... ${Math.floor(s/60)}:${String(s%60).padStart(2,'0')}`;
    }, 60);
  } catch (e) {
    console.error(e);
    toast('Нет доступа к микрофону');
    $('#voiceModal').classList.add('hidden');
  }
}

function stopRec(save=false) {
  if (state.mediaRecorder && state.mediaRecorder.state === 'recording') {
    state.mediaRecorder.stop();
  } else {
    cleanupRec();
    if (!save) $('#voiceModal').classList.add('hidden');
  }
}

function cleanupRec() {
  if (state.recStream) { state.recStream.getTracks().forEach(t => t.stop()); state.recStream = null; }
  state.mediaRecorder = null;
  if (state.recTimer) { clearInterval(state.recTimer); state.recTimer = null; }
  state.recAnalyser = null;
}

// ============= PROFILE =============
$('#saveProfile').addEventListener('click', async () => {
  try {
    const body = {
      display_name: $('#displayName').value,
      bio: $('#bio').value
    };
    const { user } = await api('/api/profile', { method: 'POST', body });
    state.user = user;
    localStorage.setItem('miao_user', JSON.stringify(user));
    renderMe();
    toast('Профиль сохранён');
  } catch (e) { toast(e.message); }
});

$('#avatarInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    toast('Загружаю аватар...');
    const path = await uploadFile(file, 'avatar');
    const { user } = await api('/api/profile', { method: 'POST', body: { avatar: path, avatar_emoji: null } });
    state.user = user;
    localStorage.setItem('miao_user', JSON.stringify(user));
    renderMe();
  } catch (err) { toast(err.message); }
  e.target.value = '';
});

$('#clearAvatarBtn').addEventListener('click', async () => {
  try {
    const { user } = await api('/api/profile', { method: 'POST', body: { avatar: null } });
    state.user = user;
    localStorage.setItem('miao_user', JSON.stringify(user));
    renderMe();
    toast('Аватар сброшен');
  } catch (err) { toast(err.message); }
});

const emojiGrid = $('#emojiGrid');
emojiGrid.innerHTML = EMOJI_POOL.map(e => `<button data-e="${e}">${e}</button>`).join('');
$('#changeEmojiBtn').addEventListener('click', () => $('#emojiPickerModal').classList.remove('hidden'));
$('#emojiPickerClose').addEventListener('click', () => $('#emojiPickerModal').classList.add('hidden'));
emojiGrid.addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const emoji = b.dataset.e;
  try {
    const { user } = await api('/api/profile', { method: 'POST', body: { avatar_emoji: emoji, avatar: null } });
    state.user = user;
    localStorage.setItem('miao_user', JSON.stringify(user));
    renderMe();
    toast('Эмодзи обновлён');
    $('#emojiPickerModal').classList.add('hidden');
  } catch (err) { toast(err.message); }
});

// ============= BANNER CANVAS =============
function initBannerCanvas() {
  const canvas = $('#bannerCanvas');
  if (canvas._inited) return;
  canvas._inited = true;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1c1c1c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  function getPos(e) {
    const r = canvas.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const y = (e.touches ? e.touches[0].clientY : e.clientY) - r.top;
    return { x: x * (canvas.width / r.width), y: y * (canvas.height / r.height) };
  }

  function start(e) {
    e.preventDefault();
    state.drawing = true;
    const p = getPos(e);
    state.lastX = p.x; state.lastY = p.y;
  }
  function move(e) {
    if (!state.drawing) return;
    e.preventDefault();
    const p = getPos(e);
    ctx.strokeStyle = $('#brushColor').value;
    ctx.lineWidth = parseInt($('#brushSize').value);
    ctx.beginPath();
    ctx.moveTo(state.lastX, state.lastY);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    state.lastX = p.x; state.lastY = p.y;
  }
  function end() { state.drawing = false; }

  canvas.addEventListener('mousedown', start);
  canvas.addEventListener('mousemove', move);
  window.addEventListener('mouseup', end);
  canvas.addEventListener('touchstart', start);
  canvas.addEventListener('touchmove', move);
  canvas.addEventListener('touchend', end);
}

$('#clearCanvas').addEventListener('click', () => {
  const canvas = $('#bannerCanvas');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#1c1c1c';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
});

$('#saveBanner').addEventListener('click', async () => {
  const canvas = $('#bannerCanvas');
  const blob = await new Promise(res => canvas.toBlob(res, 'image/png'));
  const file = new File([blob], 'banner.png', { type: 'image/png' });
  try {
    toast('Сохраняю баннер...');
    const path = await uploadFile(file, 'banner');
    const { user } = await api('/api/profile', { method: 'POST', body: { banner: path } });
    state.user = user;
    localStorage.setItem('miao_user', JSON.stringify(user));
    renderMe();
    toast('Баннер сохранён');
  } catch (e) { toast(e.message); }
});

// ============= ADMIN =============
$$('.admin-tab').forEach(t => t.addEventListener('click', () => {
  $$('.admin-tab').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  state.adminTab = t.dataset.atab;
  loadAdmin();
}));

async function loadAdmin() {
  if (state.user.role !== 'owner') return;
  const list = $('#adminList');
  if (state.adminTab === 'users') {
    try {
      const { users } = await api('/api/admin/users');
      list.innerHTML = users.map(u => `
        <div class="admin-item" data-id="${u.id}">
          <div class="ava">${userEmojiFor({username: u.username, avatar_emoji: null})}</div>
          <div class="info">
            <b>@${escapeHTML(u.username)} ${u.role === 'owner' ? ownerCrown() : ''}</b>
            <small>id: ${u.id} · зарегистрирован ${timeAgo(u.created_at)} назад</small>
          </div>
          <select class="role-select" ${u.id === state.user.id ? 'disabled' : ''}>
            <option value="user" ${u.role === 'user' ? 'selected' : ''}>user</option>
            <option value="mod" ${u.role === 'mod' ? 'selected' : ''}>mod</option>
            <option value="owner" ${u.role === 'owner' ? 'selected' : ''}>owner</option>
          </select>
          <button class="ban-btn danger" ${u.id === state.user.id ? 'disabled' : ''}>Удалить</button>
        </div>
      `).join('');
      $$('.role-select').forEach(sel => sel.addEventListener('change', async (e) => {
        const id = e.target.closest('.admin-item').dataset.id;
        try {
          await api(`/api/admin/users/${id}/role`, { method: 'POST', body: { role: sel.value } });
          toast('Роль обновлена');
        } catch (err) { toast(err.message); }
      }));
      $$('.ban-btn').forEach(btn => btn.addEventListener('click', async (e) => {
        if (!confirm('Удалить пользователя?')) return;
        const id = e.target.closest('.admin-item').dataset.id;
        try {
          await api(`/api/admin/users/${id}/ban`, { method: 'POST' });
          loadAdmin();
          toast('Пользователь удалён');
        } catch (err) { toast(err.message); }
      }));
    } catch (e) { list.innerHTML = '<div class="hint">Ошибка загрузки</div>'; }
  } else {
    try {
      const { messages } = await api('/api/feed');
      list.innerHTML = messages.slice(-50).reverse().map(m => `
        <div class="admin-item" data-id="${m.id}">
          <div class="ava">${userEmojiFor(m)}</div>
          <div class="info">
            <b>@${escapeHTML(m.username)} ${m.role === 'owner' ? ownerCrown() : ''}</b>
            <small>${timeAgo(m.created_at)} назад · ${m.type}</small>
            ${m.text ? `<small style="color:#b0b0b0;">${escapeHTML(m.text.slice(0, 60))}${m.text.length > 60 ? '…' : ''}</small>` : ''}
          </div>
          <button class="del-msg danger">Удалить</button>
        </div>
      `).join('');
      $$('.del-msg').forEach(btn => btn.addEventListener('click', async (e) => {
        if (!confirm('Удалить сообщение?')) return;
        const id = e.target.closest('.admin-item').dataset.id;
        try {
          await api(`/api/admin/messages/${id}`, { method: 'DELETE' });
          loadAdmin();
          toast('Удалено');
        } catch (err) { toast(err.message); }
      }));
    } catch (e) { list.innerHTML = '<div class="hint">Ошибка</div>'; }
  }
}

// ============= SETTINGS =============
const settings = {
  sounds: localStorage.getItem('miao_sounds') !== '0',
  compact: localStorage.getItem('miao_compact') === '1',
  auto: localStorage.getItem('miao_auto') !== '0'
};
function applySettings() {
  $('html').style.fontSize = settings.compact ? '13px' : '14px';
  $('#settingSounds').checked = settings.sounds;
  $('#settingCompact').checked = settings.compact;
  $('#settingAuto').checked = settings.auto;
}
$('#settingSounds').addEventListener('change', (e) => { settings.sounds = e.target.checked; localStorage.setItem('miao_sounds', settings.sounds ? '1' : '0'); });
$('#settingCompact').addEventListener('change', (e) => { settings.compact = e.target.checked; localStorage.setItem('miao_compact', settings.compact ? '1' : '0'); applySettings(); });
$('#settingAuto').addEventListener('change', (e) => {
  settings.auto = e.target.checked;
  localStorage.setItem('miao_auto', settings.auto ? '1' : '0');
  if (settings.auto) { if (state.feedTimer) clearInterval(state.feedTimer); state.feedTimer = setInterval(loadFeed, 8000); }
  else { if (state.feedTimer) { clearInterval(state.feedTimer); state.feedTimer = null; } }
});

// ============= LIKES =============
// handled in renderFeed

// ============= COMMENTS =============
async function openComments(messageId) {
  state.commentsFor = messageId;
  $('#commentsModal').classList.remove('hidden');
  await loadComments();
}
async function loadComments() {
  if (!state.commentsFor) return;
  const list = $('#commentsList');
  list.innerHTML = '<div class="hint" style="text-align:center;padding:20px;">Загрузка...</div>';
  try {
    const { comments } = await api('/api/messages/' + state.commentsFor + '/comments');
    if (comments.length === 0) {
      list.innerHTML = '<div class="hint" style="text-align:center;padding:20px;">Пока нет комментариев</div>';
      return;
    }
    list.innerHTML = comments.map(c => {
      const crown = c.role === 'owner' ? ownerCrown() : '';
      const delBtn = (c.user_id === state.user.id || state.user.role === 'owner') ? `<button class="cmt-del" data-id="${c.id}">×</button>` : '';
      return `
        <div class="comment-item" data-id="${c.id}">
          ${avatarHTML(c)}
          <div class="cmt-body">
            <div class="cmt-head">
              <span class="emj">${userEmojiFor(c)}</span>
              <span class="name">@${escapeHTML(c.username)}</span>
              ${crown}
              <span class="time" title="${exactTime(c.created_at)}">${timeAgo(c.created_at)}</span>
              ${delBtn}
            </div>
            <div class="cmt-text">${formatBody(c.text)}</div>
          </div>
        </div>
      `;
    }).join('');
    $$('.cmt-del').forEach(b => b.addEventListener('click', async () => {
      try {
        await api('/api/comments/' + b.dataset.id, { method: 'DELETE' });
        await loadComments();
        if (state.view === 'feed') loadFeed();
      } catch (e) { toast(e.message); }
    }));
    list.scrollTop = list.scrollHeight;
  } catch (e) { list.innerHTML = '<div class="hint">Ошибка</div>'; }
}

$('#commentsClose').addEventListener('click', () => { $('#commentsModal').classList.add('hidden'); state.commentsFor = null; });

$('#commentForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('#commentInput');
  const text = input.value.trim();
  if (!text || !state.commentsFor) return;
  try {
    await api('/api/messages/' + state.commentsFor + '/comments', { method: 'POST', body: { text } });
    input.value = '';
    await loadComments();
    if (state.view === 'feed') loadFeed();
  } catch (err) { toast(err.message); }
});

// ============= DIRECT MESSAGES =============
let dmSearchTimer = null;

const dmNewBtn = $('#dmNewBtn');
const dmSearchRow = $('#dmSearchRow');
const dmSearchInput = $('#dmSearch');
const dmSearchClose = $('#dmSearchClose');
const dmSearchResults = $('#dmSearchResults');
const dmConversations = $('#dmConversations');

function openDMSearch() {
  state.dmSearchOpen = true;
  dmSearchRow.classList.remove('hidden');
  dmSearchInput.focus();
}
function closeDMSearch() {
  state.dmSearchOpen = false;
  dmSearchRow.classList.add('hidden');
  dmSearchInput.value = '';
  dmSearchResults.classList.add('hidden');
  dmConversations.classList.remove('hidden');
}
dmNewBtn.addEventListener('click', () => {
  if (state.dmSearchOpen) closeDMSearch();
  else openDMSearch();
});
dmSearchClose.addEventListener('click', closeDMSearch);

dmSearchInput.addEventListener('input', (e) => {
  const q = e.target.value.trim();
  clearTimeout(dmSearchTimer);
  if (!q) {
    dmSearchResults.classList.add('hidden');
    dmConversations.classList.remove('hidden');
    return;
  }
  dmSearchTimer = setTimeout(async () => {
    try {
      const { users } = await api('/api/users/search?q=' + encodeURIComponent(q));
      const filtered = users.filter(u => u.id !== state.user.id);
      if (filtered.length === 0) {
        dmSearchResults.innerHTML = '<div class="dm-empty-list">Никого не найдено</div>';
      } else {
        dmSearchResults.innerHTML = filtered.map(u => {
          const online = state.online.has(u.id) ? '<div class="online-dot"></div>' : '';
          return `
            <button class="dm-conv" data-username="${escapeHTML(u.username)}">
              <div class="dm-conv-ava">${avatarHTML(u)}${online}</div>
              <div class="dm-conv-info">
                <div class="dm-conv-top">
                  <div class="dm-conv-name">@${escapeHTML(u.username)} ${u.role === 'owner' ? ownerCrown() : ''}</div>
                </div>
                <div class="dm-conv-bottom">
                  <div class="dm-conv-last">${escapeHTML(u.display_name || 'Открыть чат')}</div>
                </div>
              </div>
            </button>`;
        }).join('');
        $$('.dm-conv', dmSearchResults).forEach(b => b.addEventListener('click', () => {
          closeDMSearch();
          openDM(b.dataset.username);
        }));
      }
      dmSearchResults.classList.remove('hidden');
      dmConversations.classList.add('hidden');
    } catch (err) { toast(err.message); }
  }, 200);
});

$$('.dm-tab').forEach(t => t.addEventListener('click', () => {
  $$('.dm-tab').forEach(x => x.classList.remove('active'));
  t.classList.add('active');
  state.dmTab = t.dataset.dtab;
  renderConversations();
}));

async function loadConversations() {
  try {
    const { conversations } = await api('/api/dm/conversations');
    state.conversations = conversations;
    state.unread.dm = conversations.reduce((s, c) => s + (c.unread || 0), 0);
    updateBadges();
    renderConversations();
  } catch (e) { console.error(e); }
}

function renderConversations() {
  const c = dmConversations;
  const list = state.conversations.slice();
  // sort: unread first, then by recency
  list.sort((a, b) => {
    if ((!!b.unread) - (!!a.unread)) return (!!b.unread) - (!!a.unread);
    return (b.last_at || 0) - (a.last_at || 0);
  });
  const filtered = state.dmTab === 'unread' ? list.filter(x => x.unread > 0) : list;

  const totalUnread = list.filter(x => x.unread > 0).length;
  const badge = $('#dmTabUnreadCount');
  if (totalUnread > 0) { badge.textContent = totalUnread; badge.classList.remove('hidden'); }
  else badge.classList.add('hidden');

  if (filtered.length === 0) {
    const msg = state.dmTab === 'unread' ? 'Нет непрочитанных' : 'Нет диалогов<br><small>Нажми «+», чтобы найти человека</small>';
    c.innerHTML = `<div class="dm-empty-list">${msg}</div>`;
    return;
  }
  c.innerHTML = filtered.map(cv => {
    const crown = cv.role === 'owner' ? ownerCrown() : '';
    let preview = '';
    if (cv.last_type === 'image') preview = '📷 Фото';
    else if (cv.last_type === 'voice') preview = '🎤 Голосовое';
    else preview = cv.last_text || '';
    const isMine = cv.last_from === state.user.id;
    const prefix = isMine && preview ? '<span class="last-prefix">Ты: </span>' : '';
    const unread = cv.unread > 0 ? `<span class="dm-unread">${cv.unread > 99 ? '99+' : cv.unread}</span>` : '';
    const online = (state.online.has(cv.id) || cv.online) ? '<div class="online-dot"></div>' : '';
    const isActive = state.currentDM === cv.username;
    return `
      <button class="dm-conv ${isActive ? 'active' : ''} ${cv.unread > 0 ? 'unread' : ''}" data-username="${escapeHTML(cv.username)}">
        <div class="dm-conv-ava">${avatarHTML(cv)}${online}</div>
        <div class="dm-conv-info">
          <div class="dm-conv-top">
            <div class="dm-conv-name">@${escapeHTML(cv.username)} ${crown}</div>
            <span class="dm-conv-time">${dmConvTime(cv.last_at)}</span>
          </div>
          <div class="dm-conv-bottom">
            <div class="dm-conv-last">${prefix}${escapeHTML(preview)}</div>
            ${unread}
          </div>
        </div>
      </button>`;
  }).join('');
  $$('.dm-conv', c).forEach(b => b.addEventListener('click', () => openDM(b.dataset.username)));
}

async function openDM(username) {
  state.currentDM = username;
  $$('.dm-conv').forEach(b => b.classList.toggle('active', b.dataset.username === username));
  // optimistic local clear of unread for this conversation
  const cv = state.conversations.find(x => x.username === username);
  if (cv && cv.unread > 0) {
    state.unread.dm = Math.max(0, state.unread.dm - cv.unread);
    cv.unread = 0;
    updateBadges();
  }
  try {
    const { user, messages } = await api('/api/dm/' + encodeURIComponent(username));
    state.currentDMUser = user;
    state.dmMessages = messages;
    renderDMShell(user);
    renderDMMessages();
    renderConversations();
  } catch (e) { toast(e.message); }
}

function renderDMShell(other) {
  const chat = $('#dmChat');
  const crown = other.role === 'owner' ? ownerCrown() : '';
  const online = (state.online.has(other.id) || other.online) ? '<div class="online-dot"></div>' : '';
  const subText = state.online.has(other.id) || other.online ? '<span class="online-text">в сети</span>' : (other.display_name ? escapeHTML(other.display_name) : 'не в сети');
  chat.innerHTML = `
    <header class="dm-head" id="dmHead" title="Открыть профиль">
      <div class="dm-head-ava">${avatarHTML(other)}${online}</div>
      <div class="dm-head-info">
        <div class="dm-head-name">@${escapeHTML(other.username)} ${crown}</div>
        <div class="dm-head-sub" id="dmHeadSub">${subText}</div>
      </div>
      <div class="dm-head-actions">
        <button class="ghost-btn" id="dmCloseBtn" type="button" data-tip="Закрыть">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          <span class="tooltip">Закрыть</span>
        </button>
      </div>
    </header>
    <div class="dm-messages" id="dmMessages"></div>
    <button class="dm-scroll-bottom" id="dmScrollBottom" type="button">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
      <span class="new-pill hidden" id="dmNewPill">0</span>
    </button>
    <div class="dm-attach-row">
      <button class="ghost-btn sm" id="dmPhotoBtn" data-tip="Фото">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
      </button>
      <input type="file" id="dmPhotoInput" accept="image/*" hidden>
      <button class="ghost-btn sm" id="dmVoiceBtn" data-tip="Голосовое">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
      </button>
      <input type="file" id="dmVoiceInput" accept="audio/*" hidden>
    </div>
    <form class="dm-composer" id="dmForm">
      <textarea id="dmInput" placeholder="Сообщение..." rows="1"></textarea>
      <button class="send-btn" type="submit" id="dmSendBtn" disabled>
        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
      </button>
    </form>
  `;

  $('#dmHead').addEventListener('click', (e) => {
    if (e.target.closest('.dm-head-actions')) return;
    openUserProfile(other.username);
  });
  $('#dmCloseBtn').addEventListener('click', (ev) => {
    ev.stopPropagation();
    state.currentDM = null;
    state.currentDMUser = null;
    renderEmptyDM();
    $$('.dm-conv').forEach(b => b.classList.remove('active'));
  });

  const form = $('#dmForm');
  const input = $('#dmInput');
  const sendBtn = $('#dmSendBtn');

  form.addEventListener('submit', sendDM);
  input.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = Math.min(input.scrollHeight, 100) + 'px';
    sendBtn.disabled = !input.value.trim();
    sendTyping();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendDM(e); }
  });
  input.addEventListener('paste', async (e) => {
    const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
    if (!item) return;
    e.preventDefault();
    const file = item.getAsFile();
    if (!file) return;
    try {
      toast('Загружаю фото...');
      const path = await uploadFile(file, 'media');
      await api('/api/dm/' + encodeURIComponent(other.username), { method: 'POST', body: { media_path: path, type: 'image' } });
    } catch (err) { toast(err.message); }
  });

  $('#dmPhotoBtn').addEventListener('click', () => $('#dmPhotoInput').click());
  $('#dmPhotoInput').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      toast('Загружаю фото...');
      const path = await uploadFile(file, 'media');
      await api('/api/dm/' + encodeURIComponent(other.username), { method: 'POST', body: { media_path: path, type: 'image' } });
    } catch (err) { toast(err.message); }
    e.target.value = '';
  });
  $('#dmVoiceBtn').addEventListener('click', () => $('#dmVoiceInput').click());
  $('#dmVoiceInput').addEventListener('change', async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      toast('Загружаю голосовое...');
      const path = await uploadFile(file, 'voice');
      await api('/api/dm/' + encodeURIComponent(other.username), { method: 'POST', body: { media_path: path, type: 'voice' } });
    } catch (err) { toast(err.message); }
    e.target.value = '';
  });

  const msgList = $('#dmMessages');
  const scrollBtn = $('#dmScrollBottom');
  msgList.addEventListener('scroll', () => {
    const nearBottom = msgList.scrollHeight - msgList.scrollTop - msgList.clientHeight < 120;
    scrollBtn.classList.toggle('show', !nearBottom);
    if (nearBottom) {
      state.pendingNewCount = 0;
      const pill = $('#dmNewPill');
      if (pill) pill.classList.add('hidden');
    }
  });
  scrollBtn.addEventListener('click', () => {
    msgList.scrollTo({ top: msgList.scrollHeight, behavior: 'smooth' });
    state.pendingNewCount = 0;
    $('#dmNewPill').classList.add('hidden');
  });
}

function renderEmptyDM() {
  $('#dmChat').innerHTML = `
    <div class="dm-empty">
      <div class="dm-empty-icon">
        <svg viewBox="0 0 24 24" width="56" height="56" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>
      </div>
      <h4>Твои сообщения</h4>
      <p>Выбери диалог или нажми «+», чтобы начать новый</p>
    </div>`;
}

function renderDMMessages(keepScroll=false) {
  const list = $('#dmMessages');
  if (!list) return;
  const me = state.user.id;
  const prevScroll = list.scrollTop;
  const wasNearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 120;

  const isOwner = state.user.role === 'owner';
  let html = '';
  let lastDay = null;
  state.dmMessages.forEach((m, idx) => {
    const dKey = dayKey(m.created_at);
    if (dKey !== lastDay) {
      html += `<div class="dm-day-divider">${dayLabel(m.created_at)}</div>`;
      lastDay = dKey;
    }
    const mine = m.from_user_id === me;
    const prev = idx > 0 ? state.dmMessages[idx - 1] : null;
    const next = idx < state.dmMessages.length - 1 ? state.dmMessages[idx + 1] : null;
    const sameSenderPrev = prev && prev.from_user_id === m.from_user_id && dayKey(prev.created_at) === dKey && (m.created_at - prev.created_at < 180);
    const sameSenderNext = next && next.from_user_id === m.from_user_id && dayKey(next.created_at) === dKey && (next.created_at - m.created_at < 180);
    const grouped = sameSenderPrev ? 'grouped' : '';
    const lastInGroup = sameSenderNext ? '' : 'last-in-group';

    let body = '';
    if (m.type === 'image') body = `<img class="dm-media" src="${m.media_path}" alt="">`;
    else if (m.type === 'voice') body = `<audio class="dm-media" controls preload="metadata" src="${m.media_path}"></audio>`;
    else body = `<div class="dm-text">${formatBody(m.text || '')}</div>`;

    const canDel = mine || isOwner;
    const delBtn = canDel ? `<button class="dm-msg-delete" data-id="${m.id}" title="Удалить">
      <svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
    </button>` : '';

    const readCheck = mine ? (m.read
      ? `<span class="check read" title="Прочитано"><svg viewBox="0 0 24 24" width="12" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 12 7 16 13 8"/><polyline points="11 12 15 16 21 8"/></svg></span>`
      : `<span class="check" title="Отправлено"><svg viewBox="0 0 24 24" width="12" height="10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 12 10 17 19 8"/></svg></span>`) : '';

    const meta = `<div class="dm-bubble-meta"><span title="${exactTime(m.created_at)}">${hhmm(m.created_at)}</span>${readCheck}</div>`;

    html += `
      <div class="dm-bubble ${mine ? 'mine' : 'theirs'} ${grouped} ${lastInGroup}" data-id="${m.id}">
        ${delBtn}
        ${body}
        ${(!sameSenderNext) ? meta : ''}
      </div>`;
  });

  // typing indicator
  if (state.typingFromOther.username === state.currentDM && Date.now() < state.typingFromOther.until) {
    html += `<div class="dm-typing" id="dmTypingIndicator"><span class="td"></span><span class="td"></span><span class="td"></span></div>`;
  }

  list.innerHTML = html;

  $$('.dm-msg-delete', list).forEach(b => b.addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!confirm('Удалить сообщение?')) return;
    try {
      await api('/api/dm/' + b.dataset.id, { method: 'DELETE' });
    } catch (err) { toast(err.message); }
  }));

  if (keepScroll && !wasNearBottom) {
    list.scrollTop = prevScroll;
  } else {
    list.scrollTop = list.scrollHeight;
    state.pendingNewCount = 0;
    const pill = $('#dmNewPill');
    if (pill) pill.classList.add('hidden');
  }
}

async function sendDM(e) {
  if (e) e.preventDefault();
  const input = $('#dmInput');
  if (!input) return;
  const text = input.value.trim();
  if (!text || !state.currentDM) return;
  const sendBtn = $('#dmSendBtn');
  if (sendBtn) sendBtn.disabled = true;
  try {
    await api('/api/dm/' + encodeURIComponent(state.currentDM), { method: 'POST', body: { text } });
    input.value = '';
    input.style.height = 'auto';
  } catch (err) { toast(err.message); }
  if (sendBtn) sendBtn.disabled = true;
}

function sendTyping() {
  if (!state.currentDM) return;
  const now = Date.now();
  if (now - state.lastTypingSent < 2500) return;
  state.lastTypingSent = now;
  api('/api/dm/' + encodeURIComponent(state.currentDM) + '/typing', { method: 'POST' }).catch(() => {});
}

function handleIncomingDM(dm) {
  // dm: { id, from_user_id, to_user_id, text, media_path, type, created_at, read, username, peer_username, ... }
  const me = state.user.id;
  const peer = dm.peer_username || (dm.from_user_id === me ? null : dm.username);
  if (!peer) return;
  // update conversations list
  let cv = state.conversations.find(c => c.username === peer);
  let isNew = false;
  if (!cv) {
    isNew = true;
    cv = {
      id: dm.from_user_id === me ? dm.to_user_id : dm.from_user_id,
      username: peer,
      display_name: dm.from_user_id === me ? null : dm.display_name,
      avatar: dm.from_user_id === me ? null : dm.avatar,
      avatar_emoji: dm.from_user_id === me ? null : dm.avatar_emoji,
      role: dm.from_user_id === me ? null : dm.role,
      unread: 0,
      online: 0
    };
    state.conversations.push(cv);
  }
  cv.last_text = dm.text;
  cv.last_type = dm.type;
  cv.last_at = dm.created_at;
  cv.last_from = dm.from_user_id;
  // unread counts only if incoming and not currently viewing
  if (dm.from_user_id !== me && state.currentDM !== peer) {
    cv.unread = (cv.unread || 0) + 1;
    state.unread.dm = state.conversations.reduce((s, c) => s + (c.unread || 0), 0);
    updateBadges();
  }
  renderConversations();
  if (isNew) loadConversations();

  if (state.currentDM === peer) {
    // append to current chat
    const exists = state.dmMessages.some(m => m.id === dm.id);
    if (!exists) state.dmMessages.push(dm);
    const list = $('#dmMessages');
    const wasNearBottom = list ? (list.scrollHeight - list.scrollTop - list.clientHeight < 120) : true;
    renderDMMessages(true);
    if (!wasNearBottom && dm.from_user_id !== me) {
      state.pendingNewCount++;
      const pill = $('#dmNewPill');
      if (pill) { pill.textContent = state.pendingNewCount; pill.classList.remove('hidden'); }
    }
    // mark as read since we're viewing
    if (dm.from_user_id !== me) {
      api('/api/dm/' + encodeURIComponent(peer)).catch(() => {});
    }
    // hide typing indicator if it was from this peer
    if (state.typingFromOther.username === peer) {
      state.typingFromOther.until = 0;
    }
  }
}

function handleDMDeleted(payload) {
  // remove from current view if present
  const idx = state.dmMessages.findIndex(m => m.id === payload.id);
  if (idx >= 0) {
    state.dmMessages.splice(idx, 1);
    if (state.currentDM === payload.peer_username || state.currentDM) {
      renderDMMessages(true);
    }
  }
  // refresh conv list (last message may have changed)
  loadConversations();
}

function handleDMRead(payload) {
  // sender side: mark our messages to this user as read
  if (!state.currentDMUser || state.currentDMUser.id !== payload.by_user_id) return;
  let changed = false;
  for (const m of state.dmMessages) {
    if (m.from_user_id === state.user.id && !m.read) { m.read = 1; changed = true; }
  }
  if (changed) renderDMMessages(true);
}

function handleTyping(payload) {
  if (!state.currentDM || payload.from_username !== state.currentDM) return;
  state.typingFromOther = { username: payload.from_username, until: Date.now() + 3500 };
  const sub = $('#dmHeadSub');
  if (sub) sub.innerHTML = '<span class="typing-now">печатает...</span>';
  clearTimeout(state.typingHideTimer);
  state.typingHideTimer = setTimeout(() => {
    state.typingFromOther.until = 0;
    if (state.currentDMUser) {
      const sub2 = $('#dmHeadSub');
      if (sub2) {
        const isOnline = state.online.has(state.currentDMUser.id);
        sub2.innerHTML = isOnline ? '<span class="online-text">в сети</span>' : (state.currentDMUser.display_name ? escapeHTML(state.currentDMUser.display_name) : 'не в сети');
      }
    }
    renderDMMessages(true);
  }, 3500);
  // also show indicator below messages if at bottom
  if (!$('#dmTypingIndicator')) renderDMMessages(true);
}

function handlePresence(p) {
  if (p.online) state.online.add(p.user_id);
  else state.online.delete(p.user_id);
  // update conversations list
  if (state.view === 'dms') renderConversations();
  // update header
  if (state.currentDMUser && state.currentDMUser.id === p.user_id) {
    const sub = $('#dmHeadSub');
    const head = $('#dmHead');
    if (sub && !state.typingFromOther.until) {
      sub.innerHTML = p.online ? '<span class="online-text">в сети</span>' : (state.currentDMUser.display_name ? escapeHTML(state.currentDMUser.display_name) : 'не в сети');
    }
    if (head) {
      const dot = head.querySelector('.online-dot');
      if (p.online && !dot) {
        const ava = head.querySelector('.dm-head-ava');
        if (ava) {
          const el = document.createElement('div');
          el.className = 'online-dot';
          ava.appendChild(el);
        }
      } else if (!p.online && dot) {
        dot.remove();
      }
    }
  }
}

// open user profile from DM head (uses existing view-user)
async function openUserProfile(username) {
  switchView('user');
  const card = $('#userProfileCard');
  card.innerHTML = '<div class="hint" style="text-align:center;padding:40px;">Загрузка...</div>';
  try {
    const { user, posts } = await api('/api/users/' + encodeURIComponent(username));
    const crown = user.role === 'owner' ? ownerCrown() : '';
    const banner = user.banner ? `style="background-image:url(${user.banner})"` : '';
    const online = (state.online.has(user.id) || user.online) ? '<div class="online-dot" style="position:static;display:inline-block;margin-left:6px;border:none;width:8px;height:8px;"></div>' : '';
    const isMe = user.id === state.user.id;
    const dmBtn = isMe ? '' : `<button class="primary-btn" id="userProfileDm">Написать</button>`;
    card.innerHTML = `
      <div class="profile-banner" ${banner}></div>
      <div class="profile-row">
        <div class="avatar-pick">
          <div class="avatar-big" ${user.avatar ? `style="background-image:url(${user.avatar});background-size:cover;background-position:center;"` : ''}>
            <span class="avatar-emoji">${user.avatar ? '' : userEmojiFor(user)}</span>
          </div>
        </div>
        <div class="profile-fields" style="padding-top:50px;">
          <h3 style="font-size:15px;font-weight:600;display:flex;align-items:center;gap:6px;">@${escapeHTML(user.username)} ${crown}${online}</h3>
          ${user.display_name ? `<div style="color:#b0b0b0;font-size:13px;">${escapeHTML(user.display_name)}</div>` : ''}
          ${user.bio ? `<div style="color:#909090;font-size:12px;white-space:pre-wrap;">${escapeHTML(user.bio)}</div>` : ''}
          <div style="display:flex;gap:8px;margin-top:8px;">
            ${dmBtn}
            <button class="ghost-btn sm" id="userProfileBack">Назад</button>
          </div>
        </div>
      </div>
      <div style="padding:0 16px 16px;">
        <h4 style="font-size:11px;text-transform:uppercase;color:#707070;letter-spacing:.05em;margin-bottom:8px;">Посты (${posts.length})</h4>
        ${posts.length === 0 ? '<div class="hint">Пока нет постов</div>' : posts.map(p => {
          let body = '';
          if (p.type === 'text') body = `<div class="msg-text">${formatBody(p.text)}</div>`;
          else if (p.type === 'image') body = `<img class="msg-media" src="${p.media_path}" alt="">`;
          else if (p.type === 'voice') body = `<audio class="msg-media voice" controls preload="metadata" src="${p.media_path}"></audio>`;
          return `<div class="msg" style="margin-bottom:5px;"><div class="msg-head"><span class="time" title="${exactTime(p.created_at)}">${timeAgo(p.created_at)}</span></div>${body}</div>`;
        }).join('')}
      </div>`;
    const back = $('#userProfileBack');
    if (back) back.addEventListener('click', () => switchView(state.currentDM ? 'dms' : 'feed'));
    const dmB = $('#userProfileDm');
    if (dmB) dmB.addEventListener('click', () => { switchView('dms'); openDM(user.username); });
  } catch (e) {
    card.innerHTML = '<div class="hint" style="text-align:center;padding:40px;">Не удалось загрузить профиль</div>';
  }
}

// ============= NOTIFICATIONS =============
async function loadNotifications(markRead=false) {
  try {
    const { notifications, unread } = await api('/api/notifications?limit=100');
    state.unread.notif = unread;
    updateBadges();
    const list = $('#notifList');
    if (notifications.length === 0) {
      list.innerHTML = '<div class="hint" style="text-align:center;padding:40px;">Пока нет уведомлений</div>';
    } else {
      list.innerHTML = notifications.map(n => {
        const crown = n.role === 'owner' ? ownerCrown() : '';
        const text = n.type === 'like' ? 'оценил твой пост'
                    : n.type === 'comment' ? 'прокомментировал твой пост'
                    : n.type === 'dm' ? (n.extra && n.extra.text ? 'написал: ' + n.extra.text : 'отправил сообщение') : 'уведомление';
        return `
          <div class="notif-item ${n.read ? '' : 'unread'}" data-id="${n.id}" data-mid="${n.message_id || ''}" data-username="${escapeHTML(n.from_username || '')}">
            ${n.from_username ? avatarHTML(n) : '<div class="ava">🔔</div>'}
            <div class="notif-body">
              <div class="notif-text"><b>@${escapeHTML(n.from_username || 'system')}</b> ${crown} ${escapeHTML(text)}</div>
              <div class="notif-time">${timeAgo(n.created_at)} назад</div>
            </div>
            <div class="notif-icon">${n.type === 'like' ? '❤️' : n.type === 'comment' ? '💬' : n.type === 'dm' ? '✉️' : '🔔'}</div>
          </div>
        `;
      }).join('');
      $$('.notif-item').forEach(it => it.addEventListener('click', () => {
        if (it.dataset.username && it.dataset.mid) {
          switchView('feed');
        } else if (it.dataset.username) {
          switchView('dms');
          openDM(it.dataset.username);
        }
      }));
    }
    if (markRead && unread > 0) {
      try { await api('/api/notifications/read', { method: 'POST' }); state.unread.notif = 0; updateBadges(); } catch (e) {}
    }
  } catch (e) { console.error(e); }
}

$('#markAllRead').addEventListener('click', async () => {
  try { await api('/api/notifications/read', { method: 'POST' }); state.unread.notif = 0; updateBadges(); loadNotifications(); toast('Все прочитаны'); } catch (e) { toast(e.message); }
});

async function loadUnread() {
  try {
    const { unread } = await api('/api/notifications?limit=1');
    state.unread.notif = unread;
  } catch (e) {}
  // load conversations to compute DM unread (also populates state.conversations)
  await loadConversations();
}

// ============= SSE =============
function startSSE() {
  if (state.sse) try { state.sse.close(); } catch (e) {}
  if (!('EventSource' in window)) return;
  const es = new EventSource(API + '/api/stream?token=' + encodeURIComponent(state.token));
  state.sse = es;
  es.addEventListener('hello', (ev) => {
    try {
      const d = JSON.parse(ev.data);
      state.unread.notif = d.unread || 0;
      state.online = new Set(d.online || []);
      updateBadges();
      if (state.view === 'dms') renderConversations();
    } catch (e) {}
  });
  es.addEventListener('notification', (ev) => {
    try {
      const n = JSON.parse(ev.data);
      state.unread.notif = (state.unread.notif || 0) + 1;
      updateBadges();
      if (settings.sounds) playNotifSound();
      if (state.view !== 'notifications') showNotifToast(n);
    } catch (e) { console.error(e); }
  });
  es.addEventListener('dm_received', (ev) => {
    try { handleIncomingDM(JSON.parse(ev.data)); } catch (e) {}
  });
  es.addEventListener('dm_sent', (ev) => {
    try { handleIncomingDM(JSON.parse(ev.data)); } catch (e) {}
  });
  es.addEventListener('dm_deleted', (ev) => {
    try { handleDMDeleted(JSON.parse(ev.data)); } catch (e) {}
  });
  es.addEventListener('dm_read', (ev) => {
    try { handleDMRead(JSON.parse(ev.data)); } catch (e) {}
  });
  es.addEventListener('typing', (ev) => {
    try { handleTyping(JSON.parse(ev.data)); } catch (e) {}
  });
  es.addEventListener('presence', (ev) => {
    try { handlePresence(JSON.parse(ev.data)); } catch (e) {}
  });
  es.onerror = () => { /* will auto-retry */ };
}

// ============= START =============
applySettings();
boot();

// ============= GLOBAL UX HELPERS =============
// ESC closes top-most modal (except auth)
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const modals = [
    { el: $('#commentsModal'), close: () => { $('#commentsModal').classList.add('hidden'); state.commentsFor = null; } },
    { el: $('#emojiPickerModal'), close: () => $('#emojiPickerModal').classList.add('hidden') },
    { el: $('#voiceModal'), close: () => { stopRec(); $('#voiceModal').classList.add('hidden'); } }
  ];
  for (const m of modals) {
    if (m.el && !m.el.classList.contains('hidden')) { m.close(); return; }
  }
  if (state.dmSearchOpen) { closeDMSearch(); return; }
  if (!$('#emojiPicker').classList.contains('hidden')) { $('#emojiPicker').classList.add('hidden'); return; }
});

// Paste image into main composer
$('#msgInput').addEventListener('paste', async (e) => {
  const item = [...(e.clipboardData?.items || [])].find(i => i.type.startsWith('image/'));
  if (!item) return;
  e.preventDefault();
  const file = item.getAsFile();
  if (!file) return;
  try {
    toast('Загружаю фото...');
    const path = await uploadFile(file, 'media');
    await api('/api/messages', { method: 'POST', body: { type: 'image', media_path: path } });
    await loadFeed();
  } catch (err) { toast('Ошибка: ' + err.message); }
});

// Click active feed icon again -> scroll feed to top (newest already at bottom; go to top of older)
$$('.rail-btn[data-view="feed"]').forEach(b => b.addEventListener('dblclick', () => {
  const f = $('#feed');
  if (f) f.scrollTo({ top: f.scrollHeight, behavior: 'smooth' });
}));

// Periodically refresh relative times in the feed / notifications
setInterval(() => {
  $$('.time[title]').forEach(el => {
    const exact = el.getAttribute('title');
    // try to parse "DD.MM.YYYY, HH:MM" or fallback to current text
    // we re-render heavier views on their own intervals; here just refresh DM convo times
  });
  // refresh conversation list times if visible
  if (state.view === 'dms' && state.conversations.length) renderConversations();
}, 60000);
