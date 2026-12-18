// SPDX-License-Identifier: LGPL-2.1-only
// The setup canvas (plan U8, ADR 0026, SPEC §6, storyboard frames 2, 3, 6b),
// drawn with React Flow (choice S1). Parts are dropped from the Parts panel;
// wires follow the topology rules of common/canvas-model.ts, and a refused
// wire says why. The canvas is ownstudio/setup.yaml's canvas section: saved at
// once, committed as a timeline dot after 10 s without change or when the
// canvas is left (choice S6). The same widget sits under every workbench,
// tinted by it.
import '@xyflow/react/dist/style.css';
import * as React from '@theia/core/shared/react';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { CommandRegistry, Emitter } from '@theia/core/lib/common';
import { ApplicationShell, OpenerService, open } from '@theia/core/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { MonacoTextModelService } from '@theia/monaco/lib/browser/monaco-text-model-service';
import { MonacoEditorModel } from '@theia/monaco/lib/browser/monaco-editor-model';
import { MonacoEditor } from '@theia/monaco/lib/browser/monaco-editor';
import { EditorManager } from '@theia/editor/lib/browser';
import { Disposable } from '@theia/core/lib/common/disposable';
import { ReactWidget } from '@theia/core/lib/browser/widgets/react-widget';
import { Message } from '@theia/core/shared/@lumino/messaging';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import {
    Background, Connection, ConnectionMode, Edge, EdgeChange, Handle, Node, NodeChange, NodeProps, Position, ReactFlow, ReactFlowInstance,
    ReactFlowProvider, applyNodeChanges
} from '@xyflow/react';
import { BOTTOM_SLOTS, CANVAS_TINT, SIMULATION_TINT, WORKBENCH_SLOTS, WorkbenchId } from '../common/window-layout.js';
import { LabListModel } from './lab-list-model.js';
import { FIDELITY_COLOUR, FidelityChip, fidelityChips } from '../common/simulation-checklist.js';
import { RequirementsModel } from './requirements-model.js';
import { blockBadges, requirementRows } from '../common/requirement-badges.js';
import {
    Canvas, CanvasHistory, CanvasNode, CanvasProbe, CanvasWire, PartDef, addPart, connect, normaliseCanvas, partDef, removePart, removeWire, sameWire, withBenchSourceAndLoad,
    legRows,
} from '../common/canvas-model.js';
import { BoardCalibration, INSIDE_VIEW, InsideBlockId, InsideModel, insideLayout, insideModel } from '../common/inside-model.js';
import { BoardDefinition, SetupService } from '../common/setup-protocol.js';
import { CodeState, SAVE_FIRST, refusedWhileStale, staleSentence } from '../common/code-reading.js';
import { CodeReadingModel } from './code-reading-model.js';
import { GAUGE_COLOUR, Gauge, loadGauge } from '../common/load-gauge.js';
import {
    LineEdit, SettingChange, SettingRow, SetupReading, controllerRows, driverRows, editsStillApply, invertLineEdits, powerRows, settingChange
} from '../common/setup-reading.js';
import { WORKBENCHES, commandId, iconClass } from './workbenches.js';
import { InspectorAction, InspectorEditor, InspectorRow, InspectorWidget } from './window-widgets.js';
import { PROBE_MIME, PortTag, SHOW_LABEL, liveBarProbes, liveLabel, liveLimit, portTags, removeMonitor, setShow, showFromLabel, showOf } from '../common/live-bar.js';
import { LIVE_PERIOD_MS } from './live-values.js';
import { LOAD_VOLTAGE, ValueCheck, checkValue, loadPower, valueSummary } from '../common/value-edit.js';
import { DRIVER_CHOICES, INSTRUMENT_PARTS, InstrumentDriver, addressLink, driverKind, driverLabel } from '../common/instruments.js';
import { BoardService } from '../common/board-protocol.js';
import { BuildService } from '../common/build-protocol.js';
import { eng } from '../common/units.js';
import { WhatIf, boardHardware, whatIfs } from '../common/what-if.js';
import { DesignModel } from './design-model.js';
import { BoardModel } from './board-model.js';
import { MEASUREMENT_PORT, readFault } from '../common/safety-fault.js';
import { TimelineModel } from './timeline-model.js';
import { fileUri } from '../common/file-uri.js';

export const PART_MIME = 'application/ownstudio-part';
const COMMIT_AFTER_MS = 10_000;

type PartData = {
    def: PartDef; values: Record<string, number>; selected?: boolean; firmware?: string; wired: string[]; whatIf?: WhatIf[];
    /** V4: the value being typed on this node, if any, and how a value edit starts and ends. */
    editing?: { key: string; refused: boolean };
    startEdit?: (key: string) => void;
    finishEdit?: (key: string, text: string | undefined) => void;
    /** W2, in the Lab: the board's port tags, hollow or on the live bar, and the one selected. */
    tags?: Record<string, PortTag[]>;
    selectedTag?: string;
    selectTag?: (path: string) => void;
};

/** W2: a port's tags. A hollow one drags to the live bar; a filled one is selected, and Delete removes it from both. */
function PortTags({ port, tags, top, data }: { port: string; tags: PortTag[]; top: string; data: PartData }): React.ReactElement {
    return <div className={`ownstudio-probe-tags ownstudio-probe-tags-${port}`} style={{ top }} data-port-tags={port}>
        {tags.map(t => <span key={t.path} className={'nodrag nopan ownstudio-probe-tag' + (t.filled ? ' ownstudio-probe-filled' : '')
            + (data.selectedTag === t.path ? ' ownstudio-probe-selected' : '')}
            data-probe-tag={t.path} data-filled={t.filled} draggable={!t.filled}
            title={t.filled ? `${t.label} is on the live bar (${t.path}). Delete removes it from both.` : `Drag ${t.label} to the live bar to watch it (${t.path})`}
            onDragStart={e => { e.dataTransfer.setData(PROBE_MIME, t.path); e.dataTransfer.effectAllowed = 'copy'; }}
            onClick={e => { e.stopPropagation(); if (t.filled) { data.selectTag?.(t.path); } }}>{t.label}</span>)}
    </div>;
}

/** V4 (frame 17): a value typed on the node; Enter accepts, Esc cancels, leaving it accepts what was typed. */
function NodeValueInput({ initial, refused, onDone }: { initial: string; refused: boolean; onDone: (text: string | undefined) => void }): React.ReactElement {
    const [text, setText] = React.useState(initial);
    const ref = React.useRef<HTMLInputElement>(null);
    // autoFocus does not reach an input inside a React Flow node (the node is still being laid out when it
    // mounts): try until the input holds the focus, for half a second at most.
    React.useEffect(() => {
        let tries = 0;
        const timer = setInterval(() => {
            const input = ref.current;
            if (input && document.activeElement !== input) {
                input.focus();
                input.select();
            }
            if (!input || document.activeElement === input || ++tries > 25) {
                clearInterval(timer);
            }
        }, 20);
        return () => clearInterval(timer);
    }, []);
    return <input ref={ref} className={'nodrag nopan ownstudio-node-input' + (refused ? ' ownstudio-refused' : '')} value={text} spellCheck={false}
        data-node-edit onChange={e => setText(e.currentTarget.value)} onFocus={e => e.currentTarget.select()}
        onKeyDown={e => {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); onDone(text); }
            if (e.key === 'Escape') { e.preventDefault(); onDone(undefined); }
        }}
        onBlur={() => onDone(text === initial ? undefined : text)} />;
}

function PartNode({ data, selected }: NodeProps<Node<PartData>>): React.ReactElement {
    const { def, values } = data;
    const left = def.ports.filter(p => p.side === 'left');
    const right = def.ports.filter(p => p.side === 'right');
    const at = (i: number, n: number) => `${((i + 1) / (n + 1)) * 100}%`;
    return <div className={'ownstudio-node' + (selected ? ' ownstudio-node-selected' : '')} data-node-part={def.part}>
        <div className='ownstudio-node-head' style={{ background: def.colour }}>{def.label}</div>
        <div className='ownstudio-node-rows'>
            {def.values.map(v => {
                // V3 (frame 20): a value the board does not have is a what-if, violet, with the board's own beside it.
                const w = data.whatIf?.find(candidate => candidate.key === v.key);
                const shown = eng(values[v.key] ?? v.default, v.unit);
                const editable = def.kind !== 'board' && !!data.startEdit;
                return <div key={v.key} data-value={v.key} data-what-if={w ? 'yes' : undefined} className={w ? 'ownstudio-what-if' : undefined}
                    title={w ? `What-if: the ${def.label} has ${eng(w.board, w.unit)}. Predictions and simulations follow it; the board does not.`
                        : editable ? 'Double-click to change' : undefined}
                    onDoubleClick={editable ? e => { e.stopPropagation(); data.startEdit!(v.key); } : undefined}>
                    <span>{v.label}</span>
                    {data.editing?.key === v.key
                        ? <NodeValueInput initial={shown} refused={data.editing.refused} onDone={text => data.finishEdit?.(v.key, text)} />
                        : <b>{shown}{w && ` ≠ ${eng(w.board, w.unit)}`}</b>}</div>;
            })}
            {def.kind === 'board' && <div className='ownstudio-node-ports'><span>HIGH</span><span>LOW1 · LOW2</span></div>}
            {def.kind === 'board' && data.firmware && <div className={'ownstudio-node-firmware' + (data.firmware === 'TIMING image' ? ' ownstudio-node-firmware-timing' : '')}
                data-firmware={data.firmware}>{data.firmware}</div>}
        </div>
        {data.tags && [...left.map((p, i) => [p.id, at(i, left.length)]), ...right.map((p, i) => [p.id, at(i, right.length)])]
            .filter(([id]) => data.tags![id]).map(([id, top]) => <PortTags key={id} port={id} tags={data.tags![id]} top={top} data={data} />)}
        {left.map((p, i) => <Handle key={p.id} id={p.id} type='source' position={Position.Left} style={{ top: at(i, left.length) }}
            className='ownstudio-port' title={p.label} />)}
        {right.map((p, i) => <Handle key={p.id} id={p.id} type='source' position={Position.Right} style={{ top: at(i, right.length) }}
            className={'ownstudio-port' + (p.id === 'LOW2' && !data.wired.includes(p.id) ? ' ownstudio-port-open' : '')} title={p.label} />)}
    </div>;
}
const NODE_TYPES = { part: PartNode };

