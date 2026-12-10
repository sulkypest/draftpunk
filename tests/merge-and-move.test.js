'use strict';
// node --test tests/merge-and-move.test.js — moving your own text between
// chapters and merging chapters (Dec 2026): evidence.js moves and folds,
// chapter-merge.js mergedAway, and the server report (record-core.js).
const test = require('node:test');
const assert = require('node:assert');

function freshBrowser(storage, cloud) {
    global.localStorage = {
        getItem: k => (k in storage ? storage[k] : null),
        setItem: (k, v) => { storage[k] = String(v); },
        removeItem: k => { delete storage[k]; }
    };
    global.window = { addEventListener() {} };
    global.document = { addEventListener() {} };
    window.pushEvidenceToCloud = async (id, meta, device, counters) => {
        const docu = cloud[id] || (cloud[id] = { devices: {} });
        Object.assign(docu, meta);
        docu.devices = docu.devices || {};
        docu.devices[device] = JSON.parse(JSON.stringify(counters));
    };
    window.pullEvidenceChapter = async id => (cloud[id] ? JSON.parse(JSON.stringify(cloud[id])) : null);
    window.clearEvidenceChapter = async (id, meta) => { cloud[id] = { ...meta, devices: {} }; };
    delete require.cache[require.resolve('../evidence.js')];
    require('../evidence.js');
    return window.DPEvidence;
}
const editor = text => ({ textContent: text });
function type(E, ed, id, more) { ed.textContent += more; E.recordInput(id, 'p1', ed, 'insertText'); }
function paste(E, ed, id, text, source, move) { E.notePaste(id, text, source, move); ed.textContent += text; E.recordInput(id, 'p1', ed, 'insertText'); }
function cut(E, ed, id, n) { ed.textContent = ed.textContent.slice(0, -n); E.recordInput(id, 'p1', ed, 'deleteByCut'); }

test('moved text is not counted again as typed or pasted, and the cut is not a deletion', () => {
    const E = freshBrowser({ dpDeviceId: 'devA' }, {});
    const a = editor(''), b = editor('');
    E.attach('a', 'p1', a); E.attach('b', 'p1', b);
    type(E, a, 'a', 'x'.repeat(300));
    type(E, b, 'b', 'y'.repeat(500));
    cut(E, b, 'b', 100);
    assert.strictEqual(E.summarise('b').deleted, 100);
    paste(E, a, 'a', 'y'.repeat(100), 'moved', { from: 'b', cut: true, cutChars: 100, cutDay: E.dayKey() });
    const sa = E.summarise('a'), sb = E.summarise('b');
    assert.strictEqual(sa.typed, 300);
    assert.strictEqual(sa.pasted, 0);
    assert.strictEqual(sa.moved, 100);
    assert.strictEqual(sa.moves.length, 1);
    assert.strictEqual(sa.moves[0].from, 'b');
    assert.strictEqual(sb.deleted, 0, 'the cut became a move');
    assert.strictEqual(sb.typed, 500);
    assert.strictEqual(E.foldTargetFor('b', ['a']), 'a');
});

test('an outside paste is still a paste', () => {
    const E = freshBrowser({ dpDeviceId: 'devA' }, {});
    const a = editor('');
    E.attach('a', 'p1', a);
    paste(E, a, 'a', 'z'.repeat(80));
    assert.strictEqual(E.summarise('a').pasted, 80);
    assert.strictEqual(E.summarise('a').moved, 0);
});

