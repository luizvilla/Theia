// SPDX-License-Identifier: LGPL-2.1-only
// T5 (#35, frame T-6): a CodeLens above each OWN_TIMING("…") line says what the section cost in the newest Timing check.
//
// 1 The setup's critical task gets two sections (observer in double, pi_loop); a Timing check runs on the fake Twist.
// 2 In Code, main.cpp: above OWN_TIMING("observer") the lens reads "⏱ observer · mean … · worst … · NN % of budget",
//   the values those of the newest record (the slowest state); pi_loop has its own.
// 3 A click on the lens opens the Timing tab with the section selected and its rows in the Inspector.
// 4 double → float, another check: the lens follows the newest record, with the step from the run before
//   (equal to the difference of the two records).
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD=1 run.sh <port> <setup copy> tools/storyboard-shots/t5-codelens-test.mjs <setup copy> <output folder>
// The fake Twist only: never a real board; nothing here powers anything.
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep, chooseMenu, buildAndFlash } from './cdp.mjs';

const [port, setup, shots = '/tmp/t5'] = process.argv.slice(2);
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
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const key = async (k, modifiers = 0, code = k) => {
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code, modifiers,
            windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : (k === 'Enter' ? 13 : 0) });
    }
};
const TAB = '[id="ownstudio.timing"]';
// The editor in view: other workbenches keep their own editors, hidden.
const EDITOR = `[...document.querySelectorAll('#theia-main-content-panel .monaco-editor')].find(e => e.offsetParent && e.getBoundingClientRect().height > 100)`;
const INSPECTOR = '[id="ownstudio.inspector"]';

// What the lens should say, from a record on disk: the state where the section's worst is highest.
const expected = (record, name, before) => {
    let best;
    for (const state of record.states) {
        const seg = record.segments[state]?.find(s => s.name === name);
        if (seg && (!best || (seg.worst_us ?? seg.mean_us) > (best.worst_us ?? best.mean_us))) { best = seg; }
    }
    const worst = best.worst_us ?? best.mean_us;
    let text = `⏱ ${name} · mean ${best.mean_us.toFixed(1)} µs · worst ${worst.toFixed(1)} µs · ${Math.round(worst / record.budget_us * 100)} % of budget`;
    if (before) {
        const step = best.mean_us - expected.mean(before, name);
        if (Math.abs(step) >= 0.05) { text += ` · ${step < 0 ? '−' : '+'}${Math.abs(step).toFixed(1)} µs`; }
    }
    return text;
};
expected.mean = (record, name) => {
    let best;
    for (const state of record.states) {
        const seg = record.segments[state]?.find(s => s.name === name);
        if (seg && (!best || (seg.worst_us ?? seg.mean_us) > (best.worst_us ?? best.mean_us))) { best = seg; }
    }
    return best.mean_us;
};
const records = () => {
    const root = path.join(setup, 'ownstudio', 'reports', 'timing');
    return fs.existsSync(root) ? fs.readdirSync(root).sort().map(d => JSON.parse(fs.readFileSync(path.join(root, d, 'timing.json'), 'utf8'))) : [];
};

/** Builds and flashes the code, runs a Timing check through the dialog and waits for its record in the Timing tab. */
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

const lenses = () => app.evaluate(`JSON.stringify([...(${EDITOR})?.querySelectorAll('.codelens-decoration') ?? []].map(d => d.textContent.trim()).filter(t => t.startsWith('⏱')))`).then(JSON.parse);

// 1. Two sections in the critical task, then a check.
const main = path.join(setup, 'src', 'main.cpp');
const original = fs.readFileSync(main, 'utf8');
const sections = type => `void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n        ${type} x_hat[4] = {0};\n        x_hat[0] += 1.0;\n        x_hat[1] += x_hat[0];\n        x_hat[2] += x_hat[1];\n        x_hat[3] += x_hat[2];\n        x_hat[0] *= x_hat[3];\n    }\n    {   OWN_TIMING("pi_loop");\n        float e = 0.1f;\n        e *= 2.0f;\n    }\n`;
check(original.includes('void loop_critical_task()\n{\n'), 'the setup has a critical task to add sections to');
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', sections('double')));
const observerLine = fs.readFileSync(main, 'utf8').split('\n').findIndex(l => l.includes('OWN_TIMING("observer")')) + 1;
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
const first = await timingCheck();
check(!!first, `a Timing check ran (${first})`);

