// SPDX-License-Identifier: LGPL-2.1-only
// V5 (ADR 0027, Q252, Q278): reads setup_routine() in main.cpp with tree-sitter's C++ grammar, so comments,
// line breaks and unfinished code do not mislead it. Only the recognised calls are settings; a named
// variable is followed one step to its number; anything else in the function is "custom code".
import { createRequire } from 'node:module';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { emptyReading, LegName, LEGS, Origin, Setting, SetupReading } from '../common/setup-reading.js';

// Kept out of the backend bundle (esbuild.mjs): the package loads its .wasm files next to itself.
const require = createRequire(import.meta.url);

// The subset of web-tree-sitter's API used here and by the writer (setup-writer.ts).
export interface TSNode {
    type: string; text: string; startPosition: { row: number; column: number }; endPosition: { row: number; column: number };
    startIndex: number; endIndex: number; hasError: boolean; isError: boolean; isMissing: boolean;
    parent: TSNode | null; namedChildren: TSNode[]; children: TSNode[];
    childForFieldName(name: string): TSNode | null;
    descendantsOfType(type: string | string[]): TSNode[];
}
export interface TSParser { parse(text: string): { rootNode: TSNode; delete(): void } | null }

let parser: Promise<TSParser> | undefined;

export function cppParser(): Promise<TSParser> {
    parser ??= (async () => {
        const ts = require('@vscode/tree-sitter-wasm');
        const dir = path.dirname(require.resolve('@vscode/tree-sitter-wasm'));
        await ts.Parser.init({ locateFile: (file: string) => path.join(dir, file) });
        const cpp = await ts.Language.load(fs.readFileSync(path.join(dir, 'tree-sitter-cpp.wasm')));
        const p = new ts.Parser();
        p.setLanguage(cpp);
        return p as TSParser;
    })();
    return parser;
}

const SYMBOLS = new Set(['ALL', 'LEG1', 'LEG2', 'LEG3', 'VOLTAGE_MODE', 'CURRENT_MODE']);
export const CONDITIONS = new Set(['if_statement', 'for_statement', 'while_statement', 'do_statement', 'switch_statement',
    'conditional_expression', 'for_range_loop', 'lambda_expression']);

type Value = { kind: 'number'; value: number; via?: { name: string; line: number } } | { kind: 'symbol'; name: string }
    | { kind: 'computed'; expr: string; line?: number };

