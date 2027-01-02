// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-console, effecttsgo/global-date, effecttsgo/global-fetch -- a timer runs this before any install, so only Node built-ins and globals exist.
// scripts/fincke-stage-update.ts
// builds the latest green origin/main desktop app & iOS bundle and stages them for the updaters
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { finckeDesktop } from "./lib/fincke-desktop.ts";
import { exportIosUpdate } from "./lib/fincke-ios-update.ts";
import {
  STAGED_IOS_UPDATE_DIR,
  STAGED_UPDATE_MANIFEST,
  STAGED_UPDATES_DIR,
  parseStagedUpdateManifest,
  stagedUpdatePlatform,
  type StagedUpdateManifest,
} from "./lib/fincke-staged-update.ts";

// the systemd timer (furnace) or LaunchAgent (Mac) runs this from the stager checkout every
// 15 minutes. It only stages: the running app offers the desktop build & installs it when
// asked, and the server serves the iOS bundle to the iPhone app.
const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";
const STATUS_FILE = ".stage-status.json";
const MAX_COMMIT_ATTEMPTS = 3;
const GITHUB_TIMEOUT_MS = 15_000;

const repoRoot = NodePath.dirname(import.meta.dirname);
// oxlint-disable-next-line t3code/no-global-process-runtime -- standalone timer script with no Effect runtime.
const hostPlatform = NodeOS.platform();
const platform = stagedUpdatePlatform(hostPlatform);
if (platform === null) {
  log(`staged updates are not supported on ${hostPlatform}`);
  process.exit(0);
}

const updatesDir = NodePath.join(NodeOS.homedir(), finckeDesktop.home, STAGED_UPDATES_DIR);
const platformDir = NodePath.join(updatesDir, platform);
const iosDir = NodePath.join(updatesDir, STAGED_IOS_UPDATE_DIR);
// a fixed sibling path so a crashed run's checkout is reused instead of piling up
const worktree = NodePath.join(NodePath.dirname(repoRoot), "456code-stage");
const lockPath = NodePath.join(platformDir, ".stage.lock");
const statusPath = NodePath.join(platformDir, STATUS_FILE);

interface StageStatus {
  readonly commit: string;
  readonly attempts: number;
  readonly lastAttemptAt: string;
  readonly error: string | null;
}

interface CommitToolchain {
  readonly nodeDir: string;
  readonly pnpmDir: string | null;
}

function log(message: string): void {
  console.log(`[stage-update] ${new Date().toISOString()} ${message}`);
}

