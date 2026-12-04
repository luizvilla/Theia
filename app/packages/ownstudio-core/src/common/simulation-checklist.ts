// SPDX-License-Identifier: LGPL-2.1-only
// V10 (frame 22, Q275): the Lab's second list, the Simulation checklist, beside the Experiment checklist (lab-checklist.ts),
// and the fidelity chips the selected list puts on the board's inside view. Pure, like lab-checklist.ts: the browser
// model supplies the canvas, setup_routine()'s reading and whether control.cpp compiles.
import { Canvas, partDef, simulationMissing, wiredTo } from './canvas-model.js';
import type { ControlCheck } from './setup-protocol.js';
import type { SetupReading } from './setup-reading.js';
import { simulationRefusal } from './simulation-coverage.js';
import type { InsideBlockId } from './inside-model.js';

export type SimulationCheckId = 'circuit' | 'control' | 'settings' | 'coverage' | 'procedure';
export interface SimulationCheck { id: SimulationCheckId; label: string; ok: boolean; sentence: string }

/** The two lists of the Lab (Q275); the selected one sets the canvas tint and chips. Experiment at first. */
export type LabList = 'experiment' | 'simulation';

export interface SimulationChecklistInput {
    canvas: Canvas;
    /** setup_routine() of main.cpp; undefined while it is read. */
    reading?: SetupReading;
    /** The board's defaults, for what the code does not set. */
    defaults?: { frequencyHz: number; deadTimeNs: [number, number] };
    /** undefined while control.cpp is checked. */
    control?: ControlCheck;
    procedure?: { title: string; valid: boolean };
}

const number = (value: number, digits = 1): string => value.toFixed(digits).replace(/\.0$/, '');
const hz = (v: number): string => v >= 1e6 ? `${number(v / 1e6, 2)} MHz` : v >= 1e3 ? `${number(v / 1e3, 1)} kHz` : `${number(v)} Hz`;
const LOADS = ['LOW1', 'LOW2'] as const;

/** "30 V on HIGH, 10 Ω on LOW1 and LOW2" (one resistor on both legs) or "…, 10 Ω on LOW1, 33 Ω on LOW2". */
export function circuitSentence(canvas: Canvas): string {
    const source = wiredTo(canvas, 'HIGH');
    const volts = source?.values?.voltage;
    const parts: string[] = [typeof volts === 'number' ? `${number(volts)} V on HIGH` : 'a source on HIGH'];
    const loads = LOADS.map(port => ({ port, node: wiredTo(canvas, port) })).filter(l => l.node && partDef(l.node.part)?.kind === 'load');
    const ohm = (node: Canvas['nodes'][number]) => typeof node.values?.ohm === 'number' ? `${number(node.values.ohm as number)} Ω` : 'a load';
    if (loads.length === 2 && loads[0].node!.id === loads[1].node!.id) {
        parts.push(`${ohm(loads[0].node!)} on LOW1 and LOW2`);
    } else {
        parts.push(...loads.map(l => `${ohm(l.node!)} on ${l.port}`));
    }
    return parts.join(', ');
}

/** The legs with a load on the canvas, as the plant switches them (V8). */
export function loadedPorts(canvas: Canvas): ('LOW1' | 'LOW2')[] {
    return LOADS.filter(port => { const node = wiredTo(canvas, port); return !!node && partDef(node.part)?.kind === 'load'; });
}

/** What the simulator runs at: "200 kHz, 100 ns, 100 µs" (switching frequency, LEG1's dead time, control period). */
export function settingsSentence(reading: SetupReading, defaults?: SimulationChecklistInput['defaults']): string {
    const f = reading.frequency.value ?? defaults?.frequencyHz;
    const dead = reading.legs.LEG1.deadTime.value ?? defaults?.deadTimeNs;
    const deadText = dead ? (dead[0] === dead[1] ? `${number(dead[0])} ns` : `${number(dead[0])}/${number(dead[1])} ns`) : 'the board\'s dead time';
    return [f !== undefined ? hz(f) : 'the board\'s frequency', deadText, reading.period.value !== undefined ? `${number(reading.period.value)} µs` : 'no control period'].join(', ');
}

