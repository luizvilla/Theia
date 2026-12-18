// SPDX-License-Identifier: LGPL-2.1-only
// K5 (#137, frames 69–72): the AI takeover's commands, the message that starts takeover grilling in the AI tab, and the
// stand-in agent (Q374) that window tests hand the board to: it answers in the AI tab and asks the window through the
// same request files as OwnStudio's tools, so a takeover runs end to end without anyone's account.
import { inject, injectable } from '@theia/core/shared/inversify';
import { Command, CommandContribution, CommandRegistry, MessageService } from '@theia/core/lib/common';
import { EnvVariablesServer } from '@theia/core/lib/common/env-variables';
import { ApplicationShell, FrontendApplicationContribution } from '@theia/core/lib/browser';
import URI from '@theia/core/lib/common/uri';
import { FileService } from '@theia/filesystem/lib/browser/file-service';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import {
    ChatAgent, ChatAgentLocation, ChatAgentService, ChatService, MarkdownChatResponseContentImpl, MutableChatRequestModel, QuestionResponseContentImpl
} from '@theia/ai-chat/lib/common';
import { CLAUDE_CHAT_AGENT_ID } from '@theia/ai-claude-code/lib/browser/claude-code-chat-agent';
import { CODEX_CHAT_AGENT_ID } from '@theia/ai-codex/lib/browser/codex-chat-agent';
import { AgentInstallService } from '../../common/agent-install-protocol.js';
import { SetupService } from '../../common/setup-protocol.js';
import { takeoverPrompt } from '../../common/takeover.js';
import { ProcedureModel } from '../procedure-model.js';
import { TAKEOVER_STOP_COMMAND, TakeoverAgent, TakeoverState } from './takeover-state.js';

export const TAKEOVER_START_COMMAND: Command = { id: 'ownstudio.takeover.start', label: 'AI takeover', category: 'Lab' };
export const STAND_IN_AGENT_ID = 'StandIn';
const CHAT_VIEW_ID = 'chat-view-widget';
const AI_CHAT_TOGGLE = 'aiChat:toggle';

/**
 * Q374: the stand-in agent. To the takeover message it answers as an agent following the grilling skill would:
 * two questions, each with its recommended answer first (frame 69), then `takeover <objective>`; once the person
 * pressed Start, two rounds of a code change, build, flash and run, each with its reason, then `takeover --end`.
 */
@injectable()
export class StandInAgent implements ChatAgent {
    @inject(FileService) protected readonly files: FileService;
    @inject(WorkspaceService) protected readonly workspace: WorkspaceService;
    @inject(SetupService) protected readonly setups: SetupService;

    readonly id = STAND_IN_AGENT_ID;
    readonly name = STAND_IN_AGENT_ID;
    readonly description = 'The stand-in agent of OwnStudio\'s window tests.';
    readonly variables: string[] = [];
    readonly prompts = [];
    readonly languageModelRequirements = [];
    readonly agentSpecificVariables = [];
    readonly functions: string[] = [];
    readonly tags = ['test'];
    locations = ChatAgentLocation.ALL;

    async invoke(request: MutableChatRequestModel): Promise<void> {
        const text = request.request.text;
        if (!/AI takeover requested/.test(text)) {
            this.say(request, `Stand-in agent: I only answer an AI takeover. You wrote: ${text.replace(/^@\w+\s*/, '').slice(0, 80)}`);
            request.response.complete();
            return;
        }
        this.say(request, 'Before I take over, two questions. Pick one, or write your own.');
        const overshoot = await this.question(request, 'Q1 of 2 · overshoot: how much overshoot on the step at most?', ['5 % at most (recommended)', '10 % at most']);
        const settling = await this.question(request, 'Q2 of 2 · settling: how fast must it settle?', ['2 ms (recommended)', '5 ms']);
        const objective = `overshoot ≤ ${overshoot.match(/\d+/)?.[0] ?? '5'} %, settling ≤ ${settling.match(/\d+/)?.[0] ?? '2'} ms`;
        this.say(request, `Objective agreed: **${objective}**.`);
        const started = await this.ask('takeover', [objective]);
        this.say(request, started.text);
        if (!started.ok) {
            request.response.complete();
            return;
        }
        for (const [round, kp] of [[1, '0.02'], [2, '0.018']] as const) {
            await this.editCode(round, kp);
            for (const tool of ['build', 'flash', 'run'] as const) {
                const reason = tool === 'build' ? `Kp → ${kp} (main.cpp)` : tool === 'flash' ? `Kp ${kp} to the board` : `run ${round} with Kp ${kp}`;
                const answer = await this.ask(tool, ['--reason', reason]);
                this.say(request, `${tool}: ${answer.text.split('\n')[0]}`);
                if (!answer.ok) {
                    // as an agent following the skill would: hand the board back, saying why
                    const end = await this.ask('takeover', ['--end', `stopped: ${tool} failed`]);
                    this.say(request, end.text);
                    request.response.complete();
                    return;
                }
            }
        }
        const end = await this.ask('takeover', ['--end', 'objective met, overshoot 4 %']);
        this.say(request, `Done in 2 runs: overshoot 4 %. ${end.text}`);
        request.response.complete();
    }

    protected say(request: MutableChatRequestModel, text: string): void {
        request.response.response.addContent(new MarkdownChatResponseContentImpl(text));
    }

