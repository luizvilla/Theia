// SPDX-License-Identifier: LGPL-2.1-only
// T5 (#35, frame T-6): the line above each OWN_TIMING("…") in the editor: what the section cost in the newest Timing check.
import { TimingRecord } from './timing-protocol.js';

export interface TimingLens {
    /** 1-based line of the OWN_TIMING("…") call. */
    line: number;
    section: string;
    title: string;
    tooltip: string;
}

const OWN_TIMING = /\bOWN_TIMING\s*\(\s*"([^"]*)"\s*\)/;

/** The state where a section is slowest, with its mean and worst there. */
export function sectionCost(record: TimingRecord, name: string): { state: string; mean: number; worst: number | null } | undefined {
    let best: { state: string; mean: number; worst: number | null } | undefined;
    for (const state of record.states) {
        const seg = record.segments[state]?.find(s => s.name === name);
        if (seg && (!best || (seg.worst_us ?? seg.mean_us) > (best.worst ?? best.mean))) {
            best = { state, mean: seg.mean_us, worst: seg.worst_us };
        }
    }
    return best;
}

/** One lens per OWN_TIMING line of this text: mean, worst and share of the budget in the newest record; the step from the compared run. */
export function timingLenses(text: string, record: TimingRecord | undefined, compared?: TimingRecord): TimingLens[] {
    const lenses: TimingLens[] = [];
    text.split('\n').forEach((source, i) => {
        const code = source.replace(/\/\/.*$/, '');
        const match = OWN_TIMING.exec(code);
        if (!match) {
            return;
        }
        const section = match[1];
        const cost = record && sectionCost(record, section);
        if (!record || !cost) {
            lenses.push({ line: i + 1, section, title: `⏱ ${section} · not measured yet · run a Timing check`,
                tooltip: record ? 'This section is not in the newest Timing check: run one to measure it.' : 'No Timing check yet.' });
            return;
        }
        const worst = cost.worst ?? cost.mean;
        const parts = [`⏱ ${section}`, `mean ${cost.mean.toFixed(1)} µs`, `worst ${worst.toFixed(1)} µs`];
        if (record.budget_us) {
            parts.push(`${Math.round(worst / record.budget_us * 100)} % of budget`);
        }
        const before = compared && sectionCost(compared, section);
        const step = before ? cost.mean - before.mean : undefined;
        if (step !== undefined && Math.abs(step) >= 0.05) {
            parts.push(`${step < 0 ? '−' : '+'}${Math.abs(step).toFixed(1)} µs`);
        }
        lenses.push({ line: i + 1, section, title: parts.join(' · '),
            tooltip: `${cost.state}, Timing check of ${record.date.replace('T', ' ').slice(0, 16)}${before ? `; ${before.mean.toFixed(1)} µs in the run compared` : ''}. Click: open it in the Timing tab.` });
    });
    return lenses;
}
