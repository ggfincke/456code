import {
  approvalTitle,
  groupApprovalOptions,
} from "@456code/client-runtime/state/approval-actions";
import {
  type ApprovalTextPart,
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  type ThreadPendingApproval,
} from "@456code/client-runtime/state/thread-requests";
import { AuthSettingsWriteScope } from "@456code/contracts/auth";
import type { EnvironmentId } from "@456code/contracts/baseSchemas";
import { T, useGT, useMessages, plural, part as gtPart, Var } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { useFormattingLocale } from "~/i18n/I18nProvider";
import { observeResize } from "~/lib/observeResize";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { useEnvironmentScope } from "../../state/session";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";

/** Where a request comes from: the computer, the thread's folder, and an app the title leaves out. */
export function ApprovalSource({
  approval,
  hostLabel,
  threadFolder,
}: {
  approval: ThreadPendingApproval;
  hostLabel: string | null;
  threadFolder: string | null;
}) {
  const m = useMessages();
  const { appName } = approval;
  const app = appName && !approvalTitle(approval, m).includes(appName) ? appName : null;
  if (!hostLabel && !threadFolder && !app) return null;
  return (
    <p className="min-w-0 text-muted-foreground wrap-anywhere">
      {hostLabel && threadFolder ? (
        <T>
          <bdi>
            <Var>{hostLabel}</Var>
          </bdi>
          , thread folder{" "}
          <span dir="ltr">
            <Var>{threadFolder}</Var>
          </span>
        </T>
      ) : threadFolder ? (
        <T>
          Thread folder{" "}
          <span dir="ltr">
            <Var>{threadFolder}</Var>
          </span>
        </T>
      ) : hostLabel ? (
        <bdi>{hostLabel}</bdi>
      ) : null}
      {app ? (
        <>
          {hostLabel || threadFolder ? " · " : null}
          <bdi>{app}</bdi>
        </>
      ) : null}
    </p>
  );
}

/**
 * Everything to read before answering. The request, the agent's reason and why full access still
 * asked share the card's one scroll area; what an answer warns about stays in view below it.
 */
export function ApprovalDetails({
  environmentId,
  approval,
  className,
}: {
  environmentId: EnvironmentId;
  approval: ThreadPendingApproval;
  /** The scroll area's height limit. */
  className: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const canRemember = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const [clipped, setClipped] = useState(false);
  const { approve, decline, more } = groupApprovalOptions(approval.options, canRemember, m);
  const warnings = new Set(
    [approve, decline, ...more].flatMap((choice) => (choice?.warning ? [choice.warning] : [])),
  );
  const watch = (content: HTMLElement | null) => {
    const box = content?.parentElement;
    if (!content || !box) return;
    const measure = () => setClipped(box.scrollHeight > box.clientHeight + 1);
    measure();
    return observeResize([box, content], measure);
  };
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div
        role="region"
        aria-label={gt`Request details`}
        tabIndex={0}
        className={cn(
          "min-w-0 overflow-y-auto overscroll-contain rounded-md [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
          className,
        )}
      >
        <div ref={watch} className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-background px-2.5 py-2">
            {approval.pushHooks ? (
              <PushHooksApprovalDetails pushHooks={approval.pushHooks} />
            ) : approval.detail ? (
              <ApprovalText
                text={approval.detail}
                scroll="parent"
                // index.css sets the mono face on every `code`, outside the layers.
                {...(approval.requestKind === "mcp-elicitation" ? { className: "font-sans!" } : {})}
              />
            ) : (
              <p className="text-muted-foreground">
                <T>The agent gave no details.</T>
              </p>
            )}
          </div>
          {approval.reason ? (
            <p
              dir={textDirection(approval.reason)}
              className="text-muted-foreground select-text wrap-anywhere"
            >
              {approval.reason}
            </p>
          ) : null}
          {approval.fullAccessOverride ? (
            <div className="text-muted-foreground">
              <p className="font-medium text-foreground">{m(FULL_ACCESS_OVERRIDE_QUESTION)}</p>
              <p>{fullAccessOverrideExplanation(approval.fullAccessOverride, m)}</p>
            </div>
          ) : null}
        </div>
      </div>
      {clipped ? (
        <span className="text-warning-foreground">
          <T>Scroll to read all of it.</T>
        </span>
      ) : null}
      {[...warnings].map((warning) => (
        <p key={warning} className="flex min-w-0 items-start gap-1.5 text-warning-foreground">
          <TriangleAlertIcon aria-hidden className="mt-0.5 size-3 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{warning}</span>
        </p>
      ))}
    </div>
  );
}

