// SPDX-License-Identifier: LGPL-2.1-only
// W11 (ADR 0037): the code reading. One parse of main.cpp with the C++ parser V5 uses gives the board's
// settings (setup-reader.ts), the columns the code prints and the commands its switch takes (as W3's
// serial_link.py read them with patterns; checked against it on the examples), a ScopeMimicry scope, and
// whether the code reads at all: while it does not (the parser finds an error), the panels keep the last
// reading that read. data_objects.yaml gives the data objects' names.
import { CodeRead, CodeReading, ScopeReading, SerialCommandReading } from '../common/code-reading.js';
import { parseDataObjects } from '../common/data-objects.js';
import { emptyReading } from '../common/setup-reading.js';
import { TSNode, cppParser, lineOf, literal, readTree } from './setup-reader.js';
import { stubPattern } from './code-writer.js';

const VALUE_FORMAT = /^\s*%[-+ 0#]*\d*(?:\.\d+)?(?:hh|h|ll|l|z)?[dufgeixX]\s*:\s*$/;
const MENU = /press\s+(\S)\s*:\s*([^|"\\]*?)\s*(?:\||\\n|")/g;

/** Reads main.cpp's text (and data_objects.yaml's, when the setup has one). */
export async function readCode(main: string | undefined, dataObjects?: string): Promise<CodeRead> {
    const from = ['main.cpp', ...(dataObjects !== undefined ? ['data_objects.yaml'] : [])];
    let objects: string[] = [];
    if (dataObjects !== undefined) {
        try {
            objects = parseDataObjects(dataObjects).map(o => o.path);
        } catch (error) {
            const line = /line (\d+)/.exec(String(error))?.[1];
            return { reads: false, file: 'data_objects.yaml', line: line ? Number(line) : 1 };
        }
    }
    if (main === undefined) {
        return { reads: true, reading: { from, found: false, setup: emptyReading(false), serial: { layouts: [], commands: [] }, dataObjects: objects } };
    }
    const tree = (await cppParser()).parse(main);
    if (!tree) {
        return { reads: false, file: 'main.cpp', line: 1 };
    }
    try {
        const root = tree.rootNode;
        if (root.hasError) {
            return { reads: false, file: 'main.cpp', line: firstError(root) };
        }
        const reading: CodeReading = {
            from, found: true, setup: readTree(root),
            serial: { layouts: layouts(root), commands: commands(root, main) },
            scope: readScope(root), dataObjects: objects,
        };
        return { reads: true, reading };
    } finally {
        tree.delete();
    }
}

/**
 * The line of the first place the parser could not read: the start of the statement holding it (an open call swallows
 * the next lines, so its missing `)` sits further down), else the error itself.
 */
function firstError(root: TSNode): number {
    let line = 0;
    const walk = (n: TSNode, statement: TSNode | undefined): void => {
        if (line) {
            return;
        }
        const here = /_statement$|^declaration$|^field_declaration$/.test(n.type) && n.type !== 'compound_statement' ? n : statement;
        if (n.isError || n.isMissing || n.type === 'ERROR') {
            line = lineOf(here ?? n);
            return;
        }
        if (n.hasError) {
            n.children.forEach(c => walk(c, here));
        }
    };
    walk(root, undefined);
    return line || 1;
}

const calls = (root: TSNode): TSNode[] => root.descendantsOfType('call_expression');
const callee = (call: TSNode): string => (call.childForFieldName('function')?.text ?? '').replace(/\s/g, '');
const args = (call: TSNode): TSNode[] => call.childForFieldName('arguments')?.namedChildren.filter(a => a.type !== 'comment') ?? [];
/** A string literal's content as written (escapes kept: `\n` is two characters), or undefined. */
const stringOf = (n: TSNode | undefined): string | undefined => n?.type === 'string_literal' ? n.text.slice(1, -1) : undefined;

/** A column's name from the printed expression, as serial_link.column_name. */
export function columnName(expression: string): string {
    let text = expression.trim().replace(/^\(\s*(?:double|float|int|unsigned|uint\d+_t|int\d+_t)\s*\)\s*/, '');
    const cast = /^static_cast\s*<[^>]*>\s*\(([\s\S]*)\)$/.exec(text);
    if (cast) {
        text = cast[1].trim();
    }
    text = text.split('?')[0].trim();
    const channel = /^(\w+)\.get_channel_value\s*\([^,]*,\s*(\d+)\s*\)$/.exec(text);
    if (channel) {
        return `${channel[1]}_${channel[2]}`;
    }
    return /^[A-Za-z_][\w.]*(?:\[\d+\])?/.exec(text)?.[0] ?? text;
}

/** The columns of each kind of data line: runs of one-value printk calls ended by printk("\n"), as serial_link.layouts. */
function layouts(root: TSNode): string[][] {
    const out: string[][] = [];
    let current: string[] = [];
    for (const call of calls(root)) {
        if (callee(call) !== 'printk') {
            continue;
        }
        const [first, ...rest] = args(call);
        const fmt = stringOf(first);
        if (fmt === undefined) {
            continue;
        }
        if (VALUE_FORMAT.test(fmt) && rest.length) {
            current.push(columnName(rest.map(a => a.text).join(', ')));
        } else if ((fmt.trim() === '\\n' || fmt.trim() === '\\r\\n') && current.length) {
            const seen: Record<string, number> = {};
            const names = current.map(n => { seen[n] = (seen[n] ?? 0) + 1; return seen[n] === 1 ? n : `${n}_${seen[n]}`; });
            if (!out.some(l => l.join('\0') === names.join('\0'))) {
                out.push(names);
            }
            current = [];
        } else if (fmt.includes('\\n')) {
            current = [];
        }
    }
    return out;
}

/** The characters the code's switches take (`case 'p':`), each with its menu sentence, in order. */
function commands(root: TSNode, text: string): SerialCommandReading[] {
    const menu: Record<string, string> = {};
    for (const m of text.matchAll(MENU)) {
        menu[m[1]] ??= m[2].trim();
    }
    const out: SerialCommandReading[] = [];
    for (const c of root.descendantsOfType('case_statement')) {
        const char = /^'(.)'$/.exec(c.childForFieldName('value')?.text ?? '')?.[1];
        if (char !== undefined && !out.some(o => o.char === char)) {
            out.push({ char, text: menu[char] ?? '', line: lineOf(c), stub: stubPattern(char).test(text) });
        }
    }
    return out;
}

const functionName = (f: TSNode): string | undefined => {
    let d = f.childForFieldName('declarator');
    while (d && d.type !== 'identifier' && d.type !== 'field_identifier') {
        d = d.childForFieldName('declarator') ?? d.namedChildren[0] ?? null;
    }
    return d?.text;
};

/** The first ScopeMimicry object: its size, channels, delay, trigger, and the cases that retrieve or restart it. */
function readScope(root: TSNode): ScopeReading | undefined {
    const decl = root.descendantsOfType('declaration').find(d => d.childForFieldName('type')?.text === 'ScopeMimicry');
    const init = decl?.childForFieldName('declarator');
    const name = init?.childForFieldName('declarator')?.text ?? init?.namedChildren[0]?.text;
    if (!decl || !init || !name) {
        return undefined;
    }
    const sizeArg = (init.childForFieldName('value') ?? init.namedChildren[1])?.namedChildren[0];
    const sizeText = sizeArg?.text ?? '';
    let size = sizeArg ? literal(sizeArg) : undefined;
    // `ScopeMimicry scope(SIZE, N);` with names reads as a function declaration (C++'s vexing parse): the size is a
    // parameter_declaration whose text is the constant's name. The constant: `const … SIZE = 1024;` or `#define SIZE 1024`.
    if (size === undefined && /^[A-Za-z_]\w*$/.test(sizeText)) {
        const constant = root.descendantsOfType('init_declarator').find(i => i.childForFieldName('declarator')?.text === sizeText);
        const value = constant?.childForFieldName('value');
        const define = root.descendantsOfType('preproc_def').find(d => d.childForFieldName('name')?.text === sizeText);
        const text = define?.childForFieldName('value')?.text.trim().replace(/[uUlL]+$/, '');
        size = value ? literal(value) : text && /^\d+$/.test(text) ? Number(text) : undefined;
    }
    const own = (method: string) => calls(root).filter(c => callee(c) === `${name}.${method}`);
    const channels = own('connectChannel').map(c => ({ name: stringOf(args(c)[1]) ?? args(c)[1]?.text ?? '', line: lineOf(c) }));
    const delayArg = own('set_delay')[0] && args(own('set_delay')[0])[0];
    const triggerArg = own('set_trigger')[0] && args(own('set_trigger')[0])[0];
    const triggerName = triggerArg?.text.replace(/^&\s*/, '');
    const functions = root.descendantsOfType('function_definition');
    const triggerDef = triggerName ? functions.find(f => functionName(f) === triggerName) : undefined;
    // A dump function calls ScopeMimicry's dump_datas() or prints the record itself ("begin record", as scope_simple_example).
    const dumpFunctions = functions.filter(f => calls(f).some(c => callee(c).endsWith('.dump_datas'))
        || f.descendantsOfType('string_literal').some(l => l.text.includes('begin record')))
        .map(f => functionName(f) ?? '').filter(Boolean);
    const callsDump = (n: TSNode) => calls(n).some(c => dumpFunctions.includes(callee(c)));
    // A flag set in a case and tested elsewhere around a dump call: `case 'r': is_downloading = true;` … `if (is_downloading) dump_scope_datas(scope);`
    const dumpFlags = root.descendantsOfType('if_statement')
        .filter(i => callsDump(i.childForFieldName('consequence') ?? i))
        .map(i => (i.childForFieldName('condition')?.text ?? '').replace(/[()\s]/g, ''))
        .filter(f => /^\w+$/.test(f));
    const retrieve: string[] = [];
    const restart: string[] = [];
    for (const c of root.descendantsOfType('case_statement')) {
        const char = /^'(.)'$/.exec(c.childForFieldName('value')?.text ?? '')?.[1];
        if (char === undefined) {
            continue;
        }
        const value = c.childForFieldName('value');     // nodes are new objects on every call: compared by position
        const body = c.namedChildren.filter(n => n.startIndex !== value?.startIndex && n.type !== 'break_statement' && n.type !== 'comment');
        const sets = body.flatMap(n => n.descendantsOfType('assignment_expression'))
            .some(a => dumpFlags.includes(a.childForFieldName('left')?.text ?? '') && a.childForFieldName('right')?.text === 'true');
        if (body.some(callsDump) || sets) {
            retrieve.push(char);
        } else if (body.length === 1 && body[0].type === 'expression_statement' && calls(body[0]).length === 1 && callee(calls(body[0])[0]) === `${name}.start`) {
            restart.push(char);
        }
    }
    return {
        name, line: lineOf(decl), size, sizeText, channels,
        delay: delayArg ? literal(delayArg) : undefined,
        trigger: triggerName ? { name: triggerName, line: triggerDef ? lineOf(triggerDef) : 0 } : undefined,
        dumpFunctions, retrieve, restart,
    };
}
