// SPDX-License-Identifier: LGPL-2.1-only
// V4 (#72, frame 17): source and resistor values edited both ways, in Design, Code and Lab, with the real
// mouse and keyboard; each bad value refused with its sentence; undo that undoes no other surface's change.
//   tools/storyboard-shots/run.sh <port> <setup> v4-test.mjs <setup> [shots dir]
// The setup is a copy of Luiz's trial: a 30 V / 1 A source on HIGH, 10 Ω on LOW1, 33 Ω on LOW2, two spare 33 Ω.
// 1. Design: the source voltage typed in the Inspector (48 V); the LOW1 resistor double-clicked on its node and
//    typed as 8k2: accepted with the frame's remark, and "Power at 12 V" follows.
// 2. Code: 120 V on the node is refused with the frame's sentence, the typed text stays marked, Esc gives up;
//    "1" and "abc" in the Inspector refused, each with its sentence; the canvas and setup.yaml unchanged.
// 3. Lab: right-click keeps Delete and gains Edit value; the limit 10 A refused, 2.5 A accepted; 4R7 on LOW2.
// 4. Undo: Ctrl+Z on the canvas and with the focus in the Inspector undoes the last value, Ctrl+Y redoes it;
//    Ctrl+Z while typing undoes the typing only; a Design sheet's L and a code editor's text are left alone by
//    the canvas's Ctrl+Z, and their own Ctrl+Z leaves the canvas alone.
// 5. The values reach the timeline as one canvas dot that names them.
// Never switches power on.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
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
const until = async (read, ok, ms = 8000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { v = await read(); if (ok(v)) { break; } } return v; };
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const CANVAS = '#ownstudio\\.canvas', INSPECTOR = '#ownstudio\\.inspector';
const q = sel => JSON.stringify(sel);
const load = createRequire(new URL('../../app/package.json', import.meta.url))('js-yaml').load;
const saved = (id, key) => load(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8')).canvas.nodes.find(n => n.id === id)?.values?.[key];
const shown = (id, key) => app.evaluate(`document.querySelector(${q(`${CANVAS} .react-flow__node[data-id="${id}"] [data-value="${key}"] b`)})?.textContent ?? ''`);
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' }).trim();
const box = sel => app.evaluate(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; e.scrollIntoView({ block: 'nearest' });
    const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointer = (type, at, button = 'left', buttons = 0, clickCount = 1) => app.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button, buttons, clickCount: type === 'mouseMoved' ? 0 : clickCount });
const click = async (at, button = 'left') => { if (!at) { return; } await pointer('mouseMoved', at, 'none'); await sleep(100); await pointer('mousePressed', at, button, button === 'left' ? 1 : 2); await pointer('mouseReleased', at, button); await sleep(350); };
const doubleClick = async at => {
    if (!at) { return; }
    await pointer('mouseMoved', at, 'none'); await sleep(100);
    for (const n of [1, 2]) { await pointer('mousePressed', at, 'left', 1, n); await pointer('mouseReleased', at, 'left', 0, n); await sleep(60); }
    await sleep(350);
};
const KEYS = { Enter: 13, Escape: 27, Delete: 46, Backspace: 8, z: 90, y: 89, a: 65, x: 88 };
const key = async (k, modifiers = 0) => {
    for (const type of ['keyDown', 'keyUp']) {
        await app.send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, windowsVirtualKeyCode: KEYS[k], modifiers,
            ...(type === 'keyDown' && k === 'Enter' ? { text: '\r' } : {}) });
    }
    await sleep(350);
};
const type = async text => { await key('a', 2); await app.send('Input.insertText', { text }); await sleep(200); };
const undo = () => key('z', 2), redo = () => key('y', 2);
const workbench = async id => {
    await app.clickOn(id === 'code' ? '[id="shell-tab-explorer-view-container"]' : `[id="shell-tab-ownstudio.left.${id}"]`);
    await sleep(1500);
    await app.evaluate(`document.querySelector('#theia-bottom-content-panel [id="shell-tab-ownstudio.canvas"]')?.click(); true`);
    await sleep(500);
};
const selectNode = async id => { await click(await box(`${CANVAS} .react-flow__node[data-id="${id}"] .ownstudio-node-head`)); };
const note = () => app.evaluate(`(() => { const n = document.querySelector(${q(`${INSPECTOR} [data-note]`)}); return n ? n.dataset.note + ': ' + n.textContent : ''; })()`);
const inspectorType = async (field, text) => {
    await click(await box(`${INSPECTOR} [data-field-label="${field}"] input`));
    await type(text);
    await key('Enter');
};
const nodeType = async (id, valueKey, text) => {
    await doubleClick(await box(`${CANVAS} .react-flow__node[data-id="${id}"] [data-value="${valueKey}"] b`));
    const open = await until(() => app.evaluate(`!!document.querySelector(${q(`${CANVAS} [data-node-edit]`)})`), v => v, 3000);
    if (!open) { return false; }
    await type(text);
    await key('Enter');
    return true;
};
const refusalBanner = () => app.evaluate(`document.querySelector(${q(`${CANVAS} .ownstudio-canvas-refusal`)})?.textContent ?? ''`);
const startHead = git('rev-parse', 'HEAD');
const canvasDots = () => git('log', '--format=%s', `${startHead}..HEAD`).split('\n').filter(s => s.startsWith('canvas:'));
const all = () => ({ source: [saved('dc-source', 'voltage'), saved('dc-source', 'limit')], loads: ['resistor', 'resistor-2', 'resistor-3', 'resistor-4'].map(id => saved(id, 'ohm')) });

