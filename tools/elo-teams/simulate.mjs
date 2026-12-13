#!/usr/bin/env node
// Simulates ends for the Elo handicap between teams, with the game's own shot choice (bestShotAsync), physics (play)
// and rules (applyRules), and the throw spread human throws get from their players (throwNoise). No sweeping.
//   node tools/elo-teams/simulate.mjs H N [ends=120]   writes data/e_H_N.json: H has the hammer, N does not
// Needs Playwright and a Chrome (CHROME=/path/to/chrome, default /usr/bin/google-chrome). An end takes 2–5 s.
// Then: node tools/elo-teams/analyse.mjs, and copy its ELO_PER_POINT into src/match-policy.mjs and public/index.html.
import fs from 'fs';
const [H, N, ENDS = 120] = process.argv.slice(2).map(Number);
if (!(H >= 1 && H <= 10 && N >= 1 && N <= 10)) { console.error('usage: simulate.mjs H N [ends]'); process.exit(2); }
const { chromium } = await import('playwright').catch(() => import('playwright-core'));
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome' });
const page = await b.newPage();
await page.goto(new URL('../../public/index.html', import.meta.url).href);
await page.waitForFunction(() => typeof bestShotAsync === 'function' && typeof play === 'function');
const hist = await page.evaluate(async ({ H, N, ENDS }) => {
  // the same spread as throwNoise gives a player with draw/takeout l
  const spread = (l, hit) => hit ? { sv: 0.038 - 0.0033 * l, st: 0.011 - 0.0009 * l } : { sv: 0.034 - 0.003 * l, st: 0.012 - 0.001 * l };
  const L = { r: H, y: N }, hist = {};
  for (let e = 0; e < ENDS; e++) {
    let st = [];
    for (let i = 0; i < 16; i++) {
      const team = i % 2 === 0 ? 'y' : 'r', sk = { draw: spread(L[team], 0), hit: spread(L[team], 1), pick: 1 };
      const best = await bestShotAsync(st, team, { throwIdx: i, hammer: 'r', diff: 0, lastEnd: false }, sk);
      const r = play(st, team, noisy(best, best.kind === 'hit' ? sk.hit : sk.draw)); st = applyRules(st, r.st, team, i).st;
    }
    const s = score(st), v = !s.team ? 0 : s.team === 'r' ? s.n : -s.n; hist[v] = (hist[v] || 0) + 1;
  }
  return hist;
}, { H, N, ENDS });
fs.writeFileSync(new URL(`./data/e_${H}_${N}.json`, import.meta.url), JSON.stringify({ H, N, ends: ENDS, hist }) + '\n');
console.log(`data/e_${H}_${N}.json`, JSON.stringify(hist)); await b.close();
