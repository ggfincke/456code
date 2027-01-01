// apps/mobile/src/fincke/DepthPolicyFields.tsx
// the three depth choices, shared by the depth sheet & Settings
import { depthHint, depthLabel, testingLabel, timingLabel } from "@456code/client-runtime/fan-out";
import { DepthPolicy } from "@456code/contracts/fanOut";
import { useGT, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../components/ui/AppText";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { cn } from "../lib/cn";
import { Segments } from "./Segments";

const { investigation, testing, timing } = DepthPolicy.fields;

export function DepthPolicyFields(props: {
  readonly policy: DepthPolicy;
  readonly onChange: (policy: DepthPolicy) => void;
  readonly disabled?: boolean;
  /** Settings names the group & explains it under its rows. */
  readonly title?: string;
  readonly footer?: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const { policy, disabled = false, onChange } = props;
  return (
    <SettingsSection
      {...(props.title ? { title: props.title } : {})}
      {...(props.footer ? { footer: props.footer } : {})}
    >
      <PolicyRow
        label={gt`Investigation`}
        options={investigation.literals.map((value) => ({
          value,
          label: depthLabel(value, m),
          hint: depthHint({ ...policy, investigation: value }, "investigation", m),
        }))}
        selected={policy.investigation}
        disabled={disabled}
        onSelect={(value) => onChange({ ...policy, investigation: value })}
      />
      <PolicyRow
        divided
        label={gt({ context: "noun, how much an agent tests" })`Testing`}
        options={testing.literals.map((value) => ({
          value,
          label: testingLabel(value, m),
          hint: depthHint({ ...policy, testing: value }, "testing", m),
        }))}
        selected={policy.testing}
        disabled={disabled}
        onSelect={(value) => onChange({ ...policy, testing: value })}
      />
      {policy.testing === "none" ? null : (
        <PolicyRow
          divided
          label={gt({ context: "label, when an agent runs tests" })`When`}
          options={timing.literals.map((value) => ({
            value,
            label: timingLabel(value, m),
            hint: depthHint({ ...policy, timing: value }, "timing", m),
          }))}
          selected={policy.timing}
          disabled={disabled}
          onSelect={(value) => onChange({ ...policy, timing: value })}
        />
      )}
    </SettingsSection>
  );
}

function PolicyRow<Value extends string>(props: {
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly value: Value;
    readonly label: string;
    readonly hint: string;
  }>;
  readonly selected: Value;
  readonly disabled: boolean;
  readonly onSelect: (value: Value) => void;
  readonly divided?: boolean;
}) {
  const { label, options, selected, disabled } = props;
  return (
    <View className={cn("gap-2 px-4 py-3", props.divided && "border-t border-border-subtle")}>
      <Text textRole="body" className={cn("text-foreground", disabled && "opacity-45")}>
        {label}
      </Text>
      <Segments
        accessibilityLabel={label}
        options={options}
        selected={selected}
        disabled={disabled}
        onSelect={props.onSelect}
      />
      <Text textRole="footnote" className="text-foreground-muted">
        {options.find((option) => option.value === selected)?.hint}
      </Text>
    </View>
  );
}
