// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133, #49, Q365, frame 68): signing in to the agents without a terminal, at the top of the AI tab.
//
// Nothing here reaches anyone's account: the agents' installs are empty stand-ins made in OWNSTUDIO_HOME, and their
// login and status commands are tools/storyboard-shots/fake-agent-cli.mjs (OWNSTUDIO_AGENT_CLI). Install is never clicked.
// 1. Nothing installed: each agent's row says "not installed" with Install; its hover names the size, the terms and the bench.
// 2. Both installed: "installed" with Sign in. A message to Codex points at Sign in, and nothing runs.
// 3. Sign in on Claude Code: "waiting for your browser…", Cancel and "Open the page again"; then "signed in as …", no button.
// 4. Sign in on Codex, then Cancel: back to Sign in, still signed out.
// 5. Claude Code's login gone (the stand-in signed out): when the window comes back, "login expired" and Sign in again.
//
// Usage: OWNSTUDIO_AGENT_CLI=tools/storyboard-shots/fake-agent-cli.mjs OWNSTUDIO_STORYBOARD_AGENT_STATE=<file> \
//          run.sh <port> <setup> tools/storyboard-shots/k1-signin-test.mjs <setup> <shots>
import fs from 'node:fs';
import path from 'node:path';
import { connect, waitForWindow, sleep } from './cdp.mjs';
import { AGENT_PINS, agentEntry, agentFolder } from '../../app/packages/ownstudio-core/lib/common/agent-pins.js';

