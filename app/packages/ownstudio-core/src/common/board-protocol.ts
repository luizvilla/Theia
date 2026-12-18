// SPDX-License-Identifier: LGPL-2.1-only
// The board link between the OwnStudio frontend and backend. The backend
// forwards each call to the Python bridge (app/python/ownstudio_lab/bridge.py).

import { TestStates } from './test-states.js';
import { ProcedureInfo } from './procedure-protocol.js';
import type { InstrumentDriver } from './instruments.js';
import type { CalibrationPlan, SensorNode } from './calibration.js';
import type { SafetyClearAnswer, SafetyState } from './safety-fault.js';
import type { LoadState } from './load-gauge.js';

export const BOARD_SERVICE_PATH = '/services/ownstudio-board';
export const BoardService = Symbol('BoardService');

export interface BoardInfo {
    serial_number: string;
    product: string;
    ports: Record<string, string>;
    in_bootloader: boolean;
}

export interface BuildIdentity { rCommit: string; rDirty: boolean; rSourceHash: string; }

export interface LinkInfo {
    serial_number: string;
    product: string;
    port: string;
    build: BuildIdentity | null;
    device: Record<string, string> | null;
    /** W9 (Q296): each Sensors/<name>, read with the link, so after every upload; null when the firmware has none. */
    sensors?: Record<string, SensorNode> | null;
    /** W16 (#118): Core's Safety group, read with the link and at every status; null when the firmware has none. */
    safety?: SafetyState | null;
    /** T3 (ADR 0034): the firmware's Load group, read with the link and at every status; null when it has none. */
    load?: LoadState | null;
}

export interface BoardStatus { boards: BoardInfo[]; link: LinkInfo | null; }

export interface Manifest {
    image: string;
    sha256: string;
    build: { commit: string; dirty: boolean; source_hash: string };
    shield: string;
    shield_version: string;
}

export interface MissionIdentity {
    sources: { commit: string; dirty: boolean; source_hash: string } | null;
    prebuilt: Manifest | null;
}

/**
 * One tick of the reading loop (W1): every watched value that came back. A failed read is
 * left out, never repeated: `failed` counts them since the watch began. `missing` names the
 * watched values the firmware does not publish.
 */
export interface LiveSample {
    t: number;                          // seconds since 1970, on the computer's clock
    values: Record<string, unknown>;
    failed: number;
    missing?: string[];
}

/** W2: the live bar's CSV, written by the bridge from the reading loop's samples. */
export interface RecordingInfo { running: boolean; file?: string; rows?: number }
export interface RecordColumn { path: string; name: string }

export interface WatchCounts {
    running: boolean;
    paths: string[];
    reads?: number;
    failed?: number;
    late?: number;
    samples?: number;
    max_gap_s?: number;
}

/** W3 (frame 28): a classic example's serial data link, as the bridge reads it from the setup's main.cpp. */
/** A command of the example's code (a case of its communication task), and whether it switches the converter on:
 *  marked by OwnStudio's list, by the person (kept in the setup), or not yet. */
export interface SerialCommand {
    send: string; text: string; kind: 'power' | 'safe' | 'unmarked'; marked_by: 'list' | 'person' | null;
    /** W12: still OwnStudio's stub in main.cpp (it may be removed from the Lab). */
    stub?: boolean;
    /** W12 (Q308): kept in the setup but no longer in the code: shown struck through, never sent, never dropped silently. */
    gone?: boolean;
}
/** W12 (ADR 0037): what the code reading says of the serial link: the panels follow it, not their own parse. */
export interface SerialCode {
    commands: { char: string; text: string; stub: boolean }[];
    layouts: string[][];
    /** W13: a ScopeMimicry scope: its size (the progress bar's total), delay, channels, and the cases that retrieve or restart it. */
    scope?: { size?: number; delay?: number; channels: string[]; retrieve: string[]; restart: string[]; trigger?: { name: string; line: number } };
    /** W13: the control period in µs, the time between two samples of the scope. */
    periodUs?: number;
}