function run(
  command: string,
  args: ReadonlyArray<string>,
  cwd = repoRoot,
  env: NodeJS.ProcessEnv = process.env,
): string {
  return NodeChildProcess.execFileSync(command, args, {
    cwd,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
}

function runStreaming(
  command: string,
  args: ReadonlyArray<string>,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): void {
  NodeChildProcess.execFileSync(command, args, {
    cwd,
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

// a build can outlast the 15 minute timer, so a live holder makes this tick a no-op
function acquireLock(): boolean {
  NodeFS.mkdirSync(platformDir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      NodeFS.writeFileSync(lockPath, `${process.pid}\n`, { flag: "wx" });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      let raw: string;
      try {
        raw = NodeFS.readFileSync(lockPath, "utf8");
      } catch (readError) {
        if ((readError as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw readError;
      }
      const holder = Number.parseInt(raw, 10);
      if (Number.isInteger(holder) && isProcessAlive(holder)) return false;
      NodeFS.rmSync(lockPath, { force: true });
    }
  }
  return false;
}

function readStagedManifest(dir: string): StagedUpdateManifest | null {
  try {
    return parseStagedUpdateManifest(
      NodeFS.readFileSync(NodePath.join(dir, STAGED_UPDATE_MANIFEST), "utf8"),
    );
  } catch {
    return null;
  }
}

function readStageStatus(): StageStatus | null {
  try {
    const parsed = JSON.parse(NodeFS.readFileSync(statusPath, "utf8")) as Partial<StageStatus>;
    if (typeof parsed.commit !== "string" || typeof parsed.attempts !== "number") return null;
    return {
      commit: parsed.commit,
      attempts: parsed.attempts,
      lastAttemptAt: typeof parsed.lastAttemptAt === "string" ? parsed.lastAttemptAt : "",
      error: typeof parsed.error === "string" ? parsed.error : null,
    };
  } catch {
    return null;
  }
}

function writeStageStatus(status: StageStatus): void {
  NodeFS.mkdirSync(platformDir, { recursive: true });
  NodeFS.writeFileSync(`${statusPath}.tmp`, `${JSON.stringify(status, null, 2)}\n`);
  NodeFS.renameSync(`${statusPath}.tmp`, statusPath);
}

function githubRepository(): string {
  const url = run("git", ["remote", "get-url", "origin"]);
  const match = url.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?$/);
  if (!match?.[1]) throw new Error(`origin is not a GitHub repository: ${url}`);
  return match[1];
}

type CiState = "success" | "pending" | "failed";

// the repo is public, so this reads the API anonymously; gh's keychain token is locked
// to a LaunchAgent on macOS, and 4 calls an hour sits far under the anonymous limit
async function ciState(repository: string, commit: string): Promise<CiState> {
  const response = await fetch(
    `https://api.github.com/repos/${repository}/actions/runs?head_sha=${commit}&event=push`,
    {
      headers: { accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(GITHUB_TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`GitHub API answered ${response.status}`);
  const body = (await response.json()) as {
    readonly workflow_runs: ReadonlyArray<{
      readonly path: string;
      readonly status: string;
      readonly conclusion: string | null;
    }>;
  };
  const runs = body.workflow_runs.filter((entry) => entry.path === CI_WORKFLOW_PATH);
  if (runs.length === 0 || runs.some((entry) => entry.status !== "completed")) return "pending";
  return runs.every((entry) => entry.conclusion === "success") ? "success" : "failed";
}

function ensureMiseToolBinDir(tool: string, version: string, binary: string): string {
  const miseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MISE_YES: "1",
    MISE_MINIMUM_RELEASE_AGE: "0",
    MISE_NO_CONFIG: "1",
  };
  const findBinDir = (): string | null => {
    try {
      const installDir = run("mise", ["where", `${tool}@${version}`], NodeOS.homedir(), miseEnv);
      for (const candidate of [NodePath.join(installDir, "bin"), installDir]) {
        if (NodeFS.existsSync(NodePath.join(candidate, binary))) return candidate;
      }
      return null;
    } catch {
      return null;
    }
  };
  const existing = findBinDir();
  if (existing !== null) return existing;
  log(`installing ${tool} ${version} with mise`);
  runStreaming("mise", ["install", `${tool}@${version}`], NodeOS.homedir(), miseEnv);
  const installed = findBinDir();
  if (installed === null) {
    throw new Error(`mise installed ${tool}@${version} but ${binary} was not found`);
  }
  return installed;
}

// builds use the exact Node & pnpm the commit pins, resolved before checking out the worktree
function ensureCommitToolchain(commit: string): CommitToolchain {
  const packageJson = JSON.parse(run("git", ["show", `${commit}:package.json`])) as {
    readonly engines?: { readonly node?: string };
    readonly packageManager?: string;
  };
  const nodeVersion = packageJson.engines?.node;
  if (!nodeVersion || !/^\d+\.\d+\.\d+$/.test(nodeVersion)) {
    throw new Error("package.json does not pin an exact engines.node version");
  }
  const nodeDir = ensureMiseToolBinDir("node", nodeVersion, "node");
  const pnpmVersion = packageJson.packageManager?.match(/^pnpm@(\d+\.\d+\.\d+)$/)?.[1];
  const pnpmDir = pnpmVersion ? ensureMiseToolBinDir("pnpm", pnpmVersion, "pnpm") : null;
  return { nodeDir, pnpmDir };
}

function removeWorktree(): void {
  const registered = run("git", ["worktree", "list", "--porcelain"])
    .split("\n")
    .some((line) => line === `worktree ${worktree}`);
  if (registered) run("git", ["worktree", "remove", "--force", worktree]);
  else NodeFS.rmSync(worktree, { recursive: true, force: true });
}

function findReleaseFile(releaseDir: string, extension: string): string {
  const match = NodeFS.readdirSync(releaseDir).find((name) => name.endsWith(extension));
  if (!match) throw new Error(`build produced no ${extension} in ${releaseDir}`);
  return NodePath.join(releaseDir, match);
}

// checks out & installs the commit once per run; every target builds from this checkout
function prepareWorktree(commit: string, toolchain: CommitToolchain): NodeJS.ProcessEnv {
  removeWorktree();
  run("git", ["worktree", "add", "--detach", worktree, commit]);
  const pathEntries = [
    NodePath.join(worktree, "node_modules", ".bin"),
    toolchain.nodeDir,
    ...(toolchain.pnpmDir ? [toolchain.pnpmDir] : []),
    process.env.PATH ?? "",
  ];
  const env = {
    ...process.env,
    PATH: pathEntries.join(NodePath.delimiter),
  };
  // the fresh checkout has no node_modules yet, so install with the stager checkout's vp
  runStreaming(
    NodePath.join(repoRoot, "node_modules", ".bin", "vp"),
    ["i", "--frozen-lockfile", "--", "--yes"],
    worktree,
    env,
  );
  return env;
}

function stageDesktop(
  commit: string,
  version: string,
  env: NodeJS.ProcessEnv,
  toolchain: CommitToolchain,
): StagedUpdateManifest {
  runStreaming(
    NodePath.join(toolchain.nodeDir, "node"),
    [
      "scripts/build-desktop-artifact.ts",
      "--platform",
      platform === "mac" ? "mac" : "linux",
      "--target",
      platform === "mac" ? "dmg" : "AppImage",
      "--arch",
      // oxlint-disable-next-line t3code/no-global-process-runtime -- standalone timer script with no Effect runtime.
      NodeOS.arch() === "arm64" ? "arm64" : "x64",
      "--build-version",
      version,
      ...(platform === "mac" ? ["--signed"] : []),
    ],
    worktree,
    env,
  );

  const releaseDir = NodePath.join(worktree, "release");
  const artifact = `456code-${version}${platform === "mac" ? ".app" : ".AppImage"}`;
  const stagedPath = NodePath.join(platformDir, artifact);
  NodeFS.rmSync(stagedPath, { recursive: true, force: true });
  if (platform === "mac") {
    // the dmg target also emits a zip, which ditto unpacks w/o mounting anything
    const unpackDir = NodePath.join(platformDir, `.unpack-${version}`);
    NodeFS.rmSync(unpackDir, { recursive: true, force: true });
    run("ditto", ["-x", "-k", findReleaseFile(releaseDir, ".zip"), unpackDir]);
    const app = NodeFS.readdirSync(unpackDir).find((name) => name.endsWith(".app"));
    if (!app) throw new Error("the mac zip holds no .app bundle");
    // electron-builder ships an unsigned app w/o failing when it finds no certificate
    run("codesign", [
      "--verify",
      `-R=anchor apple generic and certificate leaf[subject.OU] = "${finckeDesktop.macSigningTeam}"`,
      NodePath.join(unpackDir, app),
    ]);
    NodeFS.renameSync(NodePath.join(unpackDir, app), stagedPath);
    NodeFS.rmSync(unpackDir, { recursive: true, force: true });
  } else {
    const partial = `${stagedPath}.partial`;
    NodeFS.copyFileSync(findReleaseFile(releaseDir, ".AppImage"), partial);
    NodeFS.chmodSync(partial, 0o755);
    NodeFS.renameSync(partial, stagedPath);
  }
  return { version, commit, builtAt: new Date().toISOString(), artifact };
}

// the export lands in a partial dir & moves into place whole, so the server never serves a
// manifest whose assets are still being written
function stageIos(commit: string, version: string, env: NodeJS.ProcessEnv): StagedUpdateManifest {
  const stagedPath = NodePath.join(iosDir, version);
  const partial = `${stagedPath}.partial`;
  NodeFS.rmSync(partial, { recursive: true, force: true });
  NodeFS.mkdirSync(iosDir, { recursive: true });
  const builtAt = new Date().toISOString();
  exportIosUpdate({
    mobileDir: NodePath.join(worktree, "apps", "mobile"),
    outputDir: partial,
    commit,
    version,
    createdAt: builtAt,
    env,
  });
  NodeFS.rmSync(stagedPath, { recursive: true, force: true });
  NodeFS.renameSync(partial, stagedPath);
  return { version, commit, builtAt, artifact: version };
}

// the manifest is written last & atomically, so no client is offered a half-copied build
function publishManifest(dir: string, manifest: StagedUpdateManifest): void {
  const manifestPath = NodePath.join(dir, STAGED_UPDATE_MANIFEST);
  NodeFS.writeFileSync(`${manifestPath}.tmp`, `${JSON.stringify(manifest, null, 2)}\n`);
  NodeFS.renameSync(`${manifestPath}.tmp`, manifestPath);
  for (const name of NodeFS.readdirSync(dir)) {
    if (
      name === STAGED_UPDATE_MANIFEST ||
      name === manifest.artifact ||
      name === ".stage.lock" ||
      name === STATUS_FILE
    ) {
      continue;
    }
    NodeFS.rmSync(NodePath.join(dir, name), { recursive: true, force: true });
  }
}

// each target tracks its own staged commit, so one that failed or is new retries alone
const targets = [
  { name: platform, dir: platformDir, stage: stageDesktop },
  { name: "ios", dir: iosDir, stage: stageIos },
] as const;

async function main(): Promise<void> {
  if (!acquireLock()) {
    log("another staging run is still going");
    return;
  }
  try {
    run("git", ["fetch", "--quiet", "origin", "main"]);
    const commit = run("git", ["rev-parse", "origin/main"]);
    const pending = targets.filter((target) => readStagedManifest(target.dir)?.commit !== commit);
    if (pending.length === 0) {
      log(`origin/main ${commit.slice(0, 9)} is already staged`);
      return;
    }
    const previousStatus = readStageStatus();
    const priorAttempts = previousStatus?.commit === commit ? previousStatus.attempts : 0;
    if (priorAttempts >= MAX_COMMIT_ATTEMPTS) {
      log(
        `skipping ${commit.slice(0, 9)} after ${priorAttempts} failed attempts (${previousStatus?.error ?? "unknown error"})`,
      );
      return;
    }
    const state = await ciState(githubRepository(), commit);
    if (state !== "success") {
      log(`waiting on CI for ${commit.slice(0, 9)} (${state})`);
      return;
    }
    // commit count only grows on main, so each staged build is newer than the last
    const version = `0.1.${run("git", ["rev-list", "--count", commit])}`;
    const names = pending.map((target) => target.name).join(", ");
    log(`staging ${version} (${names}) from ${commit.slice(0, 9)}`);
    let firstError: string | null = null;
    try {
      const toolchain = ensureCommitToolchain(commit);
      try {
        const env = prepareWorktree(commit, toolchain);
        for (const target of pending) {
          try {
            const manifest = target.stage(commit, version, env, toolchain);
            publishManifest(target.dir, manifest);
            log(`staged ${target.name} ${manifest.artifact}`);
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            firstError ??= `${target.name}: ${message}`;
            // the other target still stages; the non-zero exit surfaces this in the journal
            process.exitCode = 1;
            log(`staging ${target.name} failed: ${message}`);
          }
        }
      } finally {
        removeWorktree();
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      firstError = message;
      process.exitCode = 1;
      log(`staging setup failed: ${message}`);
    }
    writeStageStatus({
      commit,
      attempts: firstError === null ? 0 : priorAttempts + 1,
      lastAttemptAt: new Date().toISOString(),
      error: firstError,
    });
  } finally {
    NodeFS.rmSync(lockPath, { force: true });
  }
}

await main();
