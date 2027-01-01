// apps/mobile/src/fincke/ProjectDiffStat.tsx
// uncommitted lines in a project's own folder, for its header in the projects view

import type { EnvironmentPresentation } from "@456code/client-runtime/connection";
import { formatDiffCount } from "@456code/client-runtime/diff-count";
import { repositorySectionSummary } from "@456code/client-runtime/state/thread-repositories";
import { useAtomValue } from "@effect/atom-react";
import { useViewabilityAmount } from "@legendapp/list/react-native";
import * as Equal from "effect/Equal";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { createContext, use, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { useAppForeground } from "../lib/appState";
import { environmentPresentations } from "../state/presentation";
import { vcsEnvironment } from "../state/vcs";
import type { ProjectDiffFolder } from "./project-sidebar";

export interface ProjectChanges {
  readonly files: number;
  readonly insertions: number;
  readonly deletions: number;
}

/** False while the list is mounted behind another screen, so its headers stop reading. */
export const ProjectDiffReadsContext = createContext(true);

/** The list computes each row's visible height only when it has a config, so keep one constant. */
export const PROJECT_LIST_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };

const NO_CHANGES_ATOM = Atom.make<ProjectChanges | null>(null);
const NO_PRESENTATION_ATOM = Atom.make<EnvironmentPresentation | null>(null);

// only the totals, so a new file list or branch doesn't re-render the header.
// a failed read keeps its last value, so anything but a success counts as unknown
const folderChangesAtom = Atom.family((status: ReturnType<typeof vcsEnvironment.status>) =>
  Atom.map(status, (result): ProjectChanges | null => {
    const summary = AsyncResult.isSuccess(result) ? repositorySectionSummary(result.value) : null;
    if (!summary?.isRepository || summary.changedFiles === 0) return null;
    const { changedFiles: files, insertions, deletions } = summary;
    return { files, insertions, deletions };
  }).pipe(Atom.withEquality(Equal.equals)),
);

// servers from before includeRemote ignore it & poll the remote per folder. it has no flag of its
// own; storageCleanupRun came 3 days later, so its senders all know it. web checks the same one
const servesLocalStatus = (presentation: EnvironmentPresentation | null) =>
  presentation?.connection.phase === "connected" &&
  presentation.serverConfig?.environment.capabilities.storageCleanupRun === true;

/**
 * The folder's uncommitted changes, read only while its header is on screen: the list mounts rows
 * far past the edge. Call it from the header's list row.
 */
export function useProjectChanges(folder: ProjectDiffFolder | null): ProjectChanges | null {
  const [onScreen, setOnScreen] = useState(false);
  useViewabilityAmount((token) => setOnScreen(token.sizeVisible > 0));
  const listShown = use(ProjectDiffReadsContext);
  const foreground = useAppForeground();
  const hostServes = useAtomValue(
    folder === null
      ? NO_PRESENTATION_ATOM
      : environmentPresentations.presentationAtom(folder.environmentId),
    servesLocalStatus,
  );
  return useAtomValue(
    folder !== null && hostServes && onScreen && listShown && foreground
      ? folderChangesAtom(
          vcsEnvironment.status({
            environmentId: folder.environmentId,
            input: { cwd: folder.cwd, includeRemote: false },
          }),
        )
      : NO_CHANGES_ATOM,
  );
}

const filesLabel = (files: number) => `${formatDiffCount(files)} ${files === 1 ? "file" : "files"}`;

/** What VoiceOver says; the header is one button, so it reads this in its own label. */
export function projectChangesSpeech({ files, insertions, deletions }: ProjectChanges): string {
  if (insertions === 0 && deletions === 0) return `${filesLabel(files)} changed, not committed`;
  const added = `${formatDiffCount(insertions)} ${insertions === 1 ? "line" : "lines"} added`;
  return `${added}, ${formatDiffCount(deletions)} removed, not committed`;
}

export function ProjectDiffStat({ changes }: { readonly changes: ProjectChanges }) {
  const { monoFontFamily } = useAppearancePreferences();
  const { files, insertions, deletions } = changes;
  const style = { fontFamily: monoFontFamily };
  if (insertions === 0 && deletions === 0) {
    return (
      <Text className="text-2xs text-drawer-foreground-muted" maxFontSizeMultiplier={1.6}>
        {filesLabel(files)}
      </Text>
    );
  }
  return (
    <View className="shrink-0 flex-row gap-1.5">
      <Text
        className="text-2xs text-adaptive-emerald-700-300"
        maxFontSizeMultiplier={1.6}
        style={style}
      >
        +{formatDiffCount(insertions)}
      </Text>
      <Text
        className="text-2xs text-adaptive-red-700-300"
        maxFontSizeMultiplier={1.6}
        style={style}
      >
        -{formatDiffCount(deletions)}
      </Text>
    </View>
  );
}
