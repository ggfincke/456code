// scripts/mobile-e2e-server.ts
// start isolated mobile test servers and prepare their fixtures
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-timers, effecttsgo/global-date -- Host-side simulator automation uses Node subprocess and timing APIs directly.

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";
import {
  FIXTURE_ENVIRONMENTS,
  FIXTURE_PROJECTS,
  seedFixtureEnvironment,
} from "./mobile-e2e-environment.ts";

const REPO_ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const SERVER_HOST = "0.0.0.0";
function spawnProcess(
  command: string,
  args: ReadonlyArray<string>,
  options: NodeChildProcess.SpawnOptions = {},
): NodeChildProcess.ChildProcess {
  return NodeChildProcess.spawn(command, args, {
    cwd: REPO_ROOT,
    env: NodeProcess.env,
    stdio: "inherit",
    ...options,
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function stopProcess(child: NodeChildProcess.ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;

  const exited = new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
  });
  child.kill("SIGTERM");
  await Promise.race([exited, delay(5_000)]);
  if (child.exitCode !== null || child.signalCode !== null) return;

  child.kill("SIGKILL");
  await Promise.race([exited, delay(1_000)]);
}

export async function waitForPort(
  port: number,
  label = "Process",
  timeoutMs = 60_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = NodeNet.createConnection({ host: "127.0.0.1", port });
      socket.once("connect", () => {
        socket.destroy();
        resolve(true);
      });
      socket.once("error", () => resolve(false));
      socket.setTimeout(500, () => {
        socket.destroy();
        resolve(false);
      });
    });
    if (open) return;
    await delay(500);
  }
  throw new Error(`${label} did not begin listening on port ${port} within ${timeoutMs}ms.`);
}

async function waitForFileContent(
  filePath: string,
  label: string,
  timeoutMs = 60_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const content = await NodeFSP.readFile(filePath, "utf8").then(
      (value) => value.trim(),
      () => "",
    );
    if (content) return content;
    await delay(250);
  }
  throw new Error(`${label} was not written to ${filePath} within ${timeoutMs}ms.`);
}

export async function reserveAvailablePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const server = NodeNet.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        server.close();
        reject(new Error("Could not reserve a local port for the fixture environment."));
        return;
      }
      server.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function createFixtureShell(baseDir: string): Promise<string> {
  const shellPath = NodePath.join(baseDir, "fixture-shell");
  await NodeFSP.writeFile(
    shellPath,
    `#!/bin/sh
if [ "$1" = "-ilc" ] || [ "$1" = "-lic" ]; then
  exec /bin/sh -c "$2"
fi
exec /bin/cat
`,
    { mode: 0o755 },
  );
  return shellPath;
}

async function createFixtureLabelProbe(baseDir: string, label: string): Promise<string> {
  const binDirectory = NodePath.join(baseDir, "fixture-bin");
  await NodeFSP.mkdir(binDirectory, { recursive: true });
  const probeScript = `#!/bin/sh
if [ "$1" = "--get" ] && [ "$2" = "ComputerName" ]; then
  printf '%s\\n' ${JSON.stringify(label)}
  exit 0
fi
if [ "$1" = "--pretty" ]; then
  printf '%s\\n' ${JSON.stringify(label)}
  exit 0
fi
exit 1
`;
  await Promise.all(
    ["scutil", "hostnamectl"].map((executable) =>
      NodeFSP.writeFile(NodePath.join(binDirectory, executable), probeScript, { mode: 0o755 }),
    ),
  );
  return binDirectory;
}

function startFixtureServer(
  baseDir: string,
  workspaceRoot: string,
  port: number,
  shellPath: string,
  labelProbeDirectory: string,
): NodeChildProcess.ChildProcess {
  return spawnProcess(
    "node",
    [
      "apps/server/src/bin.ts",
      "serve",
      "--host",
      SERVER_HOST,
      "--port",
      String(port),
      "--base-dir",
      baseDir,
      "--no-browser",
      "--log-level",
      "error",
      workspaceRoot,
    ],
    {
      env: {
        ...NodeProcess.env,
        PATH: `${labelProbeDirectory}:${NodeProcess.env.PATH ?? ""}`,
        SHELL: shellPath,
      },
    },
  );
}

export interface FixtureEnvironment {
  readonly baseDir: string;
  readonly environmentId: string;
  readonly label: string;
  readonly port: number;
}

/** Boot one seeded fixture server per fixture environment; `track` receives every spawned server. */
export async function startFixtureEnvironments(
  rootDir: string,
  track: (server: NodeChildProcess.ChildProcess) => void,
  environments: ReadonlyArray<(typeof FIXTURE_ENVIRONMENTS)[number]> = FIXTURE_ENVIRONMENTS,
): Promise<FixtureEnvironment[]> {
  const started: FixtureEnvironment[] = [];
  for (const environment of environments) {
    const projectId = environment.projectIds[0];
    const project = FIXTURE_PROJECTS.find((candidate) => candidate.id === projectId);
    if (!project) throw new Error(`Fixture environment '${environment.id}' has no project.`);

    const baseDir = NodePath.join(rootDir, "environments", environment.id);
    const workspaceRoot = NodePath.join(baseDir, "workspace", project.directory);
    const port = await reserveAvailablePort();
    await NodeFSP.mkdir(workspaceRoot, { recursive: true });
    const shellPath = await createFixtureShell(baseDir);
    const labelProbeDirectory = await createFixtureLabelProbe(baseDir, environment.label);
    const server = startFixtureServer(baseDir, workspaceRoot, port, shellPath, labelProbeDirectory);
    track(server);
    await waitForPort(port, `${environment.label} server`);
    await seedFixtureEnvironment({ baseDir, projectIds: environment.projectIds });
    // Legacy fixture threads are imported into V2 during server startup.
    await stopProcess(server);
    const seededServer = startFixtureServer(
      baseDir,
      workspaceRoot,
      port,
      shellPath,
      labelProbeDirectory,
    );
    track(seededServer);
    await waitForPort(port, `${environment.label} seeded server`);
    // The server begins listening before the ServerEnvironment layer
    // persists the environment id, so poll rather than read once.
    const environmentId = await waitForFileContent(
      NodePath.join(baseDir, "userdata", "environment-id"),
      `${environment.label} environment id`,
    );
    started.push({ baseDir, environmentId, label: environment.label, port });
  }
  return started;
}
