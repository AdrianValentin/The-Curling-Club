#!/usr/bin/env node
// From simulated ends to the Elo handicap between teams (ELO_PER_POINT in src/match-policy.mjs).
//   node tools/elo-teams/analyse.mjs        prints the end distributions, the win chances and the fitted table
// data/e_H_N.json holds ends where a team of throwing strength H had the hammer against one of strength N, played with
// the game's own shot choice and physics (simulate.mjs). A match is then worked out exactly, end by end: coin toss for
// the first hammer; the hammer team's result comes from its end distribution (scores: the hammer passes; steal or blank:
// it stays); extra ends while tied. The stronger team's chance to win becomes an Elo difference, 400·log10(p/(1−p)),
// and a line through the origin gives Elo points per point of throwing strength for each match length.
import fs from 'fs';
const DIR = new URL('./data/', import.meta.url);
export function load() {
  const D = new Map();
  for (const f of fs.readdirSync(DIR).filter(f => /^e_\d+_\d+\.json$/.test(f))) {
    const j = JSON.parse(fs.readFileSync(new URL(f, DIR))), n = Object.values(j.hist).reduce((a, b) => a + b, 0);
    D.set(j.H + ',' + j.N, Object.fromEntries(Object.entries(j.hist).map(([k, v]) => [+k, v / n])));
  }
  return D;
}
export function winChance(D, a, b, ends) { // team A (strength a) against team B (strength b)
  const P = { A: D.get(a + ',' + b), B: D.get(b + ',' + a) }; if (!P.A || !P.B) return null;
  let total = 0;
  for (const first of ['A', 'B']) {
    let st = new Map([['0,' + first, 1]]);
    for (let e = 0; e < ends + 12; e++) {
      if (e >= ends) { for (const [k, v] of st) { const d = +k.split(',')[0]; if (d !== 0) { if (d > 0) total += 0.5 * v; st.delete(k); } } if (!st.size) break; }
      const nx = new Map();
      for (const [k, pr] of st) { const [d, h] = [+k.split(',')[0], k.split(',')[1]];
        for (const [v, q] of Object.entries(P[h])) { const nd = d + (h === 'A' ? 1 : -1) * v, nh = v > 0 ? (h === 'A' ? 'B' : 'A') : h, key = nd + ',' + nh; nx.set(key, (nx.get(key) || 0) + pr * q); } }
      st = nx;
    }
    for (const [k, v] of st) { const d = +k.split(',')[0]; total += 0.5 * v * (d > 0 ? 1 : d === 0 ? 0.5 : 0); }
  }
  return total;
}
export const eloOf = p => 400 * Math.log10(p / (1 - p));
export function fit(D) {
  const out = {}, rows = [];
  for (const ends of [2, 4, 6, 8]) { let sxy = 0, sxx = 0;
    for (const k of D.keys()) { const [a, b] = k.split(',').map(Number); if (a <= b || !D.has(b + ',' + a)) continue;
      const p = winChance(D, a, b, ends), e = eloOf(p); rows.push({ a, b, ends, p, e }); sxy += (a - b) * e; sxx += (a - b) ** 2; }
    out[ends] = sxx ? Math.round(sxy / sxx) : null; }
  return { k: out, rows };
}
if (process.argv[1] && process.argv[1].endsWith('analyse.mjs')) {
  const D = load(), mean = p => Object.entries(p).reduce((a, [k, v]) => a + k * v, 0), steal = p => Object.entries(p).reduce((a, [k, v]) => a + (k < 0 ? v : 0), 0);
  console.log('hammer team, other team: mean points for the hammer team, steals');
  for (const k of [...D.keys()].sort()) console.log(`  ${k}: ${mean(D.get(k)).toFixed(2)}, ${Math.round(100 * steal(D.get(k)))} %`);
  for (const k of [...D.keys()]) { const [a, b] = k.split(',').map(Number); if (a === b) console.log(`symmetry ${a} vs ${b}, 4 ends (must be 0.5): ${winChance(D, a, b, 4).toFixed(3)}`); }
  const { k, rows } = fit(D);
  console.log('stronger vs weaker, ends: chance the stronger wins, as Elo, Elo per point');
  for (const r of rows) console.log(`  ${r.a} vs ${r.b}, ${r.ends} ends: ${r.p.toFixed(3)}  ${r.e >= 0 ? '+' : ''}${Math.round(r.e)}  ${Math.round(r.e / (r.a - r.b))}`);
  console.log('ELO_PER_POINT =', JSON.stringify(k));
  if (process.argv.includes('--ci')) { // how sure: redraw each end distribution from its own ends (bootstrap), refit, 400 times
    const raw = new Map(); for (const f of fs.readdirSync(DIR).filter(f => /^e_\d+_\d+\.json$/.test(f))) { const j = JSON.parse(fs.readFileSync(new URL(f, DIR))); raw.set(j.H + ',' + j.N, Object.entries(j.hist).flatMap(([v, n]) => Array(n).fill(+v))); }
    let a = 2463534242; const rnd = () => { a ^= a << 13; a >>>= 0; a ^= a >>> 17; a ^= a << 5; a >>>= 0; return a / 4294967296; };
    const ks = { 2: [], 4: [], 6: [], 8: [] };
    for (let it = 0; it < 400; it++) { const B = new Map();
      for (const [key, xs] of raw) { const h = {}; for (let i = 0; i < xs.length; i++) { const v = xs[Math.floor(rnd() * xs.length)]; h[v] = (h[v] || 0) + 1 / xs.length; } B.set(key, h); }
      const f = fit(B).k; for (const e in ks) ks[e].push(f[e]); }
    for (const e in ks) { const s = ks[e].sort((x, y) => x - y); console.log(`  ${e} ends: 90 % between ${s[20]} and ${s[379]}`); }
  }
}
