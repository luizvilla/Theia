// SPDX-License-Identifier: LGPL-2.1-only
// V6 (frame 18, ADR 0027, Q254, Q268): a board setting changed on the canvas, written into setup_routine().
// The recognised call that sets it is rewritten (its number, or the named constant it reads); a setting the
// code does not set gets one call after initBuck/initBoost; "Use the board's default" removes the call.
// Only that line changes. A setting the code computes, or sets under a condition, is left to the code; a
// setup_routine() with unfinished code is not touched. The result is read back before it is returned: an
// edit that would not read as asked is refused, so the file is never changed into something unexpected.
import {
    LegName, LineEdit, ModeChoice, SettingChange, SettingKey, WriteResult, applyLineEdits, summarize,
} from '../common/setup-reading.js';
import { CONDITIONS, TSNode, cppParser, literal, lineOf, readSetup, setupFunction, squash, visible } from './setup-reader.js';

const CALLS: Record<SettingKey, string[]> = {
    mode: ['shield.power.initBuck', 'shield.power.initBoost'],
    capacitor: ['shield.power.connectCapacitor', 'shield.power.disconnectCapacitor'],
    deadTime: ['shield.power.setDeadTime'],
    phaseShift: ['shield.power.setPhaseShift'],
    frequency: ['shield.power.setFrequency', 'spin.pwm.setFrequency', 'spin.pwm.initFixedFrequency'],
    period: ['task.createCritical'],
};
const PER_LEG: SettingKey[] = ['mode', 'capacitor', 'deadTime', 'phaseShift'];
/** The Twist's legs: what ALL means on the canvas's board. */
const BOARD_LEGS: LegName[] = ['LEG1', 'LEG2'];
const LABEL: Record<SettingKey, string> = {
    mode: 'The mode', capacitor: 'The capacitor', deadTime: 'The dead time', phaseShift: 'The phase shift', frequency: 'The frequency',
    period: 'The control period',
};

interface Found {
    call: TSNode;
    statement: TSNode;
    name: string;
    args: TSNode[];
    /** ALL, a leg, or the text of a leg argument the code computes. */
    legs?: string;
    conditional: boolean;
}

/** web-tree-sitter gives a new object for each look at a node: compare where they are. */
const sameNode = (a: TSNode | undefined, b: TSNode | undefined): boolean => !!a && !!b && a.startIndex === b.startIndex && a.endIndex === b.endIndex;
const callName = (call: TSNode): string => squash(call.childForFieldName('function')?.text ?? '').replace(/\s/g, '');
const argsOf = (call: TSNode): TSNode[] => call.childForFieldName('arguments')?.namedChildren.filter(a => a.type !== 'comment') ?? [];
const isLeg = (word: string | undefined): boolean => word === 'ALL' || word === 'LEG1' || word === 'LEG2' || word === 'LEG3';
const covers = (f: Found, leg: LegName): boolean => !isLeg(f.legs) || f.legs === 'ALL' || f.legs === leg;
const num = (v: number): string => Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)));

function callsFor(body: TSNode, key: SettingKey): Found[] {
    const out: Found[] = [];
    for (const statement of body.namedChildren) {
        if (statement.type === 'comment') {
            continue;
        }
        const calls = (statement.type === 'call_expression' ? [statement] : []).concat(statement.descendantsOfType('call_expression'));
        for (const call of calls) {
            const name = callName(call);
            if (call.hasError || !CALLS[key].includes(name)) {
                continue;
            }
            let conditional = false;
            for (let up = call.parent; up && up !== body; up = up.parent) {
                conditional ||= CONDITIONS.has(up.type);
            }
            const args = argsOf(call);
            out.push({ call, statement, name, args, legs: PER_LEG.includes(key) ? squash(args[0]?.text ?? '') : undefined, conditional });
        }
    }
    return out;
}

/** The literal a named constant (a declaration or a #define, before `line`) holds, to be rewritten in place of the name. */
function constantLiteral(root: TSNode, fn: TSNode, name: string, line: number): TSNode | undefined {
    let found: TSNode | undefined;
    for (const init of root.descendantsOfType('init_declarator')) {
        if (init.childForFieldName('declarator')?.text === name && lineOf(init) <= line && visible(init, fn)) {
            const value = init.childForFieldName('value');
            found = value && literal(value) !== undefined ? value : undefined;
        }
    }
    for (const def of root.descendantsOfType('preproc_def')) {
        if (def.childForFieldName('name')?.text === name && lineOf(def) <= line) {
            const value = def.childForFieldName('value');
            found = value && /^\s*-?[\d.]+[uUlLfF]*\s*$/.test(value.text) ? value : undefined;
        }
    }
    return found;
}

