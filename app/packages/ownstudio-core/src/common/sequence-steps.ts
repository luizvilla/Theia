// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W4 (#90): the eleven blocks of a test sequence (Q293): setup check, power, set, wait,
// loop, instrument, capture, monitor, ask, check, report. Each block holds what the person typed
// in its fields; from them come its sentence (drawn by the W0 renderer), the sentence it refuses
// a bad value with, and its line of generated Python (ownstudio_lab.sequence runs it).
import { liveLabel, liveUnit } from './live-bar.js';
import type { BoardDefinition, PortSensorRating } from './setup-protocol.js';
import { SequenceNode, StepKind } from './sequence.js';
import type { Canvas } from './canvas-model.js';
import { Instrument, canvasInstruments } from './instruments.js';

export type Fields = Record<string, string>;

/** What a board offers the blocks: board.yaml's `sequence` section, with the port ratings. */
export interface SequenceBoard {
    power_on: { group: string; name: string; value: number };
    settings: Record<string, { object: string; unit: string; port?: string }>;
    scope: string[];
    values: string[];
    /** W5: the canvas's instruments (instruments.ts), not the board's. */
    instruments: Record<string, Instrument>;
    ratings: BoardDefinition['port_ratings'];
}

/** What the blocks may use: the board description's `sequence` section, its ratings and the canvas's instruments. */
export function sequenceBoard(definition: BoardDefinition, canvas?: Canvas): SequenceBoard | undefined {
    const section = (definition.description as { sequence?: Omit<SequenceBoard, 'ratings' | 'instruments'> }).sequence;
    return section ? { ...section, instruments: canvasInstruments(canvas), ratings: definition.port_ratings ?? {} } : undefined;
}

// ---- quantities ------------------------------------------------------------------------------

const PREFIX: Record<string, number> = { '': 1, m: 1e-3, 'µ': 1e-6, u: 1e-6, k: 1e3 };

/** A number and what follows it: "200 ms" → 200, m, s; "12 V" → 12, '', V; "2,5" → 2.5, '', ''. */
function parse(text: string): { number: number; prefix: string; unit: string } | undefined {
    const m = /^\s*([-+]?\d+(?:[.,]\d+)?(?:[eE][-+]?\d+)?)\s*([mµuk]?)([A-Za-zΩ°]*)\s*$/.exec(text);
    if (!m) {
        return undefined;
    }
    // a prefix alone is a unit: "2 m" is two of m, not a thousandth of nothing
    const [prefix, unit] = m[3] ? [m[2], m[3]] : ['', m[2]];
    return { number: Number(m[1].replace(',', '.')), prefix, unit };
}

/** "200 ms" → 0.2, "12 V" → 12, "2,5" → 2.5; the unit may be left out, never another one. */
export function quantity(text: string, unit: string): number | undefined {
    const q = parse(text);
    if (!q || (q.unit && q.unit !== unit) || (q.prefix && !q.unit)) {
        return undefined;
    }
    return q.number * PREFIX[q.prefix];
}

/** A loop's value in its own unit: "500 mA" → 0.5. */
export function loopValue(text: string): number | undefined {
    const q = parse(text);
    return q ? q.number * PREFIX[q.prefix] : undefined;
}

const loopTexts = (text: string): string[] => text.split(/[;,](?!\d)/).map(s => s.trim()).filter(Boolean);

/** "2 A, 4 A" → [2, 4]; undefined when one of them is not a number in that unit. */
export function quantities(text: string, unit: string): number[] | undefined {
    const values = loopTexts(text).map(p => quantity(p, unit));
    return values.length && values.every(v => v !== undefined) ? values as number[] : undefined;
}

const fmt = (n: number): string => Number.isInteger(n) ? n.toFixed(1) : String(Number(n.toPrecision(12)));
const signals = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);
const identifier = (name: string): boolean => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name);
const py = (text: string): string => JSON.stringify(text);

// ---- sentences -------------------------------------------------------------------------------

