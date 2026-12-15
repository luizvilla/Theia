// SPDX-License-Identifier: LGPL-2.1-only
// W9 (#95, Q296), W18 (#122, frame 66): the calibration each sensor uses, as the board publishes it, in the measurement
// block's Inspector, as a tile per sensor: four cases (gain, offset, origin, date), the values on hover.
//
// The fake Twist's memory (OWNSTUDIO_STORYBOARD_SENSORS) holds V1_LOW calibrated on 09 Dec; the others have none.
// Linked: the Twist's inside, the measurement block selected, V1_LOW's tile is green "Board 09/12" with "gain 0.0437"
// on hover, V2_LOW's grey "Core --/--" ("Core defaults, never calibrated" on hover), the heading counts 1/6 and says
// "the board's, read after its last upload or link" on hover. Pointing at a case shows one hover, the case's.
// Then the memory changes (V1_LOW erased, V2_LOW calibrated on 10 Dec) and the setup is uploaded again: the tiles
// follow the board without a click. Last, a click on V1_LOW's tile opens Calibrate sensors with V1_LOW chosen.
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
/** The Inspector's sensor tiles: name → { state, cases (text), hovers }, and the heading's count and hover. */
const tiles = () => app.evaluate(`JSON.stringify({ head: document.querySelector('${INSPECTOR} [data-sensors-head]')?.dataset.hover ?? '',
    count: document.querySelector('${INSPECTOR} [data-sensors-count]')?.textContent ?? '',
    tiles: Object.fromEntries([...document.querySelectorAll('${INSPECTOR} [data-sensor]')].map(t => [t.dataset.sensor, { state: t.dataset.sensorState,
        hover: t.dataset.hover, cases: [...t.querySelectorAll('[data-case]')].map(c => c.textContent).join(' '),
        hovers: Object.fromEntries([...t.querySelectorAll('[data-case]')].map(c => [c.dataset.case, c.dataset.hover])) }])) })`).then(JSON.parse);
const BOARD_S = "the board's, read after its last upload or link";
/** Moves the pointer onto an element, as a hand does; returns the text of every Theia hover shown. */
const pointAt = async selector => {
    const at = await app.evaluate(`(() => { const r = document.querySelector('${selector}')?.getBoundingClientRect();
        return r && { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    if (!at) { return []; }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x - 40, y: at.y - 200 });
    await sleep(300);
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await waitFor(`!!document.querySelector('.theia-hover')?.innerText.trim()`, 5000);
    await sleep(800);
    return app.evaluate(`JSON.stringify([...document.querySelectorAll('.theia-hover')].filter(h => h.offsetParent || h.getClientRects().length)
        .map(h => h.innerText.trim()))`).then(JSON.parse);
};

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
let r = await until(tiles, x => x.head.includes(BOARD_S) && x.tiles.V1_LOW?.state === 'board', 30000);
check(r.head.includes(BOARD_S), `linked: the heading's hover says the board's (${r.head})`);
check(r.count === '1/6', `the heading counts one calibrated of six (${r.count})`);
const v1 = r.tiles.V1_LOW, v2 = r.tiles.V2_LOW, i1 = r.tiles.I1_LOW;
check(v1?.state === 'board' && v1.cases === 'gain offset Board 09/12', `V1_LOW: green, Board 09/12 (${JSON.stringify(v1)})`);
check(v1?.hovers.gain === 'gain 0.0437 · Core default 0.045' && v1.hovers.offset === 'offset −89.1 · Core default −92.2'
    && v1.hovers.date === 'Calibrated 09 Dec', `V1_LOW's hovers: the board's stored calibration (${JSON.stringify(v1?.hovers)})`);
check(v2?.state === 'core' && v2.cases === 'gain offset Core --/--' && v2.hovers.origin === 'Core defaults, never calibrated',
    `V2_LOW: grey, Core --/--, never calibrated on hover (${JSON.stringify(v2)})`);
check(i1?.state === 'core' && i1.hovers.gain === 'gain 0.005 · Core default', `I1_LOW: the devicetree's too (${JSON.stringify(i1)})`);
check(!(await app.evaluate(`!!document.querySelector('${INSPECTOR} [data-field-label="V1_LOW"], ${INSPECTOR} [data-field-label="Calibration"]')`)),
    'no sentence rows for the sensors any more');
const layout = await app.evaluate(`JSON.stringify((() => { const t = [...document.querySelectorAll('${INSPECTOR} [data-sensor]')].map(e => e.getBoundingClientRect());
    return { sameRow: Math.abs(t[0].y - t[1].y) < 2, side: t[1].x > t[0].x + t[0].width - 2 }; })())`).then(JSON.parse);
check(layout.sameRow && layout.side, `two tiles per row (${JSON.stringify(layout)})`);
let shown = await pointAt(`${INSPECTOR} [data-sensor="V1_LOW"] [data-case="gain"]`);
check(shown.length === 1 && shown[0] === 'gain 0.0437 · Core default 0.045', `pointing at V1_LOW's gain: one hover, the case's (${JSON.stringify(shown)})`);
await shot('w9-01-board-calibration.png');
shown = await pointAt(`${INSPECTOR} [data-sensor="V2_LOW"] .ownstudio-sensor-name`);
check(shown.length === 1 && shown[0] === 'Click: calibrate V2_LOW with Calibrate sensors', `pointing at V2_LOW's name: the tile's hover (${JSON.stringify(shown)})`);

// The memory changes, the setup is uploaded again: the Inspector reads the board again.
fs.writeFileSync(sensorsFile, JSON.stringify({ errors: {}, stored: { V2_LOW: { gain: 0.0452, offset: -91.3, date: '2026-12-10', origin: 'user' } } }));
check(await chooseMenu(app, 'Board', 'Build and flash'), 'Board › Build and flash (fake PlatformIO and mcumgr)');
if (await waitFor(`!!document.querySelector('.dialogOverlay .theia-button.main')`, 5000)) {
    await app.clickOn('.dialogOverlay .theia-button.main');
}
r = await until(tiles, x => x.tiles.V2_LOW?.state === 'board', 90000);
check(r.tiles.V2_LOW?.cases === 'gain offset Board 10/12' && r.tiles.V2_LOW.hovers.gain === 'gain 0.0452 · Core default 0.045',
    `after the upload, V2_LOW: its new calibration (${JSON.stringify(r.tiles.V2_LOW)})`);
check(r.tiles.V1_LOW?.state === 'core' && r.tiles.V1_LOW.cases === 'gain offset Core --/--', `after the upload, V1_LOW: erased, the devicetree's (${JSON.stringify(r.tiles.V1_LOW)})`);
check(r.head.includes(BOARD_S) && r.count === '1/6', `the heading unchanged (${r.count}, ${r.head})`);
check(await app.evaluate(`document.querySelector('.ownstudio-canvas-inside')?.dataset.selectedBlock === 'measurement'`), 'the measurement block still selected');
await shot('w9-02-after-upload.png');

// A click on a tile opens Calibrate sensors on that sensor.
await app.clickOn(`${INSPECTOR} [data-sensor="V1_LOW"] .ownstudio-sensor-name`);
const chosen = await waitFor(`document.querySelector('[id="ownstudio.calibration"] [data-cal-sensor].ownstudio-selected')?.dataset.calSensor`, 20000);
check(chosen === 'V1_LOW', `a click on V1_LOW's tile opens Calibrate sensors with V1_LOW chosen (${chosen})`);
await shot('w9-03-tile-opens-calibration.png');

check(!exceptions.length, `no exceptions in the window (${exceptions.slice(0, 3).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
