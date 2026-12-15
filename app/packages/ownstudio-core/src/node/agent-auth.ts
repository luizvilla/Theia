// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133, Q365): the agent's own login and status commands, run with the binary OwnStudio installed.
// OWNSTUDIO_AGENT_CLI replaces both binaries (tests: tools/storyboard-shots/fake-agent-cli.mjs), so no test
// ever reaches anyone's account.
import { ChildProcess, spawn } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { AgentId, agentCli, agentFolder } from '../common/agent-pins.js';
import { AUTH_COMMANDS, AgentAuthStatus, loginUrl, readAuthStatus } from '../common/agent-auth.js';
import { agentsDir, currentTarget, findAgent } from './agent-installer.js';

/** OwnStudio's note of the agents it saw signed in, so a later "not signed in" reads as expired. */
function seenFile(dir: string): string {
    return path.join(dir, 'signed-in.json');
}

function seen(dir: string): Partial<Record<AgentId, boolean>> {
    try {
        return JSON.parse(fs.readFileSync(seenFile(dir), 'utf8'));
    } catch {
        return {};
    }
}

function markSeen(dir: string, id: AgentId): void {
    const all = { ...seen(dir), [id]: true };
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(seenFile(dir), JSON.stringify(all));
}

export function cliOf(id: AgentId, env: NodeJS.ProcessEnv = process.env): string | undefined {
    if (env.OWNSTUDIO_AGENT_CLI) {
        return env.OWNSTUDIO_AGENT_CLI;
    }
    if (!findAgent(id)) {
        return undefined;
    }
    const cli = agentCli(id, currentTarget());
    return cli ? path.join(agentsDir(env), agentFolder(id), cli) : undefined;
}

function run(cli: string, id: AgentId, args: string[], timeoutMs: number, onOutput?: (text: string) => void, started?: (child: ChildProcess) => void):
    Promise<{ code: number | null; stdout: string }> {
    return new Promise(resolve => {
        // The fake names the agent it stands for in OWNSTUDIO_AGENT_ID.
        const child = spawn(cli, args, { env: { ...process.env, OWNSTUDIO_AGENT_ID: id }, stdio: ['ignore', 'pipe', 'pipe'] });
        started?.(child);
        let out = '';
        const take = (b: Buffer) => { const text = b.toString(); out += text; onOutput?.(out); };
        child.stdout.on('data', take);
        child.stderr.on('data', take);
        const timer = setTimeout(() => child.kill(), timeoutMs);
        child.on('error', () => { clearTimeout(timer); resolve({ code: null, stdout: out }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, stdout: out }); });
    });
}

/** One sign-in per agent at a time; Cancel ends it. */
const logins = new Map<AgentId, { child?: ChildProcess; url?: string; cancelled?: boolean }>();

export async function authStatus(id: AgentId, dir = agentsDir()): Promise<AgentAuthStatus> {
    const login = logins.get(id);
    if (login) {
        return { id, state: 'waiting', ...(login.url ? { url: login.url } : {}) };
    }
    const cli = cliOf(id);
    if (!cli) {
        return { id, state: 'signed-out' };
    }
    const { code, stdout } = await run(cli, id, AUTH_COMMANDS[id].status, 15000);
    const status = readAuthStatus(id, code, stdout, !!seen(dir)[id]);
    if (status.state === 'signed-in') {
        markSeen(dir, id);
    }
    return status;
}

/** Runs the agent's login (it opens the vendor's page in the browser); resolves with the status once it ends. */
export async function signIn(id: AgentId, onWaiting: (status: AgentAuthStatus) => void, dir = agentsDir()): Promise<AgentAuthStatus> {
    const cli = cliOf(id);
    if (!cli) {
        return { id, state: 'signed-out', problem: 'Install it first.' };
    }
    if (logins.has(id)) {
        return authStatus(id, dir);
    }
    const login: { child?: ChildProcess; url?: string; cancelled?: boolean } = {};
    logins.set(id, login);
    onWaiting({ id, state: 'waiting' });
    const { code } = await run(cli, id, AUTH_COMMANDS[id].login, 10 * 60000, text => {
        const url = loginUrl(text);
        if (url && url !== login.url) {
            login.url = url;
            onWaiting({ id, state: 'waiting', url });
        }
    }, child => { login.child = child; });
    logins.delete(id);
    const after = await authStatus(id, dir);
    if (after.state === 'signed-in' || login.cancelled) {
        return after;
    }
    return { ...after, problem: code === 0 ? 'The browser login did not finish.' : 'The login stopped before you were signed in.' };
}

export function cancelSignIn(id: AgentId): void {
    const login = logins.get(id);
    if (login) {
        login.cancelled = true;
        login.child?.kill();
    }
}
