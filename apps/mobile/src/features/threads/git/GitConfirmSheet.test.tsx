import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

type ActionProps = { label: string; disabled?: boolean; onPress: () => void };
type IntroProps = { title: string; description: string };
const state = vi.hoisted(() => ({
  refName: null as string | null,
  intro: null as IntroProps | null,
  actions: [] as ActionProps[],
  ran: [] as object[],
  refreshedBranches: [] as { name: string }[],
}));

vi.mock("react-native", () => ({
  ActivityIndicator: () => null,
  View: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: () => {} }),
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../../components/ui/FitSheet", () => ({
  FitSheet: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../components/ui/SheetIntro", () => ({
  SheetIntro: (props: IntroProps) => {
    state.intro = props;
    return null;
  },
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (
    target: {
      readonly kind: "status" | "listRefs";
      readonly omitWorkingTreeFiles?: boolean;
    } | null,
  ) =>
    target?.kind === "status" && state.refName !== null
      ? {
          data: {
            isRepo: true,
            isDefaultRef: true,
            hasPrimaryRemote: true,
            refName: state.refName,
            behindCount: 0,
            workingTree:
              target.omitWorkingTreeFiles === false
                ? { files: [{ path: "changed.ts", insertions: 1, deletions: 0 }] }
                : { files: [], filesOmitted: true },
          },
          error: null,
          isPending: false,
        }
      : { data: null, error: null, isPending: false },
}));
vi.mock("../../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: { id: "thread", environmentId: "environment" },
    selectedThreadProject: null,
  }),
}));
vi.mock("../../../state/use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: "/repo" }),
}));
vi.mock("../../../state/use-selected-thread-git-state", () => ({
  useSelectedThreadGitState: () => ({
    gitOperationLabel: null,
    selectedThreadBranches: [],
  }),
}));
vi.mock("../../../state/use-selected-thread-git-actions", () => ({
  useSelectedThreadGitActions: () => ({
    canWriteSourceControl: true,
    canCreateFeatureBranch: true,
    onRunSelectedThreadGitAction: (input: object) => {
      state.ran.push(input);
      return Promise.resolve(null);
    },
    refreshSelectedThreadBranches: () => Promise.resolve(state.refreshedBranches),
    onCreateSelectedThreadBranch: (refName: string) => {
      state.ran.push({ create: refName });
      return Promise.resolve(refName);
    },
  }),
}));
vi.mock("../../../state/vcs", () => ({
  vcsEnvironment: {
    status: (target: { readonly input?: { readonly omitWorkingTreeFiles?: boolean } }) => ({
      kind: "status" as const,
      omitWorkingTreeFiles: target.input?.omitWorkingTreeFiles,
    }),
    listRefs: () => ({ kind: "listRefs" as const }),
  },
}));
vi.mock("../thread-inspector-navigation", () => ({ useReturnToThread: () => () => {} }));
vi.mock("./gitSheetComponents", () => ({
  SheetActionButton: (props: ActionProps) => {
    state.actions.push(props);
    return null;
  },
}));
vi.mock("./GitPublishFiles", () => ({
  GitPublishFiles: () => null,
  useGitBranchFiles: () => ({
    pending: false,
    error: null,
    title: "",
    files: null,
  }),
}));

import { GitConfirmSheet } from "./GitConfirmSheet";

function setup(refName: string | null, params: Record<string, string>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.refName = refName;
  state.intro = null;
  state.actions = [];
  state.ran = [];
  const root = createRoot(document.createElement("div"));
  act(() => {
    root.render(
      <GitConfirmSheet
        route={{ params: { environmentId: "environment", threadId: "thread", ...params } }}
      />,
    );
  });
  // Each render registers Continue first, then the feature branch button.
  const [continueButton, featureBranchButton] = state.actions.slice(-2);
  return {
    continueButton: continueButton!,
    featureBranchButton: featureBranchButton!,
    [Symbol.dispose]() {
      act(() => root.unmount());
    },
  };
}

it("describes the action it runs on the branch that is checked out", async () => {
  const params = {
    confirmAction: "commit_push",
    branchName: "docs",
    includesCommit: "false",
    commitMessage: "from the route",
    filePaths: "a.ts,b.ts",
  };
  {
    using screen = setup("main", params);
    expect(state.intro).toMatchObject({
      title: "Commit & push to default branch?",
      description: expect.stringContaining('commit and push changes on "main"'),
    });
    expect(screen.continueButton.label).toBe("Commit & push to main");
    await act(async () => screen.continueButton.onPress());
    await act(async () => screen.featureBranchButton.onPress());
    expect(state.ran).toEqual([
      { action: "commit_push", expectedBranch: "main", filePaths: ["changed.ts"] },
    ]);
  }
  {
    using screen = setup("main", params);
    await act(async () => screen.featureBranchButton.onPress());
    expect(state.ran).toEqual([
      {
        action: "commit_push",
        expectedBranch: "main",
        featureBranch: true,
        filePaths: ["changed.ts"],
      },
    ]);
  }
});
