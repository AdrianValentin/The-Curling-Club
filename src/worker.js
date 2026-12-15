// The Curling Club on Cloudflare Workers.
// The Worker serves the game from public/ and sends /ws and /api/* to one Durable Object ("main"),
// which keeps the online matches, the accounts and the Elo ratings in its SQLite database
// and relays live play between players.
// The match protocol is the same as the Node server's, so the game itself does not change.
import { DurableObject } from 'cloudflare:workers';
import {side,config,validate,canJoin,teamOf,eloEdge,teamThrow} from './match-policy.mjs';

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
    if (url.pathname === '/api/visit') { // Cloudflare's own idea of where the request came from; a page cannot set it
      const cf = req.cf || {}, t = env.DEV_GEO === '1' && req.headers.get('x-test-geo'), h = new Headers(req.headers);
      let geo = { cc: cf.country || '', rg: cf.region || '', ct: cf.city || '' }; if (t) try { geo = JSON.parse(t); } catch (e) {} // local tests only
      h.set('x-geo', JSON.stringify(geo)); h.delete('x-test-geo'); return lobby().fetch(new Request(req, { headers: h }));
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
const guestUid=async req=>{const t=cookieOf(req,'cc_g');return t&&KEY_RE.test(t)?'g'+await sha256(t):null;};
const SESSION_DAYS = 30, ELO_START = 1000, ELO_K = 32;
// ----- saved games on the account: the browser's save keys, stored as opaque JSON strings with the time they changed
const SAVE_KEY = /^curl-[A-Za-z0-9_.-]{1,60}$/, SAVE_SKIP = /^curl-(pid|upd|uid|owner|syncd|lang)$|^curl-bak-/;
const SAVE_VALUE_MAX = 240000, SAVE_QUOTA = 2000000, SAVE_BODY_MAX = 600000, SAVE_KEYS_MAX = 80;
// ----- play time: active seconds per account, Copenhagen day and kind of play (uid 0 is everyone without an account, as one total)
const PLAY_KINDS = ['quick', 'tour', 'career', 'train', 'daily', 'local', 'online'], PLAY_MAX = 120, PLAY_KEEP_DAYS = 400;
let dayFmt = null;
const dayOf = t => { // YYYY-MM-DD in Danish time, so a day in the admin page is a day for the club
  try { dayFmt = dayFmt || new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Copenhagen', year: 'numeric', month: '2-digit', day: '2-digit' }); return dayFmt.format(t); }
  catch (e) { return new Date(t).toISOString().slice(0, 10); }
};
const dayBack = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d - n)).toISOString().slice(0, 10); };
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
// a day of the daily challenge, YYYY-MM-DD in Danish time, accepted from a day before to a day after the server's date
const okDay = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && Math.abs(Date.parse(d + 'T12:00:00Z') - Date.now()) <= 38 * HOUR;
const DAILY_TRIES = 3;
// two levels, each with its own attempts and list: 0 normal (the slider), 1 hard (hold for power). A client that sends no
// level is an older page and plays normal. The table name comes only from this list, never from the request.
const DAILY_TABLE = ['daily', 'daily_hard'];
const dailyLvl = v => v === undefined || v === null || v === '' || v === 0 || v === '0' ? 0 : v === 1 || v === '1' ? 1 : -1;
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
    this.sql.exec('CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY AUTOINCREMENT,mid TEXT NOT NULL,side TEXT NOT NULL,nick TEXT NOT NULL,msg TEXT NOT NULL,at INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS chat_mid ON chat(mid,id)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS rematches(oldid TEXT PRIMARY KEY,newid TEXT NOT NULL,at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS friends(uid INTEGER NOT NULL,friend INTEGER NOT NULL,PRIMARY KEY(uid,friend))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS deleted_matches(id TEXT PRIMARY KEY, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS sessions(th TEXT PRIMARY KEY, uid INTEGER NOT NULL, exp INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS fails(k TEXT PRIMARY KEY, n INTEGER NOT NULL, at INTEGER NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS reports(mid TEXT NOT NULL, side TEXT NOT NULL, uid INTEGER NOT NULL, win TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(mid, side))');
    // daily challenge: one row per account and day; the first three attempts count and the best of them is the score
    for (const t of DAILY_TABLE) this.sql.exec(`CREATE TABLE IF NOT EXISTS ${t}(day TEXT NOT NULL, uid INTEGER NOT NULL, tries INTEGER NOT NULL, best INTEGER NOT NULL, stars INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(day, uid))`);
    this.sql.exec('CREATE TABLE IF NOT EXISTS rated(mid TEXT PRIMARY KEY, ru INTEGER NOT NULL, yu INTEGER NOT NULL, win TEXT NOT NULL, rd INTEGER NOT NULL, yd INTEGER NOT NULL, at INTEGER NOT NULL)');
    // each rated match keeps the two teams' throwing strength, the match length and the handicap used, so the handicap
    // can later be checked against real results instead of the simulation it comes from
    for (const c of ['rt REAL', 'yt REAL', 'ends INTEGER', 'edge INTEGER']) try { this.sql.exec('ALTER TABLE rated ADD COLUMN ' + c); } catch (e) { /* already there */ }
    this.sql.exec('CREATE TABLE IF NOT EXISTS play(uid INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL, secs INTEGER NOT NULL, PRIMARY KEY(uid, day, kind))');
    try { this.sql.exec('ALTER TABLE users ADD COLUMN seen INTEGER'); } catch (e) {} // last time the account was in use; already there after the first run
    // visits: one row per visitor per day, kept as counts by country, device, source and language. No IP address or cookie is
    // stored: the row's key is a hash of IP and browser with a salt that is replaced every day, so a visitor cannot be followed
    // from one day to the next or traced back.
    this.sql.exec('CREATE TABLE IF NOT EXISTS visits(day TEXT NOT NULL, vkey TEXT NOT NULL, cc TEXT NOT NULL, rg TEXT NOT NULL, ct TEXT NOT NULL, dev TEXT NOT NULL, ref TEXT NOT NULL, lang TEXT NOT NULL, acct INTEGER NOT NULL DEFAULT 0, n INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(day, vkey))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    try { this.sql.exec('ALTER TABLE users ADD COLUMN cc TEXT'); } catch (e) {} // the country an account last visited from
    this.visitAt = new Map();
    this.playAt = new Map();   // who reported play time when (account or address), in memory only: caps what a report can add
    this.sql.exec('CREATE TABLE IF NOT EXISTS saves(uid INTEGER NOT NULL, k TEXT NOT NULL, v TEXT NOT NULL, upd INTEGER NOT NULL, PRIMARY KEY(uid, k))');
    this.saveAt = new Map();   // when each account last wrote saves, in memory only: one write per 0.8 s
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
    const origin=req.headers.get('Origin');
    if(origin&&origin!==url.origin)return new Response('Forbidden',{status:403});
    const uid=await guestUid(req);if(!uid)return new Response('Identity required',{status:401});
    const u = await this.userOf(req); // the session cookie comes with the WebSocket handshake
    if (u) this.touch(u);
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ peer: crypto.randomUUID().replace(/-/g, '').slice(0, 16), uid: null, authUid:uid, p: {}, subs: [], acct: u ? { id: u.id, name: u.name, th:await sha256(cookieOf(req,'cc_s')) } : null });
    this.send(server, { t: 'peers', list: this.others(server) });
    return new Response(null, { status: 101, webSocket: client });
  }

  // ----- HTTP API: /api/register, /api/login, /api/logout, /api/me, /api/leaderboard, /api/daily
  json(v, status = 200, headers = {}) {
    return new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
  }
  async userOf(req) {
    const tok = cookieOf(req, 'cc_s');
    if (!tok || tok.length > 64) return null;
    const r = this.sql.exec('SELECT u.* FROM sessions s JOIN users u ON u.id = s.uid WHERE s.th = ? AND s.exp > ?', await sha256(tok), Date.now()).toArray();
    return r.length ? r[0] : null;
  }
  touch(u) { const now = Date.now(); if (!u.seen || now - u.seen > 5 * 60e3) { this.sql.exec('UPDATE users SET seen = ? WHERE id = ?', now, u.id); u.seen = now; } }
  isAdmin(u) { // admins are the account names in the ADMIN_USERS secret; without it nobody is
    const list = String(this.env.ADMIN_USERS || '').split(',').map(n => nameKey(n.trim())).filter(Boolean);
    return !!u && list.includes(u.nkey);
  }
  playOf(uid) { const o = {}; for (const r of this.sql.exec('SELECT kind, SUM(secs) AS s FROM play WHERE uid = ? GROUP BY kind', uid)) o[r.kind] = r.s; return o; }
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
      if(path==='identity'){
        let uid=await guestUid(req);if(uid)return this.json({uid});
        const token=b64u(crypto.getRandomValues(new Uint8Array(32)));uid='g'+await sha256(token);
        return this.json({uid},200,{'Set-Cookie':'cc_g='+token+'; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000'+(url.protocol==='https:'?'; Secure':'')});
      }
      if (path === 'me') {
        const u = await this.userOf(req); if (u) this.touch(u);
        return this.json({ user: u ? this.pub(u) : null, play: u ? this.playOf(u.id) : null, admin: this.isAdmin(u) });
      }
      if (path === 'save') { // the account's saved games, to put back in a browser
        const u = await this.userOf(req); if (!u) return this.json({ err: 'unauthenticated' }, 401);
        const items = {}; let bytes = 0;
        for (const r of this.sql.exec('SELECT k, v, upd FROM saves WHERE uid = ?', u.id)) { items[r.k] = { v: r.v, upd: r.upd }; bytes += r.v.length; }
        return this.json({ items, bytes, quota: SAVE_QUOTA });
      }
      if (path === 'admin') {
        const u = await this.userOf(req);
        if (!u) return this.json({ err: 'unauthenticated' }, 401);
        if (!this.isAdmin(u)) return this.json({ err: 'permission_denied' }, 403);
        this.touch(u); return this.json(this.adminStats());
      }
      if(path==='profile'){
        const me=await this.userOf(req),name=url.searchParams.get('name');
        const u=name?this.sql.exec('SELECT * FROM users WHERE nkey=?',nameKey(name.slice(0,18))).toArray()[0]:me;
        if(!u)return this.json({err:'not_found'},404);
        const history=this.sql.exec("SELECT CASE WHEN r.ru=? THEN y.name ELSE x.name END AS opponent,CASE WHEN r.ru=? THEN r.rd ELSE r.yd END AS delta,CASE WHEN (r.ru=? AND r.win='r') OR (r.yu=? AND r.win='y') THEN 1 ELSE 0 END AS won,r.at FROM rated r JOIN users x ON x.id=r.ru JOIN users y ON y.id=r.yu WHERE r.ru=? OR r.yu=? ORDER BY r.at DESC LIMIT 20",u.id,u.id,u.id,u.id,u.id,u.id).toArray();
        return this.json({user:this.pub(u),history});
      }
      if(path==='friends'){
        const u=await this.userOf(req);if(!u)return this.json({err:'unauthenticated'},401);
        const rows=this.sql.exec('SELECT u.name,u.elo,u.games,u.wins FROM friends f JOIN users u ON u.id=f.friend WHERE f.uid=? ORDER BY u.nkey',u.id).toArray();
        return this.json({rows});
      }
      if(path==='season'){
        const now=new Date(),start=Date.UTC(now.getUTCFullYear(),now.getUTCMonth(),1),end=Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+1,1);
        const rows=this.sql.exec("WITH moves AS (SELECT ru AS uid,rd AS delta,CASE WHEN win='r' THEN 1 ELSE 0 END AS won FROM rated WHERE at>=? AND at<? UNION ALL SELECT yu AS uid,yd AS delta,CASE WHEN win='y' THEN 1 ELSE 0 END AS won FROM rated WHERE at>=? AND at<?) SELECT u.name,u.elo,SUM(m.delta) AS points,COUNT(*) AS games,SUM(m.won) AS wins FROM moves m JOIN users u ON u.id=m.uid GROUP BY m.uid,u.name,u.elo ORDER BY points DESC,wins DESC,games DESC,u.name LIMIT 50",start,end,start,end).toArray();
        return this.json({start,end,rows});
      }
      if (path === 'leaderboard') {
        const rows = this.sql.exec('SELECT name, elo, games, wins FROM users WHERE games > 0 ORDER BY elo DESC, games DESC, id ASC LIMIT 50').toArray();
        const u = await this.userOf(req);
        return this.json({ rows, me: u ? this.pub(u) : null });
      }
      if (path === 'daily') {
        const day = url.searchParams.get('day'), lvl = dailyLvl(url.searchParams.get('lvl'));
        if (!okDay(day) || lvl < 0) return this.json({ err: 'invalid_argument' }, 400);
        return this.json(this.dailyView(day, await this.userOf(req), lvl));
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
    if (path === 'daily') return this.dailyPost(req);
    if(path==='friend_add'||path==='friend_remove'){
      const u=await this.userOf(req);if(!u)return this.json({err:'unauthenticated'},401);
      let b;try{const raw=await req.text();if(raw.length>1024)throw Error();b=JSON.parse(raw);}catch(e){return this.json({err:'invalid_argument'},400);}
      const name=typeof b?.name==='string'?b.name.trim().slice(0,18):'',f=this.sql.exec('SELECT id FROM users WHERE nkey=?',nameKey(name)).toArray()[0];
      if(!f||f.id===u.id)return this.json({err:'not_found'},404);
      if(path==='friend_add'){if(this.sql.exec('SELECT COUNT(*) AS n FROM friends WHERE uid=?',u.id).one().n>=100)return this.json({err:'quota_exceeded'},429);this.sql.exec('INSERT OR IGNORE INTO friends(uid,friend) VALUES (?,?)',u.id,f.id);}
      else this.sql.exec('DELETE FROM friends WHERE uid=? AND friend=?',u.id,f.id);
      return this.json({ok:true});
    }
    if (path === 'save') return this.savePost(req);
    if (path === 'visit') return this.visit(req);
    if (path === 'play') { // a page reports the active play time it has counted since its last report
      let b; try { const raw = await req.text(); if (raw.length > 512) throw Error(); b = JSON.parse(raw); } catch (e) { return this.json({ err: 'invalid_argument' }, 400); }
      const s = b && typeof b.secs === 'object' && !Array.isArray(b.secs) ? b.secs : null;
      if (!s) return this.json({ err: 'invalid_argument' }, 400);
      const add = {}; let sum = 0;
      for (const k of PLAY_KINDS) { const v = Math.floor(+s[k]); if (Number.isFinite(v) && v > 0) { add[k] = Math.min(v, PLAY_MAX); sum += add[k]; } }
      if (!sum) return this.json({ added: 0 });
      const u = await this.userOf(req), now = Date.now(), key = u ? 'u' + u.id : 'i' + (req.headers.get('CF-Connecting-IP') || 'local');
      // a report adds at most the time that has passed since the same player's last one, so no page (or several tabs) can inflate it
      const last = this.playAt.get(key), budget = Math.min(PLAY_MAX, last ? (now - last) / 1000 + 10 : PLAY_MAX), f = Math.min(1, budget / sum);
      this.playAt.delete(key); this.playAt.set(key, now); if (this.playAt.size > 5000) this.playAt.delete(this.playAt.keys().next().value);
      const day = dayOf(now), uid = u ? u.id : 0; let added = 0;
      this.ctx.storage.transactionSync(() => {
        for (const k in add) { const v = Math.floor(add[k] * f); if (v > 0) { this.sql.exec('INSERT INTO play(uid, day, kind, secs) VALUES (?, ?, ?, ?) ON CONFLICT(uid, day, kind) DO UPDATE SET secs = secs + excluded.secs', uid, day, k, v); added += v; } }
      });
      if (u) this.touch(u);
      return this.json({ added });
    }
    if (path !== 'login' && path !== 'register') return this.json({ err: 'not_found' }, 404);
    let b; try { const raw=await req.text();if(raw.length>4096)return this.json({err:'invalid_argument'},413);b=JSON.parse(raw);if(!b||typeof b!=='object')return this.json({err:'invalid_argument'},400); } catch (e) { return this.json({ err: 'invalid_argument' }, 400); }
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
      const u = this.sql.exec('SELECT * FROM users WHERE nkey = ?', nkey).one(); this.touch(u);
      return this.json({ user: this.pub(u) }, 200, { 'Set-Cookie': await this.newSession(u.id, url) });
    }
    // login: rate limits per name and per address, checked before any hashing
    const win = 15 * 60e3;
    if (this.tooMany('n:' + nkey, LOGIN_FAILS_PER_NAME, win) || this.tooMany('i:' + ip, LOGIN_FAILS_PER_IP, win)) return this.json({ err: 'slow_down' }, 429);
    const r = this.sql.exec('SELECT * FROM users WHERE nkey = ?', nkey).toArray(), u = r[0];
    const got = await keyHash(key, u ? u.salt : 'no-such-user');
    const ok = !!u && crypto.subtle.timingSafeEqual(got, unb64u(u.hash));
    if (!ok) { this.bump('n:' + nkey, win); this.bump('i:' + ip, win); return this.json({ err: 'bad_login' }, 401); }
    this.sql.exec('DELETE FROM fails WHERE k = ?', 'n:' + nkey); this.touch(u);
    return this.json({ user: this.pub(u) }, 200, { 'Set-Cookie': await this.newSession(u.id, url) });
  }

  // ----- daily challenge
  // The client sends each attempt as it finishes, numbered 1–3. A number at or below the count already stored is a repeat and
  // changes nothing; a higher one also counts any attempt in between that never arrived. So clearing the browser or using a
  // second device gives no extra attempts. The score itself is the client's own; the server checks only its range.
  dailyView(day, u, lvl = 0) {
    const t = DAILY_TABLE[lvl];
    const rows = this.sql.exec(`SELECT u.name, d.best, d.stars, d.tries FROM ${t} d JOIN users u ON u.id = d.uid WHERE d.day = ? ORDER BY d.best DESC, d.at ASC, d.uid ASC LIMIT 20`, day).toArray();
    const n = this.sql.exec(`SELECT COUNT(*) AS n FROM ${t} WHERE day = ?`, day).one().n;
    let me = null;
    if (u) {
      const r = this.sql.exec(`SELECT tries, best, stars, at FROM ${t} WHERE day = ? AND uid = ?`, day, u.id).toArray()[0];
      me = r ? { tries: r.tries, best: r.best, stars: r.stars, rank: this.sql.exec(`SELECT COUNT(*) AS n FROM ${t} WHERE day = ? AND (best > ? OR (best = ? AND (at < ? OR (at = ? AND uid < ?))))`, day, r.best, r.best, r.at, r.at, u.id).one().n + 1 }
        : { tries: 0, best: null, stars: 0, rank: null };
    }
    return { day, lvl, rows, n, me };
  }
  async dailyPost(req) {
    const u = await this.userOf(req);
    if (!u) return this.json({ err: 'login' }, 401);
    let b; try { b = await req.json(); } catch (e) { return this.json({ err: 'invalid_argument' }, 400); }
    const day = b && b.day, n = b && b.n, score = b && b.score, stars = b && b.stars, lvl = dailyLvl(b && b.lvl), t = DAILY_TABLE[lvl];
    if (lvl < 0 || !okDay(day) || !Number.isInteger(n) || n < 1 || n > DAILY_TRIES || !Number.isInteger(score) || score < 0 || score > 100
      || !Number.isInteger(stars) || stars < 0 || stars > 3) return this.json({ err: 'invalid_argument' }, 400);
    this.ctx.storage.transactionSync(() => {
      const r = this.sql.exec(`SELECT tries, best FROM ${t} WHERE day = ? AND uid = ?`, day, u.id).toArray()[0];
      if (r && n <= r.tries) return; // already counted
      if (!r) this.sql.exec(`INSERT INTO ${t}(day, uid, tries, best, stars, at) VALUES (?, ?, ?, ?, ?, ?)`, day, u.id, n, score, stars, Date.now());
      else if (score > r.best) this.sql.exec(`UPDATE ${t} SET tries = ?, best = ?, stars = ?, at = ? WHERE day = ? AND uid = ?`, n, score, stars, Date.now(), day, u.id);
      else this.sql.exec(`UPDATE ${t} SET tries = ? WHERE day = ? AND uid = ?`, n, day, u.id);
    });
    return this.json(this.dailyView(day, u, lvl));
  }

  att(ws) { return ws.deserializeAttachment() || { peer: '?', uid: null, p: {}, subs: [], acct: null }; }
  presOf(ws) { return this.pres.get(ws) || this.att(ws).p || {}; }
  others(ws) {
    const out = [];
    for (const o of this.ctx.getWebSockets()) {
      if (o === ws) continue;
      const a = this.att(o);
      if (a.uid){const p=this.presOf(o);out.push({peer:a.peer,by:a.uid,p:{nick:p.nick,pid:p.pid}});}
    }
    return out;
  }
  send(ws, m) { try { ws.send(typeof m === 'string' ? m : JSON.stringify(m)); } catch (e) {} }
  bcast(m, except) { const s = JSON.stringify(m); for (const o of this.ctx.getWebSockets()) if (o !== except) this.send(o, s); }

  // ----- matches
  getBody(id) { const r = this.sql.exec('SELECT body FROM matches WHERE id = ?', id).toArray(); return r.length ? r[0].body : null; }
  listJson(limit,uid,accountId) {
    const rows=this.sql.exec("SELECT id,lite FROM matches WHERE json_extract(body,'$.v')=2 AND (json_extract(body,'$.host.uid')=? OR json_extract(body,'$.guest.uid')=? OR json_extract(body,'$.targetUid')=? OR (st='open' AND json_extract(body,'$.targetAccount')=?) OR (st IN ('open','play') AND COALESCE(json_extract(body,'$.cfg.private'),0)=0)) ORDER BY CASE WHEN st='play' AND (json_extract(body,'$.host.uid')=? OR json_extract(body,'$.guest.uid')=?) THEN 0 WHEN st='open' THEN 1 WHEN st='play' THEN 2 ELSE 3 END,upd DESC LIMIT ?",uid||'',uid||'',uid||'',accountId||-1,uid||'',uid||'',limit).toArray();
    return '[' + rows.map(r => '{"id":' + JSON.stringify(r.id) + ',"data":' + r.lite + '}').join(',') + ']';
  }
  listChanged() {
    if (this.listTimer) return;
    this.listTimer = setTimeout(() => {
      this.listTimer = null;
      for (const ws of this.ctx.getWebSockets())
        for (const s of this.att(ws).subs) if (s.kind === 'list') this.send(ws, '{"t":"snap","id":' + s.id + ',"v":' + this.listJson(s.limit,this.att(ws).uid,this.att(ws).acct?.id) + '}');
    }, 250);
  }
  visibleBody(mid,uid,accountId){const body=this.getBody(mid);if(!body)return 'null';const d=JSON.parse(body);return d.v===2&&(!d.cfg?.private||side(d,uid)||(d.st==='open'&&(!d.targetUid||d.targetUid===uid)&&(!d.targetAccount||d.targetAccount===accountId)))?body:'null';}
  docChanged(mid) {
    for (const ws of this.ctx.getWebSockets())
      for (const s of this.att(ws).subs) if (s.kind === 'doc' && s.mid === mid) this.send(ws, '{"t":"snap","id":' + s.id + ',"v":' + this.visibleBody(mid,this.att(ws).uid,this.att(ws).acct?.id) + '}');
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
    this.sql.exec('DELETE FROM deleted_matches WHERE at < ?',now-30*DAY);
    this.sql.exec('DELETE FROM chat WHERE at < ?',now-7*DAY);
    this.sql.exec('DELETE FROM rematches WHERE at < ?',now-7*DAY);
    for (const t of DAILY_TABLE) this.sql.exec(`DELETE FROM ${t} WHERE day < ?`, new Date(now - 90 * DAY).toISOString().slice(0, 10));
    this.sql.exec('DELETE FROM play WHERE day < ?', dayBack(dayOf(now), PLAY_KEEP_DAYS));
    this.sql.exec('DELETE FROM visits WHERE day < ?', dayBack(dayOf(now), PLAY_KEEP_DAYS));
  }

  // ----- saved games: a key is replaced only by a newer copy, so two devices end with the newest of each
  async savePost(req) {
    const u = await this.userOf(req); if (!u) return this.json({ err: 'unauthenticated' }, 401);
    const raw = await req.text(); if (raw.length > SAVE_BODY_MAX) return this.json({ err: 'too_large' }, 413);
    let b; try { b = JSON.parse(raw); } catch (e) { return this.json({ err: 'invalid_argument' }, 400); }
    const items = b && typeof b.items === 'object' && !Array.isArray(b.items) ? b.items : null;
    if (!items) return this.json({ err: 'invalid_argument' }, 400);
    const keys = Object.keys(items), now = Date.now();
    if (!keys.length || keys.length > SAVE_KEYS_MAX) return this.json({ err: 'invalid_argument' }, 400);
    for (const k of keys) {
      const it = items[k];
      if (!SAVE_KEY.test(k) || SAVE_SKIP.test(k) || !it || typeof it.v !== 'string' || it.v.length > SAVE_VALUE_MAX || !Number.isInteger(it.upd) || it.upd < 1 || it.upd > now + DAY)
        return this.json({ err: 'invalid_argument', key: k }, 400);
    }
    const last = this.saveAt.get(u.id); if (last && now - last < 800) return this.json({ err: 'slow_down' }, 429);
    this.saveAt.set(u.id, now); if (this.saveAt.size > 5000) this.saveAt.delete(this.saveAt.keys().next().value);
    const have = {}; let total = 0;
    for (const r of this.sql.exec('SELECT k, LENGTH(v) AS n, upd FROM saves WHERE uid = ?', u.id)) { have[r.k] = r; total += r.n; }
    for (const k of keys) if (!have[k] || items[k].upd > have[k].upd) total += items[k].v.length - (have[k] ? have[k].n : 0);
    if (total > SAVE_QUOTA) return this.json({ err: 'quota', quota: SAVE_QUOTA }, 413);
    const saved = {}, newer = {};
    this.ctx.storage.transactionSync(() => {
      for (const k of keys) {
        const it = items[k];
        if (have[k] && have[k].upd >= it.upd) { // the account already has this or a newer copy: the browser should take that one
          if (have[k].upd > it.upd) newer[k] = this.sql.exec('SELECT v, upd FROM saves WHERE uid = ? AND k = ?', u.id, k).one();
          else saved[k] = it.upd;
          continue;
        }
        this.sql.exec('INSERT INTO saves(uid, k, v, upd) VALUES (?, ?, ?, ?) ON CONFLICT(uid, k) DO UPDATE SET v = excluded.v, upd = excluded.upd', u.id, k, it.v, it.upd);
        saved[k] = it.upd;
      }
    });
    this.touch(u);
    return this.json({ saved, newer, bytes: total });
  }

  // ----- admin: what the club needs to see, from the server's own records
  // ----- visits: where players come from (country, region, city from Cloudflare), on what device, from which site, in what language
  daySalt(day) {
    if (this.salt && this.salt.day === day) return this.salt.v;
    let cur = null; try { cur = JSON.parse(this.sql.exec("SELECT v FROM kv WHERE k = 'vsalt'").toArray()[0]?.v || 'null'); } catch (e) {}
    if (!cur || cur.day !== day) { cur = { day, v: b64u(crypto.getRandomValues(new Uint8Array(18))) }; this.sql.exec("INSERT OR REPLACE INTO kv(k, v) VALUES ('vsalt', ?)", JSON.stringify(cur)); } // yesterday's salt is gone for good
    this.salt = cur; return cur.v;
  }
  async visit(req) {
    let b; try { const raw = await req.text(); if (raw.length > 400) throw Error(); b = JSON.parse(raw); } catch (e) { return this.json({ err: 'invalid_argument' }, 400); }
    if (!b || typeof b !== 'object') return this.json({ err: 'invalid_argument' }, 400);
    let g = {}; try { g = JSON.parse(req.headers.get('x-geo') || '{}'); } catch (e) {}
    const txt = (v, n) => String(v || '').replace(/[\x00-\x1f\x7f<>]/g, '').trim().slice(0, n);
    const cc = /^[A-Z][A-Z0-9]$/.test(g.cc || '') ? g.cc : 'XX', rg = txt(g.rg, 40), ct = txt(g.ct, 40);
    const dev = ['phone', 'tablet', 'desktop'].includes(b.dev) ? b.dev : 'desktop';
    const ref = typeof b.ref === 'string' && /^[a-z0-9][a-z0-9.:_-]{0,59}$/.test(b.ref) ? b.ref : '';
    const lang = typeof b.lang === 'string' && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(b.lang) ? b.lang.toLowerCase() : '';
    const now = Date.now(), day = dayOf(now), ip = req.headers.get('CF-Connecting-IP') || 'local', ua = (req.headers.get('User-Agent') || '').slice(0, 300);
    const vkey = (await sha256(this.daySalt(day) + '|' + ip + '|' + ua)).slice(0, 22);
    const last = this.visitAt.get(vkey); if (last && now - last < 3000) return this.json({ ok: true }); // reloads in a row count once
    this.visitAt.delete(vkey); this.visitAt.set(vkey, now); if (this.visitAt.size > 5000) this.visitAt.delete(this.visitAt.keys().next().value);
    const u = await this.userOf(req), acct = u ? 1 : 0;
    this.sql.exec('INSERT INTO visits(day, vkey, cc, rg, ct, dev, ref, lang, acct, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1) ON CONFLICT(day, vkey) DO UPDATE SET n = n + 1, acct = MAX(acct, excluded.acct)', day, vkey, cc, rg, ct, dev, ref, lang, acct);
    if (u && cc !== 'XX') this.sql.exec('UPDATE users SET cc = ? WHERE id = ?', cc, u.id);
    return this.json({ ok: true });
  }

  adminStats() {
    const now = Date.now(), today = dayOf(now), days = []; for (let i = 29; i >= 0; i--) days.push(dayBack(today, i));
    const since = days[0], week = dayBack(today, 6), q = (sql, ...a) => this.sql.exec(sql, ...a).toArray();
    const users = q('SELECT id, name, created, seen, elo, games, wins, cc FROM users ORDER BY COALESCE(seen, created) DESC LIMIT 2000');
    const tot = {}, wk = {};
    for (const r of q('SELECT uid, kind, SUM(secs) AS s FROM play WHERE uid > 0 GROUP BY uid, kind')) (tot[r.uid] = tot[r.uid] || {})[r.kind] = r.s;
    for (const r of q('SELECT uid, SUM(secs) AS s FROM play WHERE uid > 0 AND day >= ? GROUP BY uid', week)) wk[r.uid] = r.s;
    const series = days.map(day => ({ day, signups: 0, active: 0, rated: 0, daily: 0, visits: 0, vguest: 0, acct: {}, anon: {} })), at = Object.fromEntries(days.map((d, i) => [d, series[i]]));
    for (const r of q('SELECT day, COUNT(*) AS n, SUM(acct = 0) AS g FROM visits WHERE day >= ? GROUP BY day', since)) if (at[r.day]) { at[r.day].visits = r.n; at[r.day].vguest = r.g; }
    const V = (col, extra = '') => q('SELECT ' + col + ', COUNT(*) AS v, SUM(acct) AS a FROM visits WHERE day >= ? ' + extra, since);
    const geo = { countries: V('cc', 'GROUP BY cc ORDER BY v DESC'), cities: V('cc, ct', "AND ct != '' GROUP BY cc, ct HAVING v >= 3 ORDER BY v DESC LIMIT 15"), // a town with one or two visitors could point to a person, so it waits for three
      regions: V('cc, rg', "AND rg != '' GROUP BY cc, rg ORDER BY v DESC LIMIT 15"), refs: V('ref', 'GROUP BY ref ORDER BY v DESC LIMIT 12'), devices: V('dev', 'GROUP BY dev ORDER BY v DESC'),
      langs: V("substr(lang, 1, 2) AS lang", 'GROUP BY substr(lang, 1, 2) ORDER BY v DESC LIMIT 10'), pages: q('SELECT SUM(n) AS n FROM visits WHERE day >= ?', since)[0].n || 0 };
    for (const u of users) { const d = at[dayOf(u.created)]; if (d) d.signups++; }
    for (const r of q('SELECT day, COUNT(DISTINCT uid) AS n FROM play WHERE uid > 0 AND day >= ? GROUP BY day', since)) if (at[r.day]) at[r.day].active = r.n;
    for (const r of q('SELECT day, kind, uid > 0 AS acct, SUM(secs) AS s FROM play WHERE day >= ? GROUP BY day, kind, acct', since)) if (at[r.day]) at[r.day][r.acct ? 'acct' : 'anon'][r.kind] = r.s;
    for (const r of q('SELECT at FROM rated WHERE at >= ?', now - 31 * DAY)) { const d = at[dayOf(r.at)]; if (d) d.rated++; }
    for (const r of q('SELECT day, COUNT(DISTINCT uid) AS n FROM (SELECT day, uid FROM daily UNION ALL SELECT day, uid FROM daily_hard) WHERE day >= ? GROUP BY day', since)) if (at[r.day]) at[r.day].daily = r.n; // the daily challenge: accounts that sent a score, either level
    const dt = q('SELECT COUNT(*) AS n, AVG(best) AS avg FROM daily WHERE day = ?', today)[0], dh = q('SELECT COUNT(*) AS n, AVG(best) AS avg FROM daily_hard WHERE day = ?', today)[0];
    const dAll = q('SELECT COUNT(DISTINCT uid) AS n FROM (SELECT uid FROM daily WHERE day = ? UNION ALL SELECT uid FROM daily_hard WHERE day = ?)', today, today)[0].n;
    const seenIn = n => users.filter(u => u.seen && now - u.seen < n * DAY).length, anon = {};
    for (const r of q('SELECT kind, SUM(secs) AS s FROM play WHERE uid = 0 GROUP BY kind')) anon[r.kind] = r.s;
    const st = {}; for (const r of q('SELECT st, COUNT(*) AS n FROM matches GROUP BY st')) st[r.st] = r.n;
    const socks = this.ctx.getWebSockets().map(w => this.att(w)), inMatch = new Set();
    for (const w of this.ctx.getWebSockets()) { const p = this.presOf(w), a = this.att(w); if (p.mid && a.authUid) inMatch.add(a.authUid); }
    return {
      now, today, kinds: PLAY_KINDS,
      kpi: {
        users: users.length, ranked: users.filter(u => u.games > 0).length, active1: seenIn(1), active7: seenIn(7), active30: seenIn(30),
        new7: users.filter(u => now - u.created < 7 * DAY).length, saves: q('SELECT COUNT(DISTINCT uid) AS n FROM saves')[0].n, ratedAll: q('SELECT COUNT(*) AS n FROM rated')[0].n,
        open: st.open || 0, live: st.play || 0, done7: st.done || 0, dailyToday: dAll, dailyNormal: dt.n, dailyAvg: dt.n ? Math.round(dt.avg) : null, dailyHard: dh.n, dailyHardAvg: dh.n ? Math.round(dh.avg) : null,
        visitsToday: q('SELECT COUNT(*) AS n FROM visits WHERE day = ?', today)[0].n, guestsToday: q('SELECT COUNT(*) AS n FROM visits WHERE day = ? AND acct = 0', today)[0].n,
        online: new Set(socks.map(a => a.authUid).filter(Boolean)).size, onlineAccounts: new Set(socks.map(a => a.acct && a.acct.id).filter(Boolean)).size, inMatch: inMatch.size,
      },
      series, anon, geo,
      users: users.map(u => ({ name: u.name, created: u.created, seen: u.seen, elo: u.elo, games: u.games, wins: u.wins, cc: u.cc || '', play: tot[u.id] || {}, week: wk[u.id] || 0 })),
      recent: q('SELECT r.at, r.win, r.rd, r.yd, x.name AS rn, y.name AS yn FROM rated r JOIN users x ON x.id = r.ru JOIN users y ON y.id = r.yu ORDER BY r.at DESC LIMIT 25'),
    };
  }

  // ----- Elo: a match is rated once both logged-in players have confirmed the same winner for it
  rateMatch(mid, ru, yu, win, edge = 0, info = {}) { // edge: Elo points red's team is worth over yellow's (eloEdge)
    let out = null;
    this.ctx.storage.transactionSync(() => {
      if (this.sql.exec('SELECT 1 FROM rated WHERE mid = ?', mid).toArray().length) return;
      const er = this.sql.exec('SELECT elo FROM users WHERE id = ?', ru).one().elo, ey = this.sql.exec('SELECT elo FROM users WHERE id = ?', yu).one().elo;
      const expR = 1 / (1 + Math.pow(10, (ey - er - edge) / 400)), rd = Math.round(ELO_K * ((win === 'r' ? 1 : 0) - expR)), yd = -rd;
      this.sql.exec('UPDATE users SET elo = elo + ?, games = games + 1, wins = wins + ? WHERE id = ?', rd, win === 'r' ? 1 : 0, ru);
      this.sql.exec('UPDATE users SET elo = elo + ?, games = games + 1, wins = wins + ? WHERE id = ?', yd, win === 'y' ? 1 : 0, yu);
      this.sql.exec('INSERT INTO rated(mid, ru, yu, win, rd, yd, at, rt, yt, ends, edge) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', mid, ru, yu, win, rd, yd, Date.now(), info.rt ?? null, info.yt ?? null, info.ends ?? null, edge);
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
    if (typeof raw !== 'string' || raw.length>MAX_BODY+2048) return;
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
    if(m.t!=='hello'&&(!a.authUid||a.uid!==a.authUid))return reply(null,'unauthenticated');
    const account=()=>a.acct?.th&&this.sql.exec('SELECT u.id,u.elo FROM users u JOIN sessions s ON s.uid=u.id WHERE s.th=? AND s.uid=? AND s.exp>?',a.acct.th,a.acct.id,Date.now()).toArray()[0]||null;
    switch (m.t) {
      case 'hello':
        a.uid = a.authUid || null; ws.serializeAttachment(a);
        if (a.uid) {const p=this.presOf(ws);this.bcast({t:'peer',peer:a.peer,by:a.uid,p:{nick:p.nick,pid:p.pid}},ws);}
        return;
      case 'pres': {
        const p = m.p;
        if (!p || typeof p !== 'object' || Array.isArray(p) || JSON.stringify(p).length > 4096) return;
        if(!a.authUid||a.uid!==a.authUid)return;
        if(p.mid){const body=typeof p.mid==='string'&&this.getBody(p.mid),d=body&&JSON.parse(body);
          if(!d||!side(d,a.uid)){delete p.mid;delete p.shot;delete p.osw;delete p.seq;delete p.emo;}
        }
        if(!p.mid){delete p.shot;delete p.osw;delete p.seq;delete p.emo;}
        if (a.acct) p.nick = a.acct.name; // a logged-in player always shows up under the account name
        this.pres.set(ws, p);
        const st = {}; for (const k of STABLE) if (p[k] !== undefined) st[k] = p[k];
        if (JSON.stringify(st) !== JSON.stringify(a.p) && JSON.stringify(st).length < 1200) { a.p = st; ws.serializeAttachment(a); }
        if(a.uid){
          for(const o of this.ctx.getWebSockets())if(o!==ws){
            const op=this.presOf(o),q=op.mid&&op.mid===p.mid?p:{nick:p.nick,pid:p.pid};
            this.send(o,{t:'peer',peer:a.peer,by:a.uid,p:q});
            if(p.mid&&op.mid===p.mid)this.send(ws,{t:'peer',peer:this.att(o).peer,by:this.att(o).uid,p:op});
          }
        }
        return;
      }
      case 'get':
        if (!okPath(m.path)) return reply(null, 'invalid_argument');
        { const body = this.visibleBody(idOf(m.path),a.uid,a.acct?.id); if (rid) this.send(ws, '{"t":"res","rid":' + rid + ',"v":' + (body || 'null') + '}'); }
        return;
      case 'set': {
        if(!a.authUid||a.uid!==a.authUid||!okPath(m.path)||!m.data||typeof m.data!=='object'||Array.isArray(m.data))return reply(null,'invalid_argument');
        const id=idOf(m.path),n=m.data,prev=this.getBody(id),old=prev&&JSON.parse(prev);
        if(JSON.stringify(n).length>MAX_BODY||!Number.isSafeInteger(n.seq)||typeof n.op!=='string'||!/^[a-zA-Z0-9-]{8,80}$/.test(n.op))return reply(null,'invalid_argument');
        if(old&&old.v!==2)return reply(null,'legacy_match');
        if(old&&old.op===n.op&&old.actor===a.uid&&old.seq===n.seq)return reply(true);
        const actor=account();
        const seat=s=>({uid:a.uid,pid:typeof s?.pid==='string'?s.pid.slice(0,48):'',nick:a.acct?.name||String(s?.nick||'Spiller').replace(/[<>&"']/g,'').trim().slice(0,18)||'Spiller',accountId:actor?.id??null,elo:actor?.elo??null,team:teamOf(s?.team)??null}); // the team the player chose; fixed once the match is made
        let d;
        if(!old){
          if(n.st!=='open'||n.seq!==0||n.g!==null||!config(n.cfg))return reply(null,'invalid_create');
          if(teamOf(n.host?.team)===undefined)return reply(null,'invalid_team');
          if(this.sql.exec('SELECT 1 FROM deleted_matches WHERE id = ?',id).toArray().length||this.sql.exec('SELECT 1 FROM rated WHERE mid = ?',id).toArray().length)return reply(null,'not_found');
          if(this.sql.exec('SELECT COUNT(*) AS n FROM matches').one().n>=MAX_MATCHES)return reply(null,'quota_exceeded');
          const cfg={ends:n.cfg.ends,form:n.cfg.form,adv:n.cfg.adv,rated:n.cfg.rated===true,private:n.cfg.private===true,queue:n.cfg.queue===true};
          if(cfg.rated&&!actor)return reply(null,'unauthenticated');
          if(cfg.queue){
            if(!cfg.rated||cfg.private||cfg.form!=='std'||cfg.ends!==4||!cfg.adv)return reply(null,'invalid_queue');
            const candidates=this.sql.exec("SELECT id,body FROM matches WHERE st='open' AND upd>? AND json_extract(body,'$.cfg.queue')=1 ORDER BY upd",Date.now()-3*HOUR).toArray().map(r=>({id:r.id,...JSON.parse(r.body)})).filter(d=>canJoin(d,a.uid,actor.id,actor.elo));
            candidates.sort((x,y)=>Math.abs(x.host.elo-actor.elo)-Math.abs(y.host.elo-actor.elo)||x.upd-y.upd);
            if(candidates.length)return reply({matchId:candidates[0].id});
          }
          if(cfg.private&&!/^[a-f0-9-]{36}$/.test(id))return reply(null,'invalid_invitation');
          d={v:2,st:'open',host:seat(n.host),guest:null,cfg,g:null,seq:0};
        }else{
          if(old.st!=='open'&&!side(old,a.uid))return reply(null,'permission_denied');
          if(n.seq!==old.seq+1)return reply(null,'conflict');
          if(old.st==='open'&&!canJoin(old,a.uid,actor?.id??null,actor?.elo??null))return reply(null,'cannot_join');
          if(old.st==='open'&&teamOf(n.guest?.team)===undefined)return reply(null,'invalid_team');
          const err=validate(old,n,a.uid);if(err)return reply(null,err);
          d={v:2,st:n.st,host:old.host,guest:old.st==='open'?seat(n.guest):old.guest,cfg:old.cfg,g:n.g,seq:n.seq,targetUid:old.targetUid||null,targetAccount:old.targetAccount||null};
          if(old.st==='open'){
            if(d.host.accountId!==null&&d.host.accountId===d.guest.accountId)return reply(null,'same_account');
            const r=d.host.nick,y=d.guest.nick===r?d.guest.nick+' 2':d.guest.nick;
            if(d.g.names.r!==r||d.g.names.y!==y)return reply(null,'invalid_names');
          }
        }
        d.upd=Date.now();d.op=n.op;d.actor=a.uid;
        const body=JSON.stringify(d),lite=JSON.stringify({...d,g:d.g?{sc:d.g.sc,sk:d.g.sk,skins:d.g.skins}:null});
        this.sql.exec('INSERT OR REPLACE INTO matches(id,upd,st,lite,body) VALUES (?,?,?,?,?)',id,d.upd,d.st,lite,body);
        this.prune();this.docChanged(id);return reply(true);
      }
      case 'del': {
        if(!a.authUid||a.uid!==a.authUid||!okPath(m.path))return reply(null,'invalid_argument');
        const id=idOf(m.path),body=this.getBody(id),d=body&&JSON.parse(body);
        if(!d)return reply(true);
        if(d.v!==2||!side(d,a.uid))return reply(null,'permission_denied');
        if(d.st==='play')return reply(null,'active_match');
        this.ctx.storage.transactionSync(()=>{
          this.sql.exec('INSERT OR REPLACE INTO deleted_matches(id,at) VALUES (?,?)',id,Date.now());
          this.sql.exec('DELETE FROM matches WHERE id = ?',id);
        });this.docChanged(id);return reply(true);
      }
      case 'chat_history':
      case 'chat_send': {
        if(!a.authUid||a.uid!==a.authUid||!okPath(m.path))return reply(null,'permission_denied');
        const mid=idOf(m.path),body=this.getBody(mid),d=body&&JSON.parse(body),s=d&&side(d,a.uid);
        if(!s||d.v!==2||!d.guest)return reply(null,'permission_denied');
        if(m.t==='chat_history')return reply(this.sql.exec('SELECT id,side,nick,msg,at FROM chat WHERE mid=? ORDER BY id DESC LIMIT 50',mid).toArray().reverse());
        const msg=typeof m.text==='string'?m.text.trim().replace(/[\x00-\x1f\x7f]/g,' ').slice(0,280):'';
        if(!msg)return reply(null,'invalid_argument');
        const now=Date.now(),recent=this.sql.exec('SELECT COUNT(*) AS n FROM chat WHERE mid=? AND side=? AND at>?',mid,s,now-10000).one().n;
        if(recent>=5)return reply(null,'slow_down');
        const nick=(s==='r'?d.host:d.guest).nick;
        const row=this.sql.exec('INSERT INTO chat(mid,side,nick,msg,at) VALUES (?,?,?,?,?) RETURNING id,side,nick,msg,at',mid,s,nick,msg,now).one();
        this.sql.exec('DELETE FROM chat WHERE mid=? AND id NOT IN (SELECT id FROM chat WHERE mid=? ORDER BY id DESC LIMIT 100)',mid,mid);
        for(const peer of this.ctx.getWebSockets())if(side(d,this.att(peer).uid))this.send(peer,{t:'chat',mid,row});
        return reply(row);
      }
      // ----- the lobby chat: everyone in the lobby can read it, only logged-in accounts can write, admins can remove a message.
      // It shares the chat table with the match chats under the id '#lobby', which no match id can have.
      case 'lchat_history':
        return reply(this.sql.exec("SELECT id,nick,msg,at FROM chat WHERE mid='#lobby' ORDER BY id DESC LIMIT 60").toArray().reverse());
      case 'lchat_send': {
        const actor=account();if(!actor)return reply(null,'unauthenticated');
        const msg=typeof m.text==='string'?m.text.replace(/[\x00-\x1f\x7f]/g,' ').replace(/\s+/g,' ').trim().slice(0,280):'';
        if(!msg)return reply(null,'invalid_argument');
        const now=Date.now(),me='u'+actor.id;
        if(this.sql.exec("SELECT COUNT(*) AS n FROM chat WHERE mid='#lobby' AND side=? AND at>?",me,now-20000).one().n>=5)return reply(null,'slow_down');
        const nick=this.sql.exec('SELECT name FROM users WHERE id=?',actor.id).one().name;
        const row=this.sql.exec("INSERT INTO chat(mid,side,nick,msg,at) VALUES ('#lobby',?,?,?,?) RETURNING id,nick,msg,at",me,nick,msg,now).one();
        this.sql.exec("DELETE FROM chat WHERE mid='#lobby' AND id NOT IN (SELECT id FROM chat WHERE mid='#lobby' ORDER BY id DESC LIMIT 200)");
        this.bcast({t:'lchat',row});return reply(row);
      }
      case 'lchat_del': {
        const actor=account(),u=actor&&this.sql.exec('SELECT nkey FROM users WHERE id=?',actor.id).one();
        if(!u||!this.isAdmin(u))return reply(null,'permission_denied');
        if(!Number.isInteger(m.id))return reply(null,'invalid_argument');
        this.sql.exec("DELETE FROM chat WHERE mid='#lobby' AND id=?",m.id);this.bcast({t:'lchat_del',id:m.id});return reply(true);
      }
      case 'challenge': {
        const actor=account(),name=typeof m.name==='string'?m.name.trim().slice(0,18):'';
        if(!actor)return reply(null,'unauthenticated');
        const team=teamOf(m.team);if(team===undefined)return reply(null,'invalid_team');
        const target=this.sql.exec('SELECT u.id,u.name FROM friends f JOIN users u ON u.id=f.friend WHERE f.uid=? AND u.nkey=?',actor.id,nameKey(name)).toArray()[0];
        if(!target)return reply(null,'not_found');
        const existing=this.sql.exec("SELECT id,body FROM matches WHERE st='open' AND json_extract(body,'$.host.uid')=? AND json_extract(body,'$.targetAccount')=? AND upd>? LIMIT 1",a.uid,target.id,Date.now()-3*HOUR).toArray()[0];
        if(existing)return reply({id:existing.id,host:true,st:'open'});
        if(this.sql.exec('SELECT COUNT(*) AS n FROM matches').one().n>=MAX_MATCHES)return reply(null,'quota_exceeded');
        const id=crypto.randomUUID(),d={v:2,st:'open',host:{uid:a.uid,pid:'',nick:a.acct.name,accountId:actor.id,elo:actor.elo,team},guest:null,targetAccount:target.id,cfg:{ends:4,form:'std',adv:true,rated:m.rated===true,private:true,queue:false},g:null,seq:0,upd:Date.now(),op:crypto.randomUUID(),actor:a.uid};
        const raw=JSON.stringify(d);this.sql.exec('INSERT INTO matches(id,upd,st,lite,body) VALUES (?,?,?,?,?)',id,d.upd,d.st,raw,raw);this.docChanged(id);
        for(const peer of this.ctx.getWebSockets())if(this.att(peer).acct?.id===target.id)this.send(peer,{t:'invite',id,nick:d.host.nick,kind:'challenge'});
        return reply({id,host:true,st:'open'});
      }
      case 'rematch': {
        if(!okPath(m.path))return reply(null,'invalid_argument');
        const mid=idOf(m.path),body=this.getBody(mid),old=body&&JSON.parse(body),s=old&&side(old,a.uid);
        if(!s||old.v!==2||old.st!=='done'||!old.guest)return reply(null,'permission_denied');
        const previous=this.sql.exec('SELECT newid FROM rematches WHERE oldid=?',mid).toArray()[0];
        if(previous){const b=this.getBody(previous.newid),d=b&&JSON.parse(b);if(d)return reply({id:previous.newid,host:d.host.uid===a.uid,st:d.st});this.sql.exec('DELETE FROM rematches WHERE oldid=?',mid);}
        if(this.sql.exec('SELECT COUNT(*) AS n FROM matches').one().n>=MAX_MATCHES)return reply(null,'quota_exceeded');
        const actor=account(),oldSeat=s==='r'?old.host:old.guest,opp=s==='r'?old.guest:old.host;
        if(old.cfg.rated&&(!actor||actor.id!==oldSeat.accountId))return reply(null,'unauthenticated');
        const id=crypto.randomUUID(),d={v:2,st:'open',host:{...oldSeat,accountId:actor?.id??null,elo:actor?.elo??null},guest:null,targetUid:opp.uid,cfg:{...old.cfg,private:true,queue:false},g:null,seq:0,upd:Date.now(),op:crypto.randomUUID(),actor:a.uid};
        const raw=JSON.stringify(d);
        this.ctx.storage.transactionSync(()=>{this.sql.exec('INSERT INTO matches(id,upd,st,lite,body) VALUES (?,?,?,?,?)',id,d.upd,d.st,raw,raw);this.sql.exec('INSERT INTO rematches(oldid,newid,at) VALUES (?,?,?)',mid,id,d.upd);});
        this.docChanged(id);
        for(const peer of this.ctx.getWebSockets())if(this.att(peer).uid===opp.uid)this.send(peer,{t:'invite',id,nick:d.host.nick,kind:'rematch'});
        return reply({id,host:true,st:'open'});
      }
      case 'acq': return reply(null,'unsupported');
      case 'result': { // a logged-in player confirms who won a finished online match
        if (!a.authUid || !a.acct?.th || !this.sql.exec('SELECT 1 FROM sessions WHERE th = ? AND uid = ? AND exp > ?',a.acct.th,a.acct.id,Date.now()).toArray().length) return reply(null, 'unauthenticated');
        if (!okPath(m.path) || (m.side !== 'r' && m.side !== 'y') || (m.win !== 'r' && m.win !== 'y')) return reply(null, 'invalid_argument');
        const mid = idOf(m.path), body = this.getBody(mid);
        if (!body) return reply(null, 'not_found');
        const d = JSON.parse(body), seat = m.side === 'r' ? d.host : d.guest;
        if (d.st !== 'done' || !d.g || !d.g.over) return reply(null, 'not_done');
        if (!d.cfg?.rated)return reply({unrated:true});
        if (d.v!==2 || !seat || !a.uid || seat.uid !== a.uid || seat.accountId!==a.acct.id) return reply(null, 'permission_denied'); // only the browser that played this side
        const win = winnerOf(d.g);
        if (!win || win !== m.win) return reply(null, 'mismatch'); // the player's own view and the server's copy must agree
        if (this.sql.exec('SELECT 1 FROM rated WHERE mid = ?', mid).toArray().length) return reply({ rated: true });
        this.sql.exec('INSERT OR REPLACE INTO reports(mid, side, uid, win, at) VALUES (?, ?, ?, ?, ?)', mid, m.side, a.acct.id, win, Date.now());
        const rs = this.sql.exec('SELECT side, uid, win FROM reports WHERE mid = ?', mid).toArray();
        const r = rs.find(x => x.side === 'r'), y = rs.find(x => x.side === 'y');
        if (!r || !y) return reply({ waiting: true });
        if (r.uid === y.uid || r.win !== y.win) return reply({ unrated: true }); // same account on both sides, or they disagree
        this.rateMatch(mid, r.uid, y.uid, r.win, eloEdge(d.host.team, d.guest.team, d.cfg.ends), { rt: teamThrow(d.host.team), yt: teamThrow(d.guest.team), ends: d.cfg.ends }); // a win with the stronger team counts for less
        return reply({ rated: true });
      }
      case 'sub': {
        if (!Number.isInteger(m.id) || a.subs.length >= 16) return;
        if (m.kind === 'doc' && okPath(m.path)) {
          const mid = idOf(m.path);
          a.subs = a.subs.filter(s => s.id !== m.id).concat([{ id: m.id, kind: 'doc', mid }]); ws.serializeAttachment(a);
          this.send(ws, '{"t":"snap","id":' + m.id + ',"v":' + this.visibleBody(mid,a.uid,a.acct?.id) + '}');
        } else if (m.kind === 'list' && m.path === 'matches') {
          const limit = Math.min(50, Math.max(1, m.limit | 0 || 40));
          a.subs = a.subs.filter(s => s.id !== m.id).concat([{ id: m.id, kind: 'list', limit }]); ws.serializeAttachment(a);
          this.send(ws, '{"t":"snap","id":' + m.id + ',"v":' + this.listJson(limit,a.uid,a.acct?.id) + '}');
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
