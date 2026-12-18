// SPDX-License-Identifier: LGPL-2.1-only
// T4 (#34, frames T-3, T-4, T-5): the Timing check's dialog and progress, then the Timing tab on its record, on the fake Twist.
//
// 1 Board › Timing check: a dialog with the five steps, all waiting, and Start (frame T-3).
// 2 Start: the steps go one by one, the status bar says "Timing check · …" while it runs.
// 3 Done: the dialog closes, the Timing tab opens on the record (frame T-4): "✕ over budget", the headline,
//   one bar per state whose segments add up to the record's mean, the worst tick marked, budget and period dashed.
// 4 Detailed at 40 px/µs, then Table with "Copy as Markdown" (frame T-5).
// 5 A click on a segment fills the Inspector with its rows; the fake board holds the user's firmware again.
// The check runs over an OWN_TIMING block computing in double, so the RUN state is over its budget (as in frame T-4).
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 OWNSTUDIO_STORYBOARD_FLASH_SETS_BUILD=1 run.sh <port> <setup copy> tools/storyboard-shots/t4-timing-tab-test.mjs <setup copy> <output folder>
// The fake Twist only: never a real board; nothing here powers anything.
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep, chooseMenu, buildAndFlash } from './cdp.mjs';

const [port, setup, shots = '/tmp/t4'] = process.argv.slice(2);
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
const INSPECTOR = '[id="ownstudio.inspector"]';
const TAB = '[id="ownstudio.timing"]';
const steps = () => json(`[...document.querySelectorAll('.ownstudio-timing-dialog [data-timing-stepline]')].map(r => ({ step: r.dataset.timingStepline, state: r.dataset.state, text: r.textContent.trim() }))`);

// The critical task gets an OWN_TIMING block computing in double: over budget in RUN.
const main = path.join(setup, 'src', 'main.cpp');
const original = fs.readFileSync(main, 'utf8');
const observer = `void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n        double x_hat[4] = {0};\n        x_hat[0] += 1.0;\n        x_hat[1] += x_hat[0];\n        x_hat[2] += x_hat[1];\n        x_hat[3] += x_hat[2];\n        x_hat[0] *= x_hat[3];\n    }\n`;
check(original.includes('void loop_critical_task()\n{\n'), 'the setup has a critical task to add a section to');
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer));
const observerLine = fs.readFileSync(main, 'utf8').split('\n').findIndex(l => l.includes('OWN_TIMING("observer")')) + 1;

// 1. Board › Timing check: the dialog, five steps waiting.
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
// A Timing check starts only on a board that runs the setup's last build: the edited code is built and flashed first.
const flashed = await buildAndFlash(app, setup);
check(!!flashed, `Board › Build and flash: the board runs the edited code (${flashed})`);
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
check(await chooseMenu(app, 'Board', 'Timing check'), 'Board › Timing check is in the menu');
check(!!await waitFor(`!!document.querySelector('.ownstudio-timing-dialog [data-timing-start]')`), 'the dialog opens with Start');
let s = await steps();
check(s.map(x => x.step).join(',') === 'build,flash,walk,read,restore' && s.every(x => x.state === 'waiting'),
    `five steps, all waiting (${s.map(x => `${x.step}:${x.state}`).join(' ')})`);
const note = await app.evaluate(`(() => { const n = document.querySelector('.ownstudio-timing-note'); return (n?.textContent ?? '') + ' | ' + (n?.title ?? ''); })()`);
check(/^No power needed · about 2 min \| .*firmware comes back/.test(note), `the note says no power, its hover firmware back (${note})`);
await shot('t4-01-dialog.png');

