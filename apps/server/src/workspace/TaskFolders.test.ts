import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a clone needs a remote that never answers.
import * as NodeHttp from "node:http";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the hook signals through a FIFO.
import * as NodeChildProcess from "node:child_process";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- the hook signals through a FIFO.
import * as NodeFSP from "node:fs/promises";
import type * as NodeNet from "node:net";
import * as HostProcess from "@456code/shared/HostProcess";
import { assert, it } from "@effect/vitest";
import { EventId, ThreadId } from "@456code/contracts/baseSchemas";
import type { ManagedPolicyDocument } from "@456code/contracts/managedPolicy";
import type { ProjectTrackedFolder } from "@456code/contracts/project";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import { makeThread, threadCreatedEvent } from "../../testkit/PersistenceFixtures.ts";
import * as ServerConfig from "../config.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as TaskFolders from "./TaskFolders.ts";
import * as TaskFolderStore from "./TaskFolderStore.ts";
import {
  layerTaskFoldersWithGit,
  taskFoldersTestProjectId as projectId,
  type TaskFoldersTestState,
} from "./TaskFolders.testkit.ts";
import { withWorkspaceLease } from "./workspaceLease.ts";

const threadId = ThreadId.make("thread:task-folders");

const layerFor = (state: TaskFoldersTestState, policy?: ManagedPolicyDocument) =>
  layerTaskFoldersWithGit(state, policy).pipe(
    Layer.provideMerge(ProjectionStore.layer.pipe(Layer.provide(SqlitePersistence.layerMemory))),
    Layer.provideMerge(
      GitVcsDriver.layer.pipe(
        Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "t3-task-folders-" })),
        Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  );

const fixture = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const git = yield* GitVcsDriver.GitVcsDriver;
  const tmp = yield* fileSystem.realPath(
    yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-task-folders-" }),
  );
  const run = (cwd: string, ...args: ReadonlyArray<string>) =>
    git
      .execute({ operation: "task-folders-test", cwd, args })
      .pipe(Effect.map((result) => result.stdout.trim()));
  const repository = Effect.fnUntraced(function* (relative: string) {
    const folder = path.join(tmp, relative);
    yield* fileSystem.makeDirectory(folder, { recursive: true });
    yield* run(folder, "init", "-b", "main");
    yield* run(folder, "config", "user.email", "task-folders@example.test");
    yield* run(folder, "config", "user.name", "Task folders");
    yield* fileSystem.writeFileString(path.join(folder, "README.md"), `${relative}\n`);
    yield* run(folder, "add", ".");
    yield* run(folder, "commit", "-m", "initial");
    return folder;
  });
  const isLink = (target: string) =>
    fileSystem.readLink(target).pipe(Effect.option, Effect.map(Option.isSome));
  const worktreeCount = (folder: string) =>
    run(folder, "worktree", "list", "--porcelain").pipe(
      Effect.map((listed) => listed.split("\n").filter((line) => line.startsWith("worktree "))),
      Effect.map((worktrees) => worktrees.length),
    );
  return { fileSystem, path, tmp, run, repository, isLink, worktreeCount };
});

const tracked = (...folders: ReadonlyArray<string>): ReadonlyArray<ProjectTrackedFolder> =>
  folders.map((folder) => ({ path: folder, name: folder.split(/[\\/]/).at(-1)! }));

const create = Effect.fnUntraced(function* (
  branch: string,
  repositories?: ReadonlyArray<{ readonly path: string }>,
  baseBranch?: string,
  startFromOrigin = false,
) {
  const taskFolders = yield* TaskFolders.TaskFolders;
  const plan = yield* taskFolders.plan({ projectId, repositories });
  assert.isNotNull(plan);
  return yield* taskFolders.create({
    plan: plan!,
    branch,
    projectStart: { refName: "main", baseRefName: "main" },
    baseBranch,
    startFromOrigin,
  });
});

const withState = <A, E>(
  test: (
    state: TaskFoldersTestState,
  ) => Effect.Effect<A, E, Layer.Success<ReturnType<typeof layerFor>> | Scope.Scope>,
  policy?: ManagedPolicyDocument,
) => {
  const state: TaskFoldersTestState = { workspaceRoot: "/unset", trackedFolders: [], thread: null };
  return test(state).pipe(Effect.provide(layerFor(state, policy)), Effect.scoped);
};

it.live("lays a plain wrapper out as links around its repositories' worktrees", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository, isLink } = yield* fixture;
      const shop = path.join(tmp, "shop");
      const api = yield* repository("shop/services/api");
      const web = yield* repository("shop/web");
      const unpicked = yield* repository("shop/unpicked");
      yield* fileSystem.makeDirectory(path.join(shop, "notes"));
      yield* fileSystem.makeDirectory(path.join(shop, ".git-not"));
      yield* fileSystem.writeFileString(path.join(shop, "AGENTS.md"), "root rules\n");
      yield* fileSystem.writeFileString(path.join(shop, "services", "README.md"), "services\n");
      const unborn = path.join(shop, "unborn");
      yield* fileSystem.makeDirectory(unborn);
      yield* run(unborn, "init", "-b", "main");
      state.workspaceRoot = shop;
      state.trackedFolders = tracked(api, web, unpicked, unborn, path.join(shop, "notes"));

      const { taskFolder, branch } = yield* create("feature", [
        { path: api },
        { path: web },
        { path: unborn },
      ]);
      const root = taskFolder.root;

      assert.equal(branch, "feature");
      assert.deepEqual(
        { ...taskFolder, repositories: taskFolder.repositories.toSorted(byName) },
        {
          root,
          projectId,
          projectRoot: shop,
          anchor: shop,
          projectPath: root,
          projectIsWorktree: false,
          repositories: [
            {
              repositoryPath: api,
              worktreePath: path.join(root, "services", "api"),
              name: "api",
            },
            { repositoryPath: web, worktreePath: path.join(root, "web"), name: "web" },
          ],
        },
      );
      // Shared with the original, never copied.
      assert.equal(
        yield* fileSystem.readLink(path.join(root, "AGENTS.md")),
        path.join(shop, "AGENTS.md"),
      );
      assert.isTrue(yield* isLink(path.join(root, "notes")));
      // The folder leading to a repository is real, and still shows what else it holds.
      assert.isFalse(yield* isLink(path.join(root, "services")));
      assert.isTrue(yield* isLink(path.join(root, "services", "README.md")));
      // A tracked repository that was not chosen is absent: a link would be the original checkout.
      assert.isFalse(yield* fileSystem.exists(path.join(root, "unpicked")));
      // So is a chosen one with no commit yet, which has nothing to branch from.
      assert.isFalse(yield* fileSystem.exists(path.join(root, "unborn")));
      assert.isFalse(yield* fileSystem.exists(path.join(root, ".git")));
      for (const worktree of [path.join(root, "services", "api"), path.join(root, "web")]) {
        assert.equal(yield* run(worktree, "symbolic-ref", "--short", "HEAD"), "feature");
      }
      const taskFolders = yield* TaskFolders.TaskFolders;
      assert.deepEqual(yield* taskFolders.find(path.join(root, "web", "src")), taskFolder);

      // A file of the thread's own keeps the folder, and a folder that stays keeps its links.
      yield* fileSystem.writeFileString(path.join(root, "draft.md"), "mine\n");
      yield* taskFolders.remove({ root, force: false, forget: true });
      assert.equal(
        yield* fileSystem.readLink(path.join(root, "AGENTS.md")),
        path.join(shop, "AGENTS.md"),
      );
    }),
  ),
);

