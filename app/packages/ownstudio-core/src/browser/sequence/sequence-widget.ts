// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): a sequence (`ownstudio/procedures/<name>.blockly`, SPEC §4) opens in
// the centre, drawn by Blockly with the sequence renderer. Every change is saved to the
// file within a second, so the sequence survives a reload; Theia reopens the tab.
// W4 (#90): a sequence of the eleven blocks shows its refusals and its generated Python
// (frame 27), and "Edit as Python" turns it into a procedure edited by hand (Q289); "Back to
// blocks" reads it again while every line is a block call.
import * as Blockly from 'blockly/core';
import * as BlocklyEnglish from 'blockly/msg/en';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import {
    ApplicationShell, BaseWidget, ConfirmDialog, Message, OpenerService, Widget, WidgetManager, codicon, open
} from '@theia/core/lib/browser';
import { MessageService } from '@theia/core/lib/common';
import { BinaryBuffer } from '@theia/core/lib/common/buffer';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import {
    BlocklyWorkspaceState, PROTOTYPE_PALETTE, STEPS_INPUT, SequenceNode, blockType, dump, fromWorkspaceState, plain
} from '../../common/sequence.js';
import {
    Problem, SEQUENCE_PALETTE, editedPython, sequenceBoard, sequenceProblems, sequencePythonMap
} from '../../common/sequence-steps.js';
import { ProcedureInfo, statusClass, statusText } from '../../common/procedure-protocol.js';
import { tripLabel } from '../../common/safety-fault.js';
import { ProcedureModel, RunExtras } from '../procedure-model.js';
import { PROCEDURE_WIDGET_ID } from '../procedure-widget.js';
import { CanvasState } from '../canvas-state.js';
import { RENDERER_NAME, justify, registerSequenceRenderer } from './sequence-renderer.js';
import { registerSequenceBlocks, showDriverNote, showRefusals } from './sequence-blocks.js';
import { driverNote } from '../../common/instruments.js';
import { SEQUENCE_WIDGET_ID } from './sequence-open.js';
import { SequenceConnectionChecker, SequenceDropLine } from './sequence-drag.js';

const SAVE_AFTER_MS = 300;
/** Each workspace's own shadow filter (#120): see inject(). */
let shadowIds = 0;

const THEME = () => Blockly.Theme.defineTheme('ownstudio-sequence', {
    name: 'ownstudio-sequence',
    base: Blockly.Themes.Classic,
    componentStyles: {
        workspaceBackgroundColour: '#1a2321',
        flyoutBackgroundColour: '#1a2321',
        flyoutOpacity: 1,
        scrollbarColour: '#33433f',
        scrollbarOpacity: 0.8,
    },
    fontStyle: { family: 'Inter, system-ui, sans-serif', size: 12 },
});

@injectable()
export class SequenceWidget extends BaseWidget {
    @inject(FileService) protected readonly files: FileService;
    @inject(CanvasState) protected readonly canvas: CanvasState;
    @inject(OpenerService) protected readonly openers: OpenerService;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    protected uri: URI;
    protected host: HTMLDivElement;
    protected problemNode: HTMLDivElement;
    protected workspace: Blockly.WorkspaceSvg | undefined;
    protected saved = '';
    protected saveTimer: ReturnType<typeof setTimeout> | undefined;
    protected settling = false;
    protected loading = false;
    /** W4: the toolbar, the refusals and the Generated Python panel (shown for a sequence of the eleven blocks). */
    protected bar: HTMLDivElement;
    protected refusalsNode: HTMLDivElement;
    protected pythonPanel: HTMLDivElement;
    protected pythonCode: HTMLPreElement;
    protected pythonButton: HTMLButtonElement;
    protected editButton: HTMLButtonElement;
    protected showPython = true;
    protected problems: Problem[] = [];
    protected python = '';
    /** After "Edit as Python" the file is gone: nothing is saved any more. */
    protected converted = false;
    protected palette: 'prototype' | 'blocks' = 'prototype';
    /** W4 round 3: Run on the board / on the simulator, the run's line in the tab, and the block each line comes from. */
    protected boardButton: HTMLButtonElement;
    protected simulatorButton: HTMLButtonElement;
    protected runNode: HTMLDivElement;
    protected linePaths: (string | undefined)[] = [];
    protected sequenceTitle = '';
    protected hasPower = false;

