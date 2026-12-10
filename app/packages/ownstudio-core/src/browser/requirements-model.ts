// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3a W7 (frame 30): the open setup's requirements and their verdicts, read again when the setup
// changes (a record filed, requirements.yaml edited, the code or the canvas changed: a verdict may go grey).
// The inside view's badges, the Inspector and the Design panel's list read it; this module imports no widget.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { SetupService } from '../common/setup-protocol.js';
import { NO_REQUIREMENTS, SetupRequirements } from '../common/requirement-badges.js';

const SETTLE_MS = 400;

@injectable()
export class RequirementsModel {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(FileService) protected readonly files: FileService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;
    protected readonly onRevealEmitter = new Emitter<string>();
    /** A requirement clicked in the list: the canvas opens the inside view on its block. */
    readonly onReveal = this.onRevealEmitter.event;

    folder: string | undefined;
    current: SetupRequirements = NO_REQUIREMENTS;
    protected timer: ReturnType<typeof setTimeout> | undefined;
    protected generation = 0;

    @postConstruct()
    protected init(): void {
        this.workspace.onWorkspaceChanged(() => this.schedule(0));
        this.files.onDidFilesChange(event => {
            const folder = this.folder;
            if (folder && event.changes.some(c => {
                const p = c.resource.path.fsPath();
                return p.startsWith(folder + '/') && !p.includes('/.git/');
            })) {
                this.schedule(SETTLE_MS);
            }
        });
        this.schedule(0);
    }

    protected schedule(ms: number): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.load(), ms);
    }

    /** Reads them now (tests and the first draw). */
    async load(): Promise<void> {
        const generation = ++this.generation;
        const folder = (await this.workspace.roots)[0]?.resource.path.fsPath();
        let next = NO_REQUIREMENTS;
        let setupFolder: string | undefined;
        if (folder && await this.setups.isSetup(folder)) {
            setupFolder = folder;
            try {
                next = await this.setups.requirements(folder);
            } catch (error) {
                next = { file: true, requirements: [], problems: [error instanceof Error ? error.message : String(error)] };
            }
        }
        if (generation !== this.generation) {
            return;
        }
        this.folder = setupFolder;
        if (JSON.stringify(next) !== JSON.stringify(this.current)) {
            this.current = next;
            this.onDidChangeEmitter.fire();
        }
    }

    reveal(block: string): void {
        this.onRevealEmitter.fire(block);
    }
}
