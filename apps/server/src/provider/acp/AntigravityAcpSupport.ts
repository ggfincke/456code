import {
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import { ANTIGRAVITY_DEFAULT_MODEL } from "@t3tools/contracts/model";
import type { ProviderSendTurnInput } from "@t3tools/contracts/provider";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { AntigravityAuthMethod } from "@t3tools/contracts/settings";
import { directoryCandidateNames } from "@t3tools/shared/directoryEntries";
import type * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Predicate from "effect/Predicate";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as EffectAcpErrors from "effect-acp/errors";
import type * as EffectAcpSchema from "effect-acp/compat";

import {
  makeAntigravityStderrHandler,
  makeAntigravityStdoutTransform,
} from "../antigravityAuthSupport.ts";
import * as AcpSessionRuntime from "@t3tools/provider-acp/server/AcpSessionRuntime";
import {
  acpChangedPathsOfToolCall,
  acpChangeMayTouchGitFolder,
  acpPermissionDisposition,
  mergeAcpChangedPaths,
  unknownRecord,
  type AcpChangedPaths,
  type AcpOwnTempFiles,
  type AcpRuntimePolicy,
} from "@t3tools/provider-acp/server/clientPolicy";
import { parseSessionModeState } from "@t3tools/provider-acp/server/runtimeModel";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { T3_MCP_TOOL_NAMES } from "@t3tools/shared/t3McpToolPresentation";
import packageJson from "../../../package.json" with { type: "json" };
import { TOOL_CALL, TOOL_SEARCH } from "../../mcp/McpToolExposure.ts";
import { ANTIGRAVITY_PLUGIN_MANIFEST_PATHS } from "../Drivers/AntigravitySkills.ts";
import {
  antigravityModelOptions,
  antigravityServesT3Code,
  antigravitySessionMode,
  antigravityThinkingConfig,
  compareAntigravityVersions,
  legacyAntigravityFamily,
  OPEN_MODEL_ACCESS_RELEASE,
  parseAntigravityVersion,
} from "./AntigravityConfig.ts";
export {
  antigravityModelOptions,
  antigravityServesT3Code,
  antigravitySessionMode,
  antigravityThinkingConfig,
  legacyAntigravityFamily,
  OPEN_MODEL_ACCESS_RELEASE,
};
import {
  ANTIGRAVITY_EDIT_PATH_KEYS,
  COMMAND_LINE_TRUNCATED,
  extractAntigravityCommand,
  normalizeAntigravitySessionUpdate,
} from "./AntigravityProtocol.ts";
import { isReadOnlyShellCommand } from "./ReadOnlyShellCommand.ts";

export interface AntigravityAcpRuntimeInput extends Omit<
  AcpSessionRuntime.AcpSessionRuntimeOptions,
  | "authMethodId"
  | "authenticateEagerly"
  | "cancelBehavior"
  | "clientCapabilities"
  | "clientInfo"
  | "onStderr"
  | "resumeMethod"
  | "sessionMeta"
  | "transformSessionUpdate"
  | "transformStdout"
> {
  readonly childProcessSpawner: ChildProcessSpawner.ChildProcessSpawner["Service"];
  readonly onAuthorizationUrl?: (url: string) => Effect.Effect<void, EffectAcpErrors.AcpError>;
  /** Serve `fs/read_text_file` from T3 instead of the agent's native reader. */
  readonly clientFileReads?: boolean;
  readonly clientCapabilities?: AcpSessionRuntime.AcpSessionRuntimeOptions["clientCapabilities"];
  /** Conversational sessions only; helpers and probes leave the system prompt untouched. */
  readonly sessionSystemPromptAppend?: string;
  /** Client MCP servers whose tools the model sees directly instead of via `call_mcp_tool`. */
  readonly eagerMcpServers?: ReadonlyArray<string>;
  readonly authMethod?: AntigravityAuthMethod;
  /** Servers the profile's own config already loads; agy keeps a session copy as `<name>_<hash>`. */
  readonly profileMcpNames?: ReadonlyArray<string>;
}

// `agy acp` 1.5.0 steers a running turn with the next prompt; the 1.4 harness queues it.
const PROMPT_STEERING_RELEASE = [1, 5, 0] as const;
// `agy` 1.5.26 lazy-loads client MCP servers via `call_mcp_tool` unless `_meta` names them eager.
const EAGER_MCP_SERVERS_RELEASE = [1, 5, 26] as const;
// `agy` 1.5.30 fixed `agy acp` ignoring `permissions` rules in `settings.json`.
const PLAN_READ_ONLY_SANDBOX_RELEASE = [1, 5, 30] as const;

/** agy 1.5.30+ enforces permissions.deny/ask from settings.json in ACP sessions. */
export const antigravitySupportsPlanReadOnlySandbox = (
  version: string | null | undefined,
): boolean => {
  const parsed = parseAntigravityVersion(version);
  return (
    parsed !== undefined && compareAntigravityVersions(parsed, PLAN_READ_ONLY_SANDBOX_RELEASE) >= 0
  );
};
export const antigravitySteersWithPrompt = (
  initializeResult: EffectAcpSchema.InitializeResponse,
) => {
  const parsed = parseAntigravityVersion(initializeResult.agentInfo?.version);
  return parsed !== undefined && compareAntigravityVersions(parsed, PROMPT_STEERING_RELEASE) >= 0;
};

export const antigravityAppendsSystemPrompt = (
  initializeResult: EffectAcpSchema.InitializeResponse,
) => {
  const extension = initializeResult.agentCapabilities?._meta?.antigravity;
  return (
    Predicate.isObject(extension) &&
    Predicate.isObject(extension.systemPrompt) &&
    extension.systemPrompt.append === true
  );
};

export function antigravitySessionMeta(
  initializeResult: EffectAcpSchema.InitializeResponse,
  systemPromptAppend?: string,
  eagerMcpServers: ReadonlyArray<string> = [],
): EffectAcpSchema.NewSessionRequest["_meta"] | undefined {
  const version = parseAntigravityVersion(initializeResult.agentInfo?.version);
  const antigravity = {
    ...(systemPromptAppend !== undefined && antigravityAppendsSystemPrompt(initializeResult)
      ? { systemPrompt: { append: systemPromptAppend } }
      : {}),
    ...(eagerMcpServers.length > 0 &&
    version !== undefined &&
    compareAntigravityVersions(version, EAGER_MCP_SERVERS_RELEASE) >= 0
      ? { eagerMcpServers: [...eagerMcpServers] }
      : {}),
  };
  return Object.keys(antigravity).length > 0 ? { antigravity } : undefined;
}

// agy 1.5.29 dropped `oauth-business`; its Google sign-in now offers Gemini Enterprise itself.
export const antigravityAuthMethodId = (
  authMethod: AntigravityAuthMethod,
  initializeResult: EffectAcpSchema.InitializeResponse,
) =>
  authMethod === "oauth-business" &&
  initializeResult.authMethods !== undefined &&
  !initializeResult.authMethods.some((method) => method.id === authMethod)
    ? "oauth-personal"
    : authMethod;

export const makeAntigravityAcpRuntime = Effect.fn("makeAntigravityAcpRuntime")(function* (
  input: AntigravityAcpRuntimeInput,
): Effect.fn.Return<
  AcpSessionRuntime.AcpSessionRuntime["Service"],
  EffectAcpErrors.AcpError,
  SecureRandom.SecureRandom | Scope.Scope
> {
  const profileMcpNames = new Set(input.profileMcpNames);
  const withoutProfileMcp = <Options extends AcpSessionRuntime.AcpSessionActivationOptions>(
    options: Options,
  ): Options => {
    const filter = (servers: ReadonlyArray<EffectAcpSchema.McpServer> | undefined) =>
      servers?.filter((server) => !("name" in server && profileMcpNames.has(String(server.name))));
    return {
      ...options,
      ...(options.mcpServers === undefined ? {} : { mcpServers: filter(options.mcpServers) }),
      ...(options.acpMcpServers === undefined
        ? {}
        : { acpMcpServers: filter(options.acpMcpServers) }),
      ...(options.httpMcpServers === undefined
        ? {}
        : { httpMcpServers: filter(options.httpMcpServers) }),
    };
  };
  const context = yield* Layer.build(
    AcpSessionRuntime.layer({
      ...withoutProfileMcp(input),
      authMethodId: (initializeResult) =>
        antigravityAuthMethodId(input.authMethod ?? "oauth-personal", initializeResult),
      authenticateEagerly: true,
      resumeMethod: "resume",
      cancelBehavior: "wait-for-prompt",
      // agy 1.5.22 advertises no mcpCapabilities but accepts the user's HTTP MCP servers.
      acceptsUnadvertisedHttpMcp: true,
      clientInfo: { name: "t3-code", title: "456code", version: packageJson.version },
      sessionMeta: (initializeResult) =>
        antigravitySessionMeta(
          initializeResult,
          input.sessionSystemPromptAppend,
          input.eagerMcpServers,
        ),
      clientCapabilities: {
        ...input.clientCapabilities,
        // Advertising writes swaps the agent's diff edits for whole-file client_edit_file.
        fs: {
          readTextFile: input.clientFileReads === true,
          writeTextFile: false,
        },
        terminal: false,
      },
      transformStdout: makeAntigravityStdoutTransform(
        input.onAuthorizationUrl ? { onAuthorizationUrl: input.onAuthorizationUrl } : {},
      ),
      onStderr: makeAntigravityStderrHandler(
        input.onAuthorizationUrl ? { onAuthorizationUrl: input.onAuthorizationUrl } : {},
      ),
      transformSessionUpdate: normalizeAntigravitySessionUpdate,
    }).pipe(
      Layer.provide(
        Layer.succeed(ChildProcessSpawner.ChildProcessSpawner, input.childProcessSpawner),
      ),
    ),
  );
  const runtime = yield* Effect.service(AcpSessionRuntime.AcpSessionRuntime).pipe(
    Effect.provide(context),
  );
  if (profileMcpNames.size === 0) return runtime;
  return {
    ...runtime,
    newSession: (options) => runtime.newSession(options && withoutProfileMcp(options)),
    loadSession: (sessionId, options) =>
      runtime.loadSession(sessionId, options && withoutProfileMcp(options)),
    resumeSession: (sessionId, options) =>
      runtime.resumeSession(sessionId, options && withoutProfileMcp(options)),
    forkSession: (sessionId, options, meta) =>
      runtime.forkSession(sessionId, options && withoutProfileMcp(options), meta),
  };
});

export function antigravityPermissionMode(runtimeMode: RuntimeMode): string {
  switch (runtimeMode) {
    case "full-access":
      return "yolo";
    case "auto-accept-edits":
      return "auto_edit";
    case "auto":
      return "auto";
    case "approval-required":
      return "default";
  }
}

/** True when agy 1.5.30+ launched with `--cli_dir_name plan-readonly --sandbox` and confirmed OS sandbox support. */
export function antigravityHasVerifiedPlanReadOnlySandbox(input: {
  readonly armed: boolean;
  readonly started: Pick<
    AcpSessionRuntime.AcpSessionRuntimeStartResult,
    "initializeResult" | "sessionSetupResult"
  >;
}): boolean {
  if (!input.armed) return false;
  if (!antigravitySupportsPlanReadOnlySandbox(input.started.initializeResult.agentInfo?.version)) {
    return false;
  }
  const modeState = parseSessionModeState(input.started.sessionSetupResult);
  // agy withholds `auto` when the host lacks a working OS terminal sandbox.
  return modeState?.availableModes.some((mode) => mode.id === "auto") === true;
}

/**
 * The agy CLI rejects `yolo` and `auto_edit`, and sessions without native Auto reject `auto`.
 * Those stay in `default`, where it asks before acting and T3 answers from the live runtime
 * policy, so permission changes apply on the next turn without a restart.
 */
// Only calls that name T3's server: before agy 1.5.8 "Running <tool>" names no server, so another
// MCP server's tool of the same name would pass.
const ANTIGRAVITY_T3_MCP_TITLE = /^Run mcp_t3-code_(?<tool>[A-Za-z0-9_]+)\??$/;

// call_mcp_tool is the one call whose rawInput names a server and tool; in every other call
// rawInput is the tool's own arguments.
const ANTIGRAVITY_PROXIED_MCP_TITLE = /^MCP Tool (?<tool>[A-Za-z0-9_]+)\??$/;

const ANTIGRAVITY_PLAN_SAFE_T3_MCP_TOOLS: ReadonlySet<string> = new Set([
  TOOL_SEARCH,
  "ci_logs",
  "consult_models",
  "device_list",
  "device_screenshot",
  // The server itself keeps a fan-out read-only while Plan is on.
  "fan_out",
  "html_preview",
  "html_render",
  "list_issues",
  "list_scheduled_tasks",
  "list_thread_issues",
  "list_thread_pull_requests",
  "orchestrator_capabilities",
  "preview_status",
  "preview_wait_for",
  "pull_request_list",
  "pull_request_read",
  "read_issue",
  "read_pull_request_guide",
  "send_to_user",
  "t3_background_wait",
  "t3_environment_links",
  "t3_environment_read",
  "t3_mcp_servers_read",
  "t3_preview_list",
  "t3_project_list",
  "t3_project_read",
  "t3_submit_output",
  "t3_theme_read",
  "t3_thread_list",
  "t3_thread_read",
  "t3_thread_search",
  "t3_thread_wait",
  "t3_worktree_list",
  "t3_worktree_status",
  "task_cancel",
  "task_status",
]);

function parseDelegateTaskTarget(target: unknown): Record<string, unknown> | undefined | "invalid" {
  if (target === undefined || target === null) return undefined;
  const record = unknownRecord(target);
  if (record !== undefined) return record;
  if (typeof target === "string") {
    try {
      return unknownRecord(JSON.parse(target)) ?? "invalid";
    } catch {
      return "invalid";
    }
  }
  return "invalid";
}

function isPlanSafeDelegateTaskArgs(args: Record<string, unknown> | undefined): boolean {
  if (args === undefined) return false;
  if (args.isolation !== undefined && args.isolation !== null && args.isolation !== "shared") {
    return false;
  }
  const target = parseDelegateTaskTarget(args.target);
  if (target === "invalid") return false;
  if (target !== undefined) {
    const environmentId = target.environmentId;
    if (
      environmentId !== undefined &&
      environmentId !== null &&
      (typeof environmentId !== "string" || environmentId.trim().length > 0)
    ) {
      return false;
    }
  }
  return true;
}

function resolveAntigravityT3McpCall(
  request: EffectAcpSchema.RequestPermissionRequest,
): { readonly tool: string; readonly toolArgs: Record<string, unknown> | undefined } | undefined {
  const title = request.toolCall.title?.trim() ?? "";
  const rawInput = unknownRecord(request.toolCall.rawInput);
  const proxiedTool = ANTIGRAVITY_PROXIED_MCP_TITLE.exec(title)?.groups?.tool;
  let tool: string | undefined;
  let toolArgs: Record<string, unknown> | undefined;
  if (proxiedTool !== undefined) {
    if (rawInput?.ServerName !== "t3-code" || rawInput.ToolName !== proxiedTool) {
      return undefined;
    }
    tool = proxiedTool;
    toolArgs = unknownRecord(rawInput.Arguments);
  } else {
    if (typeof rawInput?.CommandLine === "string") return undefined;
    tool = ANTIGRAVITY_T3_MCP_TITLE.exec(title)?.groups?.tool;
    toolArgs = rawInput;
  }
  if (tool === undefined) return undefined;
  if (tool === TOOL_CALL) {
    const target = typeof toolArgs?.name === "string" ? toolArgs.name.trim() : "";
    if (
      target.length === 0 ||
      target === TOOL_CALL ||
      target === TOOL_SEARCH ||
      !T3_MCP_TOOL_NAMES.has(target)
    ) {
      return undefined;
    }
    return { tool: target, toolArgs: unknownRecord(toolArgs?.arguments) };
  }
  return T3_MCP_TOOL_NAMES.has(tool) || tool === TOOL_SEARCH ? { tool, toolArgs } : undefined;
}

function isPlanSafeAntigravityT3McpCall(call: {
  readonly tool: string;
  readonly toolArgs: Record<string, unknown> | undefined;
}): boolean {
  if (ANTIGRAVITY_PLAN_SAFE_T3_MCP_TOOLS.has(call.tool)) return true;
  return call.tool === "delegate_task" && isPlanSafeDelegateTaskArgs(call.toolArgs);
}

function isAntigravityMcpCall(request: EffectAcpSchema.RequestPermissionRequest): boolean {
  const title = request.toolCall.title?.trim() ?? "";
  return (
    unknownRecord(request.toolCall._meta)?.is_mcp_tool_call === true ||
    ANTIGRAVITY_T3_MCP_TITLE.test(title) ||
    ANTIGRAVITY_PROXIED_MCP_TITLE.test(title) ||
    /^Run mcp_/.test(title)
  );
}

function isAntigravityReadOnlyCommand(request: EffectAcpSchema.RequestPermissionRequest): boolean {
  if (isAntigravityMcpCall(request)) return false;
  let commandLine: string | undefined;
  if (request.subject?.type === "command") {
    commandLine = typeof request.subject.command === "string" ? request.subject.command : undefined;
  } else if (request.toolCall.kind === "execute") {
    commandLine = extractAntigravityCommand({ data: { rawInput: request.toolCall.rawInput } });
  }
  return (
    commandLine !== undefined &&
    !commandLine.endsWith(COMMAND_LINE_TRUNCATED) &&
    isReadOnlyShellCommand(commandLine)
  );
}

function hasAntigravitySandboxBypass(rawInput: Record<string, unknown> | undefined): boolean {
  if (rawInput === undefined) return false;
  return Object.entries(rawInput).some(
    ([key, value]) => /^bypass[_-]?sandbox$/i.test(key) && value !== undefined && value !== false,
  );
}

function isAntigravitySandboxedCommand(request: EffectAcpSchema.RequestPermissionRequest): boolean {
  if (isAntigravityMcpCall(request)) return false;
  if (request.toolCall.kind !== "execute") return false;
  const rawInput = unknownRecord(request.toolCall.rawInput);
  if (rawInput === undefined) return false;
  if (extractAntigravityCommand({ data: { rawInput } }) === undefined) return false;
  return !hasAntigravitySandboxBypass(rawInput);
}

/** Every path an edit request names, including agy's own argument names, which ACP does not list. */
function antigravityEditPaths(request: EffectAcpSchema.RequestPermissionRequest): AcpChangedPaths {
  const rawInput = unknownRecord(request.toolCall.rawInput);
  const nativePaths = ANTIGRAVITY_EDIT_PATH_KEYS.flatMap((key) =>
    rawInput?.[key] == null ? [] : [{ path: rawInput[key] }],
  );
  return mergeAcpChangedPaths(
    acpChangedPathsOfToolCall(request.toolCall),
    acpChangedPathsOfToolCall({ locations: nativePaths }),
  );
}

export function antigravityPermissionDisposition(
  policy: AcpRuntimePolicy,
  request: EffectAcpSchema.RequestPermissionRequest,
  options?: {
    readonly planReadOnlySandbox?: boolean;
    /** The live session does not list agy's own Auto, so agy asks before everything. */
    readonly sessionLacksAuto?: boolean;
    /** Set only when the live session offers agy's own Auto. */
    readonly ownTempFiles?: AcpOwnTempFiles | undefined;
  },
): ReturnType<typeof acpPermissionDisposition> {
  // Plan's sandbox arms without Auto, so only a session that offers Auto may skip its prompts.
  if (
    options?.sessionLacksAuto === true &&
    policy.runtimeMode === "auto" &&
    policy.interactionMode === "plan"
  ) {
    return antigravityPermissionDisposition(
      { ...policy, runtimeMode: "auto-accept-edits" },
      request,
      options,
    );
  }
  const disposition = acpPermissionDisposition(policy, request);
  if (disposition === "deny") return "deny";
  const unreviewed = policy.approvalPolicy === undefined || policy.approvalPolicy === "never";
  const isPlan = policy.interactionMode === "plan";
  // T3 authorizes its own MCP server; Plan narrows auto-approval to read-only and local-delegation tools.
  const t3McpCall =
    unreviewed &&
    (policy.runtimeMode === "auto" ||
      policy.runtimeMode === "auto-accept-edits" ||
      (isPlan && policy.runtimeMode === "full-access"))
      ? resolveAntigravityT3McpCall(request)
      : undefined;
  if (t3McpCall !== undefined && (!isPlan || isPlanSafeAntigravityT3McpCall(t3McpCall))) {
    return "allow";
  }
  const hasAllowOnce = request.options.some((option) => option.kind === "allow_once");
  const reads =
    request.subject?.type !== "command" &&
    (request.toolCall.kind === "read" ||
      request.toolCall.kind === "search" ||
      request.toolCall.kind === "think");
  // Auto (and Plan under Auto or Full access) runs reads, read-only shell commands, and
  // verified read-only sandbox commands unasked, without allow_always.
  // Commands explicitly bypassing a verified Plan read-only sandbox always ask.
  const bypassesPlanSandbox =
    isPlan &&
    options?.planReadOnlySandbox === true &&
    hasAntigravitySandboxBypass(unknownRecord(request.toolCall.rawInput));
  if (
    (policy.runtimeMode === "auto" || (isPlan && policy.runtimeMode === "full-access")) &&
    unreviewed &&
    hasAllowOnce &&
    (reads ||
      (!bypassesPlanSandbox && isAntigravityReadOnlyCommand(request)) ||
      (isPlan && options?.planReadOnlySandbox === true && isAntigravitySandboxedCommand(request)))
  ) {
    return "allow";
  }
  if (policy.runtimeMode !== "auto") return disposition;
  // Dropping the overrides keeps an approval policy or sandbox from allowing more than edits here.
  // Edits to Git's own folders ask, because T3 and the read-only rule run Git unasked.
  if (
    options?.sessionLacksAuto === true &&
    unreviewed &&
    hasAllowOnce &&
    !acpChangeMayTouchGitFolder(policy, acpChangedPathsOfToolCall(request.toolCall))
  ) {
    return acpPermissionDisposition(
      {
        ...policy,
        runtimeMode: "auto-accept-edits",
        approvalPolicy: undefined,
        sandboxPolicy: undefined,
      },
      request,
    );
  }
  // On macOS agy resolves /tmp to /private/tmp, then asks before a worker changes its own temp file.
  if (
    options?.ownTempFiles !== undefined &&
    options.sessionLacksAuto !== true &&
    !isPlan &&
    unreviewed &&
    hasAllowOnce &&
    request.toolCall.kind === "edit" &&
    request.subject?.type !== "command" &&
    !isAntigravityMcpCall(request) &&
    options.ownTempFiles.ownsAll(policy, antigravityEditPaths(request))
  ) {
    return "allow";
  }
  // agy's Auto has already reviewed what it sends; the user decides unless the sandbox forbids it.
  return "ask";
}

/** The runtime mode an Antigravity session mode grants; the inverse of `antigravityPermissionMode`. */
export function antigravityRuntimeModeForSessionMode(modeId: string): RuntimeMode | undefined {
  switch (modeId) {
    case "yolo":
      return "full-access";
    case "auto_edit":
      return "auto-accept-edits";
    case "auto":
      return "auto";
    case "default":
      return "approval-required";
    default:
      return undefined;
  }
}

function resolveAntigravityModel(input: {
  readonly configOptions: ReadonlyArray<EffectAcpSchema.SessionConfigOption>;
  readonly model: string | null | undefined;
  readonly defaultModel?: string | undefined;
}): string | undefined {
  if (input.model && input.model !== ANTIGRAVITY_DEFAULT_MODEL) return input.model;
  if (!input.defaultModel) return undefined;
  const listed = antigravityModelOptions(input.configOptions).map((option) => option.value);
  // A 1.3 ID also sets a thinking level, so the alias selects the family the picker shows.
  return listed.includes(input.defaultModel)
    ? input.defaultModel
    : legacyAntigravityFamily(listed, input.defaultModel);
}

/** Never replace a saved selection with the default returned by a cold resume. */
export const applyAntigravityAcpModelSelection = Effect.fn("applyAntigravityAcpModelSelection")(
  function* <E>(input: {
    readonly runtime: Pick<
      AcpSessionRuntime.AcpSessionRuntime["Service"],
      "getConfigOptions" | "setConfigOption"
    >;
    readonly model: string | null | undefined;
    readonly defaultModel?: string | undefined;
    readonly mapError: (cause: EffectAcpErrors.AcpError) => E;
  }): Effect.fn.Return<string | undefined, E> {
    const configOptions = yield* input.runtime.getConfigOptions;
    const modelConfig = configOptions.find((option) => option.id === "model");
    const current = modelConfig?.type === "select" ? modelConfig.currentValue : undefined;
    const resolved = resolveAntigravityModel({
      configOptions,
      model: input.model,
      defaultModel: input.defaultModel,
    });
    if (resolved === undefined) return current;
    // An offline resume can return no setup. A missing selector is different from a stale model list.
    if (modelConfig === undefined) {
      return yield* Effect.fail(
        input.mapError(
          EffectAcpErrors.AcpRequestError.invalidParams(
            "Antigravity returned no model settings for this session. Reconnect and retry the turn.",
          ),
        ),
      );
    }
    const listed = antigravityModelOptions(configOptions).map((option) => option.value);
    const unlisted = !listed.includes(resolved);
    yield* input.runtime
      .setConfigOption("model", resolved, {
        // A live session keeps the list it opened with, so agy decides on models added since.
        allowUnlistedValue: unlisted,
        // agy can advertise a current model it has not bound yet, and then fails the first prompt.
        resendCurrentValue: true,
      })
      .pipe(Effect.mapError(input.mapError));
    return unlisted ? (legacyAntigravityFamily(listed, resolved) ?? resolved) : resolved;
  },
);

const IMAGE_MIME_TYPES = new Set(["image/bmp", "image/jpeg", "image/png", "image/webp"]);
const AUDIO_MIME_TYPES = new Set([
  "audio/aac",
  "audio/flac",
  "audio/mp3",
  "audio/mpeg",
  "audio/mp4",
  "audio/m4a",
  "audio/x-m4a",
  "audio/ogg",
  "audio/wav",
  "audio/x-wav",
  "audio/webm",
]);
const ANTIGRAVITY_MAX_AUDIO_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const TEXT_MIME_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/javascript",
  "application/typescript",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/x-sh",
]);
const TEXT_FILE_EXTENSIONS = new Set([
  ".txt",
  ".md",
  ".mdx",
  ".json",
  ".jsonl",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".csv",
  ".tsv",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".html",
  ".css",
  ".scss",
  ".less",
  ".py",
  ".rs",
  ".go",
  ".java",
  ".kt",
  ".swift",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".hpp",
  ".cs",
  ".rb",
  ".php",
  ".sh",
  ".bash",
  ".zsh",
  ".sql",
  ".graphql",
  ".svelte",
  ".vue",
  ".log",
  ".diff",
  ".patch",
  ".ini",
  ".conf",
]);
const ANTIGRAVITY_MAX_TEXT_ATTACHMENT_BYTES = 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = PROVIDER_SEND_TURN_MAX_FILE_BYTES;
// agy rejects a prompt whose decoded image and audio data exceeds 30 MiB (-32602).
const ANTIGRAVITY_MAX_INLINE_MEDIA_BYTES = 30 * 1024 * 1024;

