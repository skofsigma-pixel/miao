const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const db = require('./db');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || (process.env.NODE_ENV === 'production'
  ? (() => { console.warn('[miao] WARN: JWT_SECRET not set, generating random — tokens will reset on restart'); return crypto.randomBytes(32).toString('hex'); })()
  : 'miao-messenger-secret-key-change-in-prod');

const DATA_DIR = process.env.DATA_DIR || __dirname;
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const MEDIA_DIR = path.join(UPLOADS_DIR, 'media');
const BANNERS_DIR = path.join(UPLOADS_DIR, 'banners');
const AVATARS_DIR = path.join(UPLOADS_DIR, 'avatars');
const VOICE_DIR = path.join(UPLOADS_DIR, 'voice');

[UPLOADS_DIR, MEDIA_DIR, BANNERS_DIR, AVATARS_DIR, VOICE_DIR].forEach(dir => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

app.set('trust proxy', 1);
app.use(express.json({ limit: '20mb' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOADS_DIR, { maxAge: '7d' }));

app.get('/api/health', (req, res) => res.json({ ok: true, ts: Date.now() }));

// Migrations
try { db.exec("ALTER TABLE users ADD COLUMN avatar_emoji TEXT"); } catch (e) {}
try { db.exec("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'user'"); } catch (e) {}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const kind = (req.query.kind || 'media').toLowerCase();
    let dir = MEDIA_DIR;
    if (kind === 'banner') dir = BANNERS_DIR;
    else if (kind === 'avatar') dir = AVATARS_DIR;
    else if (kind === 'voice') dir = VOICE_DIR;
    cb(null, dir);
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname) || '.bin';
    const name = crypto.randomBytes(12).toString('hex') + ext;
    cb(null, name);
  }
});
const upload = multer({ storage, limits: { fileSize: 30 * 1024 * 1024 } });

function normalize(v) { return v === undefined ? null : v; }

