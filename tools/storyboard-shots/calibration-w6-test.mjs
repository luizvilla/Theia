// SPDX-License-Identifier: LGPL-2.1-only
// W6 (#92, frames 35-39): Calibrate sensors on the fake Twist, never a real board.
// W15 (#117, frames 35-39 redrawn): each step fits without scrolling at 1280×720; the Lab's experiment checklist is
// ADR 0039's seven buttons, as wide as Run, green or grey, the details on hover (Theia's hover, data-hover).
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
        rows: Object.fromEntries([...w.querySelectorAll('[data-cal-sensor]')].map(r => [r.dataset.calSensor, { offered: r.dataset.offered === 'true',
            text: r.dataset.calHover, label: r.innerText.trim(), selected: r.classList.contains('ownstudio-selected') }])),
        gallery: [...w.querySelectorAll('[data-cal-sensor]')].map(r => r.innerText.trim()),
        // the numbers are the list's CSS counter ("1 · "), as the list draws them
        steps: [...w.querySelectorAll('.ownstudio-calibration-steps li')].map((li, i) => `${i + 1} · ${li.innerText.trim()}`),
        counted: [...w.querySelectorAll('.ownstudio-calibration-steps li')].every(li => /counter\(cal\)/.test(getComputedStyle(li, '::before').content)),
        now: text('[data-cal-now]'), origin: text('[data-cal-origin]'), status: text('[data-cal-status]'),
        ask: w.querySelector('[data-cal-ask]')?.dataset.calAsk ?? '', question: w.querySelector('[data-cal-ask]')?.dataset.calQuestion ?? '',
        askText: text('[data-cal-ask]'), pointAsked: Number(w.querySelector('[data-cal-point-asked]')?.dataset.calPointAsked ?? 0),
        boardReads: w.querySelector('[data-cal-ask]')?.dataset.calBoardReads ?? '',
        stopBesideNext: (() => { const n = w.querySelector('[data-cal-ask] [data-cal-next]'), st = w.querySelector('[data-cal-ask] [data-cal-stop]');
            return !!n && !!st && Math.abs(n.getBoundingClientRect().top - st.getBoundingClientRect().top) < 4; })(),
        correction: text('[data-cal-correction]'), refusedHover: w.querySelector('[data-cal-refused]')?.title ?? '', offset: w.querySelector('[data-cal-correction]')?.dataset.calOffset ?? '', refused: text('[data-cal-refused]'), store: !!w.querySelector('[data-cal-store]'),
        checks: Object.fromEntries([...w.querySelectorAll('[data-cal-check]')].map(r => [r.dataset.calCheck, { ok: r.dataset.ok, text: r.dataset.calCheckText,
            cases: [...r.querySelectorAll('.ownstudio-calibration-case')].map(c => ({ value: c.innerText.trim(), ok: c.dataset.ok, hover: c.title })),
            key: r.querySelector('.ownstudio-calibration-case-key')?.innerText.trim(), keyHover: r.querySelector('.ownstudio-calibration-case-key')?.title }])),
        finishedHover: w.querySelector('[data-cal-finished]')?.title ?? '',
        finishedGreen: (e => !!e && getComputedStyle(e).color === 'rgb(92, 196, 137)')(w.querySelector('[data-cal-finished]')),
        failed: w.querySelector('[data-cal-failed]')?.title ?? '', failedText: text('[data-cal-failed]'), finished: text('[data-cal-finished]'), problem: text('[data-cal-problem]'),
        witnessRun: !!w.querySelector('[data-cal-witness-run]'),
    };
}, TAB);
const dialog = () => page.evaluate(() => {
    const d = document.querySelector('.dialogOverlay .dialogBlock');
    return d ? { title: d.querySelector('.dialogTitle')?.innerText ?? '', text: d.querySelector('.dialogContent')?.innerText ?? '',
        buttons: [...d.querySelectorAll('.dialogControl button')].map(b => b.innerText.trim()) } : undefined;
});
const press = async label => { await page.click(`.dialogControl button:text-is("${label}")`); await sleep(500); };
/** The board's reading at the point asked. */
const boardReads = async () => Number((await tab()).boardReads);
/** W15: the calibration tab shows its step without a scroll bar, in a 1280×720 window. */
const fits = () => page.evaluate(sel => {
    const b = document.querySelector(`${sel} .ownstudio-calibration-body`);
    return { window: `${innerWidth}×${innerHeight}`, ok: !!b && b.scrollHeight <= b.clientHeight + 1 && b.scrollWidth <= b.clientWidth + 1,
        body: b ? `${b.scrollWidth}×${b.scrollHeight} in ${b.clientWidth}×${b.clientHeight}` : 'none' };
}, TAB);
const checkFits = async step => {
    const f = await fits();
    check(`step ${step} fits at 1280×720 without a scroll bar in the calibration tab`, f.ok && f.window === '1280×720', JSON.stringify(f));
};
/** The Lab's experiment checklist: its buttons, their widths and hovers, and Run's and Wiring diagram's widths. */
const checklist = () => page.evaluate(() => {
    const list = document.querySelector('[data-lab-list="experiment"]');
    const width = e => e ? Math.round(e.getBoundingClientRect().width) : 0;
    return list && {
        buttons: [...list.querySelectorAll('[data-check]')].map(b => ({ id: b.dataset.check, label: b.innerText.trim(), ok: b.dataset.ok === 'true',
            hover: b.dataset.hover, width: width(b) })),
        run: width(list.querySelector('[data-run-list]')), wiring: width(list.querySelector('[data-wiring-open]')),
    };
});
const button = (c, id) => c?.buttons.find(b => b.id === id);
/** Shows a button's Theia hover, as a person's pointer would. */
async function hoverOn(selector) {
    await page.hover(selector);
    await waitFor(`the hover of ${selector}`, () => page.evaluate(() => !!document.querySelector('.theia-hover')?.innerText.trim()), 5000);
    return page.evaluate(() => document.querySelector('.theia-hover')?.innerText ?? '');
}
async function type(value) {
    await page.fill(`${TAB} [data-cal-meter]`, String(value));
    await page.click(`${TAB} [data-cal-next]`);
}
/** Run the points with the power dialog; `meter(board)` is what the person types at each. */
async function points(meter, { far } = {}) {
    await page.click(`${TAB} [data-cal-run]`);
    await waitFor('the power dialog', async () => /to calibrate V_LOW1/.test((await dialog())?.title ?? ''), 8000);
    await press('Switch on');
    for (let i = 1; i <= 3; i++) {
        await waitFor(`point ${i} asked`, async () => { const x = await tab(); return x.ask === 'number' && x.pointAsked === i && x.boardReads !== ''; }, 30000);
        const board = await boardReads();
        if (far === true && i === 1) {
            await type(30.4);
            await waitFor('the far value questioned', async () => (await tab()).ask === 'confirm', 8000);
            check('a typed value far from the board\'s is questioned (frame 37)', /You typed 30\.4 V; the board reads/.test((await tab()).question), (await tab()).question);
            await page.click(`${TAB} [data-cal-retype]`);
            await waitFor('asked again', async () => (await tab()).ask === 'number', 8000);
        }
        if (i === 2 && far === true) {
            const x = await tab();
            check('frame 37: the point\'s question in one line, Stop beside Next point', /^Point 2 · about 6 V/.test(x.askText)
                && /Your meter across LOW1:/.test(x.askText) && x.stopBesideNext, JSON.stringify({ text: x.askText, stop: x.stopBesideNext }));
            const c = await checklist();
            check('while the run holds the board link, Board is grey, its hover "In use by the run" (frame 37)',
                button(c, 'board')?.ok === false && button(c, 'board')?.hover === 'In use by the run.', JSON.stringify(button(c, 'board')));
            await checkFits(3);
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
        await waitFor(`point ${i} taken`, async () => (await tab()).ask !== 'number' || (await tab()).pointAsked !== i, 10000);
    }
    await waitFor('the correction', async () => (await tab()).step === 3, 30000);
}
const trueMeter = board => Math.round((board - ERROR[1]) / ERROR[0] * 1000) / 1000;

// ---- 1 · choose the sensor (frame 35) -------------------------------------------------------
check('no calibration stored at the start', Object.keys(memory()).length === 0, JSON.stringify(memory()));
await openLab();
await waitFor('Calibrate sensors in the Lab', () => page.evaluate(() => !!document.querySelector('[data-calibration]')), 15000);
// The capture first (no calibration tab shown): the seven buttons, Instruments green with "none needed"
let c = await checklist();
check('the experiment checklist: exactly seven buttons, in ADR 0039\'s order', JSON.stringify(c?.buttons.map(b => b.label))
    === JSON.stringify(['Board', 'Firmware', 'Sources', 'Loads', 'Safety', 'Instruments', 'Procedure']), JSON.stringify(c?.buttons.map(b => b.label)));
check('the seven buttons have equal widths, as wide as Run on the board and Wiring diagram', c && c.buttons.every(b => b.width === c.run) && c.wiring === c.run,
    JSON.stringify({ widths: c?.buttons.map(b => b.width), run: c?.run, wiring: c?.wiring }));
check('the capture needs no instrument: Instruments green, its hover "none needed"', button(c, 'instruments')?.ok && button(c, 'instruments')?.hover === 'none needed',
    JSON.stringify(button(c, 'instruments')));
check('hovers carry the details by port: Sources HIGH, Loads 33 Ω on LOW1, Safety LOW1 inside its limits', /^HIGH · 29\.9 V measured, canvas 30 V/.test(button(c, 'sources')?.hover)
    && button(c, 'loads')?.hover === '33 Ω on LOW1.' && /^LOW1 -?[\d.]+ V, inside 70 V \/ 7 A\.$/.test(button(c, 'safety')?.hover ?? ''),
    JSON.stringify(c?.buttons.map(b => b.hover)));
await page.click('[data-calibration]');
await waitFor('the sensors read from the board', async () => (await tab())?.rows?.V1_LOW?.offered, 20000);
let t = await tab();
check('W15: the steps are named 1 · Choose 2 · Wire 3 · Points 4 · Store 5 · Check', JSON.stringify(t.steps)
    === JSON.stringify(['1 · Choose', '2 · Wire', '3 · Points', '4 · Store', '5 · Check']), JSON.stringify(t.steps));
check('frame 35: the board\'s sensors as a gallery of buttons, V_LOW1 chosen and outlined', JSON.stringify(t.gallery)
    === JSON.stringify(['V_LOW1', 'V_LOW2', 'V_HIGH', 'I_LOW1', 'I_LOW2', 'I_HIGH']) && t.rows.V1_LOW.selected, JSON.stringify(t.gallery));
check('V_LOW1\'s hover: a voltmeter across LOW1, 3, 6 and 9 V from the canvas (frame 35)',
    /A voltmeter across LOW1/.test(t.rows.V1_LOW.text) && /Points 3, 6, 9 V/.test(t.rows.V1_LOW.text), t.rows.V1_LOW.text);
check('the ones not offered are grey, why on hover: V_LOW2 (no resistor), the currents (an ammeter), V_HIGH (the source set to each value)',
    !t.rows.V2_LOW.offered && /no resistor on LOW2/.test(t.rows.V2_LOW.text) && !t.rows.I1_LOW.offered && /ammeter/.test(t.rows.I1_LOW.text)
    && !t.rows.V_HIGH.offered && /source set to each value/.test(t.rows.V_HIGH.text), JSON.stringify([t.rows.V2_LOW, t.rows.I1_LOW, t.rows.V_HIGH]));
check('the Inspector in short lines: the devicetree\'s correction, never calibrated', t.now === 'gain 0.045 · offset −92.2' && t.origin === 'Core defaults, never calibrated.', `${t.now} | ${t.origin}`);
// The calibration tab shown: the checklist checks V_LOW1's needs; Instruments names the voltmeter on LOW1
c = await waitFor('the checklist takes the calibration\'s needs', async () => /voltmeter/.test(button(await checklist(), 'instruments')?.hover ?? ''), 8000) && await checklist();
check('the calibration needs a voltmeter on LOW1: Instruments green, its hover says so', button(c, 'instruments')?.ok && button(c, 'instruments')?.hover === 'Your voltmeter across LOW1.',
    JSON.stringify(button(c, 'instruments')));
check('Procedure\'s hover names the calibration', /^Calibrate V_LOW1 · ready\.$/.test(button(c, 'procedure')?.hover ?? ''), button(c, 'procedure')?.hover);
const shown = await hoverOn('[data-lab-list="experiment"] [data-check="instruments"]');
check('the hover shows in Theia\'s hover beside the button', /Your voltmeter across LOW1\./.test(shown), shown);
await page.screenshot({ path: path.join(out, 'w6-00-checklist-hover.png') });
await page.mouse.move(640, 300);
await checkFits(1);
await page.screenshot({ path: path.join(out, 'w6-01-choose.png') });

// ---- 2 · wire the meter, the power dialog (frame 36) ----------------------------------------
await page.click(`${TAB} [data-cal-start]`);
await waitFor('step 2', async () => (await tab()).step === 1, 5000);
await checkFits(2);
await page.screenshot({ path: path.join(out, 'w6-02-wire.png') });
await page.click(`${TAB} [data-cal-run]`);
await waitFor('the power dialog', async () => !!(await dialog()), 8000);
let d = await dialog();
const dialogLines = d?.text.split('\n').map(l => l.trim()).filter(Boolean) ?? [];
check('frame 36: the power dialog in four short lines: the readings and the load checked, the points, Stop', d?.title === 'Switch on to calibrate V_LOW1?'
    && /^HIGH 29\.9 V, LOW1 −?[\d.]+ V ✓$/.test(dialogLines[0]) && dialogLines[1] === '33 Ω on LOW1, rated 5 W ✓'
    && dialogLines[2] === 'Points 3, 6 and 9 V.' && dialogLines[3] === 'Stop works at any time.' && dialogLines.length === 4
    && d.buttons.includes('Switch on') && d.buttons.includes('Cancel'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w6-02-power-asked.png') });
// Luiz, W10's bench session: a message is one sentence per line and at most a third of the window wide (400 px on a small one).
const width = await page.evaluate(() => {
    const block = [...document.querySelectorAll('.dialogOverlay .dialogBlock')].pop();
    const lines = block ? [...block.querySelectorAll('.ownstudio-message > div')].map(l => l.textContent) : [];
    return { block: block?.getBoundingClientRect().width ?? 0, window: innerWidth, max: block ? getComputedStyle(block).maxWidth : '', lines: lines.length };
});
check('the power dialog: one sentence per line, at most a third of the window wide',
    width.lines === 4 && width.block <= Math.max(width.window / 3, 400) + 1, JSON.stringify(width));
await press('Cancel');
await sleep(1500);
check('Cancel: nothing runs', (await tab()).step === 1 && !(await tab()).ask, JSON.stringify(await tab()));

// ---- 3 · the points (frame 37) ---------------------------------------------------------------
await points(trueMeter, { far: true });
t = await tab();
const gain = Number(/→ ([\d.]+) · worst/.exec(t.correction)?.[1]);
check('the correction in one line: the gain from the devicetree\'s to the sensor\'s, the worst point within 0.01 V (frame 38)',
    /^Gain 0\.045 → 0\.04\d+ · worst point 0\.0\d V\.$/.test(t.correction) && /^−92\.2 → −89\.\d+$/.test(t.offset) && !t.refused && t.store,
    `${t.correction} | offset ${t.offset}`);
await checkFits(4);
await page.screenshot({ path: path.join(out, 'w6-04-store.png') });

// ---- 4 · store with the power off (frame 38) -------------------------------------------------
await page.click(`${TAB} [data-cal-store]`);
await waitFor('the store dialog', async () => !!(await dialog()), 5000);
d = await dialog();
check('frame 38: the store dialog in three lines, no marks', d?.title === 'Store on the board?'
    && JSON.stringify(d.text.split('\n').map(l => l.trim()).filter(Boolean)) === JSON.stringify(['The converter is off.', 'Keep the USB cable in for 2 s.', 'The old values stay in the record.'])
    && !/✓/.test(d.text) && d.buttons.includes('Not now') && d.buttons.includes('Store'), JSON.stringify(d));
await page.screenshot({ path: path.join(out, 'w6-04-store-asked.png') });
await press('Not now');
await sleep(1000);
check('Not now: nothing stored', Object.keys(memory()).length === 0 && (await tab()).step === 3, JSON.stringify(memory()));
await page.click(`${TAB} [data-cal-store]`);
await waitFor('the store dialog', async () => !!(await dialog()), 5000);
await press('Store');

// ---- 5 · the witness check (frame 39) --------------------------------------------------------
await waitFor('read back and restarted', async () => (await tab()).checks.restart?.ok === 'true', 30000);
t = await tab();
const first = memory().V1_LOW;
check('stored in the board\'s memory, read back, in use after the restart', t.checks.readback?.ok === 'true' && first?.origin === 'user'
    && Math.abs(first.gain - gain) < 1e-4, JSON.stringify({ checks: t.checks, first }));
await page.click(`${TAB} [data-cal-witness-run]`);
await waitFor('the power dialog again', async () => !!(await dialog()), 8000);
d = await dialog();
check('the witness point asks the power dialog again (frame 39)', d?.title === 'Switch on for the witness point of V_LOW1?' && /Point 7\.5 V\./.test(d.text), JSON.stringify(d));
await press('Switch on');
await waitFor('the witness point asked', async () => (await tab()).ask === 'number', 30000);
// calibrated, the board reads true: duty 0.251 of 29.9 V makes 7.50 V, which the meter shows
await type(7.5);
await waitFor('the witness check', async () => !!(await tab()).finished || !!(await tab()).failed, 30000);
t = await tab();
check('the witness point agrees within 2 counts (0.09 V): calibrated, checked ✓ (frame 39)', t.checks.witness?.ok === 'true' && /checked ✓/.test(t.origin)
    && /^Calibrated \d\d \w{3}/.test(t.origin), JSON.stringify({ w: t.checks.witness, origin: t.origin, failed: t.failed }));
const cases = ['readback', 'restart', 'witness'].map(id => t.checks[id]);
check('frame 39: the check as cases, Before and After (gain, offset), Measured (meter, board), each green',
    JSON.stringify(cases.map(r => r?.key)) === JSON.stringify(['Before', 'After', 'Measured'])
    && cases.every(r => r?.cases.length === 2 && r.cases.every(x => x.ok === 'true'))
    && cases[0].cases[0].value === String(gain) && /^7\.50 V$/.test(cases[2].cases[0].value) && /^7\.\d\d V$/.test(cases[2].cases[1].value),
    JSON.stringify(cases));
check('frame 39\'s hovers: Before stored on the board, After used after a restart, the meter yours, the board within the tolerance',
    cases[0].keyHover === 'Stored on the board' && cases[1].keyHover === 'Used after a restart' && cases[2].cases[0].hover === 'Your meter'
    && cases[2].cases[1].hover === 'The board, within 0.09 V of your meter', JSON.stringify(cases.map(r => [r.keyHover, ...r.cases.map(x => x.hover)])));
check('"V_LOW1 is calibrated." in green; the record\'s sentence on hover', t.finished === 'V_LOW1 is calibrated.' && t.finishedGreen
    && /record keeps the points/.test(t.finishedHover), JSON.stringify({ finished: t.finished, green: t.finishedGreen, hover: t.finishedHover }));
await checkFits(5);
await page.screenshot({ path: path.join(out, 'w6-05-witness.png') });

// ---- a failed witness check puts the old values back -----------------------------------------
await page.click(`${TAB} [data-cal-again]`);
await page.click(`${TAB} [data-cal-start]`);
await points(board => Math.round(board * 1.01 * 1000) / 1000);
await page.click(`${TAB} [data-cal-store]`);
await waitFor('the store dialog', async () => !!(await dialog()), 5000);
await press('Store');
await waitFor('read back and restarted', async () => (await tab()).checks.restart?.ok === 'true', 30000);
check('the second calibration stored', Math.abs(memory().V1_LOW.gain / first.gain - 1.01) < 1e-3, JSON.stringify(memory().V1_LOW));
await page.click(`${TAB} [data-cal-witness-run]`);
await waitFor('the power dialog again', async () => !!(await dialog()), 8000);
await press('Switch on');
await waitFor('the witness point asked', async () => (await tab()).ask === 'number', 30000);
await type(7.1);
await waitFor('the witness check', async () => !!(await tab()).finished || !!(await tab()).failed, 30000);
t = await tab();
check('a failed witness check: its cases red, which check failed and that the old values are back (frame 39)', t.checks.witness?.ok === 'false'
    && t.checks.witness.cases.every(x => x.ok === 'false')
    && /The check "A new point, 7\.5 V: your meter \/ the board within 0\.09 V" failed/.test(t.failed) && /old values of V_LOW1 are back/.test(t.failed), t.failed);
check('the failed check in one line, the details on hover', t.failedText === 'The check failed: the old values are back.', t.failedText);
await checkFits('5, failed');
check('the old values back in the board\'s memory and in use', JSON.stringify(memory().V1_LOW) === JSON.stringify(first)
    && /^gain 0\.04\d+/.test(t.now) && Math.abs(Number(/gain ([\d.]+)/.exec(t.now)?.[1]) - first.gain) < 1e-4, JSON.stringify({ memory: memory().V1_LOW, first, now: t.now }));
await page.screenshot({ path: path.join(out, 'w6-06-witness-failed.png') });

// ---- a correction more than 25 % from the devicetree is refused -------------------------------
await page.click(`${TAB} [data-cal-again]`);
await page.click(`${TAB} [data-cal-start]`);
await points(board => Math.round(board * 1.4 * 1000) / 1000, { far: 'keep' });
t = await tab();
check('a correction more than 25 % from the devicetree\'s is refused in one line, nothing to store; Core2 #44 on hover', /more than 25 % from the devicetree's/.test(t.refused)
    && /Core2 #44/.test(t.refusedHover) && !t.store, `${t.refused} | ${t.refusedHover}`);
await checkFits('4, refused');
check('the board keeps the calibration that passed its witness check', JSON.stringify(memory().V1_LOW) === JSON.stringify(first), JSON.stringify(memory().V1_LOW));
await page.screenshot({ path: path.join(out, 'w6-07-refused.png') });

await finish();
