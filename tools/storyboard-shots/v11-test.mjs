// SPDX-License-Identifier: LGPL-2.1-only
// V11 (#79, frame 23, Q261): predicted, simulated, measured: one table beside the curves, and a sentence only where a
// difference is larger than the noise. On a copy of Luiz's trial (its L is a what-if, 83.1 µH), in the Lab:
// 1. A capture on the storyboard's fake Twist (no board is touched): the result shows the what-if notice, and the table
//    with Predicted and Measured; Measured's ripple says "not resolved" (the scope samples every 100 µs).
// 2. "Simulate at these conditions": the table gains Simulated, its ripple a number in mV. Each cell is what
//    step-table.js computes from the two records' waveform.csv; each sentence shown is a difference larger than the noise.
//   OWNSTUDIO_STORYBOARD_BOARD=1 tools/storyboard-shots/run.sh <port> <setup> v11-test.mjs <setup> [shots dir]
// Never switches real power on: the board is the storyboard's fake Twist (target.py, bridge.py).
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
if (!process.env.OWNSTUDIO_STORYBOARD_BOARD) {
    console.log('FAIL OWNSTUDIO_STORYBOARD_BOARD is not set: this test captures on the fake Twist only');
    process.exit(1);
}
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const LIB = path.join(ROOT, 'app/packages/ownstudio-core/lib/common');
const { stepTable, cellText } = await import(path.join(LIB, 'step-table.js'));
const { parseWaveform } = await import(path.join(LIB, 'waveform.js'));
// A setup made today has the board's sheets: the trial's control_loop.py is from before V1 and predicts no step.
fs.cpSync(path.join(ROOT, 'boards/twist/design'), path.join(setup, 'ownstudio/design'), { recursive: true, filter: f => !f.includes('__pycache__') });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 20000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(300)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const press = async sel => { await app.evaluate(`document.querySelector(${JSON.stringify(sel)})?.scrollIntoView({ block: 'center' }); true`); await sleep(300); return app.clickOn(sel); };
/** The table as shown: columns, then each metric → its cells by column. */
const shown = () => app.evaluate(`(() => { const t = document.querySelector('[data-step-table]'); if (!t) return null;
    return JSON.stringify({ columns: [...t.querySelectorAll('thead th[data-column]')].map(th => th.dataset.column),
        rows: Object.fromEntries([...t.querySelectorAll('tbody tr')].map(r => [r.dataset.metric, Object.fromEntries([...r.querySelectorAll('td[data-column]')].map(td => [td.dataset.column, td.textContent]))])),
        sentences: [...document.querySelectorAll('[data-step-sentence]')].map(p => p.textContent),
        notice: document.querySelector('[data-what-if-notice]')?.textContent.trim() ?? '' }); })()`).then(v => v && JSON.parse(v));
const latest = () => {
    const base = path.join(setup, 'ownstudio/records');
    return path.join(base, fs.readdirSync(base).sort().pop());
};
const curve = file => { const w = parseWaveform(fs.readFileSync(file, 'utf8')); return { t: w.t, v: w.v, i: w.series?.find(s => /^I_/.test(s.name))?.values }; };
const rippleCase = dir => { const c = JSON.parse(fs.readFileSync(path.join(dir, 'record.json'), 'utf8')).cases.find(x => x.id === 'CAPTURE.ripple'); return c && { measured: c.measured, reason: c.reason }; };

// --- 1. a capture on the fake Twist ------------------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(4000);
await until(() => app.evaluate(`document.querySelector('[data-run-target="board"]')?.disabled === false`), v => v, 30000);
await press('[data-run-target="board"]');
await sleep(600);
check(await app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent.trim() === 'Switch on and run'); b?.click(); return !!b; })()`),
    'the power dialog (fake Twist) is confirmed');
let s = await until(shown, v => v && v.columns.includes('measured') && v.columns.includes('predicted'), 90000);
check(!!s && JSON.stringify(s.columns) === '["predicted","measured"]', `the table beside the curves: ${JSON.stringify(s?.columns)}`);
check(/what-if/i.test(s?.notice ?? '') && /83\.1 µH/.test(s?.notice ?? ''), `the what-if notice shows, the predicted step using it: ${s?.notice}`);
check(s?.rows.ripple?.measured === 'not resolved', `Measured's ripple: "${s?.rows.ripple?.measured}" (the scope samples every 100 µs)`);
check(s?.rows.ripple?.predicted === '–', 'Predicted has no ripple: the averaged model');
const boardDir = path.join(latest(), 'capture-board');
await shot('v11-measured.png');
// #83: the plot as drawn: its width on screen and the curves its legend names.
const plotNow = () => app.evaluate(`(() => { const r = document.querySelector('.ownstudio-step-result'); const p = r?.querySelector('.ownstudio-uplot canvas, svg.ownstudio-bode');
    return JSON.stringify({ width: Math.round(p?.getBoundingClientRect().width ?? 0), legend: [...(r?.querySelectorAll('.u-legend .u-series .u-label') ?? [])].map(e => e.textContent.trim()).filter(x => x !== 'Time') }); })()`).then(JSON.parse);
