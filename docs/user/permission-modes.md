# Permission modes

Permission modes control when an agent must ask for your approval before running commands or editing files. Set the mode per thread from the composer (`mod+shift+a` or the model picker's **Permissions** menu).

Configure the default for new threads in **Settings → Models & agents → Permissions** (default: **Full access**; projects can override). Administrators can cap available modes with a [managed policy](./managed-policy.md#permission-modes).

| Mode                  | Behavior                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **Supervised**        | Requests approval for commands and file changes.                                          |
| **Auto-accept edits** | Approves file edits automatically; commands and other actions may still ask.              |
| **Auto**              | Uses the provider's automatic review to approve routine actions and ask about risky ones. |
| **Full access**       | Runs commands and edits without approval prompts.                                         |

Permission modes never stop an agent from asking clarifying questions. Subagent approval requests appear in the parent conversation with the subagent's name so you can approve without switching threads.

New delegated tasks, including consult and debate participants, inherit the parent thread's mode unless you request a narrower one. Changing the parent later leaves existing children alone. Advisors are instructed to leave files untouched, but **Full access** still allows them to write.

Subagents delegated from a **Plan** thread stay read-only and refuse file edits. Providers without native Plan mode enforce this by running in **Supervised** permissions, while Antigravity runs in its native Plan mode where non-read-only commands still ask for approval.

Environment links can limit a remote child's permissions. If a provider doesn't offer a saved or inherited mode, 456code uses the closest supported mode below it. For example, Coral runs **Auto** as **Auto-accept edits**. An explicit request to delegate with an unsupported mode fails.

## Git push hooks below Full access

When an agent below **Full access** opens a PR using 456code's built-in pull request tool and the push would execute local Git hooks (`pre-push`, `reference-transaction`, or `hook.<name>.command`), 456code prompts you every time—naming the branch and hook files/commands—before pushing.

- Declining cancels the push. There is no "always allow" option, and Plan mode prompts too.
- Providers that can't show this prompt push without running hooks and inform the agent.
- Direct shell commands (`git push`, `gh pr create`) follow the provider's normal command approval rules instead.

## Provider differences

Providers enforce permissions differently, and some read-only actions proceed even in **Supervised**:

- **Auto mode**: Supported by Codex, Claude and some Antigravity accounts. With Antigravity accounts that lack Auto, a saved Auto selection uses **Auto-accept edits**. OpenCode can still ask about commands and edits in Auto.
- **Claude**: In **Auto**, asks about actions its review leaves open (unavailable if disabled in Claude settings or by the model). In **Full access**, Claude's own settings can still require approval or block dangerous removals. While an approval is pending, typing a reply declines it with feedback directly to that agent or subagent.
- **Codex**: In **Full access**, skips dangerous-command prompts, though managed network restrictions can still prompt unless commands were allowed for the session.
- **Muse Code**: No **Auto-accept edits** (falls back to Supervised).
- **Antigravity**: May still send native approval prompts in **Full access**.
- **ACP Registry agents**: 456code answers their approval requests according to the selected mode; see [ACP Registry permissions](./providers-acp.md#permissions-and-terminals).

See the [provider guides](./install.md#providers) for provider-specific setup and limits.
