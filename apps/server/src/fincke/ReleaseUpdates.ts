// apps/server/src/fincke/ReleaseUpdates.ts
// server self-update limited to the hosting desktop app's locally staged build
import { ServerSelfUpdateError } from "@456code/contracts/server";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ServerSelfUpdate } from "../cloud/selfUpdate.ts";
import { DesktopAppUpdate } from "../desktopUpdate/DesktopAppUpdate.ts";

// upstream's npm runtime & background-service updates stay off: 456code has no published
// release, only the build the stager leaves next to the desktop app
export const disabled = () =>
  Effect.fail(
    new ServerSelfUpdateError({
      reason:
        "Updates are disabled for this 456code server; only the desktop app hosting it can update, from its locally staged build.",
    }),
  );

export const layer = Layer.effect(
  ServerSelfUpdate,
  Effect.gen(function* () {
    const desktopAppUpdate = yield* DesktopAppUpdate;
    return ServerSelfUpdate.of({
      update: Effect.fn("ServerSelfUpdate.update")(function (
        _input,
        reportProgress = () => Effect.void,
      ) {
        return desktopAppUpdate.available ? desktopAppUpdate.run(reportProgress) : disabled();
      }),
      commitDesktopUpdate: Effect.fn("ServerSelfUpdate.commitDesktopUpdate")(
        function (requestId, onHandoffAccepted) {
          return desktopAppUpdate.available
            ? desktopAppUpdate.commit(requestId, onHandoffAccepted)
            : disabled();
        },
      ),
    });
  }),
);