const byName = (left: { readonly name: string }, right: { readonly name: string }) =>
  left.name.localeCompare(right.name);

it.live("treats a plain wrapper with a partial .git directory as a plain wrapper", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, repository } = yield* fixture;
      const shop = path.join(tmp, "shop");
      const a = yield* repository("shop/a");
      const b = yield* repository("shop/b");
      // Some tools leave only `.git/info/exclude` behind; Git does not see a repository here.
      yield* fileSystem.makeDirectory(path.join(shop, ".git", "info"), { recursive: true });
      yield* fileSystem.writeFileString(
        path.join(shop, ".git", "info", "exclude"),
        "# tool-managed exclusions\n",
      );
      state.workspaceRoot = shop;
      state.trackedFolders = tracked(a, b);

      const taskFolders = yield* TaskFolders.TaskFolders;
      const plan = yield* taskFolders.plan({ projectId });
      assert.isFalse(plan?.projectIsRepository);

      const { taskFolder } = yield* create("feature");
      assert.isFalse(taskFolder.projectIsWorktree);
      assert.deepEqual(taskFolder.repositories.map((repository) => repository.name).toSorted(), [
        "a",
        "b",
      ]);
    }),
  ),
);

it.live("keeps a Git project and its sibling repository side by side", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, run, repository, worktreeCount } = yield* fixture;
      const ctx = yield* repository("x/ctx");
      const app = yield* repository("x/app");
      // A submodule comes with its repository's worktree, however that repository sets it up.
      const lib = yield* repository("x/app/vendor/lib");
      yield* fileSystem.writeFileString(
        path.join(app, ".gitmodules"),
        '[submodule "lib"]\n\tpath = vendor/lib\n',
      );
      state.workspaceRoot = ctx;
      state.trackedFolders = tracked(app, lib);

      // Named by a client that cannot tell it apart, the submodule is left to its repository.
      const { taskFolder } = yield* create("feature", [{ path: app }, { path: lib }]);

      assert.equal(taskFolder.anchor, path.dirname(ctx));
      assert.equal(taskFolder.projectPath, path.join(taskFolder.root, "ctx"));
      assert.isTrue(taskFolder.projectIsWorktree);
      assert.deepEqual(taskFolder.repositories, [
        { repositoryPath: app, worktreePath: path.join(taskFolder.root, "app"), name: "app" },
      ]);
      // `../app` from the thread's folder is the thread's own checkout of it.
      assert.equal(
        yield* run(
          path.join(taskFolder.projectPath, "..", "app"),
          "symbolic-ref",
          "--short",
          "HEAD",
        ),
        "feature",
      );
      assert.equal(
        yield* run(taskFolder.projectPath, "symbolic-ref", "--short", "HEAD"),
        "feature",
      );
      assert.equal(yield* worktreeCount(ctx), 2);
      assert.equal(yield* worktreeCount(lib), 1);

      // Removing the project checkout would also remove an archived thread's sibling checkout.
      const taskFolders = yield* TaskFolders.TaskFolders;
      const { root } = taskFolder;
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const worktreePath = path.join(root, "app", "src");
      yield* fileSystem.makeDirectory(worktreePath);
      yield* projections.apply(
        threadCreatedEvent("sibling", makeThread(threadId, now, { worktreePath, archivedAt: now })),
      );
      const removal = yield* taskFolders
        .removeWorktree({
          cwd: ctx,
          path: taskFolder.projectPath,
          force: true,
        })
        .pipe(Effect.exit);
      assert.isTrue(yield* fileSystem.exists(worktreePath));
      assert.include((yield* Effect.flip(removal)).message, "still used by a thread");
      assert.isTrue(yield* fileSystem.exists(taskFolder.projectPath));

      // A file the thread left beside its checkouts keeps the folder, and the record of it.
      yield* fileSystem.writeFileString(path.join(root, "notes.md"), "mine\n");
      const first = yield* taskFolders.remove({
        root,
        force: false,
        forget: true,
      });
      assert.deepEqual(
        first.kept.map((entry) => entry.path),
        [root],
      );
      assert.isNotNull(yield* taskFolders.find(root));
      const second = yield* taskFolders.remove({
        root,
        force: true,
        forget: true,
      });
      assert.deepEqual(second.kept, []);
      assert.isFalse(yield* fileSystem.exists(root));
      assert.isNull(yield* taskFolders.find(root));
    }),
  ),
);

