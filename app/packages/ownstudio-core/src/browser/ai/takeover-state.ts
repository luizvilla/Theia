// SPDX-License-Identifier: LGPL-2.1-only
// K5 (#137, Q359–Q362, Q366–Q367, Q370–Q371, ADR 0031 amended, frames 69–72): the AI takeover, held by this window.
// K3 left the hook: an agent's flash and run come here, and only here do they reach the board. The person presses
// AI takeover (the Lab, only with the setting and a test sequence); the agent starts takeover grilling and proposes
// the objective (ownstudio-takeover); the person presses Start in the dialog; for 30 minutes the agent's build, flash
// and run are timeline dots with an AI mark and its reason; Stop, the time, a red checklist line or a bench change
// ends it, and a milestone closes it. The power token is issued here for each run and never leaves the window.
import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandService, DisposableCollection, Emitter, MessageService } from '@theia/core/lib/common';
import { ConfirmDialog, StatusBar, StatusBarAlignment } from '@theia/core/lib/browser';
import { PreferenceService } from '@theia/core/lib/common/preferences';
import { ContextKeyService } from '@theia/core/lib/browser/context-key-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { AgentToolAnswer } from '../../common/agent-tools.js';
import { SetupService } from '../../common/setup-protocol.js';
import { ProcedureInfo } from '../../common/procedure-protocol.js';
import {
    BENCH_SENTENCE, EndReason, TAKEOVER_CONTEXT_KEY, TAKEOVER_MINUTES, TAKEOVER_SETTING, TakeoverPlan, benchSignature, countdown, dialogRows,
    dialogTitle, endSentence, endedAnswer, milestoneName, redLine
} from '../../common/takeover.js';
import { BuildContribution } from '../build-contribution.js';
import { CanvasState } from '../canvas-state.js';
import { LabChecklistModel } from '../lab-checklist-model.js';
import { ProcedureModel, ProcedureRun } from '../procedure-model.js';
import { SequenceOpenHandler } from '../sequence/sequence-open.js';

export const TAKEOVER_STOP_COMMAND = { id: 'ownstudio.takeover.stop', label: 'Stop the AI takeover' };
const STATUS_ID = 'ownstudio.takeover';
const TICK_MS = 1000;

/** The agent the person hands the board to: its chat id and the name the dialog says. */
export interface TakeoverAgent { id: string; label: string }

export interface TakeoverRequest { sequence: ProcedureInfo; agent: TakeoverAgent }

@injectable()
export class TakeoverState {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(LabChecklistModel) protected readonly checklist: LabChecklistModel;
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(BuildContribution) protected readonly builds: BuildContribution;
    @inject(SequenceOpenHandler) protected readonly sequences: SequenceOpenHandler;
    @inject(StatusBar) protected readonly statusBar: StatusBar;
    @inject(PreferenceService) protected readonly preferences: PreferenceService;
    @inject(ContextKeyService) protected readonly contextKeys: ContextKeyService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(CommandService) protected readonly commands: CommandService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    active = false;
    /** The person pressed AI takeover; the agent has not proposed the objective yet (frame 69). */
    requested: TakeoverRequest | undefined;
    plan: TakeoverPlan | undefined;
    run = 0;
    ended: EndReason | undefined;
    protected sequence: ProcedureInfo | undefined;
    protected builds_ = 0;
    protected flashes = 0;
    protected startedMs = 0;
    protected deadlineMs = 0;
    protected bench = '';
    /** Q361: Firmware may be red from the agent's own code change or build until the board reports its build after
     * its flash: exempt from Start (the agent edits the code first), counted again once a flash is followed by ok. */
    protected firmwareExempt = true;
    protected flashedSinceBuild = false;
    /** An agent step (build, flash, run) is going on: the board is busy, the checklist is read after it. */
    protected stepping = false;
    protected boardRun: ProcedureRun | undefined;
    protected readonly toDispose = new DisposableCollection();
    protected settingWatched = false;

    /** The setting (off by default, ADR 0031): the Lab's AI takeover button and the menu item follow it. */
    get enabled(): boolean {
        this.watchSetting();
        return !!this.preferences.get<boolean>(TAKEOVER_SETTING, false);
    }

    protected watchSetting(): void {
        if (this.settingWatched) {
            return;
        }
        this.settingWatched = true;
        const key = this.contextKeys.createKey<boolean>(TAKEOVER_CONTEXT_KEY, !!this.preferences.get<boolean>(TAKEOVER_SETTING, false));
        this.preferences.onPreferenceChanged(change => {
            if (change.preferenceName === TAKEOVER_SETTING) {
                key.set(!!this.preferences.get<boolean>(TAKEOVER_SETTING, false));
                this.onDidChangeEmitter.fire();
            }
        });
    }

    /** The test sequences a takeover can run: the setup's own Blockly sequences. */
    get testSequences(): ProcedureInfo[] {
        return this.procedures.procedures.filter(p => p.path.startsWith('ownstudio/procedures/') && p.path.endsWith('.blockly'));
    }