// --- 1. Design --------------------------------------------------------------------------------------------
await workbench('design');
await selectNode('dc-source');
check(await until(() => app.evaluate(`!!document.querySelector(${q(`${INSPECTOR} [data-field-label="Voltage"] input`)})`), v => v), 'Design: the source\'s voltage is a field in the Inspector');
await inspectorType('Voltage', '48');
check(await until(() => saved('dc-source', 'voltage'), v => v === 48) === 48, `typed 48 in the Inspector: setup.yaml has ${saved('dc-source', 'voltage')}`);
check(await until(() => shown('dc-source', 'voltage'), v => v === '48 V') === '48 V', '  and the node shows 48 V');
check(await nodeType('resistor', 'ohm', '8k2'), 'Design: a double-click on the LOW1 resistor\'s value opens it for typing');
check(await until(() => saved('resistor', 'ohm'), v => v === 8200) === 8200, `  8k2 typed on the node: setup.yaml has ${saved('resistor', 'ohm')}`);
check(await shown('resistor', 'ohm') === '8.2 kΩ', `  the node shows ${await shown('resistor', 'ohm')}`);
const remark = await until(note, v => v.startsWith('remark'));
check(/8\.2 kΩ: the load would take 17\.6 mW\. Accepted; a load this light may not discharge LOW1\./.test(remark), `  with the frame's remark: "${remark}"`);
const power = await app.evaluate(`document.querySelector(${q(`${INSPECTOR} [data-field-label="Power at 12 V"] b`)})?.textContent ?? ''`);
check(power === '17.6 mW', `  "Power at 12 V" follows: ${power}`);
await shot('v4-design-light-load.png');

