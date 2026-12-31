import type {
  AuthAccessStreamEvent,
  AuthClientSession,
  AuthSessionState,
} from "@456code/contracts/auth";
import { AuthSessionId, EnvironmentId } from "@456code/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { mSource } from "gt-i18n";
import { describe, expect, it } from "vite-plus/test";

import {
  type AccessEnvironment,
  buildAccessClientRows,
  createAccessEnvironmentsAtom,
  otherClientsRevocationCopy,
  otherClientsTargets,
} from "./accessMatrix.ts";
import type { EnvironmentPresentation } from "./connection/presentation.ts";
import { environmentAccessLists } from "./environmentAccess.ts";

const OWN = "own-key";
const at = DateTime.makeUnsafe("2026-12-01T00:00:00Z");
const NOW = Date.parse("2026-12-02T00:00:00Z");

const session = (
  id: string,
  key?: string,
  overrides: Partial<AuthClientSession> = {},
): AuthClientSession => ({
  sessionId: AuthSessionId.make(id),
  subject: "client",
  scopes: [],
  method: key === undefined ? "bearer-access-token" : "dpop-access-token",
  client: { label: "Chrome on macOS", deviceType: "desktop" },
  issuedAt: at,
  expiresAt: at,
  lastConnectedAt: at,
  connected: false,
  current: false,
  ...(key === undefined ? {} : { proofKeyThumbprint: key }),
  ...overrides,
});
const environment = (
  id: string,
  clientSessions: AuthClientSession[],
  overrides: Partial<AccessEnvironment> = {},
): AccessEnvironment => ({
  environmentId: EnvironmentId.make(id),
  label: id,
  machine: "server",
  online: true,
  read: "ready",
  failure: null,
  retrying: false,
  canWrite: true,
  canCreateLink: true,
  scopes: [],
  lists: environmentAccessLists({
    pairingLinks: [],
    clientSessions,
  }),
  ...overrides,
});
const rowsOf = (environments: AccessEnvironment[]) =>
  buildAccessClientRows(environments, NOW, mSource);
describe("access clients", () => {
  it("shows a linked machine as one only for a session from that sign-in, and never joins them", () => {
    const client = { label: "T3 Code · cups", deviceType: "bot" as const };
    const environments = [
      environment("mac", [
        session("mine", OWN, { current: true }),
        session("link-1", undefined, { subject: "mcp-client", client }),
        session("phone-with-that-name", undefined, { client }),
      ]),
      environment("vps", [session("link-2", undefined, { subject: "mcp-client", client })]),
      environment("cups", [], { machine: "laptop" }),
    ];
    const rows = rowsOf(environments).filter(({ kind }) => kind === "sessions");
    expect(
      rows.map(({ name, machine, places }) => [
        name,
        machine,
        places.map((p) => p.sessions.length),
      ]),
    ).toEqual([
      ["cups", "laptop", [1, 1]],
      ["T3 Code · cups", null, [1]],
    ]);
    expect(otherClientsRevocationCopy(environments, mSource).message).toContain(
      "Links from other machines stop working: cups.",
    );
  });

  it("revokes others where only an unused pairing link is left, not where nothing is", () => {
    const own = [session("mine", OWN, { current: true })];
    const link = {
      id: "link",
      scopes: [],
      subject: "one-time-token",
      createdAt: "",
      expiresAt: "",
    };
    const empty = environment("empty", own);
    const linked = environment("linked", own);
    const environments = [
      empty,
      { ...linked, lists: { ...linked.lists!, pairingLinks: [link] } },
      environment("locked", [...own, session("a", "ipad")], { canWrite: false }),
    ];
    expect(otherClientsTargets(environments).map(({ label }) => label)).toEqual(["linked"]);
  });

  it("keeps a list through a refresh, and drops it once its stream has failed", () => {
    const id = EnvironmentId.make("vps");
    const snapshot = AsyncResult.success<AuthAccessStreamEvent, Error>(
      {
        version: 1,
        revision: 1,
        type: "snapshot",
        payload: { pairingLinks: [], clientSessions: [session("a", "ipad")] },
      },
      { waiting: true },
    );
    const changes = Atom.make<AsyncResult.AsyncResult<AuthAccessStreamEvent, Error>>(snapshot);
    const presentation = {
      entry: { enabled: true, target: { label: "vps" } },
      connection: { phase: "connected" },
      serverConfig: null,
    } as unknown as EnvironmentPresentation;
    const grant = { authenticated: true, scopes: ["access:read"] } as unknown as AuthSessionState;
    const atom = createAccessEnvironmentsAtom({
      presentationsAtom: Atom.make(new Map([[id, presentation]])),
      sessionStateAtom: () => Atom.make(AsyncResult.success(grant)),
      accessChanges: () => changes,
    });
    const registry = AtomRegistry.make();
    const read = () => {
      const [found] = registry.get(atom);
      return [found!.read, found!.lists?.clientSessions.length ?? null, found!.retrying];
    };
    expect(read()).toEqual(["ready", 1, false]);
    registry.set(changes, AsyncResult.waitingFrom(Option.some(snapshot)));
    expect(read()).toEqual(["ready", 1, false]);

    const failed = AsyncResult.failWithPrevious(new Error("closed"), {
      previous: Option.some(snapshot),
    });
    registry.set(changes, failed);
    expect(read()).toEqual(["failed", null, false]);
    registry.set(changes, AsyncResult.waitingFrom(Option.some(failed)));
    expect(read()).toEqual(["failed", null, true]);
    registry.set(changes, snapshot);
    expect(read()).toEqual(["ready", 1, false]);
  });
});