function authMiddleware(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).json({ error: 'No token' });
  const token = header.replace('Bearer ', '');
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, username, display_name, bio, avatar, avatar_emoji, banner, role FROM users WHERE id = ?').get(decoded.userId);
    if (!user) return res.status(401).json({ error: 'User not found' });
    req.user = user;
    next();
  } catch (e) {
    res.status(401).json({ error: 'Invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (!req.user || req.user.role !== 'owner') return res.status(403).json({ error: 'Admin only' });
  next();
}

// ============= EMOJI =============
const EMOJI_POOL = ['🦊','🐱','🐼','🐨','🐯','🦁','🐸','🐵','🐔','🐧','🦄','🐙','🦋','🦉','🐝','🐢','🐳','🐬','🦈','🐠','🐡','🦀','🐌','🐞','🌸','🌼','🌻','🌷','🌹','🍀','🌿','🍕','🍩','🍰','🎨','🎧','🎸','🚀','⚡','🌙','☀️','🔥','💎','🍓','🍎','🌈','⭐','🪐','🎯','🎲','🐲','🌵','🍄','🌊','❄️','🎃','🎄','🎁','🦄','🐺','🦝','🐈','🐕','🐖','🐑','🐂','🐄','🐎','🐖','🦓','🐘','🦒','🐪','🐫','🦘','🦥','🦦','🦨','🦡','🦔','🐾','🐉','🐲'];

function randomEmoji() {
  return EMOJI_POOL[Math.floor(Math.random() * EMOJI_POOL.length)];
}

// ============= SSE for real-time =============
const sseClients = new Map();

function isOnline(userId) {
  return sseClients.has(userId) && sseClients.get(userId).size > 0;
}
function onlineUserIds() {
  return [...sseClients.keys()];
}
function broadcastPresence(userId, online) {
  for (const uid of sseClients.keys()) {
    if (uid === userId) continue;
    sseSend(uid, 'presence', { user_id: userId, online });
  }
}
function sseAdd(userId, res) {
  const wasOnline = isOnline(userId);
  if (!sseClients.has(userId)) sseClients.set(userId, new Set());
  sseClients.get(userId).add(res);
  if (!wasOnline) broadcastPresence(userId, true);
}
function sseRemove(userId, res) {
  if (sseClients.has(userId)) {
    sseClients.get(userId).delete(res);
    if (sseClients.get(userId).size === 0) {
      sseClients.delete(userId);
      broadcastPresence(userId, false);
    }
  }
}
function sseSend(userId, event, data) {
  if (!sseClients.has(userId)) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients.get(userId)) {
    try { res.write(payload); } catch (e) { sseRemove(userId, res); }
  }
}
function createNotification(userId, type, fromUserId, messageId, extra) {
  const result = db.prepare(
    'INSERT INTO notifications (user_id, type, from_user_id, message_id, extra) VALUES (?, ?, ?, ?, ?)'
  ).run(userId, type, fromUserId || null, messageId || null, extra ? JSON.stringify(extra) : null);
  let fromUser = null;
  if (fromUserId) {
    fromUser = db.prepare('SELECT id, username, display_name, avatar, avatar_emoji, role FROM users WHERE id = ?').get(fromUserId);
  }
  sseSend(userId, 'notification', {
    id: result.lastInsertRowid,
    type,
    from_user_id: fromUserId,
    message_id: messageId,
    extra,
    created_at: Math.floor(Date.now()/1000),
    from_username: fromUser ? fromUser.username : null,
    from_avatar: fromUser ? fromUser.avatar : null,
    from_emoji: fromUser ? fromUser.avatar_emoji : null,
    from_role: fromUser ? fromUser.role : null
  });
}

// ============= AUTH =============
app.post('/api/register', async (req, res) => {
  const { username, password, display_name } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });
  if (username.length < 3 || username.length > 24) return res.status(400).json({ error: 'Username 3-24 chars' });
  if (password.length < 4) return res.status(400).json({ error: 'Password too short' });

  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
  if (existing) return res.status(400).json({ error: 'Username taken' });

  const hash = await bcrypt.hash(password, 10);
  const role = username.toLowerCase() === 'xlorophine' ? 'owner' : 'user';
  const emoji = randomEmoji();
  const result = db.prepare(
    'INSERT INTO users (username, password_hash, display_name, avatar_emoji, role) VALUES (?, ?, ?, ?, ?)'
  ).run(username, hash, display_name || username, emoji, role);

  const user = db.prepare('SELECT id, username, display_name, bio, avatar, avatar_emoji, banner, role FROM users WHERE id = ?').get(result.lastInsertRowid);
  const token = jwt.sign({ userId: result.lastInsertRowid }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user });
});

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'Username and password required' });

  const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  if (!row) return res.status(400).json({ error: 'Invalid credentials' });

  const ok = await bcrypt.compare(password, row.password_hash);
  if (!ok) return res.status(400).json({ error: 'Invalid credentials' });

  if (row.username.toLowerCase() === 'xlorophine' && row.role !== 'owner') {
    db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").run(row.id);
    row.role = 'owner';
  }
  if (!row.avatar_emoji) {
    const emoji = randomEmoji();
    db.prepare('UPDATE users SET avatar_emoji = ? WHERE id = ?').run(emoji, row.id);
    row.avatar_emoji = emoji;
  }

  const token = jwt.sign({ userId: row.id }, JWT_SECRET, { expiresIn: '30d' });
  const { password_hash, ...user } = row;
  res.json({ token, user });
});

app.get('/api/me', authMiddleware, (req, res) => {
  res.json({ user: req.user });
});

app.post('/api/profile', authMiddleware, (req, res) => {
  const { display_name, bio, avatar, avatar_emoji, banner } = req.body || {};
  db.prepare(
    'UPDATE users SET display_name = COALESCE(?, display_name), bio = COALESCE(?, bio), avatar = COALESCE(?, avatar), avatar_emoji = COALESCE(?, avatar_emoji), banner = COALESCE(?, banner) WHERE id = ?'
  ).run(normalize(display_name), normalize(bio), normalize(avatar), normalize(avatar_emoji), normalize(banner), req.user.id);
  const user = db.prepare('SELECT id, username, display_name, bio, avatar, avatar_emoji, banner, role FROM users WHERE id = ?').get(req.user.id);
  res.json({ user });
});

