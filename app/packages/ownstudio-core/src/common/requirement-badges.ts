// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a W7 (frame 30, Q144, Q294): a setup's requirements as ownstudio_lab.requirements reads them
// from ownstudio/requirements.yaml and the records, and what the inside view, the Inspector and the
// Design panel show of them. Without the file there is nothing: no badge, no list, no pass or fail.

export type RequirementVerdict = 'pass' | 'fail' | 'measured' | 'none';

export interface RequirementResult {
    state: RequirementVerdict;
    record: string;
    target: string;
    date: string;
    case: string;
    measured?: number | string | null;
    unit: string;
    path: string;
    /** The setup changed after this record was made. */
    stale: boolean;
}

export interface SetupRequirement {
    id: string;
    title: string;
    statement?: string | null;
    block: string | null;
    unit?: string | null;
    below?: number | null;
    above?: number | null;
    verified_by: string[];
    state: RequirementVerdict;
    last: RequirementResult | null;
    other: RequirementResult | null;
}

export interface SetupRequirements {
    file: boolean;
    requirements: SetupRequirement[];
    problems: string[];
}

export const NO_REQUIREMENTS: SetupRequirements = { file: false, requirements: [], problems: [] };

/** Worst first. */
const ORDER: RequirementVerdict[] = ['fail', 'none', 'measured', 'pass'];
export const VERDICT_SYMBOL: Record<RequirementVerdict, string> = { pass: '✓', fail: '✗', measured: '·', none: '–' };
export const VERDICT_COLOUR = { pass: '#5cc489', fail: '#ef6b5b', measured: '#8ea29c', none: '#8ea29c', stale: '#8ea29c' } as const;

export const isStale = (r: SetupRequirement) => !!r.last?.stale;

export interface BlockBadge {
    block: string;
    count: number;
    state: RequirementVerdict;
    /** A record behind the badge is older than the last setup change: the badge is grey. */
    stale: boolean;
    text: string;
    colour: string;
}

/** One badge per block that has requirements: their count and their worst verdict, grey when a verdict is stale. */
export function blockBadges(requirements: SetupRequirements): Record<string, BlockBadge> {
    const out: Record<string, BlockBadge> = {};
    for (const r of requirements.requirements) {
        if (!r.block) {
            continue;
        }
        const badge = out[r.block] ?? { block: r.block, count: 0, state: 'pass' as RequirementVerdict, stale: false, text: '', colour: '' };
        badge.count += 1;
        if (ORDER.indexOf(r.state) < ORDER.indexOf(badge.state)) {
            badge.state = r.state;
        }
        badge.stale = badge.stale || isStale(r);
        out[r.block] = badge;
    }
    for (const badge of Object.values(out)) {
        badge.text = `${badge.count} ${VERDICT_SYMBOL[badge.state]}`;
        badge.colour = badge.stale ? VERDICT_COLOUR.stale : VERDICT_COLOUR[badge.state];
    }
    return out;
}

const number = (v: unknown) => typeof v === 'number' ? (Math.abs(v) >= 100 ? v.toFixed(0) : Number(v.toPrecision(3)).toString()) : String(v ?? '');
export const measuredText = (r: RequirementResult | null) => r && r.measured !== undefined && r.measured !== null
    ? `${number(r.measured)}${r.unit ? (r.unit === '%' ? ' %' : ` ${r.unit}`) : ''}` : '';

/** The list's small text (frame 30: "met", "8.9 ms", "not measured"). */
export function shortState(r: SetupRequirement): string {
    if (r.state === 'none' || !r.last) {
        return 'not measured';
    }
    const value = measuredText(r.last);
    if (r.state === 'pass') {
        return value ? `met · ${value}` : 'met';
    }
    return value || (r.state === 'fail' ? 'failed' : 'measured');
}

const TARGET_WORD: Record<string, string> = { board: 'measured', simulator: 'simulated' };

/** "05 Dec 03:12" in local time. */
export function shortDate(iso: string): string {
    const d = new Date(iso);
    if (isNaN(d.getTime())) {
        return iso;
    }
    const month = d.toLocaleString('en-GB', { month: 'short' });
    return `${String(d.getDate()).padStart(2, '0')} ${month} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Frame 30's sentence under a verdict: its record and target, the other target's value, and why it is grey. */
export function recordSentence(r: SetupRequirement): string {
    if (!r.last) {
        return r.verified_by.length ? `No record yet holds ${r.verified_by.join(' or ')}.` : 'No record case verifies it.';
    }
    const parts = [`Last record: ${r.last.record} ${shortDate(r.last.date)}, ${TARGET_WORD[r.last.target] ?? r.last.target}.`];
    if (r.other) {
        const value = measuredText(r.other);
        parts.push(`${TARGET_WORD[r.other.target] === 'simulated' ? 'Simulated' : 'Measured'} ${value || VERDICT_SYMBOL[r.other.state]}${r.other.stale ? ' (before the last change)' : ''}.`);
    }
    if (r.last.stale) {
        parts.push('The setup changed since: run it again.');
    }
    return parts.join(' ');
}

export interface RequirementRow { id: string; title: string; value: string; state: RequirementVerdict; stale: boolean; sentence: string }

/** The Inspector's rows for a block: each requirement's value and verdict, then its record. */
export function requirementRows(requirements: SetupRequirements, block: string): RequirementRow[] {
    return requirements.requirements.filter(q => q.block === block).map(r => {
        const value = measuredText(r.last);
        return { id: r.id, title: r.title, state: r.state, stale: isStale(r), sentence: recordSentence(r),
            value: r.state === 'none' ? 'not measured' : `${value ? value + ' ' : ''}${VERDICT_SYMBOL[r.state]}` };
    });
}
