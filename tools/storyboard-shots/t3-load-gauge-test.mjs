// SPDX-License-Identifier: LGPL-2.1-only
// T3 (#33, frames T-1, T-2): the critical task's load gauge, live from the firmware's Load group, on the fake Twist.
//
// 1 Linked: the status bar says "load NN %" in green, the Controller in the Twist's inside carries the same badge,
//   and its Inspector reads "Load, worst" and "Lost periods".
// 2 A change to the critical task (an OWN_TIMING block computing in double) makes it red: "▲ load NN % · over budget",
//   the badge follows with its ▲, and the hover gives the four numbers and "Run a Timing check".
// 3 The change taken back: green again.
// The fake firmware's Load group follows the setup's code (ownstudio_lab.timing.FakeTimingFirmware).
//
// Usage: OWNSTUDIO_STORYBOARD_BOARD=1 run.sh <port> <setup copy> tools/storyboard-shots/t3-load-gauge-test.mjs <setup copy> <output folder>
// The fake Twist only: never a real board; nothing here powers anything.
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const [port, setup, shots = '/tmp/t3'] = process.argv.slice(2);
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
const until = async (read, test, timeout = 15000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(250)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(500); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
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
const INSPECTOR = '[id="ownstudio.inspector"]';
/** The status bar's gauge, the Controller's badge and the Inspector's load rows. */
const read = () => app.evaluate(`JSON.stringify((() => {
    const g = document.querySelector('#theia-statusBar .ownstudio-load');
    const b = document.querySelector('.ownstudio-inside-block[data-block="controller"] [data-load-badge]');
    const row = label => [...document.querySelectorAll('${INSPECTOR} [data-field-label]')].find(r => r.dataset.fieldLabel === label)?.textContent ?? '';
    return { text: g?.textContent.trim() ?? '', level: (g?.className.match(/ownstudio-load-(ok|near|over|none)/) ?? [])[1] ?? '',
        badge: b?.dataset.loadBadge ?? '', badgeLevel: b?.dataset.loadLevel ?? '', worst: row('Load, worst'), lost: row('Lost periods') };
})())`).then(JSON.parse);

// 1. Linked: green.
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await waitFor(`!!document.querySelector('.react-flow__node[data-id="board"]')`, 30000);
await app.doubleClickOn('.react-flow__node[data-id="board"]');
check(await waitFor(`!!document.querySelector('.ownstudio-inside-block[data-block="controller"]')`), 'the Twist\'s inside is open');
await app.evaluate(`document.querySelectorAll('.theia-notification-list-item .codicon-close').forEach(b => b.click()); true`);
await sleep(500);
await app.clickOn('.ownstudio-inside-block[data-block="controller"]');
let r = await until(read, x => /^load \d+ %$/.test(x.text) && x.badge && x.worst, 30000);
check(/^load \d+ %$/.test(r.text) && r.level === 'ok', `the status bar's gauge is green, "load NN %" (${JSON.stringify(r)})`);
const before = Number(r.text.match(/\d+/)?.[0]);
check(r.badge === r.text && r.badgeLevel === 'ok', `the Controller carries the same badge (${r.badge})`);
check(/^Load, worst\s*\d+\.\d µs · \d+ %$/.test(r.worst) && /^Lost periods\s*0$/.test(r.lost), `the Inspector's load rows (${r.worst} | ${r.lost})`);
await shot('t3-01-green.png');

// 2. A change to the critical task makes it red.
const main = path.join(setup, 'src', 'main.cpp');
const original = fs.readFileSync(main, 'utf8');
const observer = `void loop_critical_task()\n{\n    {   OWN_TIMING("observer");\n        double x_hat[4] = {0};\n        x_hat[0] += 1.0;\n        x_hat[1] += x_hat[0];\n        x_hat[2] += x_hat[1];\n        x_hat[3] += x_hat[2];\n        x_hat[0] *= x_hat[3];\n    }\n`;
fs.writeFileSync(main, original.replace('void loop_critical_task()\n{\n', observer));
r = await until(read, x => x.level === 'over', 20000);
check(/^▲ load \d+ % · over budget$/.test(r.text) && r.level === 'over', `red with a ▲ and the words "over budget" (${r.text})`);
check(/^▲ load \d+ %$/.test(r.badge) && r.badgeLevel === 'over', `the badge follows (${r.badge})`);
const shown = await pointAt('#theia-statusBar .ownstudio-load');
const hover = shown.join('\n');
check(/Worst tick: \d+\.\d µs ▲/.test(hover) && /Mean: \d+\.\d µs/.test(hover) && /Lost periods: 0/.test(hover) && /Longest gap: \d+\.\d µs/.test(hover)
    && /Over the 80 µs budget by \d+\.\d µs\. What takes the time\? Run a Timing check\./.test(hover), `the hover: four numbers and one action (${JSON.stringify(shown)})`);
await shot('t3-02-red.png');

// 3. Taken back: green again.
fs.writeFileSync(main, original);
r = await until(read, x => x.level === 'ok', 20000);
check(r.level === 'ok' && Number(r.text.match(/\d+/)?.[0]) === before, `the change taken back: green again, ${before} % (${r.text})`);
check(exceptions.length === 0, `no browser exception (${exceptions.slice(0, 2).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
