// apps/web/src/components/diffs/DiffFileTree.tsx
// navigate changed files and synchronize reveals with the diff viewer

import type { GitStatusEntry } from "@pierre/trees";
import { FileTree, useFileTree, useFileTreeSearch } from "@pierre/trees/react";
import { T, useGT } from "gt-react";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useTheme } from "~/hooks/useTheme";
import { isHTMLElementOfAnyWindow } from "~/lib/ownerWindow";
import { cn } from "~/lib/utils";
import {
  PIERRE_TREE_UNSAFE_CSS,
  pierreTreeStyle,
  titleClippedPierreTreeRow,
} from "~/pierre-tree-theme";

import {
  areAllDirectoriesExpanded,
  setAllDirectoriesExpanded,
  subscribeOncePerTask,
} from "../files/fileTreeExpansion";
import { Button } from "../ui/button";
import { InputGroup, InputGroupInput } from "../ui/input-group";
import {
  adjacentDiffFile,
  buildDiffFileTreeUpdates,
  compareDiffFileTreeEntries,
  diffFileTreeModel,
  diffFileTreePositions,
  type DiffFileTreeEntry,
} from "./diffFileTree.logic";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

export type { DiffFileTreeEntry } from "./diffFileTree.logic";

// Session-only: a remounted tree with the same expansionKey collapses the folders it left collapsed,
// including folders from later diff pages once they load again.
const collapsedDirectoriesByExpansionKey = new Map<string, ReadonlyArray<string>>();

interface DiffFileTreeProps {
  readonly entries: ReadonlyArray<DiffFileTreeEntry>;
  readonly expansionKey?: string | undefined;
  readonly onSelectFile: (path: string) => void;
  readonly selectedPath?: string | null;
  readonly revealRequestId?: number;
  readonly searchable?: boolean;
  readonly ariaLabel: string;
  readonly headerAccessory?: ReactNode;
  readonly footer?: ReactNode;
  readonly className?: string;
}

