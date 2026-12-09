// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W4 (#90), round 3, frames 27 and 34: a sequence runs from its tab, on the fake Twist.
//
// The capture sequence gets a Monitor V_HIGH block, a 2 s wait, a question and a check. Run on the
// board (the fake board's power dialog): the block that runs is outlined, the live bar reads through
// the run's link ("from the run"), V_HIGH joins it for the run, outlined; the question is answered in
// the tab; the run passes, its record keeps the check (✓) and the live bar's values (live.csv); V_HIGH
// leaves the bar. Then the check is made to fail (10 V ± 0.1 V): the run says a criterion failed and
// the record shows ✗. The Lab's list names the sequence and opens it.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_RUN_PACE=5 \
//   run.sh <port> <setup copy> tools/storyboard-shots/sequence-w4-run-test.mjs <setup copy> <output folder>
// (the fake Twist only: never a real board)
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w4-run'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = { steps: [], failures: [] };
const fail = text => { results.failures.push(text); console.error('FAIL', text); return false; };
const check = (name, ok, detail) => { results.steps.push({ name, ok: !!ok }); if (!ok) fail(`${name}${detail ? `: ${detail}` : ''}`); return !!ok; };
const waitFor = async (what, test, ms = 15000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await test()) return true;
        await sleep(200);
    }
    return fail(`timed out: ${what}`);
};

process.on('unhandledRejection', async error => {
    console.error(error);
    try { await page.screenshot({ path: path.join(out, 'w4-error.png') }); } catch { /* the window is gone */ }
    process.exit(1);
});
const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const SEQ = '.ownstudio-sequence:not(.lm-mod-hidden)';

async function palette(text, then) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await page.keyboard.press('Escape');
        await page.click('#theia-main-content-panel', { position: { x: 400, y: 300 } }).catch(() => undefined);
        await page.keyboard.press('F1');
        await page.waitForSelector('.quick-input-widget', { state: 'visible', timeout: 10000 });
        await page.keyboard.type(text);
        await sleep(900);
        await page.keyboard.press('Enter');
        if (await then()) return;
        await sleep(800);
    }
    throw new Error(`"${text}" did not run from the command palette`);
}
const quietly = async (what, test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(200); } return false; };

const blockBox = (text, palette = false) => page.evaluate(([sel, text, palette]) => {
    const e = [...document.querySelectorAll(`${sel} [data-seq-text]`)]
        .find(e => !!e.closest('.blocklyFlyout') === palette && e.dataset.seqText === text && !e.closest('.blocklyDragging'));
    if (!e) return undefined;
    const r = e.querySelector(':scope>.blocklyPath').getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width, h: +e.dataset.drawnHeight };
}, [SEQ, text, palette]);

