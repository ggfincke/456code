// apps/mobile/src/features/issues/IssueEditScreen.tsx
// edit a tracker field without losing local changes when the sheet closes
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { issueEnvironment, refreshIssueLists, useIssueEditDraft } from "../../state/issues";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { PullRequestSheetContent } from "../pull-requests/PullRequestSheetContent";
import { issueTarget, type IssueParams } from "./issueParams";
import { issueCommandError, useIssueAccess } from "./issuePresentation";

type IssueEditParams = IssueParams & { readonly field: "title" | "body" };

export function IssueEditScreen({ route }: StaticScreenProps<IssueEditParams>) {
  const m = useMessages();
  const params = route.params;
  const gt = useGT();
  const navigation = useNavigation();
  const target = issueTarget(params);
  const detailQuery = useEnvironmentQuery(issueEnvironment.detail(target));
  const detail = detailQuery.data;
  const access = useIssueAccess(params, detail);
  const update = useAtomCommand(issueEnvironment.update, { reportFailure: false });
  const isTitle = params.field === "title";
  const original = detail ? (isTitle ? detail.title : detail.body) : null;
  const { draft, change, discard, beginSave } = useIssueEditDraft(
    target.environmentId,
    target.input,
    params.field,
  );
  const value = draft?.text ?? original ?? "";
  const busy = draft?.saving === true;
  const [error, setError] = useState<string | null>(null);
  const allowed = access?.edit === true;
  const unchanged = !draft || value === original;
  const changedOnHost =
    draft !== undefined && original !== null && !unchanged && draft.original !== original;
  const invalid = isTitle && value.trim().length === 0;
  const save = async () => {
    if (
      !allowed ||
      unchanged ||
      invalid ||
      original === null ||
      detailQuery.isPending ||
      detailQuery.error
    )
      return;
    const finish = beginSave();
    if (!finish) return;
    setError(null);
    const failure = issueCommandError(
      await update({
        ...target,
        input: { ...target.input, ...(isTitle ? { title: value.trim() } : { body: value }) },
      }),
      m,
    );
    finish(failure === null);
    if (failure !== null) {
      setError(failure);
      return;
    }
    refreshIssueLists(target.environmentId, detail?.url);
    if (navigation.isFocused()) navigation.goBack();
  };
  return (
    <PullRequestSheetContent
      busy={busy}
      title={isTitle ? gt`Edit title` : gt`Edit description`}
      subtitle={`${detail?.displayKey ?? params.issueKey} · ${params.scope}`}
      footer={
        <Button
          fullWidth
          tone="contrast"
          label={busy ? gt`Saving…` : changedOnHost ? gt`Replace latest version` : gt`Save`}
          loading={busy}
          disabled={
            !allowed ||
            unchanged ||
            invalid ||
            original === null ||
            detailQuery.isPending ||
            detailQuery.error !== null
          }
          onPress={() => void save()}
        />
      }
    >
      <TextInput
        multiline={!isTitle}
        editable={!busy && original !== null}
        autoFocus
        accessibilityLabel={isTitle ? gt`Issue title` : gt`Issue description`}
        placeholder={isTitle ? gt({ context: "issue title field" })`Title` : gt`Write in Markdown…`}
        placeholderTextColorClassName="accent-foreground-muted"
        maxLength={isTitle ? 1024 : 65536}
        value={value}
        onChangeText={(text) => {
          if (original !== null) change(original, text);
        }}
        returnKeyType={isTitle ? "done" : undefined}
        onSubmitEditing={isTitle && !changedOnHost ? () => void save() : undefined}
        className={
          isTitle
            ? "min-h-12 rounded-[20px] bg-grouped-card px-4 text-base text-foreground"
            : "min-h-48 rounded-[20px] bg-grouped-card p-4 text-base text-foreground"
        }
        style={isTitle ? undefined : { textAlignVertical: "top" }}
      />
      {changedOnHost ? (
        <>
          <Text accessibilityRole="alert" className="text-sm text-warning-foreground">
            {gt`This field changed on the tracker. Compare your draft above with the latest version below before replacing it.`}
          </Text>
          <Text selectable className="text-sm">
            {original || gt`Empty description`}
          </Text>
        </>
      ) : null}
      {draft ? (
        <Button label={gt`Discard draft`} tone="text" disabled={busy} onPress={discard} />
      ) : null}
      {detail && !allowed ? (
        <Text className="text-xs text-foreground-muted">
          {access?.blocked ?? gt`You can't edit this issue.`}
        </Text>
      ) : null}
      {error || detailQuery.error ? (
        <Text selectable className="text-sm text-danger-foreground">
          {error ?? detailQuery.error}
        </Text>
      ) : null}
    </PullRequestSheetContent>
  );
}
