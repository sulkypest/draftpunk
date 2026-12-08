'use strict';
// node --test tests/chapter-store.test.js — one device copy per project (chapter-store.js)
const test = require('node:test');
const assert = require('node:assert');
const { writeMain, readFor, allSetAside, PREFIX } = require('../chapter-store.js');

function storage(limitBytes) {
    const m = new Map();
    const size = () => [...m.values()].reduce((s, v) => s + v.length, 0);
    return {
        getItem: k => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => {
            const before = m.get(k);
            m.set(k, String(v));
            if (limitBytes && size() > limitBytes) { if (before === undefined) m.delete(k); else m.set(k, before); throw new Error('QuotaExceededError'); }
        },
        removeItem: k => m.delete(k),
        key: i => [...m.keys()][i],
        get length() { return m.size; },
        _m: m
    };
}
const wd = (pid, ...titles) => ({ projectId: pid, chapters: titles.map((t, i) => ({ id: pid + i, title: t, order: i, content: t })) });

test('same project: saved in place, nothing set aside', () => {
    const s = storage();
    writeMain(wd('A', 'one'), s);
    assert.ok(writeMain(wd('A', 'one', 'two'), s).ok);
    assert.strictEqual(JSON.parse(s.getItem('writingData')).chapters.length, 2);
    assert.strictEqual(allSetAside(s).length, 0);
});

test('another project: its chapters are set aside, not written over (the guest bug)', () => {
    const s = storage();
    writeMain(wd('A', 'a1', 'a2', 'a3', 'a4'), s);
    assert.ok(writeMain(wd('B', 'b1'), s).ok);
    assert.strictEqual(JSON.parse(s.getItem('writingData')).projectId, 'B');
    const a = readFor('A', s);
    assert.deepStrictEqual(a.chapters.map(c => c.title), ['a1', 'a2', 'a3', 'a4']);
});

test('switching back brings the project back and swaps the other one aside', () => {
    const s = storage();
    writeMain(wd('A', 'a1'), s);
    writeMain(wd('B', 'b1'), s);
    const a = readFor('A', s);
    assert.ok(writeMain(a, s).ok);
    assert.strictEqual(JSON.parse(s.getItem('writingData')).projectId, 'A');
    assert.strictEqual(s.getItem(PREFIX + 'A'), null);           // no stale duplicate
    assert.deepStrictEqual(readFor('B', s).chapters.map(c => c.title), ['b1']);
});

test('an empty copy of another project is simply replaced', () => {
    const s = storage();
    writeMain({ projectId: 'A', chapters: [] }, s);
    writeMain(wd('B', 'b1'), s);
    assert.strictEqual(allSetAside(s).length, 0);
});

test('unreadable device copy is kept aside, never dropped', () => {
    const s = storage();
    s.setItem('writingData', '{not json');
    assert.ok(writeMain(wd('B', 'b1'), s).ok);
    const kept = [...s._m.keys()].filter(k => k.startsWith(PREFIX + 'unreadable-'));
    assert.strictEqual(kept.length, 1);
    assert.strictEqual(s.getItem(kept[0]), '{not json');
});

test('storage full: the other project is left exactly as it was', () => {
    const s = storage(400);
    writeMain(wd('A', 'x'.repeat(150)), s);
    const before = s.getItem('writingData');
    const r = writeMain(wd('B', 'y'.repeat(150)), s);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(s.getItem('writingData'), before);
});

test('storage full: onFull is given the chance to free space, then it retries', () => {
    const s = storage(600);
    s.setItem('writingEvidence', 'z'.repeat(300));
    writeMain(wd('A', 'a'), s);
    let freed = false;
    const r = writeMain(wd('B', 'y'.repeat(200)), s, () => { freed = true; s.removeItem('writingEvidence'); });
    assert.ok(freed);
    assert.ok(r.ok);
    assert.strictEqual(readFor('A', s).chapters[0].title, 'a');
});