// 2. Start: the steps go one by one; the status bar follows.
await app.clickOn('.ownstudio-timing-dialog [data-timing-start]');
const seen = new Set();
let status = '';
let walkText = '';
for (const end = Date.now() + 60000; Date.now() < end; await sleep(200)) {
    s = await steps();
    s.filter(x => x.state === 'running').forEach(x => seen.add(x.step));
    const w = s.find(x => x.step === 'walk' && x.state === 'running');
    if (w && /state \w+ \d\/\d/.test(w.text)) { walkText = w.text; }
    const st = await app.evaluate(`[...document.querySelectorAll('#theia-statusBar .element')].map(e => e.textContent.trim()).find(t => t.includes('Timing check')) ?? ''`);
    if (st) { status = st; }
    if (seen.has('walk') && !fs.existsSync(path.join(shots, 't4-02-running.png'))) { await shot('t4-02-running.png'); }
    if (!s.length) { break; }
}
check(['build', 'flash', 'walk', 'read', 'restore'].every(x => seen.has(x)), `each step ran in turn (${[...seen].join(', ')})`);
check(/^Measure state (IDLE|RUN) \d\/2$/.test(walkText), `the walk names the state (${walkText})`);
check(/Timing check · /.test(status), `the status bar said so while it ran (${status})`);

// 3. The Timing tab on the record (frame T-4).
check(!!await waitFor(`!!document.querySelector('${TAB} [data-timing-verdict]')`, 20000), 'the dialog closed and the Timing tab opened on the record');
const view = await json(`(() => {
    const t = document.querySelector('${TAB}');
    const body = t.querySelector('[data-timing-verdict]');
    return { visible: !!t.offsetParent, record: body.dataset.timingRecord, verdict: body.dataset.timingVerdict, view: body.dataset.timingView,
        pill: t.querySelector('[data-timing-pill]').textContent, headline: t.querySelector('[data-timing-headline]').textContent,
        sub: t.querySelector('[data-timing-sub]').textContent,
        marks: [...t.querySelectorAll('[data-timing-mark]')].map(m => m.dataset.timingMark),
        legend: t.querySelector('[data-timing-legend]')?.textContent ?? '',
        bars: [...t.querySelectorAll('[data-timing-state]')].map(g => { const b = g.querySelector('[data-timing-bar]');
            return { state: g.dataset.timingState, mean: Number(b.dataset.timingMean), worst: b.querySelector('[data-timing-worst]')?.dataset.timingWorst,
                segments: [...b.querySelectorAll('[data-timing-segment]')].map(x => ({ name: x.dataset.timingSegment, mean: Number(x.dataset.timingSegmentMean) })) }; }) };
})()`);
const recordFile = path.join(view.record ?? '', 'timing.json');
const record = fs.existsSync(recordFile) ? JSON.parse(fs.readFileSync(recordFile, 'utf8')) : undefined;
check(!!record && view.record.startsWith(path.join(setup, 'ownstudio', 'reports', 'timing')), `the record is in the setup (${view.record})`);
check(view.visible && view.view === 'overview', 'the Timing tab is in front, Overview');
check(view.verdict === 'FAIL' && view.pill === '✕ over budget', `the pill: "${view.pill}"`);
check(!!record && view.headline === record.headline && /^RUN: worst tick \d+\.\d µs, \d+\.\d µs over the 80 µs budget\.?$/.test(view.headline), `the headline (${view.headline})`);
check(/observer/.test(view.sub), `the line beside it names the slowest section (${view.sub})`);
check(view.marks.some(m => /^budget 80 µs$/.test(m)) && view.marks.some(m => /^period 100 µs$/.test(m)), `budget and period marked (${view.marks.join(', ')})`);
check(/Task API/i.test(view.legend) && /not probed/i.test(view.legend), `the legend (${view.legend})`);
check(view.bars.map(b => b.state).join(',') === (record?.states ?? []).join(','), `one bar per state (${view.bars.map(b => b.state).join(', ')})`);
for (const b of view.bars) {
    const segs = record?.segments[b.state] ?? [];
    const sum = segs.reduce((a, x) => a + x.mean_us, 0);
    const drawn = b.segments.reduce((a, x) => a + x.mean, 0);
    check(Math.abs(b.mean - sum) < 0.01 && Math.abs(drawn - sum) < 0.05 && b.segments.map(x => x.name).join('|') === segs.map(x => x.name).join('|'),
        `${b.state}: ${b.segments.length} segments add up to the record's ${sum.toFixed(1)} µs (${drawn.toFixed(1)})`);
}
const run = view.bars.find(b => b.state === 'RUN');
check(!!run && view.headline.includes(`worst tick ${run.worst} µs`), `RUN's worst tick is marked where the headline says (${run?.worst})`);
check(!!run?.segments.find(x => x.name === 'observer'), 'the new section has its own segment');
await shot('t4-03-overview.png');

