// Quote marks in exports.  Run: node tests/export-quotes.test.js
const assert = require('node:assert');
global.window = {};
require('../export.js');
const { convertQuotes, convertRuns } = window.DPExport;
const curly = s => convertQuotes(s, 'curly');
const cases = [
    [`"Test," she said. "More test."`, `“Test,” she said. “More test.”`],
    [`'Test,' she said. 'It's a test.'`, `‘Test,’ she said. ‘It’s a test.’`],
    [`"He said 'test' twice," she said.`, `“He said ‘test’ twice,” she said.`],
    [`"He said 'test'"`, `“He said ‘test’”`],
    [`"'Test,' he said."`, `“‘Test,’ he said.”`],
    [`"Test—"`, `“Test—”`], [`"Test—" she said`, `“Test—” she said`], [`"Test—", she said`, `“Test—”, she said`],
    [`"Test 'test—'"`, `“Test ‘test—’”`],
    [`test—"test"—test`, `test—“test”—test`],
    [`"—test"`, `“—test”`], [`"...test..."`, `“...test...”`], [`"…test…"`, `“…test…”`],
    [`("test")`, `(“test”)`], [`"Test?" "Test!"`, `“Test?” “Test!”`], [`"?"`, `“?”`],
    [`the testers' test, James's test`, `the testers’ test, James’s test`],
    [`don't we'd've o'clock`, `don’t we’d’ve o’clock`],
    [`get 'em, 'tis, 'twas, the '90s, rock 'n' roll`, `get ’em, ’tis, ’twas, the ’90s, rock ’n’ roll`],
    [`"'Tis a test"`, `“’Tis a test”`],
    [`"I left 'cause of it," he said.`, `“I left ’cause of it,” he said.`],
    [`'Is this a test?' he said.`, `‘Is this a test?’ he said.`],
    [`"Put 'is test down."`, `“Put ’is test down.”`],
    [`'Emma is a test,' he said.`, `‘Emma is a test,’ he said.`],
    [`'Test across paragraphs`, `‘Test across paragraphs`],
    [`He was 5'10" and "tall".`, `He was 5'10" and “tall”.`],
    [`born in "1990"`, `born in “1990”`],
    [`“Mixed test" and it's ‘fine’`, `“Mixed test” and it’s ‘fine’`],
    [`" test "`, `“ test ”`], [``, ``], [`No marks.`, `No marks.`]
];
let n = 0;
for (const [from, to] of cases) { assert.strictEqual(curly(from), to); assert.strictEqual(curly(to), to, 'converting twice changes nothing'); n += 2; }
assert.strictEqual(convertQuotes(`“It’s a ‘test’”`, 'straight'), `"It's a 'test'"`);
assert.strictEqual(convertQuotes(`“It's" mixed`, 'asWritten'), `“It's" mixed`);
assert.strictEqual(convertQuotes(`“It's" mixed`, undefined), `“It's" mixed`);
// Across formatting: "<i>Test</i>," and a line break
const runs = [{ text: '"' }, { text: 'Test', i: true }, { text: `," she said.` }, { br: true }, { text: `"It` }, { text: `'s`, b: true }, { text: ` 😀 test"` }];
const copy = JSON.stringify(runs), out = convertRuns(runs, 'curly');
assert.strictEqual(out.map(r => r.br ? '\n' : r.text).join('|'), `“|Test|,” she said.|\n|“It|’s| 😀 test”`);
assert.ok(out[1].i && out[5].b && out[3].br);
assert.strictEqual(JSON.stringify(runs), copy, 'input is not changed');
console.log(n + 7, 'checks passed');