    /** Frame 69: the person pressed AI takeover; the agent is asked to start takeover grilling. */
    ask(request: TakeoverRequest): void {
        if (this.active) {
            return;
        }
        this.requested = request;
        this.ended = undefined;
        this.onDidChangeEmitter.fire();
    }

    /** ownstudio-takeover "<objective>": the dialog of frame 70; Start hands the board over. */
    async propose(objective: string): Promise<AgentToolAnswer> {
        if (this.active) {
            return { ok: false, text: `The AI takeover is already running: ${countdown(this.deadlineMs - Date.now())}.`, code: 4 };
        }
        const request = this.requested;
        if (!request) {
            return { ok: false, text: 'Not now: the person has not pressed AI takeover in the Lab.', code: 4 };
        }
        const plan: TakeoverPlan = { sequence: request.sequence.path, title: request.sequence.title, objective, agent: request.agent.label };
        const ok = await new ConfirmDialog({
            title: dialogTitle(plan.agent), msg: this.dialogBody(plan), ok: 'Start', cancel: 'Cancel',
        }).open();
        if (!ok) {
            this.requested = undefined;
            this.onDidChangeEmitter.fire();
            return { ok: false, text: 'The person cancelled the AI takeover: nothing runs on the board. Ask what they would change.', code: 4 };
        }
        await this.start(plan, request.sequence);
        return {
            ok: true, text: `The AI takeover started: ${TAKEOVER_MINUTES} minutes on "${plan.title}". `
                + 'Change only src/; ownstudio-build, ownstudio-flash and ownstudio-run with --reason; ownstudio-takeover --end "<result>" at the end.',
        };
    }

    protected dialogBody(plan: TakeoverPlan): HTMLElement {
        const body = document.createElement('div');
        body.className = 'ownstudio-takeover-dialog';
        const rows = document.createElement('div');
        rows.className = 'ownstudio-takeover-rows';
        for (const row of dialogRows(plan)) {
            const label = document.createElement('span');
            label.textContent = row.label;
            const value = document.createElement('b');
            value.textContent = row.value;
            value.dataset.takeoverRow = row.label.toLowerCase();
            rows.append(label, value);
        }
        const warn = document.createElement('div');
        warn.className = 'ownstudio-takeover-bench';
        warn.textContent = BENCH_SENTENCE;
        body.append(rows, warn);
        return body;
    }

    protected async start(plan: TakeoverPlan, sequence: ProcedureInfo): Promise<void> {
        this.toDispose.dispose();
        this.active = true;
        this.plan = plan;
        this.sequence = sequence;
        this.requested = undefined;
        this.ended = undefined;
        this.run = 0;
        this.builds_ = 0;
        this.flashes = 0;
        this.firmwareExempt = true;
        this.flashedSinceBuild = false;
        this.startedMs = Date.now();
        this.deadlineMs = this.startedMs + TAKEOVER_MINUTES * 60_000;
        this.bench = benchSignature(this.canvas.model);
        const timer = setInterval(() => this.tick(), TICK_MS);
        this.toDispose.push({ dispose: () => clearInterval(timer) });
        this.toDispose.push(this.canvas.onDidChange(() => {
            if (this.active && benchSignature(this.canvas.model) !== this.bench) {
                void this.end({ kind: 'bench' });
            }
        }));
        this.toDispose.push(this.checklist.onDidChange(() => this.lookAtChecklist()));
        this.showStatus();
        this.onDidChangeEmitter.fire();
    }

    protected tick(): void {
        if (!this.active) {
            return;
        }
        if (Date.now() >= this.deadlineMs) {
            void this.end({ kind: 'time' });
            return;
        }
        this.showStatus();
    }

    /** Q361: a red line revokes, read between the agent's steps (a run holds the board; a build changes the firmware). */
    protected lookAtChecklist(): void {
        if (!this.active || this.stepping) {
            return;
        }
        const checks = this.checklist.checks(this.procedures.experimentProcedure);
        if (this.flashedSinceBuild && checks.find(c => c.id === 'firmware')?.ok) {
            this.firmwareExempt = false;    // the board runs the agent's build: Firmware counts again
        }
        const red = redLine(checks, this.firmwareExempt);
        if (red) {
            void this.end({ kind: 'red', label: red.label, sentence: red.sentence });
        }
    }

    /** Q362: the status bar in the takeover's colour: who has the board, the countdown and Stop, always there. */
    protected showStatus(): void {
        if (!this.active || !this.plan) {
            this.statusBar.removeElement(STATUS_ID);
            this.statusBar.removeElement(`${STATUS_ID}.stop`);
            return;
        }
        const left = countdown(this.deadlineMs - Date.now());
        this.statusBar.setElement(STATUS_ID, {
            text: `$(sparkle) AI takeover · ${this.plan.agent} · ${left}`, alignment: StatusBarAlignment.LEFT, priority: 10_000,
            className: 'ownstudio-takeover-status', tooltip: `${this.plan.title}: ${this.plan.objective}`,
        });
        this.statusBar.setElement(`${STATUS_ID}.stop`, {
            text: '$(debug-stop) Stop', alignment: StatusBarAlignment.LEFT, priority: 9_999,
            className: 'ownstudio-takeover-status ownstudio-takeover-stop', tooltip: 'Stop the AI takeover now', command: TAKEOVER_STOP_COMMAND.id,
        });
    }

