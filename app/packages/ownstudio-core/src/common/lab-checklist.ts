// SPDX-License-Identifier: LGPL-2.1-only
// The continuous Lab checks of SPEC §9, as ADR 0039's seven buttons (W15, #117): Board, Firmware, Sources, Loads,
// Safety, Instruments, Procedure, the same for every procedure. What Sources, Loads and Instruments check comes from
// the procedure's needs (PROCEDURE["needs"]) matched against the canvas. This file is deliberately pure: the browser
// model supplies the canvas, board and live ThingSet values, while tests can exercise every unsafe bench state
// without a board.
import { FirmwareState } from './board-protocol.js';
import { Canvas, partDef } from './canvas-model.js';
import type { ProcedureNeed, ProcedureNeeds } from './procedure-protocol.js';
import { SafetyState, faultSentence, readFault } from './safety-fault.js';

export type LabCheckId = 'board' | 'firmware' | 'sources' | 'loads' | 'safety' | 'instruments' | 'procedure';

/** ADR 0039: the buttons, in this order, for every procedure. */
export const LAB_CHECK_IDS: LabCheckId[] = ['board', 'firmware', 'sources', 'loads', 'safety', 'instruments', 'procedure'];

/** One thing a button checks: a source, a load, a port's limits, an instrument; by port when it has one. */
export interface LabItem {
    port?: string;
    ok: boolean;
    sentence: string;
    /** A live reading, for the power dialog's short line ("HIGH 29.9 V"). */
    reading?: string;
}

export interface LabCheck {
    id: LabCheckId;
    label: string;
    ok: boolean;
    /** One sentence for a refused Run, the status bar and Setup › Check setup: the failing item's, or all of them. */
    sentence: string;
    /** What the button's hover lists, each by port; none: nothing to check for this procedure. */
    items: LabItem[];
    /** F6 (Q178): the one action that fixes a failing check: a click on its button. */
    action?: LabCheckAction;
    /** W16 (frame 58): the board tripped: the button goes red, calling to be pressed (Safety only). */
    alarm?: boolean;
}

/** What a procedure that says nothing needs: the capture's (capture.py PROCEDURE["needs"]). */
export const CAPTURE_NEEDS: Required<ProcedureNeeds> = {
    sources: [{ port: 'HIGH' }],
    loads: [{ port: ['LOW1', 'LOW2'] }],
    instruments: [],
};

export interface LivePort {
    voltage?: number;
    current?: number;
    voltageMax?: number;
    currentMax?: number;
}

/** What a failed check offers to do about it, as a button beside its sentence. */
export type LabCheckAction = 'upload' | 'build-upload' | 'select-board' | 'timing-restore';
export const CHECK_ACTIONS: Record<LabCheckAction, { command: string; label: string }> = {
    'upload': { command: 'ownstudio.setup.upload', label: 'Upload' },
    'build-upload': { command: 'ownstudio.setup.buildUpload', label: 'Build and upload' },
    'select-board': { command: 'ownstudio.board.select', label: 'Select board…' },
    'timing-restore': { command: 'ownstudio.timing.restore', label: 'Put my firmware back' },
};

export interface LabChecklistInput {
    canvas: Canvas;
    boardProduct?: string;
    /** F8: several boards are plugged in and this setup has not chosen one. */
    boardsToChoose?: number;
    firmware: FirmwareState;
    /** The build the board reports. */
    firmwareHash?: string;
    /** F6: the setup's latest build, and the build its code would make now. */
    latestBuildHash?: string;
    sourcesHash?: string;
    highVoltage?: number;
    outputs: Partial<Record<'LOW1' | 'LOW2', LivePort>>;
    procedure?: { title: string; valid: boolean; needs?: ProcedureNeeds };
    /** The board's link is held by a run (or an upload): the board cannot be checked now. */
    boardBusy?: 'run' | 'flash';
    /** W16 (#118): Core's Safety group, as the link last read it. */
    safety?: SafetyState | null;
}

const pass = (id: LabCheckId, label: string, sentence: string): LabCheck => ({ id, label, ok: true, sentence, items: [{ ok: true, sentence }] });
const fail = (id: LabCheckId, label: string, sentence: string): LabCheck => ({ id, label, ok: false, sentence, items: [{ ok: false, sentence }] });
const number = (value: number, digits = 1): string => value.toFixed(digits).replace(/\.0$/, '');