export const buildAntigravityPrompt = Effect.fn("buildAntigravityPrompt")(function* (input: {
  readonly input: ProviderSendTurnInput["input"];
  readonly attachments: ProviderSendTurnInput["attachments"];
  readonly resolveAttachmentPath: (
    attachment: NonNullable<ProviderSendTurnInput["attachments"]>[number],
  ) => string | null;
  readonly promptCapabilities: EffectAcpSchema.AgentCapabilities["promptCapabilities"];
}): Effect.fn.Return<
  ReadonlyArray<EffectAcpSchema.ContentBlock>,
  EffectAcpErrors.AcpError,
  FileSystem.FileSystem | Path.Path
> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const blocks: Array<EffectAcpSchema.ContentBlock> = [];
  const text = input.input?.trim();
  if (text) blocks.push({ type: "text", text });
  let totalBytes = 0;
  let inlineMediaBytes = 0;

  for (const attachment of input.attachments ?? []) {
    const isPastedText =
      attachment.type === "file" &&
      "source" in attachment &&
      attachment.source?._tag === "pasted-text";
    // The text already carries the path; keep folded pastes lazy so agents can search without embedding the whole file.
    const mimeType = attachment.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    const image = attachment.type === "image" && IMAGE_MIME_TYPES.has(mimeType);
    const audio = attachment.type === "file" && AUDIO_MIME_TYPES.has(mimeType);
    const pdf = attachment.type === "file" && mimeType === "application/pdf";
    const textFile =
      attachment.type === "file" &&
      (mimeType.startsWith("text/") ||
        TEXT_MIME_TYPES.has(mimeType) ||
        TEXT_FILE_EXTENSIONS.has(path.extname(attachment.name).toLowerCase()));
    const isPathOnly =
      (attachment.type === "image" && (!image || input.promptCapabilities?.image !== true)) ||
      (attachment.type === "file" &&
        (isPastedText ||
          (audio
            ? input.promptCapabilities?.audio !== true
            : !(pdf || textFile) || input.promptCapabilities?.embeddedContext !== true)));
    const attachmentPath = input.resolveAttachmentPath(attachment);
    if (!attachmentPath) {
      return yield* EffectAcpErrors.AcpRequestError.invalidParams(
        `Invalid attachment '${attachment.name}'.`,
      );
    }
    const info = yield* fileSystem
      .stat(attachmentPath)
      .pipe(
        Effect.mapError(() =>
          EffectAcpErrors.AcpRequestError.invalidParams(
            `Could not read attachment '${attachment.name}'.`,
          ),
        ),
      );
    if (info.type !== "File") {
      return yield* EffectAcpErrors.AcpRequestError.invalidParams(
        `Could not read attachment '${attachment.name}'.`,
      );
    }
    if (isPathOnly) continue;
    const size = Number(info.size);
    const limit = image
      ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
      : audio
        ? ANTIGRAVITY_MAX_AUDIO_ATTACHMENT_BYTES
        : pdf
          ? MAX_TOTAL_ATTACHMENT_BYTES
          : ANTIGRAVITY_MAX_TEXT_ATTACHMENT_BYTES;
    if (
      attachment.type === "file" &&
      (size > limit || totalBytes + size > MAX_TOTAL_ATTACHMENT_BYTES)
    ) {
      continue;
    }
    // The prompt text already lists the path, so media past agy's budget stays path-only.
    if (
      (image || audio) &&
      size <= limit &&
      inlineMediaBytes + size > ANTIGRAVITY_MAX_INLINE_MEDIA_BYTES
    ) {
      continue;
    }
    totalBytes += size;
    if (size > limit || totalBytes > MAX_TOTAL_ATTACHMENT_BYTES) {
      return yield* EffectAcpErrors.AcpRequestError.invalidParams(
        `Image '${attachment.name}' is too large. Antigravity accepts images up to 10 MiB and 50 MiB of native attachments per message.`,
      );
    }
    const uri = yield* path.toFileUrl(attachmentPath).pipe(
      Effect.map((url) => url.href),
      Effect.mapError(() =>
        EffectAcpErrors.AcpRequestError.invalidParams(`Invalid attachment '${attachment.name}'.`),
      ),
    );
    if (pdf) {
      blocks.push({ type: "resource_link", uri, name: attachment.name, mimeType, size });
      continue;
    }
    const bytes = yield* fileSystem.stream(attachmentPath, { bytesToRead: limit + 1 }).pipe(
      Stream.runCollect,
      Effect.map((chunks) => Buffer.concat(chunks)),
      Effect.mapError(() =>
        EffectAcpErrors.AcpRequestError.invalidParams(
          `Could not read attachment '${attachment.name}'.`,
        ),
      ),
    );
    totalBytes += bytes.length - size;
    if (image || audio) inlineMediaBytes += bytes.length;
    if (
      bytes.length > limit ||
      totalBytes > MAX_TOTAL_ATTACHMENT_BYTES ||
      inlineMediaBytes > ANTIGRAVITY_MAX_INLINE_MEDIA_BYTES
    ) {
      return yield* EffectAcpErrors.AcpRequestError.invalidParams(
        `Attachment '${attachment.name}' changed while being read and is too large.`,
      );
    }
    if (image) {
      blocks.push({
        type: "image",
        data: Buffer.from(bytes).toString("base64"),
        mimeType: imageMimeTypeFromBytes(bytes) ?? mimeType,
      });
    } else if (audio) {
      blocks.push({ type: "audio", data: Buffer.from(bytes).toString("base64"), mimeType });
    } else {
      const encoding =
        bytes[0] === 0xff && bytes[1] === 0xfe
          ? "UTF-16LE"
          : bytes[0] === 0xfe && bytes[1] === 0xff
            ? "UTF-16BE"
            : "UTF-8";
      const decoded = Option.liftThrowable((data: Uint8Array) =>
        new TextDecoder(encoding, { fatal: true }).decode(data),
      )(bytes);
      // Other encodings and binary data stay path-only so the agent reads them with its own tools.
      if (Option.isNone(decoded) || decoded.value.includes("\0")) {
        totalBytes -= bytes.length;
        continue;
      }
      blocks.push({ type: "resource", resource: { uri, mimeType, text: decoded.value } });
    }
  }
  if (blocks.length === 0) {
    return yield* EffectAcpErrors.AcpRequestError.invalidParams(
      "A turn requires text or supported attachments.",
    );
  }
  return blocks;
});