/** One line edit per changed line: each [node, new text] replaces the node's text, which must sit on one line. */
function replaceOnLines(lines: string[], replacements: [TSNode, string][]): LineEdit[] | string {
    const byLine = new Map<number, [TSNode, string][]>();
    for (const r of replacements) {
        if (r[0].startPosition.row !== r[0].endPosition.row) {
            return `main.cpp:${lineOf(r[0])} spreads the value over several lines`;
        }
        byLine.set(r[0].startPosition.row, [...(byLine.get(r[0].startPosition.row) ?? []), r]);
    }
    return [...byLine].map(([row, rs]) => {
        let text = lines[row];
        for (const [node, value] of rs.sort((a, b) => b[0].startPosition.column - a[0].startPosition.column)) {
            text = text.slice(0, node.startPosition.column) + value + text.slice(node.endPosition.column);
        }
        return { line: row + 1, remove: 1, insert: [text] };
    });
}

const indentOf = (lines: string[], node: TSNode): string => /^\s*/.exec(lines[node.startPosition.row])![0];

/** The statement on its own lines: what a removal or a split can take out whole. */
function alone(lines: string[], statement: TSNode): boolean {
    const own = lines.slice(statement.startPosition.row, statement.endPosition.row + 1).join('\n').trim();
    return statement.type === 'expression_statement' && own === statement.text.trim();
}

function modeCall(prefix: string, legs: string, mode: ModeChoice): string {
    return `${prefix}${mode === 'boost' ? 'initBoost' : 'initBuck'}(${legs}${mode === 'buck, current mode' ? ', CURRENT_MODE' : ''})`;
}

function modeOf(f: Found): ModeChoice {
    return f.name.endsWith('initBoost') ? 'boost' : /CURRENT_MODE/.test(f.args[1]?.text ?? '') ? 'buck, current mode' : 'buck';
}

function shown(change: SettingChange): string {
    const v = change.value;
    switch (change.key) {
        case 'deadTime': return Array.isArray(v) ? (v[0] === v[1] ? `${v[0]} ns` : `${v[0]} / ${v[1]} ns`) : String(v);
        case 'phaseShift': return `${v}°`;
        case 'frequency': return typeof v === 'number' ? (v >= 1000 ? `${num(v / 1000)} kHz` : `${v} Hz`) : String(v);
        case 'period': return `${v} µs`;
        default: return String(v);
    }
}

/** The new text of main.cpp's lines for `change`, or why it is not written. */
export async function writeSetting(text: string, change: SettingChange): Promise<WriteResult> {
    const p = await cppParser();
    const tree = p.parse(text);
    if (!tree) {
        return { ok: false, reason: 'main.cpp could not be read.' };
    }
    try {
        const result = plan(tree.rootNode, text, change);
        if (!result.ok) {
            return result;
        }
        // Read back: the setting must read as asked, and nothing else may change.
        const before = summarize(await readSetup(text), BOARD_LEGS);
        const after = summarize(await readSetup(applyLineEdits(text, result.edits)), BOARD_LEGS);
        const strip = (s: Record<string, string>) => Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.replace(/@L\d+/g, '@')]));
        const keys = PER_LEG.includes(change.key) ? (change.legs === 'ALL' || !change.legs ? BOARD_LEGS : [change.legs]).map(l => `${l}.${change.key}`)
            : [change.key];
        const related = (k: string) => keys.includes(k) || (change.key === 'mode' && keys.some(m => m.replace('.mode', '.control') === k));
        const [b, a] = [strip(before), strip(after)];
        const others = new Set([...Object.keys(b), ...Object.keys(a)].filter(k => !related(k)));
        const moved = [...others].filter(k => b[k] !== a[k]);
        const expected = (k: string): string | undefined => {
            const v = change.value;
            if (v === 'default') { return undefined; }
            switch (change.key) {
                case 'deadTime': return `${(v as number[]).join('/')} @`;
                case 'mode': return k.endsWith('.control') ? `${v === 'buck, current mode' ? 'current' : 'voltage'} @` : `${v === 'boost' ? 'boost' : 'buck'} @`;
                default: return `${v} @`;
            }
        };
        const wrong = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(related)
            .filter(k => (a[k]?.replace(/ via .*$/, '') ?? undefined) !== expected(k));
        if (moved.length || wrong.length) {
            return { ok: false, reason: `OwnStudio could not write this into main.cpp safely (${[...moved, ...wrong].join(', ')}); change it in the code.` };
        }
        return result;
    } finally {
        tree.delete();
    }
}

