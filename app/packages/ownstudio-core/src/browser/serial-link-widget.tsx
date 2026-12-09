// SPDX-License-Identifier: LGPL-2.1-only
// W3 (#89, frame 28): a classic example over the serial data link, in the Lab.
//
// The model reads the setup's link (its commands and columns, from main.cpp and OwnStudio's list) when the
// setup opens, for the Lab's Procedures list. The tab opens the board's console while it is open: the
// example's lines scroll in it, its columns become values (Serial/<column>) the live bar can show, its
// commands are buttons. Each is marked "switches the converter on" or not (OwnStudio's list, or the person,
// kept in the setup): a power command asks every time, an unmarked one asks once (decision log note on Q290). Agents never send characters:
// they have no way to the bridge, and their sandbox has no serial device (ADR 0031).
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, Emitter } from '@theia/core/lib/common';
import { ApplicationShell, ConfirmDialog, WidgetManager, codicon } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { BoardService, SerialCommand, SerialDescription } from '../common/board-protocol.js';
import { commandLabel, markQuestion, markSentence, moved, powerConditions, powerQuestion } from '../common/serial-link.js';
import { MarkDialog } from './choice-dialog.js';
import { BoardClientImpl, BoardModel } from './board-model.js';
import { CanvasState } from './canvas-state.js';
import { MissionService } from './mission-service.js';

export const SERIAL_LINK_WIDGET_ID = 'ownstudio.serial-link';
const ROLL = 14;

@injectable()
export class SerialLinkModel {
    @inject(BoardService) protected readonly service: BoardService;
    @inject(MissionService) protected readonly missions: MissionService;

    description: SerialDescription | undefined;
    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.missions.onDidChange(() => void this.refresh());
        void this.refresh();
    }

    get folder(): string | undefined {
        return this.missions.root?.path.fsPath();
    }

    /** A setup whose code takes characters or prints lines has a serial link. */
    get available(): boolean {
        return !!this.description && (this.description.commands.length > 0 || this.description.layouts.length > 0);
    }

    get title(): string {
        const name = this.description?.example?.split('/').pop()?.replace(/_/g, ' ');
        return `Serial: ${name ?? 'this setup'}`;
    }

    /** What the link said when it opened: the Lab's list follows it (the example may have changed). */
    opened(description: SerialDescription): void {
        this.description = description;
        this.onDidChangeEmitter.fire();
    }

    async refresh(): Promise<void> {
        const folder = this.folder;
        this.description = folder ? await this.service.serialDescribe(folder).catch(() => undefined) : undefined;
        this.onDidChangeEmitter.fire();
    }
}

@injectable()
export class SerialLinkWidget extends ReactWidget {
    @inject(SerialLinkModel) protected readonly model: SerialLinkModel;
    @inject(BoardService) protected readonly service: BoardService;
    @inject(BoardClientImpl) protected readonly client: BoardClientImpl;
    @inject(BoardModel) protected readonly board: BoardModel;
    @inject(CanvasState) protected readonly canvas: CanvasState;

    protected open: SerialDescription | undefined;
    protected problem: string | undefined;
    protected refused: string | undefined;
    protected lines: string[] = [];
    protected values: Record<string, unknown> = {};
    protected sending = false;

    @postConstruct()
    protected init(): void {
        this.id = SERIAL_LINK_WIDGET_ID;
        this.title.label = this.model.title;
        this.title.caption = 'The example\'s serial data link';
        this.title.iconClass = codicon('plug');
        this.title.closable = true;
        this.addClass('ownstudio-workbench');
        this.addClass('ownstudio-serial-link');
        this.toDispose.push(this.client.onSerialTextEvent(text => {
            this.lines = [...this.lines, text].slice(-200);
            this.update();
        }));
        this.toDispose.push(this.client.onValuesEvent(sample => {
            const serial = Object.entries(sample.values).filter(([path]) => path.startsWith('Serial/'));
            if (serial.length) {
                this.values = { ...this.values, ...Object.fromEntries(serial) };
                this.update();
            }
        }));
        this.toDispose.push(this.canvas.onDidChange(() => this.update()));
        this.toDispose.push(this.board.onDidChange(() => this.update()));
        this.toDispose.push({ dispose: () => void this.service.serialClose().catch(() => undefined) });
        void this.connect();
    }

