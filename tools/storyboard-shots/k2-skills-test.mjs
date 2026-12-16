// SPDX-License-Identifier: LGPL-2.1-only
// K2 (#134, Q355, Q357, Q373, frame 68): the setup's skills, in the AI tab and in Settings › Updates.
//
// The setup holds the Twist's five skills in .agents/skills/ (prepare: copied from a copy of the boards folder,
// OWNSTUDIO_BOARDS, so a newer version can be shipped during the test). No agent is installed and none is run.
// 1. Opening the setup mirrors the skills into .claude/skills/ (ignored by git).
// 2. The AI tab shows five buttons, two a row; a hover says what each covers; a click opens its SKILL.md.
// 3. A skill edited on disk shows "edited" when the window comes back.
// 4. The board ships newer Twist and Buck tuning skills: Settings › Updates offers Twist only, names Buck tuning in
//    the hover; Update makes one dot, the edited skill keeps its edit.
//
// Usage: tools/storyboard-shots/k2-skills-test.mjs prepare <setup> <boards copy>
//        OWNSTUDIO_BOARDS=<boards copy> run.sh <port> <setup> tools/storyboard-shots/k2-skills-test.mjs <setup> <shots>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chooseMenu, connect, waitForWindow, sleep } from './cdp.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const python = process.env.OWNSTUDIO_PYTHON || 'python3';
const git = (setup, ...args) => execFileSync('git', ['-C', setup, ...args], { encoding: 'utf8' });

if (process.argv[2] === 'prepare') {
    // The trial setup predates K2: give it the board's skills as a new setup gets them, in one commit.
    const [, , , setup, boards] = process.argv;
    fs.rmSync(boards, { recursive: true, force: true });
    fs.cpSync(path.join(root, 'boards'), boards, { recursive: true });
    execFileSync(python, ['-c', `
import sys, yaml
from ownstudio_lab import skills, setups as su
setup, boards = sys.argv[1], sys.argv[2]
path = setup + "/ownstudio/setup.yaml"
data = yaml.safe_load(open(path)) or {}
data["skills"] = skills.copy_board_skills(setup, boards, "twist", None)
yaml.safe_dump(data, open(path, "w"), sort_keys=False)
ignore = open(setup + "/.gitignore").read() if __import__("os").path.exists(setup + "/.gitignore") else ""
if ".claude/skills/" not in ignore.splitlines():
    open(setup + "/.gitignore", "a").write(("" if not ignore or ignore.endswith("\\n") else "\\n") + ".claude/skills/\\n")
su.commit_event(setup, "skill", "skill: the board's skills")
`, setup, boards], { env: { ...process.env, PYTHONPATH: path.join(root, 'app/python') }, stdio: 'inherit' });
    process.exit(0);
}