const decodeAntigravityMcpConfig = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      mcpServers: Schema.Record(
        Schema.String,
        Schema.Struct({ disabled: Schema.optional(Schema.Boolean) }),
      ),
    }),
  ),
);

const decodeAntigravityPluginPreferences = Schema.decodeEffect(
  Schema.fromJsonString(
    Schema.Struct({
      plugins: Schema.optional(
        Schema.Record(Schema.String, Schema.Struct({ enabled: Schema.optional(Schema.Boolean) })),
      ),
    }),
  ),
);

const decodeAntigravityPluginManifest = Schema.decodeEffect(
  Schema.fromJsonString(Schema.Struct({ disabled: Schema.optional(Schema.Boolean) })),
);

// agy skips a plugin without a manifest, with one that does not parse, or with
// `"disabled": true` unless config.json enables it.
const isAntigravityPluginLoaded = Effect.fn("isAntigravityPluginLoaded")(function* (
  pluginDirectory: string,
  enabled: boolean | undefined,
) {
  if (enabled === false) return false;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  for (const segments of ANTIGRAVITY_PLUGIN_MANIFEST_PATHS) {
    const raw = yield* fs
      .readFileString(path.join(pluginDirectory, ...segments))
      .pipe(Effect.option);
    if (Option.isNone(raw)) continue;
    const manifest = yield* decodeAntigravityPluginManifest(raw.value.replace(/^\uFEFF/, "")).pipe(
      Effect.option,
    );
    return Option.isSome(manifest) && (manifest.value.disabled !== true || enabled === true);
  }
  return false;
});