test('merging: every device\'s figures and untracked text fold in, nothing counted twice', async () => {
    const storage = { dpDeviceId: 'devA' }, cloud = {};
    const E = freshBrowser(storage, cloud);
    const a = editor('old text here'), b = editor('earlier words');   // both had untracked text
    E.attach('a', 'p1', a); E.attach('b', 'p1', b);
    type(E, a, 'a', 'x'.repeat(200));
    type(E, b, 'b', 'y'.repeat(300));
    paste(E, b, 'b', 'p'.repeat(40));
    await E.pushAll('p1');
    // Another device wrote in b too
    cloud.b.devices.devB = { typed: 70, pasted: 0, dropped: 0, imported: 0, deleted: 0, pastes: [], earlierPastes: 0,
                             earlierPastedChars: 0, days: {}, lastMinute: 0 };
    const before = (E.summarise('a').typed + E.summarise('b').typed + 70);

    await E.foldInto('b', 'a', 'p1', a.textContent, { merged: true });
    const s = E.summarise('a');
    assert.strictEqual(s.typed, before);
    assert.strictEqual(s.pasted, 40);
    assert.strictEqual(s.pastes.length, 1);
    assert.strictEqual(s.foldedBaselineWords, 2, 'b\'s untracked words stay untracked');
    assert.ok(s.folded.includes('b'));
    assert.strictEqual(E.summarise('b'), null);
    assert.deepStrictEqual(cloud.b.devices, {}, 'b\'s cloud copy is emptied');
    assert.strictEqual(cloud.b.foldedInto, 'a');
    assert.strictEqual(cloud.b.chapterMerged, true);

    // a's record reaches the cloud with b's figures, once
    await E.pushAll('p1');
    const core = require('../firebase/functions/record-core.js');
    const { snapshot } = core.buildSnapshot({ title: 'T', chapters: [{ id: 'a', order: 0, title: 'One', content: '<p>words</p>' }],
        evidence: Object.entries(cloud).map(([id, d]) => ({ ...d, id })), now: Date.now() });
    assert.strictEqual(snapshot.totals.typed, before);
    assert.strictEqual(snapshot.totals.pasted, 40);
});

test('a folded chapter is skipped when records arrive from the cloud', async () => {
    const storage = { dpDeviceId: 'devC' }, cloud = {};
    const E = freshBrowser(storage, cloud);
    const b = editor('');
    E.attach('b', 'p1', b);
    type(E, b, 'b', 'q'.repeat(50));
    E.mergeFromCloud([{ id: 'b', projectId: 'p1', foldedInto: 'a', chapterMerged: true, foldedAt: Date.now(), devices: {} }]);
    assert.strictEqual(E.summarise('b'), null);
});

test('mergedAway: unchanged leftover copies go, a copy edited after the merge stays', () => {
    const { mergedAway } = require('../chapter-merge.js');
    const docs = [{ id: 'b', chapterMerged: true, foldedInto: 'a', foldedAt: 1000 },
                  { id: 'c', foldedInto: 'a', foldedAt: 1000 }];          // a delete-fold, not a merge
    assert.deepStrictEqual([...mergedAway([{ id: 'b', updatedAt: 900 }], [], docs)], ['b']);
    assert.deepStrictEqual([...mergedAway([{ id: 'b', updatedAt: 1500 }], [], docs)], []);
    assert.deepStrictEqual([...mergedAway([{ id: 'b', updatedAt: 900 }], [{ id: 'b', updatedAt: 1200 }], docs)], []);
    assert.deepStrictEqual([...mergedAway([{ id: 'c', updatedAt: 900 }], [], docs)], [], 'deleted chapters keep their usual behaviour');
});

test('server report: moves listed, flagged when the source isn\'t in the record', () => {
    const core = require('../firebase/functions/record-core.js');
    const dev = (o) => ({ typed: 0, pasted: 0, dropped: 0, imported: 0, deleted: 0, pastes: [], earlierPastes: 0, earlierPastedChars: 0, days: {}, ...o });
    const evidence = [
        { id: 'a', projectId: 'p1', startedAt: 1, baselineWords: 0, devices: { d: dev({ typed: 500, moved: 60,
            moves: [{ t: 5, c: 60, w: 10, from: 'b' }, { t: 6, c: 30, w: 5, from: 'gone' }, { t: 7, c: 20, w: 3, from: 'a' }, { t: 8, c: 9, w: 2, from: 'old' }], folded: ['old'] }) } },
        { id: 'b', projectId: 'p1', startedAt: 1, baselineWords: 0, devices: { d: dev({ typed: 400 }) } }
    ];
    const chapters = [{ id: 'a', order: 0, title: 'One', content: '<p>a</p>' }, { id: 'b', order: 1, title: 'Two', content: '<p>b</p>' }];
    const { snapshot } = core.buildSnapshot({ title: 'T', chapters, evidence, now: 10 });
    assert.strictEqual(snapshot.totals.typed, 900);
    assert.strictEqual(snapshot.totals.pasted, 0);
    assert.deepStrictEqual(snapshot.moves.map(m => m.from), ['chapter', 'outside', 'within', 'folded']);
    assert.strictEqual(snapshot.moves[0].fromTitle, 'Two');
    // Only chapter a in the record: the move from b is now from outside it
    const only = core.buildSnapshot({ title: 'T', chapters: [chapters[0]], evidence, now: 10 }).snapshot;
    assert.strictEqual(only.moves[0].from, 'outside');
});
