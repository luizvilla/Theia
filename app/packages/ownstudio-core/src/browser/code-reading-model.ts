// SPDX-License-Identifier: LGPL-2.1-only
// W11 (ADR 0037): the code reading as the window holds it. Read again on every save of src/main.cpp or
// data_objects.yaml and after a restore; while the saved code does not read, the last reading that read is
// kept and `error` says where the code stops, so every panel shows the last version, greyed, and writes
// nothing until it reads again.
import { Emitter } from '@theia/core/lib/common/event';
import URI from '@theia/core/lib/common/uri';
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { CodeReading, CodeState } from '../common/code-reading.js';
import { SetupService } from '../common/setup-protocol.js';

@injectable()
export class CodeReadingModel {

    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(FileService) protected readonly files: FileService;

    protected folder: string | undefined;
    protected current: CodeState = {};
    protected reads = 0;
    protected readonly onDidChangeEmitter = new Emitter<CodeState>();
    /** The reading or its error changed. */
    readonly onDidChange = this.onDidChangeEmitter.event;
    /** Resolves once the first reading of the open setup is in. */
    ready: Promise<void> = Promise.resolve();

    @postConstruct()
    protected init(): void {
        this.workspace.onWorkspaceChanged(() => { this.ready = this.load(); });
        this.files.onDidFilesChange(event => {
            if (this.folder && (event.contains(new URI(`file://${this.folder}/src/main.cpp`))
                || event.contains(new URI(`file://${this.folder}/data_objects.yaml`)))) {
                void this.refresh();
            }
        });
        this.ready = this.load();
    }

    get state(): CodeState { return this.current; }
    get reading(): CodeReading | undefined { return this.current.reading; }

    protected async load(): Promise<void> {
        const roots = await this.workspace.roots;
        const folder = roots[0]?.resource.path.fsPath();
        if (folder !== this.folder) {
            this.folder = folder;
            this.current = {};
        }
        await this.refresh();
    }

    /** Reads the saved files again (the file watcher, a restore, a write of OwnStudio's). */
    async refresh(): Promise<CodeState> {
        const folder = this.folder;
        if (!folder) {
            return this.current;
        }
        const n = ++this.reads;
        const read = await this.setups.readCode(folder).catch(() => undefined);
        if (!read || n !== this.reads || folder !== this.folder) {
            return this.current;
        }
        const before = JSON.stringify(this.current);
        this.current = read.reads ? { reading: read.reading } : { reading: this.current.reading, error: { line: read.line, file: read.file } };
        if (JSON.stringify(this.current) !== before) {
            this.onDidChangeEmitter.fire(this.current);
        }
        return this.current;
    }
}
