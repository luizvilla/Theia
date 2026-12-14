// SPDX-License-Identifier: LGPL-2.1-only
// W6 (#92, frames 35-39): Calibrate sensors on the fake Twist, never a real board.
//
// Done when (the fake-board half): the whole procedure runs, including a refused correction (more than 25 % from the
// devicetree, Core2 #44) and a failed witness check that puts the old values back. The fake Twist's V_LOW1 reads 3 %
// high and 0.4 V low (frame 35); its memory is the JSON file OWNSTUDIO_STORYBOARD_SENSORS names.
//
// Usage: node calibration-w6-test.mjs prepare <setup copy> <sensors.json>      (before the app starts)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_SENSORS=<sensors.json> \
//          run.sh <port> <setup copy> tools/storyboard-shots/calibration-w6-test.mjs <setup copy> <output folder>
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const yaml = require(path.join(root, 'app/node_modules/js-yaml'));
const ERROR = [1.03, -0.4];

if (process.argv[2] === 'prepare') {
    const [, , , setup, sensors] = process.argv;
    const file = path.join(setup, 'ownstudio/setup.yaml');
    const data = yaml.load(fs.readFileSync(file, 'utf8'));
    data.canvas = {
        nodes: [{ id: 'source', part: 'dc-source', x: 40, y: 60, values: { voltage: 30, limit: 1 } },
            { id: 'board', part: 'twist', x: 300, y: 40 }, { id: 'resistor', part: 'resistor', x: 640, y: 60, values: { ohm: 33 } }],
        wires: [{ from: { node: 'source', port: 'out' }, to: { node: 'board', port: 'HIGH' } },
            { from: { node: 'resistor', port: 'in' }, to: { node: 'board', port: 'LOW1' } }],
        probes: data.canvas?.probes ?? [],
    };
    fs.writeFileSync(file, yaml.dump(data, { noRefs: true }));
    execFileSync('git', ['-C', setup, 'add', '-A']);
    execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'test: the bench of frame 35']);
    fs.writeFileSync(sensors, JSON.stringify({ errors: { V1_LOW: ERROR }, stored: {} }));
    process.exit(0);
}

