#!/usr/bin/env node
// Keeps the game's English in step with its Danish.
//   node tools/i18n/i18n.mjs          check: every Danish text a player can see goes through _t() and has an English entry
//   node tools/i18n/i18n.mjs wrap     wrap new Danish texts in _t(), then list the ones that need an English entry
// Texts are found with a JavaScript parser (acorn), not by searching. The rules below decide what a player reads:
// names of people, clubs and brands, code keys, CSS and DOM ids are left alone. _t() splits markup off the same way
// at runtime (i18nWalk, read from index.html), so the keys listed here are exactly the ones the game looks up.
import * as acorn from 'acorn'; import * as walk from 'acorn-walk'; import fs from 'fs';
const FILE = new URL('../../public/index.html', import.meta.url);
const html0 = fs.readFileSync(FILE, 'utf8');
const i18nBlock = /<script id="i18n">([\s\S]*?)<\/script>/.exec(html0)[1];
const { i18nWalk } = new Function(/function i18nWalk[\s\S]*?\n}\n/.exec(i18nBlock)[0] + ';return{i18nWalk};')();
const EN = JSON.parse(/const EN_DICT=(\{[\s\S]*?\n\});/.exec(i18nBlock)[1]);
// Which string literals are text a player reads. Everything here is about context in the syntax tree, not guessing words.
const SKIPCALL = /^(\$|document\.getElementById|document\.querySelector(All)?|.*\.querySelector(All)?|.*\.closest|.*\.matches|.*\.classList\.(add|remove|toggle|contains|replace)|.*\.(set|get|remove|has)Attribute|.*\.(add|remove)EventListener|store\.(get|set)|localStorage\..*|sessionStorage\..*|document\.createElement|accApi|fetch|matchMedia|JSON\..*|.*\.toLocale\w*String|Intl\..*|.*\.(split|join|replace|replaceAll|padStart|padEnd|charCodeAt|codePointAt|lastIndexOf)|new (Event|CustomEvent|URL|URLSearchParams|WebSocket|Audio)|.*\.searchParams\.get|.*\.dispatchEvent|hashStr|mb32|.*\.doc|.*\.collection|.*\.setProperty|.*\.getPropertyValue|.*\.createLinearGradient|.*\.createRadialGradient|.*\.addColorStop|.*\.getContext|.*\.execCommand|.*\.postMessage|setRole|nameKey|.*\.send|console\.\w+|.*\.font)$/;
const STYLEPROP = new Set(['font','fillStyle','strokeStyle','textAlign','textBaseline','lineCap','lineJoin','globalCompositeOperation','className','id','type','cursor','display','href','src','rel','name','value','inputMode','autocomplete','role','background','color','width','height','transform','filter','direction','imageSmoothingQuality','binaryType','method','mode','kind','act','tab','menuScr','phase','team','turn','lang','dataset','key','code','search','hash','protocol','pathname']);
// declarations and object properties that hold names of people, clubs and brands, or codes: never translated
const KEEPDECL = new Set(['FIRSTS','LASTS','FRIENDS','ADS','FONTCSS','HOOK','CLUBS_REAL']);
const KEEPPROP = new Set(['id','skip','n','tag','check','kind','key','k','team','col','bg','fg','c','ink','font','icon','ico','url','href','cls','go','mode','act','tab','dir','side','pos','role','type','ev','sound','src','css','color','shape','code','iso','flag','city','town','club','abbr','x','ty','sp','cap','g','m','id2','slug']);
const LOWER_DA = new Set(['indefra','udefra','efter','kontakt','fejer','fart','korte','lange','god']);
const NEVER = /^(Space|Escape|Enter|Tab|Shift|Control|Alt|Meta|Backspace|Delete|Arrow\w+|Key\w|Digit\d|\w+Error|Promise|Date|Object|Array|String|Number|Boolean|Map|Set|Inter|Arial|Helvetica)$/;
// Danish words that appear on their own in sentence fragments (' scorer ', ' af 3', ', sten ')
const DAWORDS = new Set(['scorer','vinder','af','midten','kaster','fejer','sten','mod','vandt','med','ende','ender','sejre','kampe','kamp','kast','ramt','ude','rul','ind','ud','rammer','slowmotion','gebyr','niveau','koster','kvalifikationskamp','rangpoint','løn','perfekt','lidt','revanche','nu','og','til','efter','før','fejning','fart','korte','lange','god','indefra','udefra','kontakt','spiller','spillere','sæson','sæsoner','år','alt','i','stjerner','stilling','har','hammeren','forbi','point','dag','dage','placering','budget','ratede','tilbage','valgt','sejr','privat','forbundet','nr','over','under']);
function textParts(v) { const parts = []; i18nWalk(v, p => { const c = p.trim(); if (c) parts.push(c); return p; }); return parts; }
function coreHuman(t) {
  t = t.replace(/&[a-z]+;/g, ' ');
  if (!/[A-Za-zÆØÅæøåÉé]{2,}/.test(t)) return false;
  if (/="|^[\w-]+=|style=|class=/.test(t)) return false; // pieces of markup
  if (/[æøåÆØÅ]/.test(t)) return true;
  const words = t.toLowerCase().match(/[a-zæøåé]+/g) || [];
  if (words.every(w => DAWORDS.has(w)) && !(words.length === 1 && /^(i|over|under|nr)$/.test(words[0]))) return true;
  if (words.filter(w => w.length >= 2).length >= 2 && /\s/.test(t)) return true;
  const core = t.replace(/^[^A-Za-zÆØÅæøåÉé]+|[^A-Za-zÆØÅæøåÉé.!?:]+$/g, '');
  if (/^[A-ZÆØÅÉ][a-zæøåé]+(-[a-zæøåé]+)*[.!?:]?$/.test(core)) return true;
  if (/[.!?…:]$/.test(t) && /[a-z]{2,}/.test(t)) return true;
  return false;
}
function looksHuman(v) {
  if (NEVER.test(v)) return false;
  if (LOWER_DA.has(v)) return true;
  const whole = v.trim();
  if (/^(\d+(\.\d+)?(px|em|rem|%|s|ms|deg)\b|#[0-9a-f]{3,8}$|rgba?\(|hsla?\(|linear-gradient|url\(|https?:|data:|curl-|\/)/i.test(whole)) return false;
  if (v.indexOf('<') < 0 && v.indexOf('>') < 0 && (/\d+px|sans-serif|monospace|^\d{3}\s/.test(v) || /^[.#\[][\w-]/.test(whole) || /^[\w-]+:[^ ]/.test(whole) || !/\s/.test(whole) && /;[a-z-]+:/i.test(whole))) return false; // CSS, selectors, font specs, a piece of a style="" like '%;background:'
  return textParts(v).some(coreHuman);
}

function classify(html) {
  const blocks = []; const re = /<script>([\s\S]*?)<\/script>/g; let m; // plain <script> only: the i18n block has an id
  while ((m = re.exec(html))) blocks.push({ code: m[1], off: m.index + 8 });
  const items = [];
  for (const [bi, b] of blocks.entries()) {
    const src = b.code, ast = acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
    walk.ancestor(ast, { Literal(node, anc) {
      if (typeof node.value !== 'string') return;
      const par = anc[anc.length - 2], why = [];
      if (par.type === 'CallExpression' && par.callee.type === 'Identifier' && par.callee.name === '_t') why.push('wrapped');
      if (par.type === 'Property' && par.key === node && !par.computed) why.push('propkey');
      if (par.type === 'MemberExpression' && par.property === node) why.push('member');
      if (par.type === 'BinaryExpression' && par.operator === 'in') why.push('in');
      if ((par.type === 'CallExpression' || par.type === 'NewExpression') && par.arguments[0] === node) {
        const cal = (par.type === 'NewExpression' ? 'new ' : '') + src.slice(par.callee.start, par.callee.end);
        if (SKIPCALL.test(cal)) why.push('call:' + cal);
      }
      if ((par.type === 'CallExpression') && par.arguments.indexOf(node) > 0) { const cal = src.slice(par.callee.start, par.callee.end); if (/\.(setAttribute|replace|replaceAll|split|join|addEventListener|store\.set)$/.test(cal) && !/setAttribute$/.test(cal)) why.push('callarg:' + cal); }
      if (par.type === 'AssignmentExpression' && par.right === node && par.left.type === 'MemberExpression') { const p = par.left.property.name || par.left.property.value; if (STYLEPROP.has(p) || /^style\./.test(src.slice(par.left.object.start, par.left.object.end).split('.').pop())) why.push('assign:' + p); }
      // enclosing declaration and property
      let decl = null, prop = null;
      for (let i = anc.length - 2; i >= 0; i--) { const a = anc[i];
        if (!prop && a.type === 'Property' && a.value && a.value.start <= node.start && a.value.end >= node.end) prop = a.key.name || a.key.value;
        if (a.type === 'VariableDeclarator') { decl = a.id.name; break; } }
      if (decl && KEEPDECL.has(decl)) why.push('decl:' + decl);
      if (prop && KEEPPROP.has(prop) && !looksSentence(node.value)) why.push('prop:' + prop);
      const human = looksHuman(node.value);
      items.push({ bi, start: node.start, end: node.end, v: node.value, raw: node.raw, why, human, decl, prop, wrap: human && !why.length, ctx: src.slice(Math.max(0, node.start - 50), node.end + 30).replace(/\s+/g, ' ') });
    } });
  }
  return { blocks, items };
}

const looksSentence = v => /\s\S+\s/.test(v) && /[a-zæøå]/.test(v) && v.length > 25;
function keysOf(html, items) {
  const keys = new Map(); const add = (s, where) => { const k = s.trim(); if (k && /[A-Za-zÆØÅæøåÉé]/.test(k) && !keys.has(k)) keys.set(k, where); };
  for (const i of items.filter(i => i.why.includes('wrapped'))) i18nWalk(i.v, p => { add(p, i.ctx.slice(0, 100)); return p; });
  const body = html.replace(/<script[^>]*>[\s\S]*?<\/script>/g, '').replace(/<style>[\s\S]*?<\/style>/g, '').replace(/<head>[\s\S]*?<\/head>/, '');
  for (const p of body.split(/(<[^>]*>)/)) { if (p[0] === '<') { for (const a of p.matchAll(/\b(title|placeholder|aria-label|alt)="([^"]*)"/g)) add(a[2], 'HTML'); } else add(p.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'), 'HTML'); }
  return keys;
}
export function check(html = html0) {
  const { items } = classify(html);
  const unwrapped = items.filter(i => i.human && !i.why.length).map(i => ({ text: i.v, where: i.ctx.slice(0, 100) }));
  const missing = [...keysOf(html, items)].filter(([k]) => typeof EN[k] !== 'string').map(([k, where]) => ({ text: k, where }));
  return { unwrapped, missing };
}
function wrap() {
  const { blocks, items } = classify(html0); let out = html0, shift = 0;
  const edits = items.filter(i => i.human && !i.why.length).map(i => ({ pos: blocks[i.bi].off + i.start, end: blocks[i.bi].off + i.end })).sort((a, b) => a.pos - b.pos);
  for (const e of edits) { const sp = /[\w$]/.test(out[e.pos + shift - 1]) ? ' ' : ''; out = out.slice(0, e.pos + shift) + sp + '_t(' + out.slice(e.pos + shift, e.end + shift) + ')' + out.slice(e.end + shift); shift += 4 + sp.length; }
  fs.writeFileSync(FILE, out); return edits.length;
}
if (process.argv[1] && process.argv[1].endsWith('i18n.mjs')) {
  if (process.argv[2] === 'wrap') console.log('wrapped', wrap(), 'new texts');
  const { unwrapped, missing } = check(fs.readFileSync(FILE, 'utf8'));
  for (const u of unwrapped) console.log('NOT WRAPPED', JSON.stringify(u.text), '|', u.where);
  for (const m of missing) console.log('NO ENGLISH ', JSON.stringify(m.text), '|', m.where);
  console.log(unwrapped.length + missing.length ? `${unwrapped.length} texts not wrapped in _t(), ${missing.length} without English: add them to EN_DICT in public/index.html` : 'All Danish texts are wrapped and translated.');
  process.exitCode = unwrapped.length + missing.length ? 1 : 0;
}
