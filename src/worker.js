// The Curling Club on Cloudflare Workers.
// The Worker serves the game from public/ and sends /ws and /api/* to one Durable Object ("main"),
// which keeps the online matches, the accounts and the Elo ratings in its SQLite database
// and relays live play between players.
// The match protocol is the same as the Node server's, so the game itself does not change.
import { DurableObject } from 'cloudflare:workers';

const MAX_CLIENTS = 300, MAX_MATCHES = 1500, MAX_BODY = 200000;
const HOUR = 3600e3, DAY = 24 * HOUR;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const lobby = () => env.LOBBY.get(env.LOBBY.idFromName('main'));
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Forventede en WebSocket', { status: 426 });
      return lobby().fetch(req);
    }
    if (url.pathname.startsWith('/api/')) return lobby().fetch(req);
    if (url.pathname === '/health') return new Response('ok');
    return env.ASSETS.fetch(req);
  },
};

const okPath = p => typeof p === 'string' && /^matches\/[A-Za-z0-9_-]{4,48}$/.test(p);
const idOf = p => p.slice(8);
const STABLE = ['nick', 'pid', 'mid', 'seq', 'emo']; // presence fields worth keeping through hibernation (the moving stone is not)

// ----- accounts
// The browser runs the expensive part of the password hash (PBKDF2-SHA256, 600,000 iterations, salted with the
// user name) and sends only the result. The server keeps a salted HMAC of that result. A stolen database still
// costs an attacker the full PBKDF2 work per guess, the password itself never reaches the server, and a login
// fits the free plan's 10 ms of CPU, where PBKDF2 on the server is capped well below current guidance.
const enc = new TextEncoder();
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const sha256 = async s => b64u(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const NAME_RE = /^[A-Za-z0-9ÆØÅæøå_-]{3,18}$/;
const KEY_RE = /^[A-Za-z0-9_-]{43}$/; // the browser's 32-byte PBKDF2 result, base64url
const nameKey = n => n.normalize('NFC').toLowerCase();
const SESSION_DAYS = 30, ELO_START = 1000, ELO_K = 32;
const LOGIN_FAILS_PER_NAME = 8, LOGIN_FAILS_PER_IP = 40, SIGNUPS_PER_IP = 10;

async function keyHash(key, salt) {
  const k = await crypto.subtle.importKey('raw', enc.encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(key)));
}
const cookieOf = (req, name) => {
  for (const part of (req.headers.get('Cookie') || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
};
const sessionCookie = (url, v, maxAge) => `cc_s=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}` + (url.protocol === 'https:' ? '; Secure' : '');
const winnerOf = g => { // the side that won a finished match, from the server's own copy of it
  if (g.forf === 'r') return 'y';
  if (g.forf === 'y') return 'r';
  const tot = t => g.skins && g.sk ? (+g.sk[t] || 0) : (g.sc && Array.isArray(g.sc[t]) ? g.sc[t].reduce((s, v) => s + (+v || 0), 0) : 0);
  const r = tot('r'), y = tot('y');
  return r > y ? 'r' : y > r ? 'y' : null;
};

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS matches(
      id TEXT PRIMARY KEY, upd INTEGER NOT NULL, st TEXT, lite TEXT NOT NULL, body TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, nkey TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL,
      elo INTEGER NOT NULL DEFAULT ${ELO_START}, games INTEGER NOT NULL DEFAULT 0, wins INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL)`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions(th TEXT PRIMARY KEY, uid INTEGER NOT NULL, exp INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS fails(k TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS reports(mid TEXT NOT NULL, side TEXT NOT NULL, uid INTEGER NOT NULL, win TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(mid, side))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS rated(mid TEXT PRIMARY KEY, ru INTEGER NOT NULL, yu INTEGER NOT NULL, win TEXT NOT NULL, rd INTEGER NOT NULL, yd INTEGER NOT NULL, at INTEGER NOT NULL)');
    this.pres = new Map();     // socket -> full presence, in memory only
    this.rate = new Map();     // socket -> token bucket
    this.leases = new Map();
    this.listTimer = null;
    this.lastPrune = 0;
    // keep-alive pings are answered without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await this.api(req, url); } catch (e) { return this.json({ err: 'internal' }, 500); }
    }
    if (this.ctx.getWebSockets().length >= MAX_CLIENTS) return new Response('Serveren er fuld', { status: 503 });
    const u = await this.userOf(req); // the session cookie comes with the WebSocket handshake
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ peer: crypto.randomUUID().replace(/-/g, '').slice(0, 16), uid: null, p: {}, subs: [], acct: u ? { id: u.id, name: u.name } : null });
    this.send(server, { t: 'peers', list: this.others(server) });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ----- HTTP API: /api/register, /api/login, /api/logout, /api/me, /api/leaderboard
  json(v, status = 200, headers = {}) {
    return new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
  }
  async userOf(req) {
    const tok = cookieOf(req, 'cc_s');
    if (!tok || tok.length > 64) return null;
    const r = this.sql.exec('SELECT u.* FROM sessions s JOIN users u ON u.id = s.uid WHERE s.th = ? AND s.exp > ?', await sha256(tok), Date.now()).toArray();
    return r.length ? r[0] : null;
  }
  pub(u) {
    const rank = u.games > 0 ? this.sql.exec('SELECT COUNT(*) AS n FROM users WHERE games > 0 AND elo > ?', u.elo).one().n + 1 : null;
    return { name: u.name, elo: u.elo, games: u.games, wins: u.wins, rank };
  }
  tooMany(k, max, win) {
    const r = this.sql.exec('SELECT n, at FROM fails WHERE k = ?', k).toArray();
    return r.length > 0 && Date.now() - r[0].at < win && r[0].n >= max;
  }
  bump(k, win) {
    const now = Date.now(), r = this.sql.exec('SELECT n, at FROM fails WHERE k = ?', k).toArray();
    const n = r.length && now - r[0].at < win ? r[0].n + 1 : 1, at = r.length && now - r[0].at < win ? r[0].at : now;
    this.sql.exec('INSERT OR REPLACE INTO fails(k, n, at) VALUES (?, ?, ?)', k, n, at);
  }
  async newSession(uid, url) {
    const tok = b64u(crypto.getRandomValues(new Uint8Array(32)));
    this.sql.exec('INSERT INTO sessions(th, uid, exp) VALUES (?, ?, ?)', await sha256(tok), uid, Date.now() + SESSION_DAYS * DAY);
    return sessionCookie(url, tok, SESSION_DAYS * 86400);
  }
  async api(req, url) {
    const path = url.pathname.slice(5);
    this.prune();
    if (req.method === 'GET') {
      if (path === 'me') { const u = await this.userOf(req); return this.json({ user: u ? this.pub(u) : null }); }
      if (path === 'leaderboard') {
        const rows = this.sql.exec('SELECT name, elo, games, wins FROM users WHERE games > 0 ORDER BY elo DESC, games DESC, id ASC LIMIT 50').toArray();
        const u = await this.userOf(req);
        return this.json({ rows, me: u ? this.pub(u) : null });
      }
      return this.json({ err: 'not_found' }, 404);
    }
    if (req.method !== 'POST') return this.json({ err: 'method' }, 405);
    const origin = req.headers.get('Origin'); // a page on another site must not be able to log people in or out
    if (origin && origin !== url.origin) return this.json({ err: 'origin' }, 403);
    if (!(req.headers.get('Content-Type') || '').includes('application/json')) return this.json({ err: 'content_type' }, 415);
    if (path === 'logout') {
      const tok = cookieOf(req, 'cc_s');
      if (tok && tok.length <= 64) this.sql.exec('DELETE FROM sessions WHERE th = ?', await sha256(tok));
      return this.json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(url, '', 0) });
    }
    if (path !== 'login' && path !== 'register') return this.json({ err: 'not_found' }, 404);
    let b; try { b = await req.json(); } catch (e) { return this.json({ err: 'invalid_argument' }, 400); }
    const name = typeof b.name === 'string' ? b.name.trim().normalize('NFC') : '', key = typeof b.key === 'string' ? b.key : '';
    if (!NAME_RE.test(name)) return this.json({ err: 'invalid_name' }, 400);
    if (!KEY_RE.test(key)) return this.json({ err: 'invalid_argument' }, 400);
    const nkey = nameKey(name), ip = req.headers.get('CF-Connecting-IP') || 'local';
    if (path === 'register') {
      if (this.tooMany('s:' + ip, SIGNUPS_PER_IP, HOUR)) return this.json({ err: 'slow_down' }, 429);
      if (this.sql.exec('SELECT 1 FROM users WHERE nkey = ?', nkey).toArray().length) return this.json({ err: 'taken' }, 409);
      const salt = b64u(crypto.getRandomValues(new Uint8Array(16)));
      const hash = b64u(await keyHash(key, salt));
      this.sql.exec('INSERT INTO users(name, nkey, salt, hash, created) VALUES (?, ?, ?, ?, ?)', name, nkey, salt, hash, Date.now());
      this.bump('s:' + ip, HOUR);
      const u = this.sql.exec('SELECT * FROM users WHERE nkey = ?', nkey).one();
      return this.json({ user: this.pub(u) }, 200, { 'Set-Cookie': await this.newSession(u.id, url) });
    }
    // login: rate limits per name and per address, checked before any hashing
    const win = 15 * 60e3;
    if (this.tooMany('n:' + nkey, LOGIN_FAILS_PER_NAME, win) || this.tooMany('i:' + ip, LOGIN_FAILS_PER_IP, win)) return this.json({ err: 'slow_down' }, 429);
    const r = this.sql.exec('SELECT * FROM users WHERE nkey = ?', nkey).toArray(), u = r[0];
    const got = await keyHash(key, u ? u.salt : 'no-such-user');
    const ok = !!u && crypto.subtle.timingSafeEqual(got, unb64u(u.hash));
    if (!ok) { this.bump('n:' + nkey, win); this.bump('i:' + ip, win); return this.json({ err: 'bad_login' }, 401); }
    this.sql.exec('DELETE FROM fails WHERE k = ?', 'n:' + nkey);
    return this.json({ user: this.pub(u) }, 200, { 'Set-Cookie': await this.newSession(u.id, url) });
  }

  att(ws) { return ws.deserializeAttachment() || { peer: '?', uid: null, p: {}, subs: [], acct: null }; }
  presOf(ws) { return this.pres.get(ws) || this.att(ws).p || {}; }
  others(ws) {
    const out = [];
    for (const o of this.ctx.getWebSockets()) {
      if (o === ws) continue;
      const a = this.att(o);
      if (a.uid) out.push({ peer: a.peer, by: a.uid, p: this.presOf(o) });
    }
    return out;
  }
  send(ws, m) { try { ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch (e) {} }
  bcast(m, except) { const s = JSON.stringify(m); for (const o of this.ctx.getWebSockets()) if (o !== except) this.send(o, s); }

  // ----- matches
  getBody(id) { const r = this.sql.exec('SELECT body FROM matches WHERE id = ?', id).toArray(); return r.length ? r[0].body : null; }
  listJson(limit) {
    const rows = this.sql.exec('SELECT id, lite FROM matches ORDER BY upd DESC LIMIT ?', limit).toArray();
    return '[' + rows.map(r => '{"id":' + JSON.stringify(r.id) + ',"data":' + r.lite + '}').join(',') + ']';
  }
  listChanged() {
    if (this.listTimer) return;
    this.listTimer = setTimeout(() => {
      this.listTimer = null;
      for (const ws of this.ctx.getWebSockets())
        for (const s of this.att(ws).subs) if (s.kind === 'list') this.send(ws, '{"t":"snap","id":' + s.id + ',"v":' + this.listJson(s.limit) + '}');
    }, 250);
  }
  docChanged(mid) {
    const body = this.getBody(mid) || 'null';
    for (const ws of this.ctx.getWebSockets())
      for (const s of this.att(ws).subs) if (s.kind === 'doc' && s.mid === mid) this.send(ws, '{"t":"snap","id":' + s.id + ',"v":' + body + '}');
    this.listChanged();
  }
  prune() {
    const now = Date.now();
    if (now - this.lastPrune < 10 * 60e3) return;
    this.lastPrune = now;
    this.sql.exec(`DELETE FROM matches WHERE (st = 'open' AND upd < ?) OR (st = 'done' AND upd < ?) OR upd < ?`, now - 3 * HOUR, now - 7 * DAY, now - 30 * DAY);
    this.sql.exec('DELETE FROM sessions WHERE exp < ?', now);
    this.sql.exec('DELETE FROM fails WHERE at < ?', now - DAY);
    this.sql.exec('DELETE FROM reports WHERE at < ?', now - 30 * DAY);
  }

  // ----- Elo: a match is rated once both logged-in players have confirmed the same winner for it
  rateMatch(mid, ru, yu, win) {
    let out = null;
    this.ctx.storage.transactionSync(() => {
      if (this.sql.exec('SELECT 1 FROM rated WHERE mid = ?', mid).toArray().length) return;
      const er = this.sql.exec('SELECT elo FROM users WHERE id = ?', ru).one().elo, ey = this.sql.exec('SELECT elo FROM users WHERE id = ?', yu).one().elo;
      const expR = 1 / (1 + Math.pow(10, (ey - er) / 400)), rd = Math.round(ELO_K * ((win === 'r' ? 1 : 0) - expR)), yd = -rd;
      this.sql.exec('UPDATE users SET elo = elo + ?, games = games + 1, wins = wins + ? WHERE id = ?', rd, win === 'r' ? 1 : 0, ru);
      this.sql.exec('UPDATE users SET elo = elo + ?, games = games + 1, wins = wins + ? WHERE id = ?', yd, win === 'y' ? 1 : 0, yu);
      this.sql.exec('INSERT INTO rated(mid, ru, yu, win, rd, yd, at) VALUES (?, ?, ?, ?, ?, ?, ?)', mid, ru, yu, win, rd, yd, Date.now());
      out = { [ru]: rd, [yu]: yd };
    });
    if (!out) return;
    for (const ws of this.ctx.getWebSockets()) { // tell both players, on every device they have open
      const a = this.att(ws);
      if (a.acct && out[a.acct.id] !== undefined) {
        const u = this.sql.exec('SELECT * FROM users WHERE id = ?', a.acct.id).one();
        this.send(ws, { t: 'rated', mid, d: out[a.acct.id], user: this.pub(u) });
      }
    }
  }

  // ----- messages
  async webSocketMessage(ws, raw) {
    if (typeof raw !== 'string') return;
    const now = Date.now(), b = this.rate.get(ws) || { n: 80, at: now };
    b.n = Math.min(80, b.n + (now - b.at) * 0.04); b.at = now; this.rate.set(ws, b); // about 40 a second, bursts of 80
    let m; try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || typeof m !== 'object') return;
    if (b.n < 1) { if (Number.isInteger(m.rid)) this.send(ws, { t: 'res', rid: m.rid, err: 'resource_exhausted' }); return; }
    b.n--;
    try { this.handle(ws, m); } catch (e) { if (Number.isInteger(m.rid)) this.send(ws, { t: 'res', rid: m.rid, err: 'invalid_argument' }); }
  }

  handle(ws, m) {
    const rid = Number.isInteger(m.rid) ? m.rid : 0;
    const reply = (v, err) => { if (rid) this.send(ws, err ? { t: 'res', rid, err } : { t: 'res', rid, v }); };
    const a = this.att(ws);
    switch (m.t) {
      case 'hello':
        a.uid = String(m.uid || '').slice(0, 48) || null; ws.serializeAttachment(a);
        if (a.uid) this.bcast({ t: 'peer', peer: a.peer, by: a.uid, p: this.presOf(ws) }, ws);
        return;
      case 'pres': {
        const p = m.p;
        if (!p || typeof p !== 'object' || Array.isArray(p) || JSON.stringify(p).length > 4096) return;
        if (a.acct) p.nick = a.acct.name; // a logged-in player always shows up under the account name
        this.pres.set(ws, p);
        const st = {}; for (const k of STABLE) if (p[k] !== undefined) st[k] = p[k];
        if (JSON.stringify(st) !== JSON.stringify(a.p) && JSON.stringify(st).length < 1200) { a.p = st; ws.serializeAttachment(a); }
        if (a.uid) this.bcast({ t: 'peer', peer: a.peer, by: a.uid, p }, ws);
        return;
      }
      case 'get':
        if (!okPath(m.path)) return reply(null, 'invalid_argument');
        { const body = this.getBody(idOf(m.path)); if (rid) this.send(ws, '{"t":"res","rid":' + rid + ',"v":' + (body || 'null') + '}'); }
        return;
      case 'set': {
        if (!okPath(m.path) || !m.data || typeof m.data !== 'object' || Array.isArray(m.data)) return reply(null, 'invalid_argument');
        const body = JSON.stringify(m.data);
        if (body.length > MAX_BODY) return reply(null, 'invalid_argument');
        const id = idOf(m.path), d = m.data;
        const exists = this.sql.exec('SELECT 1 FROM matches WHERE id = ?', id).toArray().length > 0;
        if (!exists && this.sql.exec('SELECT COUNT(*) AS n FROM matches').one().n >= MAX_MATCHES) return reply(null, 'quota_exceeded');
        const lite = JSON.stringify({ ...d, g: d.g ? { sc: d.g.sc, sk: d.g.sk, skins: d.g.skins } : null }); // the lobby needs the score, not the whole state
        this.sql.exec('INSERT OR REPLACE INTO matches(id, upd, st, lite, body) VALUES (?, ?, ?, ?, ?)', id, +d.upd || Date.now(), String(d.st || ''), lite, body);
        this.prune();
        this.docChanged(id);
        return reply(true);
      }
      case 'del': {
        if (!okPath(m.path)) return reply(null, 'invalid_argument');
        const id = idOf(m.path);
        this.sql.exec('DELETE FROM matches WHERE id = ?', id);
        this.docChanged(id);
        return reply(true);
      }
      case 'acq': {
        if (!okPath(m.path)) return reply(null, 'invalid_argument');
        const now = Date.now(), L = this.leases.get(m.path), h = String(m.holder || '').slice(0, 48);
        if (L && L.exp > now && L.h !== h) return reply({ acquired: false, expiresAt: new Date(L.exp).toISOString() });
        const exp = now + Math.min(600000, Math.max(1000, +m.ttl || 30000));
        this.leases.set(m.path, { h, exp });
        return reply({ acquired: true, holder: h, expiresAt: new Date(exp).toISOString() });
      }
      case 'result': { // a logged-in player confirms who won a finished online match
        if (!a.acct) return reply(null, 'unauthenticated');
        if (!okPath(m.path) || (m.side !== 'r' && m.side !== 'y') || (m.win !== 'r' && m.win !== 'y')) return reply(null, 'invalid_argument');
        const mid = idOf(m.path), body = this.getBody(mid);
        if (!body) return reply(null, 'not_found');
        const d = JSON.parse(body), seat = m.side === 'r' ? d.host : d.guest;
        if (d.st !== 'done' || !d.g || !d.g.over) return reply(null, 'not_done');
        if (!seat || !a.uid || seat.uid !== a.uid) return reply(null, 'permission_denied'); // only the browser that played this side
        const win = winnerOf(d.g);
        if (!win || win !== m.win) return reply(null, 'mismatch'); // the player's own view and the server's copy must agree
        if (this.sql.exec('SELECT 1 FROM rated WHERE mid = ?', mid).toArray().length) return reply({ rated: true });
        this.sql.exec('INSERT OR REPLACE INTO reports(mid, side, uid, win, at) VALUES (?, ?, ?, ?, ?)', mid, m.side, a.acct.id, win, Date.now());
        const rs = this.sql.exec('SELECT side, uid, win FROM reports WHERE mid = ?', mid).toArray();
        const r = rs.find(x => x.side === 'r'), y = rs.find(x => x.side === 'y');
        if (!r || !y) return reply({ waiting: true });
        if (r.uid === y.uid || r.win !== y.win) return reply({ unrated: true }); // same account on both sides, or they disagree
        this.rateMatch(mid, r.uid, y.uid, r.win);
        return reply({ rated: true });
      }
      case 'sub': {
        if (!Number.isInteger(m.id) || a.subs.length >= 16) return;
        if (m.kind === 'doc' && okPath(m.path)) {
          const mid = idOf(m.path);
          a.subs = a.subs.filter(s => s.id !== m.id).concat([{ id: m.id, kind: 'doc', mid }]); ws.serializeAttachment(a);
          this.send(ws, '{"t":"snap","id":' + m.id + ',"v":' + (this.getBody(mid) || 'null') + '}');
        } else if (m.kind === 'list' && m.path === 'matches') {
          const limit = Math.min(50, Math.max(1, m.limit | 0 || 40));
          a.subs = a.subs.filter(s => s.id !== m.id).concat([{ id: m.id, kind: 'list', limit }]); ws.serializeAttachment(a);
          this.send(ws, '{"t":"snap","id":' + m.id + ',"v":' + this.listJson(limit) + '}');
        }
        return;
      }
      case 'unsub':
        a.subs = a.subs.filter(s => s.id !== m.id); ws.serializeAttachment(a);
        return;
    }
  }

  async webSocketClose(ws, code) { this.gone(ws); try { ws.close(code === 1005 ? 1000 : code, 'farvel'); } catch (e) {} }
  async webSocketError(ws) { this.gone(ws); }
  gone(ws) {
    const a = this.att(ws);
    this.pres.delete(ws); this.rate.delete(ws);
    if (a.uid) this.bcast({ t: 'peer', peer: a.peer, gone: true }, ws);
  }
}
