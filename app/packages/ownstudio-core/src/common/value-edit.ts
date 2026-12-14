// SPDX-License-Identifier: LGPL-2.1-only
// V4 (frame 17, Q257): a value typed on the canvas (Inspector or a double-click on the node). Units are
// understood (8k2, 4R7, 33u, 100n, "30 V"); a value outside the board's ratings is refused with the reason
// and the value it keeps; an unusual one is accepted with a remark. The ratings are the board definition's
// port ratings (its devicetree thresholds): HIGH 10–100 V and 7 A, LOW1 and LOW2 7 A on the Twist.
import { Canvas, partDef, wiredTo } from './canvas-model.js';
import { BoardDefinition } from './setup-protocol.js';
import { eng } from './units.js';

/** The output the loads are judged at: the reference step's 12 V (the buck example). */
export const LOAD_VOLTAGE = 12;

export type ValueCheck = { ok: true; value: number; remark?: string } | { ok: false; reason: string };
export interface ValueContext { ratings?: BoardDefinition['port_ratings']; boardLabel?: string }

const UNIT_WORDS: Record<string, { unit: string; words: string; name: string }> = {
    V: { unit: 'V', words: 'volts', name: 'a voltage' }, A: { unit: 'A', words: 'amperes', name: 'a current' },
    'Ω': { unit: 'Ω', words: 'ohms', name: 'a resistance' }, ohm: { unit: 'Ω', words: 'ohms', name: 'a resistance' },
    ohms: { unit: 'Ω', words: 'ohms', name: 'a resistance' }, R: { unit: 'Ω', words: 'ohms', name: 'a resistance' },
    W: { unit: 'W', words: 'watts', name: 'a power' },
    H: { unit: 'H', words: 'henries', name: 'an inductance' }, F: { unit: 'F', words: 'farads', name: 'a capacitance' },
};
const SCALE: Record<string, number> = { '': 1, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, M: 1e6, G: 1e9 };
const EXAMPLES: Record<string, string> = { W: '5 or 80', 'Ω': '33, 8k2 or 4R7', V: '30 or 29.5', A: '1 or 500m', H: '33u', F: '14.1u or 100n' };

/** "8k2" → 8200, "4R7" → 4.7, "33 µH" → 33e-6, "29,5" → 29.5; the reason when it is not a value in `unit`. */
export function parseValue(text: string, unit: string): number | { reason: string } {
    const t = text.trim().replace(',', '.');
    if (!t) {
        return { reason: `Type a value, such as ${EXAMPLES[unit] ?? '1'}.` };
    }
    // Letter-as-decimal-point (resistor marking): 8k2, 4R7, 2M2, 1n5.
    const rkm = /^(\d+)([pnuµμmkKMGRr])(\d+)\s*([A-Za-zΩ]*)$/.exec(t);
    const plain = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([pnuµμmkKMG]?)\s*([A-Za-zΩ]*)$/.exec(t);
    let value: number;
    let written: string;
    if (rkm) {
        value = Number(`${rkm[1]}.${rkm[3]}`) * (/^[Rr]$/.test(rkm[2]) ? 1 : SCALE[rkm[2]]);
        written = rkm[4];
    } else if (plain) {
        // "m" alone after a number is milli; "M" mega. A lone unit letter (30V) is the unit, not a prefix.
        let prefix = plain[2];
        written = plain[3];
        if (prefix && !written && UNIT_WORDS[prefix] && !SCALE[prefix]) {
            [prefix, written] = ['', prefix];
        }
        value = Number(plain[1]) * SCALE[prefix];
    } else {
        return { reason: `"${text.trim()}" is not a value. Type a number such as ${EXAMPLES[unit] ?? '1'}.` };
    }
    const said = written && UNIT_WORDS[written];
    if (written && !said) {
        return { reason: `"${text.trim()}" is not a value. Type a number such as ${EXAMPLES[unit] ?? '1'}.` };
    }
    if (said && said.unit !== unit) {
        const expected = Object.values(UNIT_WORDS).find(u => u.unit === unit);
        return { reason: `${text.trim()} is ${said.name}; this value is in ${expected?.words ?? unit}.` };
    }
    return Number.isFinite(value) ? value : { reason: `"${text.trim()}" is not a value. Type a number such as ${EXAMPLES[unit] ?? '1'}.` };
}

/** The power a resistor takes at the output the loads are judged at. */
export function loadPower(ohm: number): number {
    return LOAD_VOLTAGE * LOAD_VOLTAGE / ohm;
}

