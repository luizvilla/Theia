// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W2 (#88), frames 32-34: the live bar, on the fake Twist.
//
// Done when: a value added adds its probe and removing either removes both; the bar stays over
// every procedure and in every workbench (open in the Lab, hidden elsewhere unless a run is
// on); a value the firmware does not publish says why; it survives a reload.
//
// The setup copy is prepared by the caller with one Monitor probe the fake Twist does not
// publish (Measurements/rNope_V), committed. The test adds V_HIGH, V_LOW1 and I_LOW1 with "+",
// checks the setup file after each change, removes one, folds and unfolds, switches
// workbenches, opens and closes a procedure, then reloads the window. Off the happy path: the
// same value offered twice, everything removed, values read while the bar is folded.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_RUN_PACE=300 \
//   run.sh <port> <setup copy> tools/storyboard-shots/live-bar-test.mjs <setup copy> <output folder>
// (the fake Twist only; the pace makes its capture last long enough to switch workbenches during it)
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w2'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const failures = [];
const fail = text => { failures.push(text); console.error('FAIL', text); };
const check = (ok, text) => { if (!ok) fail(text); return ok; };

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);

const shoot = async name => page.screenshot({ path: path.join(out, `${name}.png`) });
const bar = () => page.evaluate(() => {
    const e = document.querySelector('.ownstudio-live-bar');
    if (!e) return undefined;
    const r = e.getBoundingClientRect();
    const cells = [...e.querySelectorAll('.ownstudio-live-cell, .ownstudio-live-pair')].map(c => ({
        path: c.dataset.livePath, text: c.textContent.trim(), missing: c.dataset.liveMissing === 'true',
        spark: c.querySelector('polyline')?.getAttribute('points')?.split(' ').length ?? 0,
    }));
    return { mode: e.dataset.mode, visible: !e.classList.contains('lm-mod-hidden') && r.height > 0, height: Math.round(r.height),
        top: Math.round(r.top), status: e.querySelector('.ownstudio-live-status')?.textContent.trim(),
        empty: !!e.querySelector('[data-live-empty]'), cells };
});
const probesOnDisk = () => {
    const text = fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8');
    return [...text.matchAll(/object: (\S+)/g)].map(m => m[1]);
};
const waitFor = async (what, test, ms = 8000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
        if (await test()) return true;
        await sleep(200);
    }
    return fail(`timed out: ${what}`) && false;
};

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
const workbench = async name => palette(`OwnStudio: Open ${name}`,
    () => waitFor(`the ${name} workbench`, async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === name.toLowerCase(), 4000));

/** "+", then the value by its label in the quick pick. Returns the items offered. */
async function add(label) {
    await page.click('[data-live-add]');
    await page.waitForSelector('.quick-input-widget .monaco-list-row', { state: 'visible', timeout: 10000 });
    const offered = await page.$$eval('.quick-input-widget .monaco-list-row', rows => rows.map(r => r.textContent.replace(/\s+/g, ' ').trim()));
    await page.keyboard.type(label);
    await sleep(500);
    await page.keyboard.press('Enter');
    return offered;
}

// 1. The Lab: the bar above the centre, with the seeded value the firmware does not publish.
await workbench('Lab');
await waitFor('the live bar in the Lab', async () => (await bar())?.visible);
await waitFor('the unpublished value says why', async () => (await bar()).cells.some(c => c.missing));
let b = await bar();
check(b.mode === 'open' && b.height >= 60, `the bar in the Lab: ${JSON.stringify(b)}`);
const nope = b.cells.find(c => c.path === 'Measurements/rNope_V');
check(nope?.missing && /rNope_V is not published by this firmware/.test(nope.text), `the unpublished value: ${JSON.stringify(nope)}`);
check(!/\d/.test((nope?.text ?? '').replace('NOPE', '').replace(/rNope_V/, '')), 'the unpublished value shows no number');
await shoot('w2-01-lab-seeded');

