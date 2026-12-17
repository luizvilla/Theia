// SPDX-License-Identifier: LGPL-2.1-only
// The Timing check (slice 5, ADR 0034) between the frontend and `python -m ownstudio_lab.timing`.

export const TIMING_SERVICE_PATH = '/services/ownstudio-timing';
export const TimingService = Symbol('TimingService');

export type TimingStep = 'build' | 'flash' | 'walk' | 'read' | 'restore';
export const TIMING_STEPS: TimingStep[] = ['build', 'flash', 'walk', 'read', 'restore'];

export type TimingEvent =
    | { event: 'step'; step: TimingStep; state: 'running' | 'done' | 'failed'; text: string }
    | { event: 'walk'; state: string; index: number; count: number }
    | { event: 'log'; text: string }
    | { event: 'record'; path: string; verdict: 'PASS' | 'FAIL'; headline: string; dot?: string | null }
    | { event: 'done'; status: number; error?: string };

/** One segment of a state's bar, as the record files it (ADR 0034's order and colours). */
export interface TimingSegment {
    name: string;
    group: 'task_api' | 'sensors' | 'user' | 'pwm' | 'rest';
    mean_us: number;
    worst_us: number | null;
    colour: string;
}

export interface TimingCriterion { id: string; verdict: 'PASS' | 'FAIL' | 'INFO'; text: string }

export interface TimingStateReport {
    periods: number;
    lost: number;
    gap_max_us: number;
    total: { mean_us: number; worst_us: number };
    sections: Array<{ name: string; group: string; mean_us: number; worst_us: number; count: number }>;
}

/** A Timing check's record (`ownstudio/reports/timing/<date>_<commit>/timing.json`). */
export interface TimingRecord {
    path: string;
    verdict: 'PASS' | 'FAIL';
    headline: string;
    date: string;
    duration_s: number;
    period_us: number | null;
    budget_us: number | null;
    states: string[];
    criteria: TimingCriterion[];
    segments: Record<string, TimingSegment[]>;
    report: { layout: number; period_us?: number; cpu_mhz?: number; probe_cost_us?: number; states: Record<string, TimingStateReport> };
    identity: { commit?: string; dirty?: boolean; source_hash?: string };
    board: { serial_number?: string; product?: string };
    previous: string | null;
    sections_in_code: Array<{ name: string; file: string; line: number }>;
}

export interface TimingClient {
    onTimingEvent(event: TimingEvent): void;
}

export interface TimingService {
    /** Starts a check of the setup in `folder`; its events come to the client. */
    run(folder: string, python?: string, board?: string): Promise<void>;
    /** T7: puts the user's firmware back on a board left with the TIMING image; events as run's (the restore step, done). */
    restore(folder: string, python?: string, board?: string): Promise<void>;
    stop(): Promise<void>;
    /** The newest record, or null. */
    latest(folder: string, python?: string): Promise<TimingRecord | null>;
    /** Every record, newest first (path, verdict, headline, date, identity). */
    list(folder: string, python?: string): Promise<Array<Pick<TimingRecord, 'path' | 'verdict' | 'headline' | 'date' | 'identity'>>>;
    /** One record by its folder. */
    load(recordPath: string): Promise<TimingRecord>;
}
