#!/usr/bin/env node
// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133): a stand-in for Claude Code's and Codex's own login commands, so no test reaches anyone's account.
// OwnStudio runs it in place of both binaries (OWNSTUDIO_AGENT_CLI); OWNSTUDIO_AGENT_ID says which one it stands for.
// Its state is a JSON file (OWNSTUDIO_STORYBOARD_AGENT_STATE): { "claude": true, "codex": false } = signed in or not.
// A test signs an agent out by writing that file. A login prints its page, waits OWNSTUDIO_STORYBOARD_AGENT_LOGIN_MS
// or the state file's "loginMs" (2000 by default) as a person in the browser would, then signs in; killed meanwhile (Cancel), it signs nothing in.
import fs from 'node:fs';

const id = process.env.OWNSTUDIO_AGENT_ID ?? 'claude';
const file = process.env.OWNSTUDIO_STORYBOARD_AGENT_STATE;
const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; } };
const args = process.argv.slice(2).join(' ');
const signedIn = !!read()[id];

if (args === 'auth status --json') {
    console.log(JSON.stringify(signedIn ? { loggedIn: true, authMethod: 'claude.ai', email: 'student@school.fr' } : { loggedIn: false, authMethod: 'none' }, undefined, 2));
} else if (args === 'login status') {
    console.log(signedIn ? 'Logged in using ChatGPT' : 'Not logged in');
    process.exitCode = signedIn ? 0 : 1;
} else if (args === 'auth login --claudeai' || args === 'login') {
    console.log(`Opening your browser. If it did not open, visit: https://login.invalid/${id}/authorize?state=test`);
    setTimeout(() => {
        if (file) {
            fs.writeFileSync(file, JSON.stringify({ ...read(), [id]: true }));
        }
        console.log('Login successful.');
    }, Number(read().loginMs ?? process.env.OWNSTUDIO_STORYBOARD_AGENT_LOGIN_MS ?? 2000));
} else {
    console.error(`fake-agent-cli: unknown command "${args}"`);
    process.exitCode = 2;
}
