// SPDX-License-Identifier: LGPL-2.1-only
// T6 (#36, frame T-7): every Timing check is a timeline dot; the next run is drawn paired with the one before.
//
// 1 An observer in double, a Timing check: a stopwatch dot, red (its verdict FAIL).
// 2 double → float, another check: a green stopwatch dot; the Timing tab pairs each state with the run before
//   (faded bar above, "before NN.N"), and the step at the right equals the difference of the two records.
// 3 "Compare with…" lists the earlier run and pairs with the one picked.
// 4 Restoring the red dot brings its record back in the Timing tab (with its code).
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD=1 run.sh <port> <setup copy> tools/storyboard-shots/t6-timing-dots-test.mjs <setup copy> <output folder>
// The fake Twist only: never a real board; nothing here powers anything.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connect, waitForWindow, sleep, chooseMenu, buildAndFlash } from './cdp.mjs';

const [port, setup, shots = '/tmp/t6'] = process.argv.slice(2);
if (!process.env.OWNSTUDIO_STORYBOARD_BOARD) { console.log('FAIL OWNSTUDIO_STORYBOARD_BOARD must be set: the fake Twist only'); process.exit(2); }
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(4000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const waitFor = async (expression, timeout = 15000) => {
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(150)) {
        const value = await app.evaluate(expression).catch(() => undefined);
        if (value) { return value; }
    }
    return undefined;
};
const json = expression => app.evaluate(`JSON.stringify(${expression})`).then(JSON.parse);
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8', env }).trim();
const key = async (k, code = k) => {
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: k === 'Enter' ? 13 : 0 });
    }
};
const TAB = '[id="ownstudio.timing"]';
const TIMELINE = '#ownstudio\\\\.timeline';
const load = folder => JSON.parse(fs.readFileSync(path.join(folder, 'timing.json'), 'utf8'));
const mean = segs => segs.reduce((a, s) => a + s.mean_us, 0);

const timingCheck = async () => {
    const before = await app.evaluate(`document.querySelector('${TAB} [data-timing-record]')?.dataset.timingRecord ?? ''`);
    // A Timing check starts only on a board that runs the setup's last build: the edited code is built and flashed first.
    const flashed = await buildAndFlash(app, setup);
    check(!!flashed, `Board › Build and flash: the board runs the edited code (${flashed})`);
    check(await chooseMenu(app, 'Board', 'Timing check'), 'Board › Timing check');
    await waitFor(`!!document.querySelector('.ownstudio-timing-dialog [data-timing-start]')`);
    await app.clickOn('.ownstudio-timing-dialog [data-timing-start]');
    return waitFor(`(() => { const r = document.querySelector('${TAB} [data-timing-record]')?.dataset.timingRecord;
        return r && r !== ${JSON.stringify(before)} && !document.querySelector('.ownstudio-timing-dialog') ? r : ''; })()`, 60000);
};
/** The timing dots on the current line: commit, verdict, the icon's colour. */
const dots = () => json(`[...document.querySelectorAll('${TIMELINE} [data-current] [data-event="timing"], ${TIMELINE} [data-event="timing"]')]
    .filter((d, i, all) => all.findIndex(x => x.dataset.commit === d.dataset.commit) === i)
    .map(d => ({ commit: d.dataset.commit, verdict: d.dataset.verdict, colour: d.querySelector('.ownstudio-timeline-icon')?.getAttribute('stroke'), title: d.title }))`);

const main = path.join(setup, 'src', 'main.cpp');
const original = fs.readFileSync(main, 'utf8');
const observer = type => `void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n        ${type} x_hat[4] = {0};\n        x_hat[0] += 1.0;\n        x_hat[1] += x_hat[0];\n        x_hat[2] += x_hat[1];\n        x_hat[3] += x_hat[2];\n        x_hat[0] *= x_hat[3];\n    }\n`;
check(original.includes('void loop_critical_task()\n{\n'), 'the setup has a critical task');
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);