it.live.each([{ projectIsRepository: true }])(
  "answers an existing thread's worktree request with a task folder, project is a repository=$projectIsRepository",
  ({ projectIsRepository }) =>
    withState((state) =>
      Effect.gen(function* () {
        const { path, tmp, run, repository } = yield* fixture;
        const shop = projectIsRepository ? yield* repository("shop") : path.join(tmp, "shop");
        const api = yield* repository("shop/api");
        const web = yield* repository("web");
        state.workspaceRoot = shop;
        state.trackedFolders = tracked(api, web);
        const taskFolders = yield* TaskFolders.TaskFolders;
        const request = { cwd: shop, refName: "main", newRefName: "feature", path: null };

        const created = yield* taskFolders.createForProjectFolder(request);

        const taskFolder = yield* taskFolders.find(created!.worktree.path);
        assert.deepEqual(created, {
          worktree: { path: taskFolder!.projectPath, refName: "feature" },
        });
        assert.equal(taskFolder!.projectIsWorktree, projectIsRepository);
        assert.sameMembers(
          taskFolder!.repositories.map((entry) => entry.repositoryPath),
          [api, web],
        );
        for (const worktree of [
          ...(projectIsRepository ? [taskFolder!.projectPath] : []),
          ...taskFolder!.repositories.map((entry) => entry.worktreePath),
        ]) {
          assert.equal(yield* run(worktree, "symbolic-ref", "--short", "HEAD"), "feature");
        }
        // A chosen path, an existing branch and a folder that is no project stay single worktrees.
        for (const single of [
          { ...request, path: path.join(tmp, "elsewhere") },
          { cwd: shop, refName: "main", path: null },
          { ...request, cwd: web },
        ]) {
          assert.isNull(yield* taskFolders.createForProjectFolder(single));
        }
      }),
    ),
);

it.live("puts a clone the project ignores inside the project's worktree", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, run, repository } = yield* fixture;
      const project = yield* repository("p");
      yield* fileSystem.writeFileString(path.join(project, ".gitignore"), "vendor/\n");
      yield* run(project, "add", ".");
      yield* run(project, "commit", "-m", "ignore vendor");
      const lib = yield* repository("p/vendor/lib");
      state.workspaceRoot = project;
      state.trackedFolders = tracked(lib);

      const { taskFolder } = yield* create("feature");

      assert.equal(taskFolder.projectPath, taskFolder.root);
      assert.equal(
        taskFolder.repositories[0]?.worktreePath,
        path.join(taskFolder.root, "vendor", "lib"),
      );
      assert.equal(
        yield* run(path.join(taskFolder.root, "vendor", "lib"), "symbolic-ref", "--short", "HEAD"),
        "feature",
      );
      assert.equal(yield* run(taskFolder.root, "status", "--porcelain"), "");
    }),
  ),
);

it.live("refuses a forced retry after another thread takes the worktree", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository } = yield* fixture;
      const cwd = yield* repository("shop");
      state.workspaceRoot = cwd;
      const worktreePath = path.join(tmp, "feature");
      yield* run(cwd, "worktree", "add", "-q", "-b", "feature", worktreePath);
      const taskFolders = yield* TaskFolders.TaskFolders;
      const remove = (force: boolean) =>
        taskFolders.removeWorktree({
          cwd,
          path: worktreePath,
          force,
        });
      const file = path.join(worktreePath, "README.md");
      yield* fileSystem.writeFileString(file, "uncommitted");
      assert.deepEqual(yield* taskFolders.worktreeThreadIds(worktreePath), []);
      yield* remove(false).pipe(Effect.flip);

      const projections = yield* ProjectionStore.ProjectionStoreV2;
      yield* projections.apply(
        threadCreatedEvent("joined", makeThread(threadId, yield* DateTime.now, { worktreePath })),
      );
      yield* fileSystem.writeFileString(file, "new thread's work");
      const retry = yield* remove(true).pipe(Effect.exit);
      assert.equal(yield* fileSystem.readFileString(file), "new thread's work");
      assert.include((yield* Effect.flip(retry)).message, "still used by a thread");
    }),
  ),
);

it.live("finishes removing a worktree after the client that asked disconnects", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository } = yield* fixture;
      const cwd = yield* repository("shop");
      state.workspaceRoot = cwd;
      const parent = path.join(tmp, "worktrees");
      const worktreePath = path.join(parent, "feature");
      yield* run(cwd, "worktree", "add", "-q", "-b", "feature", worktreePath);
      const taskFolders = yield* TaskFolders.TaskFolders;
      const watching = yield* Deferred.make<void>();
      const moving = yield* fileSystem
        .watch(parent, { onReady: () => Deferred.doneUnsafe(watching, Effect.void) })
        .pipe(Stream.runHead, Effect.forkScoped);
      yield* Deferred.await(watching);
      const request = yield* taskFolders
        .removeWorktree({ cwd, path: worktreePath, force: true })
        .pipe(Effect.forkScoped);
      yield* Fiber.join(moving);
      yield* Fiber.interrupt(request);

      // The removal holds the lease until it is done.
      yield* withWorkspaceLease(worktreePath, Effect.void);
      assert.deepEqual(yield* fileSystem.readDirectory(parent), []);
      assert.isFalse(yield* fileSystem.exists(path.join(cwd, ".git", "worktrees", "feature")));
    }).pipe(Effect.scoped),
  ),
);

it.live("keeps a nested checkout until the thread using its task folder is deleted", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, repository } = yield* fixture;
      const api = yield* repository("shop/api");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api);
      const { taskFolder } = yield* create("feature");
      const nested = taskFolder.repositories[0]!.worktreePath;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const remove = taskFolders.removeWorktree({
        cwd: api,
        path: nested,
        force: true,
      });
      const projections = yield* ProjectionStore.ProjectionStoreV2;
      const now = yield* DateTime.now;
      const thread = makeThread(threadId, now, { worktreePath: taskFolder.root, archivedAt: now });
      yield* projections.apply(threadCreatedEvent("parent", thread));
      const file = path.join(nested, "draft.txt");
      yield* fileSystem.writeFileString(file, "unsaved work");
      const removal = yield* Effect.exit(remove);
      assert.isTrue(yield* fileSystem.exists(file));
      assert.include((yield* Effect.flip(removal)).message, "still used by a thread");

      yield* projections.apply({
        id: EventId.make("deleted"),
        type: "thread.deleted",
        threadId,
        occurredAt: now,
        payload: { ...thread, deletedAt: now },
      });
      yield* remove;
      assert.isFalse(yield* fileSystem.exists(nested));
      assert.isTrue(yield* fileSystem.exists(taskFolder.root));
    }),
  ),
);

