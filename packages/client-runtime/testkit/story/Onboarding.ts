import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";

import type { ConnectionCatalogEntry } from "../../src/connection/catalog.ts";
import type { ConnectionBlockedError } from "../../src/connection/model.ts";
import { prepareBearerConnectionUpdate } from "../../src/connection/onboarding.ts";
import { doStep, expectStep } from "./Actors.ts";
import { type ClientStoryState, type HostRef, type StoryStep } from "./Runner.ts";

const allRoutes = (entry: ConnectionCatalogEntry) => [
  { target: entry.target, profile: entry.profile },
  ...(entry.alternateRoutes ?? []),
];

const requireEntry = Effect.fn("OnboardingStory.requireEntry")(function* (
  state: ClientStoryState,
  ref: HostRef,
) {
  const entry = (yield* SubscriptionRef.get(state.registry().entries)).get(ref.environmentId);
  if (entry === undefined) throw new Error(`Environment '${ref.environmentId}' is not registered`);
  return entry;
});

export const Onboarding = {
  expectPairBlocked(
    ref: HostRef,
    options: {
      readonly host?: string;
      readonly pairingCode: string;
      readonly expectedEnvironmentId?: EnvironmentId;
      readonly reason: ConnectionBlockedError["reason"];
      readonly traceId?: string;
      readonly expectZeroTokenExchanges?: boolean;
    },
  ): StoryStep {
    return expectStep(`pairing ${ref.environmentId} blocked (${options.reason})`, (state) =>
      Effect.gen(function* () {
        const exit = yield* Effect.exit(
          state.onboarding().registerPairing({
            host: options.host ?? ref.options.httpBaseUrl,
            pairingCode: options.pairingCode,
            ...(options.expectedEnvironmentId === undefined
              ? {}
              : { expectedEnvironmentId: options.expectedEnvironmentId }),
          }),
        );
        expect(Exit.isFailure(exit)).toBe(true);
        const fail = Exit.isFailure(exit) ? exit.cause.reasons[0] : undefined;
        expect(fail?._tag).toBe("Fail");
        if (fail?._tag === "Fail") {
          expect(fail.error).toMatchObject({
            _tag: "ConnectionBlockedError",
            reason: options.reason,
            ...(options.traceId === undefined ? {} : { traceId: options.traceId }),
          });
        }
        if (options.expectZeroTokenExchanges === true) {
          expect(
            state.host(ref).httpRequests.filter((r) => r.pathname === "/oauth/token"),
          ).toHaveLength(0);
        }
      }),
    );
  },

  expectTokenExchangeRequest(
    ref: HostRef,
    expected: {
      readonly subjectToken: string;
      readonly omitScope?: boolean;
      readonly clientLabel?: string;
      readonly clientDeviceType?: string;
      readonly clientOs?: string;
    },
  ): StoryStep {
    return expectStep(`verify /oauth/token request on ${ref.environmentId}`, (state) => {
      const tokenReq = state.host(ref).httpRequests.find((r) => r.pathname === "/oauth/token");
      expect(tokenReq).toBeDefined();
      const form = new URLSearchParams(tokenReq?.body ?? "");
      expect(form.get("subject_token")).toBe(expected.subjectToken);
      if (expected.omitScope === true) expect(form.has("scope")).toBe(false);
      if (expected.clientLabel !== undefined)
        expect(form.get("client_label")).toBe(expected.clientLabel);
      if (expected.clientDeviceType !== undefined) {
        expect(form.get("client_device_type")).toBe(expected.clientDeviceType);
      }
      if (expected.clientOs !== undefined) expect(form.get("client_os")).toBe(expected.clientOs);
    });
  },

  expectBearerUrlUpdate(
    ref: HostRef,
    options: {
      readonly connectionId?: string;
      readonly httpBaseUrl: string;
      readonly expectedHttpBaseUrl: string;
      readonly expectedWsBaseUrl: string;
    },
  ): StoryStep {
    return expectStep(`prepareBearerConnectionUpdate normalizes ${options.httpBaseUrl}`, (state) =>
      Effect.gen(function* () {
        const entry = yield* requireEntry(state, ref);
        const connectionId =
          options.connectionId ?? `bearer:${ref.environmentId}:${ref.options.httpBaseUrl}`;
        const cred = state.storage.credentials.get(connectionId);
        if (cred === undefined) throw new Error(`No credential found for '${connectionId}'`);
        const updated = yield* prepareBearerConnectionUpdate({
          input: { environmentId: ref.environmentId, httpBaseUrl: options.httpBaseUrl },
          entry: Option.some(entry),
          credential: Option.some(cred),
        });
        expect(updated.profile).toMatchObject({
          httpBaseUrl: options.expectedHttpBaseUrl,
          wsBaseUrl: options.expectedWsBaseUrl,
        });
        expect(updated.target.environmentId).toBe(ref.environmentId);
      }),
    );
  },

  prepareRoute(ref: HostRef, options?: { readonly expectFailure?: boolean }): StoryStep {
    return doStep(`resolver.prepare ${ref.environmentId}`, (state) =>
      Effect.gen(function* () {
        const call = state.resolver().prepare(yield* requireEntry(state, ref));
        if (options?.expectFailure === true)
          expect(Exit.isFailure(yield* Effect.exit(call))).toBe(true);
        else yield* call;
      }),
    );
  },

  expectRoutes(
    ref: HostRef,
    expected: {
      readonly includes?: ReadonlyArray<ConnectionCatalogEntry["target"]["_tag"]>;
      readonly excludes?: ReadonlyArray<ConnectionCatalogEntry["target"]["_tag"]>;
      readonly serverUpdateRequiredCleared?: boolean;
    },
  ): StoryStep {
    return expectStep(`verify onboarding routes for ${ref.environmentId}`, (state) =>
      Effect.gen(function* () {
        const entry = yield* requireEntry(state, ref);
        if (expected.serverUpdateRequiredCleared === true) {
          expect(entry.serverUpdateRequired).toBeUndefined();
        }
        const tags = allRoutes(entry).map((r) => r.target._tag);
        for (const tag of expected.includes ?? []) expect(tags).toContain(tag);
        for (const tag of expected.excludes ?? []) expect(tags).not.toContain(tag);
      }),
    );
  },

  expectStorage(
    ref: HostRef,
    expected: {
      readonly routeCount?: number;
      readonly credential?: {
        readonly connectionId?: string;
        readonly tag: "DpopConnectionCredential" | "BearerConnectionCredential";
      };
      readonly someCredentialTag?: "DpopConnectionCredential" | "BearerConnectionCredential";
      readonly storedBearerToken?: string;
      readonly removedCleanly?: boolean;
    },
  ): StoryStep {
    return expectStep(`verify onboarding storage for ${ref.environmentId}`, (state) => {
      if (expected.routeCount !== undefined) {
        if (expected.routeCount === 0)
          expect(state.storage.targetsByEnv.has(ref.environmentId)).toBe(false);
        else
          expect(state.storage.targetsByEnv.get(ref.environmentId) ?? []).toHaveLength(
            expected.routeCount,
          );
      }
      if (expected.credential !== undefined) {
        const connectionId =
          expected.credential.connectionId ??
          `bearer:${ref.environmentId}:${ref.options.httpBaseUrl}`;
        expect(state.storage.credentials.get(connectionId)?._tag).toBe(expected.credential.tag);
      }
      if (expected.someCredentialTag !== undefined) {
        expect(
          Array.from(state.storage.credentials.values()).some(
            (c) => c._tag === expected.someCredentialTag,
          ),
        ).toBe(true);
      }
      if (expected.storedBearerToken !== undefined) {
        const storedCred = Array.from(state.storage.credentials.values())[0];
        expect(storedCred?._tag === "BearerConnectionCredential" && storedCred.token).toBe(
          expected.storedBearerToken,
        );
      }
      if (expected.removedCleanly === true) {
        expect(state.storage.profiles.size).toBe(0);
        expect(state.storage.credentials.size).toBe(0);
      }
    });
  },
};
