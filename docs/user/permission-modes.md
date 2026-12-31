# Permission modes

Permission modes control when an agent must ask for your approval before running commands or editing files. Set the mode per thread from the composer (`mod+shift+a` or the model picker's **Permissions** menu).

Configure the default for new threads in **Settings → Models & agents → Permissions** (default: **Full access**). It applies to every project. Administrators can cap available modes with a [managed policy](./managed-policy.md#permission-modes).

| Mode                  | Behavior                                                                                  |
| --------------------- | ----------------------------------------------------------------------------------------- |
| **Supervised**        | Requests approval for commands and file changes.                                          |
| **Auto-accept edits** | Approves file edits automatically; commands and other actions may still ask.              |
| **Auto**              | Uses the provider's automatic review to approve routine actions and ask about risky ones. |
| **Full access**       | Runs commands and edits without approval prompts.                                         |

Permission modes never stop an agent from asking clarifying questions. Subagent approval requests appear in the parent conversation with the subagent's name so you can approve without switching threads.

New delegated tasks, including consult and debate participants, inherit the parent thread's mode unless you request a narrower one. [Fan-out](./fan-out.md) units always inherit it. Changing the parent later leaves existing children alone. Advisors are instructed to leave files untouched, but **Full access** still allows them to write.

Subagents delegated from a **Plan** thread stay read-only and refuse file edits. Providers without native Plan mode enforce this by running in **Supervised** permissions. On Antigravity 1.5.30+ with Auto available, Plan sessions under **Auto** and **Full access** run in Antigravity's native Plan mode inside a read-only terminal sandbox with file writes denied, so sandboxed commands run without approval prompts while commands leaving the sandbox still ask. Older releases, accounts without Auto, and **Supervised** or **Auto-accept edits** ask for non-read-only commands.

With Gemini 4 Neon in **Plan** under **Auto** or **Full access**, the read-only sandbox also includes Git repositories registered in active projects on the same host and their linked worktrees. This includes delegated tasks. Switching to Build removes that extra access.

Environment links can limit a remote child's permissions. If a provider doesn't offer a saved or inherited mode, 456code uses the closest supported mode below it. For example, Coral runs **Auto** as **Auto-accept edits**. Antigravity threads stay on **Auto**, and each session uses it when offered. An explicit request to delegate with an unsupported mode fails.

## Remembering 456code tool approvals

When Codex asks to run a built-in 456code tool, such as starting a delegate, choose **Always allow in this project** to remember your approval for that tool and Codex instance. New threads in the same project use the saved approval.

Open **Settings → Tools → 456code tools** to revoke an approval. On mobile, open **Settings → Threads → 456code tools**. **Reset all** clears the approvals shown by your current filters.

## Git push hooks below Full access

When an agent below **Full access** opens a PR using 456code's built-in pull request tool and the push would execute local Git hooks (`pre-push`, `reference-transaction`, or `hook.<name>.command`), 456code prompts you every time—naming the branch and hook files/commands—before pushing.

- Declining cancels the push. There is no "always allow" option, and Plan mode prompts too.
- Providers that can't show this prompt push without running hooks and inform the agent.
- Direct shell commands (`git push`, `gh pr create`) follow the provider's normal command approval rules instead.

## Provider differences

Providers enforce permissions differently, and some read-only actions proceed even in **Supervised**:

- **Auto mode**: Supported by Codex, Claude and some Antigravity accounts. When an Antigravity session doesn't offer Auto, a Build thread on Auto shows a notice. It still reads files, edits the workspace and runs simple read-only commands such as `git status` without asking. Other commands ask, and so do edits outside the workspace or to Git's own files, such as `.git/config`. In **Plan**, every command asks. When the session does offer Auto, a Build thread on macOS can keep editing a file in `/tmp` without asking if the file is new since the session started and the agent has already edited it. Files in a Git checkout there still ask. OpenCode can still ask about commands and edits in Auto.
- **Claude**: In **Auto**, asks about actions its review leaves open (unavailable if disabled in Claude settings or by the model). In **Full access**, Claude's own settings can still require approval or block dangerous removals. While an approval is pending, steering with a message declines it and gives that agent or subagent your message as the reason. See [Send while an approval is waiting](./composer.md#send-while-an-approval-is-waiting).
- **Codex**: In **Full access**, skips dangerous-command prompts, though managed network restrictions can still prompt unless commands were allowed for the session.
  Codex offers only the modes your organization's `requirements.toml` or device management allows. If it rules out `danger-full-access`, **Full access** is unavailable and a thread already set to it runs in **Supervised**; if it also rules out `read-only`, pick a mode Codex offers. This covers sandbox requirements only, not approval-policy requirements, and when Codex can't report its requirements every mode stays offered.
- **Muse Code**: No **Auto-accept edits** (falls back to Supervised).
- **Antigravity**: May still send native approval prompts in **Full access**.
- **ACP Registry agents**: 456code answers their approval requests according to the selected mode; see [ACP Registry permissions](./providers-acp.md#permissions-and-terminals).

See the [provider guides](./install.md#providers) for provider-specific setup and limits.