/** The sentence a block shows, with chips ({v:value} {x:variable} {c:captured} {m:monitored}). */
export function sentence(kind: StepKind | 'seq' | 'power' | 'loop', f: Fields): string {
    switch (kind) {
        case 'seq': return 'Setup check';
        case 'power': return 'With the power on';
        case 'set': return `Set {v:${f.name ?? ''}} to ${valueChip(f.value)}`;
        case 'wait': return `Wait {v:${f.time ?? ''}}`;
        case 'loop': return f.var !== undefined
            ? `For each {x:${f.var}} in {v:${f.values ?? ''}}` : `Repeat {v:${f.count ?? ''}} times`;
        case 'instr': return `{v:${f.instrument ?? ''}} set {v:${f.setting ?? ''}} to ${valueChip(f.value)}`;
        case 'cap': return `Capture ${signals(f.signals ?? '').map(s => `{c:${s}}`).join(' ')} around the next step`;
        case 'mon': return `Monitor ${signals(f.signals ?? '').map(s => `{m:${s}}`).join(' ')} while it runs`;
        case 'ask': return `Ask: {v:"${f.question ?? ''}"}`;
        case 'check': return `Check {m:${f.signal ?? ''}} is {v:${f.value ?? ''}} ± {v:${f.tolerance ?? ''}}`;
    }
}

/**
 * The field each chip of the sentence edits, in the chips' order. A signal list (Capture, Monitor)
 * is one field: each of its chips edits the whole list.
 */
export function chipFields(kind: SequenceNode['kind'], f: Fields): string[] {
    switch (kind) {
        case 'set': return ['name', 'value'];
        case 'wait': return ['time'];
        case 'loop': return f.var !== undefined ? ['var', 'values'] : ['count'];
        case 'instr': return ['instrument', 'setting', 'value'];
        case 'cap': case 'mon': return signals(f.signals ?? '').map(() => 'signals');
        case 'ask': return ['question'];
        case 'check': return ['signal', 'value', 'tolerance'];
        default: return [];
    }
}

/** The block with one field changed, its sentence made again. */
export function withField(node: SequenceNode, field: string, value: string): SequenceNode {
    const fields = { ...node.fields, [field]: value };
    return { ...node, fields, text: node.kind === 'seq' ? node.text : sentence(node.kind as StepKind, fields) };
}

/** A value typed in, or the variable of a loop around it (drawn as a variable chip). */
const valueChip = (value = ''): string => identifier(value) ? `{x:${value}}` : `{v:${value}}`;

/** The report, the sequence's footer. */
export const reportSentence = (f: Fields): string => `Report: ${f.record ?? ''}`;

/** A step or level with its fields, its sentence made from them. */
export function block(kind: SequenceNode['kind'], fields: Fields, kids?: SequenceNode[]): SequenceNode {
    const node: SequenceNode = { kind, text: sentence(kind as StepKind, fields), fields };
    return kids ? { ...node, kids } : node;
}

// ---- refusals --------------------------------------------------------------------------------

/** Where a problem is: the indices from the sequence down to the block, and the field. */
export interface Problem { path: number[]; field?: string; sentence: string }

interface Scope { vars: Map<string, string>; power: boolean }

const rating = (board: SequenceBoard, port: string | undefined, unit: string): PortSensorRating | undefined =>
    port ? board.ratings[port]?.[unit === 'A' ? 'current' : unit === 'V' ? 'voltage' : 'none' as 'voltage'] : undefined;

/** A value against its limit; a loop's variable is each of the loop's values. */
function valueProblem(text: string | undefined, unit: string, scope: Scope, limit: PortSensorRating | undefined,
    port: string | undefined, what: string): string | undefined {
    const values = text && scope.vars.has(text) ? quantities(scope.vars.get(text)!, unit) ?? [] : [quantity(text ?? '', unit)];
    if (values.some(v => v === undefined)) {
        return `Type a number in ${unit}, for example 12 ${unit}${scope.vars.size ? ', or a loop\'s variable' : ''}.`;
    }
    // a setting or an instrument is a magnitude: from 0 to the port's rating
    const high = limit?.high ?? Infinity;
    if ((values as number[]).some(v => v < 0 || v > high)) {
        return limit ? `${what} must be between 0 and ${high} ${unit} (${port}'s rating).` : `${what} cannot be below 0 ${unit}.`;
    }
    return undefined;
}