const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, setup, out = '/tmp/w6'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const sensorsFile = process.env.OWNSTUDIO_STORYBOARD_SENSORS;
const memory = () => JSON.parse(fs.readFileSync(sensorsFile, 'utf8')).stored;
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
const quietly = async (test, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await sleep(200); } return false; };
const finish = async () => {
    results.pass = results.failures.length === 0;
    console.log(JSON.stringify(results, null, 1));
    await Promise.race([app.close(), sleep(3000)]);
    process.exit(results.pass ? 0 : 1);
};
process.on('unhandledRejection', async error => {
    console.error(error);
    fail(String(error));
    try { await page.screenshot({ path: path.join(out, 'w6-error.png') }); } catch { /* the window is gone */ }
    await finish();
});
if (!sensorsFile) { console.error('OWNSTUDIO_STORYBOARD_SENSORS is not set'); process.exit(2); }

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const TAB = '.ownstudio-calibration:not(.lm-mod-hidden)';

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
const openLab = () => palette('OwnStudio: Open Lab', () => quietly(async () => (await page.evaluate(() => document.body.dataset.ownstudioWorkbench)) === 'lab', 4000));
const tab = () => page.evaluate(sel => {
    const w = document.querySelector(sel);
    const text = s => w?.querySelector(s)?.innerText ?? '';
    return w && {
        step: Number(w.querySelector('[data-cal-step]')?.dataset.calStep ?? -1),
        rows: Object.fromEntries([...w.querySelectorAll('[data-cal-sensor]')].map(r => [r.dataset.calSensor, { offered: r.dataset.offered === 'true', text: r.innerText }])),
        now: text('[data-cal-now]'), origin: text('[data-cal-origin]'), status: text('[data-cal-status]'),
        ask: w.querySelector('[data-cal-ask]')?.dataset.calAsk ?? '', question: text('[data-cal-ask]'),
        correction: text('[data-cal-correction]'), refused: text('[data-cal-refused]'), store: !!w.querySelector('[data-cal-store]'),
        checks: Object.fromEntries([...w.querySelectorAll('[data-cal-check]')].map(r => [r.dataset.calCheck, { ok: r.dataset.ok, text: r.innerText }])),
        failed: text('[data-cal-failed]'), finished: text('[data-cal-finished]'), problem: text('[data-cal-problem]'),
        witnessRun: !!w.querySelector('[data-cal-witness-run]'),
    };
}, TAB);
const dialog = () => page.evaluate(() => {
    const d = document.querySelector('.dialogOverlay .dialogBlock');
    return d ? { title: d.querySelector('.dialogTitle')?.innerText ?? '', text: d.querySelector('.dialogContent')?.innerText ?? '',
        buttons: [...d.querySelectorAll('.dialogControl button')].map(b => b.innerText.trim()) } : undefined;
});
const button = async label => { await page.click(`.dialogControl button:text-is("${label}")`); await sleep(500); };
/** The board's reading at the point asked, from the question ("The board reads 2.68 V"). */
const boardReads = async () => Number(/The board reads (-?[\d.]+) V/.exec((await tab()).question)?.[1]);
async function type(value) {
    await page.fill(`${TAB} [data-cal-meter]`, String(value));
    await page.click(`${TAB} [data-cal-next]`);
}
/** Run the points with the power dialog; `meter(board)` is what the person types at each. */
async function points(meter, { far } = {}) {
    await page.click(`${TAB} [data-cal-run]`);
    await waitFor('the power dialog', async () => /calibrate V_LOW1/.test((await dialog())?.title ?? ''), 8000);
    await button('Switch on');
    for (let i = 1; i <= 3; i++) {
        await waitFor(`point ${i} asked`, async () => (await tab()).ask === 'number' && /The board reads/.test((await tab()).question), 30000);
        const board = await boardReads();
        if (far === true && i === 1) {
            await type(30.4);
            await waitFor('the far value questioned', async () => (await tab()).ask === 'confirm', 8000);
            check('a typed value far from the board\'s is questioned (frame 37)', /You typed 30\.4 V; the board reads/.test((await tab()).question), (await tab()).question);
            await page.click(`${TAB} [data-cal-retype]`);
            await waitFor('asked again', async () => (await tab()).ask === 'number', 8000);
        }
        if (i === 2 && far === true) {
            const live = await page.evaluate(() => document.querySelector('.ownstudio-live-bar')?.innerText ?? '');
            check('the live bar reads V_LOW1 while the run holds the link (frame 37)', /V_LOW1\s+[56]\.\d+/.test(live), live.replace(/\n/g, ' '));
            await page.screenshot({ path: path.join(out, 'w6-03-points.png') });
        }
        await type(meter(board));
        if (far === 'keep') {
            await waitFor('the far value questioned', async () => (await tab()).ask === 'confirm', 8000);
            await page.click(`${TAB} [data-cal-keep]`);
        }
        await waitFor(`point ${i} taken`, async () => (await tab()).ask !== 'number' || !(await tab()).question.includes(`Point ${i} of 3`), 10000);
    }
    await waitFor('the correction', async () => (await tab()).step === 3, 30000);
}
const trueMeter = board => Math.round((board - ERROR[1]) / ERROR[0] * 1000) / 1000;

// ---- 1 · choose the sensor (frame 35) -------------------------------------------------------
check('no calibration stored at the start', Object.keys(memory()).length === 0, JSON.stringify(memory()));
await openLab();
await waitFor('Calibrate sensors in the Lab', () => page.evaluate(() => !!document.querySelector('[data-calibration]')), 15000);
await page.click('[data-calibration]');
await waitFor('the sensors read from the board', async () => (await tab())?.rows?.V1_LOW?.offered, 20000);
let t = await tab();
check('V_LOW1: a voltmeter across LOW1, power on, 3, 6 and 9 V from the canvas (frame 35)',
    /a voltmeter across LOW1/.test(t.rows.V1_LOW.text) && /3, 6, 9 V/.test(t.rows.V1_LOW.text), t.rows.V1_LOW.text);
