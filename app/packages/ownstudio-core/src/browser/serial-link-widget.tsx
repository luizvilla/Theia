// SPDX-License-Identifier: LGPL-2.1-only
// W3 (#89, frame 28): a classic example over the serial data link, in the Lab.
//
// The model reads the setup's link (its commands and columns, from main.cpp and OwnStudio's list) when the
// setup opens, for the Lab's Procedures list. The tab opens the board's console while it is open: the
// example's lines scroll in it, its columns become values (Serial/<column>) the live bar can show, its
// commands are buttons. A power character goes through the checklist and the dialog every time; in an
// example OwnStudio's list does not hold, any character asks once per session. Agents never send characters:
// they have no way to the bridge, and their sandbox has no serial device (ADR 0031).
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, Emitter } from '@theia/core/lib/common';
import { ApplicationShell, ConfirmDialog, WidgetManager, codicon } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { BoardService, SerialCommand, SerialDescription } from '../common/board-protocol.js';
import { SerialCheck, commandLabel, serialChecklist, serialQuestion } from '../common/serial-link.js';
import { firstFailed } from '../common/lab-checklist.js';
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

    protected checks(description: SerialDescription): SerialCheck[] {
        const definition = this.canvas.boardDefinition;
        const ratings = Object.fromEntries((['LOW1', 'LOW2'] as const).map(port => [port, {
            voltageMax: definition?.port_ratings[port]?.voltage?.high, currentMax: definition?.port_ratings[port]?.current?.high,
        }]));
        const plugged = this.board.boards.filter(b => !b.in_bootloader);
        return serialChecklist({
            canvas: this.canvas.model, boardProduct: plugged.length === 1 ? plugged[0].product : undefined,
            boardsToChoose: plugged.length > 1 ? plugged.length : undefined, firmware: this.board.firmware,
        }, description, this.values, ratings);
    }

    /** A command's button: sent at once, or asked first (frame 28). */
    async send(command: SerialCommand): Promise<void> {
        const description = this.open;
        if (!description || this.sending) {
            return;
        }
        this.sending = true;
        this.refused = undefined;
        try {
            const first = await this.service.serialSend(command.char);
            if ('ask' in first) {
                const checks = this.checks(description);
                const blocker = first.ask === 'power' ? firstFailed(checks) : undefined;
                if (blocker) {
                    this.refused = `"${command.char}" switches the converter on: ${blocker.label} · ${blocker.sentence}`;
                    return;
                }
                const question = serialQuestion(command, command.char, first.ask, checks);
                const yes = await new ConfirmDialog({ title: question.title, msg: question.msg, ok: question.ok, cancel: 'Cancel' }).open();
                if (!yes) {
                    return;
                }
                await this.service.serialSend(command.char, first.ask);
                this.lines = [...this.lines, `> ${command.char}   (sent after confirmation)`];
            } else {
                this.lines = [...this.lines, `> ${command.char}`];
            }
        } catch (error) {
            this.refused = error instanceof Error ? error.message.replace(/^Error: /, '') : String(error);
        } finally {
            this.sending = false;
            this.update();
        }
    }

    protected render(): React.ReactNode {
        const description = this.open ?? this.model.description;
        if (!description) {
            return <div className='ownstudio-serial-body'><p className='ownstudio-muted'>Reading the setup's serial link…</p></div>;
        }
        const columns = [...new Set(description.layouts.flat())];
        const checks = this.open ? this.checks(description) : [];
        return <div className='ownstudio-serial-body' data-serial-open={!!this.open}>
            <div className='ownstudio-serial-head'><b>{this.model.title}</b>
                <span className='ownstudio-serial-pill'>serial · {description.baud}</span>
                {this.open?.port && <small className='ownstudio-muted'> {this.open.port}</small>}</div>
            {this.problem && <p className='ownstudio-refused' data-serial-problem>{this.problem}</p>}
            {!description.listed && <p className='ownstudio-serial-unlisted' data-serial-unlisted>
                OwnStudio's list does not hold this example: every character may switch the converter on, until you confirm one
                in this session.</p>}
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
            <div className='ownstudio-field-label'>Commands from the example</div>
            <div className='ownstudio-button-row ownstudio-serial-commands'>
                {description.commands.map(command => <button key={command.char} data-serial-char={command.char} data-kind={command.kind}
                    className={`theia-button${command.kind === 'power' ? ' ownstudio-serial-power' : ' secondary'}`}
                    disabled={!this.open || this.sending}
                    title={command.kind === 'power' ? 'Switches the converter on: the checklist and a confirmation first'
                        : command.kind === 'possible' ? 'Not in OwnStudio\'s list: may switch the converter on' : 'Sent at once'}
                    onClick={() => void this.send(command)}>
                    {command.kind === 'power' && <span className={codicon('zap')} />} {commandLabel(command)}</button>)}
            </div>
            {this.refused && <p className='ownstudio-refused' data-serial-refused>{this.refused}</p>}
            {this.open && <div className='ownstudio-serial-checks' data-serial-checks>
                {checks.map(check => <div key={check.id} className={`ownstudio-lab-check ownstudio-lab-check-${check.ok ? (check.unmeasured ? 'unmeasured' : 'ok') : 'bad'}`}
                    data-check={check.id} data-ok={check.ok} data-unmeasured={!!check.unmeasured}>
                    <span className='ownstudio-dot' /><span><b>{check.label}</b> · {check.sentence}</span></div>)}
            </div>}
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
