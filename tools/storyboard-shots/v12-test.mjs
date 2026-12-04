// SPDX-License-Identifier: LGPL-2.1-only
// V12 (#80, frame 25, Q271): the wiring diagram is TWIST's own draw.io drawing, its labels filled from the canvas.
// On a copy of Luiz's trial (10 Ω on LOW1, 33 Ω on LOW2), in the Lab, with the real mouse and keyboard:
// 1. "Wiring diagram" under the Experiment checklist opens it in the centre: a load on each leg, its labels the
//    canvas's (each as wiring.js computes it from setup.yaml); the window asks the network for nothing.
// 2. Labels follow the canvas: the 33 Ω deleted (single leg), LOW2 dragged onto the 10 Ω (two legs sharing it),
//    the source set to 24 V in the Inspector.
// 3. Export SVG and Export PDF write ownstudio/wiring/<template>.svg|pdf: the SVG has the labels, the PDF is one page
//    that opens (pdftoppm renders it into the shots).
// 4. Edit in draw.io: with OWNSTUDIO_DRAWIO set to a stand-in, it opens the filled .drawio there; without, it is off and
//    says draw.io is not installed.
// 5. Off the path: the source deleted, the window says why there is no diagram and the exports are off; Ctrl+Z
//    brings the drawing back.
//   tools/storyboard-shots/run.sh <port> <setup> v12-test.mjs <setup> [shots dir]
// Never switches power on.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import { connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shots = '/data/ownstudio/build/slice2/shots'] = process.argv.slice(2);
fs.mkdirSync(shots, { recursive: true });
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const { chooseWiring } = await import(path.join(ROOT, 'app/packages/ownstudio-core/lib/common/wiring.js'));
const app = await connect(port);
const exceptions = [], requests = [];
await app.send('Runtime.enable');
await app.send('Network.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
app.on('Network.requestWillBeSent', e => requests.push(e.request.url));
await waitForWindow(app);
await sleep(5000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, ok, ms = 15000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const CANVAS = '#ownstudio\\.canvas', INSPECTOR = '#ownstudio\\.inspector';
const q = sel => JSON.stringify(sel);
const load = createRequire(new URL('../../app/package.json', import.meta.url))('js-yaml').load;
const yaml = () => load(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8'));
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : 1 });
const click = async at => { if (!at) { return false; } await pointer('mouseMoved', at, 'none'); await sleep(100); await pointer('mousePressed', at, 'left', 1); await pointer('mouseReleased', at); await sleep(400); return true; };
const drag = async (a, b) => {
    if (!a || !b) { return; }
    await pointer('mouseMoved', a, 'none'); await sleep(150);
    await pointer('mousePressed', a, 'left', 1);
    for (let i = 1; i <= 14; i++) { await pointer('mouseMoved', { x: a.x + (b.x - a.x) * i / 14, y: a.y + (b.y - a.y) * i / 14 }, 'left', 1); }
    await sleep(150); await pointer('mouseReleased', b); await sleep(700);
};
const KEYS = { Delete: 46, Enter: 13, z: 90, a: 65 };
const key = async (k, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], modifiers });
    }
    await sleep(500);
};
const handle = (id, p) => box(`${CANVAS} .react-flow__node[data-id="${id}"] .react-flow__handle[data-handleid="${p}"]`);
const selectNode = async id => { await click(await box(`${CANVAS} .react-flow__node[data-id="${id}"] .ownstudio-node-head`)); };
/** The diagram as shown: its template, the panel's Template line, the text of its SVG, the reason when there is none. */
const shown = () => app.evaluate(`(() => { const img = document.querySelector('[data-wiring-diagram]');
    const svg = img ? decodeURIComponent(img.getAttribute('src').replace(/^data:image\\/svg\\+xml;charset=utf-8,/, '')) : '';
    const texts = [...new DOMParser().parseFromString(svg || '<svg/>', 'image/svg+xml').querySelectorAll('text')].map(t => t.textContent);
    return JSON.stringify({ template: img?.dataset.wiringDiagram ?? null, title: document.querySelector('[data-wiring-template]')?.textContent ?? null,
        texts, reason: document.querySelector('[data-wiring-reason]')?.textContent ?? null, problem: document.querySelector('[data-wiring-problem]')?.textContent ?? null,
        exports: [...document.querySelectorAll('[data-wiring-export]')].map(b => !b.disabled),
        edit: !document.querySelector('[data-wiring-edit]')?.disabled }); })()`).then(JSON.parse);
/** What wiring.js expects from setup.yaml's canvas: the template and each label as the drawing reads it. */
const expected = () => {
    const choice = chooseWiring(yaml().canvas);
    if (!choice.ok) { return { reason: choice.reason }; }
    const l = choice.wiring.labels;
    return { template: choice.wiring.template, title: choice.wiring.title,
        texts: [`Supply ${l.supply} · limit ${l.limit}`, ...(l.load ? [`Load ${l.load}`] : [`Load ${l.load1}`, `Load ${l.load2}`])] };
};
const matches = (s, e) => !!s && s.template === e.template && s.title === e.title && e.texts.every(t => s.texts.includes(t));
const follows = async what => {
    const e = expected();
    const s = await until(shown, v => matches(v, e), 30000);
    check(matches(s, e), `${what}: ${e.title}, ${e.texts.join(' | ')}${matches(s, e) ? '' : ` (shown ${JSON.stringify({ ...s, texts: s?.texts.filter(t => /Supply|Load/.test(t)) })})`}`);
};

