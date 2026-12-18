// SPDX-License-Identifier: LGPL-2.1-only
// The panels of the new window (plan U2, storyboard frame 0). Each one is the
// frame the later commits fill: Parts and the canvas get React Flow in U8, the
// inspector its details in U9, the timeline its dots in U18, the Lab panel its
// checklist in U11, the Design panel its sheets in U16.
import { OPEN_SERIAL_LINK_COMMAND, SerialLinkModel } from './serial-link-widget.js';
import { OPEN_CALIBRATION_COMMAND } from './calibration-widget.js';
import { TakeoverState } from './ai/takeover-state.js';
import { TAKEOVER_START_COMMAND } from './ai/takeover-contribution.js';
import { runLabel } from '../common/takeover.js';
import { OPEN_SAFETY_GALLERY_COMMAND } from './safety-gallery-widget.js';
import { SettingRow } from '../common/setup-reading.js';
import { SensorTiles } from '../common/inside-model.js';
import { SensorTile } from '../common/calibration.js';
import { RequirementRow, VERDICT_COLOUR, isStale, recordSentence, shortState } from '../common/requirement-badges.js';
import { RequirementsModel } from './requirements-model.js';
import { OpenerService, open } from '@theia/core/lib/browser/opener-service';
import URI from '@theia/core/lib/common/uri';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { codicon } from '@theia/core/lib/browser/widgets/widget';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { RIGHT_SLOTS, WORKBENCH_SLOTS, WindowSlot } from '../common/window-layout.js';
import { iconClass } from './workbenches.js';
import { LabChecklistModel } from './lab-checklist-model.js';
import { CHECK_ACTIONS, checkHover } from '../common/lab-checklist.js';
import { HoverService } from '@theia/core/lib/browser/hover-service';
import { messageNode } from './message-node.js';
import { ProcedureModel, RUN_PROCEDURE_COMMAND } from './procedure-model.js';
import { NEW_SEQUENCE_COMMAND, OPEN_PROCEDURE_FILE_COMMAND } from './sequence/sequence-open.js';
import { SimulationChecklistModel } from './simulation-checklist-model.js';
import { LabList } from '../common/simulation-checklist.js';
import { ProcedureInfo } from '../common/procedure-protocol.js';
import { DesignModel } from './design-model.js';
import { ValueCheck } from '../common/value-edit.js';
import { CommandRegistry } from '@theia/core/lib/common/command';
import { addPartCommand } from '../common/menu-map.js';

abstract class WindowPanel extends ReactWidget {
    protected abstract readonly slot: WindowSlot<string>;

    @postConstruct()
    protected init(): void {
        this.id = this.slot.widgetId;
        this.title.label = this.slot.label;
        this.title.caption = this.slot.tooltip;
        this.title.iconClass = iconClass(this.slot.icon);
        this.title.closable = false;
        this.addClass('ownstudio-panel');
        this.node.tabIndex = 0;
        this.update();
    }

    /** Theia's activateWidget() waits until the widget holds focus: take it. */
    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }
}

/** Kept in step with canvas-widget.tsx's drop target. */
const PART_MIME = 'application/ownstudio-part';
interface Part { name: string; part?: string; colour: string; note: string }
const PARTS: Part[] = [
    { name: 'DC source', part: 'dc-source', colour: '#b2532a', note: 'on HIGH' },
    { name: 'Twist 1.4.2', part: 'twist', colour: '#1f5a46', note: 'the board' },
    { name: 'Resistor', part: 'resistor', colour: '#2c6f9e', note: 'on LOW1' },
    { name: 'Electronic load', part: 'electronic-load', colour: '#2c6f9e', note: 'on LOW1 or LOW2' },
    { name: 'Multimeter', part: 'multimeter', colour: '#7a6bb8', note: 'reads for you' },
    { name: 'Oscilloscope', colour: '#8ea29c', note: 'later' },
];

@injectable()
export class PartsWidget extends WindowPanel {
    protected readonly slot = RIGHT_SLOTS[0];
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;