const [port, setup, shots = '/tmp/k2'] = process.argv.slice(2);
const boards = process.env.OWNSTUDIO_BOARDS;
if (!boards || boards === path.join(root, 'boards')) {
    console.error('OWNSTUDIO_BOARDS must be a copy of the boards folder (prepare makes one)');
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
const buttons = () => app.evaluate(`JSON.stringify([...document.querySelectorAll('[data-skill]')].map(b => ({
    name: b.dataset.skill, label: b.childNodes[0]?.textContent.trim() ?? '', edited: b.dataset.skillEdited === 'true',
    mark: b.querySelector('.ownstudio-skill-mark')?.textContent ?? '', hover: b.dataset.hover ?? '', top: Math.round(b.getBoundingClientRect().top) })))`).then(JSON.parse);
const focus = () => app.evaluate(`window.dispatchEvent(new Event('focus')); true`);
const five = ['buck-tuning', 'grilling', 'ownstudio', 'owntech-sdk', 'twist'];

// 1. The mirror, built when the setup opened.
const mirror = path.join(setup, '.claude/skills');
await until(async () => fs.existsSync(mirror) ? fs.readdirSync(mirror).sort() : [], x => x.length === 5);
check(JSON.stringify(fs.existsSync(mirror) ? fs.readdirSync(mirror).sort() : []) === JSON.stringify(five), 'opening the setup mirrors the five skills into .claude/skills/');
check(git(setup, 'status', '--porcelain').trim() === '', 'the mirror leaves the setup clean (ignored by git)');

// 2. The AI tab's buttons.
await app.clickOn('[id="shell-tab-chat-view-widget"]');
let b = await until(buttons, x => x.length === 5);
check(JSON.stringify(b.map(x => x.label)) === JSON.stringify(['Buck tuning', 'Grilling', 'OwnStudio', 'SDK calls', 'Twist']),
    `five buttons (${b.map(x => x.label).join(', ')})`);
check(b.length === 5 && b[0].top === b[1].top && b[2].top === b[3].top && b[1].top < b[2].top, 'two a row');
check(b.every(x => !x.edited && !x.mark), 'none edited');
check(/Ports, sensors|hardware/.test(b.find(x => x.name === 'twist')?.hover ?? '') && /Click to open \.agents\/skills\/twist\/SKILL\.md/.test(b.find(x => x.name === 'twist')?.hover ?? ''),
    `the hover says what it covers and where a click goes (${b.find(x => x.name === 'twist')?.hover})`);
check(/licence: \.agents\/skills\/grilling\/LICENSE/.test(b.find(x => x.name === 'grilling')?.hover ?? ''), 'grilling\'s hover names its licence');
await shot('k2-01-skills.png');
await app.clickOn('[data-skill="twist"]');
const opened = await until(() => app.evaluate(`[...document.querySelectorAll('.lm-TabBar-tab.lm-mod-current .lm-TabBar-tabLabel')].map(t => t.textContent).join('|')`),
    x => /SKILL\.md/.test(x));
check(/SKILL\.md/.test(opened), `a click opens its SKILL.md (${opened})`);
const editorText = await until(() => app.evaluate(`[...document.querySelectorAll('.monaco-editor .view-lines')].map(e => e.textContent).join(' ')`),
    x => /The\sTwist/.test(x));
check(/The\sTwist/.test(editorText), 'the Twist skill\'s text is in the editor');

// 3. Edited on disk: "edited" when the window comes back.
const buck = path.join(setup, '.agents/skills/buck-tuning/SKILL.md');
fs.appendFileSync(buck, '\nOur lab: never above 0.003 for kp.\n');
if (!await app.evaluate(`!!document.querySelector('#chat-view-widget')?.getClientRects().length`)) {
    await app.clickOn('[id="shell-tab-chat-view-widget"]');
}
await focus();
b = await until(buttons, x => x.find(y => y.name === 'buck-tuning')?.edited);
const edited = b.find(x => x.name === 'buck-tuning');
check(edited?.edited && edited.mark === 'edited' && /Edited in this setup/.test(edited.hover), 'Buck tuning is marked "edited", its hover says updates never replace it');
check(b.filter(x => x.edited).length === 1, 'only that one');
await shot('k2-02-edited.png');

// 4. Newer skills from the board: only the unedited one is offered.
for (const name of ['twist', 'buck-tuning']) {
    fs.appendFileSync(path.join(boards, 'twist/skills', name, 'SKILL.md'), '\nA newer note from OwnTech.\n');
}
await focus();
await chooseMenu(app, 'Setup', 'Settings…');
await until(() => app.evaluate(`!!document.querySelector('[data-settings-section="updates"]')`), x => x);
await app.clickOn('[data-settings-section="updates"]');
const sub = () => app.evaluate(`document.querySelector('[data-updates-sub="skills"]')?.textContent ?? ''`);
const line = await until(sub, x => /update/.test(x));
check(line === '1 update: Twist', `Skills: "${line}"`);
const hover = await app.evaluate(`document.querySelector('[data-updates-hover="skills"]')?.title ?? ''`);
check(/Buck tuning: a newer version, not applied: you edited this skill/.test(hover), `the hover names the edited one ("${hover.replace(/\n/g, ' / ')}")`);
await shot('k2-03-updates.png');
const dots = Number(git(setup, 'rev-list', '--count', 'HEAD'));
await app.clickOn('[data-updates-action="skills:update"]');
const said = await until(() => app.evaluate(`document.querySelector('[data-updates-said="skills"]')?.textContent ?? ''`), x => !!x);
check(said === 'Updated: Twist. One dot on the timeline.', `"${said}"`);
check(Number(git(setup, 'rev-list', '--count', 'HEAD')) === dots + 1 && /^skill: twist updated$/.test(git(setup, 'log', '-1', '--format=%s').trim()), 'one update dot');
check(/A newer note from OwnTech/.test(fs.readFileSync(path.join(setup, '.agents/skills/twist/SKILL.md'), 'utf8'))
    && /A newer note from OwnTech/.test(fs.readFileSync(path.join(mirror, 'twist/SKILL.md'), 'utf8')), 'Twist is the newer one, in the mirror too');
check(/Our lab: never above 0.003/.test(fs.readFileSync(buck, 'utf8')) && !/A newer note/.test(fs.readFileSync(buck, 'utf8')), 'Buck tuning keeps its edit');
const after = await until(sub, x => /edited skill/.test(x));
check(after === 'up to date; 1 edited skill kept as you made it', `then: "${after}"`);
check(!await app.evaluate(`!!document.querySelector('[data-updates-action="skills:update"]')`), 'no Update button any more');
await shot('k2-04-updated.png');

check(exceptions.length === 0, `no uncaught exceptions${exceptions.length ? ': ' + exceptions.join(' | ') : ''}`);
console.log(failures ? `${failures} failed` : 'all passed');
app.close();
process.exit(failures ? 1 : 0);