const wireAt = (canvas: Canvas, node: string, port: string) => canvas.wires.find(w =>
    (w.from.node === node && w.from.port === port) || (w.to.node === node && w.to.port === port));

const otherEnd = (wire: Canvas['wires'][number], node: string) => wire.from.node === node ? wire.to : wire.from;

const short = (hash: string | undefined) => hash?.slice(0, 8);

/**
 * F6 (Q178): the firmware line names the board's build and the setup's, and offers the one
 * action that fixes it: Upload when the code is built and not uploaded, else Build and upload.
 */
export function firmwareCheck(input: LabChecklistInput): LabCheck {
    const board = short(input.firmwareHash), latest = short(input.latestBuildHash), now = short(input.sourcesHash);
    const builtNow = !!latest && latest === now;
    if (input.firmware === 'matches') {
        return pass('firmware', 'Firmware', `Runs this setup${board ? ` (build ${board})` : ''}.`);
    }
    if (!input.boardProduct) {
        return fail('firmware', 'Firmware', 'Connect the board to read its firmware.');
    }
    if (input.firmware === 'timing') {      // T7 (frame T-8): no power run on a TIMING image
        return { ...fail('firmware', 'Firmware', "TIMING image on the board, not this setup's firmware. Put it back first."), action: 'timing-restore' };
    }
    if (!board || input.firmware === 'unknown') {
        return { ...fail('firmware', 'Firmware', builtNow
            ? `The board does not report an OwnStudio build; your code is build ${latest}, built and not uploaded.`
            : 'The board does not report an OwnStudio build; build and upload this setup.'), action: builtNow ? 'upload' : 'build-upload' };
    }
    if (input.firmware === 'prebuilt' || board === latest) {
        return { ...fail('firmware', 'Firmware', `The board runs build ${board}, your latest build; your code changed since.`), action: 'build-upload' };
    }
    if (builtNow) {
        return { ...fail('firmware', 'Firmware', `The board runs build ${board}; your code is build ${latest}, built and not uploaded.`), action: 'upload' };
    }
    return { ...fail('firmware', 'Firmware', latest
        ? `The board runs build ${board}; your code changed since build ${latest}.`
        : `The board runs build ${board}; this setup has not been built yet.`), action: 'build-upload' };
}

/** A button from its items: green when every item passes (none: nothing to check, green). */
function group(id: LabCheckId, label: string, items: LabItem[]): LabCheck {
    const failed = items.find(item => !item.ok);
    const said = (item: LabItem) => item.port && !item.sentence.includes(item.port) ? `${item.port}: ${item.sentence}` : item.sentence;
    return { id, label, ok: !failed, items, sentence: failed ? said(failed) : items.length ? items.map(said).join(' ') : 'None needed.' };
}

const portsOf = (need: ProcedureNeed, fallback: string[]): string[] =>
    Array.isArray(need.port) ? need.port : need.port ? [need.port] : fallback;

/** The node wired to the board's port, if any. */
function atPort(canvas: Canvas, boardId: string | undefined, port: string) {
    const wire = boardId ? wireAt(canvas, boardId, port) : undefined;
    return wire && boardId ? canvas.nodes.find(node => node.id === otherEnd(wire, boardId).node) : undefined;
}

