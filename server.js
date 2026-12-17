// Máy chủ riêng cho game "Bắn cá luyện gõ phím"
// - Phục vụ trang game trong thư mục public/
// - Phòng đấu trực tuyến qua WebSocket tại /ws
// - Bảng xếp hạng chung tại /api/scores (lưu vào data/scores.json)
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = path.join(__dirname, 'public');
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data', 'scores.json');
const MAX_PLAYERS = 5000;        // số người chơi tối đa lưu trên bảng xếp hạng
const MAX_PEERS_PER_ROOM = 50;   // số người tối đa trong một phòng
const MAX_ROOMS_PER_CLIENT = 4;

/* ---------- Bảng xếp hạng ---------- */
let scores = {};
try { scores = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) || {}; } catch (e) { scores = {}; }
let saveTimer = null;
function saveScores() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    const tmp = DATA_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(scores));
    fs.renameSync(tmp, DATA_FILE);
  }, 500);
}
const cleanText = (v, n = 20) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, n);
function cleanRec(r) {
  if (!r || typeof r !== 'object') return null;
  const s = Number(r.s);
  if (!Number.isFinite(s) || s < 0 || s > 1e8) return null;
  return { s: Math.floor(s), lv: Math.min(9999, Math.max(1, r.lv | 0)), w: Math.min(400, Math.max(0, r.w | 0)), a: Math.min(100, Math.max(0, r.a | 0)) };
}

/* ---------- Gửi file tĩnh ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel.endsWith('/')) rel += 'index.html';
  const file = path.normalize(path.join(ROOT, rel));
  if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end('Forbidden'); }
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Không tìm thấy'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { res.writeHead(400); return res.end(); }
  if (url.pathname === '/api/scores') {
    if (req.method === 'GET') {
      return sendJSON(res, 200, Object.entries(scores).map(([id, d]) => ({ id, ...d })));
    }
    if (req.method === 'POST') {
      let body = '';
      req.on('data', c => { body += c; if (body.length > 4096) req.destroy(); });
      req.on('end', () => {
        let m;
        try { m = JSON.parse(body); } catch (e) { return sendJSON(res, 400, { ok: false }); }
        const id = String(m.id || '');
        const kind = m.kind;
        const rec = cleanRec(m.rec);
        if (!/^[a-z0-9]{16,40}$/.test(id) || !['adv', 'time', 'daily'].includes(kind) || !rec) return sendJSON(res, 400, { ok: false });
        if (!scores[id] && Object.keys(scores).length >= MAX_PLAYERS) return sendJSON(res, 507, { ok: false });
        const d = scores[id] || {};
        d.nm = cleanText(m.nm) || 'Người chơi';
        const cur = d[kind];
        if (kind === 'daily') {
          const day = /^\d{4}-\d{2}-\d{2}$/.test(m.day) ? m.day : new Date().toISOString().slice(0, 10);
          if (!cur || cur.day !== day || rec.s > cur.s) d.daily = { ...rec, day };
        } else if (!cur || rec.s > cur.s) d[kind] = rec;
        d.at = Date.now();
        scores[id] = d;
        saveScores();
        return sendJSON(res, 200, { ok: true });
      });
      return;
    }
    res.writeHead(405); return res.end();
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
  serveStatic(req, res, url.pathname);
});

/* ---------- Phòng đấu (WebSocket) ---------- */
const rooms = new Map(); // tên phòng -> Map(peerId -> {ws, presence, updatedAt})
const pending = new Set();
function scheduleBroadcast(name) {
  if (pending.has(name)) return;
  pending.add(name);
  setTimeout(() => { pending.delete(name); broadcast(name); }, 60);
}
function broadcast(name) {
  const r = rooms.get(name);
  if (!r) return;
  const peers = [...r.entries()].map(([peer, p]) => ({ peer, presence: p.presence, updatedAt: p.updatedAt }));
  for (const [peer, p] of r) {
    if (p.ws.readyState === 1) p.ws.send(JSON.stringify({ t: 'peers', room: name, me: peer, peers }));
  }
}
function leaveRoom(ws, name) {
  const r = rooms.get(name);
  ws.rooms.delete(name);
  if (!r) return;
  r.delete(ws.id);
  if (r.size === 0) rooms.delete(name); else scheduleBroadcast(name);
}
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 8192 });
wss.on('connection', ws => {
  ws.id = crypto.randomBytes(8).toString('hex');
  ws.rooms = new Set();
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', buf => {
    let m;
    try { m = JSON.parse(buf); } catch (e) { return; }
    const name = typeof m.room === 'string' ? m.room : '';
    if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(name)) return;
    if (m.t === 'join') {
      if (ws.rooms.has(name)) return scheduleBroadcast(name);
      if (ws.rooms.size >= MAX_ROOMS_PER_CLIENT) return;
      let r = rooms.get(name);
      if (!r) { r = new Map(); rooms.set(name, r); }
      if (r.size >= MAX_PEERS_PER_ROOM) return;
      r.set(ws.id, { ws, presence: {}, updatedAt: Date.now() });
      ws.rooms.add(name);
      scheduleBroadcast(name);
    } else if (m.t === 'leave') {
      leaveRoom(ws, name);
    } else if (m.t === 'pres' && ws.rooms.has(name) && m.p && typeof m.p === 'object' && !Array.isArray(m.p)) {
      const me = rooms.get(name).get(ws.id);
      const next = { ...me.presence };
      for (const [k, v] of Object.entries(m.p)) {
        if (!/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(k)) continue;
        if (v === null) delete next[k]; else next[k] = v;
      }
      if (JSON.stringify(next).length > 4096) return;
      me.presence = next;
      me.updatedAt = Date.now();
      scheduleBroadcast(name);
    }
  });
  ws.on('close', () => { for (const name of [...ws.rooms]) leaveRoom(ws, name); });
});
// Ngắt các kết nối đã chết
setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (e) {}
  }
}, 30000);

server.listen(PORT, HOST, () => {
  const nets = require('os').networkInterfaces();
  const ips = Object.values(nets).flat().filter(n => n && n.family === 'IPv4' && !n.internal).map(n => n.address);
  console.log('Bắn cá luyện gõ phím đang chạy:');
  console.log('  Trên máy này:       http://localhost:' + PORT);
  for (const ip of ips) console.log('  Máy khác cùng mạng: http://' + ip + ':' + PORT);
});
