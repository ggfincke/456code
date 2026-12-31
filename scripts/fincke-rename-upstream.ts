// scripts/fincke-rename-upstream.ts
// commits renamed copies of upstream so T3 names never reach the fork through a merge
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console -- runs around merges, when installed packages & manifests may not match the checkout.
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";

// how to use this during an update: docs/operations/thin-fork.md#renamed-upstream-commits

const USAGE = `usage:
  node scripts/fincke-rename-upstream.ts adopt <upstream commit HEAD already contains>
  node scripts/fincke-rename-upstream.ts mirror <new upstream commit>`;

const SCOPE = "@456code/";

// marks a mirror commit, so the next mirror can descend from it
const MIRROR_TRAILER = "Renamed-From";

// vendored code, dependency patches, this rule table & its docs keep every name
const UNTOUCHED = [
  ".repos/",
  "patches/",
  "docs/operations/thin-fork.md",
  "scripts/fincke-rename-upstream.ts",
];

// * attribution, licenses & recorded history keep the product name, as do eval cases & code that
// * looks up old install folders, old tool labels or titles people wrote
const KEEPS_PRODUCT_NAME = [
  "LICENSE",
  "TRADEMARK.md",
  "README.md",
  "PRODUCT.md",
  "docs/principles.md",
  "apps/desktop/resources/installer.nsh",
  "apps/desktop/resources/linux/com.ggfincke.456code.thin.metainfo.xml",
  "apps/desktop/src/app/DesktopLegacyLocalStorage.ts",
  "apps/desktop/src/app/DesktopUserData.test.ts",
  "apps/desktop/src/app/DesktopUserData.ts",
  "apps/mobile/PRODUCT.md",
  "apps/mobile/modules/t3-source-text/UPSTREAM.md",
  "evals/",
  "packages/shared/src/paletteSearch.test.ts",
  "packages/shared/src/t3McpToolPresentation.test.ts",
];

// the slash may be escaped in a regex; hello@t3tools.com is upstream's address & stays
const PACKAGE_SCOPE = /@t3tools(?=\\?\/)/g;

// ! old threads & sessions must still match: "T3 Code · <host>" labels & the "456code|T3 Code"
// ! prompt matcher
const PRODUCT_NAME = /(?<!456code\|)T3 Code(?! · )/g;

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "peerDependenciesMeta",
];

interface TextFile {
  readonly path: string;
  readonly mode: string;
  readonly text: string;
}

interface NewCommit {
  // the commit whose tree is renamed, & the first parent
  readonly source: string;
  readonly otherParents: ReadonlyArray<string>;
  readonly message: string;
}

// git grep only searches the folder it runs in
const root = NodeChildProcess.execFileSync("git", ["rev-parse", "--show-toplevel"], {
  encoding: "utf8",
}).trimEnd();

function git(args: ReadonlyArray<string>, input?: string | Buffer): Buffer {
  const result = NodeChildProcess.spawnSync("git", args, {
    cwd: root,
    input,
    maxBuffer: 1024 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  // git grep exits 1 when nothing matches
  const noMatches = args[0] === "grep" && result.status === 1;
  if (result.status !== 0 && !noMatches) {
    throw new Error(`git ${args[0]} failed: ${result.stderr.toString().trim()}`);
  }
  return result.stdout;
}

function resolveCommit(revision: string): string {
  return git(["rev-parse", "--verify", "--end-of-options", `${revision}^{commit}`])
    .toString()
    .trim();
}

function under(path: string, entries: ReadonlyArray<string>): boolean {
  return entries.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));
}

function readObjects(oids: ReadonlyArray<string>): Array<string> {
  const output = git(["cat-file", "--batch"], `${oids.join("\n")}\n`);
  let offset = 0;
  return oids.map((oid) => {
    const headerEnd = output.indexOf("\n", offset);
    const size = Number(output.toString("utf8", offset, headerEnd).split(" ")[2]);
    const body = output.subarray(headerEnd + 1, headerEnd + 1 + size);
    offset = headerEnd + size + 2;
    const text = body.toString("utf8");
    if (!Buffer.from(text).equals(body)) throw new Error(`object ${oid} is not UTF-8 text`);
    return text;
  });
}

function filesNamingUpstream(commit: string): Array<TextFile> {
  const matches = git(["grep", "-lzI", "-e", "@t3tools", "-e", "T3 Code", commit, "--"]);
  const named = new Set(
    matches
      .toString()
      .split("\0")
      .slice(0, -1)
      .map((entry) => entry.slice(commit.length + 1)),
  );
  const entries = git(["ls-tree", "-r", "-z", "--full-tree", commit])
    .toString()
    .split("\0")
    .slice(0, -1)
    .map((line) => {
      const tab = line.indexOf("\t");
      const [mode = "", , oid = ""] = line.slice(0, tab).split(" ");
      return { mode, oid, path: line.slice(tab + 1) };
    })
    .filter(({ mode, path }) => mode !== "120000" && named.has(path) && !under(path, UNTOUCHED));
  const texts = readObjects(entries.map(({ oid }) => oid));
  return entries.map(({ mode, path }, index) => ({ mode, path, text: texts[index] ?? "" }));
}

// the renamed scope sorts ahead of every other scope, where the formatter wants it
function sortManifest(text: string): string {
  const manifest: Record<string, unknown> = JSON.parse(text);
  for (const field of DEPENDENCY_FIELDS) {
    const block = manifest[field];
    if (typeof block !== "object" || block === null) continue;
    const entries = Object.entries(block);
    const ours = entries.filter(([name]) => name.startsWith(SCOPE));
    const others = entries.filter(([name]) => !name.startsWith(SCOPE));
    const firstScoped = others.findIndex(([name]) => name.startsWith("@"));
    others.splice(firstScoped === -1 ? 0 : firstScoped, 0, ...ours);
    manifest[field] = Object.fromEntries(others);
  }
  return `${JSON.stringify(manifest, null, 2)}\n`;
}