@injectable()
export class CanvasWidget extends ReactWidget {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(CodeReadingModel) protected readonly code: CodeReadingModel;
    @inject(RequirementsModel) protected readonly requirements: RequirementsModel;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(InspectorWidget) protected readonly inspector: InspectorWidget;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;
    @inject(BuildService) protected readonly builds: BuildService;
    @inject(TimelineModel) protected readonly timeline: TimelineModel;
    @inject(DesignModel) protected readonly design: DesignModel;
    @inject(LabListModel) protected readonly lists: LabListModel;
    @inject(FileService) protected readonly files: FileService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(MonacoTextModelService) protected readonly textModels: MonacoTextModelService;
    @inject(EditorManager) protected readonly editors: EditorManager;
    @inject(BoardService) protected readonly boardService: BoardService;
    @inject(BoardModel) protected readonly board: BoardModel;

    protected readonly slot = BOTTOM_SLOTS[0];
    protected workbench: WorkbenchId = 'code';
    protected folder: string | undefined;
    protected canvas: Canvas = { nodes: [], wires: [] };
    protected definition: BoardDefinition | undefined;
    protected inside: InsideModel | undefined;
    /** V5: what setup_routine() sets, re-read when main.cpp changes on disk (a save, an agent, a restore). */
    protected reading: SetupReading | undefined;
    /** V6: main.cpp's editor model, held while the canvas's history may undo a setting written into it. */
    protected mainModel: { folder: string; model: MonacoEditorModel; ref: Disposable } | undefined;
    /** V6 (Q254): a setting written into main.cpp that has unsaved edits: the Inspector says so until it is saved. */
    /** W11: set while the saved main.cpp does not read: the settings shown are the last that read, greyed. */
    protected stale: CodeState['error'];
    /** W11: writes into main.cpp, one after another (each waits for the one before to be saved). */
    protected codeWrites: Promise<void> = Promise.resolve();
    /** W11: the canvas of the open setup has been drawn once (load() got past setup.yaml). */
    protected drawn = false;
    protected level: 'setup' | 'inside' = 'setup';
    protected insideSelection: InsideBlockId | undefined;
    protected rfNodes: Node<PartData>[] = [];
    protected selected: string | undefined;
    protected selectedWire: CanvasWire | undefined;
    /** W2: the filled port tag selected (a probe on the live bar), if any. */
    protected selectedTag: string | undefined;
    /** #57: the wire whose end is being dragged, while it is. */
    protected movingWire: CanvasWire | undefined;
    protected menu: { x: number; y: number; part?: string; wire?: CanvasWire } | undefined;
    /** V4: the value being typed on a node. */
    protected editing: { node: string; key: string; refused: boolean } | undefined;
    /** #57 (Q241): undo steps of the canvas and of the Design sheets, each undone from its own surface. */
    protected readonly histories = { canvas: new CanvasHistory(), design: new CanvasHistory() };
    protected firmware: string | undefined;
    protected refusal = '';
    protected refusalTimer: ReturnType<typeof setTimeout> | undefined;
    protected pendingSummary: string | undefined;
    protected commitTimer: ReturnType<typeof setTimeout> | undefined;
    /** Keep writes and their event commits in order when the user moves quickly between workbenches. */
    protected persistence: Promise<void> = Promise.resolve();
    protected flow: ReactFlowInstance<Node<PartData>, Edge> | undefined;
    protected keysActive = false;

    protected setKeysActive(active: boolean): void {
        if (this.keysActive !== active) {
            this.keysActive = active;
            this.update();
        }
    }
    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    @postConstruct()
    protected init(): void {
        this.id = this.slot.widgetId;
        this.title.label = this.slot.label;
        this.title.caption = this.slot.tooltip;
        this.title.iconClass = iconClass(this.slot.icon);
        this.title.closable = false;
        this.addClass('ownstudio-panel');
        this.node.tabIndex = 0;
        this.lists.onDidChange(() => this.tint());
        // W9 (Q296): the board's calibration is read after every upload or link: the measurement block follows it.
        this.board.onDidChange(() => this.calibrationChanged());
        // W16 (frame 58 ④): the link of the port Core's latched fault names goes red
        this.board.onDidChange(() => {
            const key = this.board.link?.safety?.fault ?? '';
            if (key !== this.shownFault) {
                this.shownFault = key;
                this.update();
            }
        });
        // T3 (frames T-1, T-2): the Controller's load badge follows the board's Load group
        this.board.onDidChange(() => {
            const gauge = this.loadGauge();
            const key = `${gauge.level} ${gauge.badge}`;
            const timingImage = this.board.firmware === 'timing';
            if (timingImage !== this.shownTimingImage) {      // T7: the Twist's firmware row says TIMING image
                this.shownTimingImage = timingImage;
                this.syncNodes();
            }
            if (key !== this.shownLoad) {
                this.shownLoad = key;
                this.update();
                if (this.level === 'inside' && this.insideSelection === 'controller') {
                    this.showInside('controller');
                }
            }
        });
        // F15: React Flow listens for its keys on the whole document and takes Monaco's new input
        // element (Electron 44's EditContext) for something other than a text field, so it ate
        // every Space typed in the AI prompt. Its keys act only while the canvas has the focus.
        this.node.addEventListener('focusin', () => this.setKeysActive(true));
        this.node.addEventListener('focusout', event => {
            if (!this.node.contains(event.relatedTarget as globalThis.Node | null)) {
                this.setKeysActive(false);
            }
        });
        this.node.addEventListener('keydown', event => {
            const typing = (event.target as HTMLElement)?.closest('input, textarea, [contenteditable="true"]');
            if ((event.key === 'Delete' || event.key === 'Backspace') && !typing && this.level === 'setup') {
                event.preventDefault();
                event.stopPropagation();
                this.deleteSelection();
            }
        });
        document.addEventListener('pointerdown', event => {
            if (this.menu && !(event.target as HTMLElement)?.closest('.ownstudio-canvas-menu')) {
                this.menu = undefined;
                this.update();
            }
        }, true);
        this.load();
        this.update();
        // U18: a restore or a branch moves the setup under the canvas.
        this.timeline.onWillMove(event => event.waitUntil(this.flushPending()));
        this.timeline.onDidMove(event => event.waitUntil(this.reload()));
        this.files.onDidFilesChange(event => {
            if (this.folder && event.contains(fileUri(this.folder, `ownstudio/setup.yaml`))) {
                void this.followSetupFile();
            }
        });
        this.inspector.openCode = line => void this.openMain(line);
        this.code.onDidChange(state => this.followCode(state));
        // W7 (frame 30): verdicts change with the records and the setup: the badges and the Inspector follow.
        this.requirements.onDidChange(() => {
            if (this.level === 'inside' && this.insideSelection) {
                this.showInside(this.insideSelection);
            }
            this.update();
        });
        this.requirements.onReveal(block => this.revealBlock(block));
    }

    /**
     * V14 (off-path): setup.yaml changed on disk by someone else (git, an agent, an editor): the canvas follows it, as
     * it follows main.cpp, so its next edit does not write the old canvas back. The backend knows its own writes (no
     * read, no redraw for them); an edit made meanwhile is newer than the file and is written next.
     */
    protected async followSetupFile(): Promise<void> {
        const folder = this.folder;
        await this.persistence;
        const before = this.canvas;
        const raw = folder ? await this.setups.canvasWrittenElsewhere(folder).catch(() => undefined) : undefined;
        if (!raw || folder !== this.folder || this.canvas !== before) {
            return;
        }
        const disk = normaliseCanvas(raw);
        if (JSON.stringify(disk) !== JSON.stringify(this.canvas)) {
            this.replaceFromPlant(raw);
        }
    }

    /** V5, W11: the code reading changed (main.cpp saved, a restore): the board's settings follow, and the Inspector with them. */
    protected followCode(state: CodeState): void {
        // Not before the canvas is drawn from setup.yaml (load()): an early render with no nodes would fit the flow's
        // view to nothing, and the flow fits only once. load() takes the reading itself.
        if (!this.folder || !this.drawn) {
            return;
        }
        this.stale = state.error;
        this.reading = state.reading?.setup ?? this.reading;
        if (this.level === 'inside' && this.insideSelection) {
            this.showInside(this.insideSelection);
        }
        this.update();
        this.onDidChangeEmitter.fire();
    }

    /** W11: why the canvas may not write into main.cpp now, or undefined. */
    protected writeRefusal(model: MonacoEditorModel): string | undefined {
        return this.stale ? refusedWhileStale(this.stale) : model.dirty ? SAVE_FIRST : undefined;
    }