it.live("keeps a worktree while another project's folder lies inside it", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository } = yield* fixture;
      const shop = path.join(tmp, "shop");
      const api = yield* repository("shop/api");
      state.workspaceRoot = shop;
      state.trackedFolders = tracked(api);
      const taskFolders = yield* TaskFolders.TaskFolders;
      const remove = (target: string) =>
        taskFolders.removeWorktree({
          cwd: api,
          path: target,
          force: true,
        });

      // A project added through a symbolic link into a plain worktree.
      const plain = path.join(tmp, "plain");
      yield* run(api, "worktree", "add", "-q", "-b", "plain", plain);
      const link = path.join(tmp, "link");
      yield* fileSystem.symlink(plain, link);
      state.otherProjectRoots = [link];
      assert.include((yield* remove(plain).pipe(Effect.flip)).message, "still used");
      assert.isTrue(yield* fileSystem.exists(plain));

      // Removing a task folder's project folder takes its repositories' worktrees with it.
      const { taskFolder } = yield* create("feature", [{ path: api }]);
      state.otherProjectRoots = [taskFolder.repositories[0]!.worktreePath];
      assert.include(
        (yield* remove(taskFolder.projectPath).pipe(Effect.flip)).message,
        "still used",
      );
      assert.isTrue(yield* fileSystem.exists(taskFolder.root));

      state.otherProjectRoots = [];
      yield* remove(plain);
      yield* remove(taskFolder.projectPath);
      assert.isFalse(yield* fileSystem.exists(plain));
      assert.isFalse(yield* fileSystem.exists(taskFolder.root));
    }),
  ),
);

it.live("starts a repository added later from the thread's base branch", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { path, tmp, run, repository } = yield* fixture;
      const web = yield* repository("shop/web");
      const api = yield* repository("shop/api");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(web, api);
      yield* run(api, "switch", "-c", "release");
      yield* run(api, "commit", "--allow-empty", "-m", "release work");
      yield* run(api, "switch", "main");
      const { taskFolder, branch } = yield* create("feature", [{ path: web }], "release");
      state.thread = { worktreePath: taskFolder.projectPath, branch };

      yield* (yield* TaskFolders.TaskFolders).addRepository({ threadId, repositoryPath: api });

      const checkout = path.join(taskFolder.root, "api");
      assert.equal(yield* run(checkout, "branch", "--show-current"), branch);
      assert.equal(yield* run(checkout, "log", "-1", "--format=%s"), "release work");
    }),
  ),
);

it.live("starts each repository from the base branch where it has one", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { path, tmp, run, repository } = yield* fixture;
      const api = yield* repository("shop/api");
      const web = yield* repository("shop/web");
      yield* run(api, "checkout", "-b", "release");
      yield* run(api, "commit", "--allow-empty", "-m", "release work");
      yield* run(api, "checkout", "main");
      yield* run(api, "tag", "release", "main");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api, web);

      const { taskFolder } = yield* create("feature", undefined, "release");

      const head = (cwd: string, ref: string) => run(cwd, "rev-parse", ref);
      assert.equal(
        yield* head(path.join(taskFolder.root, "api"), "HEAD"),
        yield* head(api, "refs/heads/release"),
      );
      assert.equal(
        yield* head(path.join(taskFolder.root, "web"), "HEAD"),
        yield* head(web, "main"),
      );
      // A worktree an existing thread asks for starts its repositories from the chosen base too.
      const requested = yield* (yield* TaskFolders.TaskFolders).createForProjectFolder({
        cwd: state.workspaceRoot,
        refName: "release",
        newRefName: "later",
        path: null,
      });
      assert.equal(
        yield* head(path.join(requested!.worktree.path, "api"), "HEAD"),
        yield* head(api, "refs/heads/release"),
      );

      // `HEAD` is what a client sends for no base: the local default branch, unpushed work and
      // all, not the remote's last-fetched one.
      yield* run(tmp, "clone", "-q", "--bare", web, "web-origin.git");
      yield* run(web, "remote", "add", "origin", path.join(tmp, "web-origin.git"));
      yield* run(web, "fetch", "-q", "origin");
      yield* run(web, "remote", "set-head", "origin", "main");
      yield* run(web, "commit", "--allow-empty", "-m", "unpushed");
      const unset = yield* create("no-base", [{ path: web }], "HEAD");
      assert.equal(
        yield* head(path.join(unset.taskFolder.root, "web"), "HEAD"),
        yield* head(web, "main"),
      );

      // Only the remote has published. A local branch named origin/published tracks main.
      yield* run(web, "push", "origin", "HEAD:refs/heads/published");
      yield* run(web, "branch", "--track", "origin/published", "refs/remotes/origin/main");
      for (const fresh of [false, true]) {
        const result = yield* create(
          fresh ? "fresh" : "cached",
          [{ path: web }],
          "published",
          fresh,
        );
        assert.equal(
          yield* head(path.join(result.taskFolder.root, "web"), "HEAD"),
          yield* head(web, "refs/remotes/origin/published"),
        );
      }
    }),
  ),
);

it.live("gives parallel renames in shared repositories distinct branch names", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { path, tmp, run, repository } = yield* fixture;
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(yield* repository("shop/api"), yield* repository("shop/web"));
      const folders = yield* TaskFolders.TaskFolders;
      const launches = [yield* create("temp-a"), yield* create("temp-b")];
      const results = yield* Effect.forEach(
        launches,
        ({ taskFolder, branch }) =>
          folders
            .renameBranch({ root: taskFolder.root, oldBranch: branch, newBranch: "fix-login" })
            .pipe(Effect.result),
        { concurrency: 2 },
      );
      const names = yield* Effect.forEach(launches, ({ taskFolder }) =>
        Effect.forEach(taskFolder.repositories, ({ worktreePath }) =>
          run(worktreePath, "branch", "--show-current"),
        ),
      );
      for (const branch of ["fix-login", "fix-login-2"]) {
        assert.lengthOf(
          names.filter((pair) => pair.every((name) => name === branch)),
          1,
        );
      }
      for (const result of results) {
        yield* Effect.fromResult(result);
      }
    }),
  ),
);