// 2. In Code, main.cpp at the observer: the lenses.
await app.clickOn('[id="shell-tab-ownstudio.left.code"]');
await sleep(1500);
if (!await app.evaluate(`!!document.querySelector('[data-file="src/main.cpp"]')?.getClientRects().length`)) {
    await key('p', 2, 'KeyP'); await sleep(1200);
    await app.send('Input.insertText', { text: 'src/main.cpp' }); await sleep(2500);
    await key('Enter'); await sleep(2500);
} else {
    await app.evaluate(`document.querySelector('[data-file="src/main.cpp"]').click()`);
    await sleep(1800);
}
// Go to the observer's line: focus the editor, then Quick Open ":<line>".
const scrollTo = async line => {
    const at = await app.evaluate(`(() => { const r = (${EDITOR}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 40 }; })()`);
    await app.click(at.x, at.y);
    await sleep(400);
    await key('p', 2, 'KeyP'); await sleep(1000);
    await app.send('Input.insertText', { text: `:${line + 6}` }); await sleep(800);
    await key('Enter'); await sleep(1500);
};
await waitFor(`!!(${EDITOR})?.querySelector('.view-lines')`);
await scrollTo(observerLine);
let record = records().at(-1);
let want = [expected(record, 'observer'), expected(record, 'pi_loop')];
let got = await (async () => { for (const end = Date.now() + 15000; Date.now() < end; await sleep(300)) { const l = await lenses(); if (l.length >= 2) { return l; } } return lenses(); })();
check(got[0] === want[0], `above OWN_TIMING("observer"): ${got[0]} (record: ${want[0]})`);
check(got[1] === want[1], `above OWN_TIMING("pi_loop"): ${got[1]} (record: ${want[1]})`);
check(/% of budget$/.test(got[0] ?? '') && Number((got[0] ?? '').match(/(\d+) % of budget/)?.[1]) > 100, 'the observer, in double, is over the budget alone');
await shot('t5-01-lens.png');

// 3. A click on the lens: the Timing tab, the section selected, its rows in the Inspector.
const lensAt = await app.evaluate(`(() => { const a = [...(${EDITOR}).querySelectorAll('.codelens-decoration a')].find(a => a.textContent.includes('⏱ observer'));
    const r = a?.getBoundingClientRect(); const e = (${EDITOR}).getBoundingClientRect();
    return r && r.y > e.y && r.bottom < e.bottom && { x: r.x + 20, y: r.y + r.height / 2 }; })()`);
check(!!lensAt, 'the observer\'s lens is in view');
if (lensAt) { await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: lensAt.x, y: lensAt.y }); await sleep(300); await app.click(lensAt.x, lensAt.y); }
const selected = await waitFor(`!!document.querySelector('${TAB} [data-timing-segment="observer"].selected') && !!document.querySelector('${TAB}').offsetParent`);
check(!!selected, 'the click opens the Timing tab with observer selected');
const section = await waitFor(`[...document.querySelectorAll('${INSPECTOR} [data-field-label]')].find(r => r.dataset.fieldLabel === 'Section')?.textContent ?? ''`, 5000);
check(/OWN_TIMING\("observer"\)/.test(section ?? ''), `the Inspector shows the section (${section})`);
await shot('t5-02-opened.png');

// 4. double → float, another check: the lens follows, with the step from the run before.
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', sections('float')));
await sleep(1500);
const second = await timingCheck();
check(!!second && second !== first, `a second check (${second})`);
await app.clickOn('[id="shell-tab-ownstudio.left.code"]');
await sleep(1500);
await scrollTo(observerLine);
const [older, newer] = records().slice(-2);
record = newer;
if (!older || !newer) { console.log('FAIL two records expected'); process.exit(1); }
want = [expected(newer, 'observer', older), expected(newer, 'pi_loop', older)];
got = await (async () => { for (const end = Date.now() + 15000; Date.now() < end; await sleep(300)) { const l = await lenses(); if (l[0] === want[0]) { return l; } } return lenses(); })();
check(got[0] === want[0], `the lens follows the newest record with its step: ${got[0]} (records: ${want[0]})`);
const step = Number((got[0] ?? '').match(/· ([−+])(\d+\.\d) µs$/)?.slice(1).join('').replace('−', '-'));
check(Math.abs(step - (expected.mean(newer, 'observer') - expected.mean(older, 'observer'))) < 0.051 && step < 0,
    `the step equals the difference of the two records (${step} µs)`);
check(got[1] === want[1], `pi_loop did not move: no step (${got[1]})`);
await shot('t5-03-after.png');

fs.writeFileSync(main, original);
check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
