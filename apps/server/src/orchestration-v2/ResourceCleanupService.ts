import { ThreadId } from "@456code/contracts/baseSchemas";
import type { OrchestrationV2ThreadShell } from "@456code/contracts/orchestrationV2";
import { backgroundWorkHoldsCompletion } from "@456code/shared/orchestrationV2PendingBackgroundWork";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import {
  parseAttachmentFileExtension,
  removeAttachmentFiles,
  resolveAttachmentPathById,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as DeviceService from "../device/DeviceService.ts";
import * as PreviewManager from "../preview/Manager.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";
import * as TerminalManager from "../terminal/Manager.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

const isThreadWorking = (shell: OrchestrationV2ThreadShell): boolean =>
  shell.activeRunId !== null ||
  shell.activityRunStatus != null ||
  // Queued messages held behind a blocked run leave no trace in the status.
  shell.handoffBlocked === true ||
  shell.status === "queued" ||
  backgroundWorkHoldsCompletion(shell.pendingBackgroundTasks ?? []);

// A retry can run after the thread was reopened and then auto-settled, which closes nothing.
const isStillClosed = (shell: OrchestrationV2ThreadShell, closedAt: DateTime.Utc): boolean =>
  (shell.archivedAt !== null && DateTime.Equivalence(shell.archivedAt, closedAt)) ||
  (shell.settledAt !== null && DateTime.Equivalence(shell.settledAt, closedAt));

export class ResourceCleanupError extends Schema.TaggedError<ResourceCleanupError>()(
  "ResourceCleanupError",
  {
    operation: Schema.Literals(["terminal", "preview", "device", "attachment", "scheduled-tasks"]),
    threadId: Schema.optional(Schema.String),
    attachmentId: Schema.optional(Schema.String),
    cause: Schema.Defect(),
  },
) {}

export class ResourceCleanupService extends Context.Reference<{
  readonly cleanupScheduledTasks: (threadId: ThreadId) => Effect.Effect<void, ResourceCleanupError>;
  readonly cleanupTerminals: (threadId: string) => Effect.Effect<void, ResourceCleanupError>;
  /** With `closedAt`, closes only leftovers, and only while that archive or settle still stands. */
  readonly cleanupPreviews: (
    threadId: string,
    closedAt?: DateTime.Utc,
  ) => Effect.Effect<void, ResourceCleanupError>;
  /** Releases the thread's device claims, as `device_close` does; the devices stay booted. */
  readonly cleanupDevices: (threadId: ThreadId) => Effect.Effect<void, ResourceCleanupError>;
  readonly cleanupAttachments: (
    attachmentIds: ReadonlyArray<string>,
  ) => Effect.Effect<void, ResourceCleanupError>;
}>("t3/orchestration-v2/ResourceCleanupService", {
  defaultValue: () => ({
    cleanupScheduledTasks: () => Effect.void,
    cleanupTerminals: () => Effect.void,
    cleanupPreviews: () => Effect.void,
    cleanupDevices: () => Effect.void,
    cleanupAttachments: () => Effect.void,
  }),
}) {}

export const layer = Layer.effect(
  ResourceCleanupService,
  Effect.gen(function* () {
    const terminals = yield* TerminalManager.TerminalManager;
    const previews = yield* PreviewManager.PreviewManager;
    const devices = yield* DeviceService.DeviceService;
    const fileSystem = yield* FileSystem.FileSystem;
    const config = yield* ServerConfig.ServerConfig;
    const scheduledTasks = yield* ScheduledTaskService.ScheduledTaskService;
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    return {
      cleanupScheduledTasks: Effect.fn("ResourceCleanupService.cleanupScheduledTasks")(function (
        threadId: ThreadId,
      ) {
        return scheduledTasks
          .deleteForThread(threadId)
          .pipe(
            Effect.mapError(
              (cause) =>
                new ResourceCleanupError({ operation: "scheduled-tasks", threadId, cause }),
            ),
          );
      }),
      cleanupTerminals: Effect.fn("ResourceCleanupService.cleanupTerminals")(function (
        threadId: string,
      ) {
        return terminals
          .close({ threadId, deleteHistory: true })
          .pipe(
            Effect.mapError(
              (cause) => new ResourceCleanupError({ operation: "terminal", threadId, cause }),
            ),
          );
      }),
      cleanupPreviews: Effect.fn("ResourceCleanupService.cleanupPreviews")(function* (
        threadId: string,
        closedAt?: DateTime.Utc,
      ) {
        const id = ThreadId.make(threadId);
        if (closedAt === undefined) {
          return yield* previews
            .close({ threadId: id })
            .pipe(
              Effect.mapError(
                (cause) => new ResourceCleanupError({ operation: "preview", threadId, cause }),
              ),
            );
        }
        const tabs = yield* previews.threadIdsWithTabs;
        if (tabs.size === 0) return;
        const subagentIds =
          tabs.size > (tabs.has(id) ? 1 : 0)
            ? (yield* projections
                .listDirectSubagentThreadIds(id)
                .pipe(
                  Effect.mapError(
                    (cause) => new ResourceCleanupError({ operation: "preview", threadId, cause }),
                  ),
                )).filter((subagentId) => tabs.has(subagentId))
            : [];
        const targets: ReadonlyArray<{
          readonly threadId: ThreadId;
          readonly checkWorking: boolean;
        }> = [
          ...(tabs.has(id) ? [{ threadId: id, checkWorking: false }] : []),
          ...subagentIds.map((subagentId) => ({ threadId: subagentId, checkWorking: true })),
        ];
        const [, failures] = yield* Effect.partition(
          targets,
          ({ threadId: targetId, checkWorking }) =>
            Effect.gen(function* () {
              // Closing a page can take seconds, and the user may reopen the thread meanwhile.
              const thread = yield* projections.getThreadShell(id);
              if (thread === null || !isStillClosed(thread, closedAt)) return;
              if (checkWorking) {
                const subagent = yield* projections.getThreadShell(targetId);
                if (subagent !== null && isThreadWorking(subagent)) return;
              }
              yield* previews.close({ threadId: targetId, keepAttended: true });
            }).pipe(
              Effect.mapError(
                (cause) =>
                  new ResourceCleanupError({ operation: "preview", threadId: targetId, cause }),
              ),
            ),
          { concurrency: 1 },
        );
        const [failure] = failures;
        if (failure !== undefined) return yield* failure;
      }),
      cleanupDevices: Effect.fn("ResourceCleanupService.cleanupDevices")(function* (
        threadId: ThreadId,
      ) {
        // One close per session, so a reconnecting host does not keep the other hosts' claims.
        const sessions = yield* devices.sessionsForThread(threadId);
        const [, failures] = yield* Effect.partition(
          sessions,
          (session) =>
            devices.close({ threadId, hostId: session.hostId, deviceId: session.deviceId }),
          { concurrency: 1 },
        );
        const [failure] = failures;
        if (failure !== undefined)
          return yield* new ResourceCleanupError({ operation: "device", threadId, cause: failure });
      }),
      cleanupAttachments: Effect.fn("ResourceCleanupService.cleanupAttachments")(function (
        attachmentIds: ReadonlyArray<string>,
      ) {
        return Effect.forEach(
          attachmentIds,
          (attachmentId) => {
            const extension = parseAttachmentFileExtension(attachmentId);
            const path =
              resolveAttachmentPathById({
                attachmentsDir: config.attachmentsDir,
                attachmentId,
              }) ??
              (extension
                ? resolveAttachmentRelativePath({
                    attachmentsDir: config.attachmentsDir,
                    relativePath: `${attachmentId}.${extension}`,
                  })
                : null);
            return path === null
              ? Effect.void
              : removeAttachmentFiles(fileSystem, path).pipe(
                  Effect.mapError(
                    (cause) =>
                      new ResourceCleanupError({ operation: "attachment", attachmentId, cause }),
                  ),
                );
          },
          { discard: true, concurrency: 4 },
        );
      }),
    };
  }),
);
