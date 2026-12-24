'use strict';
// node --test tests/sprint-record.test.js: a Word Runner sprint's own moved
// text is counted once in the Writing Record (evidence.js recordSprint)
const test = require('node:test');
const assert = require('node:assert');

function fresh() {
    const s = { dpDeviceId: 'devA' };
    global.localStorage = { getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } };
    global.window = { addEventListener() {} };
    global.document = { addEventListener() {} };
    delete require.cache[require.resolve('../evidence.js')];
    require('../evidence.js');
    return window.DPEvidence;
}
const t = Date.now();

test('moved text is recorded as moved, not typed or pasted', () => {
    const E = fresh();
    E.recordSprint('c1', 'p1', '', { typed: 500, pasted: 0, deleted: 0, moved: 80, pastes: [],
        moves: [{ t, c: 80, w: 15 }], minutes: [Math.floor(t / 60000)], words: 100 }, true);
    const s = E.summarise('c1');
    assert.deepStrictEqual([s.typed, s.pasted, s.moved, s.moves.length, s.moves[0].from], [500, 0, 80, 1, 'c1']);
});

test('a sprint queued by the previous version (no moved figures) still records', () => {
    const E = fresh();
    E.recordSprint('c1', 'p1', 'earlier text', { typed: 300, pasted: 20, deleted: 5, pastes: [{ t, c: 20, w: 4 }], minutes: [], words: 60 }, false);
    const s = E.summarise('c1');
    assert.deepStrictEqual([s.typed, s.pasted, s.deleted, s.moved, s.moves.length, s.baselineChars], [300, 20, 5, 0, 0, 12]);
});