const readEnabledMcpNames = Effect.fn("readEnabledMcpNames")(function* (configFile: string) {
  const fs = yield* FileSystem.FileSystem;
  const config = yield* fs
    .readFileString(configFile)
    .pipe(Effect.flatMap(decodeAntigravityMcpConfig), Effect.option);
  if (Option.isNone(config)) return [];
  return Object.entries(config.value.mcpServers)
    .filter(([, server]) => server.disabled !== true)
    .map(([name]) => name);
});

export const readAntigravityProfileMcpNames = Effect.fn("readAntigravityProfileMcpNames")(
  function* (profileDirectory: string) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const configDirectory = path.join(profileDirectory, "config");
    const names = yield* readEnabledMcpNames(path.join(configDirectory, "mcp_config.json"));

    const pluginsDirectory = path.join(configDirectory, "plugins");
    const plugins = yield* fs.readDirectoryEntries(pluginsDirectory).pipe(
      Effect.map(directoryCandidateNames),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
    if (plugins.length === 0) return names;
    const preferences = yield* fs
      .readFileString(path.join(configDirectory, "config.json"))
      .pipe(Effect.flatMap(decodeAntigravityPluginPreferences), Effect.option);
    const pluginPreferences = Option.isSome(preferences) ? preferences.value.plugins : undefined;
    for (const plugin of plugins.toSorted()) {
      const pluginDirectory = path.join(pluginsDirectory, plugin);
      if (
        !(yield* isAntigravityPluginLoaded(pluginDirectory, pluginPreferences?.[plugin]?.enabled))
      ) {
        continue;
      }
      // agy reports a plugin's server as `<plugin>_<server>` in GetMcpServerStates.
      const pluginNames = yield* readEnabledMcpNames(path.join(pluginDirectory, "mcp_config.json"));
      names.push(...pluginNames.map((name) => `${plugin}_${name}`));
    }
    return names;
  },
);

