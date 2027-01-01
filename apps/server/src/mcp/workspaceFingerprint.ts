// apps/server/src/mcp/workspaceFingerprint.ts
// one hash over a checkout's commit & uncommitted files, to tell if tests ran on what is there now

import { type VcsError, VcsUnsupportedOperationError } from "@456code/contracts/vcs";
import { quoteGitPatchPath } from "@456code/shared/gitPatchPath";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as PlatformError from "effect/PlatformError";

import * as VcsProcess from "../vcs/VcsProcess.ts";

const OPERATION = "WorkspaceFingerprint.read";
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const MAX_NESTED_REPOSITORIES = 5;

type FingerprintError = VcsError | PlatformError.PlatformError;

const unreadable = (detail: string) =>
  new VcsUnsupportedOperationError({ operation: OPERATION, kind: "git", detail });

/** The paths a `status --porcelain=v2 -z` names, or null for a record it should not have. */
function changedPaths(records: ReadonlyArray<string>): ReadonlyArray<string> | null {
  const fieldsBefore: Record<string, number> = { "?": 1, "1": 8, u: 10 };
  const paths: Array<string> = [];
  for (const record of records) {
    const fields = fieldsBefore[record[0] ?? ""];
    if (fields === undefined) return null;
    const name = record.split(" ").slice(fields).join(" ");
    if (name === "") return null;
    paths.push(name);
  }
  return paths;
}

/**
 * Reads only, and never through Git's index lock. Staging a file does not change the result, and
 * files Git ignores are not in it. Null means there is no repository that could tell.
 */
export const makeWorkspaceFingerprint = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const vcsProcess = yield* VcsProcess.VcsProcess;

  const git = (
    cwd: string,
    args: ReadonlyArray<string>,
    options: Pick<VcsProcess.VcsProcessInput, "stdin" | "allowNonZeroExit"> = {},
  ) =>
    vcsProcess
      .run({
        operation: OPERATION,
        command: "git",
        cwd,
        args: [...VcsProcess.WORKSPACE_GIT_HARDENED_CONFIG_ARGS, ...args],
        env: { GIT_OPTIONAL_LOCKS: "0" },
        timeoutMs: TIMEOUT_MS,
        maxOutputBytes: MAX_OUTPUT_BYTES,
        outputMode: "error",
        ...options,
      })
      .pipe(
        Effect.filterOrFail(
          (result) => result.stdoutInvalidUtf8 !== true,
          () => unreadable("A path is not valid UTF-8."),
        ),
      );

  const readRepository: (root: string, depth: number) => Effect.Effect<string, FingerprintError> =
    Effect.fn("WorkspaceFingerprint.readRepository")(function* (root, depth) {
      if (depth > MAX_NESTED_REPOSITORIES) {
        return yield* unreadable("Repositories are nested too deeply.");
      }
      const status = yield* git(root, [
        "status",
        "--porcelain=v2",
        "-z",
        "--branch",
        "--no-ahead-behind",
        "--no-renames",
        "--untracked-files=all",
        "--ignore-submodules=none",
      ]);
      const records = status.stdout.split("\0").filter((record) => record !== "");
      const head = records.find((record) => record.startsWith("# branch.oid "));
      const changed = changedPaths(records.filter((record) => !record.startsWith("# ")));
      if (head === undefined || changed === null) {
        return yield* unreadable("Git's status was not understood.");
      }

      const files: Array<{ readonly name: string; readonly mode: string }> = [];
      // Untraced: one per changed file, inside this repository's span.
      const readEntry = Effect.fnUntraced(function* (name: string) {
        const target = path.join(root, name);
        const link = yield* fileSystem.readLink(target).pipe(Effect.option);
        if (Option.isSome(link)) return [name, "link", link.value];
        const info = yield* fileSystem.stat(target).pipe(
          Effect.asSome,
          Effect.catchIf(
            (error) => error.reason._tag === "NotFound",
            () => Effect.succeedNone,
          ),
        );
        if (Option.isNone(info)) return [name, "deleted", ""];
        if (info.value.type === "Directory") {
          // Git would read a submodule that was never checked out as the repository around it.
          return (yield* fileSystem.exists(path.join(target, ".git")))
            ? [name, "repository", yield* readRepository(target, depth + 1)]
            : [name, "directory", ""];
        }
        if (info.value.type !== "File") return [name, info.value.type, ""];
        files.push({ name, mode: (info.value.mode & 0o111) === 0 ? "file" : "executable" });
        return null;
      });
      const others = yield* Effect.forEach(changed, readEntry, { concurrency: 16 });

      const hashed =
        files.length === 0
          ? []
          : (yield* git(root, ["hash-object", "--no-filters", "--stdin-paths"], {
              stdin: files.map(({ name }) => `${quoteGitPatchPath(name)}\n`).join(""),
            })).stdout
              .trimEnd()
              .split("\n");
      if (hashed.length !== files.length) {
        return yield* unreadable("A changed file could not be hashed.");
      }
      const entries = [
        ...others.filter((entry) => entry !== null),
        ...files.map(({ name, mode }, index) => [name, mode, hashed[index]]),
      ].map((entry) => JSON.stringify(entry));
      const contents = [head, ...entries.toSorted()].join("\n");
      return Hex.encode(yield* digest.digest(Digest.sha256, new TextEncoder().encode(contents)));
    });

  return Effect.fn("WorkspaceFingerprint.read")(function* (cwd: string) {
    const located = yield* git(cwd, ["rev-parse", "--show-toplevel", "--show-prefix"], {
      allowNonZeroExit: true,
    });
    if (located.exitCode !== 0) {
      if (/not a git repository/iu.test(located.stderr)) return null;
      return yield* unreadable("Git could not open the repository.");
    }
    const [root = "", prefix = ""] = located.stdout.split("\n");
    if (root === "") return yield* unreadable("Git named no working folder.");
    if (prefix !== "") {
      // Status says nothing about a folder its repository ignores, so no change there would show.
      const ignored = yield* git(root, ["check-ignore", "--quiet", "--", prefix], {
        allowNonZeroExit: true,
      });
      if (ignored.exitCode === 0) return null;
      if (ignored.exitCode !== 1) return yield* unreadable("Git could not read its ignore rules.");
    }
    return yield* readRepository(root, 0);
  });
});
