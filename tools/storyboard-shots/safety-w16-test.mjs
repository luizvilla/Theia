// SPDX-License-Identifier: LGPL-2.1-only
// W16 (#118, frames 58-60): Core's latched safety fault in the Lab, on the fake Twist (Core-staging#190's group Safety).
//
// 1 A latched "hardware trip: I1_LOW high limit" shows before any power dialog: the Experiment checklist's Safety is
//   red with Core's words on hover, Run on the board is greyed, the I_LOW1 tile of the live bar is red, the LOW1 link
//   on the canvas is red with "I_LOW1 trip", the other tiles and links are not.
// 2 Safety opens the gallery: one button per measurement, I_LOW1 red, its limit on hover; Clear.
// 3 Clear while the cause is there: refused in Core's words, amber, Try again; the cause gone, Try again clears it:
//   every button green, Safety green, Run green.
// 4 A repeat fault: no Clear, "Unplug and replug the board."; the restart's reboot lets the next clear through.
// 5 A run the board stops (a trip at 1 A on I1_LOW): its result says "I_LOW1 trip" in red, and Safety turns red.
//
// Usage: node safety-w16-test.mjs prepare <safety.json>      (before the app starts: the fault is latched at the link)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_HIGH=29.9 OWNSTUDIO_STORYBOARD_SAFETY=<safety.json> \
//          run.sh <port> <setup copy> tools/storyboard-shots/safety-w16-test.mjs <setup copy> <output folder>
// The fake Twist only: never a real board; its "power" is the fake's, as in every Lab run test.
import { createRequire } from 'module';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

if (process.argv[2] === 'prepare') {
    fs.writeFileSync(process.argv[3], JSON.stringify({ fault: 'I1_LOW', cause: true }));
    process.exit(0);
}
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(os.homedir(), 'code/modular/node_modules/playwright'));
const [port, , out = '/tmp/w16'] = process.argv.slice(2);
const latch = process.env.OWNSTUDIO_STORYBOARD_SAFETY;
if (!latch || !process.env.OWNSTUDIO_STORYBOARD_BOARD) {
    console.log('FAIL OWNSTUDIO_STORYBOARD_BOARD and OWNSTUDIO_STORYBOARD_SAFETY must be set: this test runs on the fake Twist only');
    process.exit(2);
}
fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const failures = [];
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) failures.push(text); return ok; };
const setLatch = state => fs.writeFileSync(latch, JSON.stringify(state));
const CORE = 'hardware trip: I1_LOW high limit (COMP3->FLT1)';

const app = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const page = app.contexts().flatMap(c => c.pages()).find(p => !p.url().startsWith('devtools'));
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
await page.waitForSelector('#theia-app-shell', { timeout: 60000 });
await sleep(4000);
const shoot = async name => { await sleep(400); await page.screenshot({ path: path.join(out, `${name}.png`) }); };
const until = async (what, test, ms = 10000) => {
    let last;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) {
        last = await test().catch(() => undefined);
        if (last) { return last; }
    }
    check(false, `timed out: ${what}`);
    return undefined;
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
        if (await then()) { return; }
        await sleep(800);
    }
    throw new Error(`"${text}" did not run from the command palette`);
}
const workbenchIs = name => page.evaluate(() => document.body.dataset.ownstudioWorkbench).then(w => w === name);
const workbench = async name => palette(`OwnStudio: Open ${name}`, async () => {
    for (const end = Date.now() + 4000; Date.now() < end; await sleep(200)) {
        if (await workbenchIs(name.toLowerCase())) { return true; }
    }
    return false;
});

