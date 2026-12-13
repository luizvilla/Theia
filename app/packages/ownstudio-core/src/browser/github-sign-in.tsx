// SPDX-License-Identifier: LGPL-2.1-only
// Slice 3b L3 (Q329, Q348, Q349): GitHub sign-in by device flow, asked only when something needs it (Share,
// Invite…, the gallery, People), never at start. OwnStudio shows a short code and opens github.com/login/device;
// the person types it there and approves OwnStudio; the action that asked goes on by itself.
import * as React from '@theia/core/shared/react';
import { inject, injectable } from '@theia/core/shared/inversify';
import { OpenerService, codicon, open } from '@theia/core/lib/browser';
import { ClipboardService } from '@theia/core/lib/browser/clipboard-service';
import { Emitter } from '@theia/core/lib/common';
import URI from '@theia/core/lib/common/uri';
import { SetupService, SignInCode } from '../common/setup-protocol.js';

@injectable()
export class GitHubSignIn {
    @inject(SetupService) protected readonly setups: SetupService;
    @inject(OpenerService) protected readonly opener: OpenerService;
    @inject(ClipboardService) protected readonly clipboard: ClipboardService;

    protected readonly onDidChangeEmitter = new Emitter<void>();
    readonly onDidChange = this.onDidChangeEmitter.event;

    login: string | null | undefined;
    code: SignInCode | undefined;
    problem: string | undefined;
    /** What asked for the sign-in, in words: "to share", "to invite". */
    reason = '';
    protected waiting: { resolve: (ok: boolean) => void } | undefined;
    protected timer: ReturnType<typeof setTimeout> | undefined;

    async whoami(): Promise<string | null> {
        try {
            this.login = (await this.setups.githubWhoami()).login;
        } catch {
            this.login = null;
        }
        this.onDidChangeEmitter.fire();
        return this.login;
    }

    /** True once signed in: at once when already, else after the person approved the code on GitHub. */
    async ensure(reason: string): Promise<boolean> {
        if (await this.whoami()) { return true; }
        this.cancel();
        this.reason = reason;
        this.problem = undefined;
        try {
            this.code = await this.setups.githubStartSignIn();
        } catch (error) {
            this.problem = error instanceof Error ? error.message : String(error);
            this.onDidChangeEmitter.fire();
            return false;
        }
        this.onDidChangeEmitter.fire();
        const done = new Promise<boolean>(resolve => { this.waiting = { resolve }; });
        this.schedule(this.code.interval);
        return done;
    }

    protected schedule(seconds: number): void {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.poll(), Math.max(1, seconds) * 1000);
    }

    protected async poll(): Promise<void> {
        if (!this.code) { return; }
        try {
            const r = await this.setups.githubPollSignIn(this.code.device_code);
            if (r.state === 'signed_in') {
                this.login = r.login ?? null;
                this.finish(true);
                return;
            }
            this.schedule(this.code.interval + (r.state === 'slow_down' ? 5 : 0));
        } catch (error) {
            this.problem = error instanceof Error ? error.message : String(error);
            this.code = undefined;
            this.finish(false);
        }
    }

    protected finish(ok: boolean): void {
        clearTimeout(this.timer);
        if (ok) { this.code = undefined; }
        const waiting = this.waiting;
        this.waiting = undefined;
        this.onDidChangeEmitter.fire();
        waiting?.resolve(ok);
    }

    cancel(): void {
        this.code = undefined;
        this.finish(false);
    }

    async openGitHub(): Promise<void> {
        if (!this.code) { return; }
        await this.clipboard.writeText(this.code.user_code);
        await open(this.opener, new URI(this.code.verification_uri));
    }

    async signOut(): Promise<void> {
        await this.setups.githubSignOut();
        this.login = null;
        this.onDidChangeEmitter.fire();
    }

    /** The panel shown while a code waits (or a sign-in failed). */
    render(): React.ReactNode {
        if (this.code) {
            return <div className='ownstudio-sign-in' data-sign-in>
                <div className='ownstudio-sign-in-title'><span className={codicon('github')} /> Sign in to GitHub {this.reason}</div>
                <div>Open <b>{this.code.verification_uri.replace(/^https:\/\//, '')}</b> and type this code:</div>
                <div className='ownstudio-sign-in-code' data-sign-in-code>{this.code.user_code}</div>
                <div className='ownstudio-sign-in-actions'>
                    <button className='theia-button' data-sign-in-open onClick={() => void this.openGitHub()}>Copy the code and open GitHub</button>
                    <button className='theia-button secondary' data-sign-in-cancel onClick={() => this.cancel()}>Cancel</button>
                </div>
                <div className='ownstudio-muted'>Waiting for GitHub… OwnStudio asks only to push your setups, make forks and invite people.</div>
            </div>;
        }
        if (this.problem) {
            return <div className='ownstudio-settings-said' data-sign-in-problem>{this.problem}</div>;
        }
        return undefined;
    }
}