    async connect(): Promise<void> {
        const folder = this.model.folder;
        if (!folder) {
            return;
        }
        try {
            this.open = await this.service.serialOpen(folder);
            this.model.opened(this.open);
            this.title.label = this.model.title;
            this.problem = undefined;
        } catch (error) {
            this.problem = error instanceof Error ? error.message.replace(/^Error: /, '') : String(error);
        }
        this.update();
    }

    protected get plugged(): number {
        return this.board.boards.filter(b => !b.in_bootloader).length;
    }

    protected fail(error: unknown): void {
        this.refused = error instanceof Error ? error.message.replace(/^Error: /, '') : String(error);
    }

    /** The commands changed (a mark, the order): the tab and the Lab's list follow what the bridge kept. */
    protected changed(description: SerialDescription): void {
        this.open = { ...this.open!, ...description };
        this.model.opened(this.open);
    }

    /** A command's button (frame 28; decision log note on Q290): sent at once, marked first, or asked every time. */
    async send(command: SerialCommand): Promise<void> {
        const folder = this.model.folder;
        if (!this.open || !folder || this.sending) {
            return;
        }
        this.sending = true;
        this.refused = undefined;
        this.update();
        try {
            let answer = await this.service.serialSend(command.send);
            if ('ask' in answer && answer.ask === 'mark') {
                const question = markQuestion(command);
                const mark = await new MarkDialog({ title: question.title, msg: question.msg }).open();
                if (!mark) {
                    return;
                }
                this.changed(await this.service.serialMark(folder, command.send, mark === 'power'));
                command = this.open.commands.find(c => c.send === command.send) ?? command;
                answer = await this.service.serialSend(command.send);
            }
            if ('ask' in answer && answer.ask === 'power') {
                const conditions = powerConditions(this.canvas.model, this.plugged);
                if (conditions.blocker) {
                    this.refused = `"${command.send}" switches the converter on: ${conditions.blocker}`;
                    return;
                }
                const question = powerQuestion(command, conditions);
                if (!await new ConfirmDialog({ title: question.title, msg: question.msg, ok: question.ok, cancel: 'Cancel' }).open()) {
                    return;
                }
                answer = await this.service.serialSend(command.send, 'power');
                this.lines = [...this.lines, `> ${command.send}   (sent after confirmation)`];
            } else if ('sent' in answer) {
                this.lines = [...this.lines, `> ${command.send}`];
            }
        } catch (error) {
            this.fail(error);
        } finally {
            this.sending = false;
            this.update();
        }
    }

    /** The mark on a button, changed by the person. Taking the mark off a power command asks first. */
    async toggleMark(command: SerialCommand): Promise<void> {
        const folder = this.model.folder;
        if (!folder) {
            return;
        }
        let power: boolean;
        if (command.kind === 'unmarked') {
            const question = markQuestion(command);
            const mark = await new MarkDialog({ title: question.title, msg: question.msg }).open();
            if (!mark) {
                return;
            }
            power = mark === 'power';
        } else if (command.kind === 'power') {
            const yes = await new ConfirmDialog({
                title: `"${command.send}" does not switch the converter on?`,
                msg: `From now on "${command.send}" is sent at once, without the confirmation. Only say so if it never switches the converter on.`,
                ok: 'It does not', cancel: 'Cancel',
            }).open();
            if (!yes) {
                return;
            }
            power = false;
        } else {
            power = true;
        }
        try {
            this.changed(await this.service.serialMark(folder, command.send, power));
        } catch (error) {
            this.fail(error);
        }
        this.update();
    }

    protected dragged: number | undefined;

    /** Drag and drop: the commands in the person's order, kept in the setup. */
    async drop(to: number): Promise<void> {
        const folder = this.model.folder;
        const from = this.dragged;
        this.dragged = undefined;
        if (!this.open || !folder || from === undefined || from === to || from + 1 === to) {
            return;
        }
        try {
            this.changed(await this.service.serialSave(folder, moved(this.open.commands, from, to)));
        } catch (error) {
            this.fail(error);
        }
        this.update();
    }

