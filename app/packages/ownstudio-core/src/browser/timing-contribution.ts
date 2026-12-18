// SPDX-License-Identifier: LGPL-2.1-only
// T4 (frame T-3): the Timing check's button, menu line, dialog and progress; the Timing tab opens on its record.
import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, CommandService, MessageService } from '@theia/core/lib/common';
import {
    ApplicationShell, FrontendApplicationContribution, QuickInputService, StatusBar, StatusBarAlignment, Widget, WidgetManager
} from '@theia/core/lib/browser';
import { AbstractDialog } from '@theia/core/lib/browser/dialogs';
import { TabBarToolbarContribution, TabBarToolbarRegistry } from '@theia/core/lib/browser/shell/tab-bar-toolbar';
import { TIMING_STEPS } from '../common/timing-protocol.js';
import { STEP_WORDS, TIMING_NOTE, agentReport, timingRefusal } from '../common/timing-view.js';
import { AgentToolAnswer } from '../common/agent-tools.js';
import { TimingModel } from './timing-model.js';
import { TIMING_CHECK_COMMAND, TIMING_COMPARE_COMMAND, TIMING_RESTORE_COMMAND, TIMING_WIDGET_ID, TimingWidget } from './timing-widget.js';
import { BoardModel } from './board-model.js';

/** Says what the check does before anything happens, then shows each step as it goes (frame T-3). */
export class TimingDialog extends AbstractDialog<void> {
    protected readonly list = document.createElement('div');
    protected readonly bar = document.createElement('div');
    protected readonly note = document.createElement('div');
    protected readonly start: HTMLButtonElement;
    protected readonly stopButton: HTMLButtonElement;
    protected readonly listener: { dispose(): void };

    constructor(protected readonly model: TimingModel) {
        super({ title: 'Timing check' });
        this.node.classList.add('ownstudio-timing-dialog');
        this.list.className = 'ownstudio-timing-steps';
        this.bar.className = 'ownstudio-timing-progress';
        this.bar.appendChild(document.createElement('i'));
        this.note.className = 'ownstudio-timing-note';
        this.contentNode.append(this.list, this.bar, this.note);
        this.stopButton = this.createButton('Stop');
        this.stopButton.classList.add('secondary');
        this.stopButton.dataset.timingStop = 'true';
        this.controlPanel.appendChild(this.stopButton);
        this.addAction(this.stopButton, () => {
            if (this.model.running) { void this.model.stop(); } else { this.close(); }
        }, 'click');
        this.start = this.appendAcceptButton('Start');
        this.start.dataset.timingStart = 'true';
        this.listener = this.model.onDidChange(() => this.draw());
        this.draw();
    }

    get value(): void { return undefined; }

    protected override async accept(): Promise<void> {
        if (!this.model.running) {
            void this.model.run();
        }
    }

    override close(): void {
        this.listener.dispose();
        super.close();
    }

    protected draw(): void {
        const m = this.model;
        const begun = m.running || TIMING_STEPS.some(s => m.steps[s].state !== 'waiting');
        this.list.replaceChildren(...TIMING_STEPS.map(step => {
            const row = document.createElement('div');
            const state = m.steps[step].state;
            row.className = `ownstudio-timing-stepline ownstudio-timing-step-${state}`;
            row.dataset.timingStepline = step;
            row.dataset.state = state;
            const dot = document.createElement('span');
            dot.className = 'ownstudio-timing-dot';
            const words = document.createElement('span');
            const b = document.createElement('b');
            b.textContent = STEP_WORDS[step].title;
            let text = STEP_WORDS[step].text;
            if (step === 'walk' && m.walking) {
                text = `state ${m.walking.state} ${m.walking.index + 1}/${m.walking.count}`;
            } else if (state === 'failed' || (state === 'done' && m.steps[step].text)) {
                text = m.steps[step].text;
            }
            words.append(b, ` ${text}`);
            row.title = STEP_WORDS[step].hover;
            row.append(dot, words);
            return row;
        }));
        const done = TIMING_STEPS.filter(s => m.steps[s].state === 'done').length;
        (this.bar.firstChild as HTMLElement).style.width = `${Math.round(done / TIMING_STEPS.length * 100)}%`;
        this.bar.style.display = begun ? '' : 'none';
        this.note.textContent = m.error ? m.error : begun ? (m.running ? 'About 2 min in all' : 'Done.') : TIMING_NOTE.text;
        this.note.title = m.error || begun ? '' : TIMING_NOTE.hover;
        this.note.dataset.timingError = m.error ? 'true' : '';
        this.start.style.display = begun ? 'none' : '';
        this.stopButton.textContent = m.running ? 'Stop' : begun ? 'Close' : 'Cancel';
    }
}

@injectable()
export class TimingContribution implements CommandContribution, TabBarToolbarContribution, FrontendApplicationContribution {
    @inject(TimingModel) protected readonly model: TimingModel;
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(StatusBar) protected readonly statusBar: StatusBar;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(CommandService) protected readonly commands: CommandService;
    @inject(QuickInputService) protected readonly quick: QuickInputService;

    protected dialog: TimingDialog | undefined;
    protected lastWasRestore = false;
    protected offering = false;