const indentOf = (line: string) => line.length - line.trimStart().length;

// pnpm sorts the same way; an entry is its key line plus every deeper or blank line after it
function sortLockfile(text: string): string {
  const lines = text.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (!line.trimStart().startsWith(`'${SCOPE}`)) continue;
    const indent = indentOf(line);
    const inside = (candidate: string) => candidate === "" || indentOf(candidate) > indent;
    let end = index + 1;
    while (end < lines.length && inside(lines[end] ?? "")) end += 1;
    let target = index;
    for (let before = index - 1; before >= 0; before -= 1) {
      const candidate = lines[before] ?? "";
      if (inside(candidate)) continue;
      const isOtherScope =
        indentOf(candidate) === indent &&
        candidate.trimStart().startsWith("'@") &&
        !candidate.trimStart().startsWith(`'${SCOPE}`);
      if (!isOtherScope) break;
      target = before;
    }
    if (target < index) lines.splice(target, 0, ...lines.splice(index, end - index));
  }
  return lines.join("\n");
}

function renameText(path: string, text: string): string {
  const scoped = text.replace(PACKAGE_SCOPE, SCOPE.slice(0, -1));
  const renamed = under(path, KEEPS_PRODUCT_NAME)
    ? scoped
    : scoped.replace(PRODUCT_NAME, "456code");
  if (scoped === text) return renamed;
  if (path === "pnpm-lock.yaml") return sortLockfile(renamed);
  if (path === "package.json" || path.endsWith("/package.json")) return sortManifest(renamed);
  return renamed;
}

// writes only git objects; the checkout, index & branches stay as they are
function commitRenamed({ source, otherParents, message }: NewCommit): string {
  const temporaryRef = `refs/fincke/rename-${process.pid}`;
  const identity = git(["var", "GIT_COMMITTER_IDENT"]).toString().trim();
  const stream = [
    `commit ${temporaryRef}\nmark :1\ncommitter ${identity}\n`,
    `data ${Buffer.byteLength(message)}\n${message}\nfrom ${source}\n`,
    ...otherParents.map((parent) => `merge ${parent}\n`),
  ];
  let changed = 0;
  for (const { path, mode, text } of filesNamingUpstream(source)) {
    const renamed = renameText(path, text);
    if (renamed === text) continue;
    changed += 1;
    const quoted = `"${path.replace(/["\\]/g, "\\$&")}"`;
    stream.push(`M ${mode} inline ${quoted}\ndata ${Buffer.byteLength(renamed)}\n${renamed}\n`);
  }
  stream.push("get-mark :1\n");
  try {
    const commit = git(["fast-import", "--quiet"], stream.join("")).toString().trim();
    console.error(`renamed ${changed} files from ${source.slice(0, 10)}`);
    return commit;
  } finally {
    git(["update-ref", "-d", temporaryRef]);
  }
}

interface Mirror {
  readonly commit: string;
  readonly upstream: string;
}

// ! a squashed update can quote the trailer; merging against that commit would drop fork changes
function latestMirror(): Mirror | undefined {
  const format = `%H%x00%P%x00%(trailers:key=${MIRROR_TRAILER},valueonly,separator=%x2C)`;
  const args = ["log", "-1", `--format=${format}`, `--grep=^${MIRROR_TRAILER}: `, "HEAD"];
  const found = git(args).toString().trim();
  if (found === "") return undefined;
  const [commit = "", parents = "", upstream = ""] = found.split("\0");
  if (upstream === "" || parents.split(" ")[0] !== upstream) {
    throw new Error(
      `${commit.slice(0, 10)} quotes ${MIRROR_TRAILER} but is not a renamed upstream commit; was an update squash-merged?`,
    );
  }
  return { commit, upstream };
}

function commitMirror(upstream: string, previous: ReadonlyArray<string>): string {
  const message = `chore(upstream): rename ${upstream.slice(0, 10)}\n\n${MIRROR_TRAILER}: ${upstream}\n`;
  return commitRenamed({ source: upstream, otherParents: previous, message });
}

// one time: renames the fork & records the renamed copy of the upstream commit it already has
function adopt(upstream: string): string {
  if (latestMirror()) throw new Error("this branch already contains a renamed upstream");
  const head = resolveCommit("HEAD");
  const bases = git(["merge-base", "--all", head, upstream]).toString().trim();
  if (bases !== upstream)
    throw new Error(`HEAD does not contain ${upstream}; its base is ${bases}`);
  const message = "refactor: replace upstream package & product names\n";
  return commitRenamed({ source: head, otherParents: [commitMirror(upstream, [])], message });
}

// every update: the renamed copy descends from the last one, so git diffs renamed against renamed
function mirror(upstream: string): string {
  const previous = latestMirror();
  if (!previous) throw new Error("no renamed upstream in this branch yet; run adopt first");
  // otherwise the merge would quietly revert whatever only the previous upstream commit had
  const [base] = git(["merge-base", previous.upstream, upstream]).toString().trim().split("\n");
  if (base !== previous.upstream) {
    throw new Error(`${upstream} does not contain the last merged upstream ${previous.upstream}`);
  }
  return commitMirror(upstream, [previous.commit]);
}

try {
  const { positionals } = NodeUtil.parseArgs({ allowPositionals: true });
  const [command, revision, ...extra] = positionals;
  const run = command === "adopt" ? adopt : command === "mirror" ? mirror : undefined;
  if (!run || !revision || extra.length > 0) throw new Error(USAGE);
  console.log(run(resolveCommit(revision)));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
