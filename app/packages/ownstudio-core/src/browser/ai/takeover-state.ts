// SPDX-License-Identifier: LGPL-2.1-only
// K3 (#135, Q366): whether an AI takeover is active in this window. Only the window knows it, so an agent cannot
// claim one. K5 starts and ends takeovers, and runs the agent's flash and run while one lasts.
import { injectable } from '@theia/core/shared/inversify';
import { AgentToolAnswer } from '../../common/agent-tools.js';

@injectable()
export class TakeoverState {
    active = false;

    async perform(tool: 'flash' | 'run'): Promise<AgentToolAnswer> {
        return { ok: false, text: `The ${tool} of an AI takeover is not built yet.`, code: 4 };
    }
}
