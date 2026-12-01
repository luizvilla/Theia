// SPDX-License-Identifier: LGPL-2.1-only
// #60: Lab › Reports opens each report as a page, never as HTML source, and "PASS" only over a judged line.
//   tools/storyboard-shots/run.sh <port> <setup with reports> tools/storyboard-shots/report-test.mjs <setup>
import * as fs from 'node:fs';
import * as path from 'node:path';
import { chooseMenu, connect, sleep, waitForWindow } from './cdp.mjs';

const [port, setup, shot = '/data/ownstudio/build/fixes/report.png'] = process.argv.slice(2);
const app = await connect(port);
await waitForWindow(app);
await sleep(6000);
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); };
const until = async (read, ok, ms = 8000) => { let v; for (const end = Date.now() + ms; Date.now() < end; await sleep(250)) { v = await read(); if (ok(v)) { break; } } return v; };
const reports = fs.readdirSync(path.join(setup, 'ownstudio/reports')).filter(f => f.endsWith('.html')).sort().reverse();
check(reports.length > 0, `${reports.length} reports`);
for (const [i, report] of reports.entries()) {
    check(await chooseMenu(app, 'Lab', 'Reports'), 'Lab › Reports');
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await until(() => app.evaluate(`document.querySelectorAll('.quick-input-list .monaco-list-row').length`), v => v > 0);
    const at = await app.evaluate(`(() => { const r = [...document.querySelectorAll('.quick-input-list .monaco-list-row')].find(r => r.textContent.includes(${JSON.stringify(report.replace('.html', ''))})); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.x + 80, y: b.y + b.height / 2 }; })()`);
    if (at) { await app.click(at.x, at.y); }
    await app.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    const name = report.replace('.html', '');
    const page = await until(() => app.evaluate(`(() => { const f = [...document.querySelectorAll('.ownstudio-report iframe')].find(f => f.getClientRects().length); if (!f) return null;
        const r = f.getBoundingClientRect(); return { title: f.title, w: r.width, h: r.height, html: f.srcdoc }; })()`), v => v?.title === name);
    check(page?.title === name && page.w > 300 && page.h > 150, `${name} opens as a page (${page ? `${Math.round(page.w)}×${Math.round(page.h)}` : 'nothing'})`);
    check(/<svg/.test(page?.html ?? '') && /<table/.test(page?.html ?? ''), '  with its waveform and table');
    check(!/<strong>PASS<\/strong>/.test(page?.html ?? '') || /<td>PASS<\/td>/.test(page.html), '  and PASS only over a judged line');
    if (i === 0) { await sleep(800); fs.writeFileSync(shot, await app.screenshot()); }
}
check(!await app.evaluate(`[...document.querySelectorAll('.monaco-editor .view-line')].some(l => l.textContent.includes('doctype'))`), 'no editor shows HTML source');
check(await app.evaluate(`!!document.querySelector('.ownstudio-report [data-action="open-in-browser"]')`), 'Open in browser is there');
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
