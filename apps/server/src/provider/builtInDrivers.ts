// apps/server/src/provider/builtInDrivers.ts
// registers upstream providers and the coral fork extension
import { CopilotDriver, type CopilotDriverEnv } from "@456code/provider-copilot/server";
import { CoralDriver, type CoralDriverEnv } from "./Drivers/CoralDriver.ts";
import {
  AcpRegistryDriver,
  type AcpRegistryDriverEnv,
} from "@456code/provider-acp-registry/server/driver";
import { AntigravityDriver, type AntigravityDriverEnv } from "./Drivers/AntigravityDriver.ts";
import { ClaudeDriver, type ClaudeDriverEnv } from "./Drivers/ClaudeDriver.ts";
import { CodexDriver, type CodexDriverEnv } from "./Drivers/CodexDriver.ts";
import { OpenCodeDriver, type OpenCodeDriverEnv } from "@456code/provider-opencode/server/driver";
import { MuseDriver, type MuseDriverEnv } from "@456code/provider-muse/server/driver";
import type {
  AnyProviderDriver,
  ProviderUsageReaderEnv,
} from "@456code/provider-core/server/driver";

export type BuiltInDriversEnv =
  | CopilotDriverEnv
  | CoralDriverEnv
  | AcpRegistryDriverEnv
  | AntigravityDriverEnv
  | ClaudeDriverEnv
  | CodexDriverEnv
  | OpenCodeDriverEnv
  | MuseDriverEnv;

export const BUILT_IN_DRIVERS: ReadonlyArray<AnyProviderDriver<BuiltInDriversEnv>> = [
  CodexDriver,
  ClaudeDriver,
  CoralDriver,
  CopilotDriver,
  OpenCodeDriver,
  AntigravityDriver,
  MuseDriver,
  AcpRegistryDriver,
];

export type BuiltInUsageReadersEnv =
  | ProviderUsageReaderEnv<typeof ClaudeDriver>
  | ProviderUsageReaderEnv<typeof CodexDriver>
  | ProviderUsageReaderEnv<typeof CoralDriver>
  | ProviderUsageReaderEnv<typeof CopilotDriver>
  | ProviderUsageReaderEnv<typeof OpenCodeDriver>
  | ProviderUsageReaderEnv<typeof AntigravityDriver>
  | ProviderUsageReaderEnv<typeof MuseDriver>;

/** Order matters: aggregation keeps the first duplicate record. */
export const BUILT_IN_USAGE_DRIVERS: ReadonlyArray<
  AnyProviderDriver<BuiltInDriversEnv, BuiltInUsageReadersEnv>
> = [
  ClaudeDriver,
  CodexDriver,
  CoralDriver,
  CopilotDriver,
  OpenCodeDriver,
  MuseDriver,
  AntigravityDriver,
];