/** The palette scrolled until the block is in view: in a 720 px window its last blocks are below the fold. */
async function inView(paletteText) {
    for (let n = 0; n < 20; n++) {
        const s = await blockBox(paletteText, true);
        const f = await page.evaluate(sel => { const r = document.querySelector(`${sel} .blocklyFlyout`).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, SEQ);
        if (!s) return undefined;
        if (s.y >= f.y && s.y + s.h <= f.y + f.h - 4) return s;
        await page.mouse.move(f.x + f.w / 2, f.y + f.h / 2);
        await page.mouse.wheel(0, s.y > f.y ? 120 : -120);
        await sleep(250);
    }
    return blockBox(paletteText, true);
}

async function dropAfter(paletteText, targetText) {
    const s = await inView(paletteText);
    if (!s) throw new Error(`the palette has no "${paletteText}"`);
    const grab = { x: Math.min(30, s.w / 2), y: s.h / 2 };
    await page.mouse.move(s.x + grab.x, s.y + grab.y);
    await page.mouse.down();
    await page.mouse.move(s.x + grab.x + 10, s.y + grab.y + 10, { steps: 4 });
    await sleep(150);
    const t = await blockBox(targetText);
    if (!t) throw new Error(`the sequence has no "${targetText}"`);
    await page.mouse.move(t.x + grab.x, t.y + t.h + 4 + grab.y, { steps: 16 });
    await sleep(250);
    await page.mouse.up();
    await sleep(1200);
}

async function typeInto(blockText, chipText, value) {
    const box = await page.evaluate(([sel, blockText, chipText]) => {
        const block = [...document.querySelectorAll(`${sel} [data-seq-text]`)].find(e => !e.closest('.blocklyFlyout') && e.dataset.seqText === blockText);
        const chip = block && [...block.querySelectorAll('.ownstudio-chip')]
            .find(c => c.closest('[data-seq-text]') === block && c.textContent.replace(/ /g, ' ').trim() === chipText);
        if (!chip) return undefined;
        const r = chip.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    }, [SEQ, blockText, chipText]);
    if (!box) throw new Error(`no chip "${chipText}" on "${blockText}"`);
    await page.mouse.click(box.x, box.y);
    await page.waitForSelector('.blocklyHtmlInput', { timeout: 5000 });
    await page.keyboard.press('Control+A');
    await page.keyboard.type(value);
    await page.keyboard.press('Enter');
    await sleep(900);
}

const tab = () => page.evaluate(sel => {
    const w = document.querySelector(sel);
    return w && { running: w.dataset.running, run: w.querySelector('.ownstudio-sequence-run')?.innerText ?? '', tree: w.dataset.tree,
        ask: w.querySelector('[data-sequence-ask]')?.dataset.sequenceAsk, problems: JSON.parse(w.dataset.problems || '[]'),
        lit: [...w.querySelectorAll('.ownstudio-running[data-seq-text]')].map(e => e.dataset.seqText) };
}, SEQ);
const bar = () => page.evaluate(() => {
    const e = document.querySelector('.ownstudio-live-bar');
    return e && { status: e.querySelector('.ownstudio-live-status')?.textContent ?? '',
        cells: [...e.querySelectorAll('.ownstudio-live-cell')].map(c => ({ path: c.dataset.livePath, outlined: c.dataset.liveOutlined === 'true',
            forRun: c.dataset.liveForRun === 'true', text: c.textContent.trim() })) };
});

// ---- the Lab, its bench, a new sequence ----------------------------------------------------
await palette('OwnStudio: Open Lab', () => quietly('the Lab', async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === 'lab', 4000));
await sleep(1500);
const addBench = await page.$('[data-add-bench]');
if (addBench) { await addBench.scrollIntoViewIfNeeded(); await addBench.click(); await sleep(1500); }
await palette('New Sequence (Blocks)', () => quietly('the sequence', async () => !!await page.$(`${SEQ}.ownstudio-sequence-blocks`), 8000));
await sleep(1500);
// the side and bottom panels folded, as the round 2 test does, so the blocks have room
async function fold() {
    for (const [bar, id] of [['#theia-bottom-content-panel .lm-TabBar', 'theia-bottom-content-panel'],
        ['.lm-TabBar.theia-app-left', 'theia-left-content-panel'], ['.lm-TabBar.theia-app-right', 'theia-right-content-panel']]) {
        const open = await page.evaluate(id => { const e = document.getElementById(id); return !!e && e.offsetWidth > 0 && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); }, id);
        if (open) {
            await page.click(`${bar} .lm-TabBar-tab.lm-mod-current`).catch(() => undefined);
            await sleep(500);
        }
    }
    if (await page.evaluate(() => { const e = document.getElementById('theia-bottom-content-panel'); return !!e && e.offsetHeight > 0 && !e.classList.contains('lm-mod-hidden'); })) {
        await palette('Toggle Bottom Panel', async () => true);
        await sleep(800);
    }
}
await fold();
await sleep(1500);
await dropAfter('Monitor V_HIGH while it runs', 'Wait 80 ms');
await dropAfter('Wait 200 ms', 'Monitor V_HIGH while it runs');
await typeInto('Wait 200 ms', '200 ms', '2 s');
await dropAfter('Ask: "Probe on?"', 'Wait 2 s');
await dropAfter('Check V_LOW1 is 12 V ± 2 %', 'Set reference to 12 V');
let t = await tab();
check('the sequence to run', t.tree.includes(`    · Wait 80 ms
    · Monitor V_HIGH while it runs
    · Wait 2 s
    · Ask: "Probe on?"
    · Capture V_LOW1 I_LOW1 around the next step
    · Set reference to 12 V
    · Check V_LOW1 is 12 V ± 2 %`) && t.problems.length === 0, t.tree);
let b = await bar();
check('V_HIGH is not on the live bar before the run', !b.cells.some(c => c.path === 'Measurements/rVHigh_V'), JSON.stringify(b.cells));
const list = await page.$(`[data-procedure="ownstudio/procedures/capture.blockly"]`);
check('the Lab\'s list names the sequence', !!list && (await list.textContent()).includes('blocks'));
await page.screenshot({ path: path.join(out, 'w4-10-before-the-run.png') });

// ---- run on the (fake) board -----------------------------------------------------------------
async function runOnBoard() {
    await page.click(`${SEQ} .ownstudio-sequence-bar button:text-is("Run on the board")`);
    await page.waitForSelector('button:text-is("Switch on and run")', { timeout: 10000 });
    await page.click('button:text-is("Switch on and run")');     // the fake board's dialog
}
await runOnBoard();
await waitFor('the 2 s wait lit', async () => (await tab()).lit.includes('Wait 2 s'), 20000);
await waitFor('V_HIGH on the bar for the run', async () => (await bar()).cells.some(c => c.path === 'Measurements/rVHigh_V' && c.outlined), 8000);
t = await tab();
b = await bar();
check('the running block is outlined, and named in the tab', t.lit.length === 1 && /running/.test(t.run) && t.run.includes('Wait 2 s'), JSON.stringify(t));
const vhigh = b.cells.find(c => c.path === 'Measurements/rVHigh_V');
check('V_HIGH joins the bar for the run, outlined, without ×', vhigh?.outlined && vhigh.forRun, JSON.stringify(vhigh));
check('the bar reads through the run\'s link', /from the run/.test(b.status) && /29\.9/.test(vhigh?.text ?? ''), `${b.status} ${vhigh?.text}`);
const statusBar = await page.evaluate(() => document.querySelector('.ownstudio-board')?.textContent ?? '');
check('the status bar says a run holds the board, not a flash', /Running on the board/.test(statusBar), statusBar);
await page.screenshot({ path: path.join(out, 'w4-11-running.png') });

