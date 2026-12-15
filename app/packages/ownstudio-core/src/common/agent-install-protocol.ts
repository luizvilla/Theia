// SPDX-License-Identifier: LGPL-2.1-only
// #47: the AI tab asks the backend whether an agent is installed, and installs it on one click.
import { AgentId } from './agent-pins.js';
import { SandboxStatus } from './sandbox-offer.js';
import { AgentAuthStatus } from './agent-auth.js';

export const AGENT_INSTALL_SERVICE_PATH = '/services/ownstudio-agent-install';
export const AgentInstallService = Symbol('AgentInstallService');

export interface AgentInstallStatus {
    id: AgentId;
    label: string;
    version: string;
    vendor: string;
    termsUrl: string;
    downloadMB: number;
    /** The pinned version is in OwnStudio's folder. */
    installed: boolean;
    /** The agent has a build for this machine. */
    supported: boolean;
}

export interface AgentInstallProgress { id: AgentId; index: number; count: number; received: number; total?: number }

export interface AgentInstallClient {
    onProgress(progress: AgentInstallProgress): void;
    /** K1: the sign-in is waiting on the browser, and the page's address once the agent printed it. */
    onAuth(status: AgentAuthStatus): void;
}

export interface AgentInstallService {
    status(id: AgentId): Promise<AgentInstallStatus>;
    /** Resolves once installed; a second window asking meanwhile waits on the same install. */
    install(id: AgentId): Promise<AgentInstallStatus>;
    /** #51: whether Claude Code's sandbox can start here, and what it lacks. */
    sandbox(): Promise<SandboxStatus>;
    /** #51: installs the missing sandbox tools through the desktop's password dialog (Debian, Ubuntu). */
    installSandbox(): Promise<'done' | 'cancelled' | 'failed'>;
    /** K1 (#133): whether the student is signed in to the agent, from the agent itself. */
    authStatus(id: AgentId): Promise<AgentAuthStatus>;
    /** K1: runs the agent's own browser login; resolves when it ends. */
    signIn(id: AgentId): Promise<AgentAuthStatus>;
    cancelSignIn(id: AgentId): Promise<void>;
}
