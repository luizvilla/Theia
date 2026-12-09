// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a, W0 (#86): what opens a sequence file, without Blockly. The widget and Blockly
// (about 1 MB) are loaded by a dynamic import the first time a sequence opens, so the rest
// of the window starts and switches as it did before (navigation test, W0 log).
import { inject, injectable, interfaces } from '@theia/core/shared/inversify';
import { ApplicationShell, OpenHandler, WidgetFactory, WidgetManager } from '@theia/core/lib/browser';
import { CommandContribution, CommandRegistry, Command } from '@theia/core/lib/common';
import { OpenerService, open } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { BinaryBuffer } from '@theia/core/lib/common/buffer';
import { MissionService } from '../mission-service.js';
import { PROTOTYPE_SEQUENCE, SequenceNode, toWorkspaceState } from '../../common/sequence.js';
import { NEW_SEQUENCE } from '../../common/sequence-steps.js';
import type { SequenceWidget } from './sequence-widget.js';

export const SEQUENCE_WIDGET_ID = 'ownstudio.sequence';
export const SEQUENCE_EXTENSION = '.blockly';
export interface SequenceOptions { uri: string }

export const NEW_PROTOTYPE_SEQUENCE_COMMAND: Command = {
    id: 'ownstudio.sequence.prototype',
    label: 'Lab: Open the Prototype Sequence (Blocks, W0)',
};
const PROTOTYPE_FILE = 'ownstudio/procedures/prototype.blockly';

/** W4: a procedure of the setup (a sequence or a .py), opened from the Lab's list; path relative to the setup. */
export const OPEN_PROCEDURE_FILE_COMMAND: Command = { id: 'ownstudio.procedure.openFile' };

export const NEW_SEQUENCE_COMMAND: Command = {
    id: 'ownstudio.sequence.new',
    label: 'Lab: New Sequence (Blocks)',
};
const PROCEDURES = 'ownstudio/procedures';

/** Builds a sequence widget, loading its code the first time. */
export function sequenceWidgetFactory(container: interfaces.Container): WidgetFactory {
    return {
        id: SEQUENCE_WIDGET_ID,
        createWidget: async (options: SequenceOptions) => {
            const { SequenceWidget: Widget } = await import('./sequence-widget.js');
            const child = container.createChild();
            child.bind(Widget).toSelf();
            const widget = child.get(Widget);
            widget.setFile(new URI(options.uri));
            return widget;
        },
    };
}

@injectable()
export class SequenceOpenHandler implements OpenHandler {
    readonly id = 'ownstudio.sequence.open';
    readonly label = 'Sequence';
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;

    canHandle(uri: URI): number {
        return uri.scheme === 'file' && uri.path.ext === SEQUENCE_EXTENSION ? 2000 : 0;
    }

    async open(uri: URI): Promise<SequenceWidget> {
        const widget = await this.widgets.getOrCreateWidget<SequenceWidget>(SEQUENCE_WIDGET_ID, { uri: uri.toString() } as SequenceOptions);
        if (!widget.isAttached) {
            await this.shell.addWidget(widget, { area: 'main' });
        }
        await this.shell.activateWidget(widget.id);
        return widget;
    }
}

@injectable()
export class SequenceContribution implements CommandContribution {
    @inject(MissionService) protected readonly missions: MissionService;
    @inject(FileService) protected readonly files: FileService;
    @inject(SequenceOpenHandler) protected readonly opener: SequenceOpenHandler;
    @inject(OpenerService) protected readonly openers: OpenerService;

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(NEW_PROTOTYPE_SEQUENCE_COMMAND, {
            execute: () => this.openPrototype(),
            isEnabled: () => !!this.missions.root,
        });
        registry.registerCommand(OPEN_PROCEDURE_FILE_COMMAND, {
            execute: async (path: string) => {
                const uri = this.missions.resolve(path);
                if (uri) {
                    await open(this.openers, uri);
                }
            },
        });
        registry.registerCommand(NEW_SEQUENCE_COMMAND, {
            execute: () => this.newSequence(),
            isEnabled: () => !!this.missions.root,
        });
    }

    /** W4: a new sequence starts as the board's capture redrawn in blocks (frame 27), named capture, capture-2, … */
    async newSequence(): Promise<URI | undefined> {
        for (let n = 1; n < 100; n++) {
            const uri = this.missions.resolve(`${PROCEDURES}/${n === 1 ? 'capture' : `capture-${n}`}${SEQUENCE_EXTENSION}`);
            if (!uri) {
                return undefined;
            }
            if (!await this.files.exists(uri)) {
                const sequence: SequenceNode = { ...NEW_SEQUENCE, fields: { ...NEW_SEQUENCE.fields, record: n === 1 ? 'capture' : `capture-${n}` } };
                await this.files.createFile(uri, BinaryBuffer.fromString(JSON.stringify(toWorkspaceState(sequence), undefined, 1) + '\n'));
                await this.opener.open(uri);
                return uri;
            }
        }
        return undefined;
    }

    /** W0: the prototype's sequence, written into the setup the first time, then opened. */
    async openPrototype(): Promise<void> {
        const uri = this.missions.resolve(PROTOTYPE_FILE);
        if (!uri) {
            return;
        }
        if (!await this.files.exists(uri)) {
            const text = JSON.stringify(toWorkspaceState(PROTOTYPE_SEQUENCE), undefined, 1) + '\n';
            await this.files.createFile(uri, BinaryBuffer.fromString(text));
        }
        await this.opener.open(uri);
    }
}
