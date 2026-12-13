// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L2 (frames 47, 48; Q328, Q332, Q346, Q350): the lines of Setup settings › Updates, without the window.
import type { ColleagueLine, GetThemResult, UpdatesStatus } from './setup-protocol.js';
import { sharedAgo } from './gallery.js';

/** The daily check (Q328): once a day at most, while a setup is open. */
export const DAY_MS = 24 * 60 * 60 * 1000;

export function dueForCheck(checked: string | null | undefined, now: number): boolean {
    if (!checked) { return true; }
    const at = Date.parse(checked);
    return !Number.isFinite(at) || now - at >= DAY_MS;
}

/** "checked 10 min ago", "checked yesterday". */
export function checkedAgo(checked: string | null | undefined, now: number): string {
    if (!checked) { return 'not checked yet'; }
    const s = Math.max(0, Math.round((now - Date.parse(checked)) / 1000));
    if (s < 60) { return 'checked just now'; }
    if (s < 3600) { return `checked ${Math.round(s / 60)} min ago`; }
    if (s < DAY_MS / 1000) { return `checked ${Math.round(s / 3600)} h ago`; }
    if (s < 2 * DAY_MS / 1000) { return 'checked yesterday'; }
    return `checked ${Math.round(s / (DAY_MS / 1000))} days ago`;
}

export type CoreAction = 'look' | 'update' | 'resolve' | 'finish';

export interface UpdatesLine { sub: string; action: CoreAction; hover: string; tone?: 'warn' }

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** OwnTech Core's line: Look for updates, Update when there is one, Resolve… when it conflicts, Finish while resolving. */
export function coreLine(status: UpdatesStatus | undefined, now: number): UpdatesLine {
    const ago = checkedAgo(status?.checked, now);
    if (status?.resolving) {
        return { sub: `Resolving on a separate copy: ${plural(status.resolving.files.length, 'file')}`, action: 'finish',
            hover: status.resolving.files.join('\n'), tone: 'warn' };
    }
    if (status?.conflicts) {
        return { sub: `Conflicts in ${plural(status.conflicts.files.length, 'file')}`, action: 'resolve',
            hover: `Your changes and OwnTech's touch the same lines:\n${status.conflicts.files.join('\n')}\nNothing was changed.`, tone: 'warn' };
    }
    const problem = status?.problems?.find(p => p.startsWith('OwnTech Core'));
    if (problem) {
        return { sub: `could not be reached · ${ago}`, action: 'look', hover: problem, tone: 'warn' };
    }
    const core = status?.core;
    if (core && core.new > 0) {
        return { sub: `${plural(core.new, 'new commit')} · ${ago}`, action: 'update', hover: core.commits.join('\n') };
    }
    const side = status?.side ? ` · merged on the side: lane ${status.side.branch}` : '';
    return { sub: `${core === null && status?.checked ? 'no OwnTech Core remote' : 'up to date'} · ${ago}${side}`, action: 'look', hover: '' };
}

/** The libraries' line: "1 update: control_library", the commits on hover. */
export function librariesLine(status: UpdatesStatus | undefined): UpdatesLine {
    const libs = status?.libraries ?? [];
    if (!libs.length) {
        return { sub: status?.checked ? 'up to date' : 'not checked yet', action: 'look', hover: '' };
    }
    return {
        sub: `${plural(libs.length, 'update')}: ${libs.map(l => l.name).join(', ')}`, action: 'update',
        hover: libs.map(l => `${l.name}: ${l.new === null ? 'newer commits' : plural(l.new, 'new commit')}\n${l.commits.map(c => `· ${c.replace(/^[0-9a-f]+ /, '')}`).join('\n')}`).join('\n'),
    };
}

/** Q350: the gear's dot, while something new waits unseen. */
export const hasNews = (status: UpdatesStatus | undefined): boolean => !!status && (!status.seen || !!status.conflicts && !status.resolving);

/** L5 (frame 48, frames 50–55): the colleague's line in Updates. */
export interface ColleagueRow { name: string; sub: string; action: 'get' | 'look' | 'retry'; tone?: 'warn' }

export function colleagueLine(c: ColleagueLine, now: number, got?: { count: number; at: number }): ColleagueRow {
    const name = `${c.login} · ${c.name || c.branch}`;
    if (c.unreachable) { return { name, sub: 'cannot be reached: deleted, made private, or no network', action: 'retry', tone: 'warn' }; }
    if (c.new > 0) {
        const when = c.date ? sharedAgo(c.date, now) : '';
        return { name, sub: [`${c.new} new dot${c.new === 1 ? '' : 's'}`, when, c.what ? `“${c.what}”` : ''].filter(Boolean).join(' · '), action: 'get' };
    }
    if (got && now - got.at < 10 * 60_000) {
        return { name, sub: `up to date · got ${got.count} dot${got.count === 1 ? '' : 's'} just now`, action: 'look' };
    }
    return { name, sub: 'up to date', action: 'look' };
}

/** What the person is told after Get them (frames 50–54), and what they can do next. */
export function getThemSaid(r: GetThemResult): { text: string; actions: string[] } {
    const who = r.login;
    const dots = `${r.got} dot${r.got === 1 ? '' : 's'}`;
    switch (r.case) {
        case 1: return r.moved
            ? { text: `You are now on ${who}'s last dot, ${r.last.summary}. Your files are ${who}'s.`, actions: ['Back to where I was'] }
            : { text: `Nothing new from ${who}.`, actions: [] };
        case 2: return { text: `${who}'s ${dots} are on their own lane, below yours. You stay where you are.`, actions: [`Show ${who}'s last`] };
        case 3: return { text: `${r.got} more dot${r.got === 1 ? '' : 's'} on ${who}'s lane.`, actions: [`Show ${who}'s last`] };
        case 4: return { text: `Your unsaved changes were kept first, as a dot. ${who}'s ${dots} are on their own lane.`, actions: [`Show ${who}'s last`] };
        case 5: return { text: `${who} started again from ${r.from?.summary || 'an older dot'}. Their new dots are on their lane; the ones you had before are greyed.`,
            actions: ['Hide the old ones'] };
    }
}
