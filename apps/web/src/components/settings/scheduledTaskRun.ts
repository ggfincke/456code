// apps/web/src/components/settings/scheduledTaskRun.ts
// confirm a manual gate bypass from either scheduled task menu

import { type M, msg } from "gt-react";
import { requestConfirmDialog } from "../../confirmDialog";

export async function confirmScheduledTaskBypass(title: string, messages: M) {
  const message = messages(
    msg`Run "${{ title }}" without checking the gate script? Scheduled runs will still check it.`,
  );
  return (
    (await requestConfirmDialog(message, {
      initialFocus: "cancel",
      confirmLabel: messages(msg("Run anyway")),
    })) ?? window.confirm(message)
  );
}
