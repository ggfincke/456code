// apps/web/src/fincke/ActivityDraftBlock.tsx
// owned copy of the activity sidebar's unsent drafts as a two-line card or a line inside a project, from components/sidebar/SidebarDraftBlock.tsx
import "./sidebarTokens.css";
import { discardComposerDraft } from "../lib/discardComposerDraft";
import type { ContextMenuSource } from "@456code/contracts/ipc";
import { contextMenuSourceOf } from "../contextMenuSource";
import { assistantCitationsToPlainText } from "@456code/shared/assistantCitations";
import { replaceComposerContextReferences } from "@456code/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@456code/shared/composerInlineTokens";
import { SquarePenIcon, XIcon } from "lucide-react";
import {
  memo,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { useShallow } from "zustand/react/shallow";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { resolveSidebarRowAccessibility } from "../components/Sidebar.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import {
  type DraftId,
  useComposerDraftStore,
  type ComposerThreadDraftState,
} from "../composerDraftStore";
import { draftTerminalLabel } from "../components/sidebar/SidebarDraftBlock";
import { draftPenClassName, draftSurfaceClassName } from "../components/sidebar/SidebarThreadRow";
import { JumpHintBadge, RelativeTimeLabel } from "./ActivityThreadRow";

const EMPTY_COMPOSER_PARTS = {
  prompt: "",
  images: [],
  persistedAttachments: [],
  files: [],
  terminalContexts: [],
  previewAnnotations: [],
  reviewComments: [],
} as const;