export const lineOf = (n: TSNode): number => n.startPosition.row + 1;
export const squash = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** "100", "100U", "1.4f", "-20", "200e3", "0x10" → a number; anything else → undefined. */
export function literal(n: TSNode): number | undefined {
    if (n.type === 'number_literal') {
        const t = n.text.replace(/'/g, '');
        const v = /^0x/i.test(t) ? parseInt(t.replace(/[uUlL]+$/, ''), 16) : Number(t.replace(/[uUlLfF]+$/, ''));
        return Number.isFinite(v) ? v : undefined;
    }
    if (n.type === 'unary_expression' && n.children[0]?.text === '-' && n.namedChildren.length === 1) {
        const v = literal(n.namedChildren[0]);
        return v === undefined ? undefined : -v;
    }
    if (n.type === 'parenthesized_expression' && n.namedChildren.length === 1) {
        return literal(n.namedChildren[0]);
    }
    return undefined;
}

/** Inside no function, or inside `fn` itself: where a name read by setup_routine() can be declared. */
export function visible(n: TSNode, fn: TSNode): boolean {
    for (let up = n.parent; up; up = up.parent) {
        if (up.type === 'function_definition') {
            return up === fn;
        }
    }
    return true;
}

/**
 * The number a declaration of `name` (or a #define) gives it, looked for before `before` in the file.
 * Followed one step: a declaration that computes its value makes the setting "set by your code", at its line.
 */
function declared(root: TSNode, fn: TSNode, name: string, before: number): Value | undefined {
    for (const def of root.descendantsOfType('preproc_def')) {
        if (def.childForFieldName('name')?.text === name && lineOf(def) <= before) {
            const raw = def.childForFieldName('value')?.text.trim() ?? '';
            const v = Number(raw.replace(/^\((.*)\)$/, '$1').replace(/[uUlLfF]+$/, ''));
            return raw && Number.isFinite(v) ? { kind: 'number', value: v, via: { name, line: lineOf(def) } }
                : { kind: 'computed', expr: raw || name, line: lineOf(def) };
        }
    }
    let found: Value | undefined;
    for (const init of root.descendantsOfType('init_declarator')) {
        if (init.childForFieldName('declarator')?.text !== name || lineOf(init) > before || !visible(init, fn)) {
            continue;
        }
        const value = init.childForFieldName('value');
        const v = value ? literal(value) : undefined;
        found = v !== undefined ? { kind: 'number', value: v, via: { name, line: lineOf(init) } }
            : { kind: 'computed', expr: value ? squash(value.text) : name, line: lineOf(init) };
    }
    return found;
}

function valueOf(root: TSNode, fn: TSNode, arg: TSNode | undefined, line: number): Value {
    if (!arg) {
        return { kind: 'computed', expr: '' };
    }
    const v = literal(arg);
    if (v !== undefined) {
        return { kind: 'number', value: v };
    }
    if (arg.type === 'identifier') {
        if (SYMBOLS.has(arg.text)) {
            return { kind: 'symbol', name: arg.text };
        }
        return declared(root, fn, arg.text, line) ?? { kind: 'computed', expr: arg.text };
    }
    return { kind: 'computed', expr: squash(arg.text) };
}

export const RECOGNISED = new Set([
    'shield.power.initBuck', 'shield.power.initBoost', 'shield.power.setFrequency', 'spin.pwm.setFrequency', 'spin.pwm.initFixedFrequency',
    'shield.power.setDeadTime', 'shield.power.setPhaseShift', 'shield.power.connectCapacitor', 'shield.power.disconnectCapacitor',
    'shield.power.setSlopeCompensation', 'shield.sensors.enableDefaultTwistSensors', 'task.createCritical',
]);

/** Reads main.cpp's text. */
export async function readSetup(text: string): Promise<SetupReading> {
    const p = await cppParser();
    const tree = p.parse(text);
    if (!tree) {
        return emptyReading(false);
    }
    try {
        return readTree(tree.rootNode);
    } finally {
        tree.delete();
    }
}

export function setupFunction(root: TSNode): TSNode | undefined {
    return root.descendantsOfType('function_definition').find(f => {
        const d = f.childForFieldName('declarator');
        const name = d?.type === 'function_declarator' ? d.childForFieldName('declarator')?.text : undefined;
        return name === 'setup_routine' && f.childForFieldName('body');
    });
}

/** W11: the code reading reads the board's settings from a tree it has already parsed. */
export function readTree(root: TSNode): SetupReading {
    const fn = setupFunction(root);
    if (!fn) {
        return emptyReading(false);
    }
    const reading = emptyReading(true);
    reading.line = lineOf(fn);
    const body = fn.childForFieldName('body')!;

    const setNumber = (line: number, call: TSNode, conditional: boolean, args: TSNode[], apply: (o: Origin, values: number[]) => void) => {
        const values = args.map(a => valueOf(root, fn, a, line));
        if (!args.length) {
            return;     // the argument is optional (task.createCritical's period): the default stays
        }
        const computed = values.find(v => v.kind !== 'number') as { kind: string; expr?: string; line?: number } | undefined;
        if (conditional) {
            apply({ from: 'computed', line, expr: `${squash(call.text)}, under a condition` }, []);
            return;
        }
        if (computed) {
            apply({ from: 'computed', line: computed.line ?? line, expr: computed.expr ?? squash(call.text) }, []);
            return;
        }
        const nums = values as { kind: 'number'; value: number; via?: { name: string; line: number } }[];
        const via = nums.find(v => v.via)?.via;
        apply({ from: 'code', line, ...(via ? { via } : {}) }, nums.map(v => v.value));
    };
    const set = <T>(s: Setting<T>, o: Origin, value?: T) => {
        s.origin = o;
        if (o.from === 'computed') {
            delete s.value;
        } else {
            s.value = value;
        }
    };

    for (const statement of body.namedChildren) {
        if (statement.type === 'comment') {
            continue;
        }
        const calls = (statement.type === 'call_expression' ? [statement] : []).concat(statement.descendantsOfType('call_expression'))
            .filter(c => !c.hasError && RECOGNISED.has(squash(c.childForFieldName('function')?.text ?? '').replace(/\s/g, '')));
        if (!calls.length) {
            reading.custom.push({ line: lineOf(statement), text: squash(statement.text.split('\n')[0]) });
            continue;
        }
        for (const call of calls) {
            const name = squash(call.childForFieldName('function')!.text).replace(/\s/g, '');
            const args = call.childForFieldName('arguments')?.namedChildren.filter(a => a.type !== 'comment') ?? [];
            const line = lineOf(call);
            let conditional = false;
            for (let up = call.parent; up && up !== body; up = up.parent) {
                conditional ||= CONDITIONS.has(up.type);
            }
            // The leg argument: ALL, LEG1, LEG2; anything else is the code's choice, for both legs.
            const legsOf = (arg: TSNode | undefined): { legs: LegName[]; computed?: string } => {
                const v = valueOf(root, fn, arg, line);
                if (v.kind === 'symbol' && v.name === 'ALL') {
                    return { legs: [...LEGS] };
                }
                if (v.kind === 'symbol' && (LEGS as readonly string[]).includes(v.name)) {
                    return { legs: [v.name as LegName] };
                }
                return { legs: [...LEGS], computed: arg ? squash(arg.text) : '' };
            };
            const perLeg = (key: keyof SetupReading['legs']['LEG1'], numbers: TSNode[], value: (n: number[]) => unknown) => {
                const target = legsOf(args[0]);
                if (target.computed !== undefined) {
                    for (const leg of target.legs) {
                        set(reading.legs[leg][key] as Setting<unknown>, { from: 'computed', line, expr: `${squash(call.text)}` });
                    }
                    return;
                }
                setNumber(line, call, conditional, numbers, (o, nums) => {
                    for (const leg of target.legs) {
                        set(reading.legs[leg][key] as Setting<unknown>, o, value(nums));
                    }
                });
            };
            const symbolic = (key: 'mode' | 'control' | 'capacitor', value: string, arg = args[0]) => {
                const target = legsOf(arg);
                const o: Origin = conditional || target.computed !== undefined
                    ? { from: 'computed', line, expr: conditional ? `${squash(call.text)}, under a condition` : squash(call.text) }
                    : { from: 'code', line };
                for (const leg of target.legs) {
                    set(reading.legs[leg][key] as Setting<unknown>, o, value);
                }
            };
            switch (name) {
                case 'shield.power.initBuck':
                case 'shield.power.initBoost': {
                    symbolic('mode', name.endsWith('Buck') ? 'buck' : 'boost');
                    const mode = args[1] ? valueOf(root, fn, args[1], line) : { kind: 'symbol', name: 'VOLTAGE_MODE' } as Value;
                    if (mode.kind === 'symbol' && (mode.name === 'VOLTAGE_MODE' || mode.name === 'CURRENT_MODE')) {
                        symbolic('control', mode.name === 'CURRENT_MODE' ? 'current' : 'voltage');
                    } else {
                        const target = legsOf(args[0]);
                        for (const leg of target.legs) {
                            set(reading.legs[leg].control, { from: 'computed', line, expr: squash(args[1]!.text) });
                        }
                    }
                    break;
                }
                case 'shield.power.setFrequency':
                case 'spin.pwm.setFrequency':
                case 'spin.pwm.initFixedFrequency':
                    setNumber(line, call, conditional, args.slice(0, 1), (o, [v]) => set(reading.frequency, o, v));
                    break;
                case 'shield.power.setDeadTime':
                    perLeg('deadTime', args.slice(1, 3), ([a, b]) => [a, b]);
                    break;
                case 'shield.power.setPhaseShift':
                    perLeg('phaseShift', args.slice(1, 2), ([a]) => a);
                    break;
                case 'shield.power.setSlopeCompensation':
                    perLeg('slope', args.slice(1, 3), ([a, b]) => [a, b]);
                    break;
                case 'shield.power.connectCapacitor':
                case 'shield.power.disconnectCapacitor':
                    symbolic('capacitor', name.includes('disconnect') ? 'disconnected' : 'connected');
                    break;
                case 'shield.sensors.enableDefaultTwistSensors':
                    set(reading.sensors, conditional ? { from: 'computed', line, expr: `${squash(call.text)}, under a condition` } : { from: 'code', line }, true);
                    break;
                case 'task.createCritical': {
                    // `loop_critical_task` or `&loop_critical_task`
                    const fnArg = args[0]?.type === 'pointer_expression' ? args[0].namedChildren[0] : args[0];
                    set(reading.task, conditional ? { from: 'computed', line, expr: squash(call.text) } : { from: 'code', line },
                        fnArg?.type === 'identifier' ? fnArg.text : undefined);
                    if (fnArg?.type !== 'identifier') {
                        set(reading.task, { from: 'computed', line, expr: fnArg ? squash(fnArg.text) : '' });
                    }
                    setNumber(line, call, conditional, args.slice(1, 2), (o, [v]) => set(reading.period, o, v));
                    break;
                }
            }
        }
    }
    return reading;
}