// 1b. Frame 33 and the note on Q288 during W2: hollow tags beside the board's ports; one dragged to the bar fills.
const tags = () => page.$$eval('[data-probe-tag]', es => es.map(e => ({ path: e.dataset.probeTag, filled: e.dataset.filled === 'true', text: e.textContent })));
await waitFor('the port tags on the canvas', async () => (await tags()).length === 6);
check(JSON.stringify((await tags()).map(t => t.text)) === JSON.stringify(['V_HIGH', 'I_HIGH', 'V_LOW1', 'I_LOW1', 'V_LOW2', 'I_LOW2']), `the tags: ${JSON.stringify(await tags())}`);
check((await tags()).every(t => !t.filled), 'a tag filled before anything is on the bar');
{
    const from = await page.$eval('[data-probe-tag="Measurements/rIHigh_A"]', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
    const to = await page.$eval('.ownstudio-live-cells', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width * 0.6, y: r.y + r.height / 2 }; });
    // As real-drag-test.mjs: Chromium's own drag pipeline, the drag intercepted over CDP (on a virtual display the
    // native drag never drops for synthetic mouse events), then dragenter, dragover and drop delivered at the bar.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.setInterceptDrags', { enabled: true });
    const intercepted = new Promise(r => cdp.once('Input.dragIntercepted', p => r(p.data)));
    await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: from.x, y: from.y, button: 'left', clickCount: 1 });
    for (let i = 1; i <= 10; i++) {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons: 1,
            x: from.x + (to.x - from.x) * i / 10, y: from.y + (to.y - from.y) * i / 10 });
    }
    const data = await Promise.race([intercepted, sleep(3000).then(() => null)]);
    check(!!data, 'dragging a hollow tag starts a drag');
    if (data) {
        for (const type of ['dragEnter', 'dragOver']) {
            await cdp.send('Input.dispatchDragEvent', { type, x: to.x, y: to.y, data });
        }
        await sleep(300);
        check(!!(await page.$('[data-live-drop]')), 'while a tag is dragged the bar shows where it goes');
        await shoot('w2-08-tag-held-over-bar');
        await cdp.send('Input.dispatchDragEvent', { type: 'drop', x: to.x, y: to.y, data });
    }
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: to.x, y: to.y, button: 'left' });
    await cdp.send('Input.setInterceptDrags', { enabled: false });
    await cdp.detach();
}
await waitFor('I_HIGH on the bar after the drop', async () => (await bar()).cells.some(c => c.path === 'Measurements/rIHigh_A'));
await waitFor('I_HIGH in the setup file', async () => probesOnDisk().includes('Measurements/rIHigh_A'));
await waitFor('the I_HIGH tag filled', async () => (await tags()).find(t => t.path === 'Measurements/rIHigh_A')?.filled);
check(!(await page.$('[data-live-drop]')), 'the drop place stays after the drop');

// 2. "+" three times; each value is a probe in the setup file.
for (const label of ['V_HIGH', 'V_LOW1', 'I_LOW1']) {
    const offered = await add(label);
    check(offered.length >= 11, `"+" offers what the firmware publishes (${offered.length} values)`);
    await waitFor(`${label} on the bar`, async () => (await bar()).cells.some(c => c.text.startsWith(label)));
}
await waitFor('the probes in the setup file', async () => probesOnDisk().length === 5);
check(JSON.stringify(probesOnDisk()) === JSON.stringify(['Measurements/rNope_V', 'Measurements/rIHigh_A', 'Measurements/rVHigh_V', 'Measurements/rV1Low_V', 'Measurements/rI1Low_A']),
    `probes on disk: ${probesOnDisk()}`);
await sleep(3000);     // 3 s of values: the sparklines fill
b = await bar();
const high = b.cells.find(c => c.path === 'Measurements/rVHigh_V');
check(/V_HIGH\s*29\.\d+ V/.test(high?.text ?? ''), `V_HIGH reads 29.9 V: ${high?.text}`);
check(high?.spark >= 20, `V_HIGH has its last seconds drawn (${high?.spark} points)`);
check(/live\s*10 Hz/.test(b.status ?? ''), `the status: ${b.status}`);
await shoot('w2-02-three-values');