/** What the Lab shows of the fault: the checklist's Safety, the Run, the live bar's tiles, the canvas's links. */
const lab = () => page.evaluate(() => {
    const safety = document.querySelector('[data-lab-list="experiment"] [data-check="safety"]');
    const run = document.querySelector('[data-run-list="experiment"]');
    const tiles = Object.fromEntries([...document.querySelectorAll('.ownstudio-live-cell')].map(c => [c.dataset.livePath, !!c.dataset.liveTripped]));
    const links = [...document.querySelectorAll('.react-flow__edge')].map(e => ({ tripped: e.classList.contains('ownstudio-wire-tripped'),
        label: e.querySelector('.react-flow__edge-text')?.textContent ?? '' }));
    return { safety: safety && { ok: safety.dataset.ok === 'true', alarm: safety.dataset.alarm === 'true', hover: safety.dataset.hover }, runDisabled: run?.disabled, tiles, links };
});
const gallery = () => page.evaluate(() => {
    const g = document.querySelector('.ownstudio-safety-gallery-body');
    if (!g) { return undefined; }
    return {
        state: g.dataset.safetyState,
        measures: Object.fromEntries([...g.querySelectorAll('[data-safety-measure]')].map(m => [m.dataset.safetyMeasure,
            { tripped: m.dataset.tripped === 'true', cls: m.className, hover: m.dataset.hover }])),
        clear: g.querySelector('[data-safety-clear]')?.textContent ?? null,
        clearTitle: g.querySelector('[data-safety-clear]')?.title ?? '',
        reboot: g.querySelector('[data-safety-reboot]')?.textContent ?? null,
    };
});

// 1. Before any power dialog: the fault shows where the person is looking.
await workbench('Lab');
const addBench = await page.$('[data-add-bench]');
if (addBench) { await addBench.scrollIntoViewIfNeeded(); await addBench.click(); }
// the live bar shows I_LOW1 (frame 58 ①: the tile goes red only when the person put it there)
if (!(await page.$('.ownstudio-live-cell[data-live-path="Measurements/rI1Low_A"]'))) {
    await page.click('[data-live-add]');
    await page.waitForSelector('.quick-input-widget .monaco-list-row', { state: 'visible', timeout: 10000 });
    await page.keyboard.type('I_LOW1');
    await sleep(500);
    await page.keyboard.press('Enter');
}
let l = await until('Safety red in the Experiment checklist', async () => { const v = await lab(); return v.safety && !v.safety.ok && v; }, 20000);
check(!!l && l.safety.alarm && /^Not ready: Safety\.\nI_LOW1 trip: hardware trip: I1_LOW high limit \(COMP3->FLT1\)\. Open Safety and press Clear\./.test(l.safety.hover)
    && /Click: open Safety\.$/.test(l.safety.hover), `Safety's hover: ${JSON.stringify(l?.safety?.hover)}`);
check(l?.runDisabled === true, 'Run on the board is greyed while the fault is latched');
check(l?.tiles['Measurements/rI1Low_A'] === true && !Object.entries(l?.tiles ?? {}).some(([p, t]) => t && p !== 'Measurements/rI1Low_A'),
    `only the I_LOW1 tile is red: ${JSON.stringify(l?.tiles)}`);
const red = (l?.links ?? []).filter(x => x.tripped);
check(red.length === 1 && red[0].label === 'I_LOW1 trip' && (l?.links.length ?? 0) > 1, `only the LOW1 link is red, "I_LOW1 trip": ${JSON.stringify(l?.links)}`);
check(!(await page.$('.dialog-overlay')), 'no power dialog was asked');
await shoot('w16-01-fault-in-the-lab');

// 2. Safety opens the gallery.
await page.click('[data-lab-list="experiment"] [data-check="safety"]');
let g = await until('the Safety gallery', gallery);
check(!!g && Object.keys(g.measures).join() === 'V_HIGH,V_LOW1,V_LOW2,I_HIGH,I_LOW1,I_LOW2', `one button per measurement: ${Object.keys(g?.measures ?? {})}`);
check(g?.measures.I_LOW1?.tripped && /ownstudio-safety-tripped/.test(g.measures.I_LOW1.cls)
    && Object.entries(g.measures).every(([n, m]) => n === 'I_LOW1' || !m.tripped), 'I_LOW1 red, the others green');
check(/^I_LOW1 · limit ±\d+(\.\d)? A · tripped\nhardware trip: I1_LOW high limit \(COMP3->FLT1\)$/.test(g?.measures.I_LOW1?.hover ?? ''),
    `I_LOW1's hover: ${JSON.stringify(g?.measures.I_LOW1?.hover)}`);
