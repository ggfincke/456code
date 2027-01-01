// apps/web/src/components/chat/ProviderSubagentBar.tsx
// identifies provider-owned work and its parent in read-only chats

import type { PendingSubagentRequest } from "@456code/client-runtime/state/models";
import { subagentRequestLabel } from "@456code/client-runtime/state/subagent-display";
import {
  formatProviderSubagentStatus,
  type ProviderSubagentStatus,
} from "@456code/client-runtime/state/thread-execution";
import { isOrchestrationV2WorkActive } from "@456code/contracts/orchestrationV2";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { tickTextContent } from "~/lib/tickTextContent";
import { textDirection } from "~/textDirection";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { Button } from "../ui/button";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { ChildRequestStatus } from "./SubagentTooltipContent";
import {
  ReadOnlyComposerBar,
  ReadOnlyComposerLead,
  ReadOnlyComposerStatus,
} from "./ReadOnlyComposerBar";

export function ProviderSubagentBar(props: {
  readonly provider: ProviderInstanceEntry | null;
  readonly showInstanceBadge: boolean;
  readonly modelLabel: string;
  readonly effortLabel: string | null;
  readonly status: ProviderSubagentStatus | null;
  readonly pendingRequest?: PendingSubagentRequest | null;
  readonly parentTitle?: string | null;
  readonly onOpenParent: (() => void) | null;
  readonly actions?: ReactNode;
}) {
  const { status, pendingRequest, parentTitle } = props;
  const gt = useGT();
  const messages = useMessages();
  const live = status !== null && isOrchestrationV2WorkActive(status.status);
  const modelDescription =
    props.effortLabel === null ? props.modelLabel : `${props.modelLabel}, ${props.effortLabel}`;
  const announcement = pendingRequest
    ? subagentRequestLabel(pendingRequest, messages)
    : formatProviderSubagentStatus(
        status === null ? null : { ...status, startedAt: null },
        0,
        messages,
      );

  return (
    <ReadOnlyComposerBar
      actions={
        <>
          <span role="status" className="sr-only">
            {gt`${{ model: modelDescription }} subagent: ${{ status: announcement }}`}
          </span>
          {parentTitle ? (
            <span
              dir={textDirection(parentTitle)}
              className="min-w-0 max-w-48 truncate text-muted-foreground @max-[640px]/composer-surface:sr-only"
            >
              <T>Parent</T> · <bdi>{parentTitle}</bdi>
            </span>
          ) : (
            <span className="shrink-0 text-muted-foreground @max-[640px]/composer-surface:sr-only">
              <T>Runs on its own</T>
            </span>
          )}
          {props.actions}
          {props.onOpenParent ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={props.onOpenParent}
              aria-label={
                parentTitle ? gt`Open parent thread: ${{ title: parentTitle }}` : undefined
              }
            >
              <ArrowUpLeftIcon />
              <span className="@max-[320px]/composer-surface:sr-only">
                <T>Open parent</T>
              </span>
            </Button>
          ) : null}
        </>
      }
    >
      <ReadOnlyComposerLead>
        {props.provider ? (
          <ProviderInstanceIcon
            driverKind={props.provider.driverKind}
            displayName={props.provider.displayName}
            accentColor={props.provider.accentColor}
            acpRegistryAgentId={props.provider.acpRegistryAgentId}
            acpRegistryIconUrl={props.provider.acpRegistryIconUrl}
            showBadge={props.showInstanceBadge}
            className="h-4 shrink-0"
            size="compact"
            iconClassName="size-4"
          />
        ) : null}
        <span className="min-w-0 truncate font-medium text-foreground">{props.modelLabel}</span>
        {props.effortLabel === null ? null : (
          <span className="shrink-0 text-muted-foreground">{props.effortLabel}</span>
        )}
      </ReadOnlyComposerLead>
      {pendingRequest ? (
        <span className="text-xs" aria-hidden>
          <ChildRequestStatus request={pendingRequest} />
        </span>
      ) : (
        <ReadOnlyComposerStatus
          ref={tickTextContent(
            (nowMs) => formatProviderSubagentStatus(status, nowMs, messages),
            live,
          )}
          aria-hidden
        />
      )}
    </ReadOnlyComposerBar>
  );
}
