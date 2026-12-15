// SPDX-License-Identifier: LGPL-2.1-only
// V14 (#82): slice 2 off the happy path. On a copy of Luiz's trial with today's two-leg plant, what a student does
// wrong or too fast, and after each: nothing thrown, no error notification, no broken text, the files whole, no commit lost.
// 1. Every field of the Twist's Driver, Controller and Power blocks, of the source and of the loads, typed with
//    wrong values: empty, negative, huge, a word, two dots. The file is untouched or still read whole.
// 2. Simulate pressed twice, then cancelled; Simulate, then boost written on disk while it runs: the run ends,
//    Simulate says why, and is ready again once put back.
// 3. main.cpp deleted on disk, control.cpp emptied: the Lab says why; put back, all green.
// 4. The wiring diagram open: Delete on the board (refused), both loads deleted (it says why, exports off), Ctrl+Z;
//    twelve quick voltage edits (it ends on the last).
// 5. Lanes: renamed to nothing, to spaces, to "../x", to another branch's name; hidden all, shown again; the
//    workbenches switched twenty times while the timeline moves.
//   tools/storyboard-shots/run.sh <port> <setup> offpath2-test.mjs <setup> [shots dir]
// Never switches power on: "Run on the board" is never pressed.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const yamlLoad = createRequire(new URL('../../app/package.json', import.meta.url))('js-yaml').load;
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const app = await connect(port);
const thrown = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => thrown.push((e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text ?? '').slice(0, 300)));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 15000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const q = s => JSON.stringify(s);
const INSPECTOR = '#ownstudio\\.inspector', CANVAS = '#ownstudio\\.canvas';
const MAIN = path.join(setup, 'src/main.cpp'), CONTROL = path.join(setup, 'src/control.cpp'), YAML = path.join(setup, 'ownstudio/setup.yaml');
const main0 = fs.readFileSync(MAIN, 'utf8'), control0 = fs.readFileSync(CONTROL, 'utf8');
const commitsBefore = git('rev-list', '--all').split('\n');

const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest', inline: 'center' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async (sel, button = 'left') => {
    const at = await box(sel);
    if (!at) { return false; }
    await pointer('mouseMoved', at, 'none'); await sleep(80);
    await pointer('mousePressed', at, button, button === 'left' ? 1 : 2); await pointer('mouseReleased', at, button); await sleep(300);
    return true;
};
const KEYS = { Enter: 13, Escape: 27, Delete: 46, a: 65, z: 90 };
const key = async (k, modifiers = 0) => {
    for (const type of ['rawKeyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], modifiers });
    }
    if (k === 'Enter') { await app.send('Input.dispatchKeyEvent', { type: 'char', key: 'Enter', text: '\r' }); }
    await sleep(250);
};
const typeIn = async (sel, text) => {
    if (!await click(sel)) { return false; }
    await key('a', 2);
    if (text) { await app.send('Input.insertText', { text }); } else { await key('Delete'); }
    await key('Enter');
    return true;
};
const workbench = async id => {
    const now = () => app.evaluate('document.body.dataset.ownstudioWorkbench ?? ""');
    for (let attempt = 0; attempt < 3 && await now() !== id; attempt++) {
        await app.clickOn(`[id="shell-tab-${id === 'code' ? 'explorer-view-container' : `ownstudio.left.${id}`}"]`);
        await until(now, v => v === id, 5000);
    }
    await sleep(500);
};
const canvasTab = () => app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
const outside = async () => { if (await app.evaluate(`!!document.querySelector('.ownstudio-inside-breadcrumb button')`)) { await app.clickOn('.ownstudio-inside-breadcrumb button'); await sleep(600); } };
const inside = async block => {
    if (!await app.evaluate(`!!document.querySelector('.ownstudio-inside-view')`)) {
        await app.doubleClickOn('.react-flow__node[data-id="board"]');
        await until(() => app.evaluate(`!!document.querySelector('.ownstudio-inside-view')`), v => v);
    }
    await app.clickOn(`.ownstudio-inside-block[data-block="${block}"]`);
    await sleep(400);
};
const lists = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-lab-list]')].map(l => [l.dataset.labList, {
    red: [...l.querySelectorAll('[data-check]')].filter(c => c.dataset.ok !== 'true').map(c => c.dataset.check),
    lines: Object.fromEntries([...l.querySelectorAll('[data-check]')].map(c => [c.dataset.check, (c.textContent.trim() + ' · ' + c.dataset.hover).replace(/\\s+/g, ' ').trim()])) }])))`).then(JSON.parse);
const simulate = () => app.evaluate(`(() => { const b = document.querySelector('[data-run-target="simulator"]'); const s = document.querySelector('[data-simulate-refused]');
    return JSON.stringify({ text: b?.textContent.trim() ?? null, enabled: !!b && !b.disabled, sentence: s?.textContent ?? null }); })()`).then(JSON.parse);
const wiring = () => app.evaluate(`(() => { const img = document.querySelector('[data-wiring-diagram]');
    const svg = img ? decodeURIComponent(img.getAttribute('src').replace(/^data:image\\/svg\\+xml;charset=utf-8,/, '')) : '';
    const texts = [...new DOMParser().parseFromString(svg || '<svg/>', 'image/svg+xml').querySelectorAll('text')].map(t => t.textContent).filter(t => /Supply|Load/.test(t));
    return JSON.stringify({ texts, reason: document.querySelector('[data-wiring-reason]')?.textContent ?? null,
        exports: [...document.querySelectorAll('[data-wiring-export]')].map(b => !b.disabled) }); })()`).then(JSON.parse);
const cancelRun = () => app.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().endsWith('Cancel')); b?.click(); return !!b; })()`);

