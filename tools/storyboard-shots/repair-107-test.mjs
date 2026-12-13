// SPDX-License-Identifier: LGPL-2.1-only
// #107: a build fails on a half-installed Zephyr module of PlatformIO's store. The error says so in one sentence,
// with Repair; Repair moves the module aside, removes its line from state.json, and builds again, which passes.
// The store is a fake one made here (damaged-store-pio.mjs reads it): PlatformIO's own store is never touched.
//
// Usage: node repair-107-test.mjs prepare <fake store _pio folder>
//        OWNSTUDIO_PIO=tools/storyboard-shots/damaged-store-pio.mjs OWNSTUDIO_TEST_PIO_STORE=<store> \
//          run.sh <port> <setup> tools/storyboard-shots/repair-107-test.mjs <setup> <store> <output folder>
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

if (process.argv[2] === 'prepare') {
    const store = process.argv[3];
    if (path.basename(store) !== '_pio' || store.includes('.platformio')) { throw new Error(`not a fake store: ${store}`); }
    fs.rmSync(store, { recursive: true, force: true });
    fs.mkdirSync(path.join(store, 'thingset-zephyr-sdk', '.git'), { recursive: true });
    fs.mkdirSync(path.join(store, 'hal_stm32'), { recursive: true });
    fs.writeFileSync(path.join(store, 'state.json'), JSON.stringify({ 'hal_stm32': '2e58973', 'thingset-zephyr-sdk': 'e57447b' }, undefined, 2));
    process.exit(0);
}

const [port, setup, store, out = '/tmp/repair-107'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const app = await connect(port);
await waitForWindow(app);
await sleep(5000);
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (test, ms) => { const end = Date.now() + ms; let v; while (Date.now() < end) { if ((v = await test())) { return v; } await sleep(250); } return v; };
const toasts = () => app.evaluate(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item')].map(e => e.textContent.trim())`);
const state = () => JSON.parse(fs.readFileSync(path.join(store, 'state.json'), 'utf8'));
const builds = () => execFileSync('git', ['-C', setup, 'log', '--format=%s'], { encoding: 'utf8' }).split('\n').filter(s => /^Build /.test(s)).length;
const shot = async name => fs.writeFileSync(path.join(out, name), await app.screenshot());
const before = builds();

check(await chooseMenu(app, 'Board', 'Build'), 'Board › Build');
const failed = await until(async () => (await toasts()).find(t => /Building the setup failed/.test(t)), 30000);
check(/Building the setup failed: PlatformIO's Zephyr modules are damaged: an install was interrupted \(thingset-zephyr-sdk\)\. Repair moves it aside, and the next build installs it again\./.test(failed ?? ''),
    `the failure says what is damaged, in one sentence ("${failed}")`);
check(/Repair/.test(failed ?? '') && await app.evaluate(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item button')].some(b => b.textContent.trim() === 'Repair')`),
    'with a Repair button');
const output = await app.evaluate(`[...document.querySelectorAll('.theia-output .view-line')].sort((a, b) => parseFloat(a.style.top) - parseFloat(b.style.top)).map(e => e.textContent.replace(/\u00a0/g, ' ')).join('\\n')`);
check(/Failed to install the `thingset-zephyr-sdk` project/.test(output), 'Build output keeps what PlatformIO said');
check('thingset-zephyr-sdk' in state() && builds() === before, 'nothing changed in the store yet, no build dot');
await shot('repair-107-01-failed.png');

await app.evaluate(`[...document.querySelectorAll('.theia-notification-toasts .theia-notification-list-item button')].find(b => b.textContent.trim() === 'Repair')?.click()`);
const built = await until(async () => (await toasts()).find(t => /^Build [0-9a-f]+ finished/.test(t)), 30000);
check(!!built, `Repair, then the build passes ("${built}")`);
const aside = fs.readdirSync(store).filter(n => n.startsWith('.damaged-thingset-zephyr-sdk-'));
check(aside.length === 1, `the damaged module is kept aside (${aside.join(', ')})`);
check(state()['hal_stm32'] === '2e58973' && fs.existsSync(path.join(store, 'hal_stm32')), 'the other module is untouched');
check('thingset-zephyr-sdk' in state() && fs.existsSync(path.join(store, 'thingset-zephyr-sdk')), 'the build installed the module again');
// the panel draws only the lines in view: read from its top to its end, each drawn line by its position
const box = await app.evaluate(`(() => { const r = document.querySelector('.theia-output .monaco-editor').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const wheel = async deltaY => { await app.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY }); await sleep(150); };
for (let i = 0; i < 8; i++) { await wheel(-600); }
const drawn = new Map();
for (let i = 0, unchanged = 0; i < 40 && unchanged < 3; i++) {
    const lines = await app.evaluate(`[...document.querySelectorAll('.theia-output .view-lines')].flatMap(v => [...v.querySelectorAll('.view-line')].map(e => [Math.round(parseFloat(e.style.top) - parseFloat(v.style.top || '0')), e.textContent.replace(/\u00a0/g, ' ')]))`);
    const size = drawn.size;
    for (const [top, text] of lines) { drawn.set(top, text); }
    unchanged = drawn.size === size ? unchanged + 1 : 0;
    await wheel(150);
}
const repaired = [...drawn.entries()].sort((a, b) => a[0] - b[0]).map(e => e[1]).join('\n');
const unwrapped = repaired.replace(/\n/g, '');      // the panel wraps long lines
check(/Repair: moved \S*_pio\/thingset-zephyr-sdk to \S*\.damaged-thingset-zephyr-sdk-/.test(unwrapped) && /Repair: removed thingset-zephyr-sdk from \S*state\.json/.test(unwrapped),
    'Build output says what Repair did');
check(builds() === before + 1, 'one build dot');
await shot('repair-107-02-repaired.png');

console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
