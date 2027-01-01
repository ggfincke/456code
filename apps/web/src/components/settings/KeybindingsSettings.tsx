// apps/web/src/components/settings/KeybindingsSettings.tsx
// search and edit shortcuts for the selected hosts
import { Var } from "gt-react";
import { thrownErrorMessage } from "@456code/client-runtime/errors";

import { useEnvironmentScope } from "../../state/session";
import { useEnvironmentsWithScope, readEnvironmentScope } from "../../state/session";
import {
  ChevronDownIcon,
  CircleXIcon,
  EllipsisIcon,
  FileJsonIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { useLocation } from "@tanstack/react-router";
import {
  type KeyboardEvent,
  memo,
  type ReactNode,
  type RefObject,
  useDeferredValue,
  useReducer,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { T, useGT, useMessages } from "gt-react";
import { AuthOrchestrationOperateScope, AuthSettingsWriteScope } from "@456code/contracts/auth";
import type {
  KeybindingCommand,
  KeybindingShortcut,
  KeybindingWhenNode,
} from "@456code/contracts/keybindings";
import type {
  ServerRemoveKeybindingInput,
  ServerUpsertKeybindingInput,
} from "@456code/contracts/server";
import {
  mergeWithDefaultKeybindings,
  parseKeybindingShortcut,
  parseKeybindingWhenExpression,
} from "@456code/shared/keybindings";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@456code/client-runtime/state/runtime";

import { isElectron } from "../../env";
import { useOpenInPreferredEditor } from "../../editorPreferences";
import { formatShortcutKeyParts, formatShortcutLabel } from "../../keybindings";
import { cn } from "../../lib/utils";
import { serverEnvironment } from "../../state/server";
import { useSettingsScope } from "./SettingsScopeContext";
import { useClientSettings } from "../../hooks/useSettings";
import { Badge } from "../ui/badge";
import { Skeleton } from "../ui/skeleton";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../ui/input-group";
import { Kbd, KbdGroup } from "../ui/kbd";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";
import {
  Combobox,
  ComboboxTrigger,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from "../ui/combobox";
import {
  SelectButton,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import { Toggle } from "../ui/toggle";
import { toastManager } from "../ui/toast";
import {
  buildKeybindingRows,
  filterKeybindingRows,
  KEYBINDING_SOURCE_LABELS,
  buildKeybindingCommandOptions,
  buildWhenVariableOptions,
  commandLabel,
  commandMatchesQuery,
  DEFAULT_WHEN_VARIABLE,
  isKnownWhenVariable,
  keybindingConflictLabels,
  keybindingFromKeyboardEvent,
  keybindingPlatformNote,
  parseWhenExpressionDraft,
  groupKeybindingRows,
  type KeybindingCommandOption,
  type KeybindingGroup,
  type KeybindingRow,
  type WhenVariableOption,
  unknownWhenVariables,
  whenAstToExpression,
  whenNodeRemoveLabel,
} from "./KeybindingsSettings.logic";
import { SettingsGroup } from "./SettingsGroup";
import { SettingsPageContainer, SettingsRow, SettingsSection } from "./settingsLayout";
import { keybindingSearchAnchorId, useSearchableSetting } from "./settingsSearch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { useAtomCommand } from "../../state/use-atom-command";
import { APP_BASE_NAME } from "~/branding";

function KeybindingPill({ shortcut }: { shortcut: KeybindingShortcut }) {
  const parts = formatShortcutKeyParts(shortcut);
  return (
    <KbdGroup>
      {parts.map((part, index) => (
        <Kbd key={index === parts.length - 1 ? "key" : part}>{part}</Kbd>
      ))}
    </KbdGroup>
  );
}

function KeybindingsSearchInput({
  query,
  onChange,
  inputRef,
}: {
  query: string;
  onChange: (next: string) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}) {
  const gt = useGT();
  return (
    <InputGroup className="min-w-0 basis-full **:[input]:h-9 sm:basis-52 sm:grow sm:**:[input]:h-8">
      <InputGroupAddon>
        <SearchIcon aria-hidden className="size-3.5" />
      </InputGroupAddon>
      {/* Native search inputs clear on Escape even during IME composition. */}
      <InputGroupInput
        ref={inputRef}
        type="text"
        role="searchbox"
        enterKeyHint="search"
        value={query}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (!isBareEscape(event) || event.nativeEvent.isComposing || event.keyCode === 229)
            return;
          event.preventDefault();
          if (query.length > 0 || event.repeat) {
            event.stopPropagation();
            onChange("");
          } else event.currentTarget.blur();
        }}
        placeholder={gt`Search commands, shortcuts or conditions`}
        aria-label={gt`Search keybindings`}
        size="sm"
      />
      {query.length > 0 ? (
        <InputGroupAddon align="inline-end">
          <Button
            variant="ghost-muted"
            size="icon-sm"
            aria-label={gt`Clear search`}
            onClick={() => {
              onChange("");
              inputRef.current?.focus();
            }}
          >
            <XIcon aria-hidden />
          </Button>
        </InputGroupAddon>
      ) : null}
    </InputGroup>
  );
}

type BooleanOperator = "and" | "or";

function flattenWhenChildren(
  node: KeybindingWhenNode,
  operator: BooleanOperator,
): KeybindingWhenNode[] {
  if (node.type !== operator) return [node];
  return [
    ...flattenWhenChildren(node.left, operator),
    ...flattenWhenChildren(node.right, operator),
  ];
}

function buildWhenExpressionGroup(
  children: readonly KeybindingWhenNode[],
  operator: BooleanOperator,
): KeybindingWhenNode | undefined {
  const first = children[0];
  if (!first) return undefined;
  return children.slice(1).reduce<KeybindingWhenNode>(
    (left, right) => ({
      type: operator,
      left,
      right,
    }),
    first,
  );
}

function conditionParts(node: KeybindingWhenNode): { identifier: string; negated: boolean } | null {
  if (node.type === "identifier") return { identifier: node.name, negated: false };
  if (node.type === "not" && node.node.type === "identifier") {
    return { identifier: node.node.name, negated: true };
  }
  return null;
}

function setConditionIdentifier(node: KeybindingWhenNode, identifier: string): KeybindingWhenNode {
  const parts = conditionParts(node);
  if (!parts) return node;
  const next: KeybindingWhenNode = { type: "identifier", name: identifier };
  return parts.negated ? { type: "not", node: next } : next;
}

function setConditionNegated(node: KeybindingWhenNode, negated: boolean): KeybindingWhenNode {
  const parts = conditionParts(node);
  if (!parts) return negated ? { type: "not", node } : node;
  const identifier: KeybindingWhenNode = { type: "identifier", name: parts.identifier };
  return negated ? { type: "not", node: identifier } : identifier;
}

function defaultWhenCondition(): KeybindingWhenNode {
  return { type: "identifier", name: DEFAULT_WHEN_VARIABLE };
}

function defaultWhenGroup(operator: BooleanOperator = "and"): KeybindingWhenNode {
  return {
    type: operator,
    left: defaultWhenCondition(),
    right: { type: "not", node: defaultWhenCondition() },
  };
}

function WarningTooltipIcon({
  label,
  focusable = true,
  className,
  children,
}: {
  label: string;
  focusable?: boolean;
  className?: string | undefined;
  children: ReactNode;
}) {
  return (
    <SharedTooltipTrigger
      render={
        <span
          tabIndex={focusable ? 0 : undefined}
          aria-label={label}
          className={cn(
            "inline-flex size-5 shrink-0 items-center justify-center rounded-sm text-warning outline-none transition-colors hover:bg-warning/10 focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-warning/25",
            className,
          )}
        />
      }
      label={children}
    >
      <TriangleAlertIcon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function UnknownWhenVariableWarning({
  identifiers,
  focusable = true,
}: {
  identifiers: ReadonlyArray<string>;
  focusable?: boolean;
}) {
  const gt = useGT();
  if (identifiers.length === 0) return null;
  const label =
    identifiers.length === 1
      ? gt`Unknown condition: ${{ condition: identifiers[0] }}`
      : gt`Unknown conditions: ${{ conditions: identifiers.join(", ") }}`;

  return (
    <WarningTooltipIcon label={label} focusable={focusable} className="size-4.5">
      <T>
        <Var>{APP_BASE_NAME}</Var> does not recognize this condition yet. It can still be saved, but
        it may not match unless the runtime provides it.
      </T>
    </WarningTooltipIcon>
  );
}

function useKeybindingConflictDescription(labels: ReadonlyArray<string>): string | null {
  const gt = useGT();
  if (labels.length === 0) return null;
  return labels.length === 1
    ? gt`Conflicts with ${{ command: labels[0] }}.`
    : labels.length > 3
      ? gt`Conflicts with ${{ commands: labels.slice(0, 3).join(", ") }}, and more.`
      : gt`Conflicts with ${{ commands: labels.slice(0, 3).join(", ") }}.`;
}

function KeybindingConflictWarning({ labels }: { labels: ReadonlyArray<string> }) {
  const description = useKeybindingConflictDescription(labels);
  if (!description) return null;

  return (
    <WarningTooltipIcon label={description}>
      {description} <T>The most recent matching binding wins when both conditions can apply.</T>
    </WarningTooltipIcon>
  );
}

function KeybindingConflictStatus({ labels }: { labels: ReadonlyArray<string> }) {
  const description = useKeybindingConflictDescription(labels);
  if (!description) return null;
  return (
    <span role="status" className="inline-flex items-center gap-1.5 text-warning">
      <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
      <span>{description}</span>
    </span>
  );
}

function KeybindingCaptureInput({
  ariaLabel,
  value,
  isRecording,
  autoFocus = false,
  className,
  onFocus,
  onBlur,
  onChange,
  onKeyDown,
}: {
  ariaLabel: string;
  value: string;
  isRecording: boolean;
  autoFocus?: boolean;
  className?: string | undefined;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (next: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const gt = useGT();
  const parsedShortcut = !isRecording && value.length > 0 ? parseKeybindingShortcut(value) : null;

  return (
    <div className={cn("relative", className)}>
      <Input
        data-keybinding-capture=""
        autoFocus={autoFocus}
        aria-label={ariaLabel}
        value={isRecording || parsedShortcut ? "" : value}
        placeholder={isRecording ? gt`Press shortcut` : parsedShortcut ? "" : gt`Unassigned`}
        size="sm"
        font="mono"
        onFocus={onFocus}
        onBlur={onBlur}
        onChange={(event) => onChange(event.currentTarget.value)}
        onKeyDown={onKeyDown}
      />
      {parsedShortcut ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-0 flex items-center overflow-hidden px-2.5"
        >
          <KeybindingPill shortcut={parsedShortcut} />
        </span>
      ) : null}
    </div>
  );
}

function WhenVariableSelect({
  value,
  variables,
  unknownIdentifiers,
  onChange,
}: {
  value: string;
  variables: ReadonlyArray<WhenVariableOption>;
  unknownIdentifiers?: ReadonlyArray<string>;
  onChange: (value: string) => void;
}) {
  const gt = useGT();
  const selected = variables.find((option) => option === value);
  const options =
    selected || variables.some((option) => option === value) ? variables : [value, ...variables];

  return (
    <Select value={value} onValueChange={(nextValue) => nextValue && onChange(nextValue)}>
      <SelectTrigger size="compact" className="min-w-0 flex-1">
        <SelectValue placeholder={gt`Condition`} />
        {unknownIdentifiers && unknownIdentifiers.length > 0 ? (
          <UnknownWhenVariableWarning identifiers={unknownIdentifiers} focusable={false} />
        ) : null}
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} matchTriggerWidth={false} className="max-h-72">
        {options.map((option) => (
          <SelectItem key={option} value={option} className="w-full">
            <span className="truncate">{option}</span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function WhenExpressionRemoveButton({
  label,
  className,
  onRemove,
}: {
  label: string;
  className?: string | undefined;
  onRemove: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={200}
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn("size-7", className)}
            aria-label={label}
            onClick={onRemove}
          />
        }
      >
        <MinusIcon aria-hidden className="size-3.5" />
      </TooltipTrigger>
      <TooltipPopup side="top">{label}</TooltipPopup>
    </Tooltip>
  );
}

function WhenExpressionNodeEditor({
  node,
  variables,
  depth = 0,
  onChange,
  onRemove,
}: {
  node: KeybindingWhenNode;
  variables: ReadonlyArray<WhenVariableOption>;
  depth?: number;
  onChange: (node: KeybindingWhenNode) => void;
  onRemove?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const condition = conditionParts(node);

  if (condition) {
    const unknownIdentifiers = isKnownWhenVariable(condition.identifier)
      ? []
      : [condition.identifier];

    return (
      <div className="flex items-center gap-2 rounded-md border border-border/70 bg-background/60 px-2 py-2">
        <Toggle
          pressed={condition.negated}
          onPressedChange={(pressed) => onChange(setConditionNegated(node, pressed))}
          aria-label={gt`Negate ${{ condition: condition.identifier }}`}
          variant="outline"
          size="compact"
          className="min-w-10"
        >
          {gt({ context: "logical negation toggle" })`Not`}
        </Toggle>
        <WhenVariableSelect
          value={condition.identifier}
          variables={variables}
          unknownIdentifiers={unknownIdentifiers}
          onChange={(value) => onChange(setConditionIdentifier(node, value))}
        />
        {onRemove ? (
          <WhenExpressionRemoveButton
            label={whenNodeRemoveLabel(node, depth, m)}
            onRemove={onRemove}
          />
        ) : null}
      </div>
    );
  }

  if (node.type === "not") {
    return (
      <div
        className={cn(
          "space-y-2 rounded-lg border border-border/70 bg-muted/20 p-2",
          depth > 0 && "border-border/50 bg-background/50",
        )}
      >
        <div className="flex items-center gap-2">
          <Toggle
            pressed
            onPressedChange={(pressed) => onChange(pressed ? node : node.node)}
            aria-label={gt`Negate group`}
            variant="outline"
            size="compact"
            className="min-w-10"
          >
            {gt({ context: "logical negation toggle" })`Not`}
          </Toggle>
          {onRemove ? (
            <WhenExpressionRemoveButton
              label={whenNodeRemoveLabel(node, depth, m)}
              className="ml-auto"
              onRemove={onRemove}
            />
          ) : null}
        </div>
        <div className="relative pl-4">
          <span className="absolute top-0 bottom-0 left-1.5 w-px bg-border/70" aria-hidden />
          <span className="absolute top-4 left-1.5 h-px w-2.5 bg-border/70" aria-hidden />
          <WhenExpressionNodeEditor
            node={node.node}
            variables={variables}
            depth={depth + 1}
            onChange={(next) => onChange({ type: "not", node: next })}
          />
        </div>
      </div>
    );
  }

  const operator: BooleanOperator = node.type === "or" ? "or" : "and";
  const children = flattenWhenChildren(node, operator);
  const childKeyCounts = new Map<string, number>();
  const childEntries = children.map((child) => {
    const baseKey = `${child.type}-${whenAstToExpression(child)}`;
    const count = childKeyCounts.get(baseKey) ?? 0;
    childKeyCounts.set(baseKey, count + 1);
    return { child, key: count === 0 ? baseKey : `${baseKey}-${count}` };
  });

  const updateChild = (target: KeybindingWhenNode, next: KeybindingWhenNode) => {
    let didUpdate = false;
    const nextChildren = children.map((child) => {
      if (!didUpdate && child === target) {
        didUpdate = true;
        return next;
      }
      return child;
    });
    const nextNode = buildWhenExpressionGroup(nextChildren, operator);
    if (nextNode) onChange(nextNode);
  };

  const removeChild = (target: KeybindingWhenNode) => {
    let didRemove = false;
    const nextChildren = children.filter((child) => {
      if (!didRemove && child === target) {
        didRemove = true;
        return false;
      }
      return true;
    });
    const nextNode = buildWhenExpressionGroup(nextChildren, operator);
    if (nextNode) {
      onChange(nextNode);
    } else {
      onChange(defaultWhenCondition());
    }
  };

  const setOperator = (nextOperator: BooleanOperator) => {
    if (nextOperator === operator) return;
    const nextNode = buildWhenExpressionGroup(children, nextOperator);
    if (nextNode) onChange(nextNode);
  };

  const addCondition = () => {
    const nextNode = buildWhenExpressionGroup([...children, defaultWhenCondition()], operator);
    if (nextNode) onChange(nextNode);
  };

  const addGroup = () => {
    const nestedOperator: BooleanOperator = operator === "and" ? "or" : "and";
    const group: KeybindingWhenNode = {
      type: nestedOperator,
      left: defaultWhenCondition(),
      right: { type: "not", node: defaultWhenCondition() },
    };
    const nextNode = buildWhenExpressionGroup([...children, group], operator);
    if (nextNode) onChange(nextNode);
  };

  return (
    <div
      className={cn(
        "space-y-2 rounded-lg border border-border/60 bg-muted/10 p-2",
        depth > 0 && "border-border/70 bg-background/55",
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Select value={operator} onValueChange={(value) => setOperator(value as BooleanOperator)}>
          <SelectTrigger size="compact" className="w-24">
            <SelectValue />
          </SelectTrigger>
          <SelectContent alignItemWithTrigger={false} matchTriggerWidth={false}>
            <SelectItem value="and">
              {gt({ context: "logical operator in a when clause" })`and`}
            </SelectItem>
            <SelectItem value="or">
              {gt({ context: "logical operator in a when clause" })`or`}
            </SelectItem>
          </SelectContent>
        </Select>
        <Button type="button" variant="outline" size="compact" onClick={addCondition}>
          <PlusIcon className="size-3.5" />
          {gt({ context: "button, adds a when-clause condition" })`Condition`}
        </Button>
        <Button type="button" variant="outline" size="compact" onClick={addGroup}>
          <PlusIcon className="size-3.5" />
          {gt({ context: "button, adds a group of when-clause conditions" })`Group`}
        </Button>
        {onRemove ? (
          <WhenExpressionRemoveButton
            label={whenNodeRemoveLabel(node, depth, m)}
            className="ml-auto"
            onRemove={onRemove}
          />
        ) : null}
      </div>
      <div className="space-y-2">
        {childEntries.map(({ child, key }) => (
          <div key={key} className="relative pl-4">
            <span
              className={cn(
                "absolute top-0 bottom-0 left-1.5 w-px",
                depth === 0 ? "bg-border" : "bg-border/70",
              )}
              aria-hidden
            />
            <span
              className={cn(
                "absolute top-4 left-1.5 h-px w-2.5",
                depth === 0 ? "bg-border" : "bg-border/70",
              )}
              aria-hidden
            />
            <WhenExpressionNodeEditor
              node={child}
              variables={variables}
              depth={depth + 1}
              onChange={(next) => updateChild(child, next)}
              onRemove={() => removeChild(child)}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

function WhenExpressionBuilder({
  value,
  variables,
  onChange,
  onValidityChange,
}: {
  value: KeybindingWhenNode | undefined;
  variables: ReadonlyArray<WhenVariableOption>;
  onChange: (value: KeybindingWhenNode | undefined) => void;
  onValidityChange?: (valid: boolean) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const expression = whenAstToExpression(value);
  const [expressionDraft, setExpressionDraft] = useState(expression);
  const parseResult = parseWhenExpressionDraft(expressionDraft, m);
  const parseError = parseResult.ok ? null : parseResult.message;
  const hasParseError = parseError !== null;
  const unknownIdentifiers = parseResult.ok ? unknownWhenVariables(parseResult.value) : [];

  const updateExpressionDraft = (nextExpression: string) => {
    setExpressionDraft(nextExpression);
    const nextResult = parseWhenExpressionDraft(nextExpression, m);
    onValidityChange?.(nextResult.ok);
    if (nextResult.ok) {
      onChange(nextResult.value);
    }
  };

  const updateExpressionValue = (nextValue: KeybindingWhenNode | undefined) => {
    setExpressionDraft(whenAstToExpression(nextValue));
    onValidityChange?.(true);
    onChange(nextValue);
  };

  const addRootCondition = () => {
    if (!value) {
      updateExpressionValue(defaultWhenCondition());
      return;
    }
    updateExpressionValue({ type: "and", left: value, right: defaultWhenCondition() });
  };

  const addRootGroup = () => {
    const group = defaultWhenGroup("or");
    if (!value) {
      updateExpressionValue(group);
      return;
    }
    updateExpressionValue({ type: "and", left: value, right: group });
  };

  return (
    <div className="w-[min(34rem,calc(100vw-2rem))] space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-foreground">
            {gt({ context: "heading for keybinding conditions" })`When`}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="compact"
            disabled={hasParseError}
            onClick={addRootCondition}
          >
            <PlusIcon className="size-3.5" />
            {gt({ context: "button, adds a when-clause condition" })`Condition`}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="compact"
            disabled={hasParseError}
            onClick={addRootGroup}
          >
            <PlusIcon className="size-3.5" />
            {gt({ context: "button, adds a group of when-clause conditions" })`Group`}
          </Button>
        </div>
      </div>

      <div className="space-y-1.5">
        <InputGroup>
          <InputGroupInput
            value={expressionDraft}
            onChange={(event) => updateExpressionDraft(event.currentTarget.value)}
            placeholder={gt`Always`}
            aria-invalid={hasParseError}
            aria-label={gt`When expression`}
            size="compact"
            font="mono"
          />
          {unknownIdentifiers.length > 0 ? (
            <InputGroupAddon align="inline-end">
              <UnknownWhenVariableWarning identifiers={unknownIdentifiers} />
            </InputGroupAddon>
          ) : null}
        </InputGroup>
        {parseError ? (
          <div className="flex items-center gap-1.5 text-2xs text-destructive">
            <CircleXIcon className="size-3.5" />
            {parseError}
          </div>
        ) : null}
      </div>

      <div className="relative">
        <div inert={hasParseError}>
          {value ? (
            <WhenExpressionNodeEditor
              node={value}
              variables={variables}
              onChange={updateExpressionValue}
              onRemove={() => updateExpressionValue(undefined)}
            />
          ) : (
            <div className="rounded-md border border-dashed border-border/80 bg-muted/15 p-3">
              <div className="flex flex-wrap gap-2">
                <Button type="button" size="compact" onClick={addRootCondition}>
                  <PlusIcon className="size-3.5" />
                  {gt({ context: "button, adds a when-clause condition" })`Condition`}
                </Button>
                <Button type="button" variant="outline" size="compact" onClick={addRootGroup}>
                  <PlusIcon className="size-3.5" />
                  {gt({ context: "button, adds a group of when-clause conditions" })`Group`}
                </Button>
              </div>
            </div>
          )}
        </div>
        {parseError ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg border border-destructive/30 bg-background/75 p-4 text-center text-xs text-destructive backdrop-blur-xs">
            <T>Fix the expression above to continue editing visually.</T>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type KeybindingRowDraftState = {
  keyDraft: string;
  whenDraft: KeybindingWhenNode | undefined;
  isRecording: boolean;
  isWhenDraftValid: boolean;
};

function createKeybindingRowDraft(row: KeybindingRow): KeybindingRowDraftState {
  return {
    keyDraft: row.key,
    whenDraft: row.binding?.whenAst,
    isRecording: false,
    isWhenDraftValid: true,
  };
}

function keybindingRowDraftReducer(
  state: KeybindingRowDraftState,
  patch: Partial<KeybindingRowDraftState>,
): KeybindingRowDraftState {
  return { ...state, ...patch };
}

function rowKeybindingTarget(row: KeybindingRow): ServerRemoveKeybindingInput {
  return {
    command: row.command,
    key: row.key,
    ...(row.when.trim().length > 0 ? { when: row.when } : {}),
  };
}

// Esc with a modifier is not a cancel.
function isBareEscape(event: KeyboardEvent<HTMLInputElement>) {
  return (
    event.key === "Escape" && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey
  );
}

function useKeybindingRowEditor({
  row,
  allRows,
  onSave,
}: {
  row: KeybindingRow;
  allRows: ReadonlyArray<KeybindingRow>;
  onSave: (input: ServerUpsertKeybindingInput) => void;
}) {
  const m = useMessages();
  const [draft, setDraft] = useReducer(keybindingRowDraftReducer, row, createKeybindingRowDraft);
  const pillRef = useRef<HTMLButtonElement>(null);
  const { keyDraft, whenDraft, isRecording, isWhenDraftValid } = draft;
  const whenDraftExpression = whenAstToExpression(whenDraft);
  const isDirty = keyDraft !== row.key || whenDraftExpression !== row.when;
  const conflictLabels = isDirty
    ? keybindingConflictLabels(
        allRows,
        { rowId: row.id, key: keyDraft, when: whenDraftExpression },
        navigator.platform,
        m,
      )
    : row.conflicts;

  // Giving an unassigned row a shortcut brings back its default condition.
  const setKeyDraft = (next: string, patch: Partial<KeybindingRowDraftState> = {}) =>
    setDraft({
      ...patch,
      keyDraft: next,
      ...(row.isUnassigned && whenDraftExpression === "false"
        ? { whenDraft: parseKeybindingWhenExpression(row.defaultWhen) ?? undefined }
        : {}),
    });

  const save = () => {
    onSave({
      command: row.command,
      key: keyDraft,
      when: whenDraftExpression.trim().length > 0 ? whenDraftExpression : undefined,
      ...(row.binding ? { replace: rowKeybindingTarget(row) } : {}),
    });
  };

  const cancel = () => {
    flushSync(() => setDraft(createKeybindingRowDraft(row)));
    pillRef.current?.focus();
  };

  const captureKeybinding = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Tab" && !isRecording) return;
    event.preventDefault();
    // An unhandled Escape closes the settings page.
    if (event.key === "Escape") event.stopPropagation();
    if (isBareEscape(event)) {
      cancel();
      return;
    }
    const next = keybindingFromKeyboardEvent(event.nativeEvent, navigator.platform, {
      layoutCharacter: true,
    });
    if (!next) return;
    setKeyDraft(next, { isRecording: false });
  };

  return {
    keyDraft,
    whenDraft,
    isRecording,
    isWhenDraftValid,
    whenDraftExpression,
    isDirty,
    conflictLabels,
    setDraft,
    setKeyDraft,
    save,
    captureKeybinding,
    cancel,
    pillRef,
  };
}

type KeybindingRowEditor = ReturnType<typeof useKeybindingRowEditor>;

interface KeybindingRowActions {
  allRows: ReadonlyArray<KeybindingRow>;
  variables: ReadonlyArray<WhenVariableOption>;
  onSave: (input: ServerUpsertKeybindingInput) => void;
  onReset: (row: KeybindingRow) => void;
  onUnassign: (row: KeybindingRow) => void;
  onRemove: (row: KeybindingRow) => void;
}

type KeybindingRowProps = KeybindingRowActions & {
  row: KeybindingRow;
  isSaving: boolean;
  anchorId?: string | undefined;
};

function KeybindingKeyControl({
  row,
  editor,
  isSaving,
  pillClassName,
}: {
  row: KeybindingRow;
  editor: KeybindingRowEditor;
  isSaving: boolean;
  pillClassName?: string | undefined;
}) {
  const {
    keyDraft,
    isRecording,
    isDirty,
    isWhenDraftValid,
    setDraft,
    setKeyDraft,
    save,
    captureKeybinding,
    pillRef,
  } = editor;
  const gt = useGT();
  const m = useMessages();
  const showPill = !isRecording && !isDirty;

  return (
    <>
      {showPill ? (
        <button
          ref={pillRef}
          type="button"
          onClick={() => setDraft({ isRecording: true })}
          aria-label={gt`Edit shortcut for ${{ command: commandLabel(row.command, m) }}: ${{
            shortcut:
              row.isUnassigned || !row.binding
                ? gt({ context: "keyboard shortcut with no key assigned" })`Unassigned`
                : formatShortcutLabel(row.binding.shortcut),
          }}`}
          className={cn(
            "inline-flex h-8 cursor-pointer items-center rounded-md border border-transparent px-1.5 sm:h-7 outline-none transition-colors hover:border-border/70 hover:bg-accent focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/24",
            pillClassName,
          )}
        >
          {row.isUnassigned || !row.binding ? (
            <span className="text-sm text-muted-foreground">
              <T context="keyboard shortcut with no key assigned">Unassigned</T>
            </span>
          ) : (
            <KeybindingPill shortcut={row.binding.shortcut} />
          )}
        </button>
      ) : (
        <KeybindingCaptureInput
          autoFocus={isRecording}
          ariaLabel={gt`Keybinding for ${{ command: commandLabel(row.command, m) }}`}
          value={keyDraft}
          isRecording={isRecording}
          className="w-44"
          onFocus={() => setDraft({ isRecording: true })}
          onBlur={() => setDraft({ isRecording: false })}
          onChange={setKeyDraft}
          onKeyDown={captureKeybinding}
        />
      )}
      {isDirty ? (
        <>
          <Button
            size="sm"
            disabled={isSaving || keyDraft.trim().length === 0 || !isWhenDraftValid}
            onClick={save}
          >
            {isSaving ? gt`Saving` : gt({ context: "verb" })`Save`}
          </Button>
          <Button size="sm" variant="ghost" disabled={isSaving} onClick={editor.cancel}>
            <T>Cancel</T>
          </Button>
        </>
      ) : null}
    </>
  );
}

function WhenClauseControl({
  editLabel,
  expression,
  value,
  variables,
  onChange,
  onValidityChange,
}: {
  editLabel: string;
  expression: string;
  value: KeybindingWhenNode | undefined;
  variables: ReadonlyArray<WhenVariableOption>;
  onChange: (value: KeybindingWhenNode | undefined) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  const gt = useGT();
  const [openCount, setOpenCount] = useState(0);
  const handleOpenChange = (open: boolean) => {
    if (open) setOpenCount((count) => count + 1);
    else onValidityChange(true);
  };

  return (
    <Popover onOpenChange={handleOpenChange}>
      <PopoverTrigger
        render={
          <Button
            variant={expression ? "ghost" : "ghost-muted"}
            size="micro"
            className="min-w-0 shrink"
          />
        }
        aria-label={editLabel}
      >
        <span className="truncate font-mono">{expression || gt`Always`}</span>
        <ChevronDownIcon className="size-3.5 shrink-0 opacity-60" />
      </PopoverTrigger>
      <PopoverContent align="start" sideOffset={6}>
        <WhenExpressionBuilder
          key={openCount}
          value={value}
          variables={variables}
          onChange={onChange}
          onValidityChange={onValidityChange}
        />
      </PopoverContent>
    </Popover>
  );
}

function KeybindingRowMenu({
  row,
  isSaving,
  onReset,
  onUnassign,
  onRemove,
}: {
  row: KeybindingRow;
  isSaving: boolean;
  onReset: (row: KeybindingRow) => void;
  onUnassign: (row: KeybindingRow) => void;
  onRemove: (row: KeybindingRow) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const canReset = row.source === "Custom" && row.defaultKey !== null;
  const canUnassign = row.source === "Default" && row.binding !== null;
  // Reset to default is the way back; removing would drop the default for good.
  const canRemove = row.source !== "Default" && !row.isUnassigned;
  if (!canReset && !canUnassign && !canRemove) return null;

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-sm"
            disabled={isSaving}
            aria-label={gt`Actions for ${{ command: commandLabel(row.command, m) }}`}
          />
        }
      >
        <EllipsisIcon className="size-3.5" />
      </MenuTrigger>
      <MenuPopup align="end">
        {canReset ? (
          <MenuItem disabled={isSaving} onClick={() => onReset(row)}>
            <T>Reset to default</T>
          </MenuItem>
        ) : null}
        {canUnassign ? (
          <MenuItem variant="destructive" disabled={isSaving} onClick={() => onUnassign(row)}>
            {gt({ context: "verb, removes the key from a keyboard shortcut" })`Unassign`}
          </MenuItem>
        ) : null}
        {canRemove ? (
          <MenuItem variant="destructive" disabled={isSaving} onClick={() => onRemove(row)}>
            {gt({ context: "verb, removes a keybinding" })`Remove`}
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

function KeybindingSourceBadge({ source }: { source: KeybindingRow["source"] }) {
  const m = useMessages();
  if (source === "Default") return null;
  return (
    <Badge variant="outline" size="sm">
      {m(KEYBINDING_SOURCE_LABELS[source])}
    </Badge>
  );
}

function KeybindingRowTitle({ row }: { row: KeybindingRow }) {
  const m = useMessages();
  return (
    <SharedTooltipTrigger render={<span className="flex items-center gap-2" />} label={row.command}>
      {commandLabel(row.command, m)}
      <KeybindingSourceBadge source={row.source} />
    </SharedTooltipTrigger>
  );
}

function KeybindingRowWhen({
  row,
  editor,
  variables,
}: {
  row: KeybindingRow;
  editor: KeybindingRowEditor;
  variables: ReadonlyArray<WhenVariableOption>;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <span className="flex h-6 items-center gap-1.5">
      <span className="text-xs leading-none text-muted-foreground/70">
        {gt({ context: "heading for keybinding conditions" })`When`}
      </span>
      <WhenClauseControl
        editLabel={gt`Edit when clause for ${{ command: commandLabel(row.command, m) }}`}
        expression={editor.whenDraftExpression}
        value={editor.whenDraft}
        variables={variables}
        onChange={(whenDraft) => editor.setDraft({ whenDraft })}
        onValidityChange={(isWhenDraftValid) => editor.setDraft({ isWhenDraftValid })}
      />
    </span>
  );
}

function KeybindingHoverRowMenu(props: {
  row: KeybindingRow;
  isSaving: boolean;
  onReset: (row: KeybindingRow) => void;
  onUnassign: (row: KeybindingRow) => void;
  onRemove: (row: KeybindingRow) => void;
}) {
  return (
    <span className="flex items-center opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
      <KeybindingRowMenu {...props} />
    </span>
  );
}

const KeybindingSettingsRow = memo(function KeybindingSettingsRow(props: KeybindingRowProps) {
  const { row, isSaving, anchorId, allRows, variables, onSave, onReset, onUnassign, onRemove } =
    props;
  const editor = useKeybindingRowEditor({ row, allRows, onSave });
  const m = useMessages();
  const isEditing = editor.isRecording || editor.isDirty;

  return (
    <SettingsRow
      id={anchorId}
      className="group/row rounded-none"
      title={<KeybindingRowTitle row={row} />}
      status={
        isEditing && editor.conflictLabels.length > 0 ? (
          <KeybindingConflictStatus labels={editor.conflictLabels} />
        ) : !editor.isDirty ? (
          keybindingPlatformNote(row, isElectron, m)
        ) : null
      }
      description={
        row.isUnassigned && !editor.isDirty ? (
          <T>No keyboard shortcut assigned. Click Unassigned to set one.</T>
        ) : (
          <KeybindingRowWhen row={row} editor={editor} variables={variables} />
        )
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-1.5">
          {!isEditing ? <KeybindingConflictWarning labels={editor.conflictLabels} /> : null}
          <KeybindingHoverRowMenu
            row={row}
            isSaving={isSaving}
            onReset={onReset}
            onUnassign={onUnassign}
            onRemove={onRemove}
          />
          <KeybindingKeyControl
            row={row}
            editor={editor}
            isSaving={isSaving}
            pillClassName="-mr-1.5"
          />
        </div>
      }
    />
  );
});

function useNewKeybindingDraft({
  allRows,
  onSave,
}: {
  allRows: ReadonlyArray<KeybindingRow>;
  onSave: (input: ServerUpsertKeybindingInput) => void;
}) {
  const m = useMessages();
  const [commandDraft, setCommandDraft] = useState<KeybindingCommand | "">("");
  const [draft, setDraft] = useReducer(keybindingRowDraftReducer, {
    keyDraft: "",
    whenDraft: undefined,
    isRecording: false,
    isWhenDraftValid: true,
  });
  const { keyDraft, whenDraft, isRecording, isWhenDraftValid } = draft;
  const whenDraftExpression = whenAstToExpression(whenDraft);
  const conflictLabels = keybindingConflictLabels(
    allRows,
    {
      rowId: "new",
      key: keyDraft,
      when: whenDraftExpression,
    },
    navigator.platform,
    m,
  );
  const commandLabelText = commandDraft ? commandLabel(commandDraft, m) : null;
  const canSave = Boolean(commandDraft) && keyDraft.trim().length > 0 && isWhenDraftValid;

  const save = () => {
    if (!commandDraft) return;
    onSave({
      command: commandDraft,
      key: keyDraft,
      ...(whenDraftExpression.trim().length > 0 ? { when: whenDraftExpression } : {}),
    });
  };

  const captureKeybinding = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Tab" && !isRecording) return;
    event.preventDefault();
    // An unhandled Escape closes the settings page.
    if (event.key === "Escape") event.stopPropagation();
    if (isBareEscape(event)) {
      setDraft({ keyDraft: "", isRecording: false });
      event.currentTarget.blur();
      return;
    }
    const next = keybindingFromKeyboardEvent(event.nativeEvent, navigator.platform, {
      layoutCharacter: true,
    });
    if (!next) return;
    setDraft({ keyDraft: next, isRecording: false });
  };

  return {
    commandDraft,
    setCommandDraft,
    keyDraft,
    whenDraft,
    whenDraftExpression,
    isRecording,
    conflictLabels,
    commandLabelText,
    canSave,
    setDraft,
    save,
    captureKeybinding,
  };
}

type NewKeybindingDraft = ReturnType<typeof useNewKeybindingDraft>;

interface NewKeybindingProps {
  commandOptions: ReadonlyArray<KeybindingCommandOption>;
  allRows: ReadonlyArray<KeybindingRow>;
  variables: ReadonlyArray<WhenVariableOption>;
  isSaving: boolean;
  onSave: (input: ServerUpsertKeybindingInput) => void;
  onCancel: () => void;
}

function NewKeybindingCommandSelect({
  draft,
  commandOptions,
  allRows,
  className,
}: {
  draft: NewKeybindingDraft;
  commandOptions: ReadonlyArray<KeybindingCommandOption>;
  allRows: ReadonlyArray<KeybindingRow>;
  className?: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const shortcutsByCommand = new Map<
    KeybindingCommand,
    Array<{ id: string; label: string; when: string }>
  >();
  for (const row of allRows) {
    for (const label of row.previewLabels) {
      const shortcuts = shortcutsByCommand.get(row.command) ?? [];
      shortcuts.push({ id: `${row.id}:${label}`, label, when: row.when });
      shortcutsByCommand.set(row.command, shortcuts);
    }
  }
  return (
    <Combobox
      items={commandOptions}
      defaultOpen
      itemToStringLabel={(command) => commandLabel(command, m)}
      filter={(command, query) => commandMatchesQuery(command, query, m)}
      autoHighlight
      value={draft.commandDraft || null}
      onValueChange={(value) => value && draft.setCommandDraft(value)}
    >
      <ComboboxTrigger
        aria-label={gt`Command`}
        render={<SelectButton size="sm" />}
        className={className}
      >
        {draft.commandDraft ? commandLabel(draft.commandDraft, m) : gt`Command`}
      </ComboboxTrigger>
      <ComboboxPopup aria-label={gt`Command`} className="w-96">
        <ComboboxSearchInput
          autoFocus
          placeholder={gt({ context: "search field placeholder" })`Search`}
          aria-label={gt({ context: "search field placeholder" })`Search`}
        />
        <ComboboxEmpty>{gt`No results found.`}</ComboboxEmpty>
        <ComboboxList>
          {(command: KeybindingCommandOption) => {
            const shortcuts = shortcutsByCommand.get(command);
            return (
              <ComboboxItem key={command} value={command}>
                <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                  <span>{commandLabel(command, m)}</span>
                  {shortcuts && (
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      {shortcuts.map((shortcut) => (
                        <Kbd key={shortcut.id} title={shortcut.when || undefined}>
                          {shortcut.label}
                        </Kbd>
                      ))}
                    </span>
                  )}
                </div>
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

function NewKeybindingKeyInput({
  draft,
  autoFocus = false,
  className,
}: {
  draft: NewKeybindingDraft;
  autoFocus?: boolean;
  className?: string | undefined;
}) {
  const gt = useGT();
  return (
    <KeybindingCaptureInput
      autoFocus={autoFocus}
      ariaLabel={
        draft.commandLabelText === null
          ? gt`Keybinding for new keybinding`
          : gt`Keybinding for ${{ command: draft.commandLabelText }}`
      }
      value={draft.keyDraft}
      isRecording={draft.isRecording}
      className={className}
      onFocus={() => draft.setDraft({ isRecording: true })}
      onBlur={() => draft.setDraft({ isRecording: false })}
      onChange={(keyDraft) => draft.setDraft({ keyDraft })}
      onKeyDown={draft.captureKeybinding}
    />
  );
}

function NewKeybindingWhen({
  draft,
  variables,
}: {
  draft: NewKeybindingDraft;
  variables: ReadonlyArray<WhenVariableOption>;
}) {
  const gt = useGT();
  return (
    <WhenClauseControl
      editLabel={
        draft.commandLabelText === null
          ? gt`Edit when clause for new keybinding`
          : gt`Edit when clause for ${{ command: draft.commandLabelText }}`
      }
      expression={draft.whenDraftExpression}
      value={draft.whenDraft}
      variables={variables}
      onChange={(whenDraft) => draft.setDraft({ whenDraft })}
      onValidityChange={(isWhenDraftValid) => draft.setDraft({ isWhenDraftValid })}
    />
  );
}

function NewKeybindingCancelIcon({
  isSaving,
  onCancel,
}: {
  isSaving: boolean;
  onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-sm"
          disabled={isSaving}
          aria-label={gt`Cancel new keybinding`}
          onClick={onCancel}
        />
      }
      label={
        <>
          <T>Cancel</T>
        </>
      }
    >
      <XIcon className="size-3.5" />
    </SharedTooltipTrigger>
  );
}

function NewKeybindingSettingsRow(props: NewKeybindingProps) {
  const { commandOptions, allRows, variables, isSaving, onSave, onCancel } = props;
  const draft = useNewKeybindingDraft({ allRows, onSave });
  const gt = useGT();

  return (
    <SettingsRow
      className="bg-muted/15"
      title={gt`New keybinding`}
      status={
        draft.conflictLabels.length > 0 ? (
          <KeybindingConflictStatus labels={draft.conflictLabels} />
        ) : null
      }
      description={
        <span className="flex h-6 items-center gap-1.5">
          <span className="text-xs leading-none text-muted-foreground/70">
            {gt({ context: "heading for keybinding conditions" })`When`}
          </span>
          <NewKeybindingWhen draft={draft} variables={variables} />
        </span>
      }
      control={
        <div className="flex flex-wrap items-center gap-2">
          <NewKeybindingCommandSelect
            draft={draft}
            commandOptions={commandOptions}
            allRows={allRows}
            className="w-56"
          />
          <NewKeybindingKeyInput draft={draft} className="w-44" />
          <Button size="sm" disabled={isSaving || !draft.canSave} onClick={draft.save}>
            {isSaving ? gt`Saving` : gt({ context: "verb" })`Save`}
          </Button>
          <NewKeybindingCancelIcon isSaving={isSaving} onCancel={onCancel} />
        </div>
      }
    />
  );
}

function ReadOnlyKeybindingRow({ row, anchorId }: Pick<KeybindingRowProps, "row" | "anchorId">) {
  const gt = useGT();
  const m = useMessages();
  return (
    <SettingsRow
      id={anchorId}
      title={<KeybindingRowTitle row={row} />}
      description={
        !row.isUnassigned && row.when ? (
          <span className="wrap-anywhere font-mono" dir="ltr">
            {row.when}
          </span>
        ) : null
      }
      status={keybindingPlatformNote(row, isElectron, m)}
      control={
        row.isUnassigned || !row.binding ? (
          gt({ context: "keyboard shortcut with no key assigned" })`Unassigned`
        ) : (
          <KeybindingPill shortcut={row.binding.shortcut} />
        )
      }
    />
  );
}

interface KeybindingsGroupsProps extends KeybindingRowActions {
  groups: ReadonlyArray<KeybindingGroup>;
  savingCommand: KeybindingCommand | null;
  canWriteSettings: boolean;
}

function KeybindingsGroups(props: KeybindingsGroupsProps) {
  const { groups, savingCommand, canWriteSettings, ...rowActions } = props;
  const m = useMessages();
  const anchorIds = keybindingAnchorIds(groups.flatMap((group) => group.rows));
  return groups.map((group) => (
    <SettingsSection key={group.id} id={`keybindings-${group.id}`} title={m(group.title)}>
      {group.rows.map((row) =>
        canWriteSettings ? (
          <KeybindingSettingsRow
            key={row.id}
            row={row}
            anchorId={anchorIds.get(row.id)}
            isSaving={savingCommand === row.command}
            {...rowActions}
          />
        ) : (
          <ReadOnlyKeybindingRow key={row.id} row={row} anchorId={anchorIds.get(row.id)} />
        ),
      )}
    </SettingsSection>
  ));
}

function KeybindingsGroupsSkeleton() {
  return (
    <>
      <div aria-hidden className="space-y-2.5">
        <Skeleton shape="pill" className="h-3 w-24" />
        <Skeleton shape="card" className="h-96" />
      </div>
      <div aria-hidden className="space-y-2.5">
        <Skeleton shape="pill" className="h-3 w-24" />
        <Skeleton shape="card" className="h-72" />
      </div>
    </>
  );
}

function keybindingAnchorIds(rows: ReturnType<typeof buildKeybindingRows>) {
  const ids = new Map<string, string>();
  const seen = new Set<KeybindingCommand>();
  for (const row of rows) {
    if (seen.has(row.command)) continue;
    seen.add(row.command);
    ids.set(row.id, keybindingSearchAnchorId(row.command));
  }
  return ids;
}

// Cache rows in a separate hook so the compiler does not rebuild them per search keystroke.
function useKeybindingCatalog() {
  const sendShortcut = useClientSettings((settings) => settings.sendShortcut);
  const serverKeybindings = useSettingsScope().environment?.serverConfig?.keybindings;
  const m = useMessages();
  const merged = mergeWithDefaultKeybindings(serverKeybindings ?? []);
  return {
    commandOptions: buildKeybindingCommandOptions(merged, m),
    allRows: buildKeybindingRows(merged, navigator.platform, sendShortcut, m),
  };
}

export function KeybindingsSettingsPanel() {
  const searchableSetting = useSearchableSetting();
  const gt = useGT();
  const m = useMessages();
  const {
    scope,
    environment: primaryEnvironment,
    connectedEnvironments,
    configPending,
  } = useSettingsScope();
  const canOpenKeybindingsFile = useEnvironmentScope(
    primaryEnvironment?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const writableIds = useEnvironmentsWithScope(connectedEnvironments, AuthSettingsWriteScope);
  const projectScoped = scope.kind === "project" || scope.kind === "checkout";
  const canWriteSettings =
    !projectScoped &&
    connectedEnvironments.length > 0 &&
    connectedEnvironments.every((target) => writableIds.has(target.environmentId));
  const keybindingsConfigPath = primaryEnvironment?.serverConfig?.keybindingsConfigPath ?? null;
  const availableEditors = primaryEnvironment?.serverConfig?.availableEditors ?? [];
  const upsertKeybinding = useAtomCommand(serverEnvironment.upsertKeybinding, {
    reportFailure: false,
  });
  const removeKeybindingMutation = useAtomCommand(serverEnvironment.removeKeybinding, {
    reportFailure: false,
  });
  const openInPreferredEditor = useOpenInPreferredEditor(
    primaryEnvironment?.environmentId ?? null,
    availableEditors,
  );
  const [query, setQuery] = useState("");
  const [groupId, setGroupId] = useState("all");
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [savingCommand, setSavingCommand] = useState<KeybindingCommand | null>(null);
  const [isAddingBinding, setIsAddingBinding] = useState(false);
  const searchTargetId = useLocation({ select: (location) => location.hash.replace(/^#/, "") });
  const [handledSearchTargetId, setHandledSearchTargetId] = useState(searchTargetId);

  if (searchTargetId !== handledSearchTargetId) {
    setHandledSearchTargetId(searchTargetId);
    if (searchTargetId.startsWith("keybinding-")) {
      setQuery("");
      setGroupId("all");
    }
  }
  const whenVariables = buildWhenVariableOptions();
  const { commandOptions, allRows } = useKeybindingCatalog();
  const allGroups = groupKeybindingRows(allRows);
  const selectedGroup = allGroups.find((group) => group.id === groupId);
  const rows = filterKeybindingRows(selectedGroup?.rows ?? allRows, query, m);
  const groups = rows === allRows ? allGroups : groupKeybindingRows(rows);
  // Building every row takes a long frame, so the page opens at once and the list fills in
  // without blocking input. A search the user types renders the same way.
  const shownGroups = useDeferredValue(groups, null);

  const openKeybindingsFile = () => {
    if (
      !keybindingsConfigPath ||
      !primaryEnvironment ||
      !readEnvironmentScope(primaryEnvironment.environmentId, AuthOrchestrationOperateScope)
    )
      return;
    void (async () => {
      const result = await openInPreferredEditor(keybindingsConfigPath);
      if (result._tag === "Success" || isAtomCommandInterrupted(result)) {
        return;
      }
      const error = squashAtomCommandFailure(result);
      toastManager.add({
        title: gt`Unable to open keybindings file`,
        description:
          error instanceof Error
            ? (thrownErrorMessage(error, m) ?? error.message)
            : gt`The keybindings file was not opened.`,
        type: "error",
      });
    })();
  };

  // Only the new keybinding row's own save closes it; saving another row keeps its draft.
  const saveKeybinding = (input: ServerUpsertKeybindingInput, closesNewRow = false) => {
    if (
      !primaryEnvironment ||
      !connectedEnvironments.every((target) =>
        readEnvironmentScope(target.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    setSavingCommand(input.command);
    const payload: ServerUpsertKeybindingInput = {
      command: input.command,
      key: input.key.trim(),
      ...(input.when?.trim() ? { when: input.when.trim() } : {}),
      ...(input.replace ? { replace: input.replace } : {}),
    };
    void (async () => {
      const results = await Promise.all(
        connectedEnvironments.map((target) =>
          upsertKeybinding({ environmentId: target.environmentId, input: payload }),
        ),
      );
      setSavingCommand(null);
      const failed = results.find((result) => result._tag === "Failure");
      if (!failed) {
        if (closesNewRow) setIsAddingBinding(false);
        return;
      }
      if (!isAtomCommandInterrupted(failed)) {
        const error = squashAtomCommandFailure(failed);
        toastManager.add({
          title: gt`Unable to save keybinding`,
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, m) ?? error.message)
              : gt`The keybinding was not saved.`,
          type: "error",
        });
      }
    })();
  };

  const removeKeybinding = (row: KeybindingRow) => {
    if (
      !primaryEnvironment ||
      !connectedEnvironments.every((target) =>
        readEnvironmentScope(target.environmentId, AuthSettingsWriteScope),
      )
    )
      return;
    setSavingCommand(row.command);
    void (async () => {
      const results = await Promise.all(
        connectedEnvironments.map((target) =>
          removeKeybindingMutation({
            environmentId: target.environmentId,
            input: rowKeybindingTarget(row),
          }),
        ),
      );
      setSavingCommand(null);
      const result = results.find((entry) => entry._tag === "Failure") ?? results[0];
      if (result?._tag === "Failure" && !isAtomCommandInterrupted(result)) {
        const error = squashAtomCommandFailure(result);
        toastManager.add({
          title: gt`Unable to remove keybinding`,
          description:
            error instanceof Error
              ? (thrownErrorMessage(error, m) ?? error.message)
              : gt`The keybinding was not removed.`,
          type: "error",
        });
      }
    })();
  };

  const unassignKeybinding = (row: KeybindingRow) => {
    if (row.source !== "Default") return;
    saveKeybinding({
      command: row.command,
      key: row.key,
      when: "false",
      replace: rowKeybindingTarget(row),
    });
  };

  const resetKeybinding = (row: KeybindingRow) => {
    if (!row.defaultKey) return;
    saveKeybinding({
      command: row.command,
      key: row.defaultKey,
      when: row.defaultWhen.trim().length > 0 ? row.defaultWhen : undefined,
      replace: {
        command: row.command,
        key: row.key,
        ...(row.when.trim().length > 0 ? { when: row.when } : {}),
      },
    });
  };

  const cancelAdd = () => setIsAddingBinding(false);

  const rowActions: KeybindingRowActions = {
    allRows,
    variables: whenVariables,
    onSave: saveKeybinding,
    onReset: resetKeybinding,
    onUnassign: unassignKeybinding,
    onRemove: removeKeybinding,
  };

  return (
    <SettingsPageContainer>
      <SettingsSection
        {...searchableSetting("keybindings")}
        description={
          isElectron
            ? gt`System shortcuts may take priority. Choose another combination if a shortcut does not reach this app.`
            : gt`Browsers reserve some shortcuts for tabs and windows. Choose another combination or use the desktop app.`
        }
      >
        <div className="flex flex-wrap items-center gap-2 px-3 py-3 sm:px-4">
          <KeybindingsSearchInput query={query} onChange={setQuery} inputRef={searchInputRef} />
          <Select
            value={selectedGroup?.id ?? "all"}
            onValueChange={(value) => {
              if (value) setGroupId(value);
            }}
          >
            <SelectTrigger size="sm" className="w-full sm:w-40" aria-label={gt`Shortcut group`}>
              <SelectValue>{selectedGroup ? m(selectedGroup.title) : gt`All groups`}</SelectValue>
            </SelectTrigger>
            <SelectContent alignItemWithTrigger={false}>
              <SelectItem value="all">{gt`All groups`}</SelectItem>
              {allGroups.map((group) => (
                <SelectItem key={group.id} value={group.id}>
                  {m(group.title)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button
            type="button"
            variant="outline"
            size="multiline"
            className="max-w-full"
            disabled={isAddingBinding || !canWriteSettings}
            onClick={() => setIsAddingBinding(true)}
          >
            <PlusIcon aria-hidden className="size-4" />
            <T>Add keybinding</T>
          </Button>
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="outline"
                size="icon"
                disabled={!keybindingsConfigPath || !canOpenKeybindingsFile}
                onClick={openKeybindingsFile}
                aria-label={gt`Open keybindings.json`}
              >
                <FileJsonIcon aria-hidden className="size-4" />
              </Button>
            }
            label={
              <>
                <T>Open keybindings.json</T>
              </>
            }
          />
        </div>
      </SettingsSection>

      {!canWriteSettings ? (
        <p className="text-xs text-muted-foreground">
          {projectScoped
            ? gt`Environment-wide setting. Select All projects to change it.`
            : configPending
              ? gt`Loading…`
              : connectedEnvironments.length === 0
                ? gt`Connect an environment to change keybindings.`
                : gt`This connection can view keybindings but cannot change them.`}
        </p>
      ) : null}
      <div className="flex flex-col gap-8">
        {isAddingBinding && canWriteSettings ? (
          <SettingsGroup>
            <NewKeybindingSettingsRow
              commandOptions={commandOptions}
              allRows={allRows}
              variables={whenVariables}
              isSaving={savingCommand !== null}
              onSave={(input) => saveKeybinding(input, true)}
              onCancel={cancelAdd}
            />
          </SettingsGroup>
        ) : null}

        {shownGroups === null ? (
          <KeybindingsGroupsSkeleton />
        ) : shownGroups.length > 0 ? (
          <KeybindingsGroups
            groups={shownGroups}
            savingCommand={savingCommand}
            canWriteSettings={canWriteSettings}
            {...rowActions}
          />
        ) : (
          <SettingsGroup>
            <div className="space-y-3 px-4 py-8 text-center text-sm text-muted-foreground">
              <p role="status">
                <T>No keybindings match your search.</T>
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setGroupId("all");
                  searchInputRef.current?.focus();
                }}
              >
                <T>Show all keybindings</T>
              </Button>
            </div>
          </SettingsGroup>
        )}
      </div>
    </SettingsPageContainer>
  );
}
