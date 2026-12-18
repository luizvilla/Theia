// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q363, Q366): the requests an agent's OwnStudio tools send the window (ownstudio_lab.agent_tools), and
// the answers. The command prints the text; a refused tool exits with the code.

export type AgentTool = 'build' | 'names' | 'point' | 'flash' | 'run' | 'timing' | 'takeover';
export interface AgentToolRequest { id: string; tool: AgentTool; args: string[] }
export interface AgentToolAnswer { ok: boolean; text: string; code?: number }

const TOOLS: AgentTool[] = ['build', 'names', 'point', 'flash', 'run', 'timing', 'takeover'];

/** What the agent is told outside an AI takeover: the board runs when the person presses Run. */
export const OUTSIDE_TAKEOVER = 'Not now: the board is flashed and run only by the person, or by you during an AI takeover. '
    + 'Ask the person to press Run in the Lab (ownstudio-point "Run on the board" can show them where).';

/** A request file's text, or undefined when it is not a request this window answers. */
export function readRequest(text: string): AgentToolRequest | undefined {
    let data: unknown;
    try { data = JSON.parse(text); } catch { return undefined; }
    const r = data as Partial<AgentToolRequest>;
    if (typeof r?.id !== 'string' || !/^[\w.-]{1,64}$/.test(r.id) || !TOOLS.includes(r.tool as AgentTool)) {
        return undefined;
    }
    const args = Array.isArray(r.args) ? r.args.filter((a): a is string => typeof a === 'string').map(a => a.slice(0, 400)) : [];
    if ((r.tool === 'point' && args.length < 2) || (r.tool === 'takeover' && !args.some(a => a.trim() && a !== '--end'))) {
        return undefined;
    }
    return { id: r.id, tool: r.tool as AgentTool, args };
}

/** K5: the agent's reason for a build, flash or run (--reason "<why>"), shown on its dot during an AI takeover. */
export function reasonOf(args: string[]): string | undefined {
    const i = args.indexOf('--reason');
    return i >= 0 ? args[i + 1]?.trim() || undefined : undefined;
}