it.live("gives every repository one branch name when one of them already has it", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { path, tmp, run, repository } = yield* fixture;
      const api = yield* repository("shop/api");
      const web = yield* repository("shop/web");
      yield* run(web, "branch", "Feature");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api, web);

      const { taskFolder, branch } = yield* create("feature");

      assert.equal(branch, "feature-2");
      for (const repositoryWorktree of taskFolder.repositories) {
        assert.equal(
          yield* run(repositoryWorktree.worktreePath, "symbolic-ref", "--short", "HEAD"),
          "feature-2",
        );
      }
      assert.deepEqual((yield* run(api, "branch", "--format=%(refname:short)")).split("\n"), [
        "feature-2",
        "main",
      ]);

      const renamed = yield* (yield* TaskFolders.TaskFolders).renameBranch({
        root: taskFolder.root,
        oldBranch: "feature-2",
        // Taken in `web` only, so every checkout moves past it together.
        newBranch: "feature",
      });
      assert.equal(renamed.branch, "feature-2");
      yield* run(api, "branch", "fix-login");
      // Earlier runs left the first 50 names taken across the two repositories.
      yield* (yield* GitVcsDriver.GitVcsDriver).execute({
        operation: "task-folders-test",
        cwd: web,
        args: ["update-ref", "--stdin"],
        stdin: Array.from(
          { length: 49 },
          (_, index) => `create refs/heads/fix-login-${index + 2} HEAD\n`,
        ).join(""),
      });
      yield* run(api, "branch", "Fix-Login-51/child");
      assert.deepEqual(
        yield* (yield* TaskFolders.TaskFolders).renameBranch({
          root: taskFolder.root,
          oldBranch: "feature-2",
          newBranch: "fix-login",
        }),
        { branch: "fix-login-52" },
      );
      for (const checkout of taskFolder.repositories) {
        assert.equal(yield* run(checkout.worktreePath, "branch", "--show-current"), "fix-login-52");
      }
    }),
  ),
);

it.live("flattens a branch name whose parent path is a branch in one repository", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { path, tmp, run, repository } = yield* fixture;
      const api = yield* repository("shop/api");
      const web = yield* repository("shop/web");
      yield* run(web, "branch", "Dev");
      yield* run(web, "branch", "feat");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api, web);

      const { taskFolder, branch } = yield* create("dev/abcd1234");
      assert.equal(branch, "dev-abcd1234");
      assert.deepEqual(
        yield* (yield* TaskFolders.TaskFolders).renameBranch({
          root: taskFolder.root,
          oldBranch: branch,
          newBranch: "Feat/add-search",
        }),
        { branch: "Feat-add-search" },
      );
      assert.equal(
        yield* run(path.join(taskFolder.root, "web"), "symbolic-ref", "--short", "HEAD"),
        "Feat-add-search",
      );
    }),
  ),
);

it.live("removes what it created when one repository fails", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository, worktreeCount } = yield* fixture;
      const api = yield* repository("shop/api");
      // Git keeps its worktrees in a folder of this name, so none can be added here.
      const broken = yield* repository("shop/broken");
      yield* fileSystem.writeFileString(path.join(broken, ".git", "worktrees"), "");
      yield* fileSystem.writeFileString(path.join(tmp, "shop", "AGENTS.md"), "rules\n");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api, broken);
      const config = yield* ServerConfig.ServerConfig;

      // Named, so neither may be left out.
      const error = yield* create("feature", [{ path: api }, { path: broken }]).pipe(Effect.flip);

      assert.include(String((error as { readonly detail?: string }).detail), "broken worktree");
      assert.equal(yield* worktreeCount(api), 1);
      assert.equal(yield* run(api, "branch", "--format=%(refname:short)"), "main");
      assert.deepEqual(yield* fileSystem.readDirectory(path.join(config.worktreesDir, "shop")), []);
      assert.deepEqual(yield* (yield* TaskFolderStore.TaskFolderStore).list, []);
      assert.isTrue(yield* fileSystem.exists(path.join(tmp, "shop", "AGENTS.md")));
    }),
  ),
);

it.live("keeps a branch another process made while a cancelled checkout waited", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { tmp, path, run, repository } = yield* fixture;
      const api = yield* repository("shop/api");
      const app = yield* repository("shop/app");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api, app);
      const waiting = yield* Deferred.make<void>();
      state.onCreateWorktree = (cwd) =>
        cwd === app
          ? Deferred.succeed(waiting, undefined).pipe(Effect.andThen(Effect.never))
          : Effect.void;

      const fiber = yield* create("feature", [{ path: api }, { path: app }]).pipe(Effect.forkChild);
      yield* Deferred.await(waiting);
      yield* run(app, "branch", "feature", "HEAD");
      yield* Fiber.interrupt(fiber);

      assert.equal(
        yield* run(app, "branch", "--list", "feature", "--format=%(refname:short)"),
        "feature",
      );
    }),
  ),
);

it.live("deletes the branch it made when cancelled during a checkout hook", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, tmp, path, run, repository, worktreeCount } = yield* fixture;
      const api = yield* repository("shop/api");
      const app = yield* repository("shop/app");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = tracked(api, app);
      // Unlocked, the registration no longer carries createWorktree's reason, so it cannot be
      // released and the branch cannot be deleted while the checkout still holds it.
      const started = path.join(tmp, "hook-started");
      yield* Effect.promise(
        () =>
          new Promise<void>((resolve, reject) =>
            NodeChildProcess.execFile("mkfifo", [started], (error) =>
              error ? reject(error) : resolve(),
            ),
          ),
      );
      const hook = path.join(app, ".git", "hooks", "post-checkout");
      yield* fileSystem.writeFileString(
        hook,
        `#!/bin/sh\ngit worktree unlock "$PWD"\necho started > "${started}"\nsleep 2\n`,
      );
      yield* fileSystem.chmod(hook, 0o755);

      const fiber = yield* create("feature", [{ path: api }, { path: app }]).pipe(Effect.forkChild);
      yield* Effect.promise(() => NodeFSP.readFile(started, "utf8"));
      yield* Fiber.interrupt(fiber);

      assert.equal(yield* run(app, "branch", "--list", "feature"), "");
      assert.equal(yield* worktreeCount(app), 1);
    }),
  ),
);