/** Broken text in the window, an error notification, an exception, a setup.yaml that does not parse. */
const BROKEN = /ENOENT|Unable to read|\[object Object\]|\bundefined\b|\bNaN\b|Cannot read properties|is not a function|Traceback|No such file/;
const problems = [];
const look = async what => {
    const s = await app.evaluate(`(() => { const visible = e => e.getClientRects().length > 0;
        const texts = [...document.querySelectorAll('.ownstudio-workbench, .ownstudio-panel, #ownstudio\\\\.inspector, #ownstudio\\\\.timeline, #ownstudio\\\\.wiring, [data-lab-list]')].filter(visible).map(e => e.innerText).join('\\n');
        const errors = [...document.querySelectorAll('.theia-notification-list-item')].filter(e => visible(e) && e.querySelector('.codicon-error, .error')).map(e => e.innerText.replace(/\\s+/g, ' ').slice(0, 160));
        return JSON.stringify({ texts, errors }); })()`).then(JSON.parse).catch(e => ({ texts: '', errors: [`the window is gone: ${e.message}`] }));
    const broken = s.texts.split('\n').filter(l => BROKEN.test(l)).slice(0, 2);
    if (broken.length) { problems.push(`${what}: shows "${broken.join(' / ').slice(0, 160)}"`); }
    for (const e of s.errors) { problems.push(`${what}: error "${e}"`); }
    while (thrown.length) { problems.push(`${what}: throws "${thrown.shift()}"`); }
    try { yamlLoad(fs.readFileSync(YAML, 'utf8')); } catch (e) { problems.push(`${what}: setup.yaml does not parse: ${e.message.split('\n')[0]}`); }
};
const clean = async what => {
    await look(what);
    const mine = problems.filter(p => p.startsWith(`${what}:`));
    // Out of any error notification, so the next step starts clean.
    await app.evaluate(`(() => { for (const b of document.querySelectorAll('.theia-notification-list-item .codicon-close')) b.click(); })()`);
    return check(!mine.length, `${what}${mine.length ? `: ${mine.slice(0, 3).join(' · ')}` : ''}`);
};

