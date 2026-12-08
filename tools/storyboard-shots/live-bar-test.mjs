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
// Usage: run.sh <port> <setup copy> tools/storyboard-shots/live-bar-test.mjs <setup copy> <output folder>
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

// 2. "+" three times; each value is a probe in the setup file.
for (const label of ['V_HIGH', 'V_LOW1', 'I_LOW1']) {
    const offered = await add(label);
    check(offered.length >= 11, `"+" offers what the firmware publishes (${offered.length} values)`);
    await waitFor(`${label} on the bar`, async () => (await bar()).cells.some(c => c.text.startsWith(label)));
}
await waitFor('the probes in the setup file', async () => probesOnDisk().length === 4);
check(JSON.stringify(probesOnDisk()) === JSON.stringify(['Measurements/rNope_V', 'Measurements/rVHigh_V', 'Measurements/rV1Low_V', 'Measurements/rI1Low_A']),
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
check(probesOnDisk().length === 4, `a second V_HIGH probe on disk: ${probesOnDisk()}`);

// 3. Removing a value removes its probe.
await page.hover('[data-live-path="Measurements/rV1Low_V"]');
await page.click('[data-live-remove="Measurements/rV1Low_V"]');
await waitFor('V_LOW1 gone from the bar', async () => !(await bar()).cells.some(c => c.path === 'Measurements/rV1Low_V'));
await waitFor('V_LOW1 gone from the setup file', async () => !probesOnDisk().includes('Measurements/rV1Low_V'));

// 4. Fold: one line, the values still read; unfold.
await page.click('[data-live-fold]');
await waitFor('folded', async () => (await bar()).mode === 'folded');
b = await bar();
check(b.height <= 32 && b.cells.some(c => /V_HIGH 29\.\d+ V/.test(c.text)), `folded: ${JSON.stringify(b)}`);
await shoot('w2-03-folded');
await page.click('[data-live-unfold]');
await waitFor('open again', async () => (await bar()).mode === 'open');

// 5. Every workbench: hidden in Design and Code (no run on), back in the Lab as it was.
for (const name of ['Design', 'Code']) {
    await workbench(name);
    await sleep(500);
    b = await bar();
    check(!b.visible && b.mode === 'hidden', `the bar in ${name} with no run on: ${JSON.stringify(b)}`);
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
await shoot('w2-06-reloaded');

// Off the path: everything removed leaves the bar, empty, with its sentence; the file has no Monitor probe.
for (const p of after) {
    await page.hover(`[data-live-path="${p}"]`);
    await page.click(`[data-live-remove="${p}"]`);
    await sleep(400);
}
await waitFor('the empty bar', async () => (await bar()).empty);
await waitFor('no probe on disk', async () => probesOnDisk().length === 0);
await shoot('w2-07-empty');

console.log(JSON.stringify({ failures }, null, 1));
process.exit(failures.length ? 1 : 0);
