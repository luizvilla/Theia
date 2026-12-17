// SPDX-License-Identifier: LGPL-2.1-only
// #54 "done when": with OWNSTUDIO_PYTHON unset and no Pulsim on the machine's python3, OwnStudio opens a setup,
// simulates, and opens PulsimGui, offline. Run by tools/storyboard-shots/shipped-python.sh, which starts the app
// in a clean environment without a network; the setup's canvas has a source and a load already.
//   node shipped-python-test.mjs <port> <setup> <shipped python>
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, python] = process.argv.slice(2);
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
/** The command lines of this user's processes that run `python` with these arguments. */
const running = (...args) => fs.readdirSync('/proc').filter(pid => /^\d+$/.test(pid)).flatMap(pid => {
    try {
        const argv = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0');
        return argv[0] === python && args.every(a => argv.includes(a)) ? [{ pid: Number(pid), argv }] : [];
    } catch { return []; }
});

check(!process.env.OWNSTUDIO_PYTHON, 'OWNSTUDIO_PYTHON is not set');
const app = await connect(port);
await waitForWindow(app);
await sleep(3000);
await app.send('Page.bringToFront');
await app.clickOn('.lm-TabBar.theia-app-left .lm-TabBar-content [id="shell-tab-ownstudio.left.lab"]');
await sleep(2000);
check(running('-m', 'ownstudio_lab.bridge').length > 0, `the board bridge runs the shipped Python (${python})`);

const press = async selector => {
    await app.evaluate(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: 'center' })`);
    await sleep(300);
    return app.clickOn(selector);
};
const ready = await app.evaluate(`(() => { const b = document.querySelector('button[data-run-target="simulator"]'); return !!b && !b.disabled; })()`);
check(ready, 'Simulate is ready on the setup');
const records = path.join(setup, 'ownstudio/records');
const before = new Set(fs.existsSync(records) ? fs.readdirSync(records) : []);
const started = Date.now();
await press('button[data-run-target="simulator"]');
let shown = false;
while (Date.now() - started < 900_000 && !shown) {
    await sleep(2000);
    shown = await app.evaluate(`!!document.querySelector('.ownstudio-capture-result')`);
}
check(shown, `Simulate runs and opens its result (${((Date.now() - started) / 1000).toFixed(0)} s)`);
const record = (fs.existsSync(records) ? fs.readdirSync(records) : []).filter(d => !before.has(d))
    .map(d => path.join(records, d, 'capture-simulator', 'record.json')).find(f => fs.existsSync(f));
const text = record ? fs.readFileSync(record, 'utf8') : '';
check(/"pulsim": "2\.1\.0"/.test(text), `the record names Pulsim 2.1.0 (${record ? path.relative(setup, record) : 'no record'})`);

const lab = await app.evaluate(`(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .lm-TabBar-tab')]
    .find(e => e.textContent.trim() === 'Lab'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
if (lab) { await app.click(lab.x, lab.y); await sleep(1000); }
check(await press('button[data-open-pulsimgui]'), 'Open in PulsimGui is there');
let gui = [];
for (let i = 0; i < 30 && !gui.length; i++) { await sleep(1000); gui = running('-m', 'ownstudio_lab.gui', 'open'); }
await sleep(8000);           // still up after its imports and its window
gui = running('-m', 'ownstudio_lab.gui', 'open');
check(gui.length === 1, `PulsimGui runs on the shipped Python and is still open 8 s later (${gui.map(g => g.pid).join(', ') || 'none'})`);
for (const g of gui) { process.kill(g.pid); }
app.close();
process.exit(failures ? 1 : 0);
