// apps/mobile/src/features/settings/components/DefaultModelRows.tsx
// model and effort for new threads on one host or project
import { useGT } from "gt-react-native";
import type { MenuAction } from "@react-native-menu/menu";
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import { isReasoningControl } from "@t3tools/client-runtime/model-traits";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import type { ModelSelection } from "@t3tools/contracts";
import { useEnvironmentServerConfig } from "../../../state/entities";
import { ProviderIcon } from "../../../components/ProviderIcon";
import { buildModelOptions, groupByProvider } from "../../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../../lib/providerOptions";
import type { ScopedMobileSettingsTarget } from "../settings-scoped-server";
import { SettingsSelectRow } from "./SettingsSelectRow";

export function DefaultModelRows({
  target,
  disabled,
  onChange,
}: {
  readonly target: ScopedMobileSettingsTarget;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const selected = target.settings.defaultModelSelection;
  const config = useEnvironmentServerConfig(target.environment.environmentId);
  const models = buildModelOptions(config, selected, undefined, target.projectId);
  const current = models.find(
    ({ selection }) =>
      selection.instanceId === selected?.instanceId && selection.model === selected.model,
  );
  const groups = groupByProvider(
    models.filter(
      (model) =>
        !model.isUnavailable &&
        !model.isHidden &&
        !model.providerUpdateRequired?.updateRequiredModels?.some(
          (gated) => gated.slug === model.slug,
        ),
    ),
  );
  const primary: MenuAction[] = [];
  const more: MenuAction[] = [];
  for (const group of groups) {
    const entries =
      getProviderClient(group.models[0]?.providerDriver)?.featured === false ? more : primary;
    entries.push({
      id: group.providerKey,
      title: group.providerLabel,
      subactions: group.models.map((option) => ({
        id: option.key,
        title: option.label,
        state: option === current ? "on" : "off",
      })),
    });
  }
  if (more.length > 0) primary.push({ id: "more", title: gt`More providers`, subactions: more });
  const descriptors = resolveProviderOptionDescriptors({
    capabilities: current?.capabilities,
    selections: selected?.options,
  });
  const effort = descriptors.find(
    (descriptor) => descriptor.type === "select" && isReasoningControl(descriptor),
  );
  const automatic = gt`Automatic`;
  return (
    <>
      <SettingsSelectRow
        label={gt`Default model`}
        valueIcon={
          current ? (
            <ProviderIcon
              provider={current.providerDriver}
              iconUrl={current.providerIconUrl}
              size={18}
            />
          ) : undefined
        }
        value={current?.label ?? selected?.model ?? automatic}
        actions={
          disabled
            ? []
            : [{ id: "automatic", title: automatic, state: selected ? "off" : "on" }, ...primary]
        }
        onSelect={(key) => {
          if (key === "automatic") return onChange(null);
          const option = models.find((model) => model.key === key);
          if (option && option !== current && !option.isUnavailable) onChange(option.selection);
        }}
      />
      {selected && effort?.type === "select" ? (
        <SettingsSelectRow
          borderTop
          label={gt`Effort`}
          value={getProviderOptionCurrentLabel(effort, selected, null) ?? effort.label}
          actions={
            disabled || current?.isUnavailable
              ? []
              : effort.options.map((choice) => ({
                  id: choice.id,
                  title: choice.label,
                  state: choice.id === effort.currentValue ? "on" : "off",
                }))
          }
          onSelect={(value) => {
            const options = applyProviderOptionSelection(descriptors, { id: effort.id, value });
            if (options) onChange({ ...selected, options });
          }}
        />
      ) : null}
    </>
  );
}