it.live("stops a multi-repository folder when interrupted while a submodule clones", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository, worktreeCount } = yield* fixture;
      // A remote that accepts the clone's request and never answers, like a very large one.
      let markRequested = () => {};
      const requested = new Promise<void>((resolve) => {
        markRequested = resolve;
      });
      const sockets = new Set<NodeNet.Socket>();
      const server = NodeHttp.createServer(() => markRequested());
      server.on("connection", (socket) => sockets.add(socket));
      yield* Effect.acquireRelease(
        Effect.callback<number>((resume) => {
          server.listen(0, "127.0.0.1", () =>
            resume(Effect.succeed((server.address() as NodeNet.AddressInfo).port)),
          );
        }),
        () =>
          Effect.sync(() => {
            for (const socket of sockets) socket.destroy();
            server.close();
          }),
      ).pipe(
        Effect.tap((port) =>
          Effect.gen(function* () {
            const api = yield* repository("shop/api");
            const app = yield* repository("shop/app");
            yield* fileSystem.writeFileString(
              path.join(app, ".gitmodules"),
              `[submodule "big"]\n\tpath = vendor/big\n\turl = http://127.0.0.1:${port}/big.git\n`,
            );
            const head = yield* run(app, "rev-parse", "HEAD");
            yield* run(app, "update-index", "--add", "--cacheinfo", `160000,${head},vendor/big`);
            yield* run(app, "add", ".gitmodules");
            yield* run(app, "commit", "-m", "big submodule");
            state.workspaceRoot = path.join(tmp, "shop");
            state.trackedFolders = tracked(api, app);
          }),
        ),
      );

      const fiber = yield* create("feature", [
        { path: path.join(tmp, "shop", "api") },
        { path: path.join(tmp, "shop", "app") },
      ]).pipe(Effect.forkChild);
      yield* Effect.promise(() => requested);

      const stopped = yield* Fiber.interrupt(fiber).pipe(
        Effect.timeoutOption("5 seconds"),
        Effect.map(Option.isSome),
      );
      // Let the clone fail so the fiber can end either way.
      for (const socket of sockets) socket.destroy();
      server.close();
      yield* Fiber.await(fiber);

      assert.isTrue(stopped, "the clone kept the interrupt waiting");
      for (const name of ["api", "app"]) {
        assert.equal(yield* worktreeCount(path.join(tmp, "shop", name)), 1);
      }
      assert.deepEqual(yield* (yield* TaskFolderStore.TaskFolderStore).list, []);
    }),
  ),
);

it.live("leaves out a repository found in the project when its worktree fails", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, run, repository, worktreeCount } = yield* fixture;
      const project = yield* repository("p");
      yield* fileSystem.writeFileString(path.join(project, ".gitignore"), "tmp/\n");
      yield* run(project, "add", ".");
      yield* run(project, "commit", "-m", "ignore tmp");
      const lib = yield* repository("p/vendor/lib");
      // A stray copy nobody added; Git keeps its worktrees in a folder of this name.
      const copy = yield* repository("p/tmp/copy");
      yield* fileSystem.writeFileString(path.join(copy, ".git", "worktrees"), "");
      state.workspaceRoot = project;
      state.trackedFolders = [];
      const taskFolders = yield* TaskFolders.TaskFolders;
      const plan = yield* taskFolders.plan({ projectId });
      assert.deepEqual(plan?.optionalRepositories?.toSorted(), [copy, lib].toSorted());

      const { taskFolder, skippedRepositories } = yield* create("feature");

      assert.deepEqual(
        taskFolder.repositories.map((checkout) => checkout.repositoryPath),
        [lib],
      );
      assert.deepEqual(
        skippedRepositories.map((skipped) => skipped.path),
        [copy],
      );
      assert.include(skippedRepositories[0]!.detail, "copy worktree");
      assert.include(
        TaskFolders.leftOutRepositoriesDetail(skippedRepositories),
        "Continued without it.",
      );
      assert.equal(yield* worktreeCount(copy), 1);
      assert.equal(
        yield* run(taskFolder.projectPath, "symbolic-ref", "--short", "HEAD"),
        "feature",
      );
      assert.lengthOf(yield* (yield* TaskFolderStore.TaskFolderStore).list, 1);

      // A worktree request with no way to show a warning leaves nothing out.
      const error = yield* taskFolders
        .createForProjectFolder({ cwd: project, refName: "main", newRefName: "other", path: null })
        .pipe(Effect.flip);
      assert.include(error.detail, "copy worktree");
      assert.lengthOf(yield* (yield* TaskFolderStore.TaskFolderStore).list, 1);
    }),
  ),
);

it.live("fails a plain folder whose every found repository fails", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, repository } = yield* fixture;
      const broken = yield* repository("shop/broken");
      yield* fileSystem.writeFileString(path.join(broken, ".git", "worktrees"), "");
      state.workspaceRoot = path.join(tmp, "shop");
      state.trackedFolders = [];

      const error = yield* create("feature").pipe(Effect.flip);

      assert.include(String((error as { readonly detail?: string }).detail), "broken worktree");
      assert.isDefined((error as { readonly cause?: unknown }).cause);
      assert.deepEqual(yield* (yield* TaskFolderStore.TaskFolderStore).list, []);
    }),
  ),
);

it.live("leaves out a found folder that holds only a bare repository and its worktrees", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository } = yield* fixture;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const store = yield* TaskFolderStore.TaskFolderStore;
      const shop = path.join(tmp, "shop");
      const container = path.join(shop, "tools");
      const source = yield* repository("source");
      yield* run(tmp, "clone", "--bare", source, path.join(container, ".bare"));
      yield* fileSystem.writeFileString(path.join(container, ".git"), "gitdir: ./.bare\n");
      yield* run(container, "worktree", "add", "main", "main");
      state.workspaceRoot = shop;
      state.trackedFolders = [];

      const alone = yield* create("feature").pipe(Effect.flip);
      assert.include(alone.detail, "branches in tools");
      assert.deepEqual(yield* store.list, []);

      const api = yield* repository("shop/api");
      const found = yield* create("feature");
      assert.deepEqual(
        found.taskFolder.repositories.map((checkout) => checkout.repositoryPath),
        [api],
      );
      assert.deepEqual(
        found.skippedRepositories.map((skipped) => skipped.path),
        [container],
      );

      const named = { projectId, repositories: [{ path: api }, { path: container }] };
      const start = {
        branch: "named",
        projectStart: { refName: "main", baseRefName: "main" },
        startFromOrigin: false,
      } as const;
      const agentPlan = yield* taskFolders.plan({ ...named, discoveredOptional: true });
      const delegated = yield* taskFolders.create({ ...start, plan: agentPlan! });
      assert.deepEqual(
        delegated.skippedRepositories.map((skipped) => skipped.path),
        [container],
      );
      const personPlan = yield* taskFolders.plan(named);
      const refused = yield* taskFolders
        .create({ ...start, branch: "chosen", plan: personPlan! })
        .pipe(Effect.flip);
      assert.include(refused.detail, "branches in tools");
    }),
  ),
);

