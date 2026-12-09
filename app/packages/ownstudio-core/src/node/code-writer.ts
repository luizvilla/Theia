// SPDX-License-Identifier: LGPL-2.1-only
// W12 (ADR 0037, Q310): what the interface may write into main.cpp, as stubs it recognises later. A serial command
// added from the Lab is a `case` in the switch that takes the menu's characters, before its `default:`, that prints
// its sentence and says where its code goes, with its line in the `h` menu when there is one (W3's parked try,
// 49358fc, now on the parser). It is OwnStudio's to remove while it is still exactly that; once the person writes in
// it, it is theirs. Every result is read back before it is given: a write that would not read as asked is refused.
import { readCode } from './code-reader.js';
import { TSNode, cppParser } from './setup-reader.js';

import type { StubResult } from '../common/setup-protocol.js';
export type { StubResult };

const MENU_ENTRY = /(press\s+\S\s*:[^|"\\]*?)(\s*)(\|)/;
const escape = (c: string) => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The stub of `char`, exactly as addCommand writes it (any indent, any sentence). */
export function stubPattern(char: string): RegExp {
    const c = escape(char);
    return new RegExp(`^[ \\t]*case '${c}':\\n[ \\t]*printk\\("[^"\\n]*\\\\n"\\);\\n[ \\t]*/\\* OwnStudio: write what '${c}' does here \\*/\\n[ \\t]*break;\\n`, 'm');
}

const charOf = (c: TSNode): string | undefined => /^'(.)'$/.exec(c.childForFieldName('value')?.text ?? '')?.[1];

/** main.cpp with a new command: its stub case and its menu line. */
export async function addCommand(text: string, char: string, label: string): Promise<StubResult> {
    if (char.length !== 1 || char === '\'' || char === '\\' || /\s/.test(char) || char < ' ' || char > '~') {
        return { ok: false, reason: 'A command is one printable character (not a quote, a backslash or a space).' };
    }
    const before = await readCode(text);
    if (!before.reads) {
        return { ok: false, reason: `Not written: main.cpp has an error at line ${before.line}.` };
    }
    if (before.reading.serial.commands.some(c => c.char === char)) {
        return { ok: false, reason: `"${char}" is already a command of this code.` };
    }
    const sentence = label.trim().replace(/\\/g, '').replace(/"/g, '\'') || char;
    const tree = (await cppParser()).parse(text);
    if (!tree) {
        return { ok: false, reason: 'main.cpp could not be read.' };
    }
    let at: number;
    let indent: string;
    try {
        const first = tree.rootNode.descendantsOfType('case_statement').find(c => charOf(c) !== undefined);
        const body = first?.parent;
        if (!first || body?.type !== 'compound_statement') {
            return { ok: false, reason: 'This code has no switch on the characters it receives (no case \'x\':), so there is nowhere to add a command.' };
        }
        const lineStart = (index: number) => text.lastIndexOf('\n', index - 1) + 1;
        indent = /^[ \t]*/.exec(text.slice(lineStart(first.startIndex)))![0];
        const fallback = body.namedChildren.find(c => c.type === 'case_statement' && c.children[0]?.type === 'default');
        at = fallback ? lineStart(fallback.startIndex) : lineStart(body.endIndex - 1);
    } finally {
        tree.delete();
    }
    const inner = indent + (indent.startsWith('\t') ? '\t' : '    ');
    const block = `${indent}case '${char}':\n${inner}printk("${sentence}\\n");\n${inner}/* OwnStudio: write what '${char}' does here */\n${inner}break;\n`;
    let out = text.slice(0, at) + block + text.slice(at);
    let line = text.slice(0, at).split('\n').length;
    // The h menu: a copy of its last "press" line, padded to the same width inside its box.
    const lines = out.split('\n');
    const menu = lines.map((l, i) => MENU_ENTRY.test(l) ? i : -1).filter(i => i >= 0);
    if (menu.length) {
        const last = menu[menu.length - 1];
        const found = MENU_ENTRY.exec(lines[last])!;
        const width = found[1].length + found[2].length;
        const entry = `press ${char} : ${sentence}`.padEnd(width);
        lines.splice(last + 1, 0, lines[last].slice(0, found.index) + entry + lines[last].slice(found.index + width));
        if (last + 1 < line) {
            line++;
        }
        out = lines.join('\n');
    }
    const after = await readCode(out);
    const added = after.reads ? after.reading.serial.commands.find(c => c.char === char) : undefined;
    if (!added?.stub) {
        return { ok: false, reason: `Not written: the new case for "${char}" would not read back as written.` };
    }
    return { ok: true, text: out, line };
}

/** main.cpp without a command added by addCommand, as long as its case is still the stub. */
export async function removeCommand(text: string, char: string): Promise<StubResult> {
    const found = stubPattern(char).exec(text);
    if (!found) {
        return { ok: false, reason: `"${char}" has code of its own now: it is yours, remove its case in main.cpp.` };
    }
    let out = text.slice(0, found.index) + text.slice(found.index + found[0].length);
    const menu = new RegExp(`^[^\\n]*press ${escape(char)} :[^\\n]*\\n`, 'm').exec(out);
    if (menu) {
        out = out.slice(0, menu.index) + out.slice(menu.index + menu[0].length);
    }
    const after = await readCode(out);
    if (!after.reads || after.reading.serial.commands.some(c => c.char === char)) {
        return { ok: false, reason: `Not written: main.cpp would not read without "${char}".` };
    }
    return { ok: true, text: out, line: text.slice(0, found.index).split('\n').length };
}
