// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L2 (Q328, Q350): what Settings › Updates knows, for the window and the gear's dot. New commits are
// looked for when Setup settings opens and once a day while a setup is open; nothing is applied by itself, and
// something new is only a dot on the gear, never a pop-up.
import { inject, injectable, postConstruct } from '@theia/core/shared/inversify';
import { Emitter } from '@theia/core/lib/common';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { SetupService, UpdatesStatus } from '../common/setup-protocol.js';
import { dueForCheck, hasNews } from '../common/updates.js';

/** How often the window asks whether the daily check is due. */
const DUE_POLL_MS = 10 * 60 * 1000;

@injectable()
export class UpdatesModel {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    folder: string | undefined;
    status: UpdatesStatus | undefined;
    checking = false;
    /** Settings › Updates is on screen: what a check finds is seen at once. */
    viewing = false;
    protected timer: ReturnType<typeof setInterval> | undefined;

    @postConstruct()
    protected init(): void {
        void this.start();
        this.workspace.onWorkspaceChanged(() => void this.start());
    }

    get news(): boolean { return hasNews(this.status); }

    protected async start(): Promise<void> {
        clearInterval(this.timer);
        const folder = (await this.workspace.roots)[0]?.resource.path.fsPath();
        this.folder = folder && await this.setups.isSetup(folder).catch(() => false) ? folder : undefined;
        this.status = undefined;
        if (!this.folder) {
            this.onDidChangeEmitter.fire();
            return;
        }
        await this.read();
        // The first check waits a little: the window has more urgent things to do at start.
        setTimeout(() => void this.checkIfDue(), 20_000);
        this.timer = setInterval(() => void this.checkIfDue(), DUE_POLL_MS);
    }

    async read(): Promise<void> {
        if (!this.folder) { return; }
        try {
            this.status = await this.setups.updatesStatus(this.folder);
        } catch (error) {
            console.warn('updates not read', error);
        }
        this.onDidChangeEmitter.fire();
    }

    protected async checkIfDue(): Promise<void> {
        if (this.folder && !this.checking && dueForCheck(this.status?.checked, Date.now())) {
            await this.check();
        }
    }

    /** Look for updates: fetches Core and asks each library's branch; applies nothing. */
    async check(): Promise<void> {
        if (!this.folder || this.checking) { return; }
        this.checking = true;
        this.onDidChangeEmitter.fire();
        try {
            this.status = await this.setups.checkUpdates(this.folder);
        } catch (error) {
            console.warn('updates not checked', error);
        } finally {
            this.checking = false;
            this.onDidChangeEmitter.fire();
        }
        if (this.viewing) { await this.seen(); }
    }

    /** Updates seen: the gear's dot goes (conflicts waiting keep it). */
    async seen(): Promise<void> {
        if (!this.folder || !this.status || this.status.seen) { return; }
        this.status = await this.setups.updatesSeen(this.folder);
        this.onDidChangeEmitter.fire();
    }

    set(status: UpdatesStatus): void {
        this.status = status;
        this.onDidChangeEmitter.fire();
    }
}