// --- 1. every field, wrong values ---------------------------------------------------------------------------------------
const WRONG = ['', '-5', '1e99', 'abc', '12.5.3', '0'];
await workbench('lab');
await canvasTab();
await until(() => app.evaluate(`!!document.querySelector('.react-flow__node[data-id="board"]')`), v => v, 30000);
const fieldsOf = () => app.evaluate(`[...document.querySelectorAll('${INSPECTOR.replace('\\', '\\\\')} [data-field-label] input:not([type=range]):not([type=checkbox])')].map(i => i.closest('[data-field-label]').dataset.fieldLabel)`);
const tryFields = async where => {
    let count = 0;
    for (const label of [...new Set(await fieldsOf())]) {
        for (const text of WRONG) {
            await typeIn(`${INSPECTOR} [data-field-label="${label}"] input`, text);
            await key('Escape');
            count++;
        }
        // Whatever was accepted, main.cpp still reads whole: the Simulation checklist's Settings line names no unfinished code.
        const l = await lists();
        if (/not finished/.test(l.simulation?.lines.settings ?? '')) { problems.push(`${where} ${label}: main.cpp left unfinished: ${l.simulation.lines.settings}`); }
    }
    return count;
};
let typed = 0;
for (const block of ['driver', 'controller', 'power']) {
    await inside(block);
    typed += await tryFields(`the ${block}`);
}
await outside();
for (const node of ['dc-source', 'resistor', 'resistor-2']) {
    await click(`${CANVAS} .react-flow__node[data-id="${node}"] .ownstudio-node-head`);
    typed += await tryFields(node);
}
await clean(`every field typed wrong (${typed} entries)`);
// Back to the trial's values, as a student undoes.
fs.writeFileSync(MAIN, main0);
// setup.yaml put back on disk (git, an agent, an editor): the canvas follows it, and its next edit does not undo it.
git('checkout', '--', 'ownstudio/setup.yaml');
const loads = () => JSON.stringify(yamlLoad(fs.readFileSync(YAML, 'utf8')).canvas.nodes.filter(n => /resistor/.test(n.id)).map(n => n.values?.ohm ?? null));
const trialLoads = loads();
const trialCircuit = 'Circuit · 30 V on HIGH, 10 Ω on LOW1, 33 Ω on LOW2';
let back = await until(lists, v => v.simulation?.lines.circuit === trialCircuit, 30000);
check(back.simulation?.lines.circuit === trialCircuit, `setup.yaml put back on disk: the canvas follows (${back.simulation?.lines.circuit})`);
await click(`${CANVAS} .react-flow__node[data-id="dc-source"] .ownstudio-node-head`);
await typeIn(`${INSPECTOR} [data-field-label="Voltage"] input`, '29');
back = await until(lists, v => /^Circuit · 29 V/.test(v.simulation?.lines.circuit ?? ''), 15000);
check(loads() === trialLoads, `  the next canvas edit keeps the trial's loads on disk (${loads()})`);
await typeIn(`${INSPECTOR} [data-field-label="Voltage"] input`, '30');
await until(lists, v => v.simulation && v.simulation.red.length === 0, 30000);
await shot('offpath2-fields.png');

// --- 2. Simulate, twice, cancelled; boost written mid-run ------------------------------------------------------------------
await until(simulate, v => v.enabled, 30000);
await app.evaluate(`document.querySelector('[data-run-target="simulator"]')?.scrollIntoView({ block: 'center' }); true`);
await app.clickOn('[data-run-target="simulator"]');
await app.clickOn('[data-run-target="simulator"]').catch(() => {});
check(await until(cancelRun, v => v, 30000), 'Simulate pressed twice: one run, and its Cancel');
await workbench('lab');
const ready = await until(simulate, v => v.enabled, 30000);
check(ready.enabled, `  cancelled: Simulate is ready again (${ready.text})`);
await clean('Simulate twice, then Cancel');
await app.evaluate(`document.querySelector('[data-run-target="simulator"]')?.scrollIntoView({ block: 'center' }); true`);
await app.clickOn('[data-run-target="simulator"]');
await sleep(4000);
fs.writeFileSync(MAIN, main0.replace('shield.power.initBuck(ALL);', 'shield.power.initBoost(ALL);'));
const ended = await until(() => app.evaluate(`![...document.querySelectorAll('button')].some(b => b.textContent.trim().endsWith('Cancel'))`), v => v, 600000);
check(ended, '  boost written while it runs: the run ends');
await workbench('lab');
const said = await until(simulate, v => !v.enabled && !!v.sentence, 20000);
check(/sets boost: not simulated yet/.test(said.sentence ?? ''), `  Simulate says why: ${said.sentence}`);
fs.writeFileSync(MAIN, main0);
check((await until(simulate, v => v.enabled, 20000)).enabled, '  put back, Simulate is ready');
await clean('boost written during a simulation');