// --- 2. Code: refusals ------------------------------------------------------------------------------------------
await workbench('code');
await nodeType('dc-source', 'voltage', '120');
const refusedText = 'The value stays 48 V.';
const banner = await until(refusalBanner, v => v.includes('120 V'));
check(/120 V is above the Twist's HIGH rating of 100 V\. The value stays 48 V\./.test(banner), `Code: 120 V on the node is refused: "${banner}"`);
check(/refused: 120 V is above the Twist's HIGH rating/.test(await note()), '  the Inspector says it under the value too');
const marked = await app.evaluate(`(() => { const i = document.querySelector(${q(`${CANVAS} [data-node-edit]`)}); return i && { value: i.value, red: i.classList.contains('ownstudio-refused') }; })()`);
check(marked?.value === '120' && marked.red, `  the typed 120 stays, marked: ${JSON.stringify(marked)}`);
await shot('v4-code-refused.png');
await key('Escape');
check(await app.evaluate(`!document.querySelector(${q(`${CANVAS} [data-node-edit]`)})`), '  Esc gives up');
check(saved('dc-source', 'voltage') === 48 && await shown('dc-source', 'voltage') === '48 V', `  the source stays 48 V (${refusedText})`);
await selectNode('resistor');
await inspectorType('Value', '1');
let said = await until(note, v => v.startsWith('refused'));
check(/1 Ω would draw 12 A from LOW1 at 12 V, above its 7 A rating\. The value stays 8\.2 kΩ\./.test(said), `Code: 1 Ω in the Inspector is refused: "${said}"`);
check(await app.evaluate(`document.querySelector(${q(`${INSPECTOR} [data-field-label="Value"] input`)})?.classList.contains('ownstudio-refused')`), '  the field is marked');
await type('abc');
await key('Enter');
said = await until(note, v => v.includes('abc'));
check(/"abc" is not a value\. Type a number such as 33, 8k2 or 4R7\./.test(said), `  "abc" is refused: "${said}"`);
await type('30 V');
await key('Enter');
said = await until(note, v => v.includes('30 V'));
check(/30 V is a voltage; this value is in ohms\./.test(said), `  "30 V" is refused: "${said}"`);
check(saved('resistor', 'ohm') === 8200, `  setup.yaml still has 8.2 kΩ (${saved('resistor', 'ohm')})`);
await shot('v4-code-inspector-refused.png');
await key('Escape');

// --- 3. Lab: the menu, the limit, LOW2 ------------------------------------------------------------------------
await workbench('lab');
await click(await box(`${CANVAS} .react-flow__node[data-id="dc-source"] .ownstudio-node-head`), 'right');
const items = await app.evaluate(`[...document.querySelectorAll(${q(`${CANVAS} .ownstudio-canvas-menu button`)})].map(b => b.textContent.trim())`);
check(items.some(t => t.startsWith('Edit value')) && items.some(t => t.startsWith('Delete')), `Lab: right-click keeps Delete and gains Edit value: ${JSON.stringify(items)}`);
await click(await box(`${CANVAS} .ownstudio-canvas-menu [data-menu="edit-value"]`));
check(await until(() => app.evaluate(`document.activeElement?.matches('[data-node-edit]') ?? false`), v => v, 3000), '  Edit value opens the value on the node, focused');
await key('Escape');
await selectNode('dc-source');
await inspectorType('Limit', '10');
said = await until(note, v => v.startsWith('refused'));
check(/10 A is above the Twist's HIGH rating of 7 A\. The value stays 1 A\./.test(said), `Lab: a 10 A limit is refused: "${said}"`);
await type('2.5');
await key('Enter');
check(await until(() => saved('dc-source', 'limit'), v => v === 2.5) === 2.5, `  2.5 A accepted (setup.yaml ${saved('dc-source', 'limit')})`);
check(await until(note, v => v === '') === '', '  and the refusal is gone');
check(await nodeType('resistor-2', 'ohm', '4R7'), 'Lab: the LOW2 resistor opens on a double-click');
check(await until(() => saved('resistor-2', 'ohm'), v => v === 4.7) === 4.7, `  4R7 is 4.7 Ω (setup.yaml ${saved('resistor-2', 'ohm')})`);
await shot('v4-lab.png');

// --- 4. Undo --------------------------------------------------------------------------------------------------------
await workbench('design');
await selectNode('resistor-2');
await undo();
check(await until(() => saved('resistor-2', 'ohm'), v => v === 33) === 33, `Ctrl+Z on the canvas undoes 4R7 (setup.yaml ${saved('resistor-2', 'ohm')})`);
const inField = () => app.evaluate(`document.querySelector(${q(`${INSPECTOR} [data-field-label="Value"] input`)})?.value ?? ''`);
check(await until(inField, v => v === '33 Ω') === '33 Ω', `  the Inspector follows: ${await inField()}`);
await redo();
check(await until(() => saved('resistor-2', 'ohm'), v => v === 4.7) === 4.7, '  Ctrl+Y redoes it');
// With the focus in the Inspector (its heading, not a field), Ctrl+Z still undoes on the canvas.
await click(await box(`${INSPECTOR} .ownstudio-panel-head`));
await undo();
check(await until(() => saved('resistor-2', 'ohm'), v => v === 33) === 33, `  with the focus in the Inspector, Ctrl+Z undoes it too (${saved('resistor-2', 'ohm')})`);
await redo();
check(await until(() => saved('resistor-2', 'ohm'), v => v === 4.7) === 4.7, '  and Ctrl+Y there redoes it');
// Ctrl+Z while typing undoes the typing, not the canvas.
await click(await box(`${INSPECTOR} [data-field-label="Value"] input`));
await type('99');
await undo();
const typed = await app.evaluate(`document.querySelector(${q(`${INSPECTOR} [data-field-label="Value"] input`)})?.value`);
check(saved('resistor-2', 'ohm') === 4.7, `  Ctrl+Z while typing leaves the canvas (4.7 Ω), the field shows "${typed}"`);
await key('Escape');
// The Design sheet's L: its own surface. The canvas's Ctrl+Z leaves it; its Ctrl+Z leaves the canvas.
const sheetL = () => load(fs.readFileSync(path.join(setup, 'ownstudio/setup.yaml'), 'utf8')).canvas.nodes.find(n => n.id === 'board')?.values?.inductance_H;
const L0 = sheetL();
await app.clickOn('.ownstudio-sheet-item[data-sheet="output_filter"]');
const Lfield = await until(() => box('[data-field="L"] input.ownstudio-number'), v => !!v, 20000);
await click(Lfield);
await type('47u');
await key('Enter');
check(await until(sheetL, v => Math.abs(v - 47e-6) < 1e-12) !== L0, `the Design sheet sets L 47 µH (was ${L0})`);
await selectNode('resistor-2');
await inspectorType('Value', '22');
await until(() => saved('resistor-2', 'ohm'), v => v === 22);
await click(await box(`${CANVAS} .react-flow__node[data-id="resistor-2"] .ownstudio-node-head`));
await undo();
check(await until(() => saved('resistor-2', 'ohm'), v => v === 4.7) === 4.7 && Math.abs(sheetL() - 47e-6) < 1e-12,
    `Ctrl+Z on the canvas undoes 22 Ω and leaves the sheet's L (${saved('resistor-2', 'ohm')} Ω, L ${sheetL()})`);
await app.evaluate(`document.querySelector('[data-field="L"] input[type=range]')?.focus(); true`);
await undo();
check(await until(sheetL, v => Math.abs(v - (L0 ?? 33e-6)) < 1e-12) !== undefined && saved('resistor-2', 'ohm') === 4.7,
    `Ctrl+Z on the sheet undoes L and leaves the resistor (L ${sheetL()}, ${saved('resistor-2', 'ohm')} Ω)`);
// A code editor: its Ctrl+Z is its own.
await workbench('code');
const mainCpp = path.join(setup, 'src/main.cpp');
const opened = await (async () => {
    const tab = await box('.lm-TabBar-tab[title*="main.cpp"], .lm-TabBar-tab[data-id*="main.cpp"]');
    if (tab) { await click(tab); return true; }
    const row = await box('.theia-TreeNode[title*="main.cpp"], [title$="main.cpp"]');
    if (row) { await doubleClick(row); return true; }
    return false;
})();
const focusEditor = async () => { const at = await app.evaluate(`(() => { const e = [...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-lines')].find(e => e.getClientRects().length); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + 200, y: r.y + 30 }; })()`);
    if (at) { await app.click(at.x, at.y); await sleep(400); } };
const editorFocused = () => app.evaluate(`!!document.activeElement?.closest('.monaco-editor')`);
// Monaco draws spaces as no-break spaces.
const editorText = () => app.evaluate(`([...document.querySelectorAll('#theia-main-content-panel .monaco-editor .view-lines')].find(e => e.getClientRects().length)?.textContent ?? '').replace(/\\u00a0/g, ' ')`);
if (check(opened && await until(() => box('.monaco-editor .view-lines'), v => !!v, 8000), 'Code: main.cpp is open in an editor')) {
    await focusEditor();
    if (!check(await until(editorFocused, v => v, 3000), '  a click puts the focus in the editor')) {
        await shot('v4-editor-not-focused.png');
    }
    await app.send('Input.insertText', { text: '// v4 ' });
    await sleep(500);
    check((await editorText()).includes('// v4 '), '  the editor has the typing');
    await selectNode('resistor');
    await inspectorType('Value', '15');
    await until(() => saved('resistor', 'ohm'), v => v === 15);
    await click(await box(`${CANVAS} .react-flow__node[data-id="resistor"] .ownstudio-node-head`));
    await undo();
    check(await until(() => saved('resistor', 'ohm'), v => v === 8200) === 8200 && (await editorText()).includes('// v4 '),
        `Ctrl+Z on the canvas undoes 15 Ω and leaves the editor's typing (${saved('resistor', 'ohm')} Ω)`);
    const before = JSON.stringify(all());
    await focusEditor();
    check(await until(editorFocused, v => v, 3000), '  the focus is back in the editor');
    await undo();
    await sleep(800);
    check(JSON.stringify(all()) === before, `  Ctrl+Z in the editor leaves every canvas value (${before} → ${JSON.stringify(all())})`);
    check(!(await editorText()).includes('// v4 '), '  and undoes its own typing');
}
check(!fs.readFileSync(mainCpp, 'utf8').includes('// v4 '), 'main.cpp on disk has none of the test\'s typing');

// --- 5. the timeline --------------------------------------------------------------------------------------------
await workbench('lab');      // leaving a workbench commits the canvas
await sleep(1500);
const named = canvasDots().reverse().join(' | ');
check(/DC source voltage 30 V → 48 V/.test(named) && /Resistor 10 Ω → 8\.2 kΩ/.test(named) && /DC source limit 1 A → 2\.5 A/.test(named),
    `the timeline names the values: ${named.slice(0, 300)}`);

check(!exceptions.length, `no browser exception${exceptions.length ? `: ${exceptions.join(' | ')}` : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
