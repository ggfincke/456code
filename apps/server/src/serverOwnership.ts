// oxlint-disable effecttsgo/node-builtin-import -- The ownership lock is a native SQLite handle held for the server's lifetime.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import { SERVER_EXIT_CODE_STATE_DIR_OWNED } from "@456code/contracts/desktopBootstrap";
import * as HostProcess from "@456code/shared/HostProcess";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Runtime from "effect/Runtime";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "./processRunner.ts";
import { lockOwnerMachine } from "./serverOwnerMachine.ts";
import {
  clearPersistedServerRuntimeState,
  isProcessAlive,
  persistServerRuntimeState,
  readPersistedServerRuntimeState,
  type PersistedServerRuntimeState,
} from "./serverRuntimeState.ts";

export class ServerAlreadyRunningError extends Schema.TaggedError<ServerAlreadyRunningError>()(
  "ServerAlreadyRunningError",
  { stateDir: Schema.String },
) {
  // Distinct exit codes let supervisors stop restarting an already-owned server.
  override readonly [Runtime.errorExitCode] = SERVER_EXIT_CODE_STATE_DIR_OWNED;

  override get message(): string {
    return `A 456code server already owns ${this.stateDir}. Stop that server, or use a separate data directory and pair with it, then retry. No server was stopped. server-owner.sqlite is the ownership lock; do not delete it while a server is running.`;
  }
}

