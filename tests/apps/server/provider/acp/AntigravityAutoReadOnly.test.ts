// tests/apps/server/provider/acp/AntigravityAutoReadOnly.test.ts
// keeps antigravity auto from asking about reads while still asking about anything that writes or spawns

import { describe, expect, it } from "vite-plus/test";
import { antigravityPermissionDisposition } from "../../../../../apps/server/src/provider/acp/AntigravityAcpSupport.ts";
import { isReadOnlyShellCommand } from "../../../../../apps/server/src/provider/acp/ReadOnlyShellCommand.ts";

const shellRequest = (commandLine: string) => ({
  sessionId: "session-1",
  toolCall: {
    toolCallId: "call-1",
    title: commandLine,
    kind: "execute" as const,
    rawInput: { CommandLine: commandLine },
  },
  options: [{ optionId: "allow", name: "Allow", kind: "allow_once" as const }],
});

describe("isReadOnlyShellCommand", () => {
  it.each([
    "rg --files --no-ignore dev-docs/dual-lift-turn",
    "rg --files --max-depth 3 /home/user/Projects/Tools/agentic-scratch",
    String.raw`rg -n "13\.5|\bmeta\b" src tests`,
    'sha256sum src/main.ts && rg -n "main" tests',
    'ls -la /tmp/engine && echo "---tools---" && ls -la /tmp/tools 2>/dev/null || true',
    "sed -n '1,200p' src/main.ts",
    "sed -n '1,200p;201q' src/main.ts",
    "sed -n '10,+20p' src/main.ts",
    "sed -n -e '1,20p' src/main.ts",
    "cd packages/app && git log --oneline -5 | head -3",
    "git -C packages/app status --short",
    "git --no-pager diff --exit-code",
    "git ls-files --exclude-standard",
    "find . -name '*.ts' -not -path './node_modules/*' | wc -l",
    "rg 'price$' src; cat README.md 2>&1",
    "uniq -f 1 file.txt",
    "ls\n\npwd",
    "ls |& head -5",
    "jq .scripts package.json",
    "git worktree list",
    "git worktree list --porcelain",
    "git remote -v",
    "git remote get-url origin",
    "git remote show -n origin",
    "git branch -a",
    "git branch --show-current",
    "git branch --list 'fix/*'",
    String.raw`git grep -n "foo\|bar" src`,
    "git cat-file -t HEAD",
    "git cat-file -p HEAD:README.md",
    "git cat-file --filter=blob:none --batch-all-objects --batch-check",
    "git diff --text",
    "git show-ref --heads",
    "git merge-base HEAD main",
    "git describe --tags",
    "git describe --tags --always",
    "git rev-list --count HEAD",
    "git rev-list --objects --filter=blob:none HEAD",
    "git check-ignore -v package.json",
    "git tag -l 'v*'",
    "test -f package.json && echo ok",
    "git diff b80b92c5f..HEAD -- zones/*/manifest.json",
    "git status \\\n  --short",
    String.raw`grep -n "foo\|bar" src/a.ts`,
  ])("allows %s", (command) => {
    expect(isReadOnlyShellCommand(command)).toBe(true);
  });

  it.each([
    "rm -rf build",
    "ls > listing.txt",
    "cat a 2>/dev/nullx",
    "echo $(rm -rf /)",
    "echo `whoami`",
    'echo "$HOME"',
    "ls && rm file",
    "cat file | sh",
    "ls & rm file",
    "ls &>/dev/null",
    "ls |",
    "ls &&",
    "ls ;; pwd",
    "FOO=1 ls",
    "/bin/ls",
    "ls # '\nrm -rf /\necho # '",
    'ls # "\nrm -rf /\necho # "',
    "find . -fprint\\0>/dev/null /tmp/out",
    "echo data >&1\r",
    "echo data >&1\u00a0",
    "find . -name '*.tmp' -delete",
    "find . -exec rm {} ;",
    "find . {-delete,}",
    "find . *",
    'echo "\\" x "; rm -rf build; echo \\"',
    "sort -uo out.txt in.txt",
    "sort --o=out.txt in.txt",
    "sort *",
    "git grep -Osh pattern",
    "git log --out=log.txt",
    "git diff --ext-diff",
    "git diff --textconv",
    "git log --show-signature",
    "git log --help",
    "rg --pre ./script pattern",
    String.raw`rg "term\"; rm file; echo \"" src`,
    String.raw`rg "13\.5$(touch marker)" src`,
    "sha256sum --check hashes",
    "rg -z pattern",
    "rg foo *",
    "sed -i 's/a/b/' file",
    "sed -n 'w out' file",
    "sed -n -e '1p' -e 'w out' file",
    "sed -n '1,10p' *",
    "sort -o out.txt in.txt",
    "uniq in.txt out.txt",
    "uniq - out.txt",
    "uniq -- in.txt -out",
    "uniq *",
    "tail -f server.log",
    "tail --follow server.log",
    "jq -n env",
    "jq -n '$ENV'",
    "git checkout main",
    "git diff --output=patch.diff",
    "git -c core.pager=evil log",
    "(ls)",
    "ls 'unterminated",
    "",
    "git grep -nO pat",
    "git grep --open-files-in-pager=sh pat",
    "git worktree add ../wt",
    "git worktree prune",
    "git worktree",
    "git remote add origin https://x",
    "git remote set-url origin https://x",
    "git remote show origin",
    "git branch new-branch",
    "git branch -v new-branch",
    "git branch -D old",
    "git branch --format a*",
    "git tag v1.0",
    "git tag -d v1.0",
    "git cat-file --t HEAD:file",
    "git cat-file --tex HEAD:file",
    "git cat-file --text HEAD:file",
    "git cat-file --fi HEAD:file",
    "git cat-file --filt HEAD:file",
    "git cat-file --filter HEAD:file",
    "git cat-file --filters HEAD:file",
    "git --git-dir=.git status",
    "git --git-dir /tmp/evil status",
    "git -C dir* status",
    "uniq dir/*.txt",
    "find . *.ts",
    "find . -*",
    "find . [a-z]*",
    "ls*",
    String.raw`grep "foo\\bar" src/a.ts`,
    'grep "foo\\\nbar" src/a.ts',
    "git status \\",
  ])("rejects %s", (command) => {
    expect(isReadOnlyShellCommand(command)).toBe(false);
  });
});