    get secondsLeft(): number {
        return this.active ? Math.max(0, Math.ceil((this.deadlineMs - Date.now()) / 1000)) : 0;
    }

    /** The agent's build, flash or run during the takeover, marked on its dot with the agent's reason (Q360). */
    async perform(tool: 'build' | 'flash' | 'run', reason?: string): Promise<AgentToolAnswer> {
        if (!this.active) {
            return { ok: false, text: this.ended ? endedAnswer(this.ended) : 'Not now: no AI takeover is running.', code: 4 };
        }
        if (this.stepping) {
            return { ok: false, text: 'Another step of the takeover is still going on: wait for its answer.', code: 4 };
        }
        const folder = await this.folder();
        if (!folder) {
            return { ok: false, text: 'No setup is open in OwnStudio.', code: 3 };
        }
        this.stepping = true;
        try {
            await this.setups.takeoverMark(folder, reason?.trim() || `${tool} ${tool === 'run' ? this.run + 1 : ''}`.trim());
            switch (tool) {
                case 'build': {
                    const answer = await this.builds.buildForAgent();
                    if (answer.ok) {
                        this.builds_++;
                        this.firmwareExempt = true;
                        this.flashedSinceBuild = false;
                    }
                    return answer;
                }
                case 'flash': {
                    const answer = await this.builds.flashForAgent();
                    if (answer.ok) {
                        this.flashes++;     // Firmware stays exempt until the board reports the new build (lookAtChecklist)
                        this.flashedSinceBuild = true;
                    }
                    return answer;
                }
                case 'run':
                    return await this.runSequence();
            }
        } finally {
            await this.setups.takeoverMark(folder).catch(() => undefined);
            this.stepping = false;
            this.onDidChangeEmitter.fire();
            this.lookAtChecklist();
        }
    }

    protected async runSequence(): Promise<AgentToolAnswer> {
        const sequence = this.sequence;
        const root = (await this.workspace.roots)[0]?.resource;
        if (!sequence || !root) {
            return { ok: false, text: 'The takeover\'s sequence is gone.', code: 3 };
        }
        const busy = this.procedures.busySentence('board');
        if (busy) {
            return { ok: false, text: busy, code: 4 };
        }
        this.run++;
        this.onDidChangeEmitter.fire();
        const widget = await this.sequences.open(root.resolve(sequence.path));
        const notReady = await widget.ready();
        if (notReady) {
            this.run--;
            return { ok: false, text: notReady, code: 4 };
        }
        await widget.run('board', { takeover: true });
        const run = this.procedures.runOf(root.resolve(sequence.path).toString());
        if (!run || run.target !== 'board') {
            this.run--;
            return { ok: false, text: this.procedures.problem ?? 'The run did not start.', code: 4 };
        }
        this.boardRun = run;
        await new Promise<void>(resolve => {
            if (run.done) {
                resolve();
                return;
            }
            const listener = this.procedures.onDidChange(() => {
                if (run.done) {
                    listener.dispose();
                    resolve();
                }
            });
        });
        this.boardRun = undefined;
        const verdicts = run.records.map(r => `${r.verdict || 'recorded'} ${r.path}`).join('\n');
        const ok = run.done?.status === 0;
        return {
            ok, code: ok ? undefined : 1,
            text: `Run ${this.run} ${ok ? 'finished' : 'failed'}${run.fault ? ` (${run.fault})` : ''}.\n${verdicts}\nRead it with ownstudio-record --target board.`.trim(),
        };
    }

    /** ownstudio-takeover --end "<result>", Stop, the time, a red line or the bench: one milestone closes it (Q360). */
    async end(reason: EndReason): Promise<AgentToolAnswer> {
        if (!this.active) {
            return { ok: false, text: 'No AI takeover is running.', code: 4 };
        }
        this.active = false;
        this.ended = reason;
        this.toDispose.dispose();
        this.showStatus();
        this.onDidChangeEmitter.fire();
        const run = this.boardRun;
        if (run && !run.done) {
            await this.procedures.stop(run).catch(() => undefined);
        }
        const folder = await this.folder();
        const name = milestoneName(reason, { runs: this.run, builds: this.builds_, flashes: this.flashes, startedMs: this.startedMs, endedMs: Date.now() });
        if (folder) {
            await this.setups.takeoverMark(folder).catch(() => undefined);
            await this.setups.commitEvent(folder, 'milestone', `milestone: ${name}`).catch(error => console.error('takeover milestone', error));
        }
        if (reason.kind !== 'done') {
            this.messages.warn(`AI takeover ended: ${endSentence(reason)}.`);
        }
        this.onDidChangeEmitter.fire();
        return { ok: true, text: `${name}. The board is the person's again.` };
    }

    protected async folder(): Promise<string | undefined> {
        return (await this.workspace.roots)[0]?.resource.path.fsPath();
    }
}
