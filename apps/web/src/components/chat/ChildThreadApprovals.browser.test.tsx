// apps/web/src/components/chat/ChildThreadApprovals.browser.test.tsx
// checks child approval details and retry behavior

import type { ChildThreadApproval } from "@456code/client-runtime/state/thread-requests";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@456code/contracts/baseSchemas";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";

const state = vi.hoisted(() => ({
  respond: vi.fn(),
  writableEnvironment: "",
  approvalsAtom: null as unknown,
}));

vi.mock("../../state/session", async (original) => ({
  ...(await original<typeof import("../../state/session")>()),
  useEnvironmentScope: (id: EnvironmentId, scope: string) =>
    scope !== AuthSettingsWriteScope || id === state.writableEnvironment,
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));
vi.mock("../../state/environments", async (original) => ({
  ...(await original<typeof import("../../state/environments")>()),
  useEnvironmentConnected: () => true,
}));
vi.mock("../../state/threads", async (original) => ({
  ...(await original<typeof import("../../state/threads")>()),
  childThreadApprovalsAtom: () => state.approvalsAtom,
  threadEnvironment: { respondToApproval: {} },
}));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup(writableEnvironment = "") {
  state.writableEnvironment = writableEnvironment;
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  state.approvalsAtom = Atom.make<ReadonlyArray<ChildThreadApproval>>([
    {
      thread,
      title: "Compile task",
      mode: "auto-accept-edits",
      unavailableMode: "auto",
      approval: {
        requestId: RuntimeRequestId.make("approval"),
        requestKind: "command",
        detail: "Run compiler",
        options: [
          { decision: "accept", label: "Approve" },
          { decision: "acceptAlways", scope: "project", label: "Remember" },
        ],
        createdAt: "2026-11-01T00:00:00.000Z",
        responseCapability: "live",
      },
    },
  ]);
  return thread;
}

it("shows a failed decision and clears the error when the user retries", async () => {
  const thread = setup();
  await using screen = await render(
    <ChildThreadApprovals threadRef={thread} onOpenThread={() => {}} />,
  );
  await expect.element(screen.getByText(/This provider doesn’t offer Auto/)).toBeVisible();
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
  await screen.getByRole("button", { name: "Approve", exact: true }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});

it.each(["parent-env", "child-env"])(
  "checks the child's settings permission when only %s is writable",
  async (writableEnvironment) => {
    setup(writableEnvironment);
    const parent = {
      environmentId: EnvironmentId.make("parent-env"),
      threadId: ThreadId.make("parent"),
    };
    await using screen = await render(
      <ChildThreadApprovals threadRef={parent} onOpenThread={() => {}} />,
    );
    await expect
      .element(screen.getByRole("button", { name: "Approve", exact: true }))
      .toBeEnabled();
    const more = screen.getByRole("button", { name: "More approval options" });
    if (writableEnvironment === "parent-env") {
      await expect.element(more).not.toBeInTheDocument();
      return;
    }
    await more.click();
    await expect
      .element(screen.getByRole("menuitem", { name: "Always allow in this project" }))
      .toBeVisible();
  },
);