/** Checks `text` as the new value `key` of a node on `canvas`. */
export function checkValue(canvas: Canvas, nodeId: string, key: string, text: string, ctx: ValueContext): ValueCheck {
    const node = canvas.nodes.find(n => n.id === nodeId);
    const def = node && partDef(node.part);
    const spec = def?.values.find(v => v.key === key);
    if (!node || !def || !spec) {
        return { ok: false, reason: 'That value is not on the canvas any more.' };
    }
    const parsed = parseValue(text, spec.unit);
    const was = eng(node.values?.[key] ?? spec.default, spec.unit);
    if (typeof parsed !== 'number') {
        return { ok: false, reason: parsed.reason };
    }
    const value = parsed;
    const shown = eng(value, spec.unit);
    const stays = ` The value stays ${was}.`;
    const board = ctx.boardLabel ?? 'board';
    const high = ctx.ratings?.HIGH;
    if (def.kind === 'source' && key === 'voltage') {
        if (value <= 0) {
            return { ok: false, reason: `The source needs a voltage above 0 V.${stays}` };
        }
        if (high?.voltage && value > high.voltage.high) {
            return { ok: false, reason: `${shown} is above the ${board}'s HIGH rating of ${eng(high.voltage.high, 'V')}.${stays}` };
        }
        if (high?.voltage && value < high.voltage.low) {
            return { ok: false, reason: `${shown} is below the ${eng(high.voltage.low, 'V')} the ${board} needs on HIGH to run.${stays}` };
        }
        if (value < LOAD_VOLTAGE) {
            return { ok: true, value, remark: `${shown}: accepted. Below ${LOAD_VOLTAGE} V the buck cannot reach its ${LOAD_VOLTAGE} V output.` };
        }
        return { ok: true, value };
    }
    if (def.kind === 'source' && key === 'limit') {
        if (value <= 0) {
            return { ok: false, reason: `The source needs a current limit above 0 A.${stays}` };
        }
        if (high?.current && value > high.current.high) {
            return { ok: false, reason: `${shown} is above the ${board}'s HIGH rating of ${eng(high.current.high, 'A')}.${stays}` };
        }
        if (value < 0.1) {
            return { ok: true, value, remark: `${shown}: accepted. A limit this low may stop the source before the output reaches ${LOAD_VOLTAGE} V.` };
        }
        return { ok: true, value };
    }
    if (def.kind === 'load' && key === 'ohm') {
        if (value <= 0) {
            return { ok: false, reason: `A resistor needs a value above 0 Ω.${stays}` };
        }
        const port = (['LOW1', 'LOW2'] as const).find(p => wiredTo(canvas, p)?.id === nodeId);
        const rating = ctx.ratings?.[port ?? 'LOW1']?.current;
        const amps = LOAD_VOLTAGE / value;
        if (rating && amps > rating.high) {
            return { ok: false, reason: `${shown} would draw ${eng(amps, 'A')} from ${port ?? 'LOW1 or LOW2'} at ${LOAD_VOLTAGE} V, `
                + `above its ${eng(rating.high, 'A')} rating.${stays}` };
        }
        if (value >= 1000) {
            return { ok: true, value, remark: `${shown}: the load would take ${eng(loadPower(value), 'W')}. Accepted; a load this light `
                + `may not discharge ${port ?? 'its port'}.` };
        }
        return { ok: true, value };
    }
    if (def.kind === 'load' && key === 'watt') {
        if (value <= 0) {
            return { ok: false, reason: `A resistor's rating is above 0 W.${stays}` };
        }
        const ohm = node.values?.ohm ?? def.values.find(v => v.key === 'ohm')?.default ?? 0;
        const takes = ohm > 0 ? loadPower(ohm) : 0;
        if (takes > value) {
            return { ok: true, value, remark: `${shown}: accepted. At ${LOAD_VOLTAGE} V, ${eng(ohm, 'Ω')} takes ${eng(takes, 'W')}, above its ${shown} rating.` };
        }
        return { ok: true, value };
    }
    if (def.kind === 'load' && key === 'current') {
        // W5: an electronic load's current, bounded by its port's rating.
        if (value <= 0) {
            return { ok: false, reason: `An electronic load needs a current above 0 A.${stays}` };
        }
        const port = (['LOW1', 'LOW2'] as const).find(p => wiredTo(canvas, p)?.id === nodeId);
        const rating = ctx.ratings?.[port ?? 'LOW1']?.current;
        if (rating && value > rating.high) {
            return { ok: false, reason: `${shown} is above ${port ?? 'LOW1'}'s ${eng(rating.high, 'A')} rating.${stays}` };
        }
        return { ok: true, value };
    }
    return value > 0 ? { ok: true, value } : { ok: false, reason: `${spec.label} must be above 0 ${spec.unit}.${stays}` };
}

/** What the timeline says for one value change: "Resistor 10 Ω → 8.2 kΩ", "DC source voltage 30 V → 48 V". */
export function valueSummary(canvas: Canvas, nodeId: string, key: string, value: number): string {
    const node = canvas.nodes.find(n => n.id === nodeId)!;
    const def = partDef(node.part)!;
    const spec = def.values.find(v => v.key === key)!;
    const name = def.values.length > 1 && spec.label !== 'Value' ? `${def.label} ${spec.label.toLowerCase()}` : def.label;
    return `${name} ${eng(node.values?.[key] ?? spec.default, spec.unit)} → ${eng(value, spec.unit)}`;
}