// Off the path: a value already on the bar is offered last, marked, and choosing it adds nothing.
const offered = await add('V_HIGH');
check(offered.some(o => /V_HIGH.*Already on the live bar/.test(o)), `V_HIGH marked as already there: ${offered.filter(o => o.includes('V_HIGH'))}`);
await sleep(800);
check((await bar()).cells.filter(c => c.path === 'Measurements/rVHigh_V').length === 1, 'V_HIGH twice on the bar');
check(probesOnDisk().length === 5, `a second V_HIGH probe on disk: ${probesOnDisk()}`);

// 3. Removing a value removes its probe.
await page.hover('[data-live-path="Measurements/rV1Low_V"]');
await page.click('[data-live-remove="Measurements/rV1Low_V"]');
await waitFor('V_LOW1 gone from the bar', async () => !(await bar()).cells.some(c => c.path === 'Measurements/rV1Low_V'));
await waitFor('V_LOW1 gone from the setup file', async () => !probesOnDisk().includes('Measurements/rV1Low_V'));

// 3b. A filled tag selected on the canvas, then Delete: gone from the canvas, the bar and the file; its tag hollow again.
const partsBefore = await page.evaluate(() => document.querySelectorAll('.react-flow__node').length);
await page.click('[data-probe-tag="Measurements/rIHigh_A"]');
await waitFor('the I_HIGH tag selected', async () => !!(await page.$('.ownstudio-probe-selected[data-probe-tag="Measurements/rIHigh_A"]')));
await shoot('w2-09-tag-selected');
await page.keyboard.press('Delete');
await waitFor('I_HIGH gone from the bar', async () => !(await bar()).cells.some(c => c.path === 'Measurements/rIHigh_A'));
await waitFor('I_HIGH gone from the setup file', async () => !probesOnDisk().includes('Measurements/rIHigh_A'));
check((await tags()).find(t => t.path === 'Measurements/rIHigh_A')?.filled === false, 'the I_HIGH tag hollow again');
check(await page.evaluate(() => document.querySelectorAll('.react-flow__node').length) === partsBefore, 'Delete took a part with the tag');

// 3c. Frame 33: a value clicked on the bar opens in the Inspector; "Shown as" changes how the bar draws it, saved with its probe.
const inspector = () => page.evaluate(() => [...document.querySelectorAll('.ownstudio-field')].filter(f => f.offsetParent)
    .map(f => `${f.querySelector('span')?.textContent}=${f.querySelector('select')?.value ?? f.querySelector('b')?.textContent}`));