// --- 3. files gone or empty -------------------------------------------------------------------------------------------------
fs.rmSync(MAIN);
let l = await until(lists, v => v.simulation.red.length > 0, 20000);
check(l.simulation.red.length > 0 && !(await simulate()).enabled, `main.cpp deleted: the Simulation list says why (${l.simulation.red.map(r => l.simulation.lines[r]).join(' / ')})`);
await clean('main.cpp deleted');
fs.writeFileSync(MAIN, main0);
fs.writeFileSync(CONTROL, '');
l = await until(lists, v => v.simulation.red.includes('control'), 30000);
check(l.simulation.red.includes('control'), `control.cpp emptied: ${l.simulation.lines.control}`);
await clean('control.cpp emptied');
fs.writeFileSync(CONTROL, control0);
l = await until(lists, v => v.simulation.red.length === 0, 30000);
check(l.simulation.red.length === 0, '  put back: all green');

// --- 4. the wiring diagram, mistreated -------------------------------------------------------------------------------------
await app.evaluate(`document.querySelector('[data-wiring-open]')?.scrollIntoView({ block: 'center' }); true`);
await click('[data-wiring-open]');
await until(wiring, v => v.texts.length > 0, 30000);
await canvasTab();
await click(`${CANVAS} .react-flow__node[data-id="board"] .ownstudio-node-head`);
await key('Delete');
const refusal = await until(() => app.evaluate(`document.querySelector('.ownstudio-canvas-refusal')?.textContent ?? ''`), v => !!v, 5000);
let w = await wiring();
check(refusal === 'The board cannot be deleted: a setup has one board.' && w.texts.length > 0, `Delete on the board: "${refusal}", the diagram stays`);
for (const node of ['resistor', 'resistor-2']) {
    await click(`${CANVAS} .react-flow__node[data-id="${node}"] .ownstudio-node-head`);
    await key('Delete');
}
w = await until(wiring, v => !!v.reason);
check(w.reason === 'No wiring diagram yet: wire a load to LOW1 or LOW2.' && w.exports.every(x => !x), `both loads deleted: "${w.reason}", the exports off`);
await click('[data-wiring-export="svg"]');
await clean('the loads deleted, Export pressed anyway');
await click(`${CANVAS} .react-flow__pane`);
await key('z', 2);
await key('z', 2);
w = await until(wiring, v => v.texts.length === 3, 20000);
check(w.texts.length === 3, `  Ctrl+Z twice: both loads and the diagram are back (${w.texts.join(' | ')})`);
await click(`${CANVAS} .react-flow__node[data-id="dc-source"] .ownstudio-node-head`);
for (let v = 13; v <= 24; v++) {
    await click(`${INSPECTOR} [data-field-label="Voltage"] input`);
    await key('a', 2);
    await app.send('Input.insertText', { text: String(v) });
    await key('Enter');
}
w = await until(wiring, x => x.texts.includes('Supply 24 V · limit 1 A'), 30000);
check(w.texts.includes('Supply 24 V · limit 1 A'), `twelve quick voltage edits: the diagram ends on the last (${w.texts[0]})`);
await clean('twelve quick edits with the diagram open');
await shot('offpath2-wiring.png');

