// apps/web/src/components/chat/FavoriteModelList.tsx
// the Favorites tab's rows, dragged into the order that sets their shortcuts
import { closestCenter, DndContext, PointerSensor, useSensor, useSensors } from "@dnd-kit/core";
import { restrictToFirstScrollableAncestor, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { PointerEvent, ReactNode } from "react";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";

/** Ignores touch, where a swipe scrolls the list and a slow tap must still pick a model. */
class MousePointerSensor extends PointerSensor {
  static override activators: typeof PointerSensor.activators = [
    {
      eventName: "onPointerDown",
      handler: ({ nativeEvent }) =>
        nativeEvent.isPrimary && nativeEvent.button === 0 && nativeEvent.pointerType !== "touch",
    },
  ];
}

/** Not virtualized: a LegendList row clips its content, so a dragged one could not leave its slot. */
export function FavoriteModelList({
  itemKeys,
  renderItem,
  onReorder,
  onScrollEdgesChange,
  className,
}: {
  itemKeys: ReadonlyArray<string>;
  renderItem: (props: { item: string; index: number }) => ReactNode;
  onReorder: (movedKey: string, targetKey: string) => void;
  onScrollEdgesChange: (edges: { atStart: boolean; atEnd: boolean }) => void;
  className: string;
}) {
  const sensors = useSensors(
    useSensor(MousePointerSensor, { activationConstraint: { distance: 4 } }),
  );
  const reportScrollEdges = (list: HTMLElement) =>
    onScrollEdgesChange({
      atStart: list.scrollTop <= 1,
      atEnd: list.scrollTop + list.clientHeight >= list.scrollHeight - 1,
    });

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToVerticalAxis, restrictToFirstScrollableAncestor]}
      onDragEnd={({ active, over }) => {
        if (over !== null && over.id !== active.id) onReorder(String(active.id), String(over.id));
      }}
    >
      <SortableContext items={[...itemKeys]} strategy={verticalListSortingStrategy}>
        <div
          ref={(list) => {
            if (!list) return;
            return observeResize([list, list.firstElementChild!], () => reportScrollEdges(list));
          }}
          onScroll={(event) => reportScrollEdges(event.currentTarget)}
          className={cn("overflow-y-auto", className)}
        >
          <div className="flex flex-col gap-0.5 pr-px pl-2">
            {itemKeys.map((itemKey, index) => (
              <SortableModelRow key={itemKey} itemKey={itemKey} index={index}>
                {renderItem({ item: itemKey, index })}
              </SortableModelRow>
            ))}
          </div>
        </div>
      </SortableContext>
    </DndContext>
  );
}

function SortableModelRow({
  itemKey,
  index,
  children,
}: {
  itemKey: string;
  index: number;
  children: ReactNode;
}) {
  const { listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: itemKey });
  // A row's own controls, and popups they portal elsewhere, keep their presses.
  const startDrag = (event: PointerEvent<HTMLElement>) => {
    const target = event.target as Element;
    if (!event.currentTarget.contains(target) || target.closest("[data-model-row-control]")) return;
    listeners?.onPointerDown?.(event);
  };

  return (
    <div
      ref={setNodeRef}
      data-favorite-model-index={index}
      // The row cancels pointerdown to keep focus in search, and dnd-kit skips canceled events.
      onPointerDownCapture={startDrag}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        isDragging && "relative z-10 rounded-sm bg-popover shadow-md **:cursor-grabbing!",
      )}
    >
      {children}
    </div>
  );
}
