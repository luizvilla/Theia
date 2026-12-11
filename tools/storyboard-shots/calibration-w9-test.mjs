// SPDX-License-Identifier: LGPL-2.1-only
// W9 (#95, Q296): the calibration each sensor uses, as the board publishes it, in the measurement block's Inspector.
//
// The fake Twist's memory (OWNSTUDIO_STORYBOARD_SENSORS) holds V1_LOW calibrated on 09 Dec; the others have none.
// Linked: the Twist's inside, the measurement block selected, the Inspector gives V1_LOW "gain 0.0437 · offset −89.1 ·
// calibrated 09 Dec", V2_LOW the devicetree's values "Core defaults, never calibrated", and the Calibration row
// "the board's, read after its last upload or link". Then the memory changes (V1_LOW erased, V2_LOW calibrated on
// 10 Dec) and the setup is uploaded again: the Inspector follows the board without being clicked again.
//
// Usage: node calibration-w9-test.mjs prepare <sensors.json>      (before the app starts: the board links at once)
//        OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_SENSORS=<sensors.json> \
//          run.sh <port> <setup copy> tools/storyboard-shots/calibration-w9-test.mjs <setup copy> <output folder>
// (the fake Twist only: never a real board; nothing here powers anything).
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep, chooseMenu } from './cdp.mjs';

// The board's memory before the link: V1_LOW calibrated on 09 Dec (frame 38's values).
if (process.argv[2] === 'prepare') {
    fs.writeFileSync(process.argv[3], JSON.stringify({ errors: {}, stored: { V1_LOW: { gain: 0.0437, offset: -89.1, date: '2026-12-09', origin: 'user' } } }));
    process.exit(0);
}
const [port, , shots = '/tmp/w9'] = process.argv.slice(2);
const sensorsFile = process.env.OWNSTUDIO_STORYBOARD_SENSORS;
if (!sensorsFile) { console.error('OWNSTUDIO_STORYBOARD_SENSORS is not set'); process.exit(2); }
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
const until = async (read, test, timeout = 15000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const INSPECTOR = '[id="ownstudio.inspector"]';
/** The Inspector's rows: label → value. */
const rows = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('${INSPECTOR} [data-field-label]')]
    .map(r => [r.dataset.fieldLabel, r.querySelector('b')?.textContent ?? ''])))`).then(JSON.parse);
const BOARD_S = "the board's, read after its last upload or link";
const NEVER = /^gain 0\.045 · offset −92\.2 · Core defaults, never calibrated$/;

await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-view')`), 'double-clicking the Twist opens its inside');
await waitFor(`!!document.querySelector('.ownstudio-inside-block[data-block="measurement"]')`);
await sleep(1500);
// This computer's file-watching warnings (inotify instances used by other programs) would cover the block.
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
await sleep(500);
await app.clickOn('.ownstudio-inside-block[data-block="measurement"]');
check(await waitFor(`document.querySelector('.ownstudio-canvas-inside')?.dataset.selectedBlock === 'measurement'`), 'the measurement block selected');
let r = await until(rows, x => x.Calibration === BOARD_S, 30000);
check(r.Calibration === BOARD_S, `linked: the Calibration row says the board's (${r.Calibration})`);
check(r.V1_LOW === 'gain 0.0437 · offset −89.1 · calibrated 09 Dec', `V1_LOW: the board's stored calibration (${r.V1_LOW})`);
check(NEVER.test(r.V2_LOW ?? ''), `V2_LOW: the devicetree's, never calibrated (${r.V2_LOW})`);
check(r.I1_LOW === 'gain 0.005 · offset −10 · Core defaults, never calibrated', `I1_LOW: the devicetree's too (${r.I1_LOW})`);
await shot('w9-01-board-calibration.png');

// The memory changes, the setup is uploaded again: the Inspector reads the board again.
fs.writeFileSync(sensorsFile, JSON.stringify({ errors: {}, stored: { V2_LOW: { gain: 0.0452, offset: -91.3, date: '2026-12-10', origin: 'user' } } }));
check(await chooseMenu(app, 'Board', 'Build and flash'), 'Board › Build and flash (fake PlatformIO and mcumgr)');
if (await waitFor(`!!document.querySelector('.dialogOverlay .theia-button.main')`, 5000)) {
    await app.clickOn('.dialogOverlay .theia-button.main');
}
r = await until(rows, x => /calibrated 10 Dec/.test(x.V2_LOW ?? ''), 90000);
check(r.V2_LOW === 'gain 0.0452 · offset −91.3 · calibrated 10 Dec', `after the upload, V2_LOW: its new calibration (${r.V2_LOW})`);
check(NEVER.test(r.V1_LOW ?? ''), `after the upload, V1_LOW: erased, the devicetree's (${r.V1_LOW})`);
check(r.Calibration === BOARD_S, `the Calibration row unchanged (${r.Calibration})`);
check(await app.evaluate(`document.querySelector('.ownstudio-canvas-inside')?.dataset.selectedBlock === 'measurement'`), 'the measurement block still selected');
await shot('w9-02-after-upload.png');

check(!exceptions.length, `no exceptions in the window (${exceptions.slice(0, 3).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