    protected render(): React.ReactNode {
        return <div className='ownstudio-panel-body'>
            {PARTS.map(p => <div key={p.name} className={'ownstudio-part' + (p.part ? '' : ' ownstudio-later')}
                data-part={p.part ?? ''} draggable={!!p.part} title={p.part ? 'Click to add, or drag onto the canvas' : undefined}
                onClick={() => { if (p.part) { this.commands.executeCommand(addPartCommand(p.part)); } }}
                onDragStart={e => { if (p.part) { e.dataTransfer.setData(PART_MIME, p.part); e.dataTransfer.effectAllowed = 'copy'; } }}>
                <span className='ownstudio-dot' style={{ background: p.colour }} />{p.name}<small>{p.note}</small>
            </div>)}
            <p className='ownstudio-muted'>Click a part to add it beside the Twist, or drag it onto the setup canvas: one source on HIGH, one Twist, loads on LOW1 or LOW2. A source, an electronic load or a multimeter can carry a driver (in its Inspector).
                Wires that break the rules do not snap.</p>
        </div>;
    }
}

/** V4 (frame 17): a value the Inspector edits; `apply` returns the check (refusal or remark) of what was typed. */
export interface InspectorEditor {
    field: string; key: string; apply: (text: string) => ValueCheck;
    /** V6: a list to choose from instead of a field (a leg's mode, a capacitor). */
    choices?: string[];
    /** V6 (Q268): "Use the board's default", under a setting the code sets. */
    reset?: { label: string; run: () => void };
}
export interface InspectorNote { kind: 'remark' | 'refused'; text: string }

@injectable()
export class InspectorWidget extends WindowPanel {
    protected readonly slot = RIGHT_SLOTS[1];
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;
    @inject(HoverService) protected readonly hoverService: HoverService;
    protected selection: string | undefined;
    protected subject: string | undefined;
    protected rows: InspectorRow[] = [];
    protected actions: InspectorAction[] = [];
    protected editors: InspectorEditor[] = [];
    /** What is being typed in each field, and the sentence a field's last value got; both kept while the subject stays. */
    protected drafts: Record<string, string> = {};
    protected notes: Record<string, InspectorNote> = {};
    protected choiceTimers: Record<string, ReturnType<typeof setTimeout>> = {};

    /** `subject` names what is shown (a node id): selecting it again keeps the drafts and sentences. */
    select(selection: string | undefined, rows: InspectorRow[] = [], actions: InspectorAction[] = [], editors: InspectorEditor[] = [],
        subject = selection): void {
        if (subject !== this.subject) {
            this.drafts = {};
            this.notes = {};
        }
        this.selection = selection;
        this.subject = subject;
        this.rows = rows;
        this.actions = actions;
        this.editors = editors;
        this.update();
    }

    /** The sentence under a field (a remark on an accepted value, or why a value was refused); none clears it. */
    note(field: string, note: InspectorNote | undefined): void {
        if (note) {
            this.notes[field] = note;
        } else {
            delete this.notes[field];
        }
        this.update();
    }

    /**
     * True while a value is being typed here: Ctrl+Z then undoes the typing, not the canvas. A field that only has
     * the focus (its value taken with Enter, nothing typed since) is not typing: Ctrl+Z there undoes on the canvas (V6).
     */
    get typing(): boolean {
        const active = document.activeElement;
        const field = active?.closest('.ownstudio-inspector-input');
        return !!field && this.node.contains(field) && (field.getAttribute('aria-label') ?? '') in this.drafts;
    }

    protected take(editor: InspectorEditor, input: HTMLInputElement): void {
        const text = this.drafts[editor.field];
        if (text === undefined) {
            return;
        }
        const result = editor.apply(text);
        if (result.ok) {
            delete this.drafts[editor.field];
        } else {
            input.select();
        }
        this.update();
    }

    protected cancel(editor: InspectorEditor, input: HTMLInputElement): void {
        delete this.drafts[editor.field];
        delete this.notes[editor.field];
        this.update();
        input.blur();
    }

    /** V5: opens main.cpp at a line (set by the canvas, which knows the setup). */
    openCode: ((line: number) => void) | undefined;

    /** "main.cpp:118" in a sentence becomes a link to that line. */
    protected linked(text: string): React.ReactNode[] {
        return text.split(/(main\.cpp:\d+)/).map((part, i) => {
            const line = /^main\.cpp:(\d+)$/.exec(part);
            return line ? <a key={i} className='ownstudio-code-link' data-code-line={line[1]} role='button' tabIndex={0}
                onClick={() => this.openCode?.(Number(line[1]))}>{part}</a> : part;
        });
    }