const AntigravityMcpStates = Schema.Struct({
  states: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        spec: Schema.Struct({ serverName: Schema.String }),
        status: Schema.String,
      }),
    ),
  ),
});

const terminalProfileMcpStatuses = new Set([
  "MCP_SERVER_STATUS_READY",
  "MCP_SERVER_STATUS_ERROR",
  "MCP_SERVER_STATUS_DISABLED_BY_ADMIN",
]);

const PROFILE_MCP_EARLY_POLL_DELAYS: ReadonlyArray<Duration.Duration> = [
  Duration.millis(25),
  Duration.millis(50),
  Duration.millis(75),
  Duration.millis(100),
  Duration.millis(125),
  Duration.millis(125),
];
const PROFILE_MCP_STEADY_POLL_DELAY = Duration.millis(250);

// Poll shortly after session setup so fast servers do not sit through a 250ms tick,
// while staying aligned to 250ms/500ms boundaries before settling to the 250ms cadence.
export const antigravityProfileMcpPollSchedule = Schedule.spaced(
  PROFILE_MCP_STEADY_POLL_DELAY,
).pipe(
  Schedule.modifyDelay(({ attempt, duration }) =>
    Effect.succeed(PROFILE_MCP_EARLY_POLL_DELAYS[attempt - 1] ?? duration),
  ),
);