export class ServerOwnershipError extends Schema.TaggedError<ServerOwnershipError>()(
  "ServerOwnershipError",
  { stateDir: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not acquire server ownership of ${this.stateDir}.`;
  }
}

const isSqliteBusy = (cause: unknown) =>
  cause instanceof Error &&
  (("errcode" in cause && cause.errcode === 5) ||
    ("code" in cause && cause.code === "SQLITE_BUSY"));

// Pre-lock servers publish only runtime state; require start-time proof of PID reuse before treating it as stale.
const legacyOwnerIsLive = Effect.fn("legacyOwnerIsLive")(function* (
  state: PersistedServerRuntimeState,
) {
  if (!isProcessAlive(state.pid)) return false;
  const recordedAt = Date.parse(state.startedAt);
  if (!Number.isFinite(recordedAt)) return true;
  const windows = (yield* HostProcess.Platform) === "win32";
  const runner = yield* ProcessRunner.ProcessRunner;
  const result = yield* runner
    .run({
      command: windows ? "powershell.exe" : "ps",
      args: windows
        ? [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            `(Get-Process -Id ${state.pid} -ErrorAction Stop).StartTime.ToUniversalTime().ToString('o')`,
          ]
        : ["-p", String(state.pid), "-o", "lstart="],
      env: { LC_ALL: "C", TZ: "UTC" },
      timeout: Duration.seconds(2),
      maxOutputBytes: 16_384,
    })
    .pipe(Effect.option);
  if (Option.isNone(result) || result.value.code !== 0) return true;
  const output = result.value.stdout.trim();
  const startedAt = Date.parse(windows ? output : `${output} UTC`);
  // ps reports whole seconds. Unknown identity stays conservative.
  return !Number.isFinite(startedAt) || startedAt <= recordedAt + 1_000;
});

const ownershipLockPath = (stateDir: string) => NodePath.join(stateDir, "server-owner.sqlite");

/**
 * The lock is an exclusive transaction on `server-owner.sqlite`, which never
 * holds data and must never be unlinked: the OS releases it when the process
 * exits, even on SIGKILL, so a crashed owner never blocks the next start.
 */
const openOwnershipLock = (stateDir: string) =>
  Effect.try({
    try: () => {
      const lockPath = ownershipLockPath(stateDir);
      NodeFS.mkdirSync(stateDir, { recursive: true });
      let before = NodeFS.statSync(lockPath, { bigint: true, throwIfNoEntry: false });
      if (before === undefined) {
        NodeFS.closeSync(NodeFS.openSync(lockPath, "a", 0o644));
        before = NodeFS.statSync(lockPath, { bigint: true });
      }
      const db = new NodeSqlite.DatabaseSync(lockPath);
      try {
        db.exec("PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE;");
        const identity = NodeFS.statSync(lockPath, { bigint: true });
        return {
          db,
          identity,
          replacedDuringAcquire: before.dev !== identity.dev || before.ino !== identity.ino,
        };
      } catch (cause) {
        db.close();
        throw cause;
      }
    },
    catch: (cause) =>
      isSqliteBusy(cause)
        ? new ServerAlreadyRunningError({ stateDir })
        : new ServerOwnershipError({ stateDir, cause }),
  });

/** Whether a running server holds the ownership lock. Read-only, so it never creates the lock file. */
export const isServerOwnershipHeld = (statePath: string): boolean => {
  let db: NodeSqlite.DatabaseSync | undefined;
  try {
    db = new NodeSqlite.DatabaseSync(ownershipLockPath(NodePath.dirname(statePath)), {
      readOnly: true,
      timeout: 0,
    });
    db.prepare("SELECT 1 FROM sqlite_schema").get();
    return false;
  } catch (cause) {
    return isSqliteBusy(cause);
  } finally {
    db?.close();
  }
};

/** Whether a server other than the one on `stateDir` runs on `baseDir`; mirrors the state directories `deriveServerPaths` picks. */
export const isOtherServerOnBaseDir = (baseDir: string, stateDir: string): boolean =>
  ["userdata", "dev"].some((name) => {
    const candidate = NodePath.resolve(baseDir, name);
    return (
      candidate !== NodePath.resolve(stateDir) &&
      isServerOwnershipHeld(NodePath.join(candidate, "server-runtime.json"))
    );
  });

/** Hold only the ownership lock until the scope closes, without claiming the runtime state. */
export const holdServerOwnershipLock = Effect.fn("holdServerOwnershipLock")(function* (
  statePath: string,
) {
  yield* Effect.acquireRelease(openOwnershipLock(NodePath.dirname(statePath)), ({ db }) =>
    Effect.sync(() => db.close()),
  );
});

/** Name this machine as the owner's until the scope closes. Only a server does: a command holds the home briefly. */
export const claimServerOwnerMachine = Effect.fn("claimServerOwnerMachine")(function* (
  statePath: string,
) {
  const hostname = yield* HostProcess.Hostname;
  yield* Effect.acquireRelease(
    Effect.sync(() => lockOwnerMachine(NodePath.dirname(statePath), hostname)),
    (lock) => Effect.sync(() => lock?.close()),
  );
});

export class ServerOwnership extends Context.Service<
  ServerOwnership,
  Effect.Success<ReturnType<typeof acquireServerOwnership>>
>()("t3/serverOwnership") {}

/** Hold an exclusive lock on the state directory until the scope closes. */
export const acquireServerOwnership = Effect.fn("acquireServerOwnership")(function* (
  statePath: string,
) {
  const stateDir = NodePath.dirname(statePath);
  const random = yield* SecureRandom.SecureRandom;
  const ownerId = yield* random
    .uuidV4()
    .pipe(Effect.mapError((cause) => new ServerOwnershipError({ stateDir, cause })));
  const lockPath = ownershipLockPath(stateDir);
  const lock = yield* Effect.acquireRelease(openOwnershipLock(stateDir), ({ db }) =>
    readPersistedServerRuntimeState(statePath).pipe(
      Effect.flatMap((state) =>
        Option.isSome(state) && state.value.ownerId === ownerId
          ? clearPersistedServerRuntimeState(statePath)
          : Effect.void,
      ),
      Effect.ignore({ log: true }),
      Effect.ensuring(Effect.sync(() => db.close())),
    ),
  );

  const previous = yield* readPersistedServerRuntimeState(statePath).pipe(
    Effect.orElseSucceed(() => Option.none<PersistedServerRuntimeState>()),
  );
  if (
    Option.isSome(previous) &&
    previous.value.ownerId === undefined &&
    (yield* legacyOwnerIsLive(previous.value))
  ) {
    return yield* new ServerAlreadyRunningError({ stateDir });
  }

  yield* Effect.gen(function* () {
    let lost = lock.replacedDuringAcquire;
    let statWarningLogged = false;
    while (!lost) {
      yield* Effect.sleep("5 seconds");
      // Closing another descriptor for this inode releases SQLite's POSIX locks. Stat by path only.
      // Off the event loop: a synchronous stat freezes the server until the volume answers.
      const current = yield* Effect.promise(() =>
        NodeFS.promises.stat(lockPath, { bigint: true }).catch((cause: unknown) => {
          const code = cause instanceof Error && "code" in cause ? String(cause.code) : "unknown";
          // ENOTDIR: a file replaced the state directory, so the lock is gone too.
          return code === "ENOENT" || code === "ENOTDIR" ? undefined : code;
        }),
      );
      if (typeof current === "string") {
        if (!statWarningLogged) {
          yield* Effect.logWarning(
            `Cannot check server ownership lock at ${lockPath} (${current}).`,
          );
          statWarningLogged = true;
        }
        continue;
      }
      statWarningLogged = false;
      lost =
        current === undefined ||
        current.dev !== lock.identity.dev ||
        current.ino !== lock.identity.ino;
    }
    yield* Effect.logError(
      `Server ownership lock at ${lockPath} was deleted or replaced. Another server may now share this 456code home. Stop any other server using this home, then restart this server. Do not delete server-owner.sqlite while a server is running.`,
    );
  }).pipe(Effect.forkScoped);

  return {
    publish: (state: PersistedServerRuntimeState) =>
      persistServerRuntimeState({ path: statePath, state: { ...state, ownerId } }),
  };
});
