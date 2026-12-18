// SPDX-License-Identifier: LGPL-2.1-only
// What the Timing tab draws (frames T-4, T-5, T-7), as pure functions: the bars, the legend, the table, the verdict.
import { TimingRecord, TimingSegment, TimingStep } from './timing-protocol.js';
import type { FirmwareState } from './board-protocol.js';

/** ADR 0034's legend, in bar order. */
export const TIMING_LEGEND: Array<{ group: TimingSegment['group']; label: string; colour: string }> = [
    { group: 'task_api', label: 'task API (safety check, ADC dispatch)', colour: '#199e70' },
    { group: 'sensors', label: 'sensor reads', colour: '#9085e9' },
    { group: 'user', label: 'your code', colour: '#d55181' },
    { group: 'pwm', label: 'PWM writes', colour: '#008300' },
    { group: 'rest', label: 'not probed', colour: '#5d6e69' },
];

export const OVERVIEW_PX_PER_US = 6.2;
export const DETAILED_PX_PER_US = 40;   // ADR 0034: the detailed view at 40 px per µs

export interface BarRect { name: string; group: TimingSegment['group']; x: number; width: number; colour: string; mean_us: number; worst_us: number | null }

/** One state's bar: each segment's rectangle from x0, a pixel per `pxPerUs` µs; the widths add up to the mean. */
export function barRects(segments: TimingSegment[], pxPerUs: number, x0 = 0): BarRect[] {
    let x = x0;
    const out: BarRect[] = [];
    for (const s of segments) {
        const width = s.mean_us * pxPerUs;
        if (width <= 0) {
            continue;
        }
        out.push({ name: s.name, group: s.group, x, width, colour: s.colour, mean_us: s.mean_us, worst_us: s.worst_us });
        x += width;
    }
    return out;
}

export const stateMean = (segments: TimingSegment[]): number => segments.reduce((sum, s) => sum + s.mean_us, 0);
export const stateWorst = (record: TimingRecord, state: string): number | undefined => record.report.states[state]?.total.worst_us;

/** The axis: the period and a tenth more, or the longest bar and a tenth more. */
export function axisUs(record: TimingRecord, previous?: TimingRecord): number {
    const longest = Math.max(0, ...[record, previous].filter((r): r is TimingRecord => !!r)
        .flatMap(r => Object.keys(r.segments).map(s => Math.max(stateMean(r.segments[s]), stateWorst(r, s) ?? 0))));
    return Math.ceil(Math.max((record.period_us ?? 100) * 1.1, longest * 1.1) / 10) * 10;
}

export type VerdictPill = { text: string; kind: 'ok' | 'over' | 'failed' };

/** The pill before the headline: fits, over budget, or another criterion failed. */
export function verdictPill(record: TimingRecord): VerdictPill {
    if (record.verdict === 'PASS') {
        return { text: '✓ fits', kind: 'ok' };
    }
    const over = record.criteria.some(c => c.id.startsWith('.b') && c.verdict === 'FAIL');
    return over ? { text: '✕ over budget', kind: 'over' } : { text: '✕ ' + (record.criteria.find(c => c.verdict === 'FAIL')?.id ?? 'failed'), kind: 'failed' };
}

/** The line beside the headline: the slowest named section and the lost periods (frame T-4). */
export function subline(record: TimingRecord): string {
    const named = Object.entries(record.segments).flatMap(([state, segs]) => segs.filter(s => s.group === 'user' && s.name !== 'rest of task')
        .map(s => ({ state, ...s })));
    const top = named.sort((a, b) => b.mean_us - a.mean_us)[0];
    const lost = Object.values(record.report.states).reduce((n, s) => n + (s.lost ?? 0), 0);
    return [top ? `${top.name} takes ${top.mean_us.toFixed(1)} µs.` : '', lost ? `${lost} lost period${lost > 1 ? 's' : ''}.` : 'No lost period.']
        .filter(Boolean).join(' ');
}

/** The table (frame T-5): one row per section, one column per state, then the whole tick. */
export function tableRows(record: TimingRecord): { head: string[]; rows: Array<{ colour?: string; cells: string[] }> } {
    const states = record.states.filter(s => record.segments[s]);
    const names: Array<{ name: string; colour: string }> = [];
    for (const s of states) {
        for (const seg of record.segments[s]) {
            if (!names.some(n => n.name === seg.name)) {
                names.push({ name: seg.name, colour: seg.colour });
            }
        }
    }
    const cell = (state: string, name: string) => {
        const seg = record.segments[state].find(x => x.name === name);
        return seg ? seg.mean_us.toFixed(1) : '—';
    };
    const worst = (state: string, name: string) => record.segments[state].find(x => x.name === name)?.worst_us;
    const slowest = states.reduce((a, b) => (stateWorst(record, b) ?? 0) > (stateWorst(record, a) ?? 0) ? b : a, states[0]);
    const rows: Array<{ colour?: string; cells: string[] }> = names.map(n => {
        const w = slowest ? worst(slowest, n.name) : undefined;
        return { colour: n.colour, cells: [n.name, ...states.map(s => cell(s, n.name)), w === undefined || w === null ? '' : w.toFixed(1)] };
    });
    rows.push({ cells: ['whole tick (mean)', ...states.map(s => stateMean(record.segments[s]).toFixed(1)),
        slowest ? (stateWorst(record, slowest) ?? 0).toFixed(1) : ''] });
    return { head: ['Section', ...states, slowest ? `worst (${slowest})` : 'worst'], rows };
}