app.post('/api/upload', authMiddleware, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file' });
  const kind = (req.query.kind || 'media').toLowerCase();
  let sub = 'media';
  if (kind === 'banner') sub = 'banners';
  else if (kind === 'avatar') sub = 'avatars';
  else if (kind === 'voice') sub = 'voice';
  res.json({ path: `/uploads/${sub}/${req.file.filename}` });
});

// ============= FEED =============
app.get('/api/feed', authMiddleware, (req, res) => {
  const rows = db.prepare(`
    SELECT m.id, m.type, m.text, m.media_path, m.created_at, m.user_id,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role,
           (SELECT COUNT(*) FROM likes WHERE message_id = m.id) AS like_count,
           (SELECT COUNT(*) FROM likes WHERE message_id = m.id AND user_id = ?) AS liked,
           (SELECT COUNT(*) FROM comments WHERE message_id = m.id) AS comment_count
    FROM messages m
    JOIN users u ON u.id = m.user_id
    ORDER BY m.created_at DESC
    LIMIT 200
  `).all(req.user.id);
  res.json({ messages: rows.reverse() });
});

app.post('/api/messages', authMiddleware, (req, res) => {
  const { type, text, media_path } = req.body || {};
  if (!type) return res.status(400).json({ error: 'Type required' });
  if (type === 'text' && !text) return res.status(400).json({ error: 'Empty text' });
  if ((type === 'image' || type === 'voice') && !media_path) return res.status(400).json({ error: 'No media' });

  const result = db.prepare(
    'INSERT INTO messages (user_id, type, text, media_path) VALUES (?, ?, ?, ?)'
  ).run(req.user.id, type, normalize(text), normalize(media_path));

  const row = db.prepare(`
    SELECT m.id, m.type, m.text, m.media_path, m.created_at, m.user_id,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role
    FROM messages m JOIN users u ON u.id = m.user_id WHERE m.id = ?
  `).get(result.lastInsertRowid);

  res.json({ message: row });
});

app.delete('/api/messages/:id', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id);
  const msg = db.prepare('SELECT user_id FROM messages WHERE id = ?').get(id);
  if (!msg) return res.status(404).json({ error: 'Not found' });
  if (msg.user_id !== req.user.id && req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
  db.prepare('DELETE FROM messages WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ============= LIKES =============
app.post('/api/messages/:id/like', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id);
  const msg = db.prepare('SELECT user_id FROM messages WHERE id = ?').get(id);
  if (!msg) return res.status(404).json({ error: 'Not found' });
  const existing = db.prepare('SELECT id FROM likes WHERE message_id = ? AND user_id = ?').get(id, req.user.id);
  let liked;
  if (existing) {
    db.prepare('DELETE FROM likes WHERE id = ?').run(existing.id);
    liked = 0;
  } else {
    db.prepare('INSERT INTO likes (message_id, user_id) VALUES (?, ?)').run(id, req.user.id);
    liked = 1;
    if (msg.user_id !== req.user.id) {
      createNotification(msg.user_id, 'like', req.user.id, id);
    }
  }
  const count = db.prepare('SELECT COUNT(*) AS c FROM likes WHERE message_id = ?').get(id).c;
  res.json({ liked, count });
});

// ============= COMMENTS =============
app.get('/api/messages/:id/comments', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id);
  const rows = db.prepare(`
    SELECT c.id, c.text, c.created_at, c.user_id,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.message_id = ? ORDER BY c.created_at ASC
  `).all(id);
  res.json({ comments: rows });
});