const plotBefore = await plotNow();

// --- 2. simulated at the same conditions ---------------------------------------------------------------------------------
await press('[data-simulate-record]');
s = await until(shown, v => v && v.columns.includes('simulated') && v.rows.ripple?.simulated && v.rows.ripple.simulated !== '–', 600000);
// The prediction at the board record's conditions is drawn again once the twin is there.
s = await until(shown, v => v && v.columns.length === 3, 60000);
check(!!s && JSON.stringify(s.columns) === '["predicted","simulated","measured"]', `three columns: ${JSON.stringify(s?.columns)}`);
await sleep(1000);
const plotAfter = await plotNow();
check(plotAfter.width >= plotBefore.width && plotBefore.width >= 500, `#83 the plot keeps its width once Simulated is there: ${plotBefore.width} px, then ${plotAfter.width} px`);
await app.evaluate(`document.querySelector('.ownstudio-step-curves')?.scrollIntoView({ block: 'start' }); true`);
await shot('v11-curves.png');
check(['V_LOW1_V', 'Simulated V_LOW1_V', 'Predicted V_LOW1_V'].every(x => plotAfter.legend.includes(x)), `#83 measured, simulated and predicted are each a curve of the plot: ${JSON.stringify(plotAfter.legend)}`);
const simDir = path.join(latest(), 'capture-simulator');
const simRipple = rippleCase(simDir);
check(typeof simRipple?.measured === 'number' && s.rows.ripple.simulated.replace(/ mV$/, '') === simRipple.measured.toFixed(0),
    `Simulated's ripple: ${s?.rows.ripple?.simulated}, from the simulation's own trace (${simRipple?.measured?.toFixed(1)} mV)`);
check(/what-if/i.test(s.notice) && /83\.1 µH/.test(s.notice), `the what-if notice: ${s.notice}`);
const expected = stepTable({ to: 12, simulated: curve(path.join(simDir, 'waveform.csv')), measured: curve(path.join(boardDir, 'waveform.csv')),
    ripple: { simulated: simRipple, measured: rippleCase(boardDir) } });
let same = true;
for (const row of expected.rows) {
    const unitless = x => (x ?? '').replace(/ (V|mV|ms|%|A)$/, '');
    const cells = expected.columns.map(c => unitless(cellText(row, c, false)));
    const ui = expected.columns.map(c => unitless(s.rows[row.id][c]));
    const ok = JSON.stringify(cells) === JSON.stringify(ui);
    same &&= ok;
    console.log(`     ${row.label.padEnd(14)} shown ${JSON.stringify(s.rows[row.id])}${ok ? '' : `, computed ${JSON.stringify(cells)}`}`);
}
check(same, 'each Simulated and Measured cell is what step-table.js computes from the two records');
check(JSON.stringify(s.sentences) === JSON.stringify(expected.sentences), `the sentences: ${s.sentences.length ? s.sentences.join(' | ') : 'none: every difference is within the noise'}`);
for (const row of expected.rows) {
    const [m, sim] = [row.cells.measured, row.cells.simulated];
    if (m?.value === undefined || sim?.value === undefined || row.id === 'ripple') { continue; }
    const floor = { before: 0.01, finalError: 1, rise: 0.1, overshoot: 0.1, settling: 0.1, peakCurrent: 0.01 }[row.id];
    const above = Math.abs(m.value - sim.value) > Math.max((m.noise ?? 0) + (sim.noise ?? 0), floor);
    const said = s.sentences.some(x => x.includes(row.id === 'before' ? 'starts' : row.id === 'finalError' ? 'ends' : row.id === 'rise' ? 'rises'
        : row.id === 'overshoot' ? 'overshoots' : row.id === 'settling' ? 'settles' : 'peaks'));
    check(above === said, `  ${row.label}: ${(m.value - sim.value).toFixed(3)} against noise ±${((m.noise ?? 0) + (sim.noise ?? 0)).toFixed(3)} ${row.unit}: ${said ? 'a sentence' : 'no sentence'}`);
}
await app.evaluate(`document.querySelector('[data-step-table]')?.scrollIntoView({ block: 'center' }); true`);
await shot('v11-frame23.png');

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