    /** V5 (frame 19): a board setting and where it comes from: a line of main.cpp, the board's default, or the code's own calculation. */
    protected renderInput(k: string, v: string, editor: InspectorEditor, note: InspectorNote | undefined): React.ReactNode {
        if (editor.choices) {
            // Arrow keys move through a list one choice at a time, each a change: the choice is taken once it
            // stays for a moment, so passing over one does not write it (V6: a leg's mode goes into main.cpp).
            return <select className='theia-select ownstudio-inspector-input' data-edit={editor.key} aria-label={k} value={this.drafts[k] ?? v}
                onChange={e => {
                    const value = e.currentTarget.value;
                    this.drafts[k] = value;
                    clearTimeout(this.choiceTimers[k]);
                    this.choiceTimers[k] = setTimeout(() => { delete this.drafts[k]; editor.apply(value); this.update(); }, 600);
                    this.update();
                }}>
                {!editor.choices.includes(v) && <option value={v}>{v || 'choose…'}</option>}
                {editor.choices.map(choice => <option key={choice} value={choice}>{choice}</option>)}
            </select>;
        }
        return <input className={'theia-input ownstudio-inspector-input' + (note?.kind === 'refused' && k in this.drafts ? ' ownstudio-refused' : '')}
            data-edit={editor.key} aria-label={k} value={this.drafts[k] ?? v} spellCheck={false}
            onChange={e => { this.drafts[k] = e.currentTarget.value; this.update(); }}
            onFocus={e => e.currentTarget.select()}
            onBlur={e => this.take(editor, e.currentTarget)}
            onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); this.take(editor, e.currentTarget); }
                if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.cancel(editor, e.currentTarget); }
            }} />;
    }

    /** V5 (frame 19): a board setting and where it comes from: a line of main.cpp, the board's default, or the code's own calculation.
     *  V6 (frame 18): what the canvas may change is a field (or a list), with "Use the board's default" under it. */
    protected renderSetting(s: SettingRow): React.ReactNode {
        const editor = this.editors.find(e => e.field === s.label);
        const note = this.notes[s.label];
        return <React.Fragment key={s.label}>
            <div className={`ownstudio-field ownstudio-setting ownstudio-origin-${s.origin}`} data-field-label={s.label} data-origin={s.origin}
                data-line={s.line ?? ''}>
                <span>{s.label}</span>
                <b>{editor ? this.renderInput(s.label, s.edit?.text ?? s.value, editor, note) : s.value}
                    {s.origin === 'default' && <em className='ownstudio-origin-tag'>default</em>}
                    {s.origin === 'code' && s.line && <>{' '}{this.linked(`main.cpp:${s.line}`)}</>}</b>
            </div>
            {s.note && <p className='ownstudio-setting-note' data-setting-note={s.label}>{s.expr && s.note.includes(s.expr)
                ? <>{this.linked(s.note.slice(0, s.note.indexOf(s.expr)))}<code>{s.expr}</code>{s.note.slice(s.note.indexOf(s.expr) + s.expr.length)}</>
                : this.linked(s.note)}</p>}
            {editor?.reset && <p className='ownstudio-setting-note'><a className='ownstudio-code-link' role='button' tabIndex={0} data-reset={s.label}
                onClick={editor.reset.run}>{editor.reset.label}</a></p>}
            {note && <p className={`ownstudio-inspector-note ownstudio-${note.kind}`} data-note={note.kind} data-note-field={s.label}>{note.text}</p>}
        </React.Fragment>;
    }

    /** W7 (frame 30): a requirement of the selected block, its value coloured by its verdict (grey when stale), its record under it. */
    protected renderRequirement(r: RequirementRow): React.ReactNode {
        return <React.Fragment key={`requirement-${r.id}`}>
            <div className={`ownstudio-field ownstudio-requirement-row ownstudio-requirement-${r.stale ? 'stale' : r.state}`} data-requirement-row={r.id}
                data-requirement-state={r.state} data-requirement-stale={r.stale ? 'true' : undefined}>
                <span>{r.title}</span><b>{r.value}</b>
            </div>
            <p className='ownstudio-setting-note' data-requirement-record={r.id}>{r.sentence}</p>
        </React.Fragment>;
    }

    /** W18 (#122, frame 66): the measurement block's sensors, two tiles per row, each with four cases (gain, offset, origin,
     *  date); their values in the hover, one hover at a time (a case's replaces its tile's). A click on a tile opens
     *  Calibrate sensors on that sensor. */
    protected renderSensors(sensors: SensorTiles): React.ReactNode {
        // React calls the tile's enter before its case's, so the case's request, the last, is the one shown.
        const hover = (text: string) => (e: React.MouseEvent<HTMLElement>) => {
            this.hoverService.requestHover({ content: messageNode(e.currentTarget.ownerDocument, text), target: e.currentTarget, position: 'left' });
        };
        const cases: [keyof SensorTile['hovers'], (t: SensorTile) => string][] = [['gain', () => 'gain'], ['offset', () => 'offset'],
            ['origin', t => t.origin], ['date', t => t.date]];
        return <React.Fragment key='sensors'>
            <div className='ownstudio-sensor-head' data-sensors-head data-hover={sensors.hover} onMouseEnter={hover(sensors.hover)}>
                <span>Calibration</span><b data-sensors-count>{sensors.count}</b></div>
            <div className='ownstudio-sensor-tiles'>{sensors.tiles.map(t =>
                <div key={t.name} role='button' tabIndex={0} className={`ownstudio-sensor-tile ownstudio-sensor-${t.state}`} data-sensor={t.name}
                    data-sensor-state={t.state} data-hover={t.hovers.tile} onMouseEnter={hover(t.hovers.tile)} onMouseOver={e => e.target === e.currentTarget && hover(t.hovers.tile)(e)}
                    onClick={() => t.state !== 'off' && this.commands.executeCommand(OPEN_CALIBRATION_COMMAND.id, t.name)}
                    onKeyDown={e => e.key === 'Enter' && t.state !== 'off' && this.commands.executeCommand(OPEN_CALIBRATION_COMMAND.id, t.name)}>
                    <div className='ownstudio-sensor-name'>{t.name}</div>
                    <div className='ownstudio-sensor-cases'>{cases.map(([key, text]) =>
                        <span key={key} className={`ownstudio-sensor-case ownstudio-sensor-case-${key}`} data-case={key} data-hover={t.hovers[key]}
                            onMouseEnter={hover(t.hovers[key])}>{text(t)}</span>)}</div>
                </div>)}</div>
        </React.Fragment>;
    }

    protected render(): React.ReactNode {
        return <div className='ownstudio-panel-body' data-inspector-selection={this.selection ?? ''}>
            {this.selection && <div className='ownstudio-panel-head'>{this.selection}</div>}
            {this.rows.map(row => {
                if (!Array.isArray(row)) {
                    return 'requirement' in row ? this.renderRequirement(row.requirement) : 'sensors' in row ? this.renderSensors(row.sensors)
                        : this.renderSetting(row.setting);
                }
                const [k, v, whatIf] = row;
                const editor = this.editors.find(e => e.field === k);
                const note = this.notes[k];
                return <React.Fragment key={k}>
                    <div className={'ownstudio-field' + (whatIf ? ' ownstudio-what-if' : '')} data-field-label={k} data-what-if={whatIf ? 'yes' : undefined}>
                        <span>{k}</span>
                        {editor
                            ? this.renderInput(k, v, editor, note)
                            : <b>{v}{whatIf && <em className='ownstudio-what-if-tag'>what-if</em>}</b>}
                    </div>
                    {whatIf && <p className='ownstudio-what-if-note'>{whatIf} Predictions and simulations follow this value; the board on the bench does not.</p>}
                    {note && <p className={`ownstudio-inspector-note ownstudio-${note.kind}`} data-note={note.kind} data-note-field={k}>{note.text}</p>}
                </React.Fragment>;
            })}
            {!!this.actions.length && <div className='ownstudio-inspector-actions'>
                {this.actions.map(action => <button key={action.label} data-action={action.label} onClick={action.run}>{action.label}</button>)}
            </div>}
            <p className='ownstudio-muted' data-inspector-empty={!this.selection}>
                {this.selection ? '' : 'Select a block on the canvas to see its details.'}</p>
        </div>;
    }
}