it.live("selects every tracked repository up to eight and none beyond", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository } = yield* fixture;
      const taskFolders = yield* TaskFolders.TaskFolders;
      // Outside the project folder, so the stored list alone says which are tracked.
      const folders = yield* Effect.forEach(
        Array.from({ length: 9 }, (_, index) => `repos/r${index}`),
        repository,
        { concurrency: 3 },
      );
      const plain = path.join(tmp, "shop", "notes");
      yield* fileSystem.makeDirectory(plain, { recursive: true });
      state.workspaceRoot = path.join(tmp, "shop");

      state.trackedFolders = tracked(plain);
      assert.isNull(yield* taskFolders.plan({ projectId }));
      // A named choice is refused, not dropped, when the project has no repository left.
      assert.include(
        (yield* taskFolders.plan({ projectId, repositories: [{ path: plain }] }).pipe(Effect.flip))
          .detail,
        "is not a Git repository",
      );

      state.trackedFolders = tracked(...folders.slice(0, 8), plain);
      assert.lengthOf((yield* taskFolders.plan({ projectId }))!.repositories, 8);
      // One with no commit yet does not count toward the eight.
      const unborn = path.join(tmp, "repos", "unborn");
      yield* fileSystem.makeDirectory(unborn, { recursive: true });
      yield* run(unborn, "init", "-b", "main");
      state.trackedFolders = tracked(...folders.slice(0, 8), unborn, plain);
      assert.lengthOf((yield* taskFolders.plan({ projectId }))!.repositories, 8);

      state.trackedFolders = tracked(...folders, plain);
      assert.lengthOf((yield* taskFolders.plan({ projectId }))!.repositories, 0);
      assert.lengthOf((yield* taskFolders.plan({ projectId, uncapped: true }))!.repositories, 9);
      const chosen = yield* taskFolders.plan({
        projectId,
        repositories: [{ path: folders[8]! }, { path: `${folders[8]!}${path.sep}` }],
      });
      assert.deepEqual(chosen?.repositories, [{ name: "r8", path: folders[8]! }]);
      assert.isFalse(chosen?.projectIsRepository);

      for (const [requested, detail] of [
        [path.join(tmp, "shop", "untracked"), "is not a tracked folder"],
        [plain, "is not a Git repository"],
      ] as const) {
        const error = yield* taskFolders
          .plan({ projectId, repositories: [{ path: requested }] })
          .pipe(Effect.flip);
        assert.include(error.detail, detail);
      }
    }),
  ),
);

it.live("adds a repository to an existing task folder on the thread's branch", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, run, repository, isLink } = yield* fixture;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const shop = path.join(tmp, "shop");
      const api = yield* repository("shop/api");
      const web = yield* repository("shop/web");
      yield* fileSystem.makeDirectory(path.join(shop, "tools"), { recursive: true });
      yield* fileSystem.makeDirectory(path.join(shop, "taken"), { recursive: true });
      yield* fileSystem.makeDirectory(path.join(shop, "unborn"), { recursive: true });
      yield* fileSystem.writeFileString(path.join(shop, "tools", "run.sh"), "#!/bin/sh\n");
      state.workspaceRoot = shop;
      const { taskFolder } = yield* create("feature", [{ path: api }]);
      const root = taskFolder.root;
      assert.isTrue(yield* isLink(path.join(root, "tools")));
      state.thread = { worktreePath: root, branch: "feature" };
      // `late` and `taken` become repositories only after the task folder exists.
      const late = yield* repository("shop/tools/late");
      const taken = yield* repository("shop/taken");

      const withWeb = yield* taskFolders.addRepository({ threadId, repositoryPath: web });
      assert.deepEqual(
        withWeb.repositories.map((entry) => entry.worktreePath),
        [path.join(root, "api"), path.join(root, "web")],
      );
      assert.equal(
        yield* run(path.join(root, "web"), "symbolic-ref", "--short", "HEAD"),
        "feature",
      );

      // The thread's record can lag a rename of its branch; the checkouts say which one it is.
      state.thread = { worktreePath: root, branch: "name-before-the-rename" };
      // The link that stood for `tools` becomes a folder: the worktree, and links to the rest.
      yield* taskFolders.addRepository({ threadId, repositoryPath: late });
      assert.isFalse(yield* isLink(path.join(root, "tools")));
      assert.equal(
        yield* fileSystem.readLink(path.join(root, "tools", "run.sh")),
        path.join(shop, "tools", "run.sh"),
      );
      assert.equal(
        yield* run(path.join(root, "tools", "late"), "symbolic-ref", "--short", "HEAD"),
        "feature",
      );
      assert.equal(yield* run(late, "symbolic-ref", "--short", "HEAD"), "main");

      // The link to the original checkout is one this service made; a folder with files is not.
      yield* fileSystem.remove(path.join(root, "taken"));
      yield* fileSystem.makeDirectory(path.join(root, "taken"));
      yield* fileSystem.writeFileString(path.join(root, "taken", "draft.md"), "mine\n");
      for (const [repositoryPath, detail] of [
        [taken, "already holds files"],
        [web, "already has a worktree"],
        [path.join(shop, "nowhere"), "is not a tracked folder"],
      ] as const) {
        const error = yield* taskFolders
          .addRepository({ threadId, repositoryPath })
          .pipe(Effect.flip);
        assert.include(error.detail, detail);
      }
      assert.lengthOf((yield* taskFolders.find(root))!.repositories, 3);

      // A repository with no commit gets no worktree, and the link it stood behind comes back.
      const unborn = path.join(shop, "unborn");
      yield* run(unborn, "init", "-b", "main");
      yield* taskFolders.addRepository({ threadId, repositoryPath: unborn }).pipe(Effect.flip);
      assert.equal(yield* fileSystem.readLink(path.join(root, "unborn")), unborn);

      // A copy of a checkout Git registered elsewhere is not the thread's worktree: it is not
      // restored over, nor resumed in.
      const webWorktree = path.join(root, "web");
      const moved = path.join(tmp, "web-moved");
      yield* run(web, "worktree", "move", webWorktree, moved);
      yield* fileSystem.copy(moved, webWorktree);
      const refused = yield* taskFolders
        .restore({
          taskFolder: (yield* taskFolders.find(root))!,
          recreate: () => Effect.die("an existing checkout is never recreated"),
        })
        .pipe(Effect.flip);
      assert.equal(
        refused.message,
        "The web folder holds a separate checkout instead of the thread's worktree. Move it away and try again.",
      );
    }),
  ),
);

