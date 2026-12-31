import { thrownErrorMessage } from "@456code/client-runtime/errors";
import type {
  DesktopBridge,
  DesktopUpdateChannel,
  DesktopUpdateState,
} from "@456code/contracts/ipc";
import { acceptsTrackSwitchRelease } from "@456code/shared/cliRelease";
import { getMessages, msg } from "gt-react";

type TrackSwitchBridge = Pick<DesktopBridge, "setUpdateChannel">;

/** Saves the track, then, when this app must reinstall, finds a build the database check covers.
 * The saved track is the user's intent and stays even when no such build is ready yet: a track
 * saved toward Stable never offers an older build outside a guarded switch, and "Switch them"
 * retries. Saving when nothing reinstalls lets picking the old track undo a partial switch. */
export async function prepareLocalTrackSwitch(
  bridge: TrackSwitchBridge,
  input: {
    readonly channel: DesktopUpdateChannel;
    readonly version: string;
    readonly reinstall: boolean;
  },
): Promise<
  | { readonly ok: true; readonly local: DesktopUpdateState | null }
  | { readonly ok: false; readonly message: string }
> {
  const m = await getMessages();
  let local: DesktopUpdateState;
  try {
    // A build on another track re-checks the feed, older releases allowed down to the checked one.
    local = await bridge.setUpdateChannel(
      input.channel,
      input.reinstall ? input.version : undefined,
    );
  } catch (error) {
    return {
      ok: false,
      message:
        error instanceof Error
          ? (thrownErrorMessage(error, m) ?? error.message)
          : m(msg("The update track did not change.")),
    };
  }
  if (!input.reinstall) return { ok: true, local: null };
  const found = local.downloadedVersion ?? local.availableVersion;
  if (
    (local.status === "available" || local.status === "downloaded") &&
    found !== null &&
    acceptsTrackSwitchRelease(found, input.channel, input.version)
  ) {
    return { ok: true, local };
  }
  return {
    ok: false,
    message:
      found !== null
        ? m(
            msg`This app found ${{ found }}, which is older than ${{ version: input.version }}. Try again in a few minutes.`,
          )
        : (local.message ??
          m(msg`This app found no build of ${{ version: input.version }} to install.`)),
  };
}