export interface InspectorAction { label: string; run: () => void }
/** A label and its value; a third text marks the value as a what-if (V3) and says what the board has. V5: a board setting with its origin. */
export type InspectorRow = [string, string] | [string, string, string] | { setting: SettingRow } | { requirement: RequirementRow }
    | { sensors: SensorTiles };

@injectable()
export class DesignPanelWidget extends WindowPanel {
    protected readonly slot = WORKBENCH_SLOTS[0];

    @inject(DesignModel) protected readonly design: DesignModel;
    @inject(RequirementsModel) protected readonly requirements: RequirementsModel;
    @inject(OpenerService) protected readonly opener: OpenerService;
    protected selectedRequirement: string | undefined;

    @postConstruct()
    protected override init(): void {
        super.init();
        this.design.onDidChange(() => this.update());
        this.requirements.onDidChange(() => this.update());
        void this.design.ready();
    }

    /** W7 (frame 30): the setup's requirements, each coloured by its last record's verdict (grey when the setup changed since);
     *  a click shows its block inside the board. Without ownstudio/requirements.yaml there is no list at all. */
    protected renderRequirements(): React.ReactNode {
        const { file, requirements, problems } = this.requirements.current;
        if (!file) {
            return undefined;
        }
        const openFile = () => this.requirements.folder && open(this.opener, new URI(`file://${this.requirements.folder}/ownstudio/requirements.yaml`));
        return <div className='ownstudio-requirements' data-requirements={requirements.length}>
            <div className='ownstudio-panel-head'>Requirements</div>
            {requirements.map(r => {
                const stale = isStale(r);
                return <div key={r.id} role='button' tabIndex={0} data-requirement={r.id} data-requirement-state={r.state}
                    data-requirement-stale={stale ? 'true' : undefined} title={`${r.statement ? r.statement + '\n' : ''}${recordSentence(r)}`}
                    className={`ownstudio-part ownstudio-requirement-item${r.id === this.selectedRequirement ? ' ownstudio-selected' : ''}${stale ? ' ownstudio-stale' : ''}`}
                    onClick={() => { this.selectedRequirement = r.id; this.update(); if (r.block) { this.requirements.reveal(r.block); } }}
                    onKeyDown={e => e.key === 'Enter' && r.block && this.requirements.reveal(r.block)}>
                    <span className='ownstudio-dot' style={{ background: stale ? VERDICT_COLOUR.stale : VERDICT_COLOUR[r.state] }} />
                    <span>{r.title}<small>{shortState(r)}{stale ? ' · before the last change' : ''}</small></span>
                </div>;
            })}
            {problems.map(problem => <p key={problem} className='ownstudio-requirement-problem' data-requirement-problem>{problem}</p>)}
            <p className='ownstudio-muted'>From the setup's <a className='ownstudio-code-link' role='button' tabIndex={0} data-requirements-file
                onClick={openFile}>requirements.yaml</a> (Core2's vocabulary, ADR 0020), judged from the records.</p>
        </div>;
    }

    protected render(): React.ReactNode {
        return <div className='ownstudio-panel-body'>
            {this.renderRequirements()}
            <div className='ownstudio-panel-head'>Design sheets</div>
            {this.design.sheets.map(sheet => <div key={sheet.id} role='button' tabIndex={0} data-sheet={sheet.id}
                className={`ownstudio-part ownstudio-sheet-item${sheet.id === this.design.selected ? ' ownstudio-selected' : ''}`}
                onClick={() => this.design.select(sheet.id)} onKeyDown={e => e.key === 'Enter' && this.design.select(sheet.id)}>
                {sheet.label}<small>{SHEET_NOTES[sheet.id] ?? ''}</small></div>)}
            {!this.design.sheets.length && <p className='ownstudio-muted'>{this.design.problem ?? 'Open a setup to see its design sheets.'}</p>}
            <p className='ownstudio-muted'>Live sheets over the setup's own Python files in ownstudio/design/. Their L and C reach the canvas and the plant.</p>
        </div>;
    }
}

const SHEET_NOTES: Record<string, string> = { output_filter: 'L, C, ripple', control_loop: 'PI, Bode, margins' };

@injectable()
export class LabPanelWidget extends WindowPanel {
    protected readonly slot = WORKBENCH_SLOTS[2];