function stepProblems(node: SequenceNode, board: SequenceBoard, scope: Scope, last: boolean): { field?: string; sentence: string }[] {
    const f = node.fields ?? {};
    const out: { field?: string; sentence: string }[] = [];
    const known = (list: string[]) => list.map(liveLabel);
    switch (node.kind) {
        case 'set': {
            const setting = board.settings[f.name ?? ''];
            if (!setting) {
                out.push({ field: 'name', sentence: `This board has no setting named ${f.name || '…'}: ${Object.keys(board.settings).join(', ')}.` });
                break;
            }
            const problem = valueProblem(f.value, setting.unit, scope, rating(board, setting.port, setting.unit), setting.port,
                `The ${f.name}`);
            if (problem) {
                out.push({ field: 'value', sentence: problem });
            }
            break;
        }
        case 'wait': {
            const s = quantity(f.time ?? '', 's');
            if (s === undefined || s <= 0 || s > 3600) {
                out.push({ field: 'time', sentence: 'A wait lasts more than 0 ms and at most 1 h, for example 200 ms.' });
            }
            break;
        }
        case 'loop':
            if (f.var !== undefined) {
                if (!identifier(f.var)) {
                    out.push({ field: 'var', sentence: 'Name the variable with letters, digits and _, for example I_load.' });
                } else if (!loopTexts(f.values ?? '').length || loopTexts(f.values ?? '').some(v => loopValue(v) === undefined)) {
                    out.push({ field: 'values', sentence: 'Give one or more values separated by commas, for example 2 A, 4 A.' });
                }
            } else {
                const n = Number(f.count);
                if (!Number.isInteger(n) || n < 1 || n > 1000) {
                    out.push({ field: 'count', sentence: 'Repeat 1 to 1000 times.' });
                }
            }
            break;
        case 'instr': {
            const instrument = board.instruments[f.instrument ?? ''];
            const unit = instrument?.settings[f.setting ?? ''];
            if (!instrument || !unit) {
                const offered = Object.entries(board.instruments).filter(([, i]) => Object.keys(i.settings).length)
                    .map(([n, i]) => `${n} (${Object.keys(i.settings).join(', ')})`);
                out.push({ field: instrument ? 'setting' : 'instrument', sentence: offered.length
                    ? `No such instrument setting: ${offered.join('; ')}.`
                    : 'No instrument on the canvas takes a setting: add a DC source or an electronic load in the Lab.' });
                break;
            }
            const problem = valueProblem(f.value, unit, scope, rating(board, instrument.port, unit), instrument.port,
                `The ${f.instrument}'s ${f.setting}`);
            if (problem) {
                out.push({ field: 'value', sentence: problem });
            }
            break;
        }
        case 'cap': {
            const names = signals(f.signals ?? '');
            const offered = known(board.scope);
            const unknown = names.find(n => !offered.includes(n));
            if (!names.length || unknown) {
                out.push({ field: 'signals', sentence: `Capture only what the firmware scope records: ${offered.join(', ')}.` });
            }
            if (last) {
                out.push({ sentence: 'A capture needs a step after it, in the same level: it captures around that step.' });
            }
            break;
        }
        case 'mon': {
            const names = signals(f.signals ?? '');
            const offered = known(board.values);
            if (!names.length || names.some(n => !offered.includes(n))) {
                out.push({ field: 'signals', sentence: `Monitor a value the board publishes: ${offered.join(', ')}.` });
            }
            break;
        }
        case 'ask':
            if (!f.question?.trim()) {
                out.push({ field: 'question', sentence: 'Type the question the person answers Yes or No.' });
            }
            break;
        case 'check': {
            const path = board.values.find(p => liveLabel(p) === f.signal);
            if (!path) {
                out.push({ field: 'signal', sentence: `Check a value the board publishes: ${known(board.values).join(', ')}.` });
                break;
            }
            const unit = liveUnit(path) ?? '';
            if (quantity(f.value ?? '', unit) === undefined) {
                out.push({ field: 'value', sentence: `Type the expected value in ${unit}, for example 12 ${unit}.` });
            }
            const tol = tolerance(f.tolerance ?? '', unit);
            if (!tol || tol.amount <= 0) {
                out.push({ field: 'tolerance', sentence: `Type a tolerance above 0, in % or ${unit}, for example 2 %.` });
            }
            break;
        }
    }
    return out;
}

export function tolerance(text: string, unit: string): { amount: number; relative: boolean } | undefined {
    const pct = /^\s*([-+]?\d+(?:[.,]\d+)?)\s*%\s*$/.exec(text);
    if (pct) {
        return { amount: Number(pct[1].replace(',', '.')), relative: true };
    }
    const amount = quantity(text, unit);
    return amount === undefined ? undefined : { amount, relative: false };
}

