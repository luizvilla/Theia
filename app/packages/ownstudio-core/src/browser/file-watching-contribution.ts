// SPDX-License-Identifier: LGPL-2.1-only
// #56: when the computer has no room to watch files (other programs hold every inotify instance or watch this user
// may have), OwnStudio says so once at start, instead of going on without a word: a loaded example, a PulsimGui save
// or a new file would never show in the window.
import { inject, injectable } from '@theia/core/shared/inversify';
import { FrontendApplicationContribution } from '@theia/core/lib/browser/frontend-application-contribution';
import { MessageService } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser';
import { SetupService } from '../common/setup-protocol.js';

@injectable()
export class FileWatchingContribution implements FrontendApplicationContribution {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(MessageService) protected readonly messages: MessageService;

    onStart(): void {
        void this.check();
    }

    protected async check(): Promise<void> {
        const roots = await this.workspace.roots;
        const result = await this.setups.fileWatching(roots[0]?.resource.path.fsPath()).catch(() => undefined);
        if (result && !result.ok && result.message) {
            this.messages.warn(result.message);
        }
    }
}
