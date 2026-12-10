// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W7 (#93, frame 30, Q144, Q294): requirement badges, requirements in a file, on the fake Twist.
//
// A setup without ownstudio/requirements.yaml: no Requirements list in the Design panel, no badge inside the Twist.
// Records are filed (the capture on the board: ripple 0.4 %; the step test on the simulator then on the board:
// settling 4.8 ms, then 8.9 ms) and the file is written with three requirements: Ripple < 1 % on Power, Settling
// < 5 ms on the Controller, Efficiency > 90 % on Measurement (no record). The list shows them met, failed and not
// measured; the badges read 1 ✓ green, 1 ✗ red, 1 – grey. Settling clicked in the list selects the Controller inside
// the board; the Inspector gives 8.9 ms ✗, its record and "Simulated 4.8 ms". main.cpp changed: the measured badges
// turn grey, their verdicts kept. The change committed and the capture run again: Power's badge is green again,
// the Controller's stays grey. The file removed: no list, no badge.
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 run.sh <port> <setup copy> tools/storyboard-shots/requirements-w7-test.mjs <setup copy> <output folder>
// (the fake Twist only: never a real board; nothing here powers anything)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/tmp/w7'] = process.argv.slice(2);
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
const git = (...args) => execFileSync('git', ['-C', setup, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
const MAIN = path.join(setup, 'src/main.cpp');
const FILE = path.join(setup, 'ownstudio/requirements.yaml');
const PANEL = '[id="ownstudio.left.design"]';
const INSPECTOR = '[id="ownstudio.inspector"]';

/** Badges on the inside view: block → [text, colour, stale]. */
const badges = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('.ownstudio-inside-block')]
    .map(b => [b.dataset.block, b.querySelector('[data-requirement-badge]')]).filter(([, g]) => g)
    .map(([id, g]) => [id, [g.dataset.requirementBadge, g.querySelector('rect').style.fill, g.dataset.requirementStale === 'true']])))`).then(JSON.parse);
/** The Design panel's list: id → [state, stale, small text]; null when there is no list. */
const list = () => app.evaluate(`(() => {
    const box = document.querySelector('${PANEL} .ownstudio-requirements');
    if (!box) { return 'null'; }
    return JSON.stringify(Object.fromEntries([...box.querySelectorAll('[data-requirement]')].map(e => [e.dataset.requirement,
        [e.dataset.requirementState, e.dataset.requirementStale === 'true', e.querySelector('small')?.textContent ?? '']])));
})()`).then(JSON.parse);
const until = async (read, test, timeout = 15000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const GREEN = 'rgb(92, 196, 137)', RED = 'rgb(239, 107, 91)', GREY = 'rgb(142, 162, 156)';

function record(campaign, name, target, date, cases) {
    const out = path.join(setup, 'ownstudio/records', campaign, `${name}-${target}`);
    fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, 'record.json'), JSON.stringify({ procedure: name.toUpperCase(), level: 'L1', target, date,
        verdict: 'PASS', mission: { commit: git('rev-parse', 'HEAD'), dirty: false }, cases }, undefined, 2) + '\n');
}
const ripple = measured => ({ id: 'CAPTURE.ripple', title: 'Output ripple', criterion: 'information only', verdict: 'INFO', measured, unit: '%' });
const settling = (measured, passed) => ({ id: 'CHECK.1', title: 'settling is 5 ms ± 0 ms', criterion: 'within ± 0 ms', measured, expected: 5, unit: 'ms', passed });
const REQUIREMENTS = `# W7 test: three requirements, one per block, as frame 30 draws them.
requirements:
  - {id: REQ-RIPPLE, title: Ripple < 1 %, block: power, below: 1, unit: "%", verified_by: [capture/CAPTURE.ripple]}
  - {id: REQ-SETTLE, title: Settling < 5 ms, block: controller, below: 5, unit: ms, verified_by: [step-test/CHECK.1]}
  - {id: REQ-EFF, title: Efficiency > 90 %, block: measurement, above: 90, unit: "%", verified_by: [efficiency/EFF]}
`;

check(!fs.existsSync(FILE), 'the setup has no requirements.yaml');
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
await waitFor(`!!document.querySelector('${PANEL} [data-sheet]')`, 20000);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-view')`), 'double-clicking the Twist opens its inside');
await sleep(1500);
check(await list() === null, 'without requirements.yaml: no Requirements list in the Design panel');
check(JSON.stringify(await badges()) === '{}', 'without requirements.yaml: no badge on any block');
await shot('w7-01-no-requirements.png');

