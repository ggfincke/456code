import * as ThreadOrder from "@456code/client-runtime/state/thread-order";

import { mSource } from "gt-react-native";

export {
  applyPendingThreadOrder,
  computeThreadMoveAvailability,
  type ThreadMoveAvailability,
  createPendingThreadOrder,
  createThreadMovePlanner,
  reconcilePendingThreadOrder,
  threadDropLifecycle,
  threadOrderAfterMove,
  type OrderRow,
  type PendingThreadOrder,
  type ThreadDragSection,
  type ThreadMoveDestination,
} from "@456code/client-runtime/state/thread-order";

export function threadDragAction(
  source: ThreadOrder.ThreadDragSection,
  destination: ThreadOrder.ThreadDragSection,
  resolve = mSource,
) {
  return ThreadOrder.threadDragAction(source, destination, resolve);
}
