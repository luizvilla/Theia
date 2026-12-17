// SPDX-License-Identifier: LGPL-2.1-only
// W3 (#89, frame 28): a classic example over the serial data link, in the Lab.
//
// The model reads the setup's link (its commands and columns, from main.cpp and OwnStudio's list) when the
// setup opens, for the Lab's Procedures list. The tab opens the board's console while it is open: the
// example's lines scroll in it, its columns become values (Serial/<column>) the live bar can show, its
// commands are buttons. Each is marked "switches the converter on" or not (OwnStudio's list, or the person,
// kept in the setup): a power command asks every time, an unmarked one asks once (decision log note on Q290). Agents never send characters:
// they have no way to the bridge, and their sandbox has no serial device (ADR 0031).
//
// W12 (ADR 0037): the commands and columns are the code reading's: they follow main.cpp on every save (a new case is
// a button by itself), and stay as last read, greyed, while main.cpp does not read. A command added here is a stub
// case written into main.cpp (OwnStudio's to remove while untouched); a mark whose command left the code is shown
// struck through, with Rename to… and Remove, never dropped.
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry, Emitter } from '@theia/core/lib/common';
import { ApplicationShell, ConfirmDialog, OpenerService, WidgetManager, codicon, open } from '@theia/core/lib/browser';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { BoardService, SerialCode, SerialCommand, SerialDescription } from '../common/board-protocol.js';
import { CodeState, staleSentence } from '../common/code-reading.js';
import { SetupService } from '../common/setup-protocol.js';
import { CodeReadingModel } from './code-reading-model.js';
import { CodeWriter } from './code-writer.js';
import { RETRIEVE_CAPTURE_COMMAND, SHOW_CAPTURE_COMMAND, SerialCapture, SerialCaptureState } from './serial-capture.js';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import URI from '@theia/core/lib/common/uri';
import { parseWaveform } from '../common/waveform.js';
import { NameState, stateSentence } from '../common/names.js';
import { InteractiveCapturePlot } from './capture-plot.js';
import { SerialCaptureEvent } from '../common/board-protocol.js';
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
    @inject(CodeReadingModel) protected readonly code: CodeReadingModel;
    @inject(SerialCaptureState) protected readonly captures: SerialCaptureState;

    description: SerialDescription | undefined;
    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.missions.onDidChange(() => {
            this.captures.clear();
            void this.refresh();
        });
        this.code.onDidChange(() => void this.refresh());
        void this.code.ready.then(() => this.refresh());
    }

    /** W12: the serial part of the code reading (the last that read), for the bridge. */
    get serialCode(): SerialCode | undefined {
        const reading = this.code.reading;
        const serial = reading?.serial;
        const scope = reading?.scope;
        return serial && {
            commands: serial.commands.map(c => ({ char: c.char, text: c.text, stub: c.stub })), layouts: serial.layouts,
            ...(scope ? { scope: { size: scope.size, delay: scope.delay, channels: scope.channels.map(c => c.name), retrieve: scope.retrieve, restart: scope.restart, trigger: scope.trigger } } : {}),
            ...(typeof reading?.setup.period.value === 'number' ? { periodUs: reading.setup.period.value } : {}),
        };
    }

    /** W13: the last capture of this setup's scope (the live bar's tile shows it too), and a Retrieve asked from the tile
     *  before the tab was open. */
    get lastCapture(): SerialCapture | undefined {
        return this.captures.last;
    }
    retrieveAsked = false;

    captured(capture: SerialCapture): void {
        this.captures.captured(capture);
    }

    /** W12: set while main.cpp does not read: the tab shows the last reading, greyed, and writes nothing. */
    get stale(): CodeState['error'] {
        return this.code.state.error;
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

    /** The setup or its code changed: the bridge describes the link again from the code reading (and an open link follows). */
    async refresh(): Promise<void> {
        const folder = this.folder;
        const code = this.serialCode;
        this.description = folder ? await (code ? this.service.serialReload(folder, code) : this.service.serialDescribe(folder)).catch(() => undefined) : undefined;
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
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(CodeWriter) protected readonly writer: CodeWriter;
    @inject(FileService) protected readonly files: FileService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(SerialCaptureState) protected readonly captures: SerialCaptureState;

    protected open: SerialDescription | undefined;
    /** W13: a dump arriving (frame 41; the live bar's tile shows it too), or why the last one did not read. */
    protected get receiving(): SerialCaptureState['receiving'] {
        return this.captures.receiving;
    }
    protected set receiving(receiving: SerialCaptureState['receiving']) {
        this.captures.progress(receiving);
    }
    protected captureProblem: string | undefined;
    protected newChar = '';
    protected newText = '';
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
        this.toDispose.push(this.client.onSerialCaptureEvent(event => void this.onCapture(event)));
        this.toDispose.push(this.captures.onDidChange(() => this.update()));
        this.toDispose.push(this.canvas.onDidChange(() => this.update()));
        this.toDispose.push(this.board.onDidChange(() => this.update()));
        // W12: the code changed (a save, a stub written): an open link shows what the bridge now holds.
        this.toDispose.push(this.model.onDidChange(() => {
            if (this.open && this.model.description) {
                this.open = { ...this.open, ...this.model.description };
            }
            this.update();
        }));
        this.toDispose.push({ dispose: () => void this.service.serialClose().catch(() => undefined) });
        void this.connect();
    }

    async connect(): Promise<void> {
        const folder = this.model.folder;
        if (!folder) {
            return;
        }
        try {
            this.open = await this.service.serialOpen(folder, this.model.serialCode);
            this.model.opened(this.open);
            this.title.label = this.model.title;
            this.problem = undefined;
            if (this.model.retrieveAsked) {           // W13: the live bar's Retrieve opened the tab
                this.model.retrieveAsked = false;
                void this.retrieve();
                requestAnimationFrame(() => this.revealCapture());
            }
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

    /** W13 (frames 41-42): the bridge reads a dump arriving; its lines never reach the roll or the live bar. */
    protected async onCapture(event: SerialCaptureEvent): Promise<void> {
        if (event.stage === 'progress') {
            this.receiving = { received: event.received, total: event.total };
            this.captureProblem = undefined;
        } else if (event.stage === 'done') {
            this.receiving = undefined;
            const text = await this.files.read(new URI(`file://${event.path}`)).then(r => r.value).catch(() => '');
            this.model.captured({ waveform: parseWaveform(text, 4000), path: event.path, channels: event.channels, trigger: event.trigger,
                periodUs: event.periodUs, at: Date.now() });
        } else if (event.stage === 'failed') {
            this.receiving = undefined;
            this.captureProblem = `The capture did not read: ${event.reason}.`;
        } else {
            this.receiving = undefined;
        }
        this.update();
    }

    /** The link is open (the tile's Retrieve can go straight through). */
    get connected(): boolean {
        return !!this.open;
    }

    /** W13: the tile's thumbnail: the capture card in view. */
    revealCapture(): void {
        this.node.querySelector('[data-serial-capture]')?.scrollIntoView({ block: 'nearest' });
    }

    /** W13: the scope's Retrieve case, sent as any command (through the gate, its mark asked if it has none). */
    async retrieve(): Promise<void> {
        const char = this.model.serialCode?.scope?.retrieve[0];
        const command = char ? this.open?.commands.find(c => c.send === char && !c.gone) : undefined;
        if (command) {
            await this.send(command);
        }
    }

    protected async cancelCapture(): Promise<void> {
        await this.service.serialCancelCapture().catch(error => this.fail(error));
        this.receiving = undefined;
        this.update();
    }

    protected renderCapture(description: SerialDescription): React.ReactNode {
        const scope = this.model.serialCode?.scope;
        if (!scope) {
            return undefined;
        }
        const commandOf = (char: string) => description.commands.find(c => c.send === char && !c.gone);
        const retrieve = scope.retrieve.map(commandOf).filter((c): c is SerialCommand => !!c);
        const restart = scope.restart.map(commandOf).filter((c): c is SerialCommand => !!c);
        const capture = this.model.lastCapture;
        const fraction = this.receiving?.total ? Math.min(1, this.receiving.received / this.receiving.total) : undefined;
        const delay = typeof scope.delay === 'number' ? `${Math.round(scope.delay * 100)} % before the trigger` : 'trigger position not read';
        return <div className={'ownstudio-serial-capture' + (this.model.stale ? ' ownstudio-serial-greyed' : '')} data-serial-capture>
            <div className='ownstudio-serial-capture-head'><b>Capture</b>
                <small className='ownstudio-muted' data-serial-scope>{scope.channels.length} channels · {scope.size ?? '?'} samples · {delay} · read from main.cpp</small>
                <span className='ownstudio-serial-capture-buttons'>
                    {restart.map(c => <button key={c.send} className='theia-button secondary' data-serial-restart={c.send} disabled={!this.open || this.sending}
                        onClick={() => void this.send(c)}>{c.send} · Restart capture</button>)}
                    {retrieve.map(c => <button key={c.send} className='theia-button' data-serial-retrieve={c.send} disabled={!this.open || this.sending || !!this.receiving}
                        onClick={() => void this.send(c)}>{c.send} · Retrieve capture</button>)}
                </span></div>
            <div className='ownstudio-serial-chips'>{this.channelChips(scope.channels, capture?.channels)}</div>
            {scope.trigger && <small className='ownstudio-muted' data-serial-trigger={scope.trigger.name}>Trigger: <a href='#' onClick={e => { e.preventDefault(); void this.openLine(scope.trigger!.line); }}>
                {scope.trigger.name}() · main.cpp line {scope.trigger.line}</a> (read only: it is C++)</small>}
            {this.receiving && <div className='ownstudio-serial-receiving' data-serial-receiving={this.receiving.received}>
                <span>Receiving capture… {this.receiving.received}{this.receiving.total ? ` / ${this.receiving.total}` : ''} values</span>
                <div className='ownstudio-serial-progress'><div style={{ width: `${Math.round((fraction ?? 0.05) * 100)}%` }} /></div>
                <button className='theia-button secondary' data-serial-cancel onClick={() => void this.cancelCapture()}>Cancel</button>
            </div>}
            {this.captureProblem && <p className='ownstudio-refused' data-serial-capture-problem>{this.captureProblem}</p>}
            {capture && !this.receiving && <div data-serial-captured={capture.channels.join(',')} data-serial-capture-file={capture.path}>
                <small className='ownstudio-muted'>Saved: {capture.path.split('/').slice(-2).join('/')}{typeof capture.trigger === 'number'
                    ? ` · the trigger at sample ${capture.trigger}${capture.periodUs ? ` (${(capture.trigger * capture.periodUs / 1000).toFixed(1)} ms)` : ''}` : ''}</small>
                <InteractiveCapturePlot waveform={capture.waveform}
                    triggerAt={typeof capture.trigger === 'number' ? capture.trigger * (capture.periodUs ? capture.periodUs * 1e-6 : 1) : undefined} />
            </div>}
            {!capture && !this.receiving && <small className='ownstudio-muted'>No capture yet: trigger it, then Retrieve.</small>}
        </div>;
    }

    /** W14 (frame 43): the code's channels against the last capture's: a channel the capture does not have yet is "not on
     *  the board yet" while the board runs older code (dashed); a captured channel that left the code is struck through. */
    protected channelChips(code: string[], captured: string[] | undefined): React.ReactNode {
        const firmware = this.board.firmware;
        const flashed = firmware !== 'prebuilt' && firmware !== 'differs' && firmware !== 'timing';
        const chips = code.map(name => {
            const state: NameState = !captured || captured.includes(name) ? 'shown' : flashed ? 'not-published' : 'not-flashed';
            return <span key={name} className={`ownstudio-serial-chip ownstudio-serial-chip-${state}`} data-serial-channel={name} data-serial-channel-state={state}
                title={state === 'not-flashed' ? stateSentence(state, name) : state === 'shown' ? name : `${name} was not in the last capture.`}>{name}</span>;
        });
        const gone = (captured ?? []).filter(name => !code.includes(name)).map(name =>
            <span key={`gone-${name}`} className='ownstudio-serial-chip ownstudio-serial-chip-gone' data-serial-channel-gone={name}
                title={stateSentence('gone', name)}><s>{name}</s> <small>no longer in the code</small></span>);
        return [...chips, ...gone];
    }

    /** W13: the trigger's line in main.cpp, opened in the editor. */
    protected async openLine(line: number): Promise<void> {
        const folder = this.model.folder;
        if (folder && line) {
            await open(this.opener, new URI(`file://${folder}/src/main.cpp`), { selection: { start: { line: line - 1, character: 0 } } });
        }
    }

    /** W12 (Q310): a command of the person's own, written into main.cpp as a stub case and a menu line. */
    async addCommand(): Promise<void> {
        const folder = this.model.folder;
        const char = this.newChar;
        if (!folder || !char) {
            return;
        }
        this.refused = undefined;
        const label = this.newText;
        const outcome = await this.writer.write(folder, text => this.setups.addSerialCommand(text, char, label), `Serial: command '${char}' added`);
        if (outcome.ok) {
            this.newChar = '';
            this.newText = '';
        } else {
            this.refused = outcome.reason;
        }
        this.update();
    }

    /** W12: a stub OwnStudio wrote, taken out again while it is untouched. */
    async removeCommand(command: SerialCommand): Promise<void> {
        const folder = this.model.folder;
        if (!folder) {
            return;
        }
        this.refused = undefined;
        const outcome = await this.writer.write(folder, text => this.setups.removeSerialCommand(text, command.send), `Serial: command '${command.send}' removed`);
        if (!outcome.ok) {
            this.refused = outcome.reason;
        }
        this.update();
    }

    /** W12 (Q308): a mark whose command left the code: moved onto another command, or removed. */
    async renameGone(command: SerialCommand, to: string): Promise<void> {
        const folder = this.model.folder;
        if (!folder || !to) {
            return;
        }
        try {
            this.changed(await this.service.serialRename(folder, command.send, to));
            await this.model.refresh();
        } catch (error) {
            this.fail(error);
        }
        this.update();
    }

    async forgetGone(command: SerialCommand): Promise<void> {
        const folder = this.model.folder;
        if (!folder) {
            return;
        }
        try {
            this.changed(await this.service.serialForget(folder, command.send));
            await this.model.refresh();
        } catch (error) {
            this.fail(error);
        }
        this.update();
    }

    protected renderGone(command: SerialCommand, description: SerialDescription): React.ReactNode {
        const targets = description.commands.filter(c => !c.gone && c.marked_by !== 'person');
        return <span key={command.send} className='ownstudio-serial-command ownstudio-serial-gone' data-serial-gone={command.send}
            title='This command is kept in the setup but main.cpp no longer has its case.'>
            <s className='ownstudio-serial-gone-label'>{commandLabel(command)}</s>
            <small className='ownstudio-muted'>no longer in the code</small>
            <select data-serial-rename={command.send} value='' disabled={!!this.model.stale}
                onChange={e => void this.renameGone(command, e.currentTarget.value)}>
                <option value=''>Rename to…</option>
                {targets.map(t => <option key={t.send} value={t.send}>{commandLabel(t)}</option>)}
            </select>
            <button className='theia-button secondary' data-serial-forget={command.send} disabled={!!this.model.stale}
                onClick={() => void this.forgetGone(command)}>Remove</button>
        </span>;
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
            {this.model.stale && <p className='ownstudio-serial-stale' data-serial-stale={this.model.stale.line}>{staleSentence(this.model.stale)}</p>}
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
            {this.renderCapture(description)}
            <div className='ownstudio-field-label'>Commands, from main.cpp <small className='ownstudio-muted'>· drag to reorder;
                ⚡ switches the converter on, click it to change</small></div>
            <div className='ownstudio-button-row ownstudio-serial-commands'>
                {description.commands.map((command, index) => command.gone ? this.renderGone(command, description) : <span key={command.send} className={'ownstudio-serial-command' + (this.model.stale ? ' ownstudio-serial-greyed' : '')}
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
                    {command.stub && <button className='ownstudio-serial-remove' data-serial-remove={command.send} disabled={!!this.model.stale}
                        title={`Remove "${command.send}": still the case OwnStudio wrote, nothing of yours is lost`}
                        onClick={() => void this.removeCommand(command)}><span className={codicon('close')} /></button>}
                </span>)}
                {!!this.open && <span className='ownstudio-serial-drop-end' data-serial-drop-end
                    onDragOver={e => { if (this.dragged !== undefined) { e.preventDefault(); } }}
                    onDrop={e => { e.preventDefault(); void this.drop(count); }} />}
            </div>
            <form className='ownstudio-serial-add' onSubmit={e => { e.preventDefault(); void this.addCommand(); }}>
                <span className='ownstudio-muted'>A command of your own:</span>
                <input data-serial-new-char maxLength={1} size={2} placeholder='x' value={this.newChar} disabled={!!this.model.stale}
                    onChange={e => { this.newChar = e.currentTarget.value; this.update(); }} />
                <input data-serial-new-text placeholder='what it does (the menu line)' value={this.newText} disabled={!!this.model.stale}
                    onChange={e => { this.newText = e.currentTarget.value; this.update(); }} />
                <button type='submit' className='theia-button secondary' data-serial-add disabled={!this.newChar || !!this.model.stale}
                    title='Writes a case for it into main.cpp, for you to fill in'>Add to main.cpp</button>
            </form>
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
        // W13 (frame 44 A): the live bar's capture tile. Retrieve goes through the tab (its gate, its marks, its progress).
        registry.registerCommand(RETRIEVE_CAPTURE_COMMAND, { execute: () => this.retrieve(), isEnabled: () => this.model.available });
        registry.registerCommand(SHOW_CAPTURE_COMMAND, { execute: () => this.showCapture(), isEnabled: () => this.model.available });
    }

    async retrieve(): Promise<void> {
        const existing = this.widgets.tryGetWidget<SerialLinkWidget>(SERIAL_LINK_WIDGET_ID);
        if (existing?.isAttached && existing.connected) {
            await this.open();
            existing.revealCapture();             // the progress bar in view
            await existing.retrieve();
            return;
        }
        this.model.retrieveAsked = true;          // the tab retrieves once its link is open
        await this.open();
    }

    async showCapture(): Promise<void> {
        await this.open();
        this.widgets.tryGetWidget<SerialLinkWidget>(SERIAL_LINK_WIDGET_ID)?.revealCapture();
    }

    async open(): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget(SERIAL_LINK_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
    }
}
