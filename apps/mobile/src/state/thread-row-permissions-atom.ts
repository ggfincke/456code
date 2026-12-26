import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { environmentServerConfigsAtom } from "./server";
import { environmentSession } from "./session";
import { createThreadRowPermissionsAtom } from "./thread-row-permissions";
import { threadHandoffEnvironment } from "./threadHandoff";

const enabledEnvironmentIdsAtom = Atom.make((get) =>
  Array.from(enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom))),
).pipe(Atom.withLabel("thread-row-permissions:environment-ids"));

export const threadRowPermissionsAtom = createThreadRowPermissionsAtom({
  environmentIdsAtom: enabledEnvironmentIdsAtom,
  configsAtom: environmentServerConfigsAtom,
  sessionStateAtom: environmentSession.sessionStateAtom,
  moveThreadPermissionAtom: threadHandoffEnvironment.start.permissionAtom,
});