it.live("keeps a repository git will not remove and removes the rest", () =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, tmp, repository, worktreeCount } = yield* fixture;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const shop = path.join(tmp, "shop");
      const api = yield* repository("shop/api");
      const web = yield* repository("shop/web");
      yield* fileSystem.writeFileString(path.join(shop, "AGENTS.md"), "rules\n");
      state.workspaceRoot = shop;
      state.trackedFolders = tracked(api, web);
      const { taskFolder } = yield* create("feature");
      const root = taskFolder.root;
      yield* fileSystem.writeFileString(path.join(root, "api", "README.md"), "uncommitted\n");

      const first = yield* taskFolders.remove({
        root,
        force: false,
        forget: true,
      });

      assert.deepEqual(first.removed, [path.join(root, "web")]);
      assert.deepEqual(
        first.kept.map((entry) => entry.path),
        [path.join(root, "api")],
      );
      assert.equal(
        yield* fileSystem.readFileString(path.join(root, "api", "README.md")),
        "uncommitted\n",
      );
      assert.equal(yield* worktreeCount(web), 1);
      // The folder stays, so the files it shares with the project stay reachable in it.
      assert.equal(
        yield* fileSystem.readLink(path.join(root, "AGENTS.md")),
        path.join(shop, "AGENTS.md"),
      );
      // The record now lists only what is still on disk.
      assert.deepEqual(
        (yield* taskFolders.find(root))?.repositories.map((entry) => entry.repositoryPath),
        [api],
      );

      const second = yield* taskFolders.remove({
        root,
        force: true,
        forget: true,
      });

      assert.deepEqual(second.kept, []);
      assert.isFalse(yield* fileSystem.exists(root));
      assert.isNull(yield* taskFolders.find(root));
      assert.equal(yield* worktreeCount(api), 1);
      // Links went; what they pointed at did not.
      assert.equal(yield* fileSystem.readFileString(path.join(shop, "AGENTS.md")), "rules\n");
    }),
  ),
);

it.live.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
  "adopts and restores worktrees of a project whose path reaches it decomposed (NFD)",
  () =>
    withState((state) =>
      Effect.gen(function* () {
        const { path, run, repository } = yield* fixture;
        const name = "Zażółć".normalize("NFD");
        const project = yield* repository(name);
        const nested = yield* repository(path.join(name, "sub", "repo"));
        yield* run(project, "config", "core.precomposeunicode", "true");
        yield* run(nested, "config", "core.precomposeunicode", "true");
        state.workspaceRoot = project;
        state.trackedFolders = tracked(nested);

        const { taskFolder } = yield* create("feature", [{ path: nested }]);
        const taskFolders = yield* TaskFolders.TaskFolders;
        yield* taskFolders.restore({
          taskFolder,
          recreate: () => Effect.die("every checkout is present"),
        });
        assert.equal(
          yield* run(
            path.join(taskFolder.projectPath, "sub", "repo"),
            "symbolic-ref",
            "--short",
            "HEAD",
          ),
          "feature",
        );
      }),
    ),
);

it.effect("findWorktreeThreadIds matches threads that store a symlink alias of the worktree", () =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const tmp = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-worktree-alias-" });
    const worktree = path.join(tmp, "feature");
    const alias = path.join(tmp, "feature-alias");
    yield* fileSystem.makeDirectory(worktree);
    yield* fileSystem.symlink(worktree, alias);

    const aliasOwnerId = ThreadId.make("thread:worktree-alias-owner");
    const otherId = ThreadId.make("thread:worktree-other");
    const matched = yield* TaskFolders.findWorktreeThreadIds(
      [
        { threadId: aliasOwnerId, worktreePath: alias },
        { threadId: otherId, worktreePath: path.join(tmp, "unrelated") },
      ],
      worktree,
    );
    assert.deepEqual(matched, [aliasOwnerId]);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);

it.live.each([
  { source: "deleted from the project", copy: "left behind" },
  { source: "deleted from the project", copy: "deleted too" },
  { source: "kept in the project", copy: "replaced by a clone" },
])("resumes once a found repository is $source, its worktree $copy", ({ source, copy }) =>
  withState((state) =>
    Effect.gen(function* () {
      const { fileSystem, path, run, repository } = yield* fixture;
      const taskFolders = yield* TaskFolders.TaskFolders;
      const project = yield* repository("app");
      const dependency = yield* repository("app/vendor/lib");
      state.workspaceRoot = project;
      const { taskFolder } = yield* create("feature");
      assert.lengthOf(taskFolder.repositories, 1);
      const worktree = path.join(taskFolder.projectPath, "vendor", "lib");
      if (source === "deleted from the project") {
        yield* fileSystem.remove(dependency, { recursive: true });
      }
      if (copy !== "left behind") yield* fileSystem.remove(worktree, { recursive: true });
      if (copy === "replaced by a clone") {
        yield* run(project, "clone", dependency, worktree);
      }

      yield* taskFolders.restore({
        taskFolder,
        recreate: ({ repositoryPath }) =>
          Effect.die(`nothing to recreate from ${path.relative(project, repositoryPath)}`),
      });
      assert.deepEqual((yield* taskFolders.find(taskFolder.root))?.repositories, []);
    }),
  ),
);