// 4. Detailed, then Table with Copy as Markdown (frame T-5).
await app.clickOn(`${TAB} [data-timing-show="detailed"]`);
const px = await waitFor(`document.querySelector('${TAB} [data-timing-view="detailed"] [data-timing-px]')?.dataset.timingPx`);
check(px === '40', `Detailed draws 40 px per µs (${px})`);
const labels = await json(`[...document.querySelectorAll('${TAB} .ownstudio-timing-seglabel')].map(t => t.textContent)`);
check(labels.some(l => /^observer \d+\.\d$/.test(l)), `segments carry their names (${labels.slice(0, 4).join(', ')})`);
await shot('t4-04-detailed.png');
await app.clickOn(`${TAB} [data-timing-show="table"]`);
check(!!await waitFor(`!!document.querySelector('${TAB} [data-timing-table]')`), 'Table');
const rows = await json(`[...document.querySelectorAll('${TAB} [data-timing-row]')].map(r => [...r.cells].map(c => c.textContent))`);
const names = [...new Set(Object.values(record?.segments ?? {}).flat().map(x => x.name))];
check(rows.length === names.length + 1 && names.every(n => rows.some(r => r[0] === n)) && rows.at(-1)[0] === 'whole tick (mean)',
    `one row per segment, then the whole tick (${rows.length} rows, ${names.length} segments)`);
const obs = rows.find(r => r[0] === 'observer') ?? [];
const obsRun = record?.segments.RUN.find(x => x.name === 'observer');
check(!!obsRun && obs.some(c => c.includes(obsRun.mean_us.toFixed(1))), `the observer row reads its mean (${obs.join(' | ')})`);
await app.clickOn(`${TAB} [data-timing-copy]`);
await sleep(500);
const copied = await app.evaluate(`navigator.clipboard.readText().catch(e => 'ERROR ' + e.message)`);
check(/^\| *Section/m.test(copied) && copied.includes('observer') && /\| *-+/.test(copied), `Copy as Markdown gives the table (${copied.split('\n')[0]})`);
await shot('t4-05-table.png');

// 5. A segment click fills the Inspector.
await app.clickOn(`${TAB} [data-timing-show="overview"]`);
await waitFor(`!!document.querySelector('${TAB} [data-timing-view="overview"]')`);
await app.clickOn(`${TAB} [data-timing-state="RUN"] [data-timing-bar]:not([data-timing-faded]) [data-timing-segment="observer"] rect`);
const row = label => `[...document.querySelectorAll('${INSPECTOR} [data-field-label]')].find(r => r.dataset.fieldLabel === ${JSON.stringify(label)})?.textContent ?? ''`;
const section = await waitFor(row('Section'), 5000);
const inspector = await json(`({ mean: ${row('Mean, RUN')}, worst: ${row('Worst')}, share: ${row('Share of budget')}, code: ${row('In the code')} })`);
check(/OWN_TIMING\("observer"\)/.test(section ?? ''), `the Inspector shows the section (${section})`);
check(!!obsRun && inspector.mean.includes(`${obsRun.mean_us.toFixed(1)} µs`) && /\d+ %/.test(inspector.share),
    `its mean in RUN and its share of the budget (${inspector.mean} | ${inspector.share})`);
check(inspector.code.includes(`main.cpp:${observerLine}`), `where it is in the code (${inspector.code})`);
const selected = await app.evaluate(`!!document.querySelector('${TAB} [data-timing-segment="observer"].selected')`);
check(selected, 'the segment is drawn selected');
await shot('t4-06-inspector.png');

const board = path.join(setup, '.pio', 'ownstudio', 'storyboard-board.json');
const held = fs.existsSync(board) ? JSON.parse(fs.readFileSync(board, 'utf8')) : {};
check(held.timing === false, `the fake board holds the user's firmware again (${JSON.stringify(held)})`);
fs.writeFileSync(main, original);
check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