    protected async mainCpp(): Promise<MonacoEditorModel | undefined> {
        const folder = this.folder;
        if (!folder) {
            return undefined;
        }
        if (this.mainModel?.folder !== folder) {
            this.mainModel?.ref.dispose();
            const ref = await this.textModels.createModelReference(fileUri(folder, `src/main.cpp`));
            this.mainModel = { folder, model: ref.object, ref };
        }
        return this.mainModel.model;
    }

    /** Applies line edits to main.cpp's model, as one undoable edit of its editor; the changed lines flash green. */
    protected editMain(model: MonacoEditorModel, edits: LineEdit[]): void {
        const text = model.textEditorModel;
        const ops = [...edits].sort((a, b) => b.line - a.line).map(e => {
            const end = e.line + e.remove;
            const atEnd = end > text.getLineCount();
            const range = atEnd
                ? { startLineNumber: e.line, startColumn: 1, endLineNumber: text.getLineCount(), endColumn: text.getLineMaxColumn(text.getLineCount()) }
                : { startLineNumber: e.line, startColumn: 1, endLineNumber: end, endColumn: 1 };
            return { range, text: e.insert.map(l => l + (atEnd ? '' : '\n')).join(atEnd ? '\n' : '') };
        });
        text.pushStackElement();
        text.pushEditOperations([], ops, () => null);
        text.pushStackElement();
        // Frame 18: the line written shows green for a few seconds.
        let shift = 0;
        const lines = [...edits].sort((a, b) => a.line - b.line).flatMap(e => {
            const at = e.line + shift;
            shift += e.insert.length - e.remove;
            return e.insert.map((_, i) => at + i);
        });
        // An open main.cpp shows the line written.
        const uri = model.uri.toString();
        for (const editor of this.editors.all) {
            if (editor.editor.uri.toString() === uri && editor.editor instanceof MonacoEditor && lines.length) {
                editor.editor.getControl().revealLineInCenterIfOutsideViewport(lines[0]);
            }
        }
        const ids = text.deltaDecorations([], lines.map(line => ({
            range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 },
            options: { isWholeLine: true, className: 'ownstudio-line-written' },
        })));
        setTimeout(() => text.deltaDecorations(ids, []), 3000);
    }

    /**
     * V6 (frame 18, Q254): a setting changed in the Inspector is written into setup_routine(). The edit goes into
     * main.cpp's editor, undoable there; the file is saved when it had no unsaved edits, else the Inspector says
     * it is not saved yet. The canvas's Ctrl+Z takes it back.
     */
    protected applySetting(field: string, change: SettingChange): Promise<void> {
        this.codeWrites = this.codeWrites.then(() => this.writeSetting(field, change)).catch(error => console.error('main.cpp not written', error));
        return this.codeWrites;
    }

    protected async writeSetting(field: string, change: SettingChange): Promise<void> {
        const model = await this.mainCpp();
        if (!model) {
            return;
        }
        // W11 (Q311, Q314): nothing is written while the saved code does not read or main.cpp has unsaved changes.
        const refused = this.writeRefusal(model);
        if (refused) {
            this.inspector.note(field, { kind: 'refused', text: refused });
            return;
        }
        // The model may not have caught up with the file yet (an agent, a restore, a save elsewhere): the edit
        // starts from the file as it is, so it never writes over what is on disk.
        await model.sync();
        const before = model.getText();
        const result = await this.setups.writeSetting(before, change);
        if (!result.ok) {
            this.inspector.note(field, { kind: 'refused', text: result.reason });
            return;
        }
        this.editMain(model, result.edits);
        this.histories.canvas.record({ from: this.canvas, to: this.canvas, summary: result.summary,
            code: { edits: result.edits, inverse: invertLineEdits(before, result.edits) } });
        await this.afterCodeEdit(model, result.summary);
    }

    /** W11: main.cpp had no unsaved edits (else nothing was written): it is saved, read at once, and the write is a `code` dot (Q315). */
    protected async afterCodeEdit(model: MonacoEditorModel, summary: string): Promise<void> {
        await model.save();
        const folder = this.folder;
        if (folder) {
            this.enqueuePersistence(() => this.setups.commitEvent(folder, 'code', summary), 'main.cpp not committed');
        }
        this.reading = await this.setups.readSetupText(model.getText());
        if (this.level === 'inside' && this.insideSelection) {
            this.showInside(this.insideSelection);
        }
        this.onDidChangeEmitter.fire();
        void this.code.refresh();
    }

    /**
     * V6: the canvas's undo or redo of a setting written into main.cpp, where its lines still read as it left them.
     * W11: one write at a time (a second Ctrl+Z waits for the first one's save), each checked when its turn comes.
     */
    protected stepCode(direction: 'undo' | 'redo'): boolean {
        if (!this.histories.canvas.peek(direction)?.code) {
            return false;
        }
        this.codeWrites = this.codeWrites.then(async () => {
            const change = this.histories.canvas.peek(direction);
            const model = this.mainModel?.model;
            if (!change?.code) {
                return;
            }
            const step = CanvasHistory.codeStep(change.code, direction);
            const refused = model && this.writeRefusal(model);
            if (refused) {
                this.refuse(refused);
                return;
            }
            await model?.sync();     // as for a new edit: start from the file as it is
            if (!model || this.histories.canvas.peek(direction) !== change || !editsStillApply(model.getText(), step.apply, step.expect)) {
                this.refuse(`Cannot ${direction} "${change.summary}": main.cpp was changed there since. Use the editor's own ${direction}.`);
                return;
            }
            this.histories.canvas[direction](this.canvas);
            this.editMain(model, step.apply);
            await this.afterCodeEdit(model, `${direction === 'undo' ? 'Undone' : 'Redone'}: ${change.summary}`);
        }).catch(error => console.error('main.cpp not written', error));
        return true;
    }

    /** For tests and the Inspector: what setup_routine() sets. */
    get setupReading(): SetupReading | undefined { return this.reading; }

    protected async openMain(line: number): Promise<void> {
        if (!this.folder) {
            return;
        }
        await this.commands.executeCommand(commandId(WORKBENCHES.find(w => w.id === 'code')!));
        await open(this.opener, fileUri(this.folder, `src/main.cpp`),
            { selection: { start: { line: line - 1, character: 0 }, end: { line: line - 1, character: 0 } }, mode: 'activate' });
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    /** Leaving the canvas commits what is pending (S6). */
    protected override onAfterHide(msg: Message): void {
        super.onAfterHide(msg);
        this.commitNow();
    }

    setWorkbench(workbench: WorkbenchId): void {
        if (workbench !== this.workbench) {
            this.commitNow();
        }
        this.workbench = workbench;
        this.selectedTag = undefined;
        this.syncNodes();      // W2: the port tags show in the Lab only
        this.tint();
    }

    /** The workbench's tint; in the Lab, the selected list's (V10, Q275): the Simulation checklist's is green. */
    protected tint(): void {
        const simulation = this.workbench === 'lab' && this.lists.selected === 'simulation';
        this.node.style.setProperty('--ownstudio-canvas', simulation ? SIMULATION_TINT : CANVAS_TINT[this.workbench]);
        this.node.dataset.workbench = this.workbench;
        this.node.dataset.canvasList = this.workbench === 'lab' ? this.lists.selected : '';
        if (this.level === 'inside' && this.insideSelection) {
            this.showInside(this.insideSelection);
        }
        this.update();
    }

    /** V10 (frame 22): in the Lab with the Simulation checklist selected, how the simulator models each block. */
    protected chips(): Record<string, FidelityChip> | undefined {
        if (this.workbench !== 'lab' || this.lists.selected !== 'simulation') {
            return undefined;
        }
        const leg = this.definition?.legs.find(l => l.name === 'LEG1');
        return fidelityChips(this.canvas, this.reading, this.definition
            ? { frequencyHz: this.definition.default_frequency_hz, deadTimeNs: [leg?.dead_time_ns[0] ?? 100, leg?.dead_time_ns[1] ?? leg?.dead_time_ns[0] ?? 100] }
            : undefined);
    }

    protected async load(): Promise<void> {
        const roots = await this.workspace.roots;
        const folder = roots[0]?.resource.path.fsPath();
        if (!folder || !await this.setups.isSetup(folder)) {
            return;
        }
        this.folder = folder;
        this.drawn = false;
        // F17: the canvas is drawn from setup.yaml at once; the board's devicetree (a Python parse) and
        // the last build follow, so a restore shows the canvas it brings back without waiting for them.
        const details = Promise.all([
            this.setups.boardDefinition(folder).catch(error => {
                console.error('board inside not loaded', error);
                return undefined;
            }),
            this.builds.lastBuild(folder).catch(() => undefined),
            // W11: the board's settings come from the code reading (the last saved main.cpp that read).
            this.code.ready.then(() => this.code.refresh()).then(state => { this.stale = state.error; return state.reading?.setup; }).catch(error => {
                console.error('main.cpp not read', error);
                return undefined;
            }),
        ]);
        this.canvas = normaliseCanvas(await this.setups.readCanvas(folder));
        // The board of a new setup has no place yet: put it in the middle.
        this.canvas.nodes = this.canvas.nodes.map(n => n.x === undefined ? { ...n, x: 300, y: 40 } : n);
        this.syncNodes();
        this.drawn = true;
        this.update();
        this.onDidChangeEmitter.fire();
        const [definition, built, reading] = await details;
        if (this.folder !== folder) {
            return;
        }
        this.definition = definition;
        this.reading = reading;
        this.inside = definition ? insideModel(definition, this.boardCalibration()) : undefined;
        this.firmware = built ? `${built.identity.source_hash} ✓` : undefined;
        this.syncNodes();
        this.update();
        this.onDidChangeEmitter.fire();
    }

    /**
     * U18: commit pending canvas edits now and wait for every write (before a restore).
     * F2: `exclude` leaves paths for the event that owns them (a PulsimGui save of the plant).
     */
    async flushPending(exclude: string[] = []): Promise<void> {
        this.commitNow(exclude);
        await this.persistence;
    }

    /** U18: the setup changed under the canvas (a restore, a branch): read it again after our own writes. */
    async reload(): Promise<void> {
        await this.persistence;
        clearTimeout(this.commitTimer);
        this.pendingSummary = undefined;
        this.histories.canvas.clear();       // what was undoable belongs to the state that was left
        this.histories.design.clear();
        this.selectedWire = this.menu = undefined;
        await this.load();
    }

    /** For tests and the inspector: the canvas as it is now. */
    get model(): Canvas { return this.canvas; }

    setProbes(probes: CanvasProbe[], summary: string): void {
        this.changed({ ...this.canvas, probes }, summary);
    }
    get boardDefinition(): BoardDefinition | undefined { return this.definition; }

    /** U14: reflect a plant save without treating the external edit as another canvas edit. */
    replaceFromPlant(raw: unknown): void {
        this.canvas = normaliseCanvas(raw);
        this.syncNodes();
        if (this.selected) {
            this.select(this.selected);
        }
        this.update();
        this.onDidChangeEmitter.fire();
    }

    /**
     * U16: the Design sheets change the board's values through the canvas, the one
     * writer of setup.yaml's canvas; the plant reads them by name (L, C). Earlier
     * canvas edits are committed first, then the change is saved and committed
     * as its own `design` dot, so the timeline says what the designer chose.
     */
    setBoardValues(values: Record<string, number>, summary: string): Promise<void> {
        const board = this.canvas.nodes.find(n => partDef(n.part)?.kind === 'board');
        if (!board) {
            return Promise.reject(new Error('The setup has no board on its canvas.'));
        }
        const current = board.values ?? {};
        if (Object.entries(values).every(([key, value]) => current[key] === value)) {
            return this.persistence;
        }
        const next = { ...this.canvas, nodes: this.canvas.nodes.map(n => n === board ? { ...n, values: { ...current, ...values } } : n) };
        this.histories.design.record({ from: this.canvas, to: next, summary });
        return this.designChanged(next, summary);
    }

    protected designChanged(next: Canvas, summary: string): Promise<void> {
        const board = next.nodes.find(n => partDef(n.part)?.kind === 'board')!;
        this.commitNow();
        this.canvas = next;
        this.syncNodes();
        if (this.selected === board.id) {
            this.select(board.id);
        }
        this.update();
        this.onDidChangeEmitter.fire();
        const folder = this.folder;
        if (folder) {
            const snapshot = this.canvas;
            this.enqueuePersistence(() => this.setups.writeCanvas(folder, snapshot), 'canvas not saved');
            this.enqueuePersistence(() => this.setups.commitEvent(folder, 'design', `design: ${summary}`), 'design not committed');
        }
        return this.persistence;
    }

    protected syncNodes(): void {
        this.rfNodes = this.canvas.nodes.flatMap(n => {
            const def = partDef(n.part);
            return def ? [{
                id: n.id, type: 'part', position: { x: n.x ?? 0, y: n.y ?? 0 }, selected: n.id === this.selected,
                data: { def, values: n.values ?? {}, firmware: this.board.firmware === 'timing' ? 'TIMING image' : this.firmware, whatIf: def.kind === 'board' ? this.whatIfs(n.values) : undefined,
                    wired: this.canvas.wires.flatMap(w => [w.from, w.to]).filter(end => end.node === n.id).map(end => end.port),
                    editing: this.editing?.node === n.id ? { key: this.editing.key, refused: this.editing.refused } : undefined,
                    ...(def.kind === 'board' && this.workbench === 'lab'
                        ? { tags: portTags(this.canvas), selectedTag: this.selectedTag, selectTag: (path: string) => this.selectTag(path) } : {}),
                    startEdit: (key: string) => this.startEdit(n.id, key),
                    finishEdit: (key: string, text: string | undefined) => this.finishEdit(n.id, key, text) },
            }] : [];
        });
    }

    /** V3: the board node's values that are not the board's own (board.yaml's hardware). */
    protected whatIfs(values: Record<string, number> | undefined): WhatIf[] {
        return whatIfs(values, boardHardware(this.definition?.description as { hardware?: Record<string, unknown> } | undefined));
    }

    /** V3: one click puts the board's own values back, as a design dot. */
    protected backToBoard(list: WhatIf[]): Promise<void> {
        const values = Object.fromEntries(list.map(w => [w.key, w.board]));
        const summary = list.map(w => `${w.label} back to the board's ${eng(w.board, w.unit)}`).join(', ');
        return this.setBoardValues(values, summary);
    }

    /** U10: the build identity follows the board on the canvas. */
    setFirmware(label: string | undefined): void {
        this.firmware = label;
        this.syncNodes();
        this.update();
    }

    /** #57: undoes or redoes the last change made on a surface; false when there is none. */
    step(surface: 'canvas' | 'design', direction: 'undo' | 'redo'): boolean {
        if (surface === 'canvas' && this.histories.canvas.peek(direction)?.code) {
            return this.stepCode(direction);
        }
        const result = this.histories[surface][direction](this.canvas);
        if (!result) {
            return false;
        }
        if ('reason' in result) {
            this.refuse(result.reason);
            return true;
        }
        if (this.selected && !result.canvas.nodes.some(n => n.id === this.selected)) {
            this.selected = undefined;
            this.inspector.select(undefined);
        }
        this.selectedWire = undefined;
        this.editing = undefined;
        if (surface === 'design') {
            void this.designChanged(result.canvas, result.summary);
        } else {
            this.changed(result.canvas, result.summary, false);
        }
        // V4: the Inspector shows the values as they are now, not the ones undone.
        if (this.selected && this.level === 'setup') {
            this.select(this.selected);
        }
        return true;
    }

    /** Deletes the selected wire or part (the Delete key). No confirmation: Ctrl+Z brings it back. */
    deleteSelection(): void {
        if (this.selectedTag) {
            const path = this.selectedTag;
            this.selectedTag = undefined;
            this.inspector.select(undefined);
            this.changed(removeMonitor(this.canvas, path), `${liveLabel(path)} removed from the live bar`);
        } else if (this.selectedWire) {
            this.deleteWire(this.selectedWire);
        } else if (this.selected) {
            this.deletePart(this.selected);
        }
    }

    protected deletePart(id: string): void {
        const label = partDef(this.canvas.nodes.find(n => n.id === id)?.part ?? '')?.label;
        const result = removePart(this.canvas, id);
        if ('reason' in result) {
            this.refuse(result.reason);
            return;
        }
        if (this.selected === id) {
            this.selected = undefined;
            this.inspector.select(undefined);
        }
        this.changed(result.canvas, `${label ?? id} deleted`);
        this.node.focus();      // React Flow's node had the focus and is gone; Ctrl+Z still means the canvas
    }

    protected deleteWire(wire: CanvasWire): void {
        this.selectedWire = undefined;
        this.changed(removeWire(this.canvas, wire), `wire from ${this.labelOf(wire.from.node)} to ${this.labelOf(wire.to.node)} deleted`);
        this.node.focus();
    }

    protected labelOf(id: string): string {
        return partDef(this.canvas.nodes.find(n => n.id === id)?.part ?? '')?.label ?? id;
    }

    protected changed(next: Canvas, summary: string, undoable = true): void {
        if (undoable) {
            this.histories.canvas.record({ from: this.canvas, to: next, summary });
        }
        this.canvas = next;
        this.syncNodes();
        // V8 (frame 24): the Twist's Inspector names what each leg drives; a wire added, moved or undone changes it.
        const board = this.canvas.nodes.find(n => partDef(n.part)?.kind === 'board');
        if (board && this.selected === board.id) {
            this.select(board.id);
        }
        this.update();
        this.onDidChangeEmitter.fire();
        if (!this.folder) {
            return;
        }
        const folder = this.folder;
        const snapshot = this.canvas;
        this.enqueuePersistence(() => this.setups.writeCanvas(folder, snapshot), 'canvas not saved');
        this.pendingSummary = this.pendingSummary ? `${this.pendingSummary}; ${summary}` : summary;
        clearTimeout(this.commitTimer);
        this.commitTimer = setTimeout(() => this.commitNow(), COMMIT_AFTER_MS);
    }

    protected enqueuePersistence(operation: () => Promise<void>, failure: string): void {
        this.persistence = this.persistence.then(operation).catch(e => console.error(failure, e));
    }

    protected commitNow(exclude: string[] = []): void {
        clearTimeout(this.commitTimer);
        if (!this.pendingSummary || !this.folder) {
            return;
        }
        const folder = this.folder;
        const summary = `canvas: ${this.pendingSummary}`;
        this.pendingSummary = undefined;
        this.enqueuePersistence(() => this.setups.commitEvent(folder, 'canvas', summary, exclude), 'canvas not committed');
    }

    protected refuse(reason: string): void {
        this.refusal = reason;
        clearTimeout(this.refusalTimer);
        this.refusalTimer = setTimeout(() => { this.refusal = ''; this.update(); }, 4000);
        this.update();
    }

    protected onDrop = (event: React.DragEvent) => {
        const part = event.dataTransfer.getData(PART_MIME);
        if (!part) {
            return;
        }
        event.preventDefault();
        event.stopPropagation();
        const at = this.flow?.screenToFlowPosition({ x: event.clientX, y: event.clientY }) ?? { x: 40, y: 40 };
        this.addPartAt(part, at);
    };

    /**
     * F1 (Q176): adds a part, at a point or at its default spot beside the board: a source
     * to its left (HIGH), loads to its right (LOW1), one under the other. Returns the
     * refusal sentence, shown on the canvas too, or undefined when the part was added.
     */
    addPartAt(part: string, at?: { x: number; y: number }): string | undefined {
        const result = addPart(this.canvas, part, (at ?? this.defaultSpot(part)).x, (at ?? this.defaultSpot(part)).y);
        if ('reason' in result) {
            this.refuse(result.reason);
            return result.reason;
        }
        this.changed(result.canvas, `${partDef(part)!.label} added`);
        if (!at) {      // placed out of sight, perhaps: bring the whole setup into view
            setTimeout(() => this.flow?.fitView({ padding: 0.25, maxZoom: 1.2, duration: 200 }), 50);
        }
        return undefined;
    }

    /**
     * F3 (Q173b): the bench's 30 V source on HIGH and 33 Ω on LOW1, wired, as one canvas dot.
     * Windows rush: from the Lab, the canvas may have been created just now: wait until it is drawn from setup.yaml
     * (else it has no board yet and nothing happened); returns a sentence when nothing could be added.
     */
    async addBenchSourceAndLoad(): Promise<string | undefined> {
        for (const end = Date.now() + 15000; !this.drawn && Date.now() < end;) {
            await new Promise(resolve => setTimeout(resolve, 100));
        }
        if (!this.canvas.nodes.some(n => partDef(n.part)?.kind === 'board')) {
            return this.drawn ? 'The canvas has no board to wire the bench to.' : 'The canvas is not loaded yet: open Design once, then try again.';
        }
        const next = withBenchSourceAndLoad(this.canvas, (part, canvas) => this.defaultSpot(part, canvas));
        if (next !== this.canvas) {
            this.changed(next, 'bench source and load');
            setTimeout(() => this.flow?.fitView({ padding: 0.25, maxZoom: 1.2, duration: 200 }), 50);
        }
        return undefined;
    }

    protected defaultSpot(part: string, canvas: Canvas = this.canvas): { x: number; y: number } {
        const kind = partDef(part)?.kind;
        const board = canvas.nodes.find(n => partDef(n.part)?.kind === 'board');
        const bx = board?.x ?? 300, by = board?.y ?? 40;
        const same = canvas.nodes.filter(n => partDef(n.part)?.kind === kind).length;
        if (kind === 'source') {
            return { x: bx - 260, y: by + 30 * same };
        }
        if (kind === 'load') {
            return { x: bx + 340, y: by + 120 * same };
        }
        return { x: bx, y: by + 220 };
    }

    /**
     * Accepts a part on dragenter and dragover. Theia's frontend sets `dropEffect = 'none'` on the
     * whole document (frontend-application.js) after this handler, which makes Chromium cancel
     * the drop; stopping the event here keeps the 'copy'. Hand-built DragEvents never showed it.
     */
    protected onDragOver = (event: React.DragEvent) => {
        if (event.dataTransfer.types.includes(PART_MIME)) {
            event.preventDefault();
            event.stopPropagation();
            event.dataTransfer.dropEffect = 'copy';
        }
    };

    protected endOf = (c: Connection | Edge) => ({
        a: { node: c.source, port: c.sourceHandle ?? '' },
        b: { node: c.target, port: c.targetHandle ?? '' },
    });

    protected isValidConnection = (c: Connection | Edge) => {
        const { a, b } = this.endOf(c);
        const result = connect(this.canvas, a, b, this.movingWire);
        if ('reason' in result) {
            this.refusal = result.reason;      // shown if the wire is dropped there
            return false;
        }
        this.refusal = '';
        return true;
    };

    protected onConnect = (c: Connection) => {
        const { a, b } = this.endOf(c);
        const result = connect(this.canvas, a, b, this.movingWire);
        this.refusal = '';
        if ('reason' in result || result.canvas === this.canvas) {
            return;
        }
        this.selectedWire = undefined;
        this.changed(result.canvas, `${this.labelOf(a.node)} ${result.moved ? 'rewired' : 'wired'} to ${this.labelOf(b.node)}`);
    };

    /** #57: dragging a wire's end to another port moves it; dropped anywhere else, it stays. */
    protected onReconnectStart = (_: unknown, edge: Edge) => {
        this.refusal = '';
        this.movingWire = this.wireOf(edge);
    };

    protected onReconnectEnd = () => {
        this.movingWire = undefined;
        this.onConnectEnd();
    };

    protected wireOf(edge: Edge): CanvasWire {
        const { a, b } = this.endOf(edge);
        return { from: a, to: b };
    }

    protected onEdgesChange = (changes: EdgeChange[]) => {
        for (const ch of changes) {
            if (ch.type === 'select') {
                const wire = this.canvas.wires[Number(ch.id.slice(1))];
                if (ch.selected) {
                    this.selectedWire = wire;
                } else if (wire && this.selectedWire && sameWire(wire, this.selectedWire)) {
                    this.selectedWire = undefined;
                }
            }
        }
        this.update();
    };

    protected openMenu(event: MouseEvent | React.MouseEvent, target: { part?: string; wire?: CanvasWire }): void {
        event.preventDefault();
        event.stopPropagation();
        const box = this.node.querySelector('.ownstudio-canvas')!.getBoundingClientRect();
        this.menu = { ...target, x: event.clientX - box.x, y: event.clientY - box.y };
        this.update();
    }

    protected renderMenu(): React.ReactNode {
        const menu = this.menu;
        if (!menu) {
            return undefined;
        }
        const board = !!menu.part && partDef(this.canvas.nodes.find(n => n.id === menu.part)?.part ?? '')?.kind === 'board';
        return <div className='ownstudio-canvas-menu' role='menu' style={{ left: menu.x, top: menu.y }}>
            <button role='menuitem' disabled={board} title={board ? 'A setup has one board.' : undefined} onClick={() => {
                this.menu = undefined;
                if (menu.wire) { this.deleteWire(menu.wire); } else if (menu.part) { this.deletePart(menu.part); }
            }}>Delete {menu.wire ? 'wire' : this.labelOf(menu.part!)}<kbd>Del</kbd></button>
            {menu.part && !board && <button role='menuitem' data-menu='edit-value' onClick={() => this.startEdit(menu.part!)}>
                Edit value<kbd>Double-click</kbd></button>}
        </div>;
    }

    protected onConnectEnd = () => {
        if (this.refusal) {
            this.refuse(this.refusal);
        }
    };

    protected onNodesChange = (changes: NodeChange<Node<PartData>>[]) => {
        this.rfNodes = applyNodeChanges(changes, this.rfNodes);
        for (const ch of changes) {
            if (ch.type === 'select' && ch.selected) {
                this.select(ch.id);
            } else if (ch.type === 'select' && this.selected === ch.id) {
                this.selected = undefined;
                this.inspector.select(undefined);
            }
        }
        this.update();
    };

    protected onNodeDragStop = (_: unknown, node: Node<PartData>) => {
        const at = this.canvas.nodes.find(n => n.id === node.id);
        if (at?.x === Math.round(node.position.x) && at?.y === Math.round(node.position.y)) {
            return;     // a click, not a move
        }
        const next = { ...this.canvas, nodes: this.canvas.nodes.map(n => n.id === node.id ? { ...n, x: Math.round(node.position.x), y: Math.round(node.position.y) } : n) };
        this.changed(next, `${node.data.def.label} moved`);
    };

    /** W2: a probe on the live bar, selected on the canvas; the Inspector names it. */
    protected selectTag(path: string): void {
        this.selectedTag = path;
        this.selected = this.selectedWire = undefined;
        this.rfNodes = this.rfNodes.map(n => n.selected ? { ...n, selected: false } : n);
        this.syncNodes();
        this.inspectProbe(path);
        this.update();
    }

    selectProbe(path: string): void {
        this.selectTag(path);
    }

    /** Frame 33: the live bar's value in the Inspector: its object, its period, how it is shown, its limit line. */
    protected inspectProbe(path: string): void {
        const probe = liveBarProbes(this.canvas).find(p => p.object === path);
        if (!probe) {
            this.inspector.select(undefined);
            return;
        }
        const limit = liveLimit(path, this.canvas, this.definition?.port_ratings);
        const rows: InspectorRow[] = [['Data object', path], ['Read every', `${LIVE_PERIOD_MS} ms`], ['Shown as', SHOW_LABEL[showOf(probe)]],
            ['Limit line', limit ? `${eng(limit.value, limit.unit)} (${limit.origin})` : 'none known']];
        const editors: InspectorEditor[] = [{
            field: 'Shown as', key: 'show', choices: Object.values(SHOW_LABEL),
            apply: (text: string) => {
                const show = showFromLabel(text);
                if (!show) {
                    return { ok: false, reason: `${text} is not a way to show a value.` };
                }
                if (show !== showOf(probe)) {
                    this.changed(setShow(this.canvas, path, show), `${probe.label} shown as ${text}`);
                    this.inspectProbe(path);
                }
                return { ok: true, value: 0 };
            },
        }];
        this.inspector.select(`Live bar value · ${probe.label}`, rows, [], editors, `probe:${path}`);
    }

    protected select(id: string): void {
        this.selectedTag = undefined;
        this.selected = id;
        const node = this.canvas.nodes.find(n => n.id === id);
        const def = node && partDef(node.part);
        if (node && def) {
            const { rows, back } = this.valueRows(node);
            if (def.kind === 'load' && node.part === 'resistor') {
                rows.push([`Power at ${LOAD_VOLTAGE} V`, eng(loadPower(node.values?.ohm ?? def.values[0].default), 'W')]);
            }
            if (def.kind === 'board') {
                // V8 (frame 24): what each leg drives, and LEG2's phase shift from setup_routine().
                rows.push(...legRows(this.canvas, this.reading?.legs.LEG2.phaseShift.value));
            }
            // V4 (Q257): the source's and the loads' values are typed here; the board's L and C belong to the Design sheets.
            const editors: InspectorEditor[] = def.kind === 'board' ? [] : def.values.map(v => ({
                field: v.label, key: v.key, apply: (text: string) => this.applyValue(id, v.key, text),
            }));
            const actions = [...back];
            if (INSTRUMENT_PARTS[node.part]) {
                this.driverRows(node, rows, editors, actions);
            }
            this.inspector.select(def.label, rows, actions, editors, id);
        }
    }

    /**
     * W5 (decision log note on Q98): an instrument's driver, in its Inspector: none (the person is asked),
     * SCPI with its address, or a Python file of the setup; Test asks the instrument who it is.
     */
    protected driverRows(node: CanvasNode, rows: InspectorRow[], editors: InspectorEditor[], actions: InspectorAction[]): void {
        const driver: InstrumentDriver = node.driver ?? { kind: 'none' };
        rows.push(['Driver', driverLabel(driver)]);
        editors.push({ field: 'Driver', key: 'driver', choices: [...DRIVER_CHOICES],
            apply: (text: string) => this.applyDriver(node.id, { ...driver, kind: driverKind(text) }) });
        if (driver.kind === 'python') {
            rows.push(['File', driver.file ?? '']);
            editors.push({ field: 'File', key: 'driver-file', apply: (text: string) => {
                const file = text.trim();
                if (!/^ownstudio\/drivers\/[\w.\-]+\.py$/.test(file)) {
                    const result: ValueCheck = { ok: false, reason: 'A driver is a Python file of the setup, in ownstudio/drivers (ownstudio/drivers/my_load.py).' };
                    this.inspector.note('File', { kind: 'refused', text: result.reason });
                    return result;
                }
                return this.applyDriver(node.id, { ...driver, file });
            } });
        }
        if (driver.kind !== 'none') {
            rows.push(['Address', driver.address ?? '']);
            editors.push({ field: 'Address', key: 'driver-address', apply: (text: string) => {
                const link = addressLink(text);
                if (driver.kind === 'scpi' && !link.ok) {
                    this.inspector.note('Address', { kind: 'refused', text: link.reason });
                    return { ok: false, reason: link.reason };
                }
                const result = this.applyDriver(node.id, { ...driver, address: text.trim() });
                this.inspector.note('Address', link.ok && driver.kind === 'scpi' ? { kind: 'remark', text: `SCPI over the ${link.link}.` } : undefined);
                return result;
            } });
            actions.push({ label: 'Test', run: () => this.testDriver(node.id) });
        }
        rows.push(['In a sequence', driver.kind === 'none' ? 'the person is asked' : 'set by its driver on the board']);
    }

    protected applyDriver(nodeId: string, driver: InstrumentDriver): ValueCheck {
        const node = this.canvas.nodes.find(n => n.id === nodeId);
        if (!node) {
            return { ok: false, reason: 'That instrument is not on the canvas any more.' };
        }
        const was = node.driver ?? { kind: 'none' };
        const next: InstrumentDriver | undefined = driver.kind === 'none' ? undefined
            : { kind: driver.kind, ...(driver.address ? { address: driver.address } : {}), ...(driver.kind === 'python' && driver.file ? { file: driver.file } : {}) };
        if (JSON.stringify(next ?? { kind: 'none' }) !== JSON.stringify(was)) {
            const label = partDef(node.part)?.label ?? node.part;
            const summary = was.kind !== (next?.kind ?? 'none')
                ? `${label} driver ${driverLabel(was)} → ${driverLabel(next)}`
                : `${label} driver ${next?.address ?? next?.file ?? ''}`.trim();
            this.changed({ ...this.canvas, nodes: this.canvas.nodes.map(n => {
                if (n !== node) {
                    return n;
                }
                const { driver: _old, ...rest } = n;
                return next ? { ...rest, driver: next } : rest;
            }) }, summary);
        }
        if (this.selected === nodeId) {
            this.select(nodeId);
        }
        return { ok: true, value: 0 };
    }

    /** Test: the instrument's answer to *IDN?, under the Driver field. */
    protected async testDriver(nodeId: string): Promise<void> {
        const node = this.canvas.nodes.find(n => n.id === nodeId);
        if (!node?.driver || !this.folder) {
            return;
        }
        this.inspector.note('Driver', { kind: 'remark', text: 'Asking the instrument who it is…' });
        try {
            const { identity } = await this.boardService.identifyInstrument(this.folder, node.part, node.driver);
            this.inspector.note('Driver', { kind: 'remark', text: `✓ ${identity}` });
        } catch (error) {
            const text = String((error as Error)?.message ?? error).replace(/^Error: /, '');
            this.inspector.note('Driver', { kind: 'refused', text: `${text}.`.replace(/\.\.$/, '.') });
        }
    }

    /**
     * V4 (frame 17): a value typed in the Inspector or on the node. A value the board's ratings refuse leaves
     * the canvas as it was and says why; an accepted one is a canvas change (Ctrl+Z undoes it), with a remark
     * when it is unusual. The sentence shows under the value in the Inspector.
     */
    applyValue(nodeId: string, key: string, text: string): ValueCheck {
        const field = partDef(this.canvas.nodes.find(n => n.id === nodeId)?.part ?? '')?.values.find(v => v.key === key)?.label ?? key;
        const result = checkValue(this.canvas, nodeId, key, text,
            { ratings: this.definition?.port_ratings, boardLabel: this.boardName() });
        if (!result.ok) {
            this.inspector.note(field, { kind: 'refused', text: result.reason });
            return result;
        }
        const node = this.canvas.nodes.find(n => n.id === nodeId)!;
        if (node.values?.[key] !== result.value) {
            const summary = valueSummary(this.canvas, nodeId, key, result.value);
            this.changed({ ...this.canvas, nodes: this.canvas.nodes.map(n => n === node ? { ...n, values: { ...n.values, [key]: result.value } } : n) },
                summary);
        }
        if (this.selected === nodeId) {
            this.select(nodeId);
        }
        this.inspector.note(field, result.remark ? { kind: 'remark', text: result.remark } : undefined);
        return result;
    }

    /** "Twist", as the ratings sentences name the board. */
    protected boardName(): string {
        const board = this.canvas.nodes.find(n => partDef(n.part)?.kind === 'board');
        return (board && partDef(board.part)?.label.split(' ')[0]) ?? 'board';
    }

    /** V4: a double-click on a node's value, or Edit value in its menu, types it on the node. */
    startEdit(nodeId: string, key?: string): void {
        const node = this.canvas.nodes.find(n => n.id === nodeId);
        const def = node && partDef(node.part);
        if (!node || !def || def.kind === 'board' || this.level !== 'setup') {
            return;
        }
        this.menu = undefined;
        this.selected = nodeId;
        this.select(nodeId);
        this.editing = { node: nodeId, key: key ?? def.values[0].key, refused: false };
        this.syncNodes();
        this.update();
    }

    protected finishEdit(nodeId: string, key: string, text: string | undefined): void {
        if (!this.editing || this.editing.node !== nodeId || this.editing.key !== key) {
            return;
        }
        if (text === undefined) {
            this.editing = undefined;
            const field = partDef(this.canvas.nodes.find(n => n.id === nodeId)?.part ?? '')?.values.find(v => v.key === key)?.label;
            if (field) {
                this.inspector.note(field, undefined);
            }
        } else {
            const result = this.applyValue(nodeId, key, text);
            if (result.ok) {
                this.editing = undefined;
            } else {
                // Refused: the typed text stays, marked, until it is corrected or Esc gives up.
                this.editing = { node: nodeId, key, refused: true };
                this.refuse(result.reason);
            }
        }
        this.syncNodes();
        this.update();
        if (!this.editing) {
            this.node.focus();
        }
    }

    /** A node's values for the Inspector; on the board, each what-if is marked and one action puts the board's values back (V3). */
    protected valueRows(node: CanvasNode): { rows: InspectorRow[]; back: InspectorAction[] } {
        const def = partDef(node.part)!;
        const list = def.kind === 'board' ? this.whatIfs(node.values) : [];
        const rows = def.values.map((v): InspectorRow => {
            const w = list.find(candidate => candidate.key === v.key);
            const shown = eng(node.values?.[v.key] ?? v.default, v.unit);
            return w ? [v.label, shown, `What-if: the ${def.label} has ${eng(w.board, w.unit)}.`] : [v.label, shown];
        });
        const back: InspectorAction[] = list.length ? [{
            label: list.length > 1 ? 'Back to the board\'s values' : 'Back to the board\'s value',
            run: () => void this.backToBoard(list).catch(error => this.refuse(String(error instanceof Error ? error.message : error))),
        }] : [];
        return { rows, back };
    }

    protected openInside = (_event: React.MouseEvent, node: Node<PartData>): void => {
        if (node.data.def.kind !== 'board') {
            return;
        }
        if (!this.inside) {
            this.refuse('The board has no inside view.');
            return;
        }
        this.level = 'inside';
        this.selected = undefined;
        this.syncNodes();
        this.insideSelection = undefined;
        this.inspector.select(undefined);
        this.update();
    };

    /** W7: a requirement clicked in the Design panel: the inside view, its block selected. */
    protected revealBlock(block: string): void {
        if (!this.inside || !this.inside.blocks.some(b => b.id === block)) {
            return;
        }
        if (this.level !== 'inside') {
            this.level = 'inside';
            this.selected = undefined;
            this.syncNodes();
        }
        this.selectInside(block as InsideBlockId);
    }

    protected closeInside = (): void => {
        this.level = 'setup';
        this.insideSelection = undefined;
        if (this.selected) {
            this.select(this.selected);
        } else {
            this.inspector.select(undefined);
        }
        this.update();
    };

    /** The workbench buttons of an Inspector; `sheet` is the design sheet Design opens on (Q185: the power block's output filter). */
    protected actions(sheet?: { id: string; label: string }): InspectorAction[] {
        const action = (label: string, workbench: WorkbenchId): InspectorAction => ({
            label: workbench === 'design' && sheet ? `${label}: ${sheet.label}` : label,
            run: async () => {
                const target = WORKBENCHES.find(candidate => candidate.id === workbench)!;
                await this.commands.executeCommand(commandId(target));
                if (workbench === 'design' && sheet) {
                    await this.design.ready();
                    this.design.select(sheet.id);
                }
            },
        });
        return [action('Design', 'design'), action('Code', 'code'), action('Tests', 'lab')];
    }

    /** V5 (frames 18, 19): the board's settings a block shows, each with its origin; a custom setup says so first. */
    protected settingRows(id: InsideBlockId): InspectorRow[] {
        const reading = this.reading;
        if (!reading || !['power', 'driver', 'controller'].includes(id)) {
            return [];
        }
        if (!reading.found) {
            return [{ setting: { label: 'Settings', value: 'custom setup', origin: 'computed',
                note: 'main.cpp has no setup_routine(), so OwnStudio cannot read the board\'s settings. They are not shown, and they cannot be changed here.' } }];
        }
        const rows = id === 'driver' ? driverRows(reading, this.definition) : id === 'controller' ? controllerRows(reading, this.definition)
            : powerRows(reading, this.definition);
        return rows.map(setting => ({ setting }));
    }

    /** V6: a field (or a list) for each setting the canvas may change, and "Use the board's default" under one the code sets. */
    protected settingEditors(rows: InspectorRow[]): InspectorEditor[] {
        return rows.filter((r): r is { setting: SettingRow } => !Array.isArray(r) && 'setting' in r && !!r.setting.edit).map(({ setting }) => {
            const edit = setting.edit!;
            return {
                field: setting.label, key: edit.key, choices: edit.choices,
                apply: (text: string): ValueCheck => {
                    const change = settingChange(edit, text, this.definition);
                    if ('reason' in change) {
                        this.inspector.note(setting.label, { kind: 'refused', text: change.reason });
                        return { ok: false, reason: change.reason };
                    }
                    if (text.trim() === edit.text && setting.origin === 'code') {
                        return { ok: true, value: 0 };
                    }
                    this.inspector.note(setting.label, undefined);
                    void this.applySetting(setting.label, change);
                    return { ok: true, value: 0 };
                },
                reset: edit.reset && setting.origin === 'code' && edit.key !== 'mode' && edit.key !== 'period' ? {
                    label: edit.reset,
                    run: () => void this.applySetting(setting.label, { key: edit.key, legs: edit.legs, value: 'default' }),
                } : undefined,
            };
        });
    }

    /** W9: the linked board's Sensors group; undefined with no board linked. */
    protected boardCalibration(): BoardCalibration {
        const link = this.board.link;
        return link ? (link.sensors ?? null) : undefined;
    }

    protected shownCalibration: string | undefined;
    protected shownFault = '';
    protected shownLoad = '';
    protected shownTimingImage = false;

    /** T3: the critical task's load against the period the code states. */
    protected loadGauge(): Gauge {
        return loadGauge(this.board.link?.load, this.reading?.period.value, !!this.board.link);
    }

    protected calibrationChanged(): void {
        const key = JSON.stringify(this.boardCalibration() ?? String(this.boardCalibration()));
        if (!this.definition || key === this.shownCalibration) {
            return;
        }
        this.shownCalibration = key;
        this.inside = insideModel(this.definition, this.boardCalibration());
        if (this.level === 'inside' && this.insideSelection === 'measurement') {
            this.showInside('measurement');
        }
    }

    /** Fills the Inspector with a block of the inside view; false when there is no such block. */
    protected showInside(id: InsideBlockId): boolean {
        const block = this.inside?.blocks.find(candidate => candidate.id === id);
        if (!block) {
            return false;
        }
        this.insideSelection = id;
        // V10: with the Simulation checklist selected, the block's chip in words first (frame 22).
        const chip = this.chips()?.[id];
        const settings: InspectorRow[] = [...(chip?.rows ?? []), ...this.settingRows(id)];
        // W7 (frame 30): the block's requirements first, each with its verdict and its record.
        const required: InspectorRow[] = requirementRows(this.requirements.current, id).map(requirement => ({ requirement }));
        const editors = this.settingEditors(settings);
        if (this.stale && settings.length) {
            settings.push(['main.cpp', staleSentence(this.stale)]);
        }
        if (id === 'power') {
            // Frame 20: the power stage's L and C as the canvas has them (a what-if marked), then board.yaml's own.
            const board = this.canvas.nodes.find(n => partDef(n.part)?.kind === 'board');
            const { rows, back } = board ? this.valueRows(board) : { rows: [], back: [] };
            const at = block.details.findIndex(row => row[0] === 'Output filter');
            const details: InspectorRow[] = at < 0 ? [...block.details, ...rows] : [...block.details.slice(0, at), ...rows, ...block.details.slice(at)];
            this.inspector.select(block.label, [...required, ...details, ...settings], [...back, ...this.actions({ id: 'output_filter', label: 'Output filter' })],
                editors);
        } else if (id === 'controller') {
            // T3 (frame T-1): the load, live from the board, after the control period
            const gauge = this.loadGauge();
            const load = this.board.link?.load;
            const live: InspectorRow[] = load ? [['Load, worst', `${load.max_us.toFixed(1)} µs${gauge.percent !== undefined ? ` · ${gauge.percent} %` : ''}`],
                ['Lost periods', String(load.lost)]] : this.board.link ? [['Load', 'no data from this firmware']] : [];
            this.inspector.select(block.label, [...required, ...settings, ...live, ...block.details], this.actions(), editors);
        } else {
            // W18 (#122): the measurement block's sensors as tiles, last.
            const sensors: InspectorRow[] = block.sensors ? [{ sensors: block.sensors }] : [];
            this.inspector.select(block.label, [...required, ...block.details, ...settings, ...sensors], this.actions(), editors);
        }
        return true;
    }

    protected selectInside = (id: InsideBlockId): void => {
        if (!this.showInside(id)) {
            return;
        }
        this.shell.expandPanel('right');
        this.shell.rightPanelHandler.activate(this.inspector.id);
        this.update();
    };

    protected renderInside(label: string | undefined): React.ReactNode {
        const model = this.inside!;
        // F10: one coordinate system for blocks, arrows and sides, scaled uniformly (see insideLayout).
        const layout = insideLayout(model);
        const path = (points: [number, number][]) => 'M' + points.map(([x, y]) => `${x} ${y}`).join(' L');
        const { power, control } = layout.sides;
        const chips = this.chips();
        // W7 (frame 30): requirement badges, where no fidelity chip takes the place (the Simulation checklist's).
        const badges = chips ? {} : blockBadges(this.requirements.current);
        return <div className={'ownstudio-canvas ownstudio-canvas-inside' + (this.stale ? ' ownstudio-code-stale' : '')} data-canvas-level='inside'
            data-selected-block={this.insideSelection ?? ''} data-code-stale={this.stale ? this.stale.line : undefined}>
            <div className='ownstudio-inside-breadcrumb'><button onClick={this.closeInside}>Setup</button><span>›</span>
                <b>{model.boardLabel}</b><span>› inside</span></div>
            {this.stale && <div className='ownstudio-canvas-stale' role='status'>{staleSentence(this.stale)}</div>}
            <svg className='ownstudio-inside-view' viewBox={`0 0 ${INSIDE_VIEW.width} ${INSIDE_VIEW.height}`}
                preserveAspectRatio='xMidYMid meet'>
                <defs>
                    <marker id='ownstudio-signal-arrow' markerWidth='13' markerHeight='12' refX='13' refY='6' orient='auto' markerUnits='userSpaceOnUse'>
                        <path d='M0 0 L13 6 L0 12z' fill='#6bb3e3' />
                    </marker>
                    <pattern id='ownstudio-hatch' width='8' height='8' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'>
                        <rect width='8' height='8' fill='#202b29' /><line x1='0' y1='0' x2='0' y2='8' stroke='#3c4d49' strokeWidth='3' />
                    </pattern>
                    <marker id='ownstudio-energy-arrow' markerWidth='13' markerHeight='12' refX='13' refY='6' orient='auto' markerUnits='userSpaceOnUse'>
                        <path d='M0 0 L13 6 L0 12z' fill='#f08a4b' />
                    </marker>
                </defs>
                <rect className='ownstudio-inside-side ownstudio-inside-power' x={power.x} y={power.y} width={power.width} height={power.height} rx='8' />
                <text className='ownstudio-inside-side-label ownstudio-inside-power' x={power.x + 10} y={power.y + 14}>POWER SIDE · power ground</text>
                <rect className='ownstudio-inside-side ownstudio-inside-control' x={control.x} y={control.y} width={control.width} height={control.height} rx='8' />
                <text className='ownstudio-inside-side-label ownstudio-inside-control' x={control.x + control.width - 10} y={control.y + 14}
                    textAnchor='end'>CONTROL SIDE · digital ground</text>
                {layout.barrier && <g data-barrier>
                    <line className='ownstudio-isolation' x1={layout.barrier[0]} y1={layout.barrier[1]} x2={layout.barrier[2]} y2={layout.barrier[3]} />
                    <text className='ownstudio-inside-svg-label' x={layout.barrier[0]} y={layout.barrier[1] - 8} textAnchor='middle'>isolation barrier</text>
                </g>}
                {layout.energy.map(arrow => <path key={`e-${arrow.from}-${arrow.to}`} className='ownstudio-energy' data-energy={`${arrow.from}-${arrow.to}`}
                    d={path(arrow.points)} markerEnd='url(#ownstudio-energy-arrow)' />)}
                {layout.signals.map(arrow => <g key={`s-${arrow.from}-${arrow.to}`}>
                    <path className='ownstudio-signal' data-signal={`${arrow.from}-${arrow.to}`} d={path(arrow.points)}
                        markerEnd='url(#ownstudio-signal-arrow)' />
                    {arrow.label && arrow.labelAt && <text className='ownstudio-inside-svg-label' x={arrow.labelAt[0]} y={arrow.labelAt[1]}
                        textAnchor='start'>{arrow.label}</text>}
                </g>)}
                {layout.blocks.map(rect => {
                    const block = model.blocks.find(b => b.id === rect.id)!;
                    const chip = chips?.[rect.id];
                    const gauge = rect.id === 'controller' && !chip ? this.loadGauge() : undefined;
                    const badge = gauge?.badge ? { text: gauge.badge, colour: GAUGE_COLOUR[gauge.level], state: gauge.level, count: 0, stale: false, load: gauge.hover }
                        : badges[rect.id];
                    const chipWidth = chip ? chip.text.length * 7 + 16 : badge ? badge.text.length * 7 + 16 : 0;
                    return <g key={rect.id} data-block={rect.id} role='button' data-fidelity={chip?.fidelity ?? ''} data-chip={chip?.text ?? ''}
                        className={'ownstudio-inside-block' + (this.insideSelection === rect.id ? ' selected' : '')}
                        onClick={() => this.selectInside(rect.id)}>
                        <rect x={rect.x} y={rect.y} width={rect.width} height={rect.height} rx='8' />
                        <text className='ownstudio-inside-block-label' x={rect.x + 14} y={rect.y + rect.height / 2 + 5}>{block.label}</text>
                        {block.id === 'power' && !chip && !badge && <text className='ownstudio-inside-block-ports' x={rect.x + rect.width - 12}
                            y={rect.y + rect.height / 2 + 4} textAnchor='end'>{model.ports.join(' · ')}</text>}
                        {chip && <g className='ownstudio-inside-chip'>
                            <rect x={rect.x + rect.width - 8 - chipWidth} y={rect.y + rect.height / 2 - 9} width={chipWidth} height={18} rx={9}
                                style={{ fill: FIDELITY_COLOUR[chip.fidelity], stroke: 'none' }} />
                            <text x={rect.x + rect.width - 8 - chipWidth / 2} y={rect.y + rect.height / 2 + 4} textAnchor='middle'
                                style={{ fill: '#16211f', font: "600 11px 'JetBrains Mono', monospace" }}>{chip.text}</text>
                        </g>}
                        {badge && 'load' in badge && <g className='ownstudio-inside-chip ownstudio-load-badge' data-load-badge={badge.text}
                            data-load-level={badge.state}>
                            <title>{badge.load}</title>
                            <rect x={rect.x + rect.width - 8 - chipWidth} y={rect.y + rect.height / 2 - 9} width={chipWidth} height={18} rx={9}
                                style={{ fill: badge.colour, stroke: 'none' }} />
                            <text x={rect.x + rect.width - 8 - chipWidth / 2} y={rect.y + rect.height / 2 + 4} textAnchor='middle'
                                style={{ fill: '#16211f', font: "600 11px 'JetBrains Mono', monospace" }}>{badge.text}</text>
                        </g>}
                        {badge && !('load' in badge) && <g className='ownstudio-inside-chip ownstudio-requirement-badge' data-requirement-badge={badge.text}
                            data-requirement-state={badge.state} data-requirement-stale={badge.stale ? 'true' : undefined}>
                            <title>{`${badge.count} requirement${badge.count > 1 ? 's' : ''}${badge.stale ? ', the setup changed since a record' : ''}`}</title>
                            <rect x={rect.x + rect.width - 8 - chipWidth} y={rect.y + rect.height / 2 - 9} width={chipWidth} height={18} rx={9}
                                style={{ fill: badge.colour, stroke: 'none' }} />
                            <text x={rect.x + rect.width - 8 - chipWidth / 2} y={rect.y + rect.height / 2 + 4} textAnchor='middle'
                                style={{ fill: '#16211f', font: "600 11px 'JetBrains Mono', monospace" }}>{badge.text}</text>
                        </g>}
                    </g>;
                })}
            </svg>
            <span className='ownstudio-canvas-label'>{label}</span>
        </div>;
    }

    protected render(): React.ReactNode {
        const label = WORKBENCH_SLOTS.find(w => w.id === this.workbench)?.label;
        if (!this.folder) {
            return <div className='ownstudio-canvas'>
                <div className='ownstudio-canvas-empty'>
                    <div className='ownstudio-panel-head'>Setup canvas</div>
                    <p className='ownstudio-muted'>The setup's source, Twist and load appear here, the same in every workbench.</p>
                </div>
                <span className='ownstudio-canvas-label'>{label}</span>
            </div>;
        }
        if (this.level === 'inside' && this.inside) {
            return this.renderInside(label);
        }
        const fault = readFault(this.board.link?.safety);
        const boardIds = this.canvas.nodes.filter(n => partDef(n.part)?.kind === 'board').map(n => n.id);
        const tripped = (w: CanvasWire) => {
            const end = boardIds.includes(w.from.node) ? w.from : boardIds.includes(w.to.node) ? w.to : undefined;
            const names = end ? fault?.measurements.filter(name => MEASUREMENT_PORT[name] === end.port) ?? [] : [];
            return names.length ? `${names.join(', ')} trip` : undefined;
        };
        const edges: Edge[] = this.canvas.wires.map((w, i) => {
            const trip = tripped(w);
            return {
                id: `w${i}`, source: w.from.node, sourceHandle: w.from.port, target: w.to.node, targetHandle: w.to.port,
                className: trip ? 'ownstudio-wire ownstudio-wire-tripped' : 'ownstudio-wire',
                selected: !!this.selectedWire && sameWire(w, this.selectedWire), reconnectable: true, interactionWidth: 18,
                ...(trip ? { label: trip, labelBgPadding: [6, 2] as [number, number], labelBgBorderRadius: 8, data: { tripped: trip } } : {}),
            };
        });
        return <div className={'ownstudio-canvas' + (this.stale ? ' ownstudio-code-stale' : '')} onDrop={this.onDrop} onDragEnter={this.onDragOver} onDragOver={this.onDragOver} data-node-count={this.canvas.nodes.length}
            data-canvas-level='setup' data-selected-block={this.selected ?? ''} data-code-stale={this.stale ? this.stale.line : undefined}>
            <ReactFlowProvider>
                <ReactFlow<Node<PartData>, Edge> nodes={this.rfNodes} edges={edges} nodeTypes={NODE_TYPES}
                    connectionMode={ConnectionMode.Loose} isValidConnection={this.isValidConnection}
                    onConnect={this.onConnect} onConnectStart={() => { this.refusal = ''; }} onConnectEnd={this.onConnectEnd} onNodesChange={this.onNodesChange}
                    onEdgesChange={this.onEdgesChange} onReconnect={(_, c) => this.onConnect(c)} reconnectRadius={14}
                    onReconnectStart={this.onReconnectStart} onReconnectEnd={this.onReconnectEnd}
                    onNodeContextMenu={(e, n) => this.openMenu(e, { part: n.id })} onEdgeContextMenu={(e, edge) => this.openMenu(e, { wire: this.wireOf(edge) })}
                    onNodeDragStop={this.onNodeDragStop} onNodeDoubleClick={this.openInside} onInit={flow => { this.flow = flow; }}
                    fitView fitViewOptions={{ padding: 0.25, maxZoom: 1.2 }} minZoom={0.3} maxZoom={2}
                    proOptions={{ hideAttribution: true }} deleteKeyCode={null}
                    panActivationKeyCode={this.keysActive ? 'Space' : null} selectionKeyCode={this.keysActive ? 'Shift' : null}
                    multiSelectionKeyCode={this.keysActive ? 'Control' : null} zoomActivationKeyCode={this.keysActive ? 'Control' : null}>
                    <Background gap={18} size={1} color='rgba(255,255,255,0.12)' />
                </ReactFlow>
            </ReactFlowProvider>
            <span className='ownstudio-canvas-mapping'>src/main.cpp · setup_routine()</span>
            {this.stale && <div className='ownstudio-canvas-stale' role='status'>{staleSentence(this.stale)}</div>}
            {this.renderMenu()}
            {this.refusal && <div className='ownstudio-canvas-refusal' role='status'>{this.refusal}</div>}
            <span className='ownstudio-canvas-label'>{label}</span>
        </div>;
    }
}