/** W13 (frames 41-42): a ScopeMimicry dump arriving over the serial console, as the bridge reads it. */
export type SerialCaptureEvent =
    | { stage: 'progress'; received: number; total?: number }
    | { stage: 'done'; path: string; channels: string[]; samples: number; final: number; trigger?: number; periodUs?: number }
    | { stage: 'failed'; reason: string }
    | { stage: 'cancelled' };
export interface SerialDescription {
    example: string | null;
    /** Whether OwnStudio's list holds the example (and so marks its commands beforehand). */
    listed: boolean;
    commands: SerialCommand[];
    /** The columns of each kind of line the example prints. */
    layouts: string[][];
    baud: number;
    serial_number?: string;
    port?: string;
}
/** A character sent, or what the person must confirm first (nothing was sent). */
export type SerialSendResult = { sent: string } | { ask: 'power' | 'mark' };

export interface BoardClient {
    onFlashLog(text: string): void;
    onValues(sample: LiveSample): void;
    /** W3: a line of the serial data link, as the example printed it. */
    onSerialText(text: string): void;
    /** W13: a scope dump arriving, received, or not readable. */
    onSerialCapture(event: SerialCaptureEvent): void;
}

export interface BoardService {
    setClient(client: BoardClient | undefined): void;
    /** Python executable that has ownstudio_lab installed, and OwnTech's mcumgr. */
    configure(python: string, mcumgr: string): Promise<void>;
    status(): Promise<BoardStatus>;
    connect(serialNumber: string): Promise<LinkInfo>;
    disconnect(): Promise<void>;
    get(path: string): Promise<unknown>;
    update(group: string, values: Record<string, unknown>): Promise<void>;
    /**
     * Read the groups holding `paths` every `periodS` seconds, one request per group, as
     * onValues samples. Kept while the link drops, the board is flashed or the bridge restarts;
     * an empty list stops it.
     */
    watch(paths: string[], periodS: number): Promise<WatchCounts>;
    /** W2: every sample from now on as a row of `file` (a file-system path), until stopRecording. */
    record(file: string, columns: RecordColumn[]): Promise<RecordingInfo>;
    stopRecording(): Promise<RecordingInfo>;
    /** missionPath and manifestPath are file-system paths. */
    identity(missionPath: string): Promise<MissionIdentity>;
    flash(manifestPath: string, serialNumber?: string): Promise<BoardInfo>;
    /** Where the mission's validation stands (ownstudio_lab.testing). Rejects without tests/catalogue.yaml. */
    tests(missionPath: string): Promise<TestStates>;
    /** Run a mission's design/<script>.py with --json (setups use SetupService.runDesignSheet). */
    design(missionPath: string, script: string, args: (string | number)[]): Promise<unknown>;
    /** The mission's procedures (tests/procedures/*.py), read without running them. */
    procedures(missionPath: string): Promise<ProcedureInfo[]>;
    /** W5: the Inspector's Test: what the instrument answers to *IDN? through its driver. */
    identifyInstrument(missionPath: string, part: string, driver: InstrumentDriver): Promise<{ identity: string }>;
    /** W3: the setup's serial data link, read from its main.cpp and OwnStudio's list. */
    serialDescribe(missionPath: string, code?: SerialCode): Promise<SerialDescription>;
    /** W3: open the board's console: its lines come as onSerialText, and as onValues samples under Serial/<column>. */
    serialOpen(missionPath: string, code?: SerialCode): Promise<SerialDescription>;
    /** W12: the code reading changed while the link is open (or not): the commands, the gate and the columns follow. */
    serialReload(missionPath: string, code: SerialCode): Promise<SerialDescription>;
    /** W12 (Q308): a mark whose command left the code, renamed to another command of the code (its mark and place kept). */
    serialRename(missionPath: string, from: string, to: string): Promise<SerialDescription>;
    /** W12: a mark whose command left the code, removed from the setup. */
    serialForget(missionPath: string, send: string): Promise<SerialDescription>;
    /** W3: send one of the code's commands; a power command only with `confirmed` 'power', every time; an unmarked one never. */
    serialSend(send: string, confirmed?: 'power'): Promise<SerialSendResult>;
    /** W3 round 3: the person's mark, kept in the setup (ownstudio/serial.yaml). */
    serialMark(missionPath: string, send: string, power: boolean): Promise<SerialDescription>;
    /** W3 round 3: the commands in the person's order, with their marks. */
    serialSave(missionPath: string, commands: SerialCommand[]): Promise<SerialDescription>;
    serialClose(): Promise<void>;
    /** W13: drops the scope dump being received (nothing is saved). */
    serialCancelCapture(): Promise<void>;
    /** W6 (frame 35): each sensor's needs and points from the canvas, and the board's Sensors group. */
    calibrationPlan(missionPath: string): Promise<CalibrationPlan>;
    /** W6 (frame 38): store a correction with the converter off; refused more than 25 % from the devicetree. */
    sensorStore(sensor: string, gain: number, offset: number): Promise<SensorNode>;
    /** W6 (frame 39): a failed check puts the old values back (or erases the stored one). */
    sensorRestore(sensor: string, previous: SensorNode): Promise<SensorNode>;
    /** W6: restart the board (a stored calibration is used from then on) and link again; its Sensors group. */
    boardRestart(): Promise<Record<string, SensorNode>>;
    /** W16 (frame 59): the PWM off, then Core's clearFault(); its answer and the Safety group read again. */
    safetyClear(): Promise<SafetyClearAnswer>;
    /** The installed board pack's board.yaml, or undefined if no pack has that name. */
    boardPack(name: string): Promise<{ path: string; text: string } | undefined>;
}