    @postConstruct()
    protected init(): void {
        this.title.iconClass = codicon('list-tree');
        this.title.closable = true;
        this.addClass('ownstudio-sequence');
        this.node.tabIndex = 0;
        this.problemNode = document.createElement('div');
        this.problemNode.className = 'ownstudio-problem ownstudio-sequence-problem';
        this.host = document.createElement('div');
        this.host.className = 'ownstudio-sequence-host';
        this.bar = document.createElement('div');
        this.bar.className = 'ownstudio-sequence-bar';
        this.pythonButton = this.button('Show the Python', () => this.togglePython());
        this.editButton = this.button('Edit as Python…', () => this.editAsPython());
        this.boardButton = this.button('Run on the board', () => this.run('board'));
        this.boardButton.classList.replace('secondary', 'main');
        this.boardButton.classList.add('ownstudio-run-ready');
        this.simulatorButton = this.button('Run on the simulator', () => this.run('simulator'));
        this.bar.append(this.boardButton, this.simulatorButton, this.pythonButton, this.editButton);
        this.runNode = document.createElement('div');
        this.runNode.className = 'ownstudio-sequence-run';
        this.refusalsNode = document.createElement('div');
        this.refusalsNode.className = 'ownstudio-sequence-refusals';
        this.pythonPanel = document.createElement('div');
        this.pythonPanel.className = 'ownstudio-sequence-python';
        const heading = document.createElement('div');
        heading.className = 'ownstudio-sequence-python-head';
        heading.textContent = 'Generated Python';
        this.pythonCode = document.createElement('pre');
        const note = document.createElement('div');
        note.className = 'ownstudio-sequence-python-note';
        note.textContent = 'Read-only here: the blocks write it. "Edit as Python" makes it a file you edit by hand; '
            + '"Back to blocks" reads it again while every line is a block call.';
        this.pythonPanel.append(heading, this.pythonCode, note);
        const body = document.createElement('div');
        body.className = 'ownstudio-sequence-body';
        body.append(this.host, this.pythonPanel);
        this.node.append(this.problemNode, this.bar, this.runNode, this.refusalsNode, body);
        this.toDispose.push(this.canvas.onDidChange(() => this.refresh()));
        this.toDispose.push(this.procedures.onDidChange(() => this.renderRun()));
        this.toDispose.push({ dispose: () => { this.flush(); this.workspace?.dispose(); } });
    }

    setFile(uri: URI): void {
        this.uri = uri;
        this.id = `${SEQUENCE_WIDGET_ID}:${uri}`;
        this.title.label = uri.path.name;
        this.title.caption = uri.path.fsPath();
    }

    protected override onAfterAttach(msg: Message): void {
        super.onAfterAttach(msg);
        if (!this.workspace) {
            this.inject();
            this.load();
        }
        this.resizeSoon();    // once the tab has its size
    }

    protected override onResize(msg: Widget.ResizeMessage): void {
        super.onResize(msg);
        this.fitBlockly();
    }

    /** Shown again (its tab chosen from the Lab's list): the blocks take the size the tab has now. */
    protected override onAfterShow(msg: Message): void {
        super.onAfterShow(msg);
        this.resizeSoon();
    }

    /** Fit Blockly to its area once the layout settles: after showing, or when the run line above it grows or goes. */
    protected resizeSoon(): void {
        requestAnimationFrame(() => this.fitBlockly());
    }

    /**
     * Blockly takes the size of its area, unless the tab is hidden (#120): sized to nothing, Blockly keeps a
     * scroll clamped to an empty view, and the blocks came back under the palette when the tab was shown again.
     */
    protected fitBlockly(): void {
        if (this.workspace && this.host.offsetWidth > 0 && this.host.offsetHeight > 0) {
            Blockly.svgResize(this.workspace);
        }
    }