/**
 * What an approval asks to run, as it will run: characters a screen would not draw are shown by
 * name, and a note says when the text runs past its box. Text too long to show in full is shown
 * as its beginning and its end, with a note between them of how much is left out.
 */
export function ApprovalText({
  text,
  label,
  className,
  scroll = "self",
}: {
  text: string;
  label?: string;
  className?: string;
  /** "parent" shows the text at full height, for a card that scrolls all its details as one. */
  scroll?: "self" | "parent";
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const [clipped, setClipped] = useState(false);
  const [endClipped, setEndClipped] = useState(false);
  const { parts, tail, hiddenLength } = approvalTextParts(text);
  const cut = hiddenLength > 0;
  return (
    <>
      <ApprovalTextBox
        parts={parts}
        label={label}
        className={className}
        detail={cut ? "cut" : "complete"}
        scroll={scroll}
        onClipped={setClipped}
      />
      {cut ? (
        <>
          <span className="block font-sans text-xs text-warning-foreground">
            {gt`${plural(
              { count: hiddenLength },
              {
                one: gtPart`… ${{ hidden: hiddenLength.toLocaleString(locale) }} character in the middle is not shown.`,
                other: gtPart`… ${{ hidden: hiddenLength.toLocaleString(locale) }} characters in the middle are not shown.`,
              },
            )} The text ends with:`}
          </span>
          <ApprovalTextBox
            parts={tail}
            className={className}
            detail="end"
            fromEnd
            scroll={scroll}
            onClipped={setEndClipped}
          />
          {clipped || endClipped ? (
            <span className="block font-sans text-xs text-warning-foreground">
              <T>Scroll each part to read all of it.</T>
            </span>
          ) : null}
        </>
      ) : clipped ? (
        <span className="block font-sans text-xs text-warning-foreground">
          <T>Scroll to read all of it.</T>
        </span>
      ) : null}
    </>
  );
}

function ApprovalTextBox({
  parts,
  label,
  className,
  detail,
  fromEnd = false,
  scroll,
  onClipped,
}: {
  parts: ReadonlyArray<ApprovalTextPart>;
  label?: string | undefined;
  className?: string | undefined;
  detail: "complete" | "cut" | "end";
  /** Opens scrolled to its last line: the end of the text is what this box is for. */
  fromEnd?: boolean;
  scroll: "self" | "parent";
  onClipped: (clipped: boolean) => void;
}) {
  const scrolls = scroll === "self";
  const watch = (box: HTMLElement | null) => {
    if (!box || !scrolls) return;
    if (fromEnd) box.scrollTop = box.scrollHeight;
    const measure = () => onClipped(box.scrollHeight > box.clientHeight + 1);
    measure();
    return observeResize(box, measure);
  };
  return (
    <code
      ref={watch}
      aria-label={label}
      className={cn(
        "block min-w-0 whitespace-pre-wrap font-mono text-xs leading-5 text-foreground select-text! wrap-anywhere",
        scrolls &&
          "max-h-40 overflow-auto [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70",
        className,
      )}
      data-approval-detail={detail}
      tabIndex={scrolls ? 0 : undefined}
    >
      {parts.map((part, index) =>
        part.named ? (
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <span key={index} className="rounded-xs bg-warning-surface text-warning-foreground">
            {part.text}
          </span>
        ) : (
          part.text
        ),
      )}
    </code>
  );
}
