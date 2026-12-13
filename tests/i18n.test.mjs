import test from 'node:test'; import assert from 'node:assert/strict';
import { check } from '../tools/i18n/i18n.mjs';
// Every Danish text a player can see goes through _t() and has an English translation.
test('every player-facing text is wrapped and translated', () => {
  const { unwrapped, missing } = check();
  assert.deepEqual(unwrapped.map(u => u.text), [], 'texts not wrapped in _t(): run node tools/i18n/i18n.mjs wrap');
  assert.deepEqual(missing.map(m => m.text), [], 'texts without English: add them to EN_DICT in public/index.html');
});
