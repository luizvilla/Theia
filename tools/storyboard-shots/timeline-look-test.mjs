// SPDX-License-Identifier: LGPL-2.1-only
// #67 (Q283): on a copy of the trial's setup, on the branch made from an old dot, the strip shows icons in
// rings, the fork, the current event and merged bursts, with the text on hover, and fits a full-width window.
//   tools/storyboard-shots/run.sh <port> <setup> tools/storyboard-shots/timeline-look-test.mjs <setup>
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup] = process.argv.slice(2);
const shots = process.env.SHOTS ?? '/data/ownstudio/build/fixes';
const app = await connect(port);
await waitForWindow(app);
await sleep(6000);
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const until = async (read, ok, ms = 10000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const strip = () => app.evaluate(`(() => { const b = document.querySelector('.ownstudio-timeline-body'); const d = document.querySelector('.ownstudio-timeline-dots'); return { dots: +b.dataset.dots, shown: +b.dataset.shown, height: b.getBoundingClientRect().height,
    width: d.clientWidth, content: d.scrollWidth, branch: document.querySelector('.ownstudio-timeline-branch')?.textContent,
    buttons: [...(d.querySelector('[data-current]') ?? d).querySelectorAll('button')].map(e => ({ w: e.getBoundingClientRect().width, event: e.dataset.event, count: +e.dataset.count, forks: e.dataset.forks, head: e.classList.contains('ownstudio-timeline-head'), title: e.title })) }; })()`);
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
// The branch made from an old dot: its parent shows.
let s = await strip();
// V13: the branch left at the fork is a lane under the line, so the strip is 72 px (44 with no lane).
check(s.height === 72, `the strip is 72 px high, the line and one lane (${s.height})`);
check(s.buttons.every(b => b.w === 30), '30 px per event');
check(s.buttons.filter(b => b.head).length === 1 && s.buttons.at(-1).head, 'one current event, the last');
const fork = s.buttons.filter(b => b.forks);
check(fork.length === 1 && /buck-voltage-mode-3$/.test(fork[0].forks) && /a branch leaves here: buck-voltage-mode-3/.test(fork[0].title), `the fork shows, and says what leaves (${fork[0]?.title.replace(/\n/g, ' / ')})`);
await app.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
await sleep(2500);
s = await strip();
check(s.content <= s.width + 1 || s.buttons.length * 30 + 180 <= 1180, `the trial fits a full-width window: ${s.shown} events, ${s.content} px in ${s.width}`);
fs.writeFileSync(`${shots}/timeline-fork.png`, await app.screenshot());
// The other branch: its burst is one event.
git('checkout', '-q', 'buck-voltage-mode-3');
s = await until(strip, v => v.branch === 'buck-voltage-mode-3');
const merged = s.buttons.filter(b => b.count > 1 && b.event === 'design');
check(merged.length === 1 && merged[0].count === 7 && /7 changes in 1 min/.test(merged[0].title) && /L 45\.8 → 33\.1 µH, C 17\.6 → 26\.4 µF/.test(merged[0].title),
    `the seven moves are one event (${merged[0]?.title.replace(/\n/g, ' / ')})`);
check(s.dots - s.shown >= 6, `${s.dots} commits, ${s.shown} events`);
fs.writeFileSync(`${shots}/timeline-burst.png`, await app.screenshot());
// Nine moves now, as a hand makes them: one more event.
const before = (await strip()).shown;
await app.clickOn('[id="shell-tab-ownstudio.left.design"]');
await until(() => app.evaluate(`!!document.querySelector('[data-busy="false"] [data-field="L"] input[type=range]')`), v => v, 15000);
await sleep(1000);
const r = await app.evaluate(`(() => { const r = document.querySelector('[data-field="L"] input[type=range]').getBoundingClientRect(); return { x: r.x, y: r.y + r.height / 2, w: r.width }; })()`);
for (let i = 0; i < 9; i++) {
    const head = git('rev-parse', 'HEAD');
    await app.click(r.x + r.w * (0.2 + 0.07 * i), r.y);
    // Each move is its own commit; the next one comes when it is there, as a hand would see L change.
    await until(() => Promise.resolve(git('rev-parse', 'HEAD')), h => h !== head, 8000);
    await sleep(600);
}
const after = await until(strip, v => v.buttons.at(-1).count === 9, 15000);
check(after.shown === before + 1 && after.buttons.at(-1).count === 9, `nine moves in a minute are one event (${before} → ${after.shown}, ${after.buttons.at(-1).count} in it: ${after.buttons.at(-1).title.split('\n')[1]})`);
// A restore's notification leaves the strip free: Back to latest is the thing under the pointer.
await app.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 720, deviceScaleFactor: 1, mobile: false });
await sleep(1000);
await app.evaluate(`[...document.querySelectorAll('[data-current] .ownstudio-timeline-dot')].at(-4).click()`);
await until(() => app.evaluate(`!!document.querySelector('[data-preview] [data-action="restore"]')`), v => v);
await app.clickOn('[data-preview] [data-action="restore"]');
await until(() => app.evaluate(`!!document.querySelector('.ownstudio-timeline-back')`), v => v);
await sleep(1500);
const free = await app.evaluate(`(() => { const e = document.querySelector('.ownstudio-timeline-back'); if (!e) return 'no button'; const r = e.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === e && !![...document.querySelectorAll('.theia-notification-list-item')].find(n => /as it was at this dot/.test(n.textContent)); })()`);
check(free === true, `a restore offers Undo in a notification that leaves Back to latest free (${free})`);
fs.writeFileSync(`${shots}/timeline-nine.png`, await app.screenshot());
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