/** "Copy as Markdown": the table as Core2's review page gives it. */
export function tableMarkdown(record: TimingRecord): string {
    const { head, rows } = tableRows(record);
    const line = (cells: string[]) => `| ${cells.join(' | ')} |`;
    return [line(head), line(head.map((_, i) => i ? '---:' : '---')), ...rows.map(r => line(r.cells))].join('\n') + '\n';
}

/** The dialog's five steps (frame T-3), in words. */
/** The dialog's steps: a word and a few more on the line; the rest in the line's hover (GUI minimal). */
export const STEP_WORDS: Record<TimingStep, { title: string; text: string; hover: string }> = {
    build: { title: 'Build', text: 'timing image', hover: 'The TIMING image of this code: the probes on, nothing else changed.' },
    flash: { title: 'Flash', text: 'PWM off', hover: 'Over USB. The PWM outputs stay inhibited: no power is needed.' },
    walk: { title: 'Measure', text: 'IDLE, RUN', hover: 'Each state for 10 000 ticks.' },
    read: { title: 'Read', text: 'vs budget', hover: 'The report over ThingSet, checked against the budget and the last run.' },
    restore: { title: 'Restore', text: 'your firmware', hover: 'Your last build goes back on the board, and the firmware match is checked.' },
};

/** The dialog's note before Start, and its hover. */
export const TIMING_NOTE = { text: 'No power needed · about 2 min', hover: 'A TIMING image is flashed with the PWM outputs off; your firmware comes back at the end.' };

/** A section's Inspector rows (frame T-4): its means per state, worst, share of the budget, the run. */
export function sectionRows(record: TimingRecord, name: string): Array<[string, string]> {
    const rows: Array<[string, string]> = [];
    const inCode = record.sections_in_code.find(s => s.name === name);
    rows.push(['Section', inCode ? `OWN_TIMING("${name}")` : name]);
    let worst = 0;
    for (const state of record.states) {
        const seg = record.segments[state]?.find(s => s.name === name);
        if (seg) {
            rows.push([`Mean, ${state}`, `${seg.mean_us.toFixed(1)} µs`]);
            worst = Math.max(worst, seg.worst_us ?? 0);
        }
    }
    if (worst) {
        rows.push(['Worst', `${worst.toFixed(1)} µs`]);
        if (record.budget_us) {
            rows.push(['Share of budget', `${Math.round(worst / record.budget_us * 100)} %`]);
        }
    }
    if (inCode) {
        rows.push(['In the code', `${inCode.file}:${inCode.line}`]);
    }
    rows.push(['Run', `${record.identity.commit ?? ''} · ${record.date.slice(11, 16)}`]);
    return rows;
}

/**
 * T8 (frame T-9): what an agent's ownstudio-timing prints: the verdict first, the criteria's lines, the slowest named
 * sections, the step from the run before for each state, and the report to open. Verdicts, not cycles.
 */
export function agentReport(record: TimingRecord, compared: TimingRecord | undefined, folder: string): string {
    const pill = verdictPill(record);
    const mark = (v: string) => v === 'PASS' ? '✓' : v === 'FAIL' ? '✕' : '·';
    const lines = [`${pill.text}: ${record.headline}`, ''];
    lines.push(...record.criteria.map(c => `${c.id} ${mark(c.verdict)} ${c.text}`));
    const named = record.states.flatMap(state => (record.segments[state] ?? [])
        .filter(s => s.group === 'user' && s.name !== 'rest of task').map(s => ({ state, ...s })))
        .sort((a, b) => b.mean_us - a.mean_us);
    const seen = new Set<string>();
    const top = named.filter(s => !seen.has(s.name) && seen.add(s.name)).slice(0, 3);
    if (top.length) {
        lines.push('', 'Slowest sections: ' + top.map(s => `${s.name} ${s.mean_us.toFixed(1)} µs (${s.state})`).join(', '));
    }
    if (compared) {
        lines.push('', `Step from the run at ${compared.date.replace('T', ' ').slice(0, 16)} (${mark(compared.verdict)}):`);
        for (const state of record.states.filter(s => record.segments[s] && compared.segments[s])) {
            const now = stateMean(record.segments[state]), before = stateMean(compared.segments[state]);
            const step = now - before;
            lines.push(`  ${state}: mean ${now.toFixed(1)} µs, ${step < 0 ? '−' : '+'}${Math.abs(step).toFixed(1)} µs (was ${before.toFixed(1)})`);
        }
    }
    // Windows rush: C:\ and c:\ are one drive; the report's path in forward slashes, as the agent writes paths
    const fold = (p: string) => /^[a-zA-Z]:/.test(p) ? p.toLowerCase().replaceAll('\\', '/') : p;
    const inside = fold(record.path).startsWith(fold(folder));
    const relative = inside ? record.path.slice(folder.length).replace(/^[\\/]+/, '').replaceAll('\\', '/') : record.path;
    lines.push('', `Report: ${relative}/report.html`, 'Your firmware is back on the board; the run is a dot on the timeline.');
    return lines.join('\n');
}

/**
 * Why a Timing check cannot start on this board, or undefined. The check puts back the setup's last build at its end,
 * so the board must run that build now ('matches', or 'prebuilt': the last build, sources edited since): otherwise
 * the check would leave other firmware on the board than the one it found.
 */
export function timingRefusal(firmware: FirmwareState, linked: boolean): string | undefined {
    if (!linked) {
        return 'Connect the board first.';
    }
    switch (firmware) {
        case 'matches':
        case 'prebuilt':
            return undefined;
        case 'timing':
            return 'The board still holds the TIMING image: put your firmware back first (Board › Put my firmware back).';
        default:
            return 'The board does not run your last build, so the check could not put it back at its end: upload your firmware first.';
    }
}
