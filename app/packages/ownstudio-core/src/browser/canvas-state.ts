// SPDX-License-Identifier: LGPL-2.1-only
import { Event } from '@theia/core/lib/common';
import { Canvas, CanvasProbe } from '../common/canvas-model.js';
import { BoardDefinition } from '../common/setup-protocol.js';
import type { SetupReading } from '../common/setup-reading.js';

/** Cycle-free view of the canvas for services that are also used by its side panels. */
export const CanvasState = Symbol('CanvasState');
export interface CanvasState {
    readonly model: Canvas;
    readonly boardDefinition: BoardDefinition | undefined;
    /** V5: setup_routine() of main.cpp, as the canvas shows it (V9: the Lab's simulator button reads it too). */
    readonly setupReading: SetupReading | undefined;
    readonly onDidChange: Event<void>;
    /** W2: the live bar adds, removes and restyles probes as canvas edits (undo, file, timeline). */
    setProbes(probes: CanvasProbe[], summary: string): void;
    /** W2: a value of the live bar selected (on the bar or as its tag): the Inspector shows it (frame 33). */
    selectProbe(path: string): void;
}