// --- 5. lanes and switching -------------------------------------------------------------------------------------------------
const branches = () => git('branch', '--format=%(refname:short)').split('\n').sort().join(',');
const branchesBefore = branches();
const lane = await app.evaluate(`document.querySelector('.ownstudio-timeline-lane')?.dataset.lane ?? null`);
const other = git('branch', '--show-current');
check(!!lane, `a lane to mistreat: ${lane}`);
/** Renames a lane through its menu and the dialog, as a person does: whether the dialog opened, refused, and with what. */
const renameLane = async (from, text) => {
    await click(`.ownstudio-timeline-lane[data-lane="${from}"] .ownstudio-timeline-lane-name`, 'right');
    await click('[data-lane-action="rename"]');
    const opened = await until(() => app.evaluate(`!!document.querySelector('.dialogContent input')`), v => v, 5000);
    await app.evaluate(`(() => { const i = document.querySelector('.dialogContent input'); i?.focus(); i?.select(); })()`);
    if (text) { await app.send('Input.insertText', { text }); } else { await key('Delete'); }
    await key('Enter');
    await sleep(800);
    const open = await app.evaluate(`!!document.querySelector('.dialogContent input')`);
    const message = open ? await app.evaluate(`document.querySelector('.dialogErrorMessage, .dialogContent .error')?.textContent?.trim() ?? ''`) : '';
    if (open) { await key('Escape'); }
    return { opened, refused: open, message };
};
for (const [name, want] of [['', /^A branch needs a name\.$/], ['   ', /^A branch needs a name\.$/], [other, new RegExp(`^A branch named ${other} exists already\.$`)]]) {
    const r = await renameLane(lane, name);
    check(r.opened && r.refused && want.test(r.message) && branches() === branchesBefore, `renamed to ${q(name)}: ${r.opened ? `refused in the dialog, "${r.message}"` : 'the dialog did not open'}`);
    await clean(`rename to ${q(name)}`);
}
const odd = await renameLane(lane, '../x');
const x = await until(() => app.evaluate(`document.querySelector('.ownstudio-timeline-lane')?.dataset.lane ?? null`), v => v === 'x', 15000);
check(odd.opened && !odd.refused && x === 'x' && git('branch', '--list', 'x') !== '', `renamed to "../x": the branch is "${x}", nothing else`);
await renameLane('x', lane);
check(await until(branches, v => v === branchesBefore, 15000) === branchesBefore, `  and back to ${lane} through the dialog`);
await clean('rename to "../x" and back');
for (let i = 0; i < 4; i++) {
    const shown = await app.evaluate(`document.querySelector('.ownstudio-timeline-lane')?.dataset.lane ?? null`);
    if (!shown) { break; }
    await click(`.ownstudio-timeline-lane[data-lane="${shown}"] .ownstudio-timeline-lane-name`, 'right');
    await click('[data-lane-action="hide"]');
    await sleep(600);
}
const more = await app.evaluate(`document.querySelector('[data-lanes-more]')?.textContent ?? null`);
check(/more lanes? ▾/.test(more ?? '') && !await app.evaluate(`!!document.querySelector('.ownstudio-timeline-lane')`), `every lane hidden: "${more}"`);
await click('[data-lanes-more]');
for (let i = 0; i < 4; i++) {
    if (!await click('[data-more-lane]')) { break; }
    await sleep(600);
    if (await app.evaluate(`!!document.querySelector('[data-lanes-more]')`)) { await click('[data-lanes-more]'); }
}
check(!await app.evaluate(`!!document.querySelector('[data-lanes-more]')`), '  each brought back from the list');
await clean('lanes hidden and shown');
const benches = ['design', 'code', 'lab', 'design', 'lab', 'code'];
for (let i = 0; i < 20; i++) {
    await app.clickOn(`[id="shell-tab-${benches[i % 6] === 'code' ? 'explorer-view-container' : `ownstudio.left.${benches[i % 6]}`}"]`);
    if (i === 10) { fs.writeFileSync(MAIN, main0.replace('// ', '//  ')); }
    await sleep(120);
}
await workbench('lab');
await clean('twenty quick workbench switches, main.cpp changed on disk among them');
fs.writeFileSync(MAIN, main0);

const now = new Set(git('rev-list', '--all').split('\n'));
check(commitsBefore.every(c => now.has(c)) && branches() === branchesBefore, `no commit and no branch lost (${commitsBefore.length} commits before, ${now.size} now)`);
await look('the end');
check(!problems.length, `nothing thrown, no error, no broken text, setup.yaml whole${problems.length ? `:\n  ${problems.join('\n  ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
