// SPDX-License-Identifier: LGPL-2.1-only
// W13 (ADR 0037, frames 41-42, 44 A): the serial link's last ScopeMimicry capture, shared by the serial tab and the
// live bar's capture tile. Its own module, importing no widget, so the live bar does not import the serial tab.
import { Emitter } from '@theia/core/lib/common/event';
import { injectable } from '@theia/core/shared/inversify';
import { Waveform } from '../common/waveform.js';

export interface SerialCapture { waveform: Waveform; path: string; channels: string[]; trigger?: number; periodUs?: number; at: number; }

/** Sends the scope's Retrieve case: opens the serial tab if it is closed, and retrieves there. */
export const RETRIEVE_CAPTURE_COMMAND = { id: 'ownstudio.serial.retrieveCapture', category: 'OwnStudio', label: 'Retrieve the Capture' };
/** Opens the serial tab on its capture (the capture view, frame 42). */
export const SHOW_CAPTURE_COMMAND = { id: 'ownstudio.serial.showCapture', category: 'OwnStudio', label: 'Show the Last Capture' };

@injectable()
export class SerialCaptureState {
    /** The last capture of this setup's scope. */
    last: SerialCapture | undefined;
    /** Values received so far while a dump arrives. */
    receiving: { received: number; total?: number } | undefined;
    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    captured(capture: SerialCapture): void {
        this.last = capture;
        this.receiving = undefined;
        this.onDidChangeEmitter.fire();
    }

    progress(receiving: SerialCaptureState['receiving']): void {
        this.receiving = receiving;
        this.onDidChangeEmitter.fire();
    }

    /** W14: channels renamed in the code: the last capture shows them by their new names (its file keeps the old). */
    renameChannels(renames: { from: string; to: string }[]): boolean {
        const last = this.last;
        if (!last || !renames.some(r => last.channels.includes(r.from))) {
            return false;
        }
        const name = (n: string) => renames.find(r => r.from === n)?.to ?? n;
        const series = last.waveform.series?.map(s => ({ ...s, name: name(s.name) }));
        this.last = { ...last, channels: last.channels.map(name), waveform: { ...last.waveform, ...(series ? { series } : {}) } };
        this.onDidChangeEmitter.fire();
        return true;
    }

    /** Another setup: its captures are not this one's. */
    clear(): void {
        this.last = undefined;
        this.receiving = undefined;
        this.onDidChangeEmitter.fire();
    }
}