await waitFor('the question', async () => (await tab()).ask === 'Probe on?', 20000);
t = await tab();
check('the question is asked in the tab, its block lit', t.lit.includes('Ask: "Probe on?"'), JSON.stringify(t.lit));
await page.screenshot({ path: path.join(out, 'w4-12-asked.png') });
await page.click(`${SEQ} [data-sequence-ask] button:text-is("Yes")`);
await waitFor('the run done', async () => /passed|criterion failed|could not run/.test((await tab()).run), 30000);
t = await tab();
check('the run passed', /On the board: passed/.test(t.run), t.run);
check('nothing lit once done', t.lit.length === 0);
b = await bar();
check('V_HIGH leaves the bar with the run', !b.cells.some(c => c.path === 'Measurements/rVHigh_V'), JSON.stringify(b.cells));
const records = path.join(setup, 'ownstudio/records');
const newest = () => fs.readdirSync(records, { recursive: true }).filter(f => f.endsWith('record.json'))
    .map(f => path.join(records, f)).sort((x, y) => fs.statSync(y).mtimeMs - fs.statSync(x).mtimeMs)[0];
let record = JSON.parse(fs.readFileSync(newest(), 'utf8'));
const checkCase = record.cases.find(c => c.id === 'CHECK.1');
check('the record keeps the check, passed', checkCase?.passed === true && checkCase.title === 'V_LOW1 is 12 V ± 2 %', JSON.stringify(checkCase));
const live = fs.readFileSync(path.join(path.dirname(newest()), 'live.csv'), 'utf8').split('\n');
check('the record keeps the live bar\'s values', live[0].includes('V_HIGH_V') && live.length > 10, live[0]);
await page.click(`${SEQ} [data-sequence-result]`);
await waitFor('the check in the result', async () => (await page.evaluate(() => document.querySelector('[data-check-case="CHECK.1"]')?.innerText ?? '')).includes('V_LOW1 is 12 V ± 2 %'), 10000);
check('the result shows the check passed', /PASS/.test(await page.evaluate(() => document.querySelector('[data-check-case="CHECK.1"]')?.innerText ?? '')));
await page.screenshot({ path: path.join(out, 'w4-13-result.png') });

// ---- the check made to fail ------------------------------------------------------------------
await palette('OwnStudio: Open Lab', () => quietly('the Lab', async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === 'lab', 4000));
await page.click('[data-procedure="ownstudio/procedures/capture.blockly"]');
await page.waitForSelector(`${SEQ}.ownstudio-sequence-blocks`, { timeout: 10000 });
check('the Lab\'s list opens the sequence', true);
await fold();
await sleep(1500);
await typeInto('Check V_LOW1 is 12 V ± 2 %', '12 V', '10 V');
await typeInto('Check V_LOW1 is 10 V ± 2 %', '2 %', '0.1 V');
await runOnBoard();
await waitFor('the question again', async () => (await tab()).ask === 'Probe on?', 30000);
await page.click(`${SEQ} [data-sequence-ask] button:text-is("Yes")`);
await waitFor('the second run done', async () => /passed|criterion failed|could not run/.test((await tab()).run), 30000);
t = await tab();
check('the run says a criterion failed', /On the board: a criterion failed/.test(t.run), t.run);
record = JSON.parse(fs.readFileSync(newest(), 'utf8'));
check('the record shows the check failed', record.cases.find(c => c.id === 'CHECK.1')?.passed === false && record.verdict === 'FAIL', record.verdict);
await page.click(`${SEQ} [data-sequence-result]`);
await waitFor('the failed check in the result', async () => /FAIL/.test(await page.evaluate(() => document.querySelector('[data-check-case="CHECK.1"]')?.innerText ?? '')), 10000);
await page.$eval('[data-checks]', e => e.scrollIntoView({ block: 'center' }));
await page.screenshot({ path: path.join(out, 'w4-14-check-failed.png') });

results.pass = results.failures.length === 0;
console.log(JSON.stringify(results, null, 1));
await Promise.race([app.close(), sleep(3000)]);
process.exit(results.pass ? 0 : 1);