const SidebarDraftRow = memo(function SidebarDraftRow(props: {
  draftId: DraftId;
  composer: ComposerThreadDraftState | null;
  terminalLabel: string | null;
  createdAt: string;
  projectDisplayName: string | null;
  isActive: boolean;
  jumpLabel: string | null;
  navigationParent: string | undefined;
  nested: boolean;
  onNavigate: (draftId: DraftId) => void;
  onDiscard: (draftId: DraftId) => void;
  onContextMenu: (
    draftId: DraftId,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const { draftId, onContextMenu, onDiscard, onNavigate } = props;
  const composer = props.composer ?? EMPTY_COMPOSER_PARTS;
  const promptPreview =
    assistantCitationsToPlainText(
      composerFileLinksToPlainText(
        replaceComposerContextReferences(composer.prompt, (occurrence) => occurrence.label),
      ),
    )
      .trim()
      .split("\n", 1)[0] ?? "";
  // images mirrors persistedAttachments once rehydration finishes; before
  // that only the persisted list is populated, hence max not sum.
  const attachmentCount =
    Math.max(composer.images.length, composer.persistedAttachments.length) +
    composer.files.length +
    composer.terminalContexts.length +
    composer.previewAnnotations.length +
    composer.reviewComments.length;
  const preview =
    promptPreview.length > 0
      ? promptPreview
      : attachmentCount === 0 && props.terminalLabel !== null
        ? props.terminalLabel
        : `${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}`;
  const accessibility = resolveSidebarRowAccessibility({
    title: preview,
    statusLabel: "Unsent draft",
    projectDisplayName: props.projectDisplayName,
    isActive: props.isActive,
  });
  const handleActivate = () => onNavigate(draftId);
  const handleKeyDown = (event: ReactKeyboardEvent) => {
    // Keys targeting the nested discard button belong to the button:
    // preventDefault here would swallow Space's synthesized click and
    // navigate instead of discarding.
    if ((event.target as HTMLElement).closest("button")) return;
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      const rect = event.currentTarget.getBoundingClientRect();
      onContextMenu(draftId, { x: rect.left, y: rect.bottom }, "keyboard");
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onNavigate(draftId);
    }
  };
  const handleContextMenu = (event: ReactMouseEvent) => {
    event.preventDefault();
    onContextMenu(draftId, { x: event.clientX, y: event.clientY }, contextMenuSourceOf(event));
  };
  const handleDiscard = (event: ReactMouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    onDiscard(draftId);
  };
  const discardButton = (
    <span
      className={cn(
        "pointer-events-none absolute inset-y-0 right-0 flex items-stretch opacity-0 has-[:focus-visible]:pointer-events-auto has-[:focus-visible]:static has-[:focus-visible]:opacity-100 group-any-hover/sidebar-row:pointer-events-auto group-any-hover/sidebar-row:static group-any-hover/sidebar-row:opacity-100",
        !props.nested && "transition-opacity",
      )}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              aria-label="Discard draft"
              onClick={handleDiscard}
              className="inline-flex cursor-pointer items-center rounded-md bg-transparent px-1.5 text-xs text-muted-foreground hover:text-foreground"
            />
          }
        >
          <XIcon className="size-3.5" />
        </TooltipTrigger>
        <TooltipPopup side="top">Discard draft</TooltipPopup>
      </Tooltip>
    </span>
  );
  const rowProps = {
    role: "button",
    tabIndex: 0,
    "data-sidebar-row": `draft:${draftId}`,
    "data-sidebar-parent": props.navigationParent,
    "aria-label": accessibility.label,
    "aria-current": accessibility.current,
    "data-testid": "sidebar-draft-row",
    onClick: handleActivate,
    onContextMenu: handleContextMenu,
    onKeyDown: handleKeyDown,
  } as const;
  if (props.nested) {
    return (
      <li className="list-none">
        <div
          {...rowProps}
          className={cn(
            // same line, rail & indent as ProjectThreadRow
            "group/sidebar-row relative isolate flex h-[25px] w-full min-w-0 cursor-pointer items-center gap-2 overflow-hidden pr-2.5 pl-8.5 text-left text-xs text-sidebar-foreground outline-none select-none before:absolute before:inset-y-0 before:left-[19px] before:w-px before:bg-(--frame-border) focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring pointer-coarse:h-[44px]",
            props.isActive ? "bg-sidebar-row-selected" : "hover:bg-sidebar-row-hover",
          )}
        >
          <span className="flex h-full w-[16px] shrink-0 items-center justify-center">
            <SquarePenIcon aria-hidden className={draftPenClassName} />
          </span>
          <span className="min-w-12 flex-1 truncate" dir={textDirection(preview)}>
            {preview}
          </span>
          <span className="relative ml-auto flex h-5 shrink-0 items-center justify-end">
            <span
              aria-hidden
              className="text-2xs text-sidebar-muted-foreground group-focus-within/sidebar-row:hidden group-any-hover/sidebar-row:hidden"
            >
              Draft
            </span>
            {discardButton}
          </span>
          {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
        </div>
      </li>
    );
  }
  return (
    <li className="list-none py-0.5">
      <div
        {...rowProps}
        className={cn(
          // same surface, accent bar & 2-line layout as ActivityThreadRow's card
          "group/sidebar-row relative w-full cursor-pointer overflow-hidden rounded-md text-left text-sidebar-foreground outline-none select-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          props.isActive
            ? "bg-(--fincke-sidebar-selected-row) before:absolute before:inset-y-1.5 before:left-0 before:z-20 before:w-0.5 before:rounded-full before:bg-(--fincke-sidebar-accent) forced-colors:outline-2 forced-colors:outline-solid forced-colors:-outline-offset-2"
            : draftSurfaceClassName,
        )}
      >
        <div className="relative z-10 h-12.5 px-(--sidebar-row-content-inset) py-1.5">
          <div className="flex h-5 min-w-0 items-center gap-1.5">
            <SquarePenIcon aria-hidden className={draftPenClassName} />
            <span
              className={cn(
                "min-w-0 flex-1 truncate text-start text-(length:--fincke-sidebar-row-text) font-normal",
                props.isActive
                  ? "text-(--fincke-sidebar-selected-text)"
                  : "text-sidebar-foreground/90",
              )}
            >
              {preview}
            </span>
            <span className="relative ml-auto flex h-5 shrink-0 items-stretch justify-end text-xs">
              {discardButton}
            </span>
          </div>
          <div
            aria-hidden
            className="mt-0.5 flex h-4 min-w-0 items-center gap-1.5 text-xs text-muted-foreground/70 [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-dim)"
          >
            <span className="min-w-0 flex-1 truncate">
              {props.projectDisplayName ? (
                <>
                  <span
                    className="text-secondary-label [html[data-theme-id=fincke-ocean]_&]:text-(--fincke-muted)"
                    dir={textDirection(props.projectDisplayName)}
                  >
                    {props.projectDisplayName}
                  </span>
                  {" · "}
                </>
              ) : null}
              <span className="tabular-nums">
                <RelativeTimeLabel timestamp={props.createdAt} />
              </span>
            </span>
          </div>
        </div>
        {props.jumpLabel ? <JumpHintBadge label={props.jumpLabel} /> : null}
      </div>
    </li>
  );
});

// rows come from upstream's useSidebarDrafts, so the open draft keeps its frozen row & jump number
export const SidebarDraftBlock = memo(function SidebarDraftBlock(props: {
  draftIds: readonly DraftId[];
  routeDraftComposer: ComposerThreadDraftState | null;
  terminalLabels: ReadonlyMap<string, string>;
  jumpLabelByDraftId: ReadonlyMap<DraftId, string> | null;
  projectDisplayNameByKey: ReadonlyMap<string, string>;
  routeDraftId: string | null;
  navigationParent?: string;
  /** One indented line per draft, for the list inside a project's own folder. */
  nested?: boolean;
  onNavigateToDraft: (draftId: DraftId) => void;
  onDraftContextMenu: (
    draftId: DraftId,
    position: { x: number; y: number },
    source: ContextMenuSource,
  ) => void;
}) {
  const draftThreadsByThreadKey = useComposerDraftStore((store) => store.draftThreadsByThreadKey);
  const draftsByThreadKey = useComposerDraftStore(
    useShallow((store) =>
      Object.fromEntries(
        props.draftIds.map((draftId) => [draftId, store.draftsByThreadKey[draftId]] as const),
      ),
    ),
  );
  const drafts = props.draftIds.flatMap((draftId) => {
    const session = draftThreadsByThreadKey[draftId];
    const composer =
      (draftId === props.routeDraftId ? props.routeDraftComposer : null) ??
      draftsByThreadKey[draftId] ??
      null;
    return session ? [{ draftId, session, composer }] : [];
  });
  if (drafts.length === 0) {
    return null;
  }
  return (
    <>
      {drafts.map(({ composer, draftId, session }) => {
        const projectKey = `${session.environmentId}:${session.projectId}`;
        return (
          <SidebarDraftRow
            key={draftId}
            draftId={draftId}
            composer={composer}
            terminalLabel={draftTerminalLabel(session, props.terminalLabels)}
            createdAt={session.createdAt}
            projectDisplayName={props.projectDisplayNameByKey.get(projectKey) ?? null}
            isActive={draftId === props.routeDraftId}
            jumpLabel={props.jumpLabelByDraftId?.get(draftId) ?? null}
            navigationParent={props.navigationParent}
            nested={props.nested ?? false}
            onNavigate={props.onNavigateToDraft}
            onDiscard={discardComposerDraft}
            onContextMenu={props.onDraftContextMenu}
          />
        );
      })}
      {props.nested ? null : (
        <li
          aria-hidden
          data-testid="sidebar-draft-divider"
          className="mx-2.5 my-1.5 h-px list-none bg-sidebar-border/60"
        />
      )}
    </>
  );
});
