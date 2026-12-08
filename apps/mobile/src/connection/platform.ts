// apps/mobile/src/connection/platform.ts
// supplies native client connectivity and authentication capabilities
import { DpopProof } from "@t3tools/client-runtime/authorization";
import { ClientCapabilities, PlatformConnectionSource } from "@t3tools/client-runtime/platform";
import { Wakeups } from "@t3tools/client-runtime/connection";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import Constants from "expo-constants";
import * as Network from "expo-network";
import { AppState } from "react-native";

import { authClientMetadata } from "../lib/authClientMetadata";
import * as ExpoCrypto from "../lib/expoCrypto";
import * as Runtime from "../lib/runtime";
import { mobileApplicationActiveWakeup } from "./app-state-wakeups";
import { loadOrCreateProofKey } from "./dpop";
import * as EnvironmentOwnedDataCleanup from "./environment-owned-data-cleanup";
import { createMobileNetworkState } from "./network-state";
import * as ConnectionStorage from "./storage";

const mobileNetworkState = createMobileNetworkState({
  getNetworkState: () => Network.getNetworkStateAsync(),
  addNetworkStateListener: (listener) => Network.addNetworkStateListener(listener),
  addAppStateListener: (listener) => AppState.addEventListener("change", listener),
});

const layerConnectivity = mobileNetworkState.layerConnectivity;
const networkPathChanges = mobileNetworkState.networkPathChanges;

const layerWakeups = Wakeups.layer({
  changes: Stream.mergeAll(
    [
      Stream.callback<"application-active-probe" | "application-active-long">((queue) =>
        Effect.acquireRelease(
          Effect.gen(function* () {
            const nowMs = yield* Clock.currentTimeMillis;
            let backgroundedAtMs = AppState.currentState === "background" ? nowMs : null;
            return AppState.addEventListener("change", (state) => {
              if (state === "background") {
                backgroundedAtMs = Date.now();
                return;
              }
              if (state === "active") {
                const wakeup = mobileApplicationActiveWakeup(backgroundedAtMs, Date.now());
                if (wakeup !== null) Queue.offerUnsafe(queue, wakeup);
                backgroundedAtMs = null;
              }
            });
          }),
          (subscription) => Effect.sync(() => subscription.remove()),
        ).pipe(Effect.asVoid),
      ),
      networkPathChanges,
    ],
    { concurrency: "unbounded" },
  ),
});

const layerCapabilities = Layer.effectContext(
  Effect.sync(() =>
    Context.make(
      ClientCapabilities.PrimaryEnvironmentAuth,
      ClientCapabilities.PrimaryEnvironmentAuth.of({
        bearerToken: Effect.succeedNone,
      }),
    ).pipe(
      Context.add(
        ClientCapabilities.ClientPresentation,
        ClientCapabilities.ClientPresentation.of({
          metadata: authClientMetadata(Constants.expoConfig?.version),
        }),
      ),
    ),
  ),
);

const layerPlatformConnectionSource = Layer.succeed(
  PlatformConnectionSource.PlatformConnectionSource,
  PlatformConnectionSource.PlatformConnectionSource.of({
    registrations: Stream.empty,
  }),
);

const layerProvidedConnectionStorage = ConnectionStorage.layer.pipe(Layer.provide(Runtime.layer));
const layerProvidedCapabilities = layerCapabilities.pipe(Layer.provide(Runtime.layer));
const layerDpopSigner = DpopProof.layerSigner(loadOrCreateProofKey()).pipe(
  Layer.provide(ExpoCrypto.layer),
);

type ConnectionPlatformLayerSource =
  | typeof layerProvidedConnectionStorage
  | typeof Runtime.layer
  | typeof layerConnectivity
  | typeof layerWakeups
  | typeof layerProvidedCapabilities
  | typeof layerDpopSigner
  | typeof layerPlatformConnectionSource
  | typeof EnvironmentOwnedDataCleanup.layer;

export const layer: Layer.Layer<
  Layer.Success<ConnectionPlatformLayerSource>,
  Layer.Error<ConnectionPlatformLayerSource>,
  Layer.Services<ConnectionPlatformLayerSource>
> = Layer.mergeAll(
  layerProvidedConnectionStorage,
  Runtime.layer,
  layerConnectivity,
  layerWakeups,
  layerProvidedCapabilities,
  layerDpopSigner,
  layerPlatformConnectionSource,
  EnvironmentOwnedDataCleanup.layer,
);
