// SPDX-License-Identifier: LGPL-2.1-only
// W3 (#89, frame 28, ADR 0019's amendment, Q290): the serial data link of a classic example, in the window.
// Pure: the Lab's serial tab gives it the canvas, the board plugged in and the latest values the example
// printed (Serial/<column>); tests exercise it without a board.
//
// A character the list marks as power goes through the Lab checklist and the dialog, as Run does. Over
// serial text the checklist reads what the example prints: HIGH and the outputs when it prints them
// (V_high, V1_low_value...), the canvas for the rest. A line the example cannot measure is named as such
// ("not printed by this example: check it on the bench") and does not block: the dialog repeats it. The
// firmware's build cannot be read over serial text: its line says so.
import { LabCheck, LabChecklistInput, labChecklist } from './lab-checklist.js';
import { SerialCommand, SerialDescription } from './board-protocol.js';

/** The example's column names for the values the checklist needs (the OwnTech examples' own names). */
export const SERIAL_MEASURES = {
    high: ['V_high', 'VH', 'V_high_value', 'V_high_filt'],
    LOW1: { voltage: ['V1_low_value', 'V1'], current: ['I1_low_value', 'I1'] },
    LOW2: { voltage: ['V2_low_value', 'V2'], current: ['I2_low_value', 'I2'] },
} as const;

export interface SerialCheck extends LabCheck {
    /** Not measured over this example's text: shown, named in the dialog, never blocking. */
    unmeasured?: boolean;
}

const latest = (values: Record<string, unknown>, names: readonly string[]): number | undefined => {
    for (const name of names) {
        const value = values[`Serial/${name}`];
        if (typeof value === 'number' && Number.isFinite(value)) {
            return value;
        }
    }
    return undefined;
};

const prints = (description: SerialDescription, names: readonly string[]) =>
    description.layouts.some(layout => layout.some(column => names.includes(column)));

/**
 * The checklist for a power character: the Lab's checks with HIGH and the outputs read from the example's
 * columns. `input` is the Lab checklist's input without its ThingSet readings; `values` the latest samples.
 */
export function serialChecklist(input: Omit<LabChecklistInput, 'highVoltage' | 'outputs' | 'procedure'>,
    description: SerialDescription, values: Record<string, unknown>,
    ratings: Partial<Record<'LOW1' | 'LOW2', { voltageMax?: number; currentMax?: number }>> = {}): SerialCheck[] {
    const port = (name: 'LOW1' | 'LOW2') => ({
        voltage: latest(values, SERIAL_MEASURES[name].voltage),
        current: latest(values, SERIAL_MEASURES[name].current),
        ...ratings[name],
    });
    const checks: SerialCheck[] = labChecklist({
        ...input, highVoltage: latest(values, SERIAL_MEASURES.high), outputs: { LOW1: port('LOW1'), LOW2: port('LOW2') },
    }).filter(check => check.id !== 'procedure');
    const outputs = serialOutputs(input.canvas, description, values, ratings);
    return checks.map(check => {
        if (check.id === 'firmware') {
            return { ...check, ok: true, unmeasured: true, action: undefined,
                sentence: 'Not readable over the serial link: upload this setup before sending power.' };
        }
        if (check.id === 'high' && !prints(description, SERIAL_MEASURES.high) && !/Connect a configured DC source/.test(check.sentence)) {
            const volts = input.canvas.nodes.find(n => n.part === 'dc-source')?.values?.voltage;
            return { ...check, ok: true, unmeasured: true,
                sentence: `Not printed by this example: check ${typeof volts === 'number' ? `${volts} V` : 'the supply'} on the bench.` };
        }
        if (check.id === 'outputs') {
            return outputs;
        }
        return check;
    });
}

/** The outputs line over serial text: each loaded port's printed voltage and current against its rating; what the
 *  example does not print is named. Nothing printed for any loaded port: not measured, not blocking. */
function serialOutputs(canvas: LabChecklistInput['canvas'], description: SerialDescription, values: Record<string, unknown>,
    ratings: Partial<Record<'LOW1' | 'LOW2', { voltageMax?: number; currentMax?: number }>>): SerialCheck {
    const board = canvas.nodes.find(n => n.part === 'twist' || n.part === 'spin' || n.part === 'ownverter');
    const loaded = (['LOW1', 'LOW2'] as const).filter(port => board && canvas.wires.some(w =>
        (w.from.node === board.id && w.from.port === port) || (w.to.node === board.id && w.to.port === port)));
    const number = (v: number) => v.toFixed(2).replace(/\.?0+$/, '');
    const unsafe: string[] = [], seen: string[] = [], unprinted: string[] = [];
    for (const port of loaded) {
        for (const [what, unit, max] of [['voltage', 'V', ratings[port]?.voltageMax], ['current', 'A', ratings[port]?.currentMax]] as const) {
            const names = SERIAL_MEASURES[port][what];
            if (!prints(description, names)) {
                unprinted.push(`${port} ${what}`);
                continue;
            }
            const value = latest(values, names);
            if (value === undefined) {
                unsafe.push(`${port} ${what} not read yet`);
            } else if (max !== undefined && Math.abs(value) > max) {
                unsafe.push(`${port} is ${number(value)} ${unit}, above ${number(max)} ${unit}`);
            } else {
                seen.push(`${port} ${number(value)} ${unit}${max !== undefined ? ` (inside ${number(max)} ${unit})` : ''}`);
            }
        }
    }
    if (unsafe.length) {
        return { id: 'outputs', label: 'Outputs', ok: false, sentence: `${unsafe.join('; ')}.` };
    }
    if (!seen.length) {
        return { id: 'outputs', label: 'Outputs', ok: true, unmeasured: loaded.length > 0,
            sentence: loaded.length ? 'Not printed by this example: check the outputs on the bench.' : 'No output is wired.' };
    }
    return { id: 'outputs', label: 'Outputs', ok: true,
        sentence: `${seen.join('; ')}.${unprinted.length ? ` Not printed: ${unprinted.join(', ')}.` : ''}` };
}

/** The dialog for a character that asks (frame 28). */
export function serialQuestion(command: SerialCommand | undefined, char: string, kind: 'power' | 'possible',
    checks: SerialCheck[]): { title: string; msg: string; ok: string } {
    if (kind === 'possible') {
        return {
            title: `Send "${char}"? It may switch the converter on.`,
            msg: 'OwnStudio\'s list does not know this character for this example, so any character may switch the converter '
                + 'on. Confirm once: for the rest of this session the example\'s characters are sent without asking. '
                + 'Agents of the AI tab never send characters.',
            ok: `Send ${char}`,
        };
    }
    const held = checks.filter(c => !c.unmeasured && ['high', 'outputs', 'load'].includes(c.id)).map(c => c.sentence);
    const unmeasured = checks.filter(c => c.unmeasured).map(c => c.label);
    return {
        title: `Send "${char}"? It switches the converter on.`,
        msg: ['The checklist holds.', ...held,
            unmeasured.length ? `Not measured over the serial link: ${unmeasured.join(', ')}; check ${unmeasured.length > 1 ? 'them' : 'it'} on the bench.` : '',
            command?.text ? `The example says: "${command.text}".` : '',
            'Agents of the AI tab never send characters.'].filter(Boolean).join(' '),
        ok: `Send ${char}`,
    };
}

/** A command's button label, as frame 28 draws it ("p · power mode"). */
export function commandLabel(command: SerialCommand): string {
    return command.text ? `${command.char} · ${command.text}` : command.char;
}