app.post('/api/messages/:id/comments', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id);
  const { text } = req.body || {};
  if (!text || !text.trim()) return res.status(400).json({ error: 'Empty comment' });
  const msg = db.prepare('SELECT user_id FROM messages WHERE id = ?').get(id);
  if (!msg) return res.status(404).json({ error: 'Not found' });
  const result = db.prepare('INSERT INTO comments (message_id, user_id, text) VALUES (?, ?, ?)').run(id, req.user.id, text.trim());
  if (msg.user_id !== req.user.id) {
    createNotification(msg.user_id, 'comment', req.user.id, id);
  }
  const row = db.prepare(`
    SELECT c.id, c.text, c.created_at, c.user_id,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role
    FROM comments c JOIN users u ON u.id = c.user_id
    WHERE c.id = ?
  `).get(result.lastInsertRowid);
  res.json({ comment: row });
});

app.delete('/api/comments/:id', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id);
  const c = db.prepare('SELECT user_id FROM comments WHERE id = ?').get(id);
  if (!c) return res.status(404).json({ error: 'Not found' });
  if (c.user_id !== req.user.id && req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
  db.prepare('DELETE FROM comments WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ============= USERS / SEARCH =============
app.get('/api/users/search', authMiddleware, (req, res) => {
  const q = (req.query.q || '').toString().trim();
  if (!q) return res.json({ users: [] });
  const pattern = '%' + q + '%';
  const rows = db.prepare(`
    SELECT id, username, display_name, avatar, avatar_emoji, banner, role, bio
    FROM users
    WHERE LOWER(username) LIKE LOWER(?) OR LOWER(display_name) LIKE LOWER(?)
    ORDER BY (CASE WHEN LOWER(username) = LOWER(?) THEN 0
                   WHEN LOWER(username) LIKE LOWER(?) THEN 1 ELSE 2 END),
             username
    LIMIT 20
  `).all(pattern, pattern, q, q + '%');
  res.json({ users: rows });
});

app.get('/api/users/:username', authMiddleware, (req, res) => {
  const user = db.prepare('SELECT id, username, display_name, bio, avatar, avatar_emoji, banner, role, created_at FROM users WHERE username = ?').get(req.params.username);
  if (!user) return res.status(404).json({ error: 'Not found' });
  user.online = isOnline(user.id) ? 1 : 0;
  const posts = db.prepare(`
    SELECT m.id, m.type, m.text, m.media_path, m.created_at,
           (SELECT COUNT(*) FROM likes WHERE message_id = m.id) AS like_count,
           (SELECT COUNT(*) FROM likes WHERE message_id = m.id AND user_id = ?) AS liked,
           (SELECT COUNT(*) FROM comments WHERE message_id = m.id) AS comment_count
    FROM messages m WHERE m.user_id = ? ORDER BY m.created_at DESC LIMIT 50
  `).all(req.user.id, user.id);
  res.json({ user, posts });
});

// ============= DIRECT MESSAGES =============
app.get('/api/dm/conversations', authMiddleware, (req, res) => {
  // list distinct users with last message and unread count
  const me = req.user.id;
  const rows = db.prepare(`
    SELECT u.id, u.username, u.display_name, u.avatar, u.avatar_emoji, u.role,
      (SELECT text FROM direct_messages
        WHERE (from_user_id = u.id AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = u.id)
        ORDER BY created_at DESC LIMIT 1) AS last_text,
      (SELECT media_path FROM direct_messages
        WHERE (from_user_id = u.id AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = u.id)
        ORDER BY created_at DESC LIMIT 1) AS last_media,
      (SELECT type FROM direct_messages
        WHERE (from_user_id = u.id AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = u.id)
        ORDER BY created_at DESC LIMIT 1) AS last_type,
      (SELECT from_user_id FROM direct_messages
        WHERE (from_user_id = u.id AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = u.id)
        ORDER BY created_at DESC LIMIT 1) AS last_from,
      (SELECT created_at FROM direct_messages
        WHERE (from_user_id = u.id AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = u.id)
        ORDER BY created_at DESC LIMIT 1) AS last_at,
      (SELECT COUNT(*) FROM direct_messages WHERE from_user_id = u.id AND to_user_id = ? AND read = 0) AS unread
    FROM users u
    WHERE u.id != ? AND EXISTS (
      SELECT 1 FROM direct_messages WHERE (from_user_id = u.id AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = u.id)
    )
    ORDER BY last_at DESC
  `).all(me, me, me, me, me, me, me, me, me, me, me, me, me);
  for (const r of rows) r.online = isOnline(r.id) ? 1 : 0;
  res.json({ conversations: rows });
});

app.get('/api/dm/:username', authMiddleware, (req, res) => {
  const other = db.prepare('SELECT id, username, display_name, avatar, avatar_emoji, banner, role FROM users WHERE username = ?').get(req.params.username);
  if (!other) return res.status(404).json({ error: 'Not found' });
  const messages = db.prepare(`
    SELECT d.id, d.from_user_id, d.to_user_id, d.text, d.media_path, d.type, d.created_at, d.read,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role
    FROM direct_messages d JOIN users u ON u.id = d.from_user_id
    WHERE (d.from_user_id = ? AND d.to_user_id = ?) OR (d.from_user_id = ? AND d.to_user_id = ?)
    ORDER BY d.created_at ASC LIMIT 500
  `).all(req.user.id, other.id, other.id, req.user.id);
  // mark as read and notify sender that their messages were read
  const info = db.prepare('UPDATE direct_messages SET read = 1 WHERE from_user_id = ? AND to_user_id = ? AND read = 0').run(other.id, req.user.id);
  if (info && info.changes > 0) {
    sseSend(other.id, 'dm_read', { by_user_id: req.user.id, by_username: req.user.username });
  }
  res.json({ user: { ...other, online: isOnline(other.id) ? 1 : 0 }, messages });
});

app.post('/api/dm/:username', authMiddleware, (req, res) => {
  const other = db.prepare('SELECT id, username FROM users WHERE username = ?').get(req.params.username);
  if (!other) return res.status(404).json({ error: 'Not found' });
  if (other.id === req.user.id) return res.status(400).json({ error: 'Cannot DM yourself' });
  const { text, media_path, type } = req.body || {};
  if (!text && !media_path) return res.status(400).json({ error: 'Empty message' });
  const t = (type || (media_path ? (media_path.includes('voice') ? 'voice' : 'image') : 'text')).toLowerCase();
  const result = db.prepare(
    'INSERT INTO direct_messages (from_user_id, to_user_id, text, media_path, type) VALUES (?, ?, ?, ?, ?)'
  ).run(req.user.id, other.id, normalize(text), normalize(media_path), t);
  const row = db.prepare(`
    SELECT d.id, d.from_user_id, d.to_user_id, d.text, d.media_path, d.type, d.created_at, d.read,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role
    FROM direct_messages d JOIN users u ON u.id = d.from_user_id WHERE d.id = ?
  `).get(result.lastInsertRowid);
  // notification + live push to receiver
  createNotification(other.id, 'dm', req.user.id, null, { text: text || (t === 'image' ? '📷 Фото' : t === 'voice' ? '🎤 Голосовое' : '') });
  sseSend(other.id, 'dm_received', { ...row, peer_username: req.user.username });
  // echo to sender (for other open tabs / typing reset)
  sseSend(req.user.id, 'dm_sent', { ...row, peer_username: other.username });
  res.json({ message: row });
});

app.delete('/api/dm/:id', authMiddleware, (req, res) => {
  const id = parseInt(req.params.id);
  const dm = db.prepare('SELECT from_user_id, to_user_id FROM direct_messages WHERE id = ?').get(id);
  if (!dm) return res.status(404).json({ error: 'Not found' });
  if (dm.from_user_id !== req.user.id && req.user.role !== 'owner') return res.status(403).json({ error: 'Forbidden' });
  db.prepare('DELETE FROM direct_messages WHERE id = ?').run(id);
  const other_id = dm.from_user_id === req.user.id ? dm.to_user_id : dm.from_user_id;
  sseSend(other_id, 'dm_deleted', { id, peer_username: req.user.username });
  sseSend(req.user.id, 'dm_deleted', { id, peer_username: req.user.username });
  res.json({ ok: true });
});

app.post('/api/dm/:username/typing', authMiddleware, (req, res) => {
  const other = db.prepare('SELECT id FROM users WHERE username = ?').get(req.params.username);
  if (!other) return res.status(404).json({ error: 'Not found' });
  sseSend(other.id, 'typing', { from_user_id: req.user.id, from_username: req.user.username });
  res.json({ ok: true });
});

app.get('/api/online', authMiddleware, (req, res) => {
  res.json({ online: onlineUserIds() });
});

// ============= NOTIFICATIONS =============
app.get('/api/notifications', authMiddleware, (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  const rows = db.prepare(`
    SELECT n.id, n.type, n.from_user_id, n.message_id, n.extra, n.read, n.created_at,
           u.username, u.display_name, u.avatar, u.avatar_emoji, u.role
    FROM notifications n LEFT JOIN users u ON u.id = n.from_user_id
    WHERE n.user_id = ?
    ORDER BY n.created_at DESC LIMIT ?
  `).all(req.user.id, limit);
  const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0').get(req.user.id).c;
  res.json({ notifications: rows, unread });
});

app.post('/api/notifications/read', authMiddleware, (req, res) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ?').run(req.user.id);
  res.json({ ok: true });
});

app.post('/api/notifications/:id/read', authMiddleware, (req, res) => {
  db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(parseInt(req.params.id), req.user.id);
  res.json({ ok: true });
});

// ============= SSE =============
// EventSource can't send custom headers, so accept token from query string
function sseAuth(req, res, next) {
  const qToken = req.query.token;
  const header = req.headers.authorization;
  const token = qToken ? String(qToken).replace('Bearer ', '') : (header ? header.replace('Bearer ', '') : null);
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, username, display_name, bio, avatar, avatar_emoji, banner, role FROM users WHERE id = ?').get(decoded.userId);
    if (!user) return res.status(401).json({ error: 'User not found' });
    req.user = user;
    next();
  } catch (e) { res.status(401).json({ error: 'Invalid token' }); }
}

