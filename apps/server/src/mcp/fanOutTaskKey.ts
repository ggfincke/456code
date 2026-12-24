// apps/server/src/mcp/fanOutTaskKey.ts
// names a fan-out launch, & finds the run a delegated task belongs to

const OPERATION = "fan-out-unit";

export const fanOutTask = {
  /** Part of the launch's command id, so of its task id too. */
  operation: OPERATION,
  /** One launch of one unit. Ids are encoded, so either may hold a colon. */
  key: (requestId: string, unitId: string, attempt: number) =>
    `fan-out:${encodeURIComponent(requestId)}:${encodeURIComponent(unitId)}:${attempt}`,
};

/** The fan-out request that launched a delegated task, or null for any other task. */
export function fanOutRequestOfTask(taskId: string): string | null {
  if (!taskId.startsWith("node:delegated-task:") || !taskId.includes(OPERATION)) return null;
  // The task id holds its command id encoded, which holds the launch key encoded.
  const command = decodeURIComponent(taskId.split(":").at(-1) ?? "").split(":");
  if (command.at(-2) !== OPERATION) return null;
  const requestId = decodeURIComponent(command.at(-1) ?? "").split(":")[1];
  return requestId === undefined ? null : decodeURIComponent(requestId);
}
