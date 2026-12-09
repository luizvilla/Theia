// SPDX-License-Identifier: LGPL-2.1-only
// W14 (#103, ADR 0037, frame 43): one notice per save when the code's names changed. When a save removes names and adds
// as many, the notice asks whether they were renamed; Rename everywhere moves them in every OwnStudio file at once (the
// live bar's and the canvas's probes, the sequences); No leaves the old names struck through. Nothing renames itself.
import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common';
import { CodeReading } from '../common/code-reading.js';
import { Rename, nameChanges, renameProbes, renameQuestion, renamedPath } from '../common/names.js';
import { SetupService } from '../common/setup-protocol.js';
import { CanvasState } from './canvas-state.js';
import { CodeReadingModel } from './code-reading-model.js';
import { MissionService } from './mission-service.js';
import { SerialCaptureState } from './serial-capture.js';

export const RENAME_EVERYWHERE = 'Rename everywhere';

@injectable()
export class NameCheck implements FrontendApplicationContribution {
    @inject(CodeReadingModel) protected readonly code: CodeReadingModel;
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(SerialCaptureState) protected readonly captures: SerialCaptureState;

    /** The reading the last notice compared against, and the setup it belongs to. */
    protected last: { folder: string; reading: CodeReading } | undefined;

    onStart(): void {
        this.code.onDidChange(() => void this.check());
        void this.code.ready.then(() => this.remember());
    }

    protected remember(): void {
        const folder = this.missions.root?.path.fsPath();
        const reading = this.code.reading;
        this.last = folder && reading ? { folder, reading } : undefined;
    }

    protected async check(): Promise<void> {
        const folder = this.missions.root?.path.fsPath();
        const reading = this.code.reading;
        const previous = this.last;
        if (!folder || !reading || reading === previous?.reading) {
            return;               // the code does not read (the last reading stays) or nothing new
        }
        this.remember();
        if (!previous || previous.folder !== folder) {
            return;               // another setup: nothing was renamed
        }
        const renames = nameChanges(previous.reading, reading).renames;
        if (renames.length) {
            await this.ask(folder, renames);
        }
    }

    protected async ask(folder: string, renames: Rename[]): Promise<void> {
        const paths = renames.map(renamedPath).filter((p): p is { from: string; to: string } => !!p);
        const probes = (this.canvas.model.probes ?? []).filter(p => paths.some(r => r.from === p.object)).length;
        const sequences = paths.length ? await this.setups.renameInSequences(folder, paths, true).catch(() => []) : [];
        const channels = renames.filter(r => r.kind === 'channel' && this.captures.last?.channels.includes(r.from)).length;
        const where = [
            probes ? `the live bar (${probes} ${probes === 1 ? 'value' : 'values'})` : '',
            sequences.length ? `${sequences.length} ${sequences.length === 1 ? 'sequence' : 'sequences'} (${sequences.map(s => s.split('/').pop()!.replace(/\.blockly$/, '')).join(', ')})` : '',
            channels ? 'the last capture\'s channels' : '',
        ].filter(Boolean);
        const change = where.length ? `Rename changes: ${where.join(', ')}.` : 'Nothing of this setup uses the old names yet.';
        const answer = await this.messages.info(`${renameQuestion(renames)} ${change} Old record files keep their names.`, RENAME_EVERYWHERE, 'No');
        if (answer === RENAME_EVERYWHERE) {
            await this.renameEverywhere(folder, renames, paths);
        }
    }

    protected async renameEverywhere(folder: string, renames: Rename[], paths: { from: string; to: string }[]): Promise<void> {
        const summary = `Renamed ${renames.map(r => `${r.from} → ${r.to}`).join(', ')}`;
        this.captures.renameChannels(renames.filter(r => r.kind === 'channel'));
        const sequences = paths.length ? await this.setups.renameInSequences(folder, paths) : [];
        const probes = this.canvas.model.probes ?? [];
        const moved = renameProbes(probes, paths);
        if (moved.some((p, i) => p !== probes[i])) {
            this.canvas.setProbes(moved, summary);         // its canvas dot carries the sequences too
        } else if (sequences.length) {
            await this.setups.commitEvent(folder, 'save', summary);
        }
    }
}