check(/^V_HIGH · limit ±\d/.test(g?.measures.V_HIGH?.hover ?? ''), `V_HIGH's hover, its limit: ${JSON.stringify(g?.measures.V_HIGH?.hover)}`);
check(g?.clear === 'Clear', `Clear is offered: ${g?.clear}`);
await page.hover('[data-safety-measure="I_LOW1"]');
await shoot('w16-02-gallery-tripped');

// 3. Clear while the cause is there: refused; the cause gone, Try again clears it.
await page.click('[data-safety-clear]');
g = await until('the refused clear', async () => { const v = await gallery(); return v?.clear === 'Try again' && v; });
check(!!g && /ownstudio-safety-refused/.test(g.measures.I_LOW1.cls), 'refused: I_LOW1 amber');
check(g?.clearTitle === `refused: the cause is still there (${CORE}; clear: PWM off, clearFault()); bring it back inside its limit, then clear`,
    `Core's words on the refusal: ${JSON.stringify(g?.clearTitle)}`);
check(/still tripped/.test(g?.measures.I_LOW1.hover ?? ''), 'the state on hover');
await shoot('w16-03-clear-refused');
setLatch({ fault: 'I1_LOW' });
await page.click('[data-safety-clear]');
g = await until('cleared', async () => { const v = await gallery(); return v && v.state === 'ok' && v; });
check(!!g && Object.values(g.measures).every(m => !m.tripped && !/tripped|refused/.test(m.cls)) && g.clear === null, 'cleared: every button green, no Clear');
check(fs.readFileSync(latch, 'utf8').trim() === '{}', 'the fake Twist cleared its latch');
l = await until('Safety green again', async () => { const v = await lab(); return v.safety?.ok && v; });
check(l?.runDisabled === false, 'Run on the board is green again');
check(!(l?.links ?? []).some(x => x.tripped) && !Object.values(l?.tiles ?? {}).some(Boolean), 'the link and the tile are no longer red');
await shoot('w16-04-cleared');

// 4. A repeat fault: only a reboot clears it.
setLatch({ fault: 'I1_LOW', reboot: true });
g = await until('the reboot-only fault (read at the next status, 2 s)', async () => { const v = await gallery(); return v?.reboot && v; }, 8000);
check(g?.reboot === 'Unplug and replug the board.' && g.clear === null, `no Clear, unplug and replug: ${JSON.stringify(g)}`);
l = await lab();
check(/Only a reboot clears it: unplug and replug the board\./.test(l.safety?.hover ?? ''), 'the checklist says only a reboot clears it');
await shoot('w16-05-reboot-only');
setLatch({});
await until('no fault after the reboot', async () => (await gallery())?.state === 'ok', 8000);

// 5. A run the board stops: its result is the trip.
setLatch({ trips: { I1_LOW: 1.0 } });
await workbench('Lab');
await until('Run on the board ready', async () => (await lab()).runDisabled === false, 15000);
await page.$eval('[data-run-list="experiment"]', e => e.scrollIntoView({ block: 'center' }));
await page.click('[data-run-list="experiment"]');
await page.waitForSelector('button:text-is("Switch on and run")', { timeout: 10000 });
await page.click('button:text-is("Switch on and run")');        // the fake Twist's dialog
const result = await until('the run\'s result', () => page.evaluate(() => {
    const b = document.querySelector('[data-run-state]');
    return b && b.dataset.runState !== 'running…' && { state: b.dataset.runState, cls: b.className, title: b.title };
}), 60000);
check(result?.state === 'I_LOW1 trip' && /ownstudio-run-tripped/.test(result.cls), `the result says I_LOW1 trip, in red: ${JSON.stringify(result)}`);
check(result?.title === `${CORE}; clear: PWM off, clearFault()`, 'Core\'s words on hover');
await shoot('w16-06-run-stopped');
await workbench('Lab');
l = await until('Safety red after the trip', async () => { const v = await lab(); return v.safety && !v.safety.ok && v; }, 15000);
check(!!l && l.runDisabled === true, 'after the trip, Run is greyed until Clear');
await shoot('w16-07-after-the-trip');
setLatch({});

check(!errors.length, `no page errors: ${errors.slice(0, 3).join(' | ')}`);
console.log(failures.length ? `failures: ${JSON.stringify(failures)}` : 'failures: []');
await app.close().catch(() => undefined);
process.exit(failures.length ? 1 : 0);