// 1. In double: a red stopwatch.
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer('double')));
const first = await timingCheck();
check(!!first, `a first check (${first})`);
let d = await (async () => { for (const end = Date.now() + 15000; Date.now() < end; await sleep(300)) { const x = await dots(); if (x.length >= 1) { return x; } } return dots(); })();
const red = d.at(-1);
check(d.length === 1 && red.verdict === 'FAIL' && red.colour === '#ef6b5b', `a red stopwatch dot (${JSON.stringify(red)})`);
check(/^Timing check ✕ · ✕ RUN: worst tick/.test(red?.title ?? ''), `its hover says so (${(red?.title ?? '').split('\n')[0]})`);
check(git('log', '-1', '--format=%(trailers:key=OwnStudio-Record,valueonly)') === path.relative(setup, first), 'the dot names its record');
await shot('t6-01-red-dot.png');

// 2. In float: a green stopwatch, the runs paired.
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer('float')));
await sleep(1000);
const second = await timingCheck();
check(!!second && second !== first, `a second check (${second})`);
d = await (async () => { for (const end = Date.now() + 15000; Date.now() < end; await sleep(300)) { const x = await dots(); if (x.length >= 2) { return x; } } return dots(); })();
const green = d.at(-1);
check(d.length === 2 && green.verdict === 'PASS' && green.colour === '#5cc489', `a green stopwatch dot (${JSON.stringify(green)})`);
const [older, newer] = [load(first), load(second)];
const paired = await json(`(() => { const b = document.querySelector('${TAB} [data-timing-compared]');
    return { compared: b?.dataset.timingCompared, pill: document.querySelector('${TAB} [data-timing-pill]')?.textContent,
        sub: document.querySelector('${TAB} [data-timing-sub]')?.textContent,
        states: [...document.querySelectorAll('${TAB} [data-timing-state]')].map(g => ({ state: g.dataset.timingState, step: g.dataset.timingStep,
            faded: !!g.querySelector('[data-timing-faded]'), delta: g.querySelector('[data-timing-delta]')?.textContent })) }; })()`);
check(paired.compared === first && paired.pill === '✓ fits', `the tab pairs the new run with the one before (${paired.pill}, ${paired.sub})`);
for (const s of paired.states) {
    const diff = mean(newer.segments[s.state]) - mean(older.segments[s.state]);
    check(s.faded && Math.abs(Number(s.step) - diff) < 0.051 && s.delta === `${diff < 0 ? '−' : '+'}${Math.abs(diff).toFixed(1)} µs`,
        `${s.state}: the faded bar above, the step ${s.delta} equals the difference of the records (${diff.toFixed(2)})`);
}
await shot('t6-02-paired.png');

// 3. Compare with…: the earlier run.
await app.clickOn(`${TAB} [data-timing-compare]`);
const items = await waitFor(`(() => { const l = [...document.querySelectorAll('.quick-input-widget .monaco-list-row')].map(r => r.textContent.trim()); return l.length ? JSON.stringify(l) : ''; })()`, 8000);
const listed = items ? JSON.parse(items) : [];
check(listed.length === 1 && /^✕ \d{4}-\d\d-\d\d \d\d:\d\d · [0-9a-f]{7}/.test(listed[0]), `Compare with… lists the earlier run (${listed.join(' | ')})`);
await key('Enter');
check(await waitFor(`document.querySelector('${TAB} [data-timing-compared]')?.dataset.timingCompared === ${JSON.stringify(first)}`, 5000), 'the run picked is the one compared');

// 4. Restore the red dot: its record comes back.
await app.clickOn(`#ownstudio\\.timeline [data-commit="${red.commit}"]`);
await waitFor(`!!document.querySelector('[data-preview] [data-action="restore"]')`, 20000);
await app.clickOn('[data-preview] [data-action="restore"]');
const head = await (async () => { for (const end = Date.now() + 20000; Date.now() < end; await sleep(300)) { if (git('rev-parse', 'HEAD') === red.commit) { return true; } } return false; })();
check(head, `the red dot restored (${red.commit.slice(0, 7)})`);
const back = await waitFor(`(() => { const b = document.querySelector('${TAB} [data-timing-record]'); return b?.dataset.timingRecord === ${JSON.stringify(first)} ? b.dataset.timingVerdict : ''; })()`, 20000);
check(back === 'FAIL', `the Timing tab shows its record again (${back})`);
check(fs.readFileSync(main, 'utf8').includes('double x_hat'), 'with its code (double)');
await shot('t6-03-restored.png');

check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
