// apps/server/vite.config.ts
// configures the server build and its focused tests
import "vite-plus/test/config";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- tsdown embeds the server assets as source text.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- tsdown needs the asset path when it reads this config.
import * as NodePath from "node:path";
import { defineConfig, mergeConfig } from "vite-plus";

import baseConfig from "../../vite.config.ts";
import rootPackageJson from "../../package.json" with { type: "json" };
import { WeightedShardSequencer } from "./src/testUtils/weightedShardSequencer.ts";

// NSIS install time tracks file count, not bytes.
import { cliAssets } from "../../scripts/lib/cli-assets.ts";
import {
  isExternalCliDependency,
  shouldBundleCliDependency,
} from "../../scripts/lib/cli-external-packages.ts";

export { shouldBundleCliDependency };

const sourceDir = NodePath.join(import.meta.dirname, "src");
const serverAssets = Object.fromEntries(
  NodeFS.globSync("**/*.raw.{html,js,mjs,cjs}", { cwd: sourceDir })
    .sort()
    .map((file) => [
      file.replaceAll("\\", "/"),
      NodeFS.readFileSync(NodePath.join(sourceDir, file), "utf8"),
    ]),
);

// tsdown SEA needs one chunk (sourcemaps count) and Node >=25.7, so package separately.
// "bundle" emits the embedded CLI. "1" builds dist-exe/t3 from the bootstrap.
const packMode = process.env.T3CODE_PACK_EXE;
const packBootstrap = packMode === "1";
const packExecutable = packBootstrap || packMode === "bundle";
const cliAssetDir = process.env.T3CODE_CLI_ASSET_DIR ?? "";
if (packExecutable && !cliAssetDir) throw new Error("Build the executable with build:exe.");
const bundledOfficeEngines = new Set<string>();
const SEA_TARGETS = {
  "darwin-arm64": { platform: "darwin", arch: "arm64" },
  "darwin-x64": { platform: "darwin", arch: "x64" },
  "linux-x64": { platform: "linux", arch: "x64" },
  "win-arm64": { platform: "win", arch: "arm64" },
  "win-x64": { platform: "win", arch: "x64" },
} as const;
const packExecutableTarget = process.env.T3CODE_PACK_EXE_TARGET?.trim();
const cliNodeVersion = rootPackageJson.engines.node;
if (packExecutable && !packExecutableTarget && process.versions.node !== cliNodeVersion) {
  throw new Error(
    `Native CLI executables must be built with Node ${cliNodeVersion}; running ${process.versions.node}.`,
  );
}
if (packExecutableTarget && !Object.hasOwn(SEA_TARGETS, packExecutableTarget)) {
  throw new Error(
    `T3CODE_PACK_EXE_TARGET must be one of ${Object.keys(SEA_TARGETS).join(", ")}, got "${packExecutableTarget}".`,
  );
}
const packExecutableTargets = packExecutableTarget
  ? [
      {
        ...SEA_TARGETS[packExecutableTarget as keyof typeof SEA_TARGETS],
        nodeVersion: cliNodeVersion,
      },
    ]
  : undefined;

// The root config's `projects` route repo-root runs to package configs,
// including this one. Inheriting them would make this config a container.
const { projects: _rootTestProjects, ...baseTestConfig } = baseConfig.test ?? {};
// Workspace cache configuration is invalid on a package config.
const { run: _rootRunConfig, ...basePackageConfig } = baseConfig;