    protected question(request: MutableChatRequestModel, text: string, options: string[]): Promise<string> {
        return new Promise(resolve => {
            const question = new QuestionResponseContentImpl(text, options.map(o => ({ text: o, value: o })), request, choice => {
                question.selectedOption = choice;
                request.response.stopWaitingForInput();
                resolve(choice.text);
            });
            request.response.response.addContent(question);
            request.response.waitForInput();
        });
    }

    /** A code change, as an agent makes it: one line in src/main.cpp (committed with the next build). */
    protected async editCode(round: number, kp: string): Promise<void> {
        const main = (await this.root())?.resolve('src/main.cpp');
        if (!main || !await this.files.exists(main)) {
            return;
        }
        const text = (await this.files.read(main)).value.replace(/\n\/\/ stand-in agent: .*\n?$/, '\n');
        await this.files.write(main, `${text.replace(/\n?$/, '\n')}// stand-in agent: round ${round}, Kp ${kp}\n`);
    }

    /** What ownstudio_lab.agent_tools.ask does: a request file in ownstudio/.requests, then its answer. */
    protected async ask(tool: string, args: string[]): Promise<{ ok: boolean; text: string }> {
        const root = await this.root();
        if (!root) {
            return { ok: false, text: 'No setup is open.' };
        }
        const id = `standin-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
        const folder = root.resolve('ownstudio/.requests');
        const answer = folder.resolve(`${id}.answer.json`);
        await this.setups.writeWhole(folder.resolve(`${id}.json`).path.fsPath(), JSON.stringify({ id, tool, args, pid: 0 }));
        const deadline = Date.now() + 30 * 60_000;
        while (Date.now() < deadline) {
            if (await this.files.exists(answer)) {
                try {
                    const out = JSON.parse((await this.files.read(answer)).value) as { ok: boolean; text: string };
                    await this.files.delete(answer).catch(() => undefined);
                    return out;
                } catch {
                    // written a moment ago: read it again
                }
            }
            await new Promise(resolve => setTimeout(resolve, 200));
        }
        return { ok: false, text: `OwnStudio did not answer ${tool}.` };
    }

    protected async root(): Promise<URI | undefined> {
        return (await this.workspace.roots)[0]?.resource;
    }
}

@injectable()
export class TakeoverContribution implements CommandContribution, FrontendApplicationContribution {
    @inject(TakeoverState) protected readonly takeover: TakeoverState;
    @inject(ProcedureModel) protected readonly procedures: ProcedureModel;
    @inject(ChatService) protected readonly chat: ChatService;
    @inject(ChatAgentService) protected readonly agents: ChatAgentService;
    @inject(AgentInstallService) protected readonly installs: AgentInstallService;
    @inject(ApplicationShell) protected readonly shell: ApplicationShell;
    @inject(MessageService) protected readonly messages: MessageService;
    @inject(EnvVariablesServer) protected readonly env: EnvVariablesServer;
    @inject(StandInAgent) protected readonly standIn: StandInAgent;
    @inject(CommandRegistry) protected readonly commands: CommandRegistry;

    protected standInOn = false;

    async onStart(): Promise<void> {
        // Q374: window tests only; a person never sees the stand-in.
        if ((await this.env.getValue('OWNSTUDIO_STORYBOARD_AGENT'))?.value === '1') {
            this.agents.registerChatAgent(this.standIn);
            this.standInOn = true;
        }
    }

    registerCommands(registry: CommandRegistry): void {
        registry.registerCommand(TAKEOVER_START_COMMAND, {
            isEnabled: () => this.takeover.enabled && !this.takeover.active && this.takeover.testSequences.length > 0,
            execute: () => this.start(),
        });
        registry.registerCommand(TAKEOVER_STOP_COMMAND, {
            isEnabled: () => this.takeover.active,
            execute: () => this.takeover.end({ kind: 'stop' }),
        });
    }

    /** Frame 69: AI takeover asks the agent to start takeover grilling; nothing runs on the board before Start. */
    protected async start(): Promise<void> {
        const sequences = this.takeover.testSequences;
        const focused = this.procedures.experimentProcedure;
        const sequence = sequences.find(s => s.path === focused?.path) ?? sequences[0];
        if (!sequence) {
            this.messages.warn('AI takeover needs a test sequence: make one with New sequence in the Lab.');
            return;
        }
        const agent = await this.agent();
        this.takeover.ask({ sequence, agent });
        if (!this.shell.getWidgetById(CHAT_VIEW_ID)?.isVisible) {
            await this.commands.executeCommand(AI_CHAT_TOGGLE);
        }
        const session = this.chat.getActiveSession() ?? this.chat.createSession();
        await this.chat.sendRequest(session.id, { text: `@${agent.id} ${takeoverPrompt(sequence.title)}` });
    }

    /** The stand-in in window tests; else the first AI-tab agent signed in, Claude Code first. */
    protected async agent(): Promise<TakeoverAgent> {
        if (this.standInOn) {
            return { id: STAND_IN_AGENT_ID, label: 'Stand-in agent' };
        }
        for (const [id, agent] of [['claude', { id: CLAUDE_CHAT_AGENT_ID, label: 'Claude Code' }], ['codex', { id: CODEX_CHAT_AGENT_ID, label: 'Codex' }]] as const) {
            const auth = await this.installs.authStatus(id).catch(() => undefined);
            if (auth?.state === 'signed-in') {
                return agent;
            }
        }
        return { id: CLAUDE_CHAT_AGENT_ID, label: 'Claude Code' };
    }
}