/** How the firmware on the linked board relates to the open mission. */
export type FirmwareState =
    | 'matches'      // the board runs the mission's current sources
    | 'prebuilt'     // it runs the mission's pre-built firmware, but the sources have changed since
    | 'differs'      // it runs other sources
    | 'unknown'      // it reports no build identity, or the mission has none
    | 'timing';      // T7: it still holds a TIMING image (a Timing check stopped before it put the firmware back)

/** T7: what a TIMING image reports as rSourceHash (ownstudio_lab.timing.timing_hash). */
export const TIMING_HASH_PREFIX = 'timing:';

export function firmwareState(build: BuildIdentity | null, mission: MissionIdentity | undefined): FirmwareState {
    if (build?.rSourceHash.startsWith(TIMING_HASH_PREFIX)) {
        return 'timing';
    }
    if (!build || build.rSourceHash === 'unknown' || !mission?.sources) {
        return 'unknown';
    }
    if (build.rSourceHash === mission.sources.source_hash) {
        return 'matches';
    }
    if (mission.prebuilt && build.rSourceHash === mission.prebuilt.build.source_hash) {
        return 'prebuilt';
    }
    return 'differs';
}

/** "TWIST_V1_4_2" -> "Twist 1.4.2"; anything unknown is a Spin board. */
export function boardName(product: string): string {
    const match = /^(TWIST|OWNVERTER)_V(\d+)_(\d+)_(\d+)$/.exec(product);
    if (match) {
        const name = match[1] === 'TWIST' ? 'Twist' : 'Ownverter';
        return `${name} ${match[2]}.${match[3]}.${match[4]}`;
    }
    return product === 'MCUBOOT' ? 'Spin board (bootloader)' : 'Spin board';
}

/**
 * F18: the board an upload goes to. Stricter than the link's choice: a setup
 * that chose a board never uploads to another one, even when that board is
 * the only one plugged in, since a build for one shield can drive another
 * shield's power stage wrongly.
 */
export type UploadTarget =
    | { kind: 'board'; serial: string }
    | { kind: 'choose' }
    | { kind: 'missing'; message: string };

export function uploadTarget(boards: BoardInfo[], chosen: string | undefined): UploadTarget {
    if (chosen) {
        return boards.some(b => b.serial_number === chosen)
            ? { kind: 'board', serial: chosen }
            : { kind: 'missing', message: `This setup's board (${chosen}) is not plugged in. Plug it in, or pick another with Board › Select board….` };
    }
    if (boards.length === 0) {
        return { kind: 'missing', message: 'No board is plugged in.' };
    }
    if (boards.length === 1) {
        return { kind: 'board', serial: boards[0].serial_number };
    }
    return { kind: 'choose' };
}
