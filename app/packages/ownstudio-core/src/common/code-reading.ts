// SPDX-License-Identifier: LGPL-2.1-only
// W11 (ADR 0037, round 41): the code reading, what a setup's firmware declares, read from the last saved
// main.cpp (and data_objects.yaml) that could be read. Every panel shows the code through it: the canvas's
// board settings (V5), the serial link's columns and commands (W3), a ScopeMimicry scope (W13), the data
// objects. The backend reads (node/code-reader.ts); this file holds the shapes and their sentences.
import type { SetupReading } from './setup-reading.js';

export interface SerialCommandReading {
    /** The character sent (`case 'p':`). */
    char: string;
    /** Its sentence in the `h` menu ("power mode"), or "". */
    text: string;
    /** The line of its `case`. */
    line: number;
    /** W12: still the stub OwnStudio wrote (it may remove it); false once the person wrote in it. */
    stub: boolean;
}

export interface ScopeReading {
    /** The ScopeMimicry object's name (`scope`) and the line it is declared on. */
    name: string;
    line: number;
    /** Samples per channel, as declared (a number, or the constant's number followed one step). */
    size?: number;
    sizeText: string;
    /** Each `connectChannel` name, in order, with its line. */
    channels: { name: string; line: number }[];
    /** `set_delay`'s fraction before the trigger, when it is a number. */
    delay?: number;
    /** The trigger function `set_trigger(&f)` names, and the line it is defined on (0 if not found). */
    trigger?: { name: string; line: number };
    /** The functions whose body calls `<scope>.dump_datas()`: a case calling one of them retrieves a capture. */
    dumpFunctions: string[];
    /** The characters whose case calls a dump function (retrieve) or only `<scope>.start()` (restart). */
    retrieve: string[];
    restart: string[];
}

export interface CodeReading {
    /** Which files it was read from, for the panels' "read from main.cpp". */
    from: string[];
    /** False: main.cpp has no recognisable code at all (no file). */
    found: boolean;
    setup: SetupReading;
    serial: { layouts: string[][]; commands: SerialCommandReading[] };
    scope?: ScopeReading;
    /** `Group/name` of each data object in data_objects.yaml, in order; [] without the file. */
    dataObjects: string[];
}

/** One read of the files: a reading, or where the code stops reading. */
export type CodeRead =
    | { reads: true; reading: CodeReading }
    | { reads: false; line: number; file: string };

/** What a panel holds: the last reading that read, and whether the code reads now. */
export interface CodeState {
    reading?: CodeReading;
    /** Set while the saved code does not read: the panels keep `reading`, greyed. */
    error?: { line: number; file: string };
}

export function staleSentence(error: { line: number; file: string }): string {
    return `${error.file} has an error at line ${error.line}: showing the last version that read.`;
}

export function refusedWhileStale(error: { line: number; file: string }): string {
    return `Not written: ${error.file} has an error at line ${error.line}. Fix it, save, and try again.`;
}

export const SAVE_FIRST = 'Save main.cpp first: it has changes that are not saved, and OwnStudio writes only into the saved file.';
