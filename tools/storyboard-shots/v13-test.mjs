// SPDX-License-Identifier: LGPL-2.1-only
// V13 (#81, Q276, Q281, branch lanes storyboard A2): lanes where the history forks. On a copy of Luiz's trial, with the
// real mouse and keyboard:
// 1. One fork: the branch left at "design: L 45.8 µH" is a lane under the line, from that event; its seven slider
//    moves are one event; the strip is 72 px (44 with one lane).
// 2. A lane's event previews, and Restore here puts the setup there; Back to latest returns.
// 3. Right-click the lane: Rename… names the branch; Hide this lane leaves "1 more lane ▾" (44 px); choosing it there
//    brings the lane back.
// 4. Switch to this branch: the lane becomes the line, the branch left becomes the lane; every commit is kept.
//   tools/storyboard-shots/run.sh <port> <setup> v13-test.mjs <setup> [shots dir]
// Never switches power on.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 15000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const q = sel => JSON.stringify(sel);
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const every = () => git('rev-list', '--all', 'HEAD').split('\n');
/** Each commit there before is still reachable (a restore may add a dot of unsaved work, never lose one). */
const kept = () => { const now = new Set(every()); return commitsBefore.every(c => now.has(c)); };
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'center' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (sel, button = 'left') => {
    const at = await box(sel);
    if (!at) { return false; }
    await pointer('mouseMoved', at, 'none'); await sleep(100);
    await pointer('mousePressed', at, button, button === 'left' ? 1 : 2); await pointer('mouseReleased', at, button); await sleep(500);
    return true;
};
/** The strip as drawn: its height, the line's branch, each lane with where it leaves from and its events' counts. */
const strip = () => app.evaluate(`JSON.stringify((() => { const t = document.querySelector('#ownstudio\\\\.timeline');
    const body = t?.querySelector('.ownstudio-timeline-body');
    return { height: Math.round(t?.getBoundingClientRect().height ?? 0), lanes: Number(body?.dataset.lanes ?? 0),
        line: t?.querySelector('[data-current]')?.dataset.lane ?? null,
        forks: [...(t?.querySelectorAll('[data-current] [data-forks]') ?? [])].filter(d => d.dataset.forks).map(d => [d.dataset.commit.slice(0, 7), d.dataset.forks]),
        rows: [...(t?.querySelectorAll('.ownstudio-timeline-lane') ?? [])].map(r => ({ name: r.dataset.lane, from: r.dataset.from.slice(0, 7),
            counts: [...r.querySelectorAll('[data-commit]')].map(d => Number(d.dataset.count)), x: Math.round(r.querySelector('[data-commit]').getBoundingClientRect().x) })),
        forkX: (() => { const lane = t?.querySelector('.ownstudio-timeline-lane'); const f = lane && t.querySelector('[data-current] [data-commit="' + lane.dataset.from + '"]');
            return f ? Math.round(f.getBoundingClientRect().x) : null; })(),
        more: body?.querySelector('[data-lanes-more]')?.textContent ?? null }; })())`).then(JSON.parse);
const commitsBefore = every();

// --- 1. one fork, one merged event ------------------------------------------------------------------------------------
await click('[id="shell-tab-ownstudio.left.lab"]');
let s = await until(strip, v => v.lanes === 2, 30000);
const left = 'buck-voltage-mode-3';
check(s.lanes === 2 && s.rows.length === 1 && s.rows[0].name === left, `one fork in the trial: the lane "${s.rows[0]?.name}" under "${s.line}"`);
check(s.forks.length === 1 && s.forks[0][1] === left && s.rows[0]?.from === s.forks[0][0], `  it leaves at ${s.forks[0]?.[0]}, the line's dashed ring (${JSON.stringify(s.forks)})`);
check(s.rows[0]?.counts[0] === 7, `  its seven slider moves are one event (${JSON.stringify(s.rows[0]?.counts)})`);
check(s.forkX !== null && s.rows[0].x === s.forkX + 30, `  the lane starts one event after the one it leaves at (x ${s.rows[0]?.x}, fork ${s.forkX})`);
check(s.height === 72, `  the strip is 72 px with two lanes (${s.height})`);
const inView = await app.evaluate(`(() => { const sc = document.querySelector('#ownstudio\\\\.timeline .ownstudio-timeline-dots').getBoundingClientRect();
    return [...document.querySelectorAll('.ownstudio-timeline-lane [data-commit]')].every(d => { const r = d.getBoundingClientRect(); return r.left >= sc.left && r.right <= sc.right; }); })()`);
check(inView, '  the lane is in sight when the window opens (the strip ends on the latest events)');
await shot('v13-lanes.png');