    protected override onActivateRequest(msg: Message): void {
        super.onActivateRequest(msg);
        this.node.focus();
    }

    protected inject(): void {
        Blockly.setLocale(BlocklyEnglish as unknown as Record<string, string>);    // blockly/core has no messages of its own
        registerSequenceRenderer();
        registerSequenceBlocks();
        this.workspace = Blockly.inject(this.host, {
            renderer: RENDERER_NAME,
            theme: THEME(),
            toolbox: {
                kind: 'flyoutToolbox',
                contents: PROTOTYPE_PALETTE.map(node => ({ kind: 'block', type: blockType(node.kind), extraState: { text: node.text }, gap: 6 })),
            },
            plugins: {
                connectionChecker: SequenceConnectionChecker,
                connectionPreviewer: SequenceDropLine,
            },
            trashcan: false,
            sounds: false,
            zoom: { controls: false, wheel: false, startScale: 1 },
            move: { scrollbars: true, drag: true, wheel: true },
            grid: { spacing: 0, length: 0, colour: '#1a2321', snap: false },
        });
        // The layers' shadow (-3 px, 3 px, no blur, 40 % black): CSS drop-shadow() does not reach SVG shapes in Chromium.
        // #120: one filter per workspace, with its own id. With one id for all, url(#…) finds the first tab's filter;
        // while that tab is hidden (display: none) Chromium draws nothing for a shape that uses it, so a second
        // sequence showed its steps without their shapes and colours.
        const shadow = `ownstudio-seq-shadow-${++shadowIds}`;
        const defs = this.workspace.getParentSvg().querySelector('defs')
            ?? this.workspace.getParentSvg().insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'defs'), null);
        defs.insertAdjacentHTML('beforeend', `<filter id="${shadow}" x="-5%" y="-5%" width="110%" height="115%">`
            + '<feDropShadow dx="-3" dy="3" stdDeviation="0" flood-color="#000" flood-opacity="0.4"/></filter>');
        this.host.style.setProperty('--ownstudio-seq-shadow', `url(#${shadow})`);
        this.workspace.addChangeListener(event => this.changed(event));
        this.workspace.getFlyout()?.getWorkspace().addChangeListener(() => this.settleFlyout());
    }

    protected async load(): Promise<void> {
        const ws = this.workspace!;
        this.loading = true;
        try {
            const state = JSON.parse((await this.files.read(this.uri)).value) as BlocklyWorkspaceState;
            fromWorkspaceState(state);            // refuses a file that holds no sequence, with its reason
            Blockly.Events.disable();
            try {
                Blockly.serialization.workspaces.load(state, ws);
            } finally {
                Blockly.Events.enable();
            }
            this.saved = this.serialise();
            this.setProblem(undefined);
            this.usePalette(fromWorkspaceState(state).fields ? 'blocks' : 'prototype');
        } catch (error) {
            this.setProblem(`This sequence cannot be read: ${error instanceof Error ? error.message : error}`);
        } finally {
            this.loading = false;
        }
        await this.settle();
        ws.scroll(24, 24);
        this.settleFlyout();
    }

    protected button(label: string, run: () => void): HTMLButtonElement {
        const button = document.createElement('button');
        button.className = 'theia-button secondary ownstudio-sequence-button';
        button.textContent = label;
        button.addEventListener('click', run);
        return button;
    }

    /** The prototype's sequence keeps the prototype's palette (W0's test); a sequence of the eleven blocks gets theirs. */
    protected usePalette(palette: 'prototype' | 'blocks'): void {
        this.palette = palette;
        const nodes = palette === 'blocks' ? SEQUENCE_PALETTE : PROTOTYPE_PALETTE;
        this.workspace?.updateToolbox({
            kind: 'flyoutToolbox',
            contents: nodes.map(node => ({
                kind: 'block', type: blockType(node.kind), gap: 6,
                extraState: node.fields ? { text: node.text, fields: node.fields } : { text: node.text },
            })),
        });
    }

    protected setProblem(problem: string | undefined): void {
        this.problemNode.textContent = problem ?? '';
        this.problemNode.style.display = problem ? '' : 'none';
    }

    protected changed(event: Blockly.Events.Abstract): void {
        if (event.isUiEvent || this.loading) {
            return;
        }
        if (event.type === Blockly.Events.BLOCK_MOVE) {
            this.returnLooseBlocks(event as Blockly.Events.BlockMove);
        }
        this.settle();
    }

    /**
     * As in the prototype, a block dropped where no step can go does not stay there:
     * a new one from the palette goes away, a moved one goes back.
     */
    protected returnLooseBlocks(event: Blockly.Events.BlockMove): void {
        const ws = this.workspace!;
        const block = ws.getBlockById(event.blockId ?? '');
        const endOfDrag = (event.reason ?? []).includes('drag');
        if (!block || !endOfDrag || block.getParent() || block.type === blockType('seq') || ws.isDragging()) {
            return;
        }
        setTimeout(() => {
            if (!block.isDisposed() && !block.getParent()) {
                ws.undo(false);
            }
        });
    }

    /** After Blockly has drawn: even the right edges, draw again what changed, then save. */
    protected async settle(): Promise<void> {
        if (this.settling || !this.workspace) {
            return;
        }
        this.settling = true;
        try {
            await Blockly.renderManagement.finishQueuedRenders();
            for (let pass = 0; pass < 3; pass++) {
                const changed = justify(this.workspace);
                if (!changed.length) {
                    break;
                }
                changed.forEach(b => b.queueRender());
                await Blockly.renderManagement.finishQueuedRenders();
            }
        } finally {
            this.settling = false;
        }
        this.showTree();
        this.refresh();
        this.scheduleSave();
    }

    /** The blocks of the sequence by their place in the tree ("0.2.1"), as sequenceProblems() names them. */
    protected blocksByPath(): Map<string, Blockly.BlockSvg> {
        const out = new Map<string, Blockly.BlockSvg>();
        const top = this.workspace?.getTopBlocks(false).find(b => b.type === blockType('seq'));
        const walk = (first: Blockly.BlockSvg | null, path: number[]) => {
            let i = 0;
            for (let b = first; b; b = b.getNextBlock(), i++) {
                const here = [...path, i];
                out.set(here.join('.'), b);
                if (b.getInput(STEPS_INPUT)) {
                    walk(b.getInputTargetBlock(STEPS_INPUT) as Blockly.BlockSvg | null, here);
                }
            }
        };
        if (top) {
            out.set('', top);
            walk(top.getInputTargetBlock(STEPS_INPUT) as Blockly.BlockSvg | null, []);
        }
        return out;
    }

    /** W4: refusals on the blocks and in the list, the Python beside them. */
    protected refresh(): void {
        if (!this.workspace || this.converted) {
            return;
        }
        let tree: SequenceNode | undefined;
        try {
            tree = fromWorkspaceState(Blockly.serialization.workspaces.save(this.workspace) as BlocklyWorkspaceState);
        } catch {
            tree = undefined;
        }
        const definition = this.canvas.boardDefinition;
        const board = definition && sequenceBoard(definition, this.canvas.model);
        const blocks = tree?.fields !== undefined;
        this.node.classList.toggle('ownstudio-sequence-blocks', blocks);
        if (!tree || !blocks) {
            this.problems = [];
            this.python = '';
            this.node.dataset.problems = '[]';
            this.node.dataset.python = '';
            return;
        }
        if (!board) {
            this.problems = [];
            this.python = '';
            this.renderSide('Open a setup whose board offers sequence blocks to check the values and see the Python.');
            return;
        }
        this.problems = sequenceProblems(tree, board);
        const byPath = this.blocksByPath();
        for (const [path, block] of byPath) {
            showRefusals(block, this.problems.filter(p => p.path.join('.') === path));
            const node = (block as unknown as { ownstudio?: SequenceNode }).ownstudio;
            if (node?.kind === 'instr') {
                showDriverNote(block, driverNote(board.instruments[node.fields?.instrument ?? ''], node.fields?.setting));
            }
        }
        const generated = this.problems.length ? undefined
            : sequencePythonMap(tree, board, this.uri.path.base, tree.fields?.title || this.uri.path.name);
        this.python = generated?.text ?? '';
        this.linePaths = generated?.paths ?? [];
        this.sequenceTitle = tree.fields?.title || this.uri.path.name;
        this.hasPower = JSON.stringify(tree).includes('"kind":"power"');
        this.node.dataset.problems = JSON.stringify(this.problems);
        this.node.dataset.python = this.python;
        this.renderSide();
    }

    protected renderSide(notice?: string): void {
        this.refusalsNode.replaceChildren();
        const byPath = this.blocksByPath();
        if (this.problems.length) {
            const head = document.createElement('div');
            head.className = 'ownstudio-sequence-refusals-head';
            // #119: "captures and checks nothing" is the sequence's own refusal, not a value's
            const values = this.problems.filter(p => p.path.length || p.field).length;
            head.textContent = !values ? 'This sequence cannot run yet.'
                : values === 1 ? 'This sequence cannot run yet: one value is refused.'
                    : `This sequence cannot run yet: ${values} values are refused.`;
            this.refusalsNode.append(head);
            for (const problem of this.problems) {
                const block = byPath.get(problem.path.join('.'));
                const item = document.createElement('div');
                item.className = 'ownstudio-sequence-refusal';
                const what = document.createElement('b');
                what.textContent = block ? this.blockName(block) : 'The sequence';
                item.append(what, ` ${problem.sentence}`);
                item.addEventListener('click', () => {
                    if (block && !block.isDisposed()) {
                        block.select();
                        this.workspace?.centerOnBlock(block.id);
                    }
                });
                this.refusalsNode.append(item);
            }
        }
        this.refusalsNode.style.display = this.problems.length ? '' : 'none';
        this.pythonCode.replaceChildren(...(notice ? [document.createTextNode(notice)]
            : this.python ? highlight(this.python)
                : [document.createTextNode('The Python appears once every value is accepted.')]));
        this.pythonCode.classList.toggle('ownstudio-sequence-python-waiting', !this.python);
        this.pythonPanel.style.display = this.showPython ? '' : 'none';
        this.pythonButton.textContent = this.showPython ? 'Hide the Python' : 'Show the Python';
        this.editButton.disabled = !this.python;
        this.editButton.title = this.python ? '' : 'Every value must be accepted first.';
        this.renderRun();
        this.resizeSoon();
    }

    /** This sequence's run, if the one in progress (or the last one) came from it. */
    protected get myRun() {
        return this.uri ? this.procedures.runOf(this.uri.toString()) : undefined;
    }

    /**
     * W4 round 3 (frames 27, 34): the generated procedure is written where records go (git-ignored, so the
     * blocks stay the source), then run by the runner as any procedure: the power dialog asks on the board.
     */
    /** K5: once the blocks are read, the Python to run, or why there is none (the takeover runs a sequence it just opened). */
    async ready(timeout = 15000): Promise<string | undefined> {
        for (const end = Date.now() + timeout; Date.now() < end; await new Promise(r => setTimeout(r, 200))) {
            if (this.python) {
                return undefined;
            }
            if (this.problems.length) {
                return `"${this.sequenceTitle || this.uri.path.name}" cannot run yet: ${this.problems.map(p => p.sentence).join('; ')}`;
            }
        }
        return `"${this.uri.path.name}" did not load its blocks in time.`;
    }

    async run(target: 'board' | 'simulator', extras?: RunExtras): Promise<void> {
        if (!this.python || this.procedures.runningOn(target)) {
            return;
        }
        const relative = `ownstudio/records/.sequences/${this.uri.path.name}.py`;
        const file = this.uri.parent.parent.resolve(relative.replace(/^ownstudio\//, ''));
        await this.flush();
        await this.files.write(file, this.python).catch(async () => this.files.createFile(file, BinaryBuffer.fromString(this.python)));
        const info: ProcedureInfo = {
            path: relative, title: this.sequenceTitle, targets: ['board', 'simulator'], tests: [], level: 'L1',
            power_on: this.hasPower, doc: `Generated from ${this.uri.path.base}.`, sequence: true,
        };
        await this.procedures.run(info, target, this.uri.toString(), extras);
        this.renderRun();
    }

    protected renderRun(): void {
        if (!this.runNode) {
            return;
        }
        this.resizeSoon();      // the run line above the blocks grows or goes: the blocks keep the room left
        const run = this.myRun;
        // W8 (Q295): one run at a time per target; a simulation may run beside a board run
        for (const [button, target] of [[this.boardButton, 'board'], [this.simulatorButton, 'simulator']] as const) {
            const busy = this.procedures.busySentence(target);
            button.disabled = !this.python || !!busy;
            button.title = busy ?? (this.python ? '' : 'Every value must be accepted first.');
        }
        // the block that runs, lit (frame 34)
        const byPath = this.blocksByPath();
        const path = run && !run.done && run.line ? this.linePaths[run.line - 1] : undefined;
        for (const [p, block] of byPath) {
            block.getSvgRoot().classList.toggle('ownstudio-running', p === path && p !== '');
        }
        this.node.dataset.running = path ?? '';
        this.runNode.replaceChildren();
        if (!run) {
            this.runNode.style.display = 'none';
            return;
        }
        this.runNode.style.display = '';
        const line = document.createElement('div');
        line.className = 'ownstudio-sequence-run-line';
        const where = `On the ${run.target}`;
        if (!run.done) {
            const block = path !== undefined ? byPath.get(path) : undefined;
            const pill = document.createElement('span');
            pill.className = 'ownstudio-sequence-running';
            pill.textContent = 'running';
            line.append(pill, ` ${where}${block && path !== '' ? ` · ${this.blockName(block).replace(/:$/, '')}` : ''} · started ${run.started.toLocaleTimeString()} `);
            line.append(this.button(run.target === 'simulator' ? 'Cancel' : 'Stop', () => this.procedures.stop(run)));
            line.lastElementChild!.classList.add('ownstudio-sequence-stop');
            line.lastElementChild!.setAttribute('data-sequence-stop', '');
        } else {
            const verdicts = run.records.map(r => r.verdict);
            const state = run.cancelled ? 'cancelled: nothing was filed' : run.fault ? tripLabel(run.fault) : statusText(run.done.status, verdicts);
            const verdict = document.createElement('b');
            verdict.className = run.cancelled ? 'os-test-fail' : run.fault ? 'ownstudio-run-tripped' : statusClass(run.done.status, verdicts);
            if (run.fault) {
                verdict.title = run.fault;      // W16 (frame 60): Core's words on hover
            }
            verdict.textContent = state;
            line.append(`${where}: `, verdict, ` ${run.records.length ? `· ${run.records.map(r => r.verdict === 'RECORDED' ? 'recorded' : r.verdict).join(', ')} ` : ''}`);
            if (run.records.length) {
                const show = this.button('Open the result', () => this.openResult());
                show.setAttribute('data-sequence-result', '');
                line.append(show);
            }
        }
        this.runNode.append(line);
        if (run.ask) {
            const ask = document.createElement('div');
            ask.className = 'ownstudio-sequence-ask';
            ask.setAttribute('data-sequence-ask', run.ask.question);
            ask.append(run.ask.question, ' ');
            if (run.ask.kind === 'confirm') {
                const yes = this.button('Yes', () => this.procedures.answer(true, run));
                yes.classList.replace('secondary', 'main');
                ask.append(yes, this.button('No', () => this.procedures.answer(false, run)));
            } else {
                const input = document.createElement('input');
                input.className = 'theia-input';
                input.type = 'number';
                ask.append(input, this.button('OK', () => this.procedures.answer(Number(input.value), run)));
            }
            this.runNode.append(ask);
        }
        if (run.done?.error && !run.cancelled) {
            const error = document.createElement('div');
            error.className = 'ownstudio-problem';
            error.textContent = run.done.error.split('\n')[0];
            this.runNode.append(error);
        }
    }

    protected async openResult(): Promise<void> {
        const widget = await this.widgets.getOrCreateWidget(PROCEDURE_WIDGET_ID);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
    }

    protected blockName(block: Blockly.BlockSvg): string {
        const text = plain((block as unknown as { ownstudio?: { text?: string } }).ownstudio?.text ?? '');
        return block.type === blockType('seq') ? 'Report:' : `${text}:`;
    }

    protected togglePython(): void {
        this.showPython = !this.showPython;
        this.renderSide();
    }

    /**
     * Q289: "Edit as Python". The generated procedure becomes `<name>.py` beside the sequence, now the
     * person's to edit; the `.blockly` file is removed (the setup's timeline keeps it). "Back to blocks"
     * (sequence-open.ts) is the way back while every line is a block call.
     */
    async editAsPython(): Promise<void> {
        if (!this.python) {
            return;
        }
        const base = this.uri.path.base;
        const target = this.uri.parent.resolve(`${this.uri.path.name}.py`);
        if (await this.files.exists(target)) {
            this.messages.error(`${target.path.base} already exists beside ${base}: rename one of them first.`);
            return;
        }
        const ok = await new ConfirmDialog({
            title: 'Edit as Python',
            msg: `The blocks of ${base} become ${target.path.base}, a procedure you edit by hand, and ${base} is removed `
                + `(the timeline keeps it). "Back to blocks" in the editor brings the blocks back while every line is a block call.`,
            ok: 'Edit as Python',
            cancel: 'Keep the blocks',
        }).open();
        if (!ok) {
            return;
        }
        await this.flush();
        await this.files.createFile(target, BinaryBuffer.fromString(editedPython(this.python, base)));
        this.converted = true;
        await this.files.delete(this.uri);
        this.close();
        await open(this.openers, target);
    }

    protected async settleFlyout(): Promise<void> {
        const flyout = this.workspace?.getFlyout()?.getWorkspace();
        if (!flyout) {
            return;
        }
        await Blockly.renderManagement.finishQueuedRenders();
        justify(flyout, true).forEach(b => b.queueRender());
        await Blockly.renderManagement.finishQueuedRenders();
    }

    protected serialise(): string {
        return JSON.stringify(Blockly.serialization.workspaces.save(this.workspace!), undefined, 1) + '\n';
    }

    /** The tree as the prototype prints it, for the tests and for anyone inspecting the page. */
    protected showTree(): void {
        try {
            this.node.dataset.tree = dump(fromWorkspaceState(Blockly.serialization.workspaces.save(this.workspace!) as BlocklyWorkspaceState));
        } catch {
            this.node.dataset.tree = '';
        }
    }

    protected scheduleSave(): void {
        clearTimeout(this.saveTimer);
        this.saveTimer = setTimeout(() => this.flush(), SAVE_AFTER_MS);
    }

    protected async flush(): Promise<void> {
        clearTimeout(this.saveTimer);
        this.saveTimer = undefined;
        if (!this.workspace || this.problemNode.textContent || this.converted) {
            return;
        }
        const text = this.serialise();
        if (text === this.saved) {
            return;
        }
        this.saved = text;
        await this.files.write(this.uri, text);
        this.node.dataset.savedAt = String(Date.now());
    }
}

/** Python, coloured as frame 27's panel: keywords, strings, numbers. */
function highlight(code: string): Node[] {
    const out: Node[] = [];
    const re = /(#[^\n]*)|("(?:[^"\\]|\\.)*")|\b(from|import|def|with|for|in|pass|True|False)\b|\b(\d+(?:\.\d+)?(?:e[-+]?\d+)?)\b/g;
    let at = 0;
    for (let m = re.exec(code); m; m = re.exec(code)) {
        out.push(document.createTextNode(code.slice(at, m.index)));
        const span = document.createElement('span');
        span.className = m[1] ? 'c' : m[2] ? 's' : m[3] ? 'k' : 'n';
        span.textContent = m[0];
        out.push(span);
        at = m.index + m[0].length;
    }
    out.push(document.createTextNode(code.slice(at)));
    return out;
}
