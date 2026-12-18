// SPDX-License-Identifier: LGPL-2.1-only
// K5 (#137, Q359–Q362, Q367, Q370–Q371, ADR 0031 amended, frames 69–72): the AI takeover's words and rules.
// The window holds the takeover (browser/ai/takeover-state.ts); this file is what can be tested without it.
import { Canvas } from './canvas-model.js';
import { LabCheck } from './lab-checklist.js';

export const TAKEOVER_MINUTES = 30;
/** The setting that shows the AI takeover button (off by default, ADR 0031). */
export const TAKEOVER_SETTING = 'ownstudio.aiTakeover.enabled';
export const TAKEOVER_CONTEXT_KEY = 'ownstudio.aiTakeoverEnabled';
/** Q223: said in the dialog, as text, no tick box. */
export const BENCH_SENTENCE = 'The power token stops mistakes, not programs. Your guard is the bench: stay at it and set the supply limits yourself.';
export const MAY = 'edit the code, build, flash, run';

export interface TakeoverPlan {
    /** The test sequence's file (ownstudio/procedures/<name>.blockly) and its title. */
    sequence: string;
    title: string;
    /** Agreed in takeover grilling; measured by the sequence's checks. */
    objective: string;
    agent: string;
}

/** What the window sends the agent when the person presses AI takeover (Q367, Q370): the grilling starts first. */
export function takeoverPrompt(title: string): string {
    return [
        `AI takeover requested for the test sequence "${title}".`,
        'Start takeover grilling with the grilling skill: one question at a time, each with your recommended answer first,',
        'until the objective can be measured by the sequence\'s checks (for example an overshoot and a settling time).',
        'Then propose it with `ownstudio-takeover "<objective>"`: OwnStudio shows the person the takeover dialog.',
        'Nothing runs on the board before the person presses Start there.',
        'During the takeover: change only src/ (never ownstudio/setup.yaml\'s bench or limits); give every step its reason:',
        '`ownstudio-build --reason "<why>"`, `ownstudio-flash --reason "<why>"`, `ownstudio-run --reason "<why>"`;',
        'read each result with `ownstudio-record --target board`.',
        'End with `ownstudio-takeover --end "<result in one line>"`.',
    ].join('\n');
}

export interface DialogRow { label: string; value: string }
/** Frame 70: the dialog's rows. */
export function dialogRows(plan: TakeoverPlan): DialogRow[] {
    return [
        { label: 'Sequence', value: plan.title },
        { label: 'Objective', value: plan.objective },
        { label: 'For', value: `${TAKEOVER_MINUTES} minutes` },
        { label: 'May', value: MAY },
    ];
}

export function dialogTitle(agent: string): string {
    return `Hand the board to ${agent}?`;
}

/** "24:12 left". */
export function countdown(msLeft: number): string {
    const s = Math.max(0, Math.ceil(msLeft / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
}

/** Frame 71: the Lab's Run while the agent holds the board. */
export function runLabel(run: number): string {
    return run > 0 ? `AI running: run ${run}` : 'AI running';
}

/**
 * Q361: what on the canvas counts as the bench: the parts other than the board, their values (a source's
 * voltage and limit, a load's resistance) and the wires. Probes and positions do not.
 */
export function benchSignature(canvas: Canvas, board = 'twist'): string {
    const nodes = canvas.nodes.filter(n => n.part !== board)
        .map(n => ({ id: n.id, part: n.part, values: Object.fromEntries(Object.entries(n.values ?? {}).sort(([a], [b]) => a.localeCompare(b))) }))
        .sort((a, b) => a.id.localeCompare(b.id));
    const wires = canvas.wires.map(w => [`${w.from.node}.${w.from.port}`, `${w.to.node}.${w.to.port}`].sort().join('-')).sort();
    return JSON.stringify({ nodes, wires });
}

export type EndReason =
    | { kind: 'done'; result: string }
    | { kind: 'stop' }
    | { kind: 'time' }
    | { kind: 'red'; label: string; sentence: string }
    | { kind: 'bench' };

/** Q361: a red Lab checklist line revokes, except Firmware while the agent's own build or flash runs. */
export function redLine(checks: LabCheck[], agentBuilding: boolean): LabCheck | undefined {
    return checks.find(c => !c.ok && !(agentBuilding && c.id === 'firmware'));
}

/** Why it ended, in the milestone's hover and the agent's next answer. */
export function endSentence(reason: EndReason): string {
    switch (reason.kind) {
        case 'done': return `ended by the agent (${reason.result})`;
        case 'stop': return 'stopped by the person';
        case 'time': return `the ${TAKEOVER_MINUTES} minutes ran out`;
        case 'red': return `${reason.label} turned red: ${reason.sentence}`;
        case 'bench': return 'the bench changed on the canvas';
    }
}

export interface TakeoverTally { runs: number; builds: number; flashes: number; startedMs: number; endedMs: number }

/** Frame 72: the milestone that closes the takeover (its hover: "Milestone · AI takeover ended (…) · 6 runs, 3 builds, 11 min"). */
export function milestoneName(reason: EndReason, tally: TakeoverTally): string {
    const minutes = Math.max(1, Math.round((tally.endedMs - tally.startedMs) / 60000));
    return `AI takeover ended${reason.kind === 'done' ? ` (${reason.result})` : `: ${endSentence(reason)}`} · ${plural(tally.runs, 'run')}, ${plural(tally.builds, 'build')}, ${minutes} min`;
}

/** What the agent's next flash or run is told once the takeover is over. */
export function endedAnswer(reason: EndReason): string {
    return `The AI takeover is over: ${endSentence(reason)}. Tell the person where you stopped; the board runs again only when they press Run.`;
}

function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? '' : 's'}`;
}
