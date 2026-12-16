// SPDX-License-Identifier: LGPL-2.1-only
// K2 (#134, Q357, Q373): the open setup's skills, read when the setup opens (which mirrors them into
// .claude/skills/ for Claude Code) and each time the window comes back, so an edit made meanwhile shows.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { SetupService } from '../../common/setup-protocol.js';
import { SetupSkill, SkillAdded, SkillsUpdate } from '../../common/skills.js';

@injectable()
export class SkillsModel {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    folder: string | undefined;
    skills: SetupSkill[] | undefined;
    problem: string | undefined;

    @postConstruct()
    protected init(): void {
        void this.start();
        this.workspace.onWorkspaceChanged(() => void this.start());
        window.addEventListener('focus', () => void this.read());
    }

    protected async start(): Promise<void> {
        const folder = (await this.workspace.roots)[0]?.resource.path.fsPath();
        this.folder = folder && await this.setups.isSetup(folder).catch(() => false) ? folder : undefined;
        this.skills = undefined;
        await this.read();
    }

    async read(): Promise<void> {
        const folder = this.folder;
        if (!folder) {
            this.onDidChangeEmitter.fire();
            return;
        }
        try {
            const skills = await this.setups.skills(folder);
            if (folder === this.folder) {
                this.skills = skills;
                this.problem = undefined;
            }
        } catch (error) {
            this.problem = error instanceof Error ? error.message : String(error);
        }
        this.onDidChangeEmitter.fire();
    }

    async add(source: string, pick?: string): Promise<SkillAdded> {
        const out = await this.setups.addSkill(this.folder!, source, pick);
        if ('added' in out) { await this.read(); }
        return out;
    }

    async update(names?: string[]): Promise<SkillsUpdate> {
        const out = await this.setups.updateSkills(this.folder!, names);
        await this.read();
        return out;
    }
}
