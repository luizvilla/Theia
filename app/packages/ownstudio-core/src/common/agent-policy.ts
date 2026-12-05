// SPDX-License-Identifier: LGPL-2.1-only
// Plan U17 (SPEC §12, ADR 0010): the user's own Claude Code and Codex work in
// a setup, but OwnStudio never lets them run without asking (Claude Code) or
// outside their sandbox (Codex). Switching the converter on stays with the
// Lab's confirmation dialog; an agent has no way to that dialog's token.

/** Claude Code's modes OwnStudio offers. `bypassPermissions` is never used. */
export type ClaudePermissionMode = 'default' | 'acceptEdits' | 'plan';
const CLAUDE_MODES: readonly string[] = ['default', 'acceptEdits', 'plan'];

/** The mode a Claude Code request runs in: anything else, `bypassPermissions` included, asks first. */
export function claudePermissionMode(modeId: string | undefined): ClaudePermissionMode {
    return CLAUDE_MODES.includes(modeId ?? '') ? modeId as ClaudePermissionMode : 'default';
}

/**
 * #51 (ADR 0031 second amendment, Q223): every Claude Code session runs its commands in
 * the agent SDK's sandbox. No command may leave it (dangerouslyDisableSandbox is ignored),
 * and when the sandbox cannot start Claude Code does not start. Passed as an SDK option,
 * never written to the setup's .claude/settings.json, where a missing sandbox falls back
 * to running commands unsandboxed.
 */
export const CLAUDE_SANDBOX = { enabled: true, allowUnsandboxedCommands: false, failIfUnavailable: true } as const;

/**
 * #52: what Claude is told about that sandbox, after Theia's own appendix. In Luiz's check of #51, Claude (refused
 * /dev/ttyACM0) told the student to add the command to sandbox.excludedCommands. In a setup's settings files that does
 * nothing (only the user's own ~/.claude/settings.json, which no sandboxed command can write, would). The prompt steers
 * what Claude says; the sandbox holds either way.
 */
export const CLAUDE_SANDBOX_NOTE = 'You run inside OwnStudio\'s sandbox, which OwnStudio sets on every session. Never suggest '
    + 'loosening it (sandbox.excludedCommands, sandbox.enabled: false, dangerouslyDisableSandbox): in a setup\'s settings files '
    + 'they have no effect, and taking a student\'s agent out of the sandbox is not advice to give. The board\'s serial port is out '
    + 'of reach by design. To see what the board does, point the user to OwnStudio\'s board panels (the Lab\'s checklist and '
    + 'its captures), not to a terminal or a settings change.';

/** Codex's sandboxes OwnStudio offers. `danger-full-access` (no sandbox) is never used. */
export type CodexSandboxMode = 'workspace-write' | 'read-only';
export const CODEX_MODES: { id: CodexSandboxMode; name: string }[] = [
    { id: 'workspace-write', name: 'Workspace' },
    { id: 'read-only', name: 'Read-Only' },
];

/** The sandbox a Codex request runs in: anything else, full access included, is the workspace sandbox. */
export function codexSandboxMode(modeId: string | undefined): CodexSandboxMode {
    return modeId === 'read-only' ? 'read-only' : 'workspace-write';
}