    protected render(): React.ReactNode {
        const description = this.open ?? this.model.description;
        if (!description) {
            return <div className='ownstudio-serial-body'><p className='ownstudio-muted'>Reading the setup's serial link…</p></div>;
        }
        const columns = [...new Set(description.layouts.flat())];
        const conditions = powerConditions(this.canvas.model, this.plugged);
        const count = description.commands.length;
        return <div className='ownstudio-serial-body' data-serial-open={!!this.open}>
            <div className='ownstudio-serial-head'><b>{this.model.title}</b>
                <span className='ownstudio-serial-pill'>serial · {description.baud}</span>
                {this.open?.port && <small className='ownstudio-muted'> {this.open.port}</small>}</div>
            {this.problem && <p className='ownstudio-refused' data-serial-problem>{this.problem}</p>}
            {!description.listed && <p className='ownstudio-serial-unlisted' data-serial-unlisted>
                OwnStudio's list does not know this example: each command asks once whether it switches the converter on.</p>}
            <div className='ownstudio-serial-grid'>
                <div>
                    <div className='ownstudio-field-label'>Columns found in the example's lines</div>
                    <div data-serial-columns={columns.join(' · ')}>{columns.length ? columns.join(' · ') : 'none: the example prints no values'}</div>
                    <table className='ownstudio-serial-values'><tbody>{columns.map(name => <tr key={name} data-serial-value={name}>
                        <td>{name}</td><td>{typeof this.values[`Serial/${name}`] === 'number' ? String(this.values[`Serial/${name}`]) : '–'}</td>
                    </tr>)}</tbody></table>
                </div>
                <pre className='ownstudio-serial-text' data-serial-text>{this.lines.slice(-ROLL).join('\n')}</pre>
            </div>
            <div className='ownstudio-field-label'>Commands from the example <small className='ownstudio-muted'>· drag to reorder;
                ⚡ switches the converter on, click it to change</small></div>
            <div className='ownstudio-button-row ownstudio-serial-commands'>
                {description.commands.map((command, index) => <span key={command.send} className='ownstudio-serial-command'
                    data-serial-command={command.send}
                    onDragOver={e => { if (this.dragged !== undefined) { e.preventDefault(); } }}
                    onDrop={e => { e.preventDefault(); void this.drop(index); }}>
                    <span className={`${codicon('gripper')} ownstudio-serial-grip`} data-serial-grip={command.send} draggable={!!this.open}
                        title='Drag to reorder' onDragStart={e => { this.dragged = index; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', command.send); }}
                        onDragEnd={() => { this.dragged = undefined; }} />
                    <button data-serial-char={command.send} data-kind={command.kind}
                        className={`theia-button${command.kind === 'power' ? ' ownstudio-serial-power' : ' secondary'}`}
                        disabled={!this.open || this.sending} title={markSentence(command)}
                        onClick={() => void this.send(command)}>{commandLabel(command)}</button>
                    <button className={`ownstudio-serial-mark ownstudio-serial-mark-${command.kind}`} data-mark-toggle={command.send}
                        disabled={!this.open || this.sending} title={`${markSentence(command)}. Click to change.`}
                        onClick={() => void this.toggleMark(command)}>
                        <span className={codicon(command.kind === 'power' ? 'zap' : command.kind === 'safe' ? 'circle-slash' : 'question')} /></button>
                </span>)}
                {!!this.open && <span className='ownstudio-serial-drop-end' data-serial-drop-end
                    onDragOver={e => { if (this.dragged !== undefined) { e.preventDefault(); } }}
                    onDrop={e => { e.preventDefault(); void this.drop(count); }} />}
            </div>
            {this.refused && <p className='ownstudio-refused' data-serial-refused>{this.refused}</p>}
            {this.open && <p className='ownstudio-muted' data-serial-bench>{conditions.blocker
                ? `Power commands are blocked: ${conditions.blocker}` : `Power commands ask first; the bench on the canvas: ${conditions.conditions}.`}</p>}
        </div>;
    }
}

export const OPEN_SERIAL_LINK_COMMAND = { id: 'ownstudio.serial.link', category: 'OwnStudio', label: 'Open the Serial Link' };

@injectable()
export class SerialLinkContribution implements CommandContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(SerialLinkModel) protected readonly model: SerialLinkModel;

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(OPEN_SERIAL_LINK_COMMAND, { execute: () => this.open(), isEnabled: () => this.model.available });
    }

    async open(): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget(SERIAL_LINK_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