describe("Antigravity Auto read-only work", () => {
  it("runs read-only commands unasked in Auto", () => {
    expect(
      antigravityPermissionDisposition(
        { runtimeMode: "auto", cwd: "/workspace" },
        shellRequest("rg --files src"),
      ),
    ).toBe("allow");
    expect(
      antigravityPermissionDisposition(
        { runtimeMode: "auto", cwd: "/workspace" },
        {
          sessionId: "session-1",
          toolCall: {
            toolCallId: "call-1",
            title: "git status",
            kind: "execute",
            rawInput: { CommandLine: " ", command_line: "git status --short" },
          },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        },
      ),
    ).toBe("allow");
  });

  it("still asks about commands that are not read-only or spoof non-shell calls", () => {
    const auto = { runtimeMode: "auto" as const, cwd: "/workspace" };
    expect(antigravityPermissionDisposition(auto, shellRequest("rm -rf build"))).toBe("ask");
    expect(
      antigravityPermissionDisposition(auto, {
        sessionId: "session-1",
        toolCall: {
          toolCallId: "call-1",
          title: "Edit",
          kind: "edit",
          rawInput: { CommandLine: "ls" },
        },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      }),
    ).toBe("ask");
    expect(
      antigravityPermissionDisposition(auto, {
        sessionId: "session-1",
        toolCall: {
          toolCallId: "call-1",
          title: "Run mcp_github_create_issue",
          kind: "execute",
          rawInput: { CommandLine: "ls" },
        },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      }),
    ).toBe("ask");
    expect(
      antigravityPermissionDisposition(auto, {
        sessionId: "session-1",
        subject: { type: "command", command: "rm -rf /" },
        toolCall: {
          toolCallId: "call-1",
          title: "Read",
          kind: "read",
          rawInput: { CommandLine: "ls" },
        },
        options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
      }),
    ).toBe("ask");
    expect(
      antigravityPermissionDisposition(auto, {
        sessionId: "session-1",
        toolCall: {
          toolCallId: "call-1",
          title: "ls",
          kind: "execute",
          rawInput: { CommandLine: "ls" },
        },
        options: [{ optionId: "always", name: "Always", kind: "allow_always" }],
      }),
    ).toBe("ask");
  });

  it("still asks about read-only commands and reads when approvals are required", () => {
    for (const policy of [
      { runtimeMode: "auto" as const, cwd: "/workspace", approvalPolicy: "on-request" },
      { runtimeMode: "approval-required" as const, cwd: "/workspace" },
      { runtimeMode: "auto-accept-edits" as const, cwd: "/workspace" },
    ]) {
      expect(antigravityPermissionDisposition(policy, shellRequest("ls"))).toBe("ask");
    }
    expect(
      antigravityPermissionDisposition(
        { runtimeMode: "auto", cwd: "/workspace", approvalPolicy: "on-request" },
        {
          sessionId: "session-1",
          toolCall: { toolCallId: "call-1", title: "Read", kind: "read" },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        },
      ),
    ).toBe("ask");
  });

  it.each(["read", "search", "think"] as const)("runs %s tool calls unasked in Auto", (kind) => {
    expect(
      antigravityPermissionDisposition(
        { runtimeMode: "auto", cwd: "/workspace" },
        {
          sessionId: "session-1",
          toolCall: { toolCallId: "call-1", title: "Read", kind },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        },
      ),
    ).toBe("allow");
  });

  it("allows read-only shell commands in Plan under Auto and Full access while asking on python3 and denying edits", () => {
    for (const runtimeMode of ["auto", "full-access"] as const) {
      const policy = { runtimeMode, interactionMode: "plan" as const, cwd: "/workspace" };
      for (const command of ["ls", "rg --files src", "git status --short"]) {
        expect(antigravityPermissionDisposition(policy, shellRequest(command))).toBe("allow");
      }
      expect(antigravityPermissionDisposition(policy, shellRequest("python3 -c 'print(1)'"))).toBe(
        "ask",
      );
      expect(
        antigravityPermissionDisposition(policy, {
          sessionId: "session-1",
          toolCall: {
            toolCallId: "call-1",
            title: "Edit",
            kind: "edit",
            locations: [{ path: "/workspace/file.ts" }],
          },
          options: [{ optionId: "allow", name: "Allow", kind: "allow_once" }],
        }),
      ).toBe("deny");
    }
    expect(
      antigravityPermissionDisposition(
        { runtimeMode: "approval-required", interactionMode: "plan", cwd: "/workspace" },
        shellRequest("ls"),
      ),
    ).toBe("ask");
  });
});