/** Every problem of the sequence, in reading order. A sequence with none can run. */
export function sequenceProblems(sequence: SequenceNode, board: SequenceBoard): Problem[] {
    const out: Problem[] = [];
    const record = sequence.fields?.record ?? '';
    if (!/^[a-z0-9][a-z0-9-]*$/.test(record)) {
        out.push({ path: [], field: 'record', sentence: 'Name the record in lower case, for example capture.' });
    }
    const walk = (kids: SequenceNode[], path: number[], scope: Scope) => kids.forEach((node, i) => {
        const here = [...path, i];
        if (node.kind === 'power') {
            if (scope.power) {
                out.push({ path: here, sentence: 'Power is already on here.' });
            }
            walk(node.kids ?? [], here, { ...scope, power: true });
        } else if (node.kind === 'loop') {
            out.push(...stepProblems(node, board, scope, false).map(p => ({ path: here, ...p })));
            const vars = new Map(scope.vars);
            if (node.fields?.var) {
                vars.set(node.fields.var, node.fields.values ?? '');
            }
            walk(node.kids ?? [], here, { ...scope, vars });
        } else {
            out.push(...stepProblems(node, board, scope, i === kids.length - 1).map(p => ({ path: here, ...p })));
        }
    });
    walk(sequence.kids ?? [], [], { vars: new Map(), power: false });
    // #119: a run files what its Captures and Checks measure; with neither, it is refused here, before any power
    if (!JSON.stringify(sequence.kids ?? []).match(/"kind":"(cap|check)"/)) {
        out.push({ path: [], sentence: NOTHING_TO_REPORT });
    }
    return out;
}

/** Said after "The sequence" in the refusals (sequence-widget.ts). */
export const NOTHING_TO_REPORT = 'captures and checks nothing: add a Capture or a Check, or the run has nothing to file.';

// ---- generated Python ------------------------------------------------------------------------

/**
 * The procedure a sequence generates (frame 27's right panel). Values are in SI units; names stay
 * the ones the person reads. "Edit as Python" copies this file out: from then on it is the person's.
 */
export function sequencePython(sequence: SequenceNode, board: SequenceBoard, source: string, title: string): string {
    return sequencePythonMap(sequence, board, source, title).text;
}