// --- 2. preview and restore from the lane --------------------------------------------------------------------------------
const laneDot = await app.evaluate(`[...document.querySelectorAll('.ownstudio-timeline-lane [data-commit]')].pop()?.dataset.commit`);
const lineHead = git('rev-parse', 'HEAD');
await click(`.ownstudio-timeline-lane [data-commit="${laneDot}"]`);
const previewed = await until(() => app.evaluate(`!!document.querySelector('[data-preview="${laneDot}"]')`), v => v, 20000);
check(previewed, `a lane's event previews (${laneDot.slice(0, 7)})`);
await click('[data-preview] [data-action="restore"]');
const restored = await until(() => git('rev-parse', 'HEAD'), v => v === laneDot, 20000);
check(restored === laneDot, '  Restore here puts the setup at the lane\'s event');
await shot('v13-restored.png');
await click('#ownstudio\\.timeline [data-action="back"]');
check(await until(() => git('rev-parse', 'HEAD'), v => v === lineHead, 20000) === lineHead && git('branch', '--show-current') === s.line, '  Back to latest returns to the line');
await until(strip, v => v.lanes === 2, 10000);

// --- 3. rename, hide, bring back ------------------------------------------------------------------------------------------
await click(`.ownstudio-timeline-lane[data-lane="${left}"] .ownstudio-timeline-lane-name`, 'right');
const menu = await until(() => app.evaluate(`[...document.querySelectorAll('[data-lane-menu] button')].map(b => b.textContent).join(' | ')`), v => !!v, 5000);
check(menu === 'Switch to this branch | Rename… | Hide this lane', `right-click on the lane: ${menu}`);
await shot('v13-menu.png');
await click('[data-lane-action="rename"]');
await until(() => app.evaluate(`!!document.querySelector('.dialogContent input')`), v => v, 5000);
check(await app.evaluate(`(() => { const i = document.querySelector('.dialogContent input'); if (!i) return false; i.focus(); i.select(); return true; })()`), 'Rename… opens a dialog with the name');
await app.send('Input.insertText', { text: 'Smaller L' });
await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
s = await until(strip, v => v.rows[0]?.name === 'smaller-l', 15000);
check(s.rows[0]?.name === 'smaller-l' && git('branch', '--list', 'smaller-l') !== '' && git('branch', '--list', left) === '', `Rename…: the lane and the branch are "smaller-l" (${s.rows[0]?.name})`);
await click('.ownstudio-timeline-lane[data-lane="smaller-l"] .ownstudio-timeline-lane-name', 'right');
await click('[data-lane-action="hide"]');
s = await until(strip, v => v.lanes === 1, 15000);
check(s.lanes === 1 && s.more === '1 more lane ▾' && s.height === 44, `Hide this lane: "${s.more}", the strip back to ${s.height} px`);
check(git('branch', '--list', 'smaller-l') !== '' && kept(), '  nothing is deleted: the branch and every commit stay');
await shot('v13-hidden.png');
await click('[data-lanes-more]');
check(await click('[data-more-lane="smaller-l"]'), '  "1 more lane ▾" lists it');
s = await until(strip, v => v.lanes === 2, 15000);
check(s.lanes === 2 && s.rows[0]?.name === 'smaller-l' && s.more === null, '  chosen there, the lane is back');

// --- 4. switch lanes -----------------------------------------------------------------------------------------------------
const line = s.line;
await click('.ownstudio-timeline-lane[data-lane="smaller-l"] .ownstudio-timeline-lane-name', 'right');
await click('[data-lane-action="switch"]');
s = await until(strip, v => v.line === 'smaller-l' && v.rows[0]?.name === line, 30000);
check(git('branch', '--show-current') === 'smaller-l' && s.line === 'smaller-l', `Switch to this branch: the setup is on smaller-l (${git('branch', '--show-current')})`);
check(s.rows.length === 1 && s.rows[0]?.name === line, `  the branch left is the lane now (${s.rows[0]?.name})`);
check(kept(), `  every commit is kept (${commitsBefore.length} before, ${every().length} now)`);
await shot('v13-switched.png');
const branchShown = await until(() => app.evaluate(`document.querySelector('#theia-statusBar')?.textContent ?? ''`), v => v.includes('smaller-l') && !v.includes(line), 15000);
check(branchShown.includes('smaller-l') && !branchShown.includes(line), '  the status bar shows smaller-l');
// Off the happy path: the restore's notification may still be up; its Undo must not move the setup now.
const headNow = git('rev-parse', 'HEAD');
const undoLeft = await app.evaluate(`(() => { const b = [...document.querySelectorAll('.theia-notification-list-item')].find(n => /as it was at this dot/.test(n.textContent))?.querySelector('button.theia-button'); if (!b) return false; b.click(); return true; })()`);
await sleep(3000);
check(git('rev-parse', 'HEAD') === headNow && git('branch', '--show-current') === 'smaller-l', `  the restore's Undo, ${undoLeft ? 'still up and clicked' : 'gone'}, leaves the setup where it is`);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