function plan(root: TSNode, text: string, change: SettingChange): WriteResult {
    const fn = setupFunction(root);
    if (!fn) {
        return { ok: false, reason: 'main.cpp has no setup_routine(): this is a custom setup, and its settings are changed in the code.' };
    }
    const body = fn.childForFieldName('body')!;
    if (body.hasError) {
        const bad = [body, ...body.descendantsOfType('ERROR')].find(n => n.isError) ?? body.descendantsOfType('ERROR')[0];
        const missing = !bad ? findMissing(body) : undefined;
        const line = bad ? lineOf(bad) : missing ? lineOf(missing) : lineOf(body);
        return { ok: false, reason: `setup_routine() is not finished (main.cpp:${line}): finish it, then change the setting again. Nothing was written.` };
    }
    const lines = text.split('\n');
    const key = change.key;
    const perLeg = PER_LEG.includes(key);
    const legWord = perLeg ? (change.legs ?? 'ALL') : undefined;
    const target: LegName[] = perLeg ? (legWord === 'ALL' ? BOARD_LEGS : [legWord as LegName]) : [];
    const found = callsFor(body, key);
    const lastFor = (leg?: LegName) => [...found].reverse().find(f => !leg || covers(f, leg));
    const lasts = perLeg ? target.map(lastFor) : [lastFor()];
    for (const l of lasts) {
        if (l && (l.conditional || (perLeg && !isLeg(l.legs)))) {
            return { ok: false, reason: `${LABEL[key]} is set by your code at main.cpp:${lineOf(l.call)}${l.conditional ? ', under a condition' : ''}; change it there.` };
        }
    }
    const where = (f: Found) => `main.cpp:${lineOf(f.call)}`;
    const value = change.value;

    // "Use the board's default" (Q268): the calls for these legs go; a call for more legs would stay in the way.
    if (value === 'default') {
        if (key === 'mode' || key === 'period') {
            return { ok: false, reason: `${LABEL[key]} has no board default to go back to; change it in the code.` };
        }
        const mine = found.filter(f => !f.conditional && (!perLeg || target.every(l => covers(f, l)) && (f.legs === legWord || target.length === 1 && f.legs === target[0])));
        const wider = perLeg ? found.find(f => !mine.includes(f) && target.some(l => covers(f, l))) : undefined;
        if (wider) {
            return { ok: false, reason: `${LABEL[key]} is set for ${wider.legs === 'ALL' ? 'all legs' : wider.legs} at ${where(wider)}; change it there.` };
        }
        if (!mine.length) {
            return { ok: false, reason: `${LABEL[key]} is already the board's default.` };
        }
        const stuck = mine.find(f => !alone(lines, f.statement) || !sameNode(f.call, f.statement.namedChildren[0]));
        if (stuck) {
            return { ok: false, reason: `${where(stuck)} holds more than this call; remove it there.` };
        }
        return {
            ok: true, summary: `${LABEL[key].replace(/^The /, '')}${legWord && legWord !== 'ALL' ? ` ${legWord}` : ''}: the board's default`,
            edits: mine.map(f => ({ line: lineOf(f.statement), remove: f.statement.endPosition.row - f.statement.startPosition.row + 1, insert: [] })),
        };
    }

    const summary = `${LABEL[key].replace(/^The /, '')}${legWord ? ` ${legWord === 'ALL' ? '(all legs)' : legWord}` : ''} ${shown(change)}`;
    const same = lasts[0] && lasts.every(l => l && sameNode(l.call, lasts[0]!.call)) ? lasts[0] : undefined;
    const exact = same && (!perLeg || same.legs === legWord);

    if (same && exact) {
        // Rewrite the call that sets it.
        const numbers = (nodes: (TSNode | undefined)[], values: number[]): LineEdit[] | string => {
            const replacements: [TSNode, string][] = [];
            const constants = new Map<string, number>();
            for (const [i, node] of nodes.entries()) {
                if (!node) {
                    return `${where(same)} has no such argument`;
                }
                if (literal(node) !== undefined) {
                    replacements.push([node, num(values[i])]);
                } else if (node.type === 'identifier') {
                    const lit = constantLiteral(root, fn, node.text, lineOf(node));
                    if (!lit) {
                        return `${LABEL[key]} is set by your code at ${where(same)} (${node.text}); change it there.`;
                    }
                    if (constants.has(node.text) && constants.get(node.text) !== values[i]) {
                        return `${where(same)} gives both values from ${node.text}; change it there.`;
                    }
                    if (!constants.has(node.text)) {
                        constants.set(node.text, values[i]);
                        replacements.push([lit, num(values[i])]);
                    }
                } else {
                    return `${LABEL[key]} is set by your code at ${where(same)} (${squash(node.text)}); change it there.`;
                }
            }
            return replaceOnLines(lines, replacements);
        };
        let edits: LineEdit[] | string;
        switch (key) {
            case 'deadTime': edits = numbers([same.args[1], same.args[2]], value as number[]); break;
            case 'phaseShift': edits = numbers([same.args[1]], [value as number]); break;
            case 'frequency': edits = numbers([same.args[0]], [value as number]); break;
            case 'period':
                if (!same.args[1]) {
                    const list = same.call.childForFieldName('arguments')!;
                    edits = replaceOnLines(lines, [[list, `(${squash(same.args[0]?.text ?? '')}, ${num(value as number)})`]]);
                } else {
                    edits = numbers([same.args[1]], [value as number]);
                }
                break;
            case 'capacitor': {
                const f = same.call.childForFieldName('function')!;
                const field = f.childForFieldName('field') ?? f;
                edits = replaceOnLines(lines, [[field, value === 'connected' ? 'connectCapacitor' : 'disconnectCapacitor']]);
                break;
            }
            case 'mode': {
                const f = same.call.childForFieldName('function')!;
                const prefix = f.text.slice(0, f.text.length - (f.childForFieldName('field')?.text.length ?? 0));
                edits = replaceOnLines(lines, [[same.call, modeCall(prefix, legWord!, value as ModeChoice)]]);
                break;
            }
        }
        return typeof edits === 'string' ? { ok: false, reason: edits } : { ok: true, edits, summary };
    }

    // The mode of one leg, set with the other's by initBuck(ALL): the call is split in two, one per leg.
    if (key === 'mode' && same && same.legs === 'ALL' && target.length === 1) {
        if (!alone(lines, same.statement) || !sameNode(same.call, same.statement.namedChildren[0])) {
            return { ok: false, reason: `${where(same)} holds more than this call; change it there.` };
        }
        const f = same.call.childForFieldName('function')!;
        const prefix = f.text.slice(0, f.text.length - (f.childForFieldName('field')?.text.length ?? 0));
        const indent = indentOf(lines, same.statement);
        const keep = modeOf(same);
        const insert = BOARD_LEGS.map(leg => `${indent}${modeCall(prefix, leg, leg === target[0] ? value as ModeChoice : keep)};`);
        return { ok: true, summary, edits: [{ line: lineOf(same.statement), remove: same.statement.endPosition.row - same.statement.startPosition.row + 1, insert }] };
    }
    if (key === 'period') {
        return { ok: false, reason: 'main.cpp starts no control task (task.createCritical): add one in the code.' };
    }

    // Not in the code for these legs (or set for more legs): one call after the last init (Q268), or after the
    // last call for this setting, so it is the one that counts.
    const inits = callsFor(body, 'mode').filter(f => !f.conditional);
    const anchors = [...inits, ...found.filter(f => !f.conditional)].map(f => f.statement);
    const anchor = anchors.sort((a, b) => a.endIndex - b.endIndex).pop();
    const first = body.namedChildren.find(n => n.type !== 'comment');
    const indent = anchor ? indentOf(lines, anchor) : first ? indentOf(lines, first) : '    ';
    const at = anchor ? anchor.endPosition.row + 2 : body.startPosition.row + 2;
    let call: string;
    switch (key) {
        case 'deadTime': call = `shield.power.setDeadTime(${legWord}, ${num((value as number[])[0])}, ${num((value as number[])[1])})`; break;
        case 'phaseShift': call = `shield.power.setPhaseShift(${legWord}, ${num(value as number)})`; break;
        case 'frequency': call = `shield.power.setFrequency(${num(value as number)})`; break;
        case 'capacitor': call = `shield.power.${value === 'connected' ? 'connectCapacitor' : 'disconnectCapacitor'}(${legWord})`; break;
        case 'mode': call = modeCall('shield.power.', legWord!, value as ModeChoice); break;
    }
    return { ok: true, summary, edits: [{ line: at, remove: 0, insert: [`${indent}${call!};`] }] };
}

function findMissing(n: TSNode): TSNode | undefined {
    if (n.isMissing) {
        return n;
    }
    for (const c of n.children) {
        const m = c.hasError || c.isMissing ? findMissing(c) : undefined;
        if (m) {
            return m;
        }
    }
    return undefined;
}