// Records first (as runs would file them), then the file.
record('2026-12-05_a_030000', 'step-test', 'simulator', '2026-12-05T03:00:00+01:00', [settling(4.8, true)]);
record('2026-12-05_a_031200', 'step-test', 'board', '2026-12-05T03:12:00+01:00', [settling(8.9, false)]);
record('2026-12-05_a_032000', 'capture', 'board', '2026-12-05T03:20:00+01:00', [ripple(0.4)]);
fs.writeFileSync(FILE, REQUIREMENTS);
let l = await until(list, x => x && Object.keys(x).length === 3);
check(l && JSON.stringify(Object.keys(l)) === '["REQ-RIPPLE","REQ-SETTLE","REQ-EFF"]', `the list shows the file's three requirements in order (${JSON.stringify(l)})`);
check(l?.['REQ-RIPPLE']?.[0] === 'pass' && l['REQ-RIPPLE'][2] === 'met · 0.4 %', `Ripple < 1 %: met · 0.4 % (${JSON.stringify(l?.['REQ-RIPPLE'])})`);
check(l?.['REQ-SETTLE']?.[0] === 'fail' && l['REQ-SETTLE'][2] === '8.9 ms', `Settling < 5 ms: failed at 8.9 ms, the latest record (board) (${JSON.stringify(l?.['REQ-SETTLE'])})`);
check(l?.['REQ-EFF']?.[0] === 'none' && l['REQ-EFF'][2] === 'not measured', `Efficiency > 90 %: not measured (${JSON.stringify(l?.['REQ-EFF'])})`);
let b = await until(badges, x => Object.keys(x).length === 3);
check(JSON.stringify(b.power) === JSON.stringify(['1 ✓', GREEN, false]), `Power's badge: 1 ✓ green (${JSON.stringify(b.power)})`);
check(JSON.stringify(b.controller) === JSON.stringify(['1 ✗', RED, false]), `the Controller's badge: 1 ✗ red (${JSON.stringify(b.controller)})`);
check(JSON.stringify(b.measurement) === JSON.stringify(['1 –', GREY, false]), `Measurement's badge: 1 – grey (${JSON.stringify(b.measurement)})`);
check(!b.driver && !b.feeder, 'no badge on a block without requirements');

// Settling clicked in the list: the Controller selected, its requirement in the Inspector.
await app.clickOn(`${PANEL} [data-requirement="REQ-SETTLE"]`);
check(await waitFor(`document.querySelector('.ownstudio-canvas-inside')?.dataset.selectedBlock === 'controller'`), 'Settling clicked in the list selects the Controller inside the board');
const row = await waitFor(`(() => { const r = document.querySelector('${INSPECTOR} [data-requirement-row="REQ-SETTLE"]');
    return r && JSON.stringify([r.querySelector('span').textContent, r.querySelector('b').textContent, getComputedStyle(r.querySelector('b')).color,
        document.querySelector('${INSPECTOR} [data-requirement-record="REQ-SETTLE"]')?.textContent ?? '']); })()`).then(x => x && JSON.parse(x));
check(row && row[0] === 'Settling < 5 ms' && row[1] === '8.9 ms ✗' && row[2] === RED, `the Inspector: Settling < 5 ms, 8.9 ms ✗ in red (${JSON.stringify(row)})`);
check(row && /^Last record: step-test 05 Dec \d\d:12, measured\. Simulated 4\.8 ms\.$/.test(row[3]), `its record and the simulator's value: "${row?.[3]}"`);
check(!await app.evaluate(`!!document.querySelector('${INSPECTOR} [data-requirement-row="REQ-RIPPLE"]')`), "Power's requirement is not in the Controller's Inspector");
await shot('w7-02-badges-and-list.png');
await app.clickOn('.ownstudio-inside-block[data-block="power"]');
check(await waitFor(`document.querySelector('${INSPECTOR} [data-requirement-row="REQ-RIPPLE"] b')?.textContent === '0.4 % ✓'`), "Power's Inspector: Ripple < 1 %, 0.4 % ✓");

// The setup changes after the records: their verdicts turn grey.
fs.writeFileSync(MAIN, fs.readFileSync(MAIN, 'utf8') + '\n// W7 test: a change after the records\n');
b = await until(badges, x => x.power?.[2] && x.controller?.[2]);
check(JSON.stringify(b.power) === JSON.stringify(['1 ✓', GREY, true]), `main.cpp changed: Power's badge grey, its verdict kept (${JSON.stringify(b.power)})`);
check(JSON.stringify(b.controller) === JSON.stringify(['1 ✗', GREY, true]), `the Controller's badge grey too (${JSON.stringify(b.controller)})`);
check(JSON.stringify(b.measurement) === JSON.stringify(['1 –', GREY, false]), `Measurement's (no record) unchanged (${JSON.stringify(b.measurement)})`);
l = await list();
check(l?.['REQ-RIPPLE']?.[1] && l['REQ-RIPPLE'][2].includes('before the last change'), `the list says it too (${JSON.stringify(l?.['REQ-RIPPLE'])})`);
check(await waitFor(`/The setup changed since/.test(document.querySelector('${INSPECTOR} [data-requirement-record="REQ-RIPPLE"]')?.textContent ?? '')`),
    'the Inspector says the setup changed since');
await shot('w7-03-stale.png');

// The change committed, the capture run again: Power's verdict is current again; the Controller's stays grey.
git('commit', '-qam', 'test: the change after the records');
record('2026-12-05_b_040000', 'capture', 'board', '2026-12-05T04:00:00+01:00', [ripple(0.5)]);
b = await until(badges, x => x.power && !x.power[2]);
check(JSON.stringify(b.power) === JSON.stringify(['1 ✓', GREEN, false]), `the capture run again: Power's badge green again (${JSON.stringify(b.power)})`);
check(b.controller?.[2] === true, `the step test not run again: the Controller's stays grey (${JSON.stringify(b.controller)})`);
await shot('w7-04-run-again.png');

// The file removed: nothing.
fs.unlinkSync(FILE);
l = await until(list, x => x === null);
check(l === null, 'requirements.yaml removed: no list');
b = await until(badges, x => Object.keys(x).length === 0);
check(Object.keys(b).length === 0, `and no badge (${JSON.stringify(b)})`);
check(!exceptions.length, `no exceptions in the window (${exceptions.slice(0, 3).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
