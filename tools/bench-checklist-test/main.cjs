// SPDX-License-Identifier: LGPL-2.1-only
// #55: the bench checklist (docs/bench-checklist.html) in a hidden Electron window, over 127.0.0.1 as
// try-ownstudio.sh serves it. From the repository root:
//   env -u ELECTRON_RUN_AS_NODE app/node_modules/electron/dist/electron --no-sandbox tools/bench-checklist-test/main.cjs
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const PAGE = path.join(__dirname, '../../docs/bench-checklist.html');
const NOTES = { '19 Nov': '/data/ownstudio/try/2026-11-19_114359/notes2.md', '10 Nov': '/data/ownstudio/try/2026-11-10_173533/notes.md' };
const OLD = JSON.stringify({ s0: { checks: { 0: true, 2: true }, verdict: 'missing', note: 'old remark' }, s3: { checks: { 1: true }, verdict: '', note: '' } });
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-checklist-'));
app.setPath('userData', path.join(dir, 'profile'));

async function main() {
    const server = http.createServer((_, res) => res.setHeader('content-type', 'text/html').end(fs.readFileSync(PAGE)));
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/bench-checklist.html`;
    const ses = session.fromPartition('bench');       // in memory, shared by the windows as by a browser's tabs
    const open = async query => {
        const win = new BrowserWindow({ show: false, webPreferences: { session: ses } });
        win.webContents.on('console-message', e => { if (e.level === 'error' && !/fonts\.g/.test(e.message)) { check(false, `console: ${e.message}`); } });
        await win.loadURL(base + query);
        return win;
    };
    const run = (win, js) => win.webContents.executeJavaScript(js, true);
    const reload = async win => { win.webContents.reload(); await new Promise(resolve => win.webContents.once('did-finish-load', resolve)); };
    const count = win => run(win, `document.getElementById('count').textContent`);
    const step = (win, i) => run(win, `document.querySelectorAll('#rail button')[${i}].click()`);
    const click = (win, sel) => run(win, `document.querySelector(${JSON.stringify(sel)}).click()`);
    const note = (win, t) => run(win, `(() => { const n = document.querySelector('[data-note]'); n.value = ${JSON.stringify(t)}; n.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    const saved = win => run(win, `document.querySelector('[data-note]').value`);
    const keys = win => run(win, `Object.keys(localStorage).sort().join()`);
    const notesOf = (win, sel) => new Promise(resolve => {
        ses.once('will-download', (_, item) => { const file = path.join(dir, item.getFilename()); item.setSavePath(file); item.once('done', () => resolve(fs.readFileSync(file, 'utf8'))); });
        click(win, sel);
    });

    // The old page's answers are in this browser.
    let win = await open('');
    await run(win, `localStorage.setItem('ownstudio-bench-checklist', ${JSON.stringify(OLD)}); localStorage.setItem('ownstudio-bench-checklist-step', 's3')`);
    await run(win, 'sessionStorage.clear()');
    win.destroy();
    win = await open('?session=2026-12-01_120000&commit=abc1234&trial=/data/ownstudio/try/2026-12-01_120000');
    check(/^0 \//.test(await count(win)), `with the old answers stored, the page opens empty (${await count(win)})`);
    check(await run(win, `document.querySelector('#rail [aria-current] .n').textContent`) === '0', 'on step 0, not the old page\'s step');
    check(await run(win, `document.getElementById('commit').value`) === 'abc1234', 'the commit comes from the address');
    check(await keys(win) === 'ownstudio-bench-checklist,ownstudio-bench-checklist-step', 'opening it stores nothing');

    await step(win, 4);
    await click(win, '#c-s4-0');
    await click(win, '#c-s4-2');
    await click(win, '[data-v="friction"]');
    await note(win, 'first session remark');
    await reload(win);
    check(/^2 \//.test(await count(win)) && await saved(win) === 'first session remark', 'ticks, verdict and notes survive a reload');
    check(await run(win, `document.querySelector('#rail [aria-current] .n').textContent`) === '4', 'so does the step');

    const md = await notesOf(win, '[data-download]');
    check(/^- Commit under test: abc1234$/m.test(md), 'the notes carry the commit');
    check(/^- Session started: \d{4}-\d\d-\d\dT/m.test(md), 'and the session\'s start');
    check(/^- Trial folder: \/data\/ownstudio\/try\/2026-12-01_120000$/m.test(md), 'and the trial folder');
    const headings = await run(win, 'STEPS.map(s => `## ${s.n}. ${s.title}`)');
    check(headings.length === 13 && headings.every(h => md.split('\n').some(l => l === h || l.startsWith(h + ' ('))), 'and every step');
    check(md.includes('## 4. Build and flash (friction)') && md.includes('first session remark') && md.match(/- \[x\]/g).length === 2, 'and the answers');

    await click(win, '#fresh');
    check(/^0 \//.test(await count(win)) && await saved(win) === '', 'New session empties the page');
    await click(win, '#c-s0-0');
    await reload(win);
    check(/^1 \//.test(await count(win)), 'a reload stays in the new session, though the trial\'s address named the first one');
    const rows = () => run(win, `(document.getElementById('earlier').click(), [...document.querySelectorAll('#list .row')].map(r => r.textContent.replace(/\\s+/g, ' ').trim()))`);
    const list = await rows();
    check(list.length === 2 && /abc1234 · 2 \//.test(list[0]) && /before 1 December 2026 · 3 \//.test(list[1]), `Earlier sessions lists both (${JSON.stringify(list)})`);
    await click(win, '[data-show="old"]');
    const old = await run(win, `document.getElementById('text').textContent`);
    check(old.includes('old remark') && old.includes('- [x] The Start page opens, not a mission or a file tree.') && old.includes('## 0. Before you start (missing)'), 'the old page\'s answers are readable, with its own check texts');
    check(!await run(win, `!!document.querySelector('[data-continue="old"]')`), 'but not continued, as the checks changed');
    const oldMd = await notesOf(win, '[data-get="old"]');
    check(oldMd === old || oldMd.includes('old remark'), 'and downloadable');
    await click(win, '[data-continue="2026-12-01_120000"]');
    check(/^2 \//.test(await count(win)) && await saved(win) === 'first session remark', 'Continue returns to the first session, whole');
    check(await run(win, `localStorage.getItem('ownstudio-bench-checklist')`) === OLD, 'the old page\'s answers are untouched');

    // A session answered on another version of the page.
    await run(win, `(() => { const k = 'ownstudio-bench-session:2026-12-01_120000'; const s = JSON.parse(localStorage.getItem(k)); s.steps[4].checks[0] = 'another text'; s.id = 'shape'; localStorage.setItem('ownstudio-bench-session:shape', JSON.stringify(s)); })()`);
    let other = await open('?session=shape&commit=def5678');
    check(/^0 \//.test(await count(other)), 'a session of another page version is not continued');
    await click(other, '#c-s0-1');
    await reload(other);
    check(/^1 \//.test(await count(other)), 'and the one started instead survives a reload');
    other.destroy();

    other = await open('');
    check(/^0 \//.test(await count(other)) && (await count(win)).startsWith('2 '), 'a new tab without a trial starts an empty session; the first tab keeps its own');
    await run(other, `(() => { const c = document.getElementById('commit'); c.value = 'typed99'; c.dispatchEvent(new Event('input')); })()`);
    check(/Commit under test: typed99/.test(await notesOf(other, '[data-download]')), 'without an address, the commit can be typed');

    // Exact words, wherever the trial notes are at hand.
    const said = await run(win, 'STEPS.flatMap(s => s.said)');
    for (const [source, file] of Object.entries(NOTES)) {
        if (!fs.existsSync(file)) { console.log(`     ${source}: ${file} is not on this computer, quotes not checked`); continue; }
        const text = fs.readFileSync(file, 'utf8');
        const inexact = said.filter(([s, t]) => s === source && !text.includes(t));
        check(!inexact.length, `every ${source} quote is in the notes, word for word (${said.filter(q => q[0] === source).length})${inexact.length ? JSON.stringify(inexact) : ''}`);
    }
    check(said.every(([s]) => NOTES[s]), '"What you told me" holds quotes of the trials only');
    const bench = await run(win, `STEPS.map(s => JSON.stringify(s)).join('\\n')`);
    check(!/33 Ω on LOW1|1 A limit|fake board/.test(bench), 'no step still describes the bench as 33 Ω or 1 A');
    const refs = new Set((bench.match(/\bF\d+/g) || []));
    console.log(`     fixes with a check: ${[...refs].sort((a, b) => a.slice(1) - b.slice(1)).join(' ')}`);
    if (process.env.BENCH_SHOT) { const w = await open('?session=shot&commit=abc1234&trial=/data/ownstudio/try/x#s5'); w.setSize(1280, 1500); await new Promise(r => setTimeout(r, 800)); fs.writeFileSync(process.env.BENCH_SHOT, (await w.webContents.capturePage()).toPNG()); }
    server.close();
}
app.on('window-all-closed', () => undefined);       // the test ends the app itself
app.whenReady().then(main).catch(e => { console.error(e); failures++; }).finally(() => app.exit(failures ? 1 : 0));
