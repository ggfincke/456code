// scripts/fincke-drop-upstream-paths.ts
// stages the paths an in-progress upstream merge brings back after the fork removed them
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- runs mid-merge, when installed packages & manifests may be missing or conflicted.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

interface Entry {
  readonly mode: string;
  readonly oid: string;
}

type Tree = ReadonlyMap<string, Entry>;

// what the index holds for one path: 0 is merged, 1 to 3 are base, fork & upstream
type Stages = ReadonlyMap<number, Entry>;

interface Merge {
  readonly root: string;
  readonly base: string;
  readonly upstream: string;
  readonly trees: { readonly base: Tree; readonly fork: Tree; readonly upstream: Tree };
  readonly index: ReadonlyMap<string, Stages>;
}

function git(root: string, args: ReadonlyArray<string>, input?: string): string {
  const result = NodeChildProcess.spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr.trim()}`);
  return result.stdout;
}

function nulFields(output: string): Array<string> {
  return output.split("\0").slice(0, -1);
}

function readTree(root: string, commit: string): Tree {
  const tree = new Map<string, Entry>();
  for (const line of nulFields(git(root, ["ls-tree", "-r", "-z", "--full-tree", commit]))) {
    const tab = line.indexOf("\t");
    const [mode = "", , oid = ""] = line.slice(0, tab).split(" ");
    tree.set(line.slice(tab + 1), { mode, oid });
  }
  return tree;
}

function readIndex(root: string): Map<string, Stages> {
  const index = new Map<string, Map<number, Entry>>();
  for (const line of nulFields(git(root, ["ls-files", "--stage", "-z"]))) {
    const tab = line.indexOf("\t");
    const [mode = "", oid = "", stage] = line.slice(0, tab).split(" ");
    const path = line.slice(tab + 1);
    const stages = index.get(path) ?? new Map<number, Entry>();
    index.set(path, stages.set(Number(stage), { mode, oid }));
  }
  return index;
}

function readMerge(): Merge {
  const root = git(process.cwd(), ["rev-parse", "--show-toplevel"]).trimEnd();
  const mergeHead = git(root, ["rev-parse", "--git-path", "MERGE_HEAD"]).trimEnd();
  const mergeHeadFile = NodePath.resolve(root, mergeHead);
  if (!NodeFS.existsSync(mergeHeadFile)) {
    throw new Error("no merge is in progress; start the upstream merge first");
  }
  const [upstream = "", ...others] = NodeFS.readFileSync(mergeHeadFile, "utf8").trim().split("\n");
  if (others.length > 0) throw new Error("an octopus merge is not supported");
  const bases = git(root, ["merge-base", "--all", "HEAD", upstream]).trim().split("\n");
  const [base = ""] = bases;
  if (bases.length !== 1) {
    throw new Error(`expected one merge base, found ${bases.length}: ${bases.join(", ")}`);
  }
  const trees = {
    base: readTree(root, base),
    fork: readTree(root, "HEAD"),
    upstream: readTree(root, upstream),
  };
  return { root, base, upstream, trees, index: readIndex(root) };
}

function sameEntry(left: Entry | undefined, right: Entry | undefined): boolean {
  return left !== undefined && left.mode === right?.mode && left.oid === right.oid;
}

function parentDirectories(path: string): Array<string> {
  const segments = path.split("/").slice(0, -1);
  return segments.map((_, index) => segments.slice(0, index + 1).join("/"));
}

function directoriesOf(tree: Tree): Set<string> {
  return new Set([...tree.keys()].flatMap(parentDirectories));
}

// a rename/delete sits at upstream's new name, which the base tree does not have, so it is
// never taken for a plain modify/delete
function forkDeletedConflicts({ trees, index }: Merge): Array<string> {
  return [...index]
    .filter(
      ([path, stages]) =>
        stages.size === 2 &&
        sameEntry(stages.get(1), trees.base.get(path)) &&
        sameEntry(stages.get(3), trees.upstream.get(path)) &&
        !trees.fork.has(path),
    )
    .map(([path]) => path);
}

// new names upstream gave to files the fork still has; dropping one would drop the fork's file
function renamesOfKeptFiles({ root, base, upstream, trees }: Merge): Set<string> {
  const args = ["diff-tree", "-r", "-z", "-M", "-l0", "--diff-filter=R", "--name-status"];
  const fields = nulFields(git(root, [...args, base, upstream]));
  const renamed = new Set<string>();
  for (let index = 0; index + 2 < fields.length; index += 3) {
    const [source = "", target = ""] = fields.slice(index + 1, index + 3);
    if (trees.fork.has(source)) renamed.add(target);
  }
  return renamed;
}

function newFilesInDroppedDirectories(merge: Merge): Array<string> {
  const { trees, index } = merge;
  const baseDirectories = directoriesOf(trees.base);
  const forkDirectories = directoriesOf(trees.fork);
  const inDroppedDirectory = (path: string) =>
    parentDirectories(path).some(
      (directory) => baseDirectories.has(directory) && !forkDirectories.has(directory),
    );
  const renamed = renamesOfKeptFiles(merge);
  return [...trees.upstream.keys()].filter(
    (path) =>
      !trees.base.has(path) &&
      !trees.fork.has(path) &&
      index.get(path)?.has(0) &&
      inDroppedDirectory(path) &&
      !renamed.has(path),
  );
}

// git's clean filters are applied, so a file checked out with other line endings still matches
function workingTreeOids(root: string, paths: ReadonlyArray<string>): Map<string, string> {
  const oids = new Map<string, string>();
  const regular: Array<string> = [];
  for (const path of paths) {
    const file = NodePath.join(root, path);
    const stats = NodeFS.lstatSync(file, { throwIfNoEntry: false });
    if (stats?.isFile()) regular.push(path);
    if (stats?.isSymbolicLink()) {
      oids.set(path, git(root, ["hash-object", "--stdin"], NodeFS.readlinkSync(file)).trim());
    }
  }
  if (regular.length === 0) return oids;
  const hashes = git(root, ["hash-object", "--", ...regular])
    .trim()
    .split("\n");
  regular.forEach((path, index) => oids.set(path, hashes[index] ?? ""));
  return oids;
}

// mode as git would record it, or null when nothing is there
function workingTreeMode(root: string, path: string): string | null {
  const stats = NodeFS.lstatSync(NodePath.join(root, path), { throwIfNoEntry: false });
  if (!stats) return null;
  if (stats.isSymbolicLink()) return "120000";
  if (!stats.isFile()) return "other";
  return stats.mode & 0o100 ? "100755" : "100644";
}

// * only paths whose index entry & file are exactly upstream's may go; a missing file holds no edits
function untouchedSinceMerge(merge: Merge, paths: ReadonlyArray<string>): Set<string> {
  const oids = workingTreeOids(merge.root, paths);
  const untouched = paths.filter((path) => {
    const upstream = merge.trees.upstream.get(path);
    const stages = merge.index.get(path);
    if (!sameEntry(stages?.get(0) ?? stages?.get(3), upstream)) return false;
    const mode = workingTreeMode(merge.root, path);
    return mode === null || (mode === upstream?.mode && oids.get(path) === upstream.oid);
  });
  return new Set(untouched);
}

function conflictKind({ trees, index }: Merge, path: string): string {
  const stages = [...(index.get(path)?.keys() ?? [])].toSorted().join("");
  if (stages === "123") return "content";
  if (stages === "23") return "add/add";
  if (stages === "12" && trees.base.has(path)) return "modify/delete, deleted by upstream";
  if (stages === "13" && trees.base.has(path)) return "modify/delete, deleted by the fork";
  if (stages === "12" || stages === "13") return "rename/delete";
  return "other";
}

function printByDirectory(heading: string, paths: ReadonlyArray<string>): void {
  console.log(`${heading}: ${paths.length}`);
  const groups = Map.groupBy(paths, (path) => NodePath.posix.dirname(path));
  for (const [directory, members] of [...groups].toSorted()) {
    console.log(`${String(members.length).padStart(6)}  ${directory}`);
  }
}

function printPaths(heading: string, paths: ReadonlyArray<string>): void {
  console.log(`${heading}: ${paths.length}`);
  for (const path of paths.toSorted()) console.log(`        ${path}`);
}

function printRemainingConflicts(merge: Merge, staged: ReadonlySet<string>): void {
  const remaining = [...merge.index]
    .filter(([path, stages]) => !stages.has(0) && !staged.has(path))
    .map(([path]) => path);
  console.log(`\nconflicts left for a person: ${remaining.length}`);
  for (const [kind, paths] of Map.groupBy(remaining, (path) => conflictKind(merge, path))) {
    const print = kind === "content" ? printByDirectory : printPaths;
    print(`\n${kind}`, paths);
  }
}

function dropUpstreamPaths(dryRun: boolean): void {
  const merge = readMerge();
  const deleted = forkDeletedConflicts(merge);
  const added = newFilesInDroppedDirectories(merge);
  const candidates = [...deleted, ...added];
  const untouched = untouchedSinceMerge(merge, candidates);
  const edited = candidates.filter((path) => !untouched.has(path));

  if (untouched.size > 0 && !dryRun) {
    git(merge.root, ["--literal-pathspecs", "rm", "-f", "-q", "--sparse", "--", ...untouched]);
  }

  console.log(`merging ${merge.upstream.slice(0, 10)}, merge base ${merge.base.slice(0, 10)}\n`);
  const verb = dryRun ? "would stage" : "staged";
  const isUntouched = (path: string) => untouched.has(path);
  printByDirectory(`${verb} deletions the fork already made`, deleted.filter(isUntouched));
  console.log();
  printByDirectory(
    `${verb} removals of new files in directories the fork dropped`,
    added.filter(isUntouched),
  );
  if (edited.length > 0) printPaths("\nkept, changed since the merge wrote them", edited);
  printRemainingConflicts(merge, untouched);
}

try {
  const { values } = NodeUtil.parseArgs({ options: { "dry-run": { type: "boolean" } } });
  dropUpstreamPaths(values["dry-run"] ?? false);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