    @inject(LabChecklistModel) protected readonly checklist: LabChecklistModel;
    @inject(SimulationChecklistModel) protected readonly simulation: SimulationChecklistModel;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(TakeoverState) protected readonly takeover: TakeoverState;
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;
    @inject(SerialLinkModel) protected readonly serial: SerialLinkModel;
    @inject(HoverService) protected readonly hoverService: HoverService;

    @postConstruct()
    protected override init(): void {
        super.init();
        this.serial.onDidChange(() => this.update());
        this.checklist.onDidChange(() => this.update());
        this.simulation.onDidChange(() => this.update());
        this.procedures.onDidChange(() => this.update());
        this.takeover.onDidChange(() => this.update());
    }

    /** V10 (frame 22, Q275): Procedures on top, then the Experiment and Simulation checklists, each with its Run; the panel scrolls.
     *  W15 (ADR 0039): each checklist is a column of buttons as wide as its Run, green or grey, the details on hover. */
    protected render(): React.ReactNode {
        const board = this.procedures.experimentProcedure;
        const simulated = this.procedures.procedures.find(p => p.capture && p.targets?.includes('simulator'));
        const experiment = this.checklist.checks(board);
        const simulation = this.simulation.checks(simulated);
        return <div className='ownstudio-panel-body ownstudio-lab-panel'>
            <div className='ownstudio-panel-head'>Procedures</div>
            {!this.procedures.procedures.length && <p className='ownstudio-muted'>This board offers no default procedure and the setup has none of its own.</p>}
            {this.procedures.procedures.map(p => {
                // W4 (frame 27): the setup's own procedures open on a click: a sequence in its blocks, a .py in the editor
                const own = p.path.startsWith('ownstudio/procedures/');
                return <div key={p.path} className={`ownstudio-procedure-item${own ? ' ownstudio-procedure-own' : ''}`} data-procedure={p.path}
                    title={own ? `Open ${p.path}` : p.path} role={own ? 'button' : undefined}
                    onClick={() => own && this.commands.executeCommand(OPEN_PROCEDURE_FILE_COMMAND.id, p.path)}>
                    <span className='ownstudio-dot' /><span>{p.title}<small>{p.sequence ? 'blocks' : own ? 'Python' : p.targets?.join(' · ')}</small></span>
                </div>;
            })}
            {/* W3 (frame 28): a classic example's serial link, when its code takes characters or prints lines */}
            {this.serial.available && <div className='ownstudio-procedure-item ownstudio-procedure-own' data-serial-link role='button'
                title="Open the example's serial data link" onClick={() => this.commands.executeCommand(OPEN_SERIAL_LINK_COMMAND.id)}>
                <span className='ownstudio-dot ownstudio-dot-serial' /><span>{this.serial.title}<small>{this.serial.description?.listed ? 'example · serial' : 'serial · not in OwnStudio\'s list'}</small></span>
            </div>}
            {/* W6 (frame 35): the board offers its calibration, as it offers its capture */}
            {this.procedures.procedures.some(p => p.capture) && <div className='ownstudio-procedure-item ownstudio-procedure-own' data-calibration
                role='button' title="Calibrate the board's sensors against your meter" onClick={() => this.commands.executeCommand(OPEN_CALIBRATION_COMMAND.id)}>
                <span className='ownstudio-dot' /><span>Calibrate sensors<small>board · your meter</small></span>
            </div>}
            <div className='ownstudio-procedure-new' role='button' data-new-sequence
                onClick={() => this.commands.executeCommand(NEW_SEQUENCE_COMMAND.id)}>New sequence</div>
            {this.list('experiment', 'Experiment checklist', experiment.map(check => <div key={check.id} role='button' tabIndex={0}
                className={`ownstudio-lab-check ownstudio-lab-check-${check.ok ? 'ok' : 'bad'}${check.alarm ? ' ownstudio-lab-check-alarm' : ''}`}
                data-check={check.id} data-ok={check.ok} data-alarm={check.alarm || undefined}
                data-check-action={!check.ok && check.action ? check.action : undefined} data-hover={checkHover(check)}
                onMouseEnter={e => this.hover(e.currentTarget, checkHover(check))}
                onClick={e => {
                    if (!check.ok && check.action) {
                        e.stopPropagation();
                        this.commands.executeCommand(CHECK_ACTIONS[check.action].command);
                    } else if (check.id === 'safety') {
                        e.stopPropagation();        // W16 (frame 58): Safety opens the gallery, where a trip is cleared
                        this.commands.executeCommand(OPEN_SAFETY_GALLERY_COMMAND.id);
                    }
                }}>
                {check.label}</div>), experiment.every(check => check.ok), board, 'board', 'Run on the board')}
            {this.list('simulation', 'Simulation checklist', simulation.map(check => <div key={check.id}
                className={`ownstudio-lab-check ownstudio-lab-check-${check.ok ? 'ok' : 'bad'}`} data-check={check.id} data-ok={check.ok}
                data-hover={check.sentence} onMouseEnter={e => this.hover(e.currentTarget, check.sentence)}>{check.label}</div>), simulation.every(check => check.ok), simulated, 'simulator', 'Run on the simulator')}
        </div>;
    }

