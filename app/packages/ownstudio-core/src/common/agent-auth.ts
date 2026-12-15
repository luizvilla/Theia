// SPDX-License-Identifier: LGPL-2.1-only
// K1 (#133, #49, Q365, frame 68): signing in to the agent the student installed, without a terminal.
// OwnStudio runs the agent's own login, with the binary it installed: `claude auth login` and `codex login`
// open the vendor's page in the browser and keep the login in the agent's usual folder (~/.claude, ~/.codex).
// Whether one is signed in comes from the agent too: `claude auth status --json`, `codex login status`.
import { AGENT_PINS, AgentId } from './agent-pins.js';

/** signed-out: never signed in here; expired: signed in once, no longer; waiting: the browser login is open. */
export type AgentAuthState = 'signed-out' | 'waiting' | 'signed-in' | 'expired';

export interface AgentAuthStatus {
    id: AgentId;
    state: AgentAuthState;
    /** The account, when the agent says it ("student@school.fr"). */
    account?: string;
    /** The login page, once the agent printed it: to open it again. */
    url?: string;
    /** Why the last sign-in did not end signed in. */
    problem?: string;
    /** The agent's answer could not be read: nothing is refused on it. */
    unknown?: boolean;
}

/** The agent's own command lines. */
export const AUTH_COMMANDS: Record<AgentId, { status: string[]; login: string[] }> = {
    claude: { status: ['auth', 'status', '--json'], login: ['auth', 'login', '--claudeai'] },
    codex: { status: ['login', 'status'], login: ['login'] },
};

/**
 * Reads the status command's answer. Claude Code prints JSON ({"loggedIn": true, "email": …}); Codex prints
 * "Logged in using ChatGPT" and exits 0, or "Not logged in" and exits 1. `before`: OwnStudio saw it signed in once,
 * so a signed-out answer means the login expired.
 */
export function readAuthStatus(id: AgentId, code: number | null, stdout: string, before: boolean): AgentAuthStatus {
    let signedIn = false;
    let account: string | undefined;
    if (id === 'claude') {
        try {
            const json = JSON.parse(stdout.slice(stdout.indexOf('{'))) as Record<string, unknown>;
            signedIn = json.loggedIn === true;
            const email = json.email ?? (json.account as Record<string, unknown> | undefined)?.email;
            account = typeof email === 'string' && email ? email : undefined;
        } catch {
            return { id, state: before ? 'expired' : 'signed-out', unknown: true };
        }
    } else if (code === null || !/logged in/i.test(stdout)) {
        return { id, state: before ? 'expired' : 'signed-out', unknown: true };
    } else {
        signedIn = code === 0 && /logged in/i.test(stdout) && !/not logged in/i.test(stdout);
        account = /using ([^\n.]+)/i.exec(stdout)?.[1]?.trim();
    }
    return signedIn ? { id, state: 'signed-in', ...(account ? { account } : {}) } : { id, state: before ? 'expired' : 'signed-out' };
}

/** The first https address the login printed: the page to open again if the browser did not. */
export function loginUrl(text: string): string | undefined {
    return /https:\/\/[^\s"'<>]+/.exec(text)?.[0];
}

/** What the AI tab's row of an agent says and offers (frame 68), from its install and sign-in states. */
export interface AgentRow { line: string; button?: { label: string; action: 'install' | 'sign-in' | 'cancel' }; hover: string; state: string }

export function agentRow(id: AgentId, install: { installed: boolean; supported: boolean; installing?: boolean }, auth?: AgentAuthStatus): AgentRow {
    const pin = AGENT_PINS[id];
    const bench = 'The power token stops mistakes, not programs: any agent you install can switch the converter on.\nYour guard is the bench: stay at it and set the supply limits yourself.';
    if (!install.supported) {
        return { state: 'unsupported', line: 'no build for this computer', hover: `${pin.vendor} has no ${pin.label} build for this computer.` };
    }
    if (install.installing) {
        return { state: 'installing', line: 'installing…', hover: `Downloading ${pin.label} ${pin.version} into OwnStudio's own folder.` };
    }
    if (!install.installed) {
        return { state: 'not-installed', line: 'not installed', button: { label: 'Install', action: 'install' },
            hover: `${pin.label} ${pin.version} by ${pin.vendor}, about ${pin.downloadMB} MB, into OwnStudio's own folder.\nYou use it with your own account, under ${pin.vendor}'s terms.\n${bench}` };
    }
    const own = `Your ${id === 'claude' ? 'Claude' : 'ChatGPT'} subscription, signed in on ${pin.vendor}'s page.`;
    switch (auth?.state) {
        case 'signed-in':
            return { state: 'signed-in', line: auth.account ? `signed in as ${auth.account}` : 'signed in',
                hover: `${pin.label} ${pin.version}, signed in${auth.account ? ` as ${auth.account}` : ''}.\nThe login is kept where ${pin.label} keeps it, for every program that uses it.` };
        case 'waiting':
            return { state: 'waiting', line: 'waiting for your browser…', button: { label: 'Cancel', action: 'cancel' },
                hover: `Sign in on ${pin.vendor}'s page in your browser, then come back here.` };
        case 'expired':
            return { state: 'expired', line: 'login expired', button: { label: 'Sign in again', action: 'sign-in' },
                hover: `${pin.label}'s login has expired.\n${own}` };
        default:
            return { state: 'signed-out', line: auth?.problem ? 'not signed in' : 'installed', button: { label: 'Sign in', action: 'sign-in' },
                hover: auth?.problem ? `${auth.problem}\n${own}` : `${own}\nNo terminal: your browser opens.` };
    }
}

/** The chat's answer to a message sent to an installed agent nobody signed in to. */
export function signInFirst(id: AgentId, state: AgentAuthState): string {
    const label = AGENT_PINS[id].label;
    return state === 'expired'
        ? `**${label}'s login has expired.** Press Sign in again at the top of the AI tab, then send your message again.`
        : `**Sign in to ${label} first.** Press Sign in at the top of the AI tab: your browser opens ${AGENT_PINS[id].vendor}'s page. Then send your message again.`;
}