export function simulationChecklist(input: SimulationChecklistInput): SimulationCheck[] {
    const pass = (id: SimulationCheckId, label: string, sentence: string): SimulationCheck => ({ id, label, ok: true, sentence });
    const fail = (id: SimulationCheckId, label: string, sentence: string): SimulationCheck => ({ id, label, ok: false, sentence });
    const missing = simulationMissing(input.canvas);
    const circuit = missing ? fail('circuit', 'Circuit', missing) : pass('circuit', 'Circuit', circuitSentence(input.canvas));
    const c = input.control;
    const control = !c ? fail('control', 'Control code', 'checking that control.cpp compiles…')
        : c.ok ? pass('control', 'Control code', 'control.cpp compiles')
            : fail('control', 'Control code', c.line ? `${c.file}:${c.line}: ${c.message}` : `${c.message ?? 'control.cpp does not compile'}`);
    const refusal = input.reading && simulationRefusal(input.reading, loadedPorts(input.canvas));
    const settings = !input.reading ? fail('settings', 'Settings', 'reading setup_routine()…')
        : refusal?.kind === 'settings' ? fail('settings', 'Settings', refusal.sentence)
            : !input.reading.found ? fail('settings', 'Settings', 'main.cpp has no setup_routine(): its settings cannot be read.')
                : pass('settings', 'Settings', settingsSentence(input.reading, input.defaults));
    const coverage = refusal?.kind === 'coverage' ? fail('coverage', 'Coverage', refusal.sentence)
        : !input.reading ? fail('coverage', 'Coverage', 'reading setup_routine()…')
            : pass('coverage', 'Coverage', 'all the code uses is simulated');
    const procedure = input.procedure?.valid ? pass('procedure', 'Procedure', `${input.procedure.title} · ready`)
        : fail('procedure', 'Procedure', 'Choose a capture that runs on the simulator.');
    return [circuit, control, settings, coverage, procedure];
}

/** Green: as on the board. Yellow: simplified. Grey, hatched: not simulated (frame 22). */
export type Fidelity = 'same' | 'simplified' | 'not';
export interface FidelityChip { text: string; fidelity: Fidelity; rows: [string, string][] }
export const FIDELITY_WORD: Record<Fidelity, string> = { same: 'as on the board', simplified: 'simplified', not: 'not simulated' };

/**
 * The chip each block of the board's inside view carries while the Simulation checklist is selected, and the
 * Inspector's rows for it: how the simulator models that block.
 */
export function fidelityChips(canvas: Canvas, reading: SetupReading | undefined, defaults?: SimulationChecklistInput['defaults']):
    Record<InsideBlockId, FidelityChip> {
    const loaded = loadedPorts(canvas);
    const legs = loaded.length === 2 ? 'both legs' : loaded.length === 1 ? (loaded[0] === 'LOW1' ? 'LEG1' : 'LEG2') : 'no load';
    const period = reading?.period.value !== undefined ? `${number(reading.period.value)} µs` : 'each control period';
    const pwm = reading ? settingsSentence(reading, defaults).split(', ').slice(0, 2).join(', dead time ') : 'the board\'s';
    const chip = (text: string, fidelity: Fidelity, rows: [string, string][]): FidelityChip =>
        ({ text, fidelity, rows: [['In simulation', FIDELITY_WORD[fidelity]], ...rows] });
    return {
        power: chip(legs, 'same', [['Legs switched', loaded.length ? loaded.map(p => p === 'LOW1' ? 'LEG1' : 'LEG2').join(', ') : 'none: no load'],
            ['Modelled', 'switches, L, C, the electrolytic and its ESR'], ['Not simulated', 'switching losses, ringing']]),
        measurement: chip('ideal', 'simplified', [['V_LOW1, I_LOW1, V_HIGH', `ideal, ${period}`], ['Not simulated', 'gain, offset, 12 bits']]),
        feeder: chip('not simulated', 'not', [['Why', 'the auxiliary supply does not change the converter\'s waveforms']]),
        driver: chip('simplified', 'simplified', [['PWM', `${pwm}, as setup_routine() sets`], ['Not simulated', 'gate delays, the ADC trigger']]),
        controller: chip('control.cpp', 'same', [['Code', 'src/control.cpp, compiled for this computer'], ['Runs every', period]]),
    };
}

export const FIDELITY_COLOUR: Record<Fidelity, string> = { same: '#5cc489', simplified: '#f0dc55', not: '#8ea29c' };