/** Build the checklist: ADR 0039's seven buttons, in their order. */
export function labChecklist(input: LabChecklistInput): LabCheck[] {
    const needs = input.procedure?.needs ?? CAPTURE_NEEDS;
    const boardNode = input.canvas.nodes.find(node => partDef(node.part)?.kind === 'board');
    const expectedBoard = boardNode?.part === 'twist' ? 'Twist 1.4.2' : 'the board on the canvas';
    let board: LabCheck;
    if (input.boardBusy) {
        board = fail('board', 'Board', input.boardBusy === 'run' ? 'In use by the run.' : 'In use by the upload.');
    } else if (!boardNode) {
        board = fail('board', 'Board', 'Place a board on the canvas.');
    } else if (!input.boardProduct && input.boardsToChoose) {
        board = { ...fail('board', 'Board', `${input.boardsToChoose} boards are connected: choose the one this setup works with.`), action: 'select-board' };
    } else if (!input.boardProduct) {
        board = fail('board', 'Board', `Connect ${expectedBoard}, as shown on the canvas.`);
    } else if (boardNode.part === 'twist' && input.boardProduct !== 'TWIST_V1_4_2') {
        board = fail('board', 'Board', /^TWIST_V\d+_\d+_\d+$/.test(input.boardProduct)
            ? `A different Twist revision is connected; the canvas needs ${expectedBoard}.`
            : `A bare Spin is connected; the canvas needs ${expectedBoard}.`);
    } else {
        board = pass('board', 'Board', `${expectedBoard}, as on the canvas.`);
    }

    // A run holds the link: the firmware was checked when it started (a run starts only with every button green).
    const firmware = input.boardBusy === 'run' ? pass('firmware', 'Firmware', 'Checked when the run started.') : firmwareCheck(input);

    // Sources: each source the procedure needs, on its port, set on the canvas and measured within 10 % of it.
    let dead = false;       // no supply on HIGH: the Twist's sensors have no reference, and their readings mean nothing
    const liveVolts = (port: string): number | undefined => port === 'HIGH' ? input.highVoltage
        : (input.outputs as Record<string, LivePort | undefined>)[port]?.voltage;
    const sources: LabItem[] = (needs.sources ?? []).map(need => {
        const ports = portsOf(need, ['HIGH']);
        const port = ports.find(p => partDef(atPort(input.canvas, boardNode?.id, p)?.part ?? '')?.kind === 'source') ?? ports[0];
        const source = atPort(input.canvas, boardNode?.id, port);
        const expected = source?.values?.voltage;
        if (!source || partDef(source.part)?.kind !== 'source' || typeof expected !== 'number' || expected <= 0) {
            return { port, ok: false, sentence: `Connect a configured DC source to ${ports.join(' or ')}.` };
        }
        if (need.volts && (expected < need.volts[0] || expected > need.volts[1])) {
            return { port, ok: false, sentence: `${port} is set to ${number(expected)} V on the canvas; this procedure needs ${number(need.volts[0])} to ${number(need.volts[1])} V.` };
        }
        const live = liveVolts(port);
        if (typeof live !== 'number' || !Number.isFinite(live)) {
            return { port, ok: false, sentence: `${port} has no live voltage reading.` };
        }
        const reading = `${number(live)} V`;
        const error = Math.abs(live - expected) / expected;
        if (error <= 0.1) {
            return { port, ok: true, reading, sentence: `${number(live)} V measured, canvas ${number(expected)} V (within 10 %).` };
        }
        if (live <= Math.max(1, expected * 0.1)) {
            dead ||= port === 'HIGH';
            return { port, ok: false, reading, sentence: `${port} is ${number(live)} V; the canvas says ${number(expected)} V. Switch the supply on.` };
        }
        const direction = live < expected ? 'low' : 'high';
        return { port, ok: false, reading, sentence: `${port} is ${number(live)} V; the canvas says ${number(expected)} V `
            + `(${number(error * 100)} % ${direction}; it must be within 10 %).` };
    });

    // Loads: each load the procedure needs, on its port (a list: one of them), of its kind when it names one.
    const loads: LabItem[] = (needs.loads ?? []).flatMap(need => {
        const ports = portsOf(need, ['LOW1', 'LOW2']);
        const found: LabItem[] = [];
        for (const port of ports) {
            const node = atPort(input.canvas, boardNode?.id, port);
            const ohm = node?.values?.ohm;
            const rated = typeof node?.values?.watt === 'number' ? `, rated ${number(node.values.watt)} W` : '';
            if (need.kind && node?.part !== need.kind) {
                continue;
            }
            if (node && partDef(node.part)?.kind === 'load' && typeof ohm === 'number' && ohm > 0) {
                found.push({ port, ok: true, sentence: `${number(ohm)} Ω on ${port}${rated}.` });
            } else if (node?.part === 'electronic-load') {
                found.push({ port, ok: true, sentence: `Electronic load on ${port}.` });
            }
        }
        return found.length ? found : [{ port: ports.join(' or '), ok: false,
            sentence: need.kind ? `Set and connect a ${need.kind} on ${ports.join(' or ')}.` : `Set and connect a load on ${ports.join(' or ')}.` }];
    });

    // Safety: every output wired on the canvas measured inside its limits, and (W16, #118) no fault latched by Core.
    // The button opens the safety gallery (frames 58-60), where Clear is.
    const fault = readFault(input.safety);
    const loadedPorts = (['LOW1', 'LOW2'] as const).filter(port => !!boardNode && !!wireAt(input.canvas, boardNode.id, port));
    const safety: LabItem[] = loadedPorts.map(port => {
        const live = input.outputs[port];
        if (dead) {
            return { port, ok: false, sentence: `${port} cannot be read until HIGH is present.` };
        }
        if (!live || typeof live.voltage !== 'number') {
            return { port, ok: false, sentence: `${port} has no live voltage reading.` };
        }
        const unsafe: string[] = [];
        if (live.voltageMax === undefined || live.currentMax === undefined) {
            unsafe.push(`${port} has no operating limits`);
        }
        if (live.currentMax !== undefined && typeof live.current !== 'number') {
            unsafe.push(`${port} has no live current reading`);
        }
        if (live.voltageMax !== undefined && Math.abs(live.voltage) > live.voltageMax) {
            unsafe.push(`${port} is ${number(live.voltage)} V, above ${number(live.voltageMax)} V`);
        }
        if (live.current !== undefined && live.currentMax !== undefined && Math.abs(live.current) > live.currentMax) {
            unsafe.push(`${port} is ${number(live.current)} A, above ${number(live.currentMax)} A`);
        }
        const reading = `${number(live.voltage)} V`;
        if (unsafe.length) {
            return { port, ok: false, reading, sentence: `${unsafe.join('; ')}.` };
        }
        const limits = [live.voltageMax !== undefined ? `${number(live.voltageMax)} V` : '',
            live.currentMax !== undefined ? `${number(live.currentMax)} A` : ''].filter(Boolean).join(' / ');
        return { port, ok: true, reading, sentence: `${port} ${number(live.voltage)} V${limits ? `, inside ${limits}` : ''}.` };
    });

    // Instruments: what the procedure needs read by hand or by a driver; OwnStudio cannot see a meter without one.
    const instruments: LabItem[] = (needs.instruments ?? []).map(need => {
        const ports = portsOf(need, []);
        const kind = need.kind ?? 'instrument';
        const where = ports.length ? ` ${kind === 'ammeter' ? 'in series with' : 'across'} ${ports.join(' or ')}` : '';
        return { port: ports.join(' or ') || undefined, ok: true, sentence: `Your ${kind}${where}.` };
    });

    const procedure = input.procedure?.valid
        ? pass('procedure', 'Procedure', `${input.procedure.title} · ready.`)
        : fail('procedure', 'Procedure', 'Choose a valid procedure that runs on the board.');

    if (fault) {
        safety.unshift({ ok: false, sentence: faultSentence(fault) });
    }

    return [board, firmware, group('sources', 'Sources', sources), group('loads', 'Loads', loads),
        { ...group('safety', 'Safety', safety), ...(fault ? { alarm: true } : {}) }, group('instruments', 'Instruments', instruments), procedure];
}

