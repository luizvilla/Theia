// SPDX-License-Identifier: LGPL-2.1-only
// W3 (#89, frame 28, ADR 0019's amendment, Q290): the serial data link of a classic example, in the window.
// Pure: the Lab's serial tab gives it the canvas and the boards plugged in; tests exercise it without a board.
//
// Round 3 (decision log note on Q290, Luiz 2026-12-09): each command is marked "switches the converter on" or
// not, kept in the setup; OwnStudio's list marks the 27 known examples beforehand. A command nobody marked asks
// once; a power command asks every time with the plain confirmation dialog, which names the canvas's conditions.
// It is blocked only when no board is plugged in, or the canvas has no source on HIGH or no load.
import { Canvas, partDef } from './canvas-model.js';
import { SerialCommand } from './board-protocol.js';

const number = (value: number) => value.toFixed(1).replace(/\.0$/, '');

export interface PowerConditions {
    /** Why a power command cannot be sent now, or undefined. */
    blocker?: string;
    /** What the dialog repeats: "30 V on HIGH, 10 Ω on LOW1". */
    conditions: string;
}

/** What a power command needs before it is asked: a board plugged in, a source on HIGH and a load on the canvas. */
export function powerConditions(canvas: Canvas, boardsPlugged: number): PowerConditions {
    const board = canvas.nodes.find(node => partDef(node.part)?.kind === 'board');
    const across = (port: string) => {
        const wire = board && canvas.wires.find(w => (w.from.node === board.id && w.from.port === port) || (w.to.node === board.id && w.to.port === port));
        const other = wire && board ? (wire.from.node === board.id ? wire.to : wire.from) : undefined;
        return other ? canvas.nodes.find(node => node.id === other.node) : undefined;
    };
    const source = across('HIGH');
    const volts = source?.values?.voltage;
    const loads = (['LOW1', 'LOW2'] as const).map(port => {
        const node = across(port);
        const ohm = node?.values?.ohm;
        return node && partDef(node.part)?.kind === 'load'
            ? (typeof ohm === 'number' ? `${number(ohm)} Ω on ${port}` : node.part === 'electronic-load' ? `an electronic load on ${port}` : '')
            : '';
    }).filter(Boolean);
    const high = source && partDef(source.part)?.kind === 'source' && typeof volts === 'number' && volts > 0 ? `${number(volts)} V on HIGH` : '';
    const blocker = boardsPlugged !== 1 ? (boardsPlugged ? 'Several boards are plugged in: keep only this setup\'s board.' : 'No board is plugged in.')
        : !high ? 'The canvas has no DC source on HIGH: draw the bench first.'
        : !loads.length ? 'The canvas has no load on LOW1 or LOW2: draw the bench first.'
        : undefined;
    return { blocker, conditions: [high, ...loads].filter(Boolean).join(', ') };
}

/** The dialog for a power command, every time (frame 28). */
export function powerQuestion(command: SerialCommand, conditions: PowerConditions): { title: string; msg: string; ok: string } {
    return {
        title: `Send "${command.send}"? It switches the converter on.`,
        msg: [`The bench on the canvas: ${conditions.conditions}. Check it is wired so before sending.`,
            command.text ? `The example says: "${command.text}".` : '',
            'Agents of the AI tab never send characters.'].filter(Boolean).join(' '),
        ok: `Send ${command.send}`,
    };
}

/** The question for a command nobody has marked yet: asked once, the answer kept in the setup. */
export function markQuestion(command: SerialCommand): { title: string; msg: string } {
    return {
        title: `Does "${command.send}" switch the converter on?`,
        msg: `${command.text ? `The example says: "${command.text}". ` : ''}OwnStudio keeps your answer in this setup: a command that `
            + 'switches the converter on asks every time before it is sent; the others are sent at once. You can change it on its button.',
    };
}

/** A command's button label, as frame 28 draws it ("p · power mode"). */
export function commandLabel(command: SerialCommand): string {
    return command.text ? `${command.send} · ${command.text}` : command.send;
}

/** What a command's mark says, for its button's tooltip. */
export function markSentence(command: SerialCommand): string {
    const by = command.marked_by === 'list' ? ' (OwnStudio\'s list)' : command.marked_by === 'person' ? ' (your mark)' : '';
    return command.kind === 'power' ? `Switches the converter on${by}: asks every time`
        : command.kind === 'safe' ? `Does not switch the converter on${by}: sent at once`
        : 'Not marked yet: asks once whether it switches the converter on';
}

/** The commands after a drag: `from` moved to before `to` (or to the end). */
export function moved<T>(list: T[], from: number, to: number): T[] {
    const out = list.slice();
    const [item] = out.splice(from, 1);
    out.splice(to > from ? to - 1 : to, 0, item);
    return out;
}