export function DiffFileTree({
  entries,
  expansionKey,
  onSelectFile,
  selectedPath = null,
  revealRequestId = 0,
  searchable = false,
  ariaLabel,
  headerAccessory,
  footer,
  className,
}: DiffFileTreeProps) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const paths = entries.map((entry) => entry.path);
  const presented = diffFileTreeModel(paths);
  const modelPaths = presented.paths;
  const icons = presented.icons;
  const directoryPaths = presented.directoryPaths;
  const positions = diffFileTreePositions(modelPaths);
  const [ordering] = useState(() => {
    let currentPositions: ReadonlyMap<string, number> = new Map();
    return {
      sort: compareDiffFileTreeEntries(() => currentPositions),
      update: (nextPositions: ReadonlyMap<string, number>) => {
        currentPositions = nextPositions;
      },
    };
  });
  const gitStatus: ReadonlyArray<GitStatusEntry> = entries.map((entry) => ({
    path: presented.modelPath(entry.path),
    status: entry.status,
  }));
  const syncingSelectionRef = useRef(false);
  const [query, setQuery] = useState("");
  const searchInput = useRef<HTMLInputElement>(null);
  const refreshingSearch = useRef(false);
  const handledRevealRef = useRef<{
    path: string;
    revealRequestId: number;
    filtered: boolean;
  } | null>(null);
  const mountedPresentationRef = useRef<ReturnType<typeof diffFileTreeModel> | null>(null);

  // The tree model keeps the first selection handler it was given.
  const handleSelectionChange = useStableCallback((selectedPaths: ReadonlyArray<string>) => {
    if (syncingSelectionRef.current) return;
    const modelPath = selectedPaths.at(-1);
    if (modelPath && modelPaths.includes(modelPath)) {
      onSelectFile(presented.selectionPath(modelPath));
    }
  });

  const { model } = useFileTree({
    density: "compact",
    flattenEmptyDirectories: true,
    initialExpansion: "open",
    icons,
    onSelectionChange: handleSelectionChange,
    paths: [],
    search: false,
    fileTreeSearchMode: "hide-non-matches",
    onSearchChange: (value) => {
      if (value === null && !refreshingSearch.current) setQuery("");
    },
    sort: ordering.sort,
    unsafeCSS: PIERRE_TREE_UNSAFE_CSS,
  });
  const search = useFileTreeSearch(model);
  const matches = search.value ? new Set(search.matchingPaths) : null;
  const matchingPaths = matches ? modelPaths.filter((path) => matches.has(path)) : modelPaths;
  const selectedModelPath = selectedPath === null ? null : presented.modelPath(selectedPath);
  const selectedIndex = selectedModelPath === null ? -1 : matchingPaths.indexOf(selectedModelPath);
  const navigate = (direction: 1 | -1) => {
    const path = adjacentDiffFile(matchingPaths, selectedModelPath, direction);
    if (path !== undefined) onSelectFile(presented.selectionPath(path));
  };
  // The folders shown under expansionKey that already have their saved state applied.
  const appliedDirectories = useRef<{ key: string; paths: ReadonlySet<string> } | null>(null);
  const rememberCollapsedDirectories = useStableCallback(() => {
    const applied = appliedDirectories.current;
    if (expansionKey === undefined || applied?.key !== expansionKey || model.isSearchOpen()) return;
    // Folders not loaded right now keep their saved state.
    const collapsed = new Set(collapsedDirectoriesByExpansionKey.get(expansionKey));
    for (const path of applied.paths) {
      const directory = model.getItem(path);
      if (directory === null || !("isExpanded" in directory)) continue;
      if (directory.isExpanded()) collapsed.delete(path);
      else collapsed.add(path);
    }
    collapsedDirectoriesByExpansionKey.set(expansionKey, [...collapsed]);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- records folder collapses from the imperative Pierre file tree model
  useEffect(
    () => subscribeOncePerTask(model, rememberCollapsedDirectories),
    [model, rememberCollapsedDirectories],
  );
  const allDirectoriesExpanded = useSyncExternalStore(
    (listener) => subscribeOncePerTask(model, listener),
    () => areAllDirectoriesExpanded(model, directoryPaths),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes the icon set into the imperative Pierre file tree model
  useEffect(() => {
    model.setIcons(icons);
  }, [icons, model]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies path updates, ordering and git status to the imperative Pierre file tree model
  useEffect(() => {
    ordering.update(positions);
    const mounted = mountedPresentationRef.current;
    const extendsPrevious =
      mounted !== null && mounted.paths.every((path, index) => modelPaths[index] === path);
    if (extendsPrevious && mounted.paths.length === modelPaths.length) {
      model.setGitStatus(gitStatus);
      return;
    }
    // pierre retains old search matches on reset, including files removed by a refresh
    const activeSearch = model.isSearchOpen() ? model.getSearchValue() : null;
    if (activeSearch !== null) {
      refreshingSearch.current = true;
      model.closeSearch();
    }
    mountedPresentationRef.current = presented;
    if (mounted === null) {
      model.resetPaths(modelPaths);
    } else if (extendsPrevious) {
      const updates = buildDiffFileTreeUpdates(mounted.paths, modelPaths);
      if (updates.length > 0) model.batch(updates);
    } else {
      // A reset can turn a file path into a directory. Carry selection and focus
      // through real paths so paging keeps the same file without revealing it again.
      const focusedPath = model.getFocusedPath();
      const nextFocusedPath =
        focusedPath === null ? null : presented.modelPath(mounted.selectionPath(focusedPath));
      const selectedPaths = model
        .getSelectedPaths()
        .map((path) => presented.modelPath(mounted.selectionPath(path)))
        .filter((path) => path.endsWith("/") || modelPaths.includes(path));
      const collapsedDirectories = directoryPaths.filter((path) => {
        const directory = model.getItem(path);
        return directory !== null && "isExpanded" in directory && !directory.isExpanded();
      });
      syncingSelectionRef.current = true;
      model.resetPaths(modelPaths);
      for (const path of model.getSelectedPaths()) model.getItem(path)?.deselect();
      for (const path of selectedPaths) model.getItem(path)?.select();
      queueMicrotask(() => {
        syncingSelectionRef.current = false;
      });
      for (const path of collapsedDirectories) {
        const directory = model.getItem(path);
        if (directory !== null && "collapse" in directory) directory.collapse();
      }
      if (
        nextFocusedPath !== null &&
        (modelPaths.includes(nextFocusedPath) || directoryPaths.includes(nextFocusedPath))
      ) {
        model.focusPath(nextFocusedPath);
      }
    }
    if (expansionKey !== undefined) {
      const applied = appliedDirectories.current;
      const shown = applied?.key === expansionKey ? applied.paths : new Set<string>();
      const collapsed = collapsedDirectoriesByExpansionKey.get(expansionKey) ?? [];
      for (const path of directoryPaths) {
        if (shown.has(path)) continue;
        const directory = model.getItem(path);
        if (directory === null || !("expand" in directory)) continue;
        if (collapsed.includes(path)) directory.collapse();
        else directory.expand();
      }
      appliedDirectories.current = { key: expansionKey, paths: new Set(directoryPaths) };
    }
    model.setGitStatus(gitStatus);
    if (activeSearch !== null) {
      model.setSearch(activeSearch);
      refreshingSearch.current = false;
    }
  }, [directoryPaths, expansionKey, gitStatus, model, modelPaths, ordering, positions, presented]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- expands ancestors, selects and scrolls to the requested file in the Pierre tree model
  useEffect(() => {
    if (selectedPath === null) {
      handledRevealRef.current = null;
      return;
    }
    const modelPath = presented.modelPath(selectedPath);
    const item = model.getItem(modelPath);
    if (item === null || item.isDirectory()) {
      handledRevealRef.current = null;
      return;
    }
    const handled = handledRevealRef.current;
    // closing search restores the old folds, which can hide the selected result
    if (
      handled?.path === selectedPath &&
      handled.revealRequestId === revealRequestId &&
      (!handled.filtered || search.isOpen)
    ) {
      return;
    }
    syncingSelectionRef.current = true;
    if (model.isSearchOpen() && !model.getSearchMatchingPaths().includes(modelPath)) {
      model.closeSearch();
    }
    handledRevealRef.current = {
      path: selectedPath,
      revealRequestId,
      filtered: model.isSearchOpen(),
    };
    for (const path of model.getSelectedPaths()) {
      if (path !== modelPath) model.getItem(path)?.deselect();
    }
    let ancestor = "";
    for (const segment of modelPath.split("/").slice(0, -1)) {
      ancestor += `${segment}/`;
      const directory = model.getItem(ancestor);
      if (directory !== null && "expand" in directory) directory.expand();
    }
    item.select();
    model.scrollToPath(modelPath, { offset: "nearest" });
    queueMicrotask(() => {
      syncingSelectionRef.current = false;
    });
  }, [model, presented, revealRequestId, search.isOpen, selectedPath]);

  return (
    <div
      className={cn("flex min-h-0 min-w-0 flex-1 flex-col bg-background", className)}
      onKeyDownCapture={(event) => {
        if (!searchable || event.nativeEvent.isComposing || event.altKey || event.shiftKey) return;
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
          event.preventDefault();
          event.stopPropagation();
          searchInput.current?.focus();
          searchInput.current?.select();
        }
      }}
    >
      <div
        className="flex h-10 min-h-10 shrink-0 items-center gap-1 border-b border-border/60 bg-background px-2 text-xs text-muted-foreground in-data-[preview-panel-mode=inline]:mb-3 in-data-[preview-panel-mode=inline]:h-7 in-data-[preview-panel-mode=inline]:min-h-7 in-data-[preview-panel-mode=inline]:border-b-transparent"
        data-surface-subheader
      >
        {searchable ? (
          <InputGroup variant="ghost" className="h-7 min-w-0 flex-1">
            <InputGroupInput
              ref={searchInput}
              dir="ltr"
              role="searchbox"
              size="sm"
              spellCheck={false}
              aria-label={gt`Search changed files`}
              aria-keyshortcuts="Control+f Meta+f"
              placeholder={gt`Search files`}
              value={query}
              onChange={(event) => {
                const value = event.target.value;
                if (value.trim()) search.setValue(value);
                else search.close();
                setQuery(value);
              }}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === "Escape" && query) {
                  search.close();
                  setQuery("");
                } else if (event.key === "ArrowDown" || event.key === "Enter") {
                  navigate(event.shiftKey ? -1 : 1);
                } else if (event.key === "ArrowUp") {
                  navigate(-1);
                } else return;
                event.preventDefault();
                event.stopPropagation();
              }}
            />
            {query && (
              <Button
                size="icon-micro"
                variant="ghost"
                aria-label={gt`Clear file search`}
                onClick={() => {
                  search.close();
                  setQuery("");
                  searchInput.current?.focus();
                }}
              >
                <XIcon />
              </Button>
            )}
          </InputGroup>
        ) : (
          <>
            <span className="px-1 font-medium text-foreground">
              <T>Files</T>
            </span>
            <span className="ml-auto tabular-nums">{entries.length}</span>
          </>
        )}
        {headerAccessory}
        {directoryPaths.length > 0 && !search.isOpen ? (
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={
                  allDirectoriesExpanded ? gt`Collapse all folders` : gt`Expand all folders`
                }
                onClick={() =>
                  setAllDirectoriesExpanded(model, directoryPaths, !allDirectoriesExpanded)
                }
              />
            }
            label={allDirectoriesExpanded ? gt`Collapse all folders` : gt`Expand all folders`}
          >
            {allDirectoriesExpanded ? (
              <ChevronsDownUpIcon className="size-3.5" />
            ) : (
              <ChevronsUpDownIcon className="size-3.5" />
            )}
          </SharedTooltipTrigger>
        ) : null}
      </div>
      {searchable && (
        <div className="flex shrink-0 items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
          <span className="me-auto truncate px-1 tabular-nums" role="status">
            {selectedIndex < 0
              ? gt`Files (${{ count: matchingPaths.length }})`
              : gt`${{ current: selectedIndex + 1 }} of ${{ count: matchingPaths.length }}`}
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Previous changed file`}
            disabled={matchingPaths.length === 0}
            onClick={() => navigate(-1)}
          >
            <ChevronUpIcon />
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={gt`Next changed file`}
            disabled={matchingPaths.length === 0}
            onClick={() => navigate(1)}
          >
            <ChevronDownIcon />
          </Button>
        </div>
      )}
      {search.value && matchingPaths.length === 0 && (
        <p role="status" className="px-3 py-2 text-xs text-muted-foreground">
          <T>No matching files.</T>
        </p>
      )}
      <FileTree
        model={model}
        aria-label={ariaLabel}
        onKeyDownCapture={(event) => {
          if (!searchable || event.key !== "Enter" || event.nativeEvent.isComposing) return;
          const path = model.getFocusedPath();
          if (path && path === selectedModelPath && model.getSelectedPaths().length === 1) {
            event.preventDefault();
            event.stopPropagation();
            onSelectFile(presented.selectionPath(path));
          }
        }}
        onClickCapture={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
          ) {
            return;
          }
          // Pierre emits no change for its sole selected row; read before the click to avoid double reveals.
          const selected = model.getSelectedPaths();
          const path = selected.length === 1 ? selected[0] : undefined;
          if (!path || !modelPaths.includes(path)) return;
          const clickedSelectedRow = event.nativeEvent
            .composedPath()
            .some(
              (node) =>
                isHTMLElementOfAnyWindow(node) && node.getAttribute("data-item-path") === path,
            );
          if (clickedSelectedRow) onSelectFile(presented.selectionPath(path));
        }}
        className={cn(
          "min-h-0 flex-1 overflow-hidden",
          search.value && matchingPaths.length === 0 && "hidden",
        )}
        style={
          searchable
            ? {
                ...pierreTreeStyle(resolvedTheme),
                ["--trees-level-gap-override" as string]: "5px",
              }
            : pierreTreeStyle(resolvedTheme)
        }
        onPointerOver={titleClippedPierreTreeRow}
      />
      {footer}
    </div>
  );
}