// agy registers profile MCP tools asynchronously. The language server in this process knows
// which servers have settled; the shared schema cache belongs to the whole profile.
export const waitForAntigravityProfileMcpServers = Effect.fn("waitForAntigravityProfileMcpServers")(
  function* (profileDirectory: string, logFile: string) {
    const fs = yield* FileSystem.FileSystem;
    const names = yield* readAntigravityProfileMcpNames(profileDirectory);
    if (names.length === 0) return;

    const log = yield* fs.readFileString(logFile).pipe(Effect.option);
    if (Option.isNone(log)) return;
    const port = Number(
      /^I.* server\.go:\d+\] Language server listening on random port at (\d+) for HTTP\r?$/m.exec(
        log.value,
      )?.[1],
    );
    if (!Number.isInteger(port) || port < 1 || port > 65_535) return;

    const settled = HttpClient.post(
      `http://127.0.0.1:${port}/exa.language_server_pb.LanguageServerService/GetMcpServerStates`,
      {
        headers: { "Connect-Protocol-Version": "1" },
        body: HttpBody.text("{}", "application/json"),
      },
    ).pipe(
      Effect.flatMap(HttpClientResponse.filterStatusOk),
      Effect.flatMap(HttpClientResponse.schemaBodyJson(AntigravityMcpStates)),
      Effect.map(({ states = [] }) => {
        const complete = new Set(
          states
            .filter(({ status }) => terminalProfileMcpStatuses.has(status))
            .map(({ spec }) => spec.serverName),
        );
        return names.every((name) => complete.has(name));
      }),
      Effect.orElseSucceed(() => true),
    );
    yield* settled.pipe(
      Effect.repeat({ schedule: antigravityProfileMcpPollSchedule, while: (ready) => !ready }),
      Effect.timeoutOption("10 seconds"),
      Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      Effect.provide(FetchHttpClient.layer),
    );
  },
);