    /** T8 (frame T-9): an agent's ownstudio-timing: the person's own check, in this window, the dialog showing its steps;
     *  the answer is the verdict lines, the step from the run before and the report. No power: the TIMING image inhibits PWM. */
    async checkForAgent(): Promise<AgentToolAnswer> {
        if (this.model.running) {
            return { ok: false, text: 'A Timing check is already running in OwnStudio: wait for it, then read it with ownstudio-timing again.', code: 1 };
        }
        if (!this.board.link) {
            return { ok: false, text: 'No board is linked in OwnStudio: ask the person to plug in the Twist (no power is needed).', code: 1 };
        }
        const refusal = timingRefusal(this.board.firmware, true);
        if (refusal) {
            return { ok: false, text: `Not now: ${refusal} Ask the person to do it.`, code: 1 };
        }
        const finished = new Promise<{ record?: string; error?: string }>(resolve => {
            const listener = this.model.onDidFinish(event => { listener.dispose(); resolve(event); });
        });
        this.openDialog();
        void this.model.run();
        const { record, error } = await finished;
        const folder = await this.model.folder();
        if (!record || !this.model.record || !folder) {
            return { ok: false, text: `The Timing check did not finish: ${error ?? 'no record'}`, code: 1 };
        }
        return { ok: true, text: agentReport(this.model.record, this.model.compared, folder) + (error ? `\nWarning: ${error}` : '') };
    }

    /** T7: the TIMING image is still on the board: power runs are blocked until the user's firmware is back. */
    protected async offerRestore(): Promise<void> {
        if (this.offering) {
            return;
        }
        this.offering = true;
        try {
            const answer = await this.messages.warn('The board holds the TIMING image: a Timing check stopped before it put your firmware back. '
                + 'Power runs are blocked until it is back.', TIMING_RESTORE_COMMAND.label, 'Later');
            if (answer === TIMING_RESTORE_COMMAND.label && this.board.firmware === 'timing') {
                await this.commands.executeCommand(TIMING_RESTORE_COMMAND.id);
            }
        } finally {
            this.offering = false;
        }
    }

    onStart(): void {
        this.model.onDidChange(() => this.status());
        // T7 (frame T-8): a board that still holds the TIMING image, on its next connection: offer to put the firmware back.
        let held = false;
        this.board.onDidChange(() => {
            const now = !!this.board.link && this.board.firmware === 'timing';
            if (now && !held && !this.model.running) {
                void this.offerRestore();
            }
            held = now;
        });
        this.model.onDidFinish(async ({ record, error }) => {
            if (this.lastWasRestore) {        // T7: the restore alone
                this.lastWasRestore = false;
                if (error) {
                    this.messages.error(`Put my firmware back: ${error}`);
                } else {
                    this.messages.info('Your firmware is back on the board.');
                }
                return;
            }
            if (record) {
                this.dialog?.close();
                await this.open();
            } else if (error && !this.dialog?.isVisible) {
                this.messages.error(`Timing check: ${error}`);
            }
        });
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(TIMING_CHECK_COMMAND, {
            execute: () => this.openDialog(),
        });
        registry.registerCommand(TIMING_RESTORE_COMMAND, {
            execute: () => { this.lastWasRestore = true; return this.model.restoreFirmware(); },
            isEnabled: () => !this.model.running,
        });
        registry.registerCommand(TIMING_COMPARE_COMMAND, {
            execute: () => this.compare(),
        });
    }

    registerToolbarItems(registry: TabBarToolbarRegistry): void {
        registry.registerItem({
            id: `toolbar.${TIMING_CHECK_COMMAND.id}`, command: TIMING_CHECK_COMMAND.id, text: TIMING_CHECK_COMMAND.label,
            tooltip: 'Timing check: how long your control code takes on the Spin, section by section. Flashes a TIMING image; no power needed.',
            group: 'navigation', priority: 12.5,
            isVisible: (widget?: Widget) => !!widget?.id.startsWith('code-editor-opener:'),
        });
    }

    protected openDialog(): void {
        if (this.dialog?.isVisible) {
            return;
        }
        this.model.prepare();
        this.dialog = new TimingDialog(this.model);
        void this.dialog.open();
    }

    /** The Timing tab, in front in the bottom panel. */
    async open(): Promise<TimingWidget> {
        const widget = await this.widgets.getOrCreateWidget<TimingWidget>(TIMING_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'bottom' });
        }
        this.shell.expandPanel('bottom');
        await this.shell.activateWidget(widget.id);
        return widget;
    }

    protected status(): void {
        const m = this.model;
        if (!m.running) {
            this.statusBar.removeElement('ownstudio.timing');
            return;
        }
        const step = m.steps.walk.state === 'running' && m.walking ? `state ${m.walking.state} ${m.walking.index + 1}/${m.walking.count}`
            : STEP_WORDS[(['restore', 'read', 'walk', 'flash', 'build'] as const).find(s => m.steps[s].state !== 'waiting') ?? 'build'].title.toLowerCase();
        this.statusBar.setElement('ownstudio.timing', {
            text: `$(watch) Timing check · ${step}`, tooltip: 'A Timing check is running. Click to see its steps.',
            command: TIMING_CHECK_COMMAND.id, alignment: StatusBarAlignment.RIGHT, priority: 996,
        });
    }

    protected async compare(): Promise<void> {
        const current = this.model.record?.path;
        const runs = (await this.model.list()).filter(r => r.path !== current);
        if (!runs.length) {
            this.messages.info('There is no earlier Timing check to compare with.');
            return;
        }
        const pick = await this.quick.showQuickPick(runs.map(r => ({
            label: `${r.verdict === 'PASS' ? '✓' : '✕'} ${r.date.replace('T', ' ').slice(0, 16)} · ${r.identity?.commit ?? ''}`,
            description: r.headline, path: r.path,
        })), { placeholder: 'Compare with which Timing check?' });
        if (pick) {
            await this.model.compareWith(pick.path);
            await this.open();
        }
    }
}

