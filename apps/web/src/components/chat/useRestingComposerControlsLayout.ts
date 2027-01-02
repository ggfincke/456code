// apps/web/src/components/chat/useRestingComposerControlsLayout.ts
// keep the composer layout in sync with available space and visible controls
import {
  measureRestingComposerControls,
  measureWorkControls,
} from "./restingComposerControlsMeasurement";
import { observeResize } from "~/lib/observeResize";
import {
  READABLE_MODEL_WIDTH_PX,
  resolveRestingComposerControlsLayout,
  resolveWorkControlsStep,
  type WorkControlsStep,
} from "../composerFooterLayout";
import { useLayoutEffect, useRef, useState } from "react";

export function useRestingComposerControlsLayout(
  host: HTMLDivElement | null,
  useControlsAsHost = false,
  /** The Fan-out and Depth buttons, which share the row and give up their text first. */
  workControls: HTMLElement | null = null,
) {
  const [controls, setControls] = useState<HTMLDivElement | null>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const attachControls = (element: HTMLDivElement | null) => {
    controlsRef.current = element;
    setControls(element);
  };
  const [layout, setLayout] = useState<{
    hiddenCount: number;
    iconOnlyCount?: number;
    visible: boolean;
    workStep: WorkControlsStep;
  }>({ hiddenCount: 0, visible: true, workStep: 0 });

  const measure = () => {
    const currentHost = useControlsAsHost ? controls : host;
    if (currentHost === null || !controls) return;

    const measurement = measureRestingComposerControls(controls);
    if (!measurement) return;
    const style = getComputedStyle(currentHost);
    const ownWidth =
      currentHost.clientWidth -
      (Number.parseFloat(style.paddingInlineStart) || 0) -
      (Number.parseFloat(style.paddingInlineEnd) || 0);

    const work = workControls && measureWorkControls(workControls);
    const rowWidth = ownWidth + (work?.shown ?? 0);
    const picker = controls.querySelector<HTMLElement>("[data-chat-provider-model-picker]");
    const pickerMinWidth = picker ? Number.parseFloat(getComputedStyle(picker).minWidth) || 0 : 0;
    const readableFixedWidth = Math.min(
      measurement.naturalFixedWidth,
      measurement.minimumFixedWidth + Math.max(0, READABLE_MODEL_WIDTH_PX - pickerMinWidth),
    );

    setLayout((current) => {
      const workStep = work
        ? resolveWorkControlsStep({
            controls: measurement,
            workWidths: work.widths,
            rowWidth,
            previous: current.workStep,
            fixedWidth: readableFixedWidth,
          })
        : current.workStep;
      const next = resolveRestingComposerControlsLayout({
        ...measurement,
        ...(work ? { naturalFixedWidth: readableFixedWidth } : {}),
        hostWidth: rowWidth - (work?.widths[workStep] ?? 0),
        previous: current,
      });
      return next.hiddenCount === current.hiddenCount &&
        next.iconOnlyCount === current.iconOnlyCount &&
        next.visible === current.visible &&
        workStep === current.workStep
        ? current
        : { ...next, workStep };
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- observes control resize, DOM mutations and font loading to measure which controls fit
  useLayoutEffect(() => {
    const currentHost = useControlsAsHost ? controls : host;
    if (!currentHost || !controls) return;
    let stopObserving = () => {};
    const observeControls = () => {
      stopObserving();
      stopObserving = observeResize(
        [
          currentHost,
          controls,
          ...(workControls ? [workControls] : []),
          ...controls.querySelectorAll<HTMLElement>(
            "[data-resting-block], [data-composer-control-label], [data-chat-provider-model-picker-label], [data-composer-limit-indicator], :scope > button",
          ),
        ],
        measure,
      );
      measure();
    };
    observeControls();
    const mutations = new MutationObserver(observeControls);
    for (const row of workControls ? [controls, workControls] : [controls]) {
      mutations.observe(row, { childList: true, subtree: true, characterData: true });
    }
    const fonts = controls.ownerDocument.fonts;
    fonts.addEventListener("loadingdone", measure);
    return () => {
      stopObserving();
      mutations.disconnect();
      fonts.removeEventListener("loadingdone", measure);
    };
  }, [host, controls, useControlsAsHost, workControls, measure]);

  return {
    controlsRef,
    attachControls,
    hiddenBlockCount: layout.hiddenCount,
    iconOnlyBlockCount: layout.iconOnlyCount ?? 0,
    controlsVisible: layout.visible,
    workControlsStep: layout.workStep,
  };
}
