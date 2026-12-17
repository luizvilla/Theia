// SPDX-License-Identifier: LGPL-2.1-only
// T7 (#37, frame T-8): a board that still holds the TIMING image is never taken for the user's firmware.
//
// 1 Stop pressed during a check: the walk stops, the user's firmware is put back, the firmware match is the user's.
// 2 The cable pulled mid-run, the TIMING image left on the board, then plugged back in (the next connection):
//   the status bar says "TIMING image" in amber, the Twist on the canvas too, the Lab checklist's Firmware is red
//   with "Put my firmware back", and an offer to put it back appears.
// 3 "Put my firmware back": the user's firmware is back, the match and the checklist are green again.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_TIMING_PACE=1.5 run.sh <port> <setup copy> tools/storyboard-shots/t7-timing-image-test.mjs <setup copy> <out>
// The fake Twist only: never a real board; nothing here powers anything.
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep, chooseMenu } from './cdp.mjs';

const [port, setup, shots = '/tmp/t7'] = process.argv.slice(2);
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
const BOARD_FILE = path.join(setup, '.pio', 'ownstudio', 'storyboard-board.json');
const held = () => fs.existsSync(BOARD_FILE) ? JSON.parse(fs.readFileSync(BOARD_FILE, 'utf8')) : {};
const status = () => json(`(() => { const e = [...document.querySelectorAll('#theia-statusBar .element')].find(e => /firmware|TIMING image/.test(e.textContent));
    return e ? { text: e.textContent.trim(), timing: !!e.querySelector('.ownstudio-board-timing') || e.classList.contains('ownstudio-board-timing') } : {}; })()`);
const until = async (read, test, timeout = 20000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(300)) { last = await read(); if (test(last)) { return last; } }
    return last;
};
const firmwareCheck = () => json(`(() => { const b = document.querySelector('[data-check="firmware"]');
    return b ? { ok: b.dataset.ok === 'true', hover: (b.dataset.hover ?? '').replace(/\\s+/g, ' '), action: b.dataset.checkAction ?? '' } : null; })()`);

await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
let st = await until(status, s => /firmware matches/.test(s.text ?? ''), 30000);
check(/firmware matches/.test(st.text ?? ''), `linked, the firmware matches (${st.text})`);

// 1. Stop during the walk: the firmware is put back.
check(await chooseMenu(app, 'Board', 'Timing check'), 'Board › Timing check');
await waitFor(`!!document.querySelector('.ownstudio-timing-dialog [data-timing-start]')`);
await app.clickOn('.ownstudio-timing-dialog [data-timing-start]');
check(!!await waitFor(`document.querySelector('.ownstudio-timing-dialog [data-timing-stepline="walk"]')?.dataset.state === 'running'`, 20000), 'the walk runs');
await app.clickOn('.ownstudio-timing-dialog [data-timing-stop]');
const stopped = await waitFor(`(() => { const r = [...document.querySelectorAll('.ownstudio-timing-dialog [data-timing-stepline]')].map(l => l.dataset.timingStepline + ':' + l.dataset.state);
    return r.includes('restore:done') ? r.join(' ') : ''; })()`, 30000);
check(/walk:failed/.test(stopped ?? '') && /restore:done/.test(stopped ?? ''), `Stop: the walk stops, the firmware is put back (${stopped})`);
check(held().timing === false, 'the fake board holds the user\'s firmware');
await shot('t7-01-stopped.png');
await app.clickOn('.ownstudio-timing-dialog [data-timing-stop]');      // Close
st = await until(status, s => /firmware matches/.test(s.text ?? ''));
check(/firmware matches/.test(st.text ?? ''), `the match is the user's (${st.text})`);

// 2. The cable pulled mid-run, the TIMING image left on the board; then plugged back in (the next connection).
const UNPLUGGED = path.join(setup, '.pio', 'ownstudio', 'storyboard-unplugged');
const user = held();
fs.writeFileSync(UNPLUGGED, '');
st = await until(status, s => !/firmware/.test(s.text ?? ''), 15000);
check(!/firmware/.test(st.text ?? ''), 'the cable pulled: no board');
fs.writeFileSync(BOARD_FILE, JSON.stringify({ timing: true, build: { ...user.build, rSourceHash: `timing:${user.build.rSourceHash.slice(0, 9)}` } }) + '\n');
fs.rmSync(UNPLUGGED);
st = await until(status, s => /TIMING image/.test(s.text ?? ''));
check(/TIMING image$/.test(st.text ?? '') && st.timing, `the status bar says TIMING image, in amber (${st.text})`);
const offer = await waitFor(`[...document.querySelectorAll('.theia-notification-list-item')].map(i => i.textContent).find(t => /holds the TIMING image/.test(t)) ?? ''`, 10000);
check(/Power runs are blocked/.test(offer ?? '') && /Put my firmware back/.test(offer ?? ''), `the offer to put it back (${(offer ?? '').slice(0, 80)}…)`);
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
const fw = await waitFor(`document.querySelector('.react-flow__node[data-id="board"] [data-firmware]')?.dataset.firmware ?? ''`, 10000);
check(fw === 'TIMING image', `the Twist on the canvas says so (${fw})`);
await shot('t7-02-timing-image.png');
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
let fc = await until(firmwareCheck, c => c && !c.ok, 15000);
check(fc && !fc.ok && /TIMING image on the board, not this setup's firmware\. Put it back first\./.test(fc.hover), `the Lab checklist's Firmware is red (${fc?.hover})`);
await shot('t7-03-lab.png');

// 3. Put my firmware back.
const clicked = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.theia-notification-list-item')].find(i => /holds the TIMING image/.test(i.textContent))
    ?.querySelectorAll('button.theia-button'); const p = b && [...b].find(x => x.textContent.trim() === 'Put my firmware back'); if (!p) return false; p.click(); return true; })()`);
check(clicked, 'Put my firmware back, clicked in the offer');
st = await until(status, s => /firmware matches/.test(s.text ?? ''), 30000);
check(/firmware matches/.test(st.text ?? '') && !st.timing, `the user's firmware is back (${st.text})`);
check(held().timing === false && !held().build.rSourceHash.startsWith('timing:'), 'the fake board holds it');
fc = await until(firmwareCheck, c => c && c.ok, 15000);
check(fc?.ok, `the Lab checklist's Firmware is green again (${fc?.hover})`);
await shot('t7-04-back.png');

check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
