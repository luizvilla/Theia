// SPDX-License-Identifier: LGPL-2.1-only
// Running a mission procedure (python -m ownstudio_lab.procedure --json) from the
// app: the backend spawns the runner and relays its JSON-lines events.
import type { CalibrationEvent } from './calibration.js';

export const PROCEDURE_SERVICE_PATH = '/services/ownstudio-procedure';
export const ProcedureService = Symbol('ProcedureService');

/**
 * W15, ADR 0039: what an experiment needs, from its PROCEDURE["needs"]; the Lab's checklist puts each need in its
 * button (Sources, Loads, Instruments). A port given as a list means one of them.
 */
export interface ProcedureNeed {
    port?: string | string[];
    /** a load's kind (resistor) or an instrument's (voltmeter, ammeter, oscilloscope) */
    kind?: string;
    /** a source's voltage range on the canvas, [min, max] */
    volts?: [number, number];
}
export interface ProcedureNeeds {
    sources?: ProcedureNeed[];
    loads?: ProcedureNeed[];
    instruments?: ProcedureNeed[];
}

export interface ProcedureInfo {
    path: string;            // relative to the mission
    title: string;
    targets: string[];
    tests: string[];
    level: string;
    power_on: boolean;
    /** W15, ADR 0039: what it needs; none written, the capture's (lab-checklist.ts CAPTURE_NEEDS). */
    needs?: ProcedureNeeds;
    doc: string;
    problem?: string;
    /** W4: a sequence in blocks (ownstudio/procedures/*.blockly), run from its own tab. */
    sequence?: boolean;
    /** Board-supplied default capture, shown as a form in the Lab. */
    capture?: {
        channels: { label: string; object: string; unit: string }[];
        reference: { group: string; name: string; from: number; to: number; unit: string };
        duration_s: number;
        pretrigger_s: number;
        sample_period_s: number;
    };
}

/** F4 (Q175): a simulator run's progress: a stage, or simulated time over the total expected. */
export interface ProcedureProgress {
    stage?: string;
    fraction?: number | null;
    simulated_s?: number;
    total_s?: number;
    elapsed_s?: number;
    left_s?: number | null;
}

export type ProcedureEvent =
    | { event: 'log'; text: string }
    | { event: 'ask'; id: number; kind: 'number' | 'confirm'; question: string }
    | { event: 'record'; path: string; verdict: 'PASS' | 'FAIL' | 'BLOCKED' | 'RECORDED' }
    | ({ event: 'progress' } & ProcedureProgress)
    /** W4 (frame 34): a sequence's block starts (its line in the generated procedure), */
    | { event: 'step'; line: number }
    /** what the live bar reads through the run's link, */
    | { event: 'values'; t: number; values: Record<string, unknown>; failed: number; missing?: string[] }
    /** and the values its Monitor blocks watch. */
    | { event: 'monitor'; objects: string[] }
    /** W6: the calibration's progress, its correction and its witness point (calibration.py). */
    | ({ event: 'calibration' } & CalibrationEvent)
    /** W16 (frame 60): Core latched a fault during the run, in its own words (Safety/rFault). */
    | { event: 'fault'; text: string }
    | { event: 'done'; status: number; error?: string };

export interface ProcedureStart {
    python: string;          // empty: OWNSTUDIO_PYTHON, then python3
    mission: string;         // file-system path
    procedure: string;       // relative to the mission
    target: 'simulator' | 'board';
    board?: string;
    /** Filed board-record folder: rerun only its simulator phase and link the records. */
    fromRecord?: string;
    /** One-use capability returned by issuePowerToken after the confirmation dialog. */
    powerToken?: string;
    /** W4: data objects a sequence reads during its waits (the live bar's values). */
    watch?: string[];
    /** W6: passed to the procedure as ctx.options (--option name=value): the sensor, the phase. */
    options?: Record<string, string | number>;
}

export interface ProcedureClient {
    onProcedureEvent(runId: number, event: ProcedureEvent): void;
}

export interface ProcedureService {
    setClient(client: ProcedureClient | undefined): void;
    issuePowerToken(): Promise<string>;
    start(options: ProcedureStart): Promise<number>;
    /** Answer a question; null cancels the procedure. */
    answer(runId: number, id: number, answer: number | boolean | null): Promise<void>;
    /** W8 (Q295): something changed in the setup during the run; the run's record lists it. */
    note(runId: number, text: string): Promise<void>;
    stop(runId: number): Promise<void>;
}

/**
 * Status of the runner process: 0 no record failed, 1 a record failed, 2 it could not run.
 * #119: a run whose records are all information only (RECORDED) judged nothing, so it did not pass: it recorded.
 */
export function statusText(status: number, verdicts: string[] = []): string {
    if (status === 0 && verdicts.length && verdicts.every(v => v === 'RECORDED')) {
        return 'recorded';
    }
    return status === 0 ? 'passed' : status === 1 ? 'a criterion failed' : 'could not run';
}

/** The class a run's status is shown with: green when it passed, muted when it only recorded, red otherwise. */
export function statusClass(status: number, verdicts: string[] = []): string {
    const text = statusText(status, verdicts);
    return text === 'passed' ? 'os-test-pass' : text === 'recorded' ? 'ownstudio-muted' : 'os-test-fail';
}