export default mergeConfig(
  { ...basePackageConfig, test: baseTestConfig },
  defineConfig({
    run: {
      tasks: {
        dev: {
          // the parallel dev runner starts dependencies concurrently, but the server imports built snapshots at startup.
          command: "vp run --filter @456code/cartographer-core build && node scripts/dev.ts",
          cache: false,
        },
        test: {
          command: "vp test run",
          dependsOn: ["@456code/cartographer-core#build"],
          cache: false,
        },
        build: {
          command: "node scripts/cli.ts build",
          dependsOn: ["@456code/cartographer-core#build", "@456code/web#build"],
          cache: false,
        },
      },
    },
    pack: {
      plugins: [
        {
          // 456code launches the user's Copilot CLI. The SDK's in-process runtime is unused, and
          // it imports koffi, which a single executable cannot load.
          name: "t3code:copilot-in-process-runtime",
          load: {
            filter: { id: /copilot-sdk[\\/]dist[\\/]ffiRuntimeHost\.js$/ },
            handler: () => ({ code: "export const FfiRuntimeHost = undefined;", moduleType: "js" }),
          },
        },
        {
          // The web client beside the bundle already ships these engines.
          name: "t3code:office-engines",
          transform: {
            filter: { id: /@betteroffice/, code: /_bg\.wasm/ },
            handler: (source) => ({
              map: null,
              code: source.replaceAll(
                /new URL\("\.\/generated\/(?:edit\/)?((?:docx_edit|pptx_wasm|xlsx_wasm)_bg)\.wasm",import\.meta\.url\)/g,
                (_, engine: string) => {
                  bundledOfficeEngines.add(engine);
                  const assets = 'new URL("./client/assets/",import.meta.url)';
                  return `new URL(process.getBuiltinModule("node:fs").readdirSync(${assets}).find((name)=>name.startsWith("${engine}-")),${assets})`;
                },
              ),
            }),
          },
          buildEnd() {
            if (!packBootstrap && bundledOfficeEngines.size !== 3)
              this.error("BetterOffice changed how it locates its engines.");
          },
        },
      ],
      // SEA embeds one entry; expose the workers as hidden subcommands.
      // Desktop precompiles server.mjs. Shared chunks can also be named server-<hash>.mjs.
      entry: packBootstrap
        ? ["src/bin.ts"]
        : packExecutable
          ? ["src/binMain.ts"]
          : [
              "src/bin.ts",
              "src/claude-history-worker.ts",
              "src/cartographerWorker.ts",
              "src/server.ts",
            ],
      outDir: packBootstrap ? "dist-exe" : packExecutable ? cliAssetDir : "dist",
      // Cartographer's bundled TypeScript parser reads CommonJS file globals.
      // Use the bundler's ESM shims for the Node/desktop worker output.
      shims: !packExecutable,
      sourcemap: !packExecutable,
      // V8 keeps every loaded module's source resident.
      minify: true,
      clean: true,
      outputOptions: {
        // One non-ASCII character makes V8 store a chunk's whole source as UTF-16.
        charset: "ascii",
        keepNames: true,
        // The SEA main can only resolve built-ins; bin.ts serves the CLI's chunks from SEA assets.
        ...(packBootstrap ? { codeSplitting: false } : {}),
      },
      ...(packBootstrap
        ? {
            exe: {
              fileName: "t3",
              outDir: "dist-exe",
              ...(packExecutableTargets ? { targets: packExecutableTargets } : {}),
              // Node SEA useCodeCache breaks import(), which the server needs.
              seaConfig: {
                useCodeCache: false,
                // The bootstrap loads the embedded CLI with require(esm).
                execArgv: ["--require-module"],
                assets: cliAssets(cliAssetDir),
              },
            },
          }
        : {}),
      // jsonc-parser's UMD main requires its own files at runtime, which the bundle cannot follow.
      alias: { "jsonc-parser": "jsonc-parser/lib/esm/main.js" },
      deps: {
        // alwaysBundle=false has no opinion; neverBundle must retain transitive native acceleration.
        alwaysBundle: (id: string) => id !== "dependency-cruiser" && shouldBundleCliDependency(id),
        neverBundle: (id: string) =>
          id === "dependency-cruiser" ||
          (packBootstrap && id === "./binMain.ts") ||
          isExternalCliDependency(id),
        onlyBundle: false,
      },
      banner: {
        js: "#!/usr/bin/env node\n",
      },
      define: {
        __T3CODE_SERVER_ASSETS__: JSON.stringify(serverAssets),
      },
    },
    test: {
      // Adds to the root config's include, which already covers this package.
      include: ["../../tests/apps/server/**/*.{test,spec,story}.?(c|m)[jt]s?(x)"],

      // Parallel sqlite/git/worktree/orchestration tests introduce load-sensitive flakes.
      fileParallelism: false,
      sequence: { sequencer: WeightedShardSequencer },
      setupFiles: [
        "./src/testUtils/gitConfig.setup.ts",
        "./src/testUtils/managedServiceEnv.setup.ts",
      ],
      hookTimeout: 120_000,
      testTimeout: 120_000,
    },
  }),
);
