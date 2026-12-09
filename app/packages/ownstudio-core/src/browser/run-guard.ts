// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W8 (#94, Q295): nothing disturbs a running board.
//
// - Upload (and Build and upload, and a mission's flash) during a board run asks: "Keep running"
//   (Enter, Escape) or "Stop the run, then upload". Uploading restarts the board into its
//   bootloader, so the run would stop abruptly and its record stay unfinished.
// - One run at a time on the board (ProcedureModel); a simulation and a build may run beside it.
// - Canvas, code and timeline edits stay allowed during a run, and each is noted in the run's
//   record: every new dot of the timeline while the run lasts is sent to the runner.
// - Closing OwnStudio during a board run asks, "Stop the run and close" being the default.
// The AI tab's agents never reach the board: their sandbox has no serial device (ADR 0031).
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ConfirmDialog, FrontendApplicationContribution, OnWillStopAction } from '@theia/core/lib/browser';
import { ProcedureModel, ProcedureRun } from './procedure-model.js';
import { TimelineModel } from './timeline-model.js';
import { ChoiceDialog } from './choice-dialog.js';

/** Timeline events that change the setup (setups.py's EVENTS): builds, runs and milestones are not edits. */
const EDITS = new Set(['canvas', 'code', 'design', 'restore']);

@injectable()
export class RunGuard implements FrontendApplicationContribution {
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(TimelineModel) protected readonly timeline: TimelineModel;

    protected watched: ProcedureRun | undefined;
    protected seen = new Set<string>();

    @postConstruct()
    protected init(): void {
        this.procedures.onDidChange(() => this.follow());
        this.timeline.onDidChange(() => void this.noteEdits());
    }

    /** Upload during a board run: true when it may go on (no run, or the run stopped cleanly first). */
    async allowUpload(action = 'Upload'): Promise<boolean> {
        const run = this.procedures.boardRun;
        if (!run) {
            return true;
        }
        const verb = action.toLowerCase();
        const answer = await new ChoiceDialog({
            title: `${action} during a run?`,
            msg: `"${run.info.title}" is running on the board. To ${verb}, the board restarts into its bootloader: the run would `
                + `stop abruptly and its record stay unfinished. Keep it running, or stop it first (the converter switched off, `
                + `the record closed), then ${verb}.`,
            safe: 'Keep running',
            action: `Stop the run, then ${verb}`,
        }).ask();
        if (answer !== 'action') {
            return false;
        }
        await this.procedures.stopBoardRun();
        return true;
    }

    /** Closing OwnStudio during a board run: stop it cleanly and close (Enter), or keep running (Escape). */
    onWillStop(): OnWillStopAction<unknown> | undefined {
        const run = this.procedures.boardRun;
        if (!run) {
            return undefined;
        }
        return {
            reason: `"${run.info.title}" is running on the board`,
            priority: 10,
            action: async () => {
                const close = await new ConfirmDialog({
                    title: 'Close OwnStudio during a run?',
                    msg: `"${run.info.title}" is running on the board. Closing stops it first: the converter switched off, `
                        + 'the record closed.',
                    ok: 'Stop the run and close',
                    cancel: 'Keep running',
                }).open();
                if (!close) {
                    return false;
                }
                await this.procedures.stopBoardRun();
                return true;
            },
        };
    }

    /** A new board run: the dots already on the timeline are not its edits. */
    protected follow(): void {
        const run = this.procedures.boardRun;
        if (run && run !== this.watched) {
            this.watched = run;
            this.seen = new Set((this.timeline.strip?.dots ?? []).map(d => d.commit));
        } else if (!run) {
            this.watched = undefined;
        }
    }

    /** Each dot the timeline gains during a board run is an edit, noted in the run's record. */
    protected async noteEdits(): Promise<void> {
        const run = this.watched;
        if (!run || run.done) {
            return;
        }
        for (const dot of this.timeline.strip?.dots ?? []) {
            if (this.seen.has(dot.commit)) {
                continue;
            }
            this.seen.add(dot.commit);
            if (EDITS.has(dot.event)) {
                const at = new Date(dot.date);
                const time = Number.isNaN(at.getTime()) ? '' : `${at.toLocaleTimeString([], { hour12: false })} `;
                const summary = dot.summary.startsWith(`${dot.event}:`) ? dot.summary : `${dot.event}: ${dot.summary}`;
                await this.procedures.note(run, `${time}${summary}`);
            }
        }
    }
}
