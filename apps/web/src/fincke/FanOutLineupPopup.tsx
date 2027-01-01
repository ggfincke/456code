// apps/web/src/fincke/FanOutLineupPopup.tsx
// the lineup card that the composer's fan-out control & chip open
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import { sameFanOutModel, withFanOutModelSet } from "@456code/shared/fanOut";
import { T, useGT } from "gt-react";
import type { ComponentProps, ReactNode } from "react";

import { ComposerHandleContext } from "../composerHandleContext";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { ComposerPanelPopup } from "./ComposerPanel";
import { useFanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutLineupFields } from "./FanOutLineupFields";
import { FanOutRecentMenu } from "./FanOutRecentMenu";
import { useFanOutModels, useFanOutSharing, useWorkDepth } from "./fanOutState";

interface LineupEdit {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
}

export function FanOutLineupPopup({
  lineup,
  onChange,
  environmentId,
  projectId,
  headerEnd,
  ...popup
}: Omit<ComponentProps<typeof ComposerPanelPopup>, "title" | "children" | "onChange"> &
  LineupEdit & { headerEnd?: ReactNode }) {
  const gt = useGT();
  const edit = { lineup, onChange, environmentId, projectId };
  // the parts read models & settings themselves, so a closed card costs the composer nothing
  return (
    <ComposerPanelPopup
      {...popup}
      aria-label={gt`Fan-out lineup`}
      title={<T>Fan-out lineup</T>}
      headerEnd={
        <div className="flex items-center gap-2">
          <RecentLineups {...edit} />
          {headerEnd}
        </div>
      }
    >
      {/* without a composer handle, closing a nested picker returns focus to its trigger */}
      <ComposerHandleContext value={null}>
        <LineupFields {...edit} />
      </ComposerHandleContext>
    </ComposerPanelPopup>
  );
}

function RecentLineups({ lineup, onChange, environmentId, projectId }: LineupEdit) {
  const catalog = useFanOutLineupCatalog(environmentId, projectId);
  const recent = useFanOutModels(environmentId, true)?.recent ?? [];
  if (recent.length === 0) return null;
  return (
    <FanOutRecentMenu
      recent={recent}
      catalog={catalog}
      onPick={(set) => onChange(withFanOutModelSet(lineup, set))}
    />
  );
}

function LineupFields({ lineup, onChange, environmentId, projectId }: LineupEdit) {
  const sharing = useFanOutSharing(environmentId);
  const crossCheckModes = useWorkDepth(environmentId);
  const savedWorkers = useEnvironmentSettings(environmentId).fanOutLineup.workers;
  return (
    <FanOutLineupFields
      lineup={lineup}
      onChange={onChange}
      environmentId={environmentId}
      projectId={projectId}
      sharing={sharing}
      crossCheckModes={crossCheckModes}
      // saved models are removed in Settings; one added here has no other way out.
      canRemoveWorker={(selection) =>
        !savedWorkers.some((saved) => sameFanOutModel(saved, selection))
      }
    />
  );
}