check('the currents and V_HIGH are listed with what they need, not offered yet', !t.rows.I1_LOW.offered && /ammeter/.test(t.rows.I1_LOW.text)
    && !t.rows.V_HIGH.offered && /source set to each value/.test(t.rows.V_HIGH.text), JSON.stringify(t.rows.I1_LOW));
check('the Inspector: the devicetree\'s correction, never calibrated', t.now === 'gain 0.045 · offset −92.2' && t.origin === 'Core defaults, never calibrated', `${t.now} | ${t.origin}`);
await page.screenshot({ path: path.join(out, 'w6-01-choose.png') });

// ---- 2 · wire the meter, the power dialog (frame 36) ----------------------------------------
await page.click(`${TAB} [data-cal-start]`);
await waitFor('step 2', async () => (await tab()).step === 1, 5000);
await page.click(`${TAB} [data-cal-run]`);
await waitFor('the power dialog', async () => !!(await dialog()), 8000);
let d = await dialog();
check('the power dialog: the points, the control loop off, the load (frame 36)', d?.title === 'Switch the converter on to calibrate V_LOW1?'
    && /It makes 3, 6 and 9 V on LOW1, one after the other, with the control loop off/.test(d.text) && /33 Ω on LOW1, 2\.5 W at most/.test(d.text)
    && d.buttons.includes('Switch on'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w6-02-power-asked.png') });
// Luiz, W10's bench session: a message is one sentence per line and at most a third of the window wide (400 px on a small one).
const width = await page.evaluate(() => {
    const block = [...document.querySelectorAll('.dialogOverlay .dialogBlock')].pop();
    const lines = block ? [...block.querySelectorAll('.ownstudio-message > div')].map(l => l.textContent) : [];
    return { block: block?.getBoundingClientRect().width ?? 0, window: innerWidth, max: block ? getComputedStyle(block).maxWidth : '', lines: lines.length };
});
check('the power dialog: one sentence per line, at most a third of the window wide',
    width.lines >= 5 && width.block <= Math.max(width.window / 3, 400) + 1, JSON.stringify(width));
await button('Cancel');
await sleep(1500);
check('Cancel: nothing runs', (await tab()).step === 1 && !(await tab()).ask, JSON.stringify(await tab()));

// ---- 3 · the points (frame 37) ---------------------------------------------------------------
await points(trueMeter, { far: true });
t = await tab();
const gain = Number(/→ ([\d.]+) · offset/.exec(t.correction)?.[1]);
check('the correction: the gain from the devicetree\'s to the sensor\'s, the worst point within 0.01 V (frame 38)',
    /^Gain 0\.045 → 0\.04\d+ · offset −92\.2 → −89\.\d+ · worst point after the correction 0\.0\d V/.test(t.correction) && !t.refused && t.store, t.correction);

// ---- 4 · store with the power off (frame 38) -------------------------------------------------
await page.click(`${TAB} [data-cal-store]`);
await waitFor('the store dialog', async () => !!(await dialog()), 5000);
d = await dialog();
check('the store dialog: the converter off, the old values kept', d?.title === 'Store the correction on the board?' && /never writes its memory while it switches/.test(d.text)
    && d.buttons.includes('Not now') && d.buttons.includes('Store on the board'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w6-04-store-asked.png') });
await button('Not now');
await sleep(1000);
check('Not now: nothing stored', Object.keys(memory()).length === 0 && (await tab()).step === 3, JSON.stringify(memory()));
await page.click(`${TAB} [data-cal-store]`);
await waitFor('the store dialog', async () => !!(await dialog()), 5000);
await button('Store on the board');

// ---- 5 · the witness check (frame 39) --------------------------------------------------------
await waitFor('read back and restarted', async () => (await tab()).checks.restart?.ok === 'true', 30000);
t = await tab();
const first = memory().V1_LOW;
check('stored in the board\'s memory, read back, in use after the restart', t.checks.readback?.ok === 'true' && first?.origin === 'user'
    && Math.abs(first.gain - gain) < 1e-4, JSON.stringify({ checks: t.checks, first }));
await page.click(`${TAB} [data-cal-witness-run]`);
await waitFor('the power dialog again', async () => !!(await dialog()), 8000);
d = await dialog();
check('the witness point asks the power dialog again (frame 39)', d?.title === 'Switch the converter on for the witness point of V_LOW1?' && /It makes 7\.5 V on LOW1/.test(d.text), JSON.stringify(d));
await button('Switch on');
await waitFor('the witness point asked', async () => (await tab()).ask === 'number', 30000);
// calibrated, the board reads true: duty 0.251 of 29.9 V makes 7.50 V, which the meter shows
await type(7.5);
await waitFor('the witness check', async () => !!(await tab()).finished || !!(await tab()).failed, 30000);
t = await tab();
check('the witness point agrees within 2 counts (0.09 V): calibrated, witness ✓ (frame 39)', t.checks.witness?.ok === 'true' && /witness ✓/.test(t.origin)
    && /^calibrated \d\d \w{3}/.test(t.origin), JSON.stringify({ w: t.checks.witness, origin: t.origin, failed: t.failed }));
await page.screenshot({ path: path.join(out, 'w6-05-witness.png') });

// ---- a failed witness check puts the old values back -----------------------------------------
await page.click(`${TAB} [data-cal-again]`);
await page.click(`${TAB} [data-cal-start]`);
await points(board => Math.round(board * 1.01 * 1000) / 1000);
await page.click(`${TAB} [data-cal-store]`);
await waitFor('the store dialog', async () => !!(await dialog()), 5000);
await button('Store on the board');
await waitFor('read back and restarted', async () => (await tab()).checks.restart?.ok === 'true', 30000);
check('the second calibration stored', Math.abs(memory().V1_LOW.gain / first.gain - 1.01) < 1e-3, JSON.stringify(memory().V1_LOW));
await page.click(`${TAB} [data-cal-witness-run]`);
await waitFor('the power dialog again', async () => !!(await dialog()), 8000);
await button('Switch on');
await waitFor('the witness point asked', async () => (await tab()).ask === 'number', 30000);
await type(7.1);
await waitFor('the witness check', async () => !!(await tab()).finished || !!(await tab()).failed, 30000);
t = await tab();
check('a failed witness check says which check failed and that the old values are back (frame 39)', t.checks.witness?.ok === 'false'
    && /The check "A new point, 7\.5 V: your meter \/ the board within 0\.09 V" failed/.test(t.failed) && /old values of V_LOW1 are back/.test(t.failed), t.failed);
check('the old values back in the board\'s memory and in use', JSON.stringify(memory().V1_LOW) === JSON.stringify(first)
    && /^gain 0\.04\d+/.test(t.now) && Math.abs(Number(/gain ([\d.]+)/.exec(t.now)?.[1]) - first.gain) < 1e-4, JSON.stringify({ memory: memory().V1_LOW, first, now: t.now }));
await page.screenshot({ path: path.join(out, 'w6-06-witness-failed.png') });

// ---- a correction more than 25 % from the devicetree is refused -------------------------------
await page.click(`${TAB} [data-cal-again]`);
await page.click(`${TAB} [data-cal-start]`);
await points(board => Math.round(board * 1.4 * 1000) / 1000, { far: 'keep' });
t = await tab();
check('a correction more than 25 % from the devicetree\'s is refused, nothing to store (Core2 #44)', /more than 25 % from the devicetree's/.test(t.refused)
    && /Core2 #44/.test(t.refused) && !t.store, t.refused);
check('the board keeps the calibration that passed its witness check', JSON.stringify(memory().V1_LOW) === JSON.stringify(first), JSON.stringify(memory().V1_LOW));
await page.screenshot({ path: path.join(out, 'w6-07-refused.png') });

await finish();