app.get('/api/stream', sseAuth, (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    'Connection': 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders && res.flushHeaders();
  res.write('retry: 5000\n\n');
  sseAdd(req.user.id, res);
  // send initial unread count + online list
  const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0').get(req.user.id).c;
  res.write(`event: hello\ndata: ${JSON.stringify({ unread, online: onlineUserIds() })}\n\n`);
  const ka = setInterval(() => { try { res.write(': ka\n\n'); } catch (e) {} }, 25000);
  req.on('close', () => { clearInterval(ka); sseRemove(req.user.id, res); });
});

// ============= ADMIN =============
app.get('/api/admin/users', authMiddleware, adminOnly, (req, res) => {
  const users = db.prepare('SELECT id, username, display_name, role, created_at FROM users ORDER BY created_at DESC').all();
  res.json({ users });
});

app.post('/api/admin/users/:id/role', authMiddleware, adminOnly, (req, res) => {
  const id = parseInt(req.params.id);
  const { role } = req.body || {};
  if (!['user', 'mod', 'owner'].includes(role)) return res.status(400).json({ error: 'Invalid role' });
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, id);
  res.json({ ok: true });
});

app.post('/api/admin/users/:id/ban', authMiddleware, adminOnly, (req, res) => {
  const id = parseInt(req.params.id);
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.delete('/api/admin/messages/:id', authMiddleware, adminOnly, (req, res) => {
  db.prepare('DELETE FROM messages WHERE id = ?').run(parseInt(req.params.id));
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => {
  try { db.prepare("UPDATE users SET role = 'owner' WHERE LOWER(username) = 'xlorophine'").run(); } catch (e) {}
  // backfill avatar_emoji for legacy users
  try {
    const legacy = db.prepare("SELECT id FROM users WHERE avatar_emoji IS NULL OR avatar_emoji = ''").all();
    for (const u of legacy) {
      db.prepare('UPDATE users SET avatar_emoji = ? WHERE id = ?').run(randomEmoji(), u.id);
    }
  } catch (e) {}
  console.log(`miao messenger running on http://localhost:${PORT}`);
  console.log(`data dir: ${DATA_DIR}`);
});
