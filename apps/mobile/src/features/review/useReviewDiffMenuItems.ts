// apps/mobile/src/features/review/useReviewDiffMenuItems.ts
// the menu items that pick which diff the review shows
import { useGT } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { useHideTestFilesPreference } from "../pull-requests/usePullRequestFileFilter";
import { buildReviewSectionMenu } from "./review-section-menu";
import type { ReviewSectionItem } from "./reviewModel";

export function useReviewDiffMenuItems(props: {
  readonly sections: ReadonlyArray<ReviewSectionItem>;
  readonly selectedSection: ReviewSectionItem | null;
  readonly selectedRepositoryKey: string | null;
  readonly fileFilter: ReturnType<typeof useHideTestFilesPreference>;
  readonly onSelectSection: (sectionId: string) => void;
  readonly onSelectRepository: (key: string | null) => void;
}): {
  readonly sections: ReadonlyArray<AppBarMenuItem>;
  /** Null where the section holds one repository. */
  readonly repositories: ReadonlyArray<AppBarMenuItem> | null;
} {
  const gt = useGT();
  const sectionMenu = buildReviewSectionMenu(props.sections);
  const sectionAction = (section: ReviewSectionItem | null, title: string): AppBarMenuItem => ({
    id: section ? `section:${section.id}` : `unavailable:${title}`,
    title,
    ...(section?.subtitle ? { subtitle: section.subtitle } : {}),
    disabled: section === null,
    selected: section !== null && section.id === props.selectedSection?.id,
    onPress: () => {
      if (section) props.onSelectSection(section.id);
    },
  });
  return {
    sections: [
      {
        id: "sections",
        inline: true,
        items: [
          sectionAction(
            sectionMenu.branchChanges,
            gt({ context: "diff section: branch changes" })`Changes`,
          ),
          sectionAction(
            sectionMenu.workingTree,
            gt({ context: "diff section: working tree" })`Uncommitted`,
          ),
          sectionAction(sectionMenu.latestTurn, gt`Latest turn`),
        ],
      },
      {
        id: "files",
        inline: true,
        items: [
          {
            id: "hide-tests",
            title: gt`Hide test files`,
            icon: "line.3.horizontal.decrease",
            selected: props.fileFilter.hideTestFiles,
            onPress: props.fileFilter.toggle,
          },
        ],
      },
      ...(sectionMenu.turns.length > 0
        ? [
            {
              id: "turns",
              title: gt({ context: "agent turn, diff section menu" })`Turn`,
              items: sectionMenu.turns.map((section) => ({
                id: `turn:${section.id}`,
                title: section.title,
                subtitle: section.subtitle ?? undefined,
                selected: section.id === props.selectedSection?.id,
                onPress: () => props.onSelectSection(section.id),
              })),
            },
          ]
        : []),
    ],
    repositories: props.selectedSection?.repositoryGroups
      ? [
          {
            id: "repository:all",
            title: gt`All repositories`,
            selected: props.selectedRepositoryKey === null,
            onPress: () => props.onSelectRepository(null),
          },
          ...props.selectedSection.repositoryGroups.map((group) => ({
            id: `repository:${group.key}`,
            title: group.name,
            subtitle: group.relativePath || undefined,
            selected: group.key === props.selectedRepositoryKey,
            onPress: () => props.onSelectRepository(group.key),
          })),
        ]
      : null,
  };
}
