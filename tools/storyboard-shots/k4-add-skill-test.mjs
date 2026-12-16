// SPDX-License-Identifier: LGPL-2.1-only
// K4 (#136, Q372, frame 68): Add skill… in the AI tab, from a GitHub address, on the stand-in GitHub (never the real one).
// The stand-in holds mattpocock/skills with two skills and an MIT licence at its root (prepare makes it).
// 1. Add skill… › From GitHub… › the repository's address: it holds two skills, so OwnStudio asks which.
// 2. Grill me: a button with the others; its hover says where it came from and names its licence; one skill dot;
//    copied into .agents/skills/ with the repository's licence, mirrored into .claude/skills/ for Claude Code.
// 3. The same address and skill again: refused, nothing changes.
//
// Usage: tools/storyboard-shots/k4-add-skill-test.mjs prepare <github root>
//        OWNSTUDIO_GITHUB_ROOT=<github root> run.sh <port> <setup> tools/storyboard-shots/k4-add-skill-test.mjs <setup> <shots>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { connect, waitForWindow, sleep } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SKILL = name => `---\nname: ${name}\ndescription: ${name} things, for the test. Use when testing.\n---\n# ${name}\n`;

if (process.argv[2] === 'prepare') {
    const github = process.argv[3];
    fs.rmSync(github, { recursive: true, force: true });
    execFileSync(process.env.OWNSTUDIO_PYTHON || 'python3', ['-c', `
import sys, json
from ownstudio_lab import standin
standin.make_repo(sys.argv[1], "mattpocock", "skills", json.loads(sys.argv[2]))
`, github, JSON.stringify({
        'LICENSE': 'MIT License\n\nCopyright (c) 2026 Matt Pocock\n',
        'skills/productivity/grill-me/SKILL.md': SKILL('grill-me'),
        'skills/engineering/tdd/SKILL.md': SKILL('tdd'),
    })], { env: { ...process.env, PYTHONPATH: path.join(root, 'app/python') }, stdio: 'inherit' });
    process.exit(0);
}

const [port, setup, shots = '/tmp/k4'] = process.argv.slice(2);
if (!process.env.OWNSTUDIO_GITHUB_ROOT) {
    console.error('OWNSTUDIO_GITHUB_ROOT must point at the stand-in GitHub (prepare makes it)');
    process.exit(2);
}
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(3000);
await app.send('Page.bringToFront');
// The test window has no focus from the system: a quick pick would close at once on blur.
await app.send('Emulation.setFocusEmulationEnabled', { enabled: true });
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, test, timeout = 20000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
const git = (...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' });
const rows = () => app.evaluate(`JSON.stringify([...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r => r.textContent.trim()))`).then(JSON.parse);
const chooseRow = async text => {
    await until(rows, r => r.some(x => x.includes(text)));
    const at = await app.evaluate(`(() => { const r = [...document.querySelectorAll('.quick-input-list .monaco-list-row')].find(r => r.textContent.includes(${JSON.stringify(text)}));
        if (!r) return null; const x = r.getBoundingClientRect(); return { x: x.x + x.width / 2, y: x.y + x.height / 2 }; })()`);
    if (!at) { return false; }
    await app.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
    await app.click(at.x, at.y);
    return true;
};
const typeAndEnter = async text => {
    await until(() => app.evaluate(`!!document.querySelector('.quick-input-widget:not([style*="display: none"]) input')`), x => x);
    await app.send('Input.insertText', { text });
    await sleep(200);
    await app.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await app.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
};
const buttons = () => app.evaluate(`JSON.stringify([...document.querySelectorAll('[data-skill]')].map(b => ({ name: b.dataset.skill, label: b.textContent.trim(), hover: b.dataset.hover ?? '' })))`).then(JSON.parse);
const toasts = () => app.evaluate(`[...document.querySelectorAll('.theia-notification-list-item')].map(t => t.textContent).join(' | ')`);
const address = 'https://github.com/mattpocock/skills';

await app.clickOn('[id="shell-tab-chat-view-widget"]');
const before = await until(buttons, b => b.length >= 5);
check(!!await until(() => app.evaluate(`!!document.querySelector('[data-skill-add]')`), x => x), `Add skill… under the ${before.length} skills`);
const dots = Number(git('rev-list', '--count', 'HEAD'));

// 1. From GitHub, the repository: two skills there, so a choice.
await app.clickOn('[data-skill-add]');
check(await chooseRow('From GitHub…'), 'Add skill… offers From a folder… and From GitHub…');
await typeAndEnter(address);
const choice = await until(rows, r => r.some(x => x.includes('Grill me')) && r.some(x => x.includes('Tdd')));
check(choice.length === 2, `two skills there, OwnStudio asks which (${JSON.stringify(choice)})`);
await shot('k4-01-choose.png');
check(await chooseRow('Grill me'), 'Grill me chosen');

// 2. Added.
const after = await until(buttons, b => b.some(x => x.name === 'grill-me'));
const grill = after.find(x => x.name === 'grill-me');
check(!!grill && grill.label === 'Grill me' && after.length === before.length + 1, `a Grill me button with the others (${after.map(b => b.label).join(', ')})`);
check(/Added from https:\/\/github\.com\/mattpocock\/skills\./.test(grill?.hover ?? '') && /licence: \.agents\/skills\/grill-me\/LICENSE/.test(grill?.hover ?? ''),
    `its hover: where it came from, its licence (${(grill?.hover ?? '').replace(/\n/g, ' / ')})`);
check(Number(git('rev-list', '--count', 'HEAD')) === dots + 1 && git('log', '-1', '--format=%s').trim() === 'skill: grill-me added', 'one skill dot');
check(/Matt Pocock/.test(fs.readFileSync(path.join(setup, '.agents/skills/grill-me/LICENSE'), 'utf8')), 'the repository\'s licence came with it');
check(fs.existsSync(path.join(setup, '.claude/skills/grill-me/SKILL.md')), 'mirrored for Claude Code');
check(git('status', '--porcelain').trim() === '', 'the setup is clean');
check(/Skill Grill me added: one dot on the timeline\./.test(await until(toasts, t => /Grill me added/.test(t))), 'it says so');
await shot('k4-02-added.png');

// 3. Again: refused.
await app.clickOn('[data-skill-add]');
await chooseRow('From GitHub…');
await typeAndEnter(`${address}/tree/main/skills/productivity/grill-me`);
const refused = await until(toasts, t => /already has a skill named grill-me/.test(t));
check(/The skill was not added: This setup already has a skill named grill-me\./.test(refused), `the same skill again is refused (${refused.slice(-90)})`);
check(Number(git('rev-list', '--count', 'HEAD')) === dots + 1, 'and nothing changes');

check(exceptions.length === 0, `no uncaught exceptions${exceptions.length ? ': ' + exceptions.join(' | ') : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
