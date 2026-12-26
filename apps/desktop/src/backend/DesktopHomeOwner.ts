import * as NodeSqlite from "node:sqlite";

import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Electron from "electron";
import { msg } from "gt-i18n";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import { DESKTOP_APP_NAME } from "../fincke/build.ts";
import { m } from "../i18n/messages.ts";
import { BACKEND_QUIT_STOP_TIMEOUT } from "./DesktopBackendManager.ts";

// The fields of the server's `server-runtime.json` that identify the owner of a data directory.
const HomeOwnerRuntimeState = Schema.Struct({
  pid: Schema.Int,
  port: Schema.Int,
  serverVersion: Schema.optional(Schema.String),
  serviceManaged: Schema.optional(Schema.Boolean),
});
export type HomeOwner = typeof HomeOwnerRuntimeState.Type;

const decodeHomeOwner = Schema.decodeUnknownOption(Schema.fromJsonString(HomeOwnerRuntimeState));

/** Signal 0 only probes existence; EPERM still means alive. */
const isProcessAlive = (pid: number): boolean => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
};

/**
 * Whether a server holds the T3 home's ownership lock (an exclusive transaction on
 * `server-owner.sqlite`). A read-only read is refused with SQLITE_BUSY only while it is held.
 */
const isHomeOwnershipLocked = Effect.fn("DesktopHomeOwner.isHomeOwnershipLocked")(function* () {
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const lockPath = path.join(stateDir, "server-owner.sqlite");
  return yield* Effect.sync(() => {
    try {
      const db = new NodeSqlite.DatabaseSync(lockPath, { readOnly: true });
      try {
        db.exec("PRAGMA busy_timeout = 0");
        db.prepare("SELECT count(*) FROM sqlite_master").get();
        return false;
      } finally {
        db.close();
      }
    } catch (cause) {
      // Anything but SQLITE_BUSY (a missing file included) leaves the decision to the backend.
      return cause instanceof Error && "errcode" in cause && cause.errcode === 5;
    }
  });
});

// A quitting app's backend holds the lock until it exits, which can outlast the relaunch of an update.
const HOME_OWNERSHIP_RELEASE_GRACE = Duration.sum(BACKEND_QUIT_STOP_TIMEOUT, Duration.seconds(3));
const HOME_OWNERSHIP_RELEASE_POLL_INTERVAL = Duration.millis(250);

/** Whether the ownership lock is free, or frees within the grace a shutting-down server needs. */
export const awaitHomeOwnershipRelease = Effect.fn("DesktopHomeOwner.awaitHomeOwnershipRelease")(
  function* () {
    while (yield* isHomeOwnershipLocked()) {
      yield* Effect.sleep(HOME_OWNERSHIP_RELEASE_POLL_INTERVAL);
    }
    return true;
  },
  Effect.timeoutOrElse({
    duration: HOME_OWNERSHIP_RELEASE_GRACE,
    orElse: () => Effect.succeed(false),
  }),
);

/** The live server recorded as owning the desktop's T3 home. Only call once the ownership lock is known held: a live PID alone may be reused. */
export const readLiveHomeOwner = Effect.fn("DesktopHomeOwner.readLiveHomeOwner")(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const { stateDir } = yield* DesktopEnvironment.DesktopEnvironment;
  const raw = yield* fs
    .readFileString(path.join(stateDir, "server-runtime.json"))
    .pipe(Effect.option);
  return Option.flatMap(raw, decodeHomeOwner).pipe(
    Option.filter((owner) => isProcessAlive(owner.pid)),
  );
});

/**
 * For a home whose owner is unknown. `baseDir` is the data directory itself (not its `userdata`),
 * or null when the backend's home is not known here, as for a WSL distro without an absolute T3CODE_HOME.
 */
export const unknownHomeOwnerMessage = (baseDir: string | null): string =>
  baseDir === null
    ? m(
        msg`Another ${{ app: DESKTOP_APP_NAME }} server is using this data directory. Stop that server, then reopen ${{ app: DESKTOP_APP_NAME }}. You can also set a separate T3CODE_HOME and pair with the running server.`,
      )
    : m(
        msg`Another ${{ app: DESKTOP_APP_NAME }} server is using this data directory (${{ baseDir }}). Stop that server, then reopen ${{ app: DESKTOP_APP_NAME }}. You can also set a separate T3CODE_HOME and pair with the running server.`,
      );

/** `baseDir` is the data directory itself, not its `userdata` state directory. */
export const homeOwnedMessage = (
  owner: Option.Option<HomeOwner>,
  baseDir: string | null = null,
): string =>
  Option.match(owner, {
    onNone: () => unknownHomeOwnerMessage(baseDir),
    onSome: (owner) => {
      const variables = {
        app: DESKTOP_APP_NAME,
        pid: String(owner.pid),
        port: String(owner.port),
        version: owner.serverVersion ?? "",
      };
      return owner.serverVersion
        ? m(
            msg`Another ${{ app: variables.app }} server is using this data directory (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}, version ${{ version: variables.version }}). Stop that server, then reopen ${{ app: variables.app }}. You can also set a separate T3CODE_HOME and pair with the running server.`,
          )
        : m(
            msg`Another ${{ app: variables.app }} server is using this data directory (PID ${{ pid: variables.pid }}, port ${{ port: variables.port }}). Stop that server, then reopen ${{ app: variables.app }}. You can also set a separate T3CODE_HOME and pair with the running server.`,
          );
    },
  });

export const TURN_OFF_LOCAL_ENVIRONMENT_RESPONSE = 0;

/** Offers to open without a local server while the background service owns this T3 home. */
export const serviceOwnedHomePrompt = (): Electron.MessageBoxOptions => ({
  type: "warning",
  message: m(msg("Turn off local environment?")),
  detail: m(
    msg(
      "The background service is already running, so 456code can't start its own server. The service keeps running, and you can connect to it in Settings → Environments.",
    ),
  ),
  buttons: [m(msg("Turn off and open")), m(msg({ context: "button, quits the app" })`Quit`)],
  defaultId: TURN_OFF_LOCAL_ENVIRONMENT_RESPONSE,
  cancelId: 1,
});