/** A button's hover (ADR 0039): each item by port, the failing ones named first; nothing to check: "none needed". */
export function checkHover(check: LabCheck): string {
    if (!check.items.length) {
        return 'none needed';
    }
    const lines = check.items.map(item => item.port && !item.sentence.includes(item.port) ? `${item.port} · ${item.sentence}` : item.sentence);
    const failing = check.items.filter(item => !item.ok);
    if (check.items.length > 1 && failing.length) {
        lines.unshift(`Not ready: ${failing.map(item => item.port ?? check.label).join(', ')}.`);
    }
    if (check.action) {
        const label = CHECK_ACTIONS[check.action].label;
        lines.push(`Click: ${label}${label.endsWith('…') ? '' : '.'}`);
    } else if (check.id === 'safety' && !check.ok) {
        lines.push('Click: open Safety.');     // W16: the gallery, where a trip is cleared
    }
    return lines.join('\n');
}

/** The power dialog's short line: the live readings of the sources and the outputs ("HIGH 29.9 V, LOW1 −0.4 V"). */
export function readingsLine(checks: LabCheck[]): string {
    return checks.filter(check => check.id === 'sources' || check.id === 'safety')
        .flatMap(check => check.items).filter(item => item.port && item.reading)
        .map(item => `${item.port} ${item.reading!.replace('-', '−')}`).join(', ');
}

export function firstFailed(checks: LabCheck[]): LabCheck | undefined {
    return checks.find(check => !check.ok);
}