    /** W15: a checklist button's details, in Theia's hover, one sentence per line. */
    protected hover(target: HTMLElement, text: string): void {
        this.hoverService.requestHover({ content: messageNode(target.ownerDocument, text), target, position: 'right' });
    }

    protected list(id: LabList, title: string, lines: React.ReactNode[], ready: boolean, procedure: ProcedureInfo | undefined,
        target: 'board' | 'simulator', run: string): React.ReactNode {
        const selected = this.simulation.selected === id;
        return <div className={`ownstudio-lab-list${selected ? ' ownstudio-selected' : ''}`} data-lab-list={id} data-selected={selected}
            data-ready={ready} role='button' tabIndex={0} onClick={() => this.simulation.select(id)}
            onKeyDown={e => e.key === 'Enter' && this.simulation.select(id)}>
            <div className='ownstudio-panel-head'>{title}</div>
            <div className='ownstudio-lab-checks'>{lines}</div>
            {/* K5 (frame 71): while the agent holds the board, Run says so and the person's Run waits */}
            {target === 'board' && this.takeover.active ? <button className='theia-button ownstudio-lab-run ownstudio-run-takeover' data-run-list={id}
                data-takeover-run={this.takeover.run} disabled title='The AI takeover holds the board: Stop it in the status bar.'>
                <span className='ownstudio-takeover-spin' />{runLabel(this.takeover.run)}</button> :
            <button className={`theia-button ownstudio-lab-run ownstudio-run-${this.procedures.runningOn(target) ? 'busy' : ready ? 'ready' : 'blocked'}`} data-run-list={id}
                disabled={!ready || !procedure || !!this.procedures.runningOn(target)}
                title={this.procedures.busySentence(target)}
                onClick={e => {
                    e.stopPropagation();
                    if (target === 'simulator' || !this.procedures.runFocused()) {
                        this.commands.executeCommand(RUN_PROCEDURE_COMMAND.id, procedure, target);
                    }
                }}>{run}</button>}
            {/* K5 (frame 69, ADR 0031): AI takeover, apart from Run and in its own colour: only with the setting and a test sequence */}
            {target === 'board' && this.takeover.enabled && !this.takeover.active && this.takeover.testSequences.length > 0 &&
                <button className='theia-button ownstudio-lab-takeover' data-takeover-start disabled={!!this.takeover.requested}
                    title={this.takeover.requested ? 'Answer the agent\'s questions in the AI tab.' : 'Hand the board to your AI-tab agent for 30 minutes, after a few questions.'}
                    onClick={e => { e.stopPropagation(); this.commands.executeCommand(TAKEOVER_START_COMMAND.id); }}>AI takeover</button>}
            {/* V12 (frame 25): how the bench is wired, as TWIST draws it, with the canvas's values. */}
            {id === 'experiment' && <button className='theia-button secondary ownstudio-lab-wiring' data-wiring-open
                onClick={e => { e.stopPropagation(); this.commands.executeCommand('ownstudio.setup.wiringDiagram'); }}>
                <span className={codicon('plug')} /> Wiring diagram</button>}
        </div>;
    }
}
