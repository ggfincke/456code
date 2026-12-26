// apps/mobile/src/fincke/FanOutModelSheet.tsx
// the model picker a fan-out lineup opens to add or change one model
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { FanOutRole } from "@t3tools/contracts/fanOut";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";

import { ThreadSettingsPicksPicker } from "../features/threads/ThreadSettingsSheet";
import { groupByProvider } from "../lib/modelOptions";
import { useEnvironmentServerConfig } from "../state/entities";
import { fanOutModelOptions, fanOutModelView, sendFanOutPick } from "./fanOutModels";

export type FanOutModelSheetParams = {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly role: FanOutRole;
  /** The model to change; null adds one. */
  readonly from: ModelSelection | null;
  /** The role's other models, which cannot be picked twice. */
  readonly except: ReadonlyArray<ModelSelection>;
  /** Who gets the pick. */
  readonly pickKey: string;
};

export function FanOutModelSheet({ route }: StaticScreenProps<FanOutModelSheetParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const { environmentId, projectId, role, from, except, pickKey } = route.params;
  const config = useEnvironmentServerConfig(environmentId);
  const current = from && fanOutModelView(config, from, projectId).option;

  return (
    <ThreadSettingsPicksPicker
      environmentId={environmentId}
      projectId={projectId}
      cwd={null}
      {...(from ? { providerInstanceId: from.instanceId } : {})}
      providerGroups={groupByProvider(fanOutModelOptions(config, projectId, except))}
      picks={{
        title: from ? gt`Change model` : gt`Add a model`,
        isPicked: (option) => option.key === current?.key,
        onPress: (option) => {
          // the model it already has keeps its effort
          if (option.key === current?.key) return;
          sendFanOutPick(pickKey, { role, from, to: option.selection });
        },
      }}
      onClose={() => navigation.goBack()}
    />
  );
}