const showsOnDisk = () => [...fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8').matchAll(/show: (\S+)/g)].map(m => m[1]);
async function showAs(p, label, show) {
    await page.click(`.ownstudio-live-cell[data-live-path="${p}"] .ownstudio-live-value, .ownstudio-live-cell[data-live-path="${p}"] .ownstudio-live-state`);
    await waitFor(`the Inspector on ${p}`, async () => (await inspector()).includes(`Data object=${p}`));
    await page.selectOption('select[data-edit="show"]', label);
    await waitFor(`${p} shown as ${show}`, async () => !!(await page.$(`.ownstudio-live-cell[data-live-path="${p}"][data-live-show="${show}"]`)), 4000);
}
await page.click('.ownstudio-live-cell[data-live-path="Measurements/rVHigh_V"] .ownstudio-live-value');
await waitFor('the Inspector on V_HIGH', async () => (await inspector()).includes('Data object=Measurements/rVHigh_V'));
{
    const rows = await inspector();
    check(rows.includes('Read every=100 ms') && rows.includes('Shown as=number + last 10 s') && rows.some(r => r.startsWith('Limit line=')),
        `the Inspector rows: ${rows}`);
}
await showAs('Measurements/rVHigh_V', 'gauge', 'gauge');
check(!!(await page.$('[data-live-path="Measurements/rVHigh_V"] .ownstudio-live-gauge, [data-live-path="Measurements/rVHigh_V"] .ownstudio-live-gauge-none')), 'V_HIGH drawn as a gauge');
await showAs('Measurements/rI1Low_A', 'larger plot', 'plot');
check(!!(await page.$('[data-live-path="Measurements/rI1Low_A"] .ownstudio-live-plotline')), 'I_LOW1 drawn as a larger plot');
await sleep(400);
await shoot('w2-10-gauge-and-plot');
await showAs('Measurements/rVHigh_V', 'state', 'state');
await waitFor('the modes in the setup file', async () => JSON.stringify(showsOnDisk()) === JSON.stringify(['state', 'plot']));
await shoot('w2-11-state-and-plot');

// 3d. Frame 32's ●: the bar's values to a CSV in the setup's records, through the fold, until ■.
const recordsDir = path.join(setup, 'ownstudio/records');
const liveFiles = () => fs.existsSync(recordsDir) ? fs.readdirSync(recordsDir).filter(f => /^live-.*\.csv$/.test(f)) : [];
check(liveFiles().length === 0, `a recording before ●: ${liveFiles()}`);
await page.click('[data-live-record="off"]');
await waitFor('recording', async () => !!(await page.$('[data-live-record="on"]')) && !!(await page.$('[data-live-rec]')));
const recordStart = Date.now();
await sleep(2500);
await shoot('w2-12-recording');

// 4. Fold: one line, the values still read; unfold.
await page.click('[data-live-fold]');
await waitFor('folded', async () => (await bar()).mode === 'folded');
b = await bar();
check(b.height <= 32 && b.cells.some(c => /V_HIGH 29\.\d+ V/.test(c.text)), `folded: ${JSON.stringify(b)}`);
check(!!(await page.$('[data-live-record="on"]')) && !!(await page.$('[data-live-rec]')), 'the folded bar shows the recording and its ■');
await shoot('w2-03-folded');
await page.click('[data-live-unfold]');
await waitFor('open again', async () => (await bar()).mode === 'open');
await page.click('[data-live-record="on"]');
const recordSeconds = (Date.now() - recordStart) / 1000;
await waitFor('stopped', async () => !!(await page.$('[data-live-record="off"]')) && !(await page.$('[data-live-rec]')));
await waitFor('the notice of the recording', async () => /Live bar recorded: \d+ rows in ownstudio\/records\/live-/.test(
    await page.evaluate(() => document.querySelector('.theia-notification-list')?.textContent ?? '')));
{
    check(liveFiles().length === 1, `recordings: ${liveFiles()}`);
    const rows = fs.readFileSync(path.join(recordsDir, liveFiles()[0] ?? 'none'), 'utf8').trim().split('\n');
    check(rows[0] === 'time_s,NOPE_V,V_HIGH_V,I_LOW1_A', `the CSV header: ${rows[0]}`);
    const data = rows.slice(1).map(r => r.split(','));
    check(data.length >= recordSeconds * 9 - 3 && data.length <= recordSeconds * 10 + 3, `${data.length} rows for ${recordSeconds.toFixed(1)} s at 10 Hz`);
    check(data.every(r => r[1] === '' && Math.abs(Number(r[2]) - 29.9) < 0.1 && r[3] !== ''), `rows: ${rows.slice(1, 3)}`);
    const t = data.map(r => Number(r[0]));
    check(t[0] === 0 && t.every((v, i) => i === 0 || v > t[i - 1]), 'time_s from 0, rising');
}
await page.click('.theia-notification-list-item .theia-button:text("Open")').catch(() => fail('no Open in the notice'));
await waitFor('the CSV open in the centre', async () => (await page.evaluate(() => [...document.querySelectorAll('.lm-TabBar-tabLabel')].map(t => t.textContent))).some(t => /^live-.*\.csv$/.test(t ?? '')));
await page.keyboard.press('Control+w').catch(() => undefined);
await sleep(500);

// 5. Every workbench: hidden in Design and Code (no run on), back in the Lab as it was.
for (const name of ['Design', 'Code']) {
    await workbench(name);
    await sleep(500);
    b = await bar();
    check(!b.visible && b.mode === 'hidden', `the bar in ${name} with no run on: ${JSON.stringify(b)}`);
    check(!(await page.$('[data-probe-tag]')), `port tags on the canvas in ${name}`);
}
await workbench('Lab');
await waitFor('the bar back in the Lab', async () => (await bar()).visible);
await shoot('w2-04-back-in-lab');

// 6. Over every procedure: the bar stays while a sequence opens and closes in the centre.
await palette('Open the Prototype Sequence', () => waitFor('the sequence', async () => !!(await page.$('.ownstudio-sequence[data-tree]')), 6000));
b = await bar();
check(b.visible && b.cells.length === 3, `the bar over the sequence: ${JSON.stringify(b)}`);
await shoot('w2-05-over-a-sequence');
await page.keyboard.press('Control+w').catch(() => undefined);
await sleep(800);
check((await bar()).visible, 'the bar after the sequence closed');

// 7. A reload: the values come back from the setup file, in the same order.
const before = (await bar()).cells.map(c => c.path);
await page.reload();
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(5000);
await workbench('Lab');
await waitFor('the bar after the reload', async () => (await bar())?.cells.length === 3);
const after = (await bar()).cells.map(c => c.path);
check(JSON.stringify(after) === JSON.stringify(before), `after the reload: ${after} (before: ${before})`);
check(!!(await page.$('[data-live-path="Measurements/rVHigh_V"][data-live-show="state"]')) && !!(await page.$('[data-live-path="Measurements/rI1Low_A"][data-live-show="plot"]')),
    'how each value is shown, after the reload');
await shoot('w2-06-reloaded');

// 8. While a run is on (the fake Twist, paced by OWNSTUDIO_STORYBOARD_RUN_PACE so it lasts): in Design and Code the bar
// shows folded to one line, with Stop; Stop ends the run, and the bar leaves Design and Code.
{
    const addBench = await page.$('[data-add-bench]');
    if (addBench) { await addBench.scrollIntoViewIfNeeded(); await addBench.click(); }
    const ready = await waitFor('the capture ready on the fake Twist', async () =>
        await page.evaluate(() => { const b = document.querySelector('[data-run-target="board"]'); return !!b && !b.disabled; }), 20000);
    if (ready) {
        await page.$eval('[data-run-target="board"]', e => e.scrollIntoView({ block: 'center' }));
        await page.click('[data-run-target="board"]');
        await page.waitForSelector('button:text-is("Switch on and run")', { timeout: 10000 });
        await page.click('button:text-is("Switch on and run")');     // the fake board's dialog
        const runStart = Date.now();
        await workbench('Design');
        await waitFor('the folded bar in Design during the run', async () => { const b = await bar(); return b.visible && b.mode === 'folded'; }, 10000);
        b = await bar();
        check(b.height <= 32 && !!(await page.$('[data-live-stop]')), `the bar in Design during the run: ${JSON.stringify(b)}`);
        check(!(await page.$('[data-live-unfold]')), 'no unfold outside the Lab');
        check(/paused/.test(b.status ?? ''), `the status during the run: ${b.status}`);
        await shoot('w2-13-run-in-design');
        await workbench('Code');
        b = await bar();
        check(b.visible && b.mode === 'folded' && !!(await page.$('[data-live-stop]')), `the bar in Code during the run: ${JSON.stringify(b)}`);
        await shoot('w2-14-run-in-code');
        check((await bar()).visible, 'the run still on when Stop is pressed (raise OWNSTUDIO_STORYBOARD_RUN_PACE)');
        const stopAt = Date.now();
        await page.click('[data-live-stop]');
        await waitFor('the run stopped: the bar leaves Code', async () => !(await bar()).visible, 20000);
        const stopS = (Date.now() - stopAt) / 1000;
        console.error(`run: Stop pressed ${((stopAt - runStart) / 1000).toFixed(1)} s after the start, the run ended ${stopS.toFixed(1)} s later`);
        check(stopS < 5, `Stop took ${stopS.toFixed(1)} s to end the run`);
        await workbench('Lab');
        await waitFor('the bar back in the Lab after the run', async () => (await bar()).visible);
    }
}

// Off the path: everything removed leaves the bar, empty, with its sentence; the file has no Monitor probe.
for (const p of after) {
    await page.hover(`[data-live-path="${p}"]`);
    await page.click(`[data-live-remove="${p}"]`);
    await sleep(400);
}
await waitFor('the empty bar', async () => (await bar()).empty);
check(await page.$eval('[data-live-record]', e => e.disabled), '● with nothing to record');
await waitFor('no probe on disk', async () => probesOnDisk().length === 0);
await shoot('w2-07-empty');

console.log(JSON.stringify({ failures }, null, 1));
process.exit(failures.length ? 1 : 0);
