// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): a sequence (`ownstudio/procedures/<name>.blockly`, SPEC §4) opens in
// the centre, drawn by Blockly with the sequence renderer. Every change is saved to the
// file within a second, so the sequence survives a reload; Theia reopens the tab.
import * as Blockly from 'blockly/core';
import * as BlocklyEnglish from 'blockly/msg/en';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import {
    BaseWidget, Message, Widget, codicon
} from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import {
    BlocklyWorkspaceState, PROTOTYPE_PALETTE, blockType, dump, fromWorkspaceState
} from '../../common/sequence.js';
import { RENDERER_NAME, justify, registerSequenceRenderer } from './sequence-renderer.js';
import { registerSequenceBlocks } from './sequence-blocks.js';
import { SEQUENCE_WIDGET_ID } from './sequence-open.js';
import { SequenceConnectionChecker, SequenceDropLine } from './sequence-drag.js';

const SAVE_AFTER_MS = 300;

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

    protected uri: URI;
    protected host: HTMLDivElement;
    protected problemNode: HTMLDivElement;
    protected workspace: Blockly.WorkspaceSvg | undefined;
    protected saved = '';
    protected saveTimer: ReturnType<typeof setTimeout> | undefined;
    protected settling = false;
    protected loading = false;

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
        this.node.append(this.problemNode, this.host);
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
        requestAnimationFrame(() => this.workspace && Blockly.svgResize(this.workspace));    // once the tab has its size
    }

    protected override onResize(msg: Widget.ResizeMessage): void {
        super.onResize(msg);
        if (this.workspace) {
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
        const defs = this.workspace.getParentSvg().querySelector('defs')
            ?? this.workspace.getParentSvg().insertBefore(document.createElementNS('http://www.w3.org/2000/svg', 'defs'), null);
        defs.insertAdjacentHTML('beforeend', '<filter id="ownstudio-seq-shadow" x="-5%" y="-5%" width="110%" height="115%">'
            + '<feDropShadow dx="-3" dy="3" stdDeviation="0" flood-color="#000" flood-opacity="0.4"/></filter>');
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
        } catch (error) {
            this.setProblem(`This sequence cannot be read: ${error instanceof Error ? error.message : error}`);
        } finally {
            this.loading = false;
        }
        await this.settle();
        ws.scroll(24, 24);
        this.settleFlyout();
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
        this.scheduleSave();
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
        if (!this.workspace || this.problemNode.textContent) {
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
