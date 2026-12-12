// The Curling Club on Cloudflare Workers.
// The Worker serves the game from public/ and sends /ws to one Durable Object ("main"),
// which keeps the online matches in its SQLite database and relays live play between players.
// The protocol is the same as the Node server's, so the game itself does not change.
import { DurableObject } from 'cloudflare:workers';

const MAX_CLIENTS = 300, MAX_MATCHES = 1500, MAX_BODY = 200000;
const HOUR = 3600e3, DAY = 24 * HOUR;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === '/ws') {
      if (req.headers.get('Upgrade') !== 'websocket') return new Response('Forventede en WebSocket', { status: 426 });
      return env.LOBBY.get(env.LOBBY.idFromName('main')).fetch(req);
    }
    if (url.pathname === '/health') return new Response('ok');
    return env.ASSETS.fetch(req);
  },
};

const okPath = p => typeof p === 'string' && /^matches\/[A-Za-z0-9_-]{4,48}$/.test(p);
const idOf = p => p.slice(8);
const STABLE = ['nick', 'pid', 'mid', 'seq', 'emo']; // presence fields worth keeping through hibernation (the moving stone is not)

export class Lobby extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS matches(
      id TEXT PRIMARY KEY, upd INTEGER NOT NULL, st TEXT, lite TEXT NOT NULL, body TEXT NOT NULL)`);
    this.pres = new Map();     // socket -> full presence, in memory only
    this.rate = new Map();     // socket -> token bucket
    this.leases = new Map();
    this.listTimer = null;
    this.lastPrune = 0;
    // keep-alive pings are answered without waking the object
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  async fetch() {
    if (this.ctx.getWebSockets().length >= MAX_CLIENTS) return new Response('Serveren er fuld', { status: 503 });
    const [client, server] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ peer: crypto.randomUUID().replace(/-/g, '').slice(0, 16), uid: null, p: {}, subs: [] });
    this.send(server, { t: 'peers', list: this.others(server) });
    return new Response(null, { status: 101, webSocket: client });
  }

  att(ws) { return ws.deserializeAttachment() || { peer: '?', uid: null, p: {}, subs: [] }; }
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