/** The generated procedure and, for each of its lines, the block it comes from ("0.2", '' for the sequence). */
export function sequencePythonMap(sequence: SequenceNode, board: SequenceBoard, source: string, title: string):
    { text: string; paths: (string | undefined)[] } {
    const lines: string[] = [];
    const paths: (string | undefined)[] = [];
    let at: number[] | undefined;
    const emit = (depth: number, text: string) => {
        lines.push('    '.repeat(depth) + text);
        paths.push(at?.join('.'));
    };
    const value = (text: string | undefined, unit: string, vars: Set<string>): string =>
        text && vars.has(text) ? text : fmt(quantity(text ?? '', unit) ?? NaN);
    const walk = (kids: SequenceNode[], depth: number, vars: Set<string>, path: number[] = [], offset = 0) => {
        if (!kids.length) {
            at = undefined;
            emit(depth, 'pass');
        }
        for (let i = 0; i < kids.length; i++) {
            const node = kids[i];
            const f = node.fields ?? {};
            at = [...path, i + offset];
            switch (node.kind) {
                case 'power':
                    emit(depth, 'with seq.power():');
                    walk(node.kids ?? [], depth + 1, vars, at);
                    break;
                case 'loop': {
                    if (f.var !== undefined) {
                        const values = loopTexts(f.values ?? '').map(v => fmt(loopValue(v) ?? NaN));
                        emit(depth, `for ${f.var} in [${values.join(', ')}]:`);
                        walk(node.kids ?? [], depth + 1, new Set([...vars, f.var]), at);
                    } else {
                        emit(depth, `for _ in range(${Number(f.count)}):`);
                        walk(node.kids ?? [], depth + 1, vars, at);
                    }
                    break;
                }
                case 'set':
                    emit(depth, `seq.set(${py(f.name ?? '')}, ${value(f.value, board.settings[f.name ?? '']?.unit ?? '', vars)})`);
                    break;
                case 'wait':
                    emit(depth, `seq.wait(${fmt(quantity(f.time ?? '', 's') ?? NaN)})`);
                    break;
                case 'instr': {
                    const unit = board.instruments[f.instrument ?? '']?.settings[f.setting ?? ''] ?? '';
                    emit(depth, `seq.instrument(${py(f.instrument ?? '')}, ${py(f.setting ?? '')}, ${value(f.value, unit, vars)})`);
                    break;
                }
                case 'cap': {
                    // captures around the next step: that step runs inside the capture
                    emit(depth, `with seq.capture(${signals(f.signals ?? '').map(py).join(', ')}):`);
                    const next = kids[++i];
                    walk(next ? [next] : [], depth + 1, vars, path, i);
                    break;
                }
                case 'mon':
                    emit(depth, `seq.monitor(${signals(f.signals ?? '').map(py).join(', ')})`);
                    break;
                case 'ask':
                    emit(depth, `seq.ask(${py(f.question ?? '')})`);
                    break;
                case 'check': {
                    const unit = liveUnit(board.values.find(p => liveLabel(p) === f.signal) ?? '') ?? '';
                    const tol = tolerance(f.tolerance ?? '', unit);
                    emit(depth, `seq.check(${py(f.signal ?? '')}, ${fmt(quantity(f.value ?? '', unit) ?? NaN)}, `
                        + `${fmt(tol?.amount ?? NaN)}, relative=${tol?.relative ? 'True' : 'False'})`);
                    break;
                }
            }
        }
    };
    lines.push(
        `# Generated by OwnStudio from ${source}: the blocks are the source. "Edit as Python" copies it out to edit by hand.`,
        'from ownstudio_lab.sequence import TWIN, Sequence',
        '',
        'PROCEDURE = {',
        `    "title": ${py(title)},`,
        '    "targets": ["board", "simulator"],',
        `    "power_on": {"group": ${py(board.power_on.group)}, "name": ${py(board.power_on.name)}, "value": ${board.power_on.value}},`,
        '    "twin": TWIN,',
        '}',
        '',
        '',
        'def run(target, ctx):',
        `    seq = Sequence(target, ctx, ${py(title)})`,
    );
    paths.push(...lines.map(() => undefined));
    at = [];
    emit(1, 'seq.setup_check()');
    walk(sequence.kids ?? [], 1, new Set());
    at = [];
    emit(1, `seq.report(${py(sequence.fields?.record ?? '')})`);
    lines.push('');
    paths.push(undefined);
    return { text: lines.join('\n'), paths };
}

// ---- the board's capture, redrawn ------------------------------------------------------------

/**
 * The board's default capture as a sequence (Q289): 10 V, power on, 80 ms to settle, capture
 * V_LOW1 and I_LOW1 around the step to 12 V. On both targets it files today's capture record.
 */
export const CAPTURE_SEQUENCE: SequenceNode = {
    ...block('seq', { record: 'capture', title: 'Capture: reference step' }, [
        block('set', { name: 'reference', value: '10 V' }),
        block('power', {}, [
            block('wait', { time: '80 ms' }),
            block('cap', { signals: 'V_LOW1 I_LOW1' }),
            block('set', { name: 'reference', value: '12 V' }),
        ]),
    ]),
};

/** The palette (frame 27): the eleven blocks, with values to change. The setup check and the report are the sequence itself. */
export const SEQUENCE_PALETTE: SequenceNode[] = [
    block('power', {}, []),
    block('set', { name: 'reference', value: '12 V' }),
    block('wait', { time: '200 ms' }),
    block('loop', { count: '3' }, []),
    block('loop', { var: 'I_load', values: '2 A, 4 A' }, []),
    block('instr', { instrument: 'Electronic load on LOW1', setting: 'current', value: '2 A' }),
    block('cap', { signals: 'V_LOW1 I_LOW1' }),
    block('mon', { signals: 'V_HIGH' }),
    block('ask', { question: 'Probe on?' }),
    block('check', { signal: 'V_LOW1', value: '12 V', tolerance: '2 %' }),
];

/** A new sequence: the board's capture, so nobody starts from a blank page (frame 27's note). */
export const NEW_SEQUENCE = CAPTURE_SEQUENCE;

/**
 * "Edit as Python" (Q289): the generated file, now the person's; the blocks no longer write it.
 * "Back to blocks" (sequence-from-python.ts) reads it again while every line is a block call.
 */
export function editedPython(generated: string, source: string): string {
    const [, ...rest] = generated.split('\n');
    return [`# Made from ${source} with "Edit as Python": this file is yours to edit. "Back to blocks" reads it again `
        + 'while every line is a block call.', ...rest].join('\n');
}
