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
    'ls -la /tmp/engine && echo "---tools---" && ls -la /tmp/tools 2>/dev/null || true',
    "sed -n '1,200p' src/main.ts",
    "cd packages/app && git log --oneline -5 | head -3",
    "find . -name '*.ts' -not -path './node_modules/*' | wc -l",
    "rg 'price$' src; cat README.md 2>&1",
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
    "FOO=1 ls",
    "/bin/ls",
    "find . -name '*.tmp' -delete",
    "find . -exec rm {} ;",
    "find . {-delete,}",
    'echo "\\" x "; rm -rf build; echo \\"',
    "sort -uo out.txt in.txt",
    "sort --o=out.txt in.txt",
    "git grep -Osh pattern",
    "git log --out=log.txt",
    "rg --pre ./script pattern",
    "rg -z pattern",
    "sed -i 's/a/b/' file",
    "sed -n 'w out' file",
    "sort -o out.txt in.txt",
    "uniq in.txt out.txt",
    "git checkout main",
    "git diff --output=patch.diff",
    "git -c core.pager=evil log",
    "(ls)",
    "ls 'unterminated",
    "",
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
  });

  it("still asks about commands that are not read-only", () => {
    expect(
      antigravityPermissionDisposition(
        { runtimeMode: "auto", cwd: "/workspace" },
        shellRequest("rm -rf build"),
      ),
    ).toBe("ask");
  });

  it("still asks about read-only commands when approvals are required", () => {
    for (const policy of [
      { runtimeMode: "auto" as const, cwd: "/workspace", approvalPolicy: "on-request" },
      { runtimeMode: "approval-required" as const, cwd: "/workspace" },
      { runtimeMode: "auto-accept-edits" as const, cwd: "/workspace" },
    ]) {
      expect(antigravityPermissionDisposition(policy, shellRequest("ls"))).not.toBe("allow");
    }
  });

  it.each(["read", "search"] as const)("runs %s tool calls unasked in Auto", (kind) => {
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
});
