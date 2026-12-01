// SPDX-License-Identifier: LGPL-2.1-only
// #61, #63, #64: no Lab control leads nowhere, the inside view's arrows have heads, nothing shown names a
// slice, and a cancelled simulation is not an error. On a throwaway wired buck setup:
//   tools/storyboard-shots/run.sh <port> <setup> tools/storyboard-shots/trial-words-test.mjs <setup>
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const shots = process.env.SHOTS ?? '/data/ownstudio/build/fixes';
const app = await connect(port);
await waitForWindow(app);
await sleep(6000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const until = async (read, ok, ms = 8000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => fs.writeFileSync(path.join(shots, `${name}.png`), await app.screenshot());
const seen = [];
/** Everything the window says now, tooltips included. */
const collect = async where => seen.push([where, await app.evaluate(`document.body.innerText + ' ' + [...document.querySelectorAll('[title]')].map(e => e.title).join(' ')`)]);
const workbench = async id => {
    if (await app.evaluate('document.body.dataset.ownstudioWorkbench') !== id) { await app.clickOn(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`); await sleep(2000); }
};

// Lab
await workbench('lab');
await until(() => app.evaluate(`!!document.querySelector('button[data-run-target="simulator"]')`), v => v);
const lab = await app.evaluate(`document.getElementById('ownstudio.workbench.lab').innerText`);
check(!/Panels|Data object table|Control center|test catalogue|\nTests\n/i.test(lab), 'the Lab shows nothing the setup does not have');
await collect('lab'); await shot('lab');
// Cancel a simulation
await app.evaluate(`document.querySelector('button[data-run-target="simulator"]').scrollIntoView({ block: 'center' })`);
await sleep(300);
await app.clickOn('button[data-run-target="simulator"]');
const records = () => { try { return fs.readdirSync(path.join(setup, 'ownstudio/records')).length; } catch { return 0; } };
const before = records();
check(await until(() => app.evaluate(`!!document.querySelector('[data-stop-run]')`), v => v, 20000), 'Simulate starts, with Cancel');
await sleep(5000);
await app.clickOn('[data-stop-run]');
const said = await until(() => app.evaluate(`document.getElementById('ownstudio.procedure')?.innerText ?? ''`), t => /cancelled/.test(t), 15000);
check(/cancelled: nothing was filed/.test(said), 'Cancel says cancelled: nothing was filed');
check(!await app.evaluate(`!!document.querySelector('#ownstudio\\\\.procedure .ownstudio-problem, #ownstudio\\\\.procedure .os-test-fail')`), '  not in red');
check(!await app.evaluate(`!!document.querySelector('.theia-notification-list-item .codicon-error, .theia-notification-list-item .error')`), '  and no error notification');
check(records() === before, '  and nothing is filed');
await shot('cancel');
// Inside
await app.clickOn('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]');
await sleep(500);
await app.doubleClickOn('.react-flow__node[data-id="board"] .ownstudio-node-head');
const arrows = await until(() => app.evaluate(`[...document.querySelectorAll('.ownstudio-inside-view path.ownstudio-signal, .ownstudio-inside-view path.ownstudio-energy')].map(p => [p.dataset.signal ?? p.dataset.energy, getComputedStyle(p).markerEnd, (() => { const m = document.querySelector(getComputedStyle(p).markerEnd.replace(/^url\\("?.*#/, '#').replace(/"?\\)$/, '') + ' path'); return !!m && getComputedStyle(m).fill !== 'none'; })()])`), v => v.length === 8);
check(arrows.length === 8 && arrows.every(a => a[2]), `eight arrows with heads (${arrows.map(a => a[0]).join(', ')})`);
await sleep(500); await shot('inside'); await collect('inside');
// Words
for (const id of ['design', 'code', 'lab']) { await workbench(id); await collect(id); }
for (let i = 1; i <= 8; i++) {
    await app.clickOn(`#theia-top-panel .lm-MenuBar-item:nth-child(${i})`); await sleep(300); await collect(`menu ${i}`);
    for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); }
    await sleep(200);
}
const bad = seen.flatMap(([where, text]) => (text.match(/.{0,30}\bslice \d.{0,20}/gi) ?? []).map(m => `${where}: ${m.replace(/\s+/g, ' ')}`));
check(!bad.length, `nothing names a slice${bad.length ? `: ${bad.join(' | ')}` : ''}`);
check(seen.some(([w, t]) => w.startsWith('menu') && /not available yet/.test(t)), 'what is not built says "not available yet"');
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
