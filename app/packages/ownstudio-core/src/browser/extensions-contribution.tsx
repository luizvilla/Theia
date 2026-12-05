// SPDX-License-Identifier: LGPL-2.1-only
// #48 (Q217, ADR 0031): the Extensions view on all of Open VSX, no allow-list, so a student can install Claude Code,
// Codex, Cline or their lab's agent. It opens in the centre from View › Extensions (the side bars keep frame 0's
// icons), and says first, where extensions are installed, that they run outside OwnStudio's limits.
import * as React from '@theia/core/shared/react';
import { inject, injectable } from '@theia/core/shared/inversify';
import { CommandContribution, CommandRegistry } from '@theia/core/lib/common';
import { ApplicationShell, FrontendApplicationContribution, ReactWidget, ViewContainer, WidgetManager, codicon } from '@theia/core/lib/browser';
import { VSXExtensionsViewContainer } from '@theia/vsx-registry/lib/browser/vsx-extensions-view-container.js';
import { VSXExtensionsModel } from '@theia/vsx-registry/lib/browser/vsx-extensions-model.js';
import { VSXExtension } from '@theia/vsx-registry/lib/browser/vsx-extension.js';

export const OPEN_EXTENSIONS_COMMAND = { id: 'ownstudio.view.extensions', label: 'Extensions', category: 'View' };
export const EXTENSIONS_LIMITS_ID = 'ownstudio.extensions-limits';

/** What the view says before anything else (ADR 0031 amendment). Plain words: a student reads it before installing. */
export const EXTENSIONS_LIMITS = [
    'Extensions run outside OwnStudio\'s limits.',
    'They can read and change your files, use the network, start programs and drive the board without OwnStudio\'s power '
    + 'confirmation. Install only extensions you trust. If one crashes, OwnStudio\'s own panels keep working.',
];

@injectable()
export class ExtensionsLimitsWidget extends ReactWidget {
    constructor() {
        super();
        this.id = EXTENSIONS_LIMITS_ID;
        this.title.label = 'Before you install';
        this.title.closable = false;
        this.addClass('ownstudio-extensions-limits');
        this.update();
    }

    protected render(): React.ReactNode {
        const [first, ...rest] = EXTENSIONS_LIMITS;
        return <div data-extensions-limits>
            <p><span className={codicon('warning')} /> <strong>{first}</strong> {rest.join(' ')}</p>
        </div>;
    }
}

/**
 * Theia's model of the Extensions view asks Open VSX about every installed extension as soon as the window starts (16
 * built-in ones, each a request), and offers recommendations in a toast. OwnStudio asks nothing of Open VSX until the
 * view is first made, or something asks the model for an extension: a window works the same offline.
 */
@injectable()
export class OwnStudioVSXExtensionsModel extends VSXExtensionsModel {
    protected begin: () => void = () => undefined;
    protected started = false;

    protected override init(): void {
        this.initialized = new Promise<void>(resolve => { this.begin = resolve; })
            .then(() => this.doInit()).catch(error => this.logger.error(error));
    }

    start(): void {
        if (!this.started) {
            this.started = true;
            this.begin();
        }
    }

    override resolve(id: string): Promise<VSXExtension> {
        this.start();
        return super.resolve(id);
    }
}

@injectable()
export class ExtensionsContribution implements CommandContribution, FrontendApplicationContribution {
    @inject(WidgetManager) protected readonly widgets: WidgetManager;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(VSXExtensionsModel) protected readonly model: VSXExtensionsModel;

    onStart(): void {
        // The note is the view's first part, whenever and however the view is made (View › Extensions, a restored layout).
        this.widgets.onDidCreateWidget(({ factoryId, widget }) => {
            if (factoryId === VSXExtensionsViewContainer.ID && widget instanceof ViewContainer) {
                (this.model as Partial<OwnStudioVSXExtensionsModel>).start?.();
                // Theia lays out a view container in the centre as columns (note, Recommended, Installed, Built-in side
                // by side); this one keeps its parts one above the other, as in a side bar. Set before it is attached,
                // where Theia reads it. (Its factory makes it in a child container: rebinding the class does nothing.)
                Object.defineProperty(widget, 'orientation', { get: () => 'vertical', configurable: true });
                void this.widgets.getOrCreateWidget(EXTENSIONS_LIMITS_ID).then(note => {
                    if (!widget.getParts().some(part => part.wrapped.id === note.id)) {
                        widget.addWidget(note, { order: -1, canHide: false, initiallyCollapsed: false, weight: 40, disableDraggingToOtherContainers: true });
                    }
                });
            }
        });
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(OPEN_EXTENSIONS_COMMAND, { execute: () => this.open() });
    }

    async open(): Promise<void> {
        const view = await this.widgets.getOrCreateWidget(VSXExtensionsViewContainer.ID);
        if (!view.isAttached || this.shell.getAreaFor(view) !== 'main') {
            await this.shell.addWidget(view, { area: 'main' });
        }
        await this.shell.activateWidget(view.id);
    }
}