const [port, , shots = '/tmp/k1'] = process.argv.slice(2);
const home = process.env.OWNSTUDIO_HOME;
const stateFile = process.env.OWNSTUDIO_STORYBOARD_AGENT_STATE;
if (!home || !stateFile || !process.env.OWNSTUDIO_AGENT_CLI) {
    console.error('OWNSTUDIO_HOME, OWNSTUDIO_AGENT_CLI and OWNSTUDIO_STORYBOARD_AGENT_STATE must be set');
    process.exit(2);
}
fs.writeFileSync(stateFile, '{}');
fs.mkdirSync(shots, { recursive: true });
const app = await connect(port);
const exceptions = [];
await app.send('Runtime.enable');
app.on('Runtime.exceptionThrown', e => exceptions.push(e.exceptionDetails?.exception?.description ?? e.exceptionDetails?.text));
await waitForWindow(app);
await sleep(3000);
await app.send('Page.bringToFront');
let failures = 0;
const check = (ok, line) => { if (!ok) { failures++; } console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`); return ok; };
const until = async (read, test, timeout = 15000) => {
    let last;
    for (const end = Date.now() + timeout; Date.now() < end; await sleep(200)) {
        last = await read();
        if (test(last)) { return last; }
    }
    return last;
};
const shot = async name => { await sleep(400); fs.writeFileSync(path.join(shots, name), await app.screenshot()); };
/** The AI tab's agent rows: id → { state, line, button, hover, page }. */
const rows = () => app.evaluate(`JSON.stringify(Object.fromEntries([...document.querySelectorAll('[data-agent]')].map(r => [r.dataset.agent, {
    state: r.dataset.agentState, line: r.querySelector('[data-agent-line]')?.textContent.trim() ?? '',
    button: r.querySelector('[data-agent-action]')?.textContent.trim() ?? '', hover: r.dataset.hover ?? '',
    page: !!r.querySelector('[data-agent-page]') }])))`).then(JSON.parse);
const focus = () => app.evaluate(`window.dispatchEvent(new Event('focus')); true`);
const press = (id, action) => app.clickOn(`[data-agent="${id}"] [data-agent-action="${action}"]`);
/** An install as OwnStudio leaves it: the agent's folder, its entry, the mark written last; nothing to run. */
function standInInstall(id) {
    const folder = path.join(home, '.agents', agentFolder(id));
    const entry = path.join(folder, agentEntry(id, { platform: process.platform, arch: process.arch, musl: false }));
    fs.mkdirSync(id === 'claude' ? entry : path.dirname(entry), { recursive: true });
    if (id !== 'claude') { fs.writeFileSync(entry, ''); }
    fs.writeFileSync(path.join(folder, '.installed'), '{}');
}

await app.clickOn('[id="shell-tab-chat-view-widget"]');
let r = await until(rows, x => x.claude && x.codex);
// 1. Nothing installed.
check(r.claude?.state === 'not-installed' && r.claude.line === 'not installed' && r.claude.button === 'Install', `Claude Code: not installed, Install (${JSON.stringify(r.claude)})`);
check(r.codex?.state === 'not-installed' && r.codex.button === 'Install', `Codex: not installed, Install (${JSON.stringify(r.codex)})`);
check(/about 190 MB/.test(r.claude?.hover) && /Anthropic's terms/.test(r.claude?.hover) && /Your guard is the bench/.test(r.claude?.hover),
    `the hover names the size, the terms and the bench (${r.claude?.hover})`);
await shot('k1-01-not-installed.png');

// 2. Both installed (stand-ins), signed out.
standInInstall('claude');
standInInstall('codex');
await focus();
r = await until(rows, x => x.claude?.state === 'signed-out' && x.codex?.state === 'signed-out');
check(r.claude?.line === 'installed' && r.claude.button === 'Sign in' && r.codex?.button === 'Sign in', `installed: Sign in on both (${JSON.stringify(r)})`);
await app.clickOn('#chat-view-widget .monaco-editor .view-lines');
await app.send('Input.insertText', { text: '@Codex hello' });
await sleep(400);
for (const key of [['Escape', 27], ['Enter', 13]]) {
    for (const type of ['keyDown', 'keyUp']) { await app.send('Input.dispatchKeyEvent', { type, key: key[0], code: key[0], windowsVirtualKeyCode: key[1] }); }
}
const answer = await until(() => app.evaluate(`[...document.querySelectorAll('#chat-view-widget .theia-ChatNode')].pop()?.innerText ?? ''`), t => /Sign in to Codex first/.test(t));
check(/Sign in to Codex first/.test(answer) && /top of the AI tab/.test(answer), `a message to Codex points at Sign in (${answer.slice(0, 160)})`);
await shot('k1-02-sign-in.png');

// 3. Claude Code: the browser login, then signed in.
fs.writeFileSync(stateFile, JSON.stringify({ loginMs: 4000 }));
await press('claude', 'sign-in');
r = await until(rows, x => x.claude?.state === 'waiting' && x.claude.page, 8000);
check(r.claude?.line.startsWith('waiting for your browser…') && r.claude.button === 'Cancel' && r.claude.page, `waiting: Cancel and Open the page again (${JSON.stringify(r.claude)})`);
await shot('k1-03-waiting.png');
r = await until(rows, x => x.claude?.state === 'signed-in', 15000);
check(r.claude?.line === 'signed in as student@school.fr' && !r.claude.button, `signed in as the account, no button (${JSON.stringify(r.claude)})`);
check(JSON.parse(fs.readFileSync(stateFile, 'utf8')).claude === true, 'the stand-in login ran to its end');

// 4. Codex: Sign in, then Cancel.
fs.writeFileSync(stateFile, JSON.stringify({ claude: true, loginMs: 20000 }));
await press('codex', 'sign-in');
r = await until(rows, x => x.codex?.state === 'waiting', 8000);
check(r.codex?.button === 'Cancel', `Codex waiting, with Cancel (${JSON.stringify(r.codex)})`);
await press('codex', 'cancel');
r = await until(rows, x => x.codex?.state === 'signed-out', 10000);
check(r.codex?.button === 'Sign in' && !JSON.parse(fs.readFileSync(stateFile, 'utf8')).codex, `Cancel: back to Sign in, nothing signed in (${JSON.stringify(r.codex)})`);
await shot('k1-04-signed-in.png');

// 5. Claude Code's login expires.
fs.writeFileSync(stateFile, JSON.stringify({ claude: false }));
await focus();
r = await until(rows, x => x.claude?.state === 'expired');
check(r.claude?.line === 'login expired' && r.claude.button === 'Sign in again', `expired: Sign in again (${JSON.stringify(r.claude)})`);
await shot('k1-05-expired.png');

check(!exceptions.length, `no exceptions in the window (${exceptions.slice(0, 3).join(' | ')})`);
console.log(failures ? `${failures} failed` : 'all passed');
process.exit(failures ? 1 : 0);
