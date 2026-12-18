// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q363, Q366, ADR 0031 amended): the window's side of OwnStudio's tools for agents. An agent's command
// (ownstudio_lab.agent_tools) writes a request file in ownstudio/.requests/; the open window takes it (deletes it),
// acts, and writes <id>.answer.json. Build and point always; flash and run only during an AI takeover (K5), which
// this side checks: the power token never leaves OwnStudio.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { DisposableCollection } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { FrontendApplicationContribution } from '@theia/core/lib/browser';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { SetupService } from '../../common/setup-protocol.js';
import { AgentToolAnswer, AgentToolRequest, OUTSIDE_TAKEOVER, readRequest, reasonOf } from '../../common/agent-tools.js';
import { BuildContribution } from '../build-contribution.js';
import { TimingContribution } from '../timing-contribution.js';
import { WindowPointer } from './pointer.js';
import { TakeoverState } from './takeover-state.js';

const REQUESTS = 'ownstudio/.requests';
/** A watcher can miss a file made in a folder it started watching late: a slow look as well. */
const LOOK_EVERY_MS = 1500;

@injectable()
export class AgentToolsHandler implements FrontendApplicationContribution {
    @inject(FileService) protected readonly files: FileService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(BuildContribution) protected readonly builds: BuildContribution;
    @inject(TimingContribution) protected readonly timing: TimingContribution;
    @inject(WindowPointer) protected readonly pointer: WindowPointer;
    @inject(TakeoverState) protected readonly takeover: TakeoverState;

    protected folder: URI | undefined;
    protected readonly toDispose = new DisposableCollection();
    protected readonly taking = new Set<string>();

    @postConstruct()
    protected init(): void {
        this.workspace.onWorkspaceChanged(() => void this.start());
    }

    onStart(): void {
        void this.start();
    }

    protected async start(): Promise<void> {
        this.toDispose.dispose();
        const root = (await this.workspace.roots)[0]?.resource;
        this.folder = root && await this.setups.isSetup(root.path.fsPath()).catch(() => false) ? root.resolve(REQUESTS) : undefined;
        if (!this.folder) {
            return;
        }
        const folder = this.folder;
        this.toDispose.push(this.files.watch(folder));
        this.toDispose.push(this.files.onDidFilesChange(event => {
            if (event.changes.some(c => folder.isEqualOrParent(c.resource))) {
                void this.look();
            }
        }));
        const timer = setInterval(() => void this.look(), LOOK_EVERY_MS);
        this.toDispose.push({ dispose: () => clearInterval(timer) });
        void this.look();
    }

    protected async look(): Promise<void> {
        const folder = this.folder;
        if (!folder || !await this.files.exists(folder)) {
            return;
        }
        const stat = await this.files.resolve(folder).catch(() => undefined);
        for (const child of stat?.children ?? []) {
            const name = child.name;
            if (!name.endsWith('.json') || name.endsWith('.answer.json') || this.taking.has(name)) {
                continue;
            }
            this.taking.add(name);
            void this.take(child.resource).finally(() => this.taking.delete(name));
        }
    }

    protected async take(file: URI): Promise<void> {
        let request: AgentToolRequest | undefined;
        try {
            request = readRequest((await this.files.read(file)).value);
            await this.files.delete(file);      // taken: the command now waits for the answer
        } catch {
            return;                             // gone meanwhile, or not ours to read
        }
        const answer = request ? await this.answer(request).catch(error => ({ ok: false, text: error instanceof Error ? error.message : String(error) }))
            : { ok: false, text: 'OwnStudio could not read this request.' };
        const id = request?.id ?? file.path.name;
        // written aside then renamed, on the disk itself: the command never reads half an answer, and a failure is told
        await this.setups.writeWhole(file.parent.resolve(`${id}.answer.json`).path.fsPath(), JSON.stringify(answer))
            .catch(error => console.error(`agent tool ${request?.tool ?? '?'}: its answer could not be written`, error));
    }

    protected async answer(request: AgentToolRequest): Promise<AgentToolAnswer> {
        switch (request.tool) {
            case 'names':
                return { ok: true, text: this.pointer.targets().map(t => t.name).join('\n') };
            case 'point':
                return this.pointer.point(request.args[0], request.args[1], request.args[2]);
            case 'build':
                // K5: during a takeover the agent's build is a step of it (its dot carries the AI mark and reason)
                return this.takeover.active ? this.takeover.perform('build', reasonOf(request.args)) : this.builds.buildForAgent();
            case 'timing':
                return this.timing.checkForAgent();
            case 'flash':
            case 'run':
                if (!this.takeover.active) {
                    return { ok: false, text: this.takeover.ended ? (await this.takeover.perform(request.tool)).text : OUTSIDE_TAKEOVER, code: 4 };
                }
                return this.takeover.perform(request.tool, reasonOf(request.args));
            case 'takeover':
                return request.args[0] === '--end'
                    ? this.takeover.end({ kind: 'done', result: request.args.slice(1).join(' ').trim() })
                    : this.takeover.propose(request.args.join(' ').trim());
        }
    }
}
