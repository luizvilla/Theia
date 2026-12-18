// SPDX-License-Identifier: LGPL-2.1-only
// Windows rush (docs/windows-rush.md): the trial's Feedback button.
// 1. The status bar shows Feedback; a click opens the box: two questions, Blocked me / Annoying / Idea, the screenshot zone.
// 2. Save with nothing written is refused in the box.
// 3. A note with a pasted screenshot is saved in <home>/feedback/<time>/: note.md, screenshot.png, context.json.
// 4. The questionnaire link opens resources/questionnaire.html in the system browser; the folder link opens the folder.
//
// Usage: OWNSTUDIO_OPEN_LOG=<file> run.sh <port> <setup|-> tools/storyboard-shots/feedback-test.mjs <shots>
//        (run.sh exports OWNSTUDIO_HOME, the throwaway home this test reads)
import fs from 'node:fs';
import path from 'node:path';
import { connect, sleep } from './cdp.mjs';

const [port, shots = '/tmp/feedback'] = process.argv.slice(2);
const home = process.env.OWNSTUDIO_HOME;
const openLog = process.env.OWNSTUDIO_OPEN_LOG;
if (!home || !openLog) {
    console.error('run through run.sh with OWNSTUDIO_OPEN_LOG set');
    process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, test, timeout = 20000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await read().catch(() => undefined);
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const ITEM = '[id="status-bar-ownstudio.feedback"]';
const notes = () => fs.existsSync(path.join(home, 'feedback')) ? fs.readdirSync(path.join(home, 'feedback')) : [];

await until(() => app.evaluate(`!!document.querySelector('${ITEM}')`), x => x, 90000);
await sleep(2000);
await app.send('Page.bringToFront');
await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });

// 1. The button and the box.
check(/Feedback/.test(await app.evaluate(`document.querySelector('${ITEM}')?.textContent ?? ''`)), 'the status bar shows Feedback');
await app.clickOn(ITEM);
const box = await until(() => app.evaluate(`(() => { const c = document.querySelector('.ownstudio-feedback'); if (!c) return null;
    return { areas: c.querySelectorAll('textarea').length, weights: [...c.querySelectorAll('[data-weight]')].map(b => b.textContent.trim()),
             on: c.querySelector('[data-weight].ownstudio-on')?.dataset.weight, shot: c.querySelector('.ownstudio-feedback-shot')?.textContent ?? '' }; })()`), x => !!x);
check(box?.areas === 2, 'the box asks two questions');
check(JSON.stringify(box?.weights) === JSON.stringify(['Blocked me', 'Annoying', 'Idea']) && box?.on === 'annoying',
    `Blocked me / Annoying / Idea, Annoying chosen (${JSON.stringify(box)})`);
check(/Win\+Shift\+S/.test(box?.shot ?? ''), 'it says how to paste a screenshot');
await shot('feedback-01-box.png');

// 2. Nothing written: refused in the box.
const accept = `[...document.querySelectorAll('.dialogControl button')].find(b => b.textContent.trim() === 'Save')`;
await app.evaluate(`${accept}.click()`);
const refusal = await until(() => app.evaluate(`document.querySelector('.dialogControl .error')?.textContent ?? ''`), t => /Write a few words/.test(t), 5000);
check(/Write a few words, or paste a screenshot\./.test(refusal ?? ''), 'Save with nothing written is refused in the box');
check(notes().length === 0, 'and nothing is saved');

// 3. A note with a pasted screenshot.
await app.evaluate(`(() => { const [doing, happened] = document.querySelectorAll('.ownstudio-feedback textarea');
    for (const [area, text] of [[doing, 'simulating the buck example'], [happened, 'the curves never came']]) {
        area.value = text; area.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
await app.evaluate(`[...document.querySelectorAll('.ownstudio-feedback [data-weight]')].find(b => b.dataset.weight === 'blocked').click()`);
await app.evaluate(`new Promise(resolve => { const c = document.createElement('canvas'); c.width = 40; c.height = 30;
    const g = c.getContext('2d'); g.fillStyle = '#ff6b3d'; g.fillRect(0, 0, 40, 30);
    c.toBlob(blob => { const data = new DataTransfer(); data.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
        document.querySelector('.ownstudio-feedback textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
        resolve(true); }, 'image/png'); })`);
check(!!await until(() => app.evaluate(`!!document.querySelector('.ownstudio-feedback-shot img')`), x => x, 5000), 'the pasted screenshot shows in the box');
await shot('feedback-02-filled.png');
await app.evaluate(`${accept}.click()`);
const saved = await until(async () => notes(), n => n.length === 1 && fs.existsSync(path.join(home, 'feedback', n[0], 'note.md')));
check(saved?.length === 1 && /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d$/.test(saved[0]), `one note folder, named by its time (${saved})`);
const dir = saved?.length ? path.join(home, 'feedback', saved[0]) : '';
const note = dir ? fs.readFileSync(path.join(dir, 'note.md'), 'utf8') : '';
check(/^# Blocked me: the curves never came\n/.test(note) && /simulating the buck example/.test(note) && /from the person/.test(note),
    `note.md holds her words and the weight (${note.split('\n')[0]})`);
const png = dir && fs.existsSync(path.join(dir, 'screenshot.png')) ? fs.readFileSync(path.join(dir, 'screenshot.png')) : Buffer.alloc(0);
check(png.subarray(1, 4).toString() === 'PNG' && /!\[screenshot\]\(screenshot\.png\)/.test(note), 'screenshot.png is a PNG, linked from the note');
const context = dir ? JSON.parse(fs.readFileSync(path.join(dir, 'context.json'), 'utf8')) : {};
check(['setup', 'view', 'tabs', 'board', 'window', 'platform'].every(k => k in context), `context.json: ${Object.keys(context).join(', ')}`);
const toast = await until(() => app.evaluate(`[...document.querySelectorAll('.theia-notification-list-item')].map(t => t.textContent).join(' | ')`), t => /Thanks: saved in/.test(t ?? ''));
check(/Thanks: saved in .*feedback/.test(toast ?? ''), 'it says where');
await shot('feedback-03-saved.png');

// 4. The links.
await app.clickOn(ITEM);
await until(() => app.evaluate(`!!document.querySelector('.ownstudio-feedback-links a')`), x => x);
const opened = () => fs.existsSync(openLog) ? fs.readFileSync(openLog, 'utf8') : '';
await app.evaluate(`[...document.querySelectorAll('.ownstudio-feedback-links a')].find(a => /questionnaire/.test(a.textContent)).click()`);
check(/resources\/questionnaire\.html/.test(await until(async () => opened(), t => /questionnaire/.test(t), 5000) ?? ''), 'the questionnaire opens in the system browser');
await app.evaluate(`[...document.querySelectorAll('.ownstudio-feedback-links a')].find(a => /folder/.test(a.textContent)).click()`);
check(new RegExp(`${home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/feedback`).test(await until(async () => opened(), t => /feedback/.test(t), 5000) ?? ''),
    'the folder link opens OwnStudio/feedback');
await app.evaluate(`[...document.querySelectorAll('.dialogControl button')].find(b => b.textContent.trim() === 'Cancel').click()`);
await sleep(500);
check(notes().length === 1, 'Cancel saves nothing');

check(exceptions.length === 0, `no uncaught exceptions${exceptions.length ? ': ' + exceptions.join(' | ') : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