// --- 1. opened from the Experiment checklist ---------------------------------------------------------------------------
await app.clickOn('[id="shell-tab-ownstudio.left.lab"]');
await sleep(1500);
await app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
await until(() => app.evaluate(`!!document.querySelector(${q(`${CANVAS} .react-flow__node[data-id="board"]`)})`), v => v, 30000);
await app.evaluate(`document.querySelector('[data-wiring-open]')?.scrollIntoView({ block: 'center' }); true`);
check(await click(await box('[data-wiring-open]')), '"Wiring diagram" under the Experiment checklist');
const first = await until(shown, v => !!v.template || !!v.reason || !!v.problem, 30000);
check(!first.problem, `drawn with draw.io's viewer${first.problem ? `: ${first.problem}` : ''}`);
await follows('the trial');
await shot('v12-trial.png');

// --- 2. labels follow the canvas --------------------------------------------------------------------------------------
await selectNode('resistor-2');
await key('Delete');
await follows('the 33 Ω deleted');
await drag(await handle('board', 'LOW2'), await handle('resistor', 'in'));
await follows('LOW2 dragged onto the 10 Ω');
await selectNode('dc-source');
const voltage = `${INSPECTOR} [data-field-label="Voltage"] input`;
check(await click(await box(voltage)), 'the source\'s Voltage in the Inspector');
await key('a', 2);
await app.send('Input.insertText', { text: '24' });
await key('Enter');
await until(() => yaml().canvas.nodes.find(n => n.id === 'dc-source')?.values?.voltage, v => v === 24, 10000);
await follows('the source set to 24 V');
await app.evaluate(`document.querySelector('[data-wiring-diagram]')?.scrollIntoView({ block: 'center' }); true`);
await shot('v12-frame25.png');

// --- 3. exports ------------------------------------------------------------------------------------------------------
const template = expected().template;
for (const format of ['svg', 'pdf']) {
    const file = path.join(setup, `ownstudio/wiring/${template}.${format}`);
    fs.rmSync(file, { force: true });
    await click(await box(`[data-wiring-export="${format}"]`));
    const at = await until(() => app.evaluate(`document.querySelector('[data-wiring-exported]')?.dataset.wiringExported ?? ''`), v => v === file && fs.existsSync(file), 60000);
    check(at === file && fs.existsSync(file), `Export ${format.toUpperCase()} writes ${path.relative(setup, file)}`);
}
const svg = fs.readFileSync(path.join(setup, `ownstudio/wiring/${template}.svg`), 'utf8');
check(expected().texts.every(t => svg.includes(t)), '  the SVG has the canvas\'s labels');
const pdf = path.join(setup, `ownstudio/wiring/${template}.pdf`);
let pages = '';
try { pages = /Pages:\s+(\d+)/.exec(execFileSync('pdfinfo', [pdf], { encoding: 'utf8' }))?.[1] ?? ''; } catch (e) { pages = `pdfinfo: ${String(e.stderr ?? e).trim()}`; }
check(pages === '1', `  the PDF opens: ${pages} page`);
try {
    execFileSync('pdftoppm', ['-png', '-r', '60', '-singlefile', pdf, path.join(shots, 'v12-export-pdf')]);
    const text = execFileSync('pdftotext', [pdf, '-'], { encoding: 'utf8' });
    check(expected().texts.every(t => text.replace(/\s+/g, ' ').includes(t)), '  the PDF has the labels as text');
} catch (e) { check(false, `  the PDF renders: ${String(e.stderr ?? e).trim()}`); }

// --- 4. Edit in draw.io ------------------------------------------------------------------------------------------------
const s4 = await shown();
const stand = process.env.OWNSTUDIO_DRAWIO;
if (stand) {
    const record = `${stand}.args`;
    fs.rmSync(record, { force: true });
    check(s4.edit, 'Edit in draw.io is on (OWNSTUDIO_DRAWIO, a stand-in)');
    await click(await box('[data-wiring-edit]'));
    const args = await until(() => fs.existsSync(record) ? fs.readFileSync(record, 'utf8').trim() : '', v => !!v, 10000);
    const file = path.join(setup, `ownstudio/wiring/${template}.drawio`);
    check(args === file, `  it opens the filled drawing (${args})`);
    const drawio = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    check(/supply="24 V"/.test(drawio) && /placeholders="1"/.test(drawio), '  the file is still the drawing, its values on the root: 24 V');
} else {
    const note = await app.evaluate(`document.querySelector('[data-wiring-no-drawio]')?.textContent ?? ''`);
    check(!s4.edit && /not installed/.test(note), `Edit in draw.io is off: "${note}"`);
}

// --- 5. off the path: no source, then Ctrl+Z ---------------------------------------------------------------------------
await selectNode('dc-source');
await key('Delete');
const none = await until(shown, v => !!v.reason, 15000);
check(none.reason === 'No wiring diagram yet: wire a DC source to HIGH.' && !none.template, `the source deleted: "${none.reason}"`);
check(none.exports.every(x => !x) && !none.edit, '  the exports are off');
await shot('v12-no-template.png');
await click(await box(`${CANVAS} .react-flow__pane`));
await key('z', 2);
await follows('Ctrl+Z: the source is back, and the drawing');

const external = requests.filter(u => !/^(data|blob|file|about|chrome|devtools|vscode-\w+):/.test(u) && !/^(https?|wss?):\/\/(localhost|127\.0\.0\.1)[:/]/.test(u));
check(!external.length, `the window asked the network for nothing${external.length ? `: ${[...new Set(external)].slice(0, 5).join(', ')}` : ''}`);
check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
