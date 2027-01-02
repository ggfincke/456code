// apps/web/src/fincke/FanOutLineupPopup.tsx
// the lineup card that the composer's fan-out control & chip open
import type { EnvironmentId, ProjectId } from "@456code/contracts/baseSchemas";
import type { FanOutLineup } from "@456code/contracts/fanOut";
import { sameFanOutModel, withFanOutModelSet } from "@456code/shared/fanOut";
import { T, useGT } from "gt-react";
import { type ComponentProps, useId } from "react";

import { ComposerHandleContext } from "../composerHandleContext";
import { Switch } from "../components/ui/switch";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { ComposerPanelPopup, ComposerPanelRow } from "./ComposerPanel";
import { useFanOutLineupCatalog } from "./fanOutLineupCatalog";
import { FanOutLineupFields } from "./FanOutLineupFields";
import { FanOutRecentMenu } from "./FanOutRecentMenu";
import { useFanOutModels, useFanOutSharing, useFanOutWeights, useWorkDepth } from "./fanOutState";

interface LineupEdit {
  lineup: FanOutLineup;
  onChange: (lineup: FanOutLineup) => void;
  environmentId: EnvironmentId;
  projectId: ProjectId | null;
}

export interface FanOutDraftSwitch {
  armed: boolean;
  blockedReason: string | null;
  onArmedChange: (armed: boolean) => void;
}

export function FanOutLineupPopup({
  lineup,
  onChange,
  environmentId,
  projectId,
  armed = false,
  blockedReason,
  onArmedChange,
  ...popup
}: Omit<
  ComponentProps<typeof ComposerPanelPopup>,
  "title" | "children" | "onChange" | "headerEnd"
> &
  LineupEdit & {
    blockedReason: string | null;
    armed?: boolean;
    onArmedChange?: (armed: boolean) => void;
  }) {
  const gt = useGT();
  const switchId = useId();
  const reasonId = useId();
  const edit = { lineup, onChange, environmentId, projectId };
  // the parts read models & settings themselves, so a closed card costs the composer nothing
  return (
    <ComposerPanelPopup
      {...popup}
      aria-label={gt`Fan-out lineup`}
      title={<T>Fan-out lineup</T>}
      headerEnd={<RecentLineups {...edit} />}
    >
      {onArmedChange !== undefined ? (
        <ComposerPanelRow
          title={
            <label htmlFor={switchId}>
              <T>Use Fan-out for this draft</T>
            </label>
          }
          description={blockedReason ? <span id={reasonId}>{blockedReason}</span> : null}
          control={
            <Switch
              id={switchId}
              checked={armed}
              disabled={blockedReason !== null}
              aria-describedby={blockedReason ? reasonId : undefined}
              onCheckedChange={onArmedChange}
            />
          }
        />
      ) : blockedReason !== null ? (
        <div className="px-3 py-2.5 text-xs text-muted-foreground">{blockedReason}</div>
      ) : null}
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
  const canWeight = useFanOutWeights(environmentId);
  const crossCheckModes = useWorkDepth(environmentId);
  const savedWorkers = useEnvironmentSettings(environmentId).fanOutLineup.workers;
  return (
    <FanOutLineupFields
      lineup={lineup}
      onChange={onChange}
      environmentId={environmentId}
      projectId={projectId}
      sharing={sharing}
      canWeight={canWeight}
      crossCheckModes={crossCheckModes}
      // saved models are removed in Settings; one added here has no other way out.
      canRemoveWorker={(selection) =>
        !savedWorkers.some((saved) => sameFanOutModel(saved, selection))
      }
    />
  );
}
