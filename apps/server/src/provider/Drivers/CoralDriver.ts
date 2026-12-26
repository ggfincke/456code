// apps/server/src/provider/Drivers/CoralDriver.ts
// registers isolated coral snapshots and v2 orchestration
import { resolveSelfInvocation } from "@t3tools/shared/nodeRuntime";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import * as ProviderLatestVersions from "@t3tools/provider-core/server/ProviderLatestVersions";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";
import { CoralSettings } from "@t3tools/contracts/settings";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import { makeCoralTextGeneration } from "../../textGeneration/CoralTextGeneration.ts";
import {
  buildCoralAcpEnvironment,
  currentCoralModelFromSessionSetup,
} from "../acp/CoralAcpSupport.ts";
import { ProviderDriverError } from "@t3tools/provider-core/server/errors";
import { makeCoralAdapter } from "../Layers/CoralAdapter.ts";
import { coralUsageReader, type CoralUsageReaderEnv } from "./CoralUsage.ts";
import {
  buildInitialCoralProviderSnapshot,
  coralProviderModelsFromSessionSetup,
  enrichCoralSnapshot,
  mergeCoralSessionModels,
  overlayCoralSessionModels,
  probeCoralProviderStatus,
  probeCoralWorkspaceModels,
  pruneCoralSessionModels,
  type CoralBackend,
} from "../Layers/CoralProvider.ts";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import {
  DeferringFailedCheck,
  makeManagedServerProvider,
} from "@t3tools/provider-core/server/managedProvider";
import {
  defaultProviderContinuationIdentity,
  type ProviderDriver,
  type ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { makeManualOnlyProviderMaintenanceCapabilities } from "@t3tools/provider-core/server/maintenanceResolver";
import {
  haveProviderSnapshotSettingsChanged,
  makeProviderSnapshotSettingsSource,
  type ProviderSnapshotSettings,
} from "@t3tools/provider-core/server/snapshotSettings";
import type { ServerProviderDraft } from "@t3tools/provider-core/server/snapshotProbe";

const decodeCoralSettings = Schema.decodeSync(CoralSettings);
const DRIVER_KIND = ProviderDriverKind.make("coral");
const MAINTENANCE_CAPABILITIES = makeManualOnlyProviderMaintenanceCapabilities({
  provider: DRIVER_KIND,
  packageName: null,
});

export type CoralDriverEnv =
  | Effect.Services<ReturnType<typeof makeCoralAdapter>>
  | ProviderHost.ProviderHost
  | ProviderLatestVersions.ProviderLatestVersions
  | ChildProcessSpawner.ChildProcessSpawner
  | SecureRandom.SecureRandom
  | FileSystem.FileSystem
  | HttpClient.HttpClient
  | Path.Path;

const withInstanceIdentity =
  (input: {
    readonly instanceId: ProviderInstance["instanceId"];
    readonly displayName: string | undefined;
    readonly accentColor: string | undefined;
    readonly continuationGroupKey: string | null;
  }) =>
  (snapshot: ServerProviderDraft): ServerProvider => ({
    ...snapshot,
    instanceId: input.instanceId,
    driver: DRIVER_KIND,
    ...(input.displayName ? { displayName: input.displayName } : {}),
    ...(input.accentColor ? { accentColor: input.accentColor } : {}),
    ...(input.continuationGroupKey === null
      ? {}
      : { continuation: { groupKey: input.continuationGroupKey } }),
  });

export const CoralDriver: ProviderDriver<CoralSettings, CoralDriverEnv, CoralUsageReaderEnv> = {
  driverKind: DRIVER_KIND,
  metadata: {
    displayName: "Coral",
    supportsMultipleInstances: true,
  },
  configSchema: CoralSettings,
  defaultConfig: (): CoralSettings => decodeCoralSettings({}),
  usage: coralUsageReader,
  create: Effect.fn("CoralDriver.create")(function* ({
    instanceId,
    displayName,
    accentColor,
    environment,
    enabled,
    config,
  }) {
    const crypto = yield* SecureRandom.SecureRandom;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const httpClient = yield* HttpClient.HttpClient;
    const latestVersions = yield* ProviderLatestVersions.ProviderLatestVersions;
    const selfInvocation = yield* resolveSelfInvocation();
    const effectiveConfig = { ...config, enabled } satisfies CoralSettings;
    const processEnv = buildCoralAcpEnvironment(
      effectiveConfig,
      yield* mergeProviderInstanceEnvironment(environment),
      yield* HostProcess.HomeDirectory,
    );
    const continuationIdentity = defaultProviderContinuationIdentity({
      driverKind: DRIVER_KIND,
      instanceId,
    });
    const stampIdentity = withInstanceIdentity({
      instanceId,
      displayName,
      accentColor,
      continuationGroupKey: continuationIdentity.continuationKey,
    });
    // last probed catalog retains per-backend stale entries; session setup appends unseen slugs only
    const lastKnownModelsRef = yield* Ref.make<ReadonlyArray<ServerProviderModel>>([]);
    const sessionModelsRef = yield* Ref.make<ReadonlyArray<ServerProviderModel>>([]);
    const staleBackendsRef = yield* Ref.make<ReadonlySet<CoralBackend>>(new Set());
    const selectedModelsRef = yield* Ref.make<ReadonlyArray<string>>([]);
    const supportsDetailsRef = yield* Ref.make(false);
    const snapshotPublisherRef = yield* Ref.make<{
      readonly getSnapshot: Effect.Effect<ServerProvider>;
      readonly publishSnapshot: (snapshot: ServerProvider) => Effect.Effect<void>;
    } | null>(null);
    const recordSelectedModel = (model: string | null | undefined) => {
      const normalized = model?.trim();
      if (!normalized) return Effect.void;
      return Ref.update(selectedModelsRef, (existing) => [
        normalized,
        ...existing.filter((entry) => entry !== normalized).slice(0, 15),
      ]);
    };
    const baseAdapter = yield* makeCoralAdapter(effectiveConfig, {
      selfInvocation,
      environment: processEnv,
      instanceId,
      onSessionSetup: Effect.fn("CoralDriver.onSessionSetup")(function* (sessionSetupResult) {
        yield* recordSelectedModel(currentCoralModelFromSessionSetup(sessionSetupResult));
        const incomingSessionModels = coralProviderModelsFromSessionSetup(
          sessionSetupResult,
          yield* Ref.get(lastKnownModelsRef),
        );
        if (incomingSessionModels.length === 0) return;
        const mergedSessionModels = yield* Ref.updateAndGet(sessionModelsRef, (existing) =>
          mergeCoralSessionModels(existing, incomingSessionModels),
        );
        if (mergedSessionModels.length === 0) return;
        const publisher = yield* Ref.get(snapshotPublisherRef);
        if (publisher === null) return;
        const currentSnapshot = yield* publisher.getSnapshot;
        yield* publisher.publishSnapshot(currentSnapshot);
      }),
    });
    const orchestrationAdapter: typeof baseAdapter = {
      ...baseAdapter,
      openSession: (input) =>
        recordSelectedModel(input.modelSelection.model).pipe(
          Effect.andThen(baseAdapter.openSession(input)),
          Effect.map((session) => ({
            ...session,
            ensureThread: (thread) =>
              recordSelectedModel(thread.modelSelection.model).pipe(
                Effect.andThen(session.ensureThread(thread)),
              ),
            resumeThread: (thread) =>
              recordSelectedModel(thread.modelSelection?.model).pipe(
                Effect.andThen(session.resumeThread(thread)),
              ),
            startTurn: (turn) =>
              recordSelectedModel(turn.modelSelection.model).pipe(
                Effect.andThen(session.startTurn(turn)),
              ),
          })),
        ),
    };
    const textGeneration = yield* makeCoralTextGeneration(effectiveConfig, processEnv);
    const checkProvider = Effect.gen(function* () {
      const deferringFailedCheck = yield* DeferringFailedCheck;
      const lastKnownModels = yield* Ref.get(lastKnownModelsRef);
      const prioritizedModels = yield* Ref.get(selectedModelsRef);
      const probe = yield* probeCoralProviderStatus(effectiveConfig, processEnv, lastKnownModels, {
        prioritizedModels,
      });
      const authoritativeBackends = new Set(probe.authoritativeBackends);
      const staleBackends = new Set(probe.staleBackends);
      let sessionModels = yield* Ref.get(sessionModelsRef);
      if (!(deferringFailedCheck && probe.snapshot.status === "error")) {
        yield* Ref.set(lastKnownModelsRef, probe.snapshot.models);
        yield* Ref.set(supportsDetailsRef, probe.supportsDetails);
        yield* Ref.set(staleBackendsRef, staleBackends);
        sessionModels = yield* Ref.updateAndGet(sessionModelsRef, (existing) =>
          pruneCoralSessionModels(existing, authoritativeBackends),
        );
      } else {
        sessionModels = pruneCoralSessionModels(sessionModels, authoritativeBackends);
      }
      return stampIdentity(
        overlayCoralSessionModels(probe.snapshot, sessionModels, { staleBackends }),
      );
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, httpClient),
      Effect.provideService(SecureRandom.SecureRandom, crypto),
      Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    );
    const snapshotSettings = yield* makeProviderSnapshotSettingsSource(effectiveConfig);
    const snapshot = yield* makeManagedServerProvider<ProviderSnapshotSettings<CoralSettings>>({
      resolveMaintenance: () => Effect.succeed(MAINTENANCE_CAPABILITIES),
      getSettings: snapshotSettings.getSettings,
      streamSettings: snapshotSettings.streamSettings,
      haveSettingsChanged: haveProviderSnapshotSettingsChanged,
      initialSnapshot: (settings) =>
        buildInitialCoralProviderSnapshot(settings.provider).pipe(Effect.map(stampIdentity)),
      checkProvider,
      enrichSnapshot: ({ settings, snapshot: currentSnapshot, getSnapshot, publishSnapshot }) => {
        const publishWithSessionModels = (nextSnapshot: ServerProvider) =>
          Effect.all([Ref.get(sessionModelsRef), Ref.get(staleBackendsRef)]).pipe(
            Effect.flatMap(([sessionModels, staleBackends]) =>
              publishSnapshot(
                overlayCoralSessionModels(nextSnapshot, sessionModels, { staleBackends }),
              ),
            ),
          );
        return Ref.set(snapshotPublisherRef, {
          getSnapshot,
          publishSnapshot: publishWithSessionModels,
        }).pipe(
          Effect.andThen(
            enrichCoralSnapshot({
              snapshot: currentSnapshot,
              maintenanceCapabilities: MAINTENANCE_CAPABILITIES,
              enableProviderUpdateChecks: settings.enableProviderUpdateChecks,
              publishSnapshot: publishWithSessionModels,
              httpClient,
            }).pipe(
              Effect.provideService(ProviderLatestVersions.ProviderLatestVersions, latestVersions),
            ),
          ),
        );
      },
    }).pipe(
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER_KIND,
            instanceId,
            detail: `Failed to build Coral snapshot: ${cause.message ?? String(cause)}`,
            cause,
          }),
      ),
    );
    const snapshotForCwd = Effect.fn("CoralDriver.snapshotForCwd")(function* (cwd: string) {
      const machineSnapshot = yield* snapshot.getSnapshot;
      if (!machineSnapshot.enabled || !machineSnapshot.installed) {
        return machineSnapshot;
      }
      if (machineSnapshot.status !== "ready") {
        return machineSnapshot.status === "warning" && machineSnapshot.version === null
          ? { ...machineSnapshot, workspaceModelsPending: true }
          : machineSnapshot;
      }
      if (!(yield* Ref.get(supportsDetailsRef))) {
        return machineSnapshot;
      }
      const prioritizedModels = yield* Ref.get(selectedModelsRef);
      const workspaceModels = yield* probeCoralWorkspaceModels({
        coralSettings: effectiveConfig,
        environment: processEnv,
        models: machineSnapshot.models,
        cwd,
        prioritizedModels,
      }).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
      if (Option.isNone(workspaceModels)) {
        return { ...machineSnapshot, workspaceModelsPending: true };
      }
      if (Equal.equals(workspaceModels.value, machineSnapshot.models)) {
        return machineSnapshot;
      }
      return {
        ...machineSnapshot,
        workspaceModels: workspaceModels.value,
      };
    });

    return {
      instanceId,
      driverKind: DRIVER_KIND,
      continuationIdentity,
      displayName,
      accentColor,
      enabled,
      snapshot,
      snapshotForCwd,
      orchestrationAdapter,
      textGeneration,
    } satisfies ProviderInstance;
  }),
};
