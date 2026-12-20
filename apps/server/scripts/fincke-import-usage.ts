// apps/server/scripts/fincke-import-usage.ts
// builds usage-archive.json from archived Claude, Codex & OpenCode history directories
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a one-off CLI script.
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { writeFileStringAtomically } from "@t3tools/shared/atomicWrite";
import type { TranscriptUsageFormat, UsageRecord } from "@t3tools/provider-core/server/usage";
import * as Effect from "effect/Effect";

import { readOpenCodeUsage } from "../../../packages/provider-opencode/src/server/usage.ts";
import { readFlattenedRollouts } from "../src/fincke/flattenedRollouts.ts";
import { encodeUsageArchiveFile, UsageArchiveBuilder } from "../src/fincke/usageArchive.ts";
import { claudeUsageFormat } from "../src/provider/Drivers/claudeUsage.ts";
import { codexUsageFormat } from "../src/provider/Drivers/codexUsage.ts";
import { listTranscriptFiles, readTranscriptRecords } from "../src/usage/usageTranscriptReader.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    claude: { type: "string", multiple: true, default: [] },
    codex: { type: "string", multiple: true, default: [] },
    opencode: { type: "string", multiple: true, default: [] },
    out: { type: "string" },
  },
});
if (
  values.out === undefined ||
  values.claude.length + values.codex.length + values.opencode.length === 0
) {
  throw new Error(
    "usage: --claude <dir>... --codex <dir>... --opencode <dir>... --out <usage-archive.json>",
  );
}
const out = NodePath.resolve(values.out);

// prompt history and session indexes sit beside transcripts & hold no usage
const isTranscript = (path: string) =>
  !/^(\._.*|history\.jsonl|session_index\.jsonl|files\.jsonl)$/.test(NodePath.basename(path));

async function listTranscripts(dir: string): Promise<readonly string[]> {
  const { files, failedPaths } = await listTranscriptFiles([NodePath.resolve(dir)], 0);
  const transcripts = files.map((file) => file.path).filter(isTranscript);
  // an incomplete archive would look complete, so nothing is written past a failure
  if (failedPaths > 0) throw new Error(`${failedPaths} path(s) under ${dir} could not be read`);
  if (transcripts.length === 0) throw new Error(`no transcripts under ${dir}`);
  return transcripts;
}

async function readRecords<State>(
  path: string,
  format: TranscriptUsageFormat<State>,
): Promise<readonly UsageRecord[]> {
  const read = await readTranscriptRecords(path, format);
  if (read === null) throw new Error(`could not read ${path}`);
  return [...read.records, ...read.tailRecords];
}

async function addDirectory<State>(
  builder: UsageArchiveBuilder,
  dir: string,
  format: TranscriptUsageFormat<State>,
): Promise<readonly string[]> {
  const transcripts = await listTranscripts(dir);
  for (const path of transcripts) builder.addFile(await readRecords(path, format));
  // oxlint-disable-next-line effecttsgo/global-console -- a one-off CLI script reports to stdout.
  console.log(`${transcripts.length} files read from ${dir}`);
  return transcripts;
}

Effect.gen(function* () {
  const builder = new UsageArchiveBuilder();
  const recovery = yield* Effect.promise(async () => {
    for (const dir of values.claude) await addDirectory(builder, dir, claudeUsageFormat);
    const rollouts: string[] = [];
    for (const dir of values.codex) {
      rollouts.push(...(await addDirectory(builder, dir, codexUsageFormat)));
    }
    const recovered = await readFlattenedRollouts(rollouts, readRecords);
    for (const records of recovered) builder.addFile(records);
    const requests = recovered.reduce((sum, records) => sum + records.length, 0);
    return { files: recovered.length, requests };
  });
  yield* Effect.log(
    `${recovery.requests} requests recovered from ${recovery.files} flattened rollouts`,
  );
  for (const dir of values.opencode) {
    const read = yield* readOpenCodeUsage(NodePath.resolve(dir), 0);
    if (read.error || read.missing) throw new Error(`could not read OpenCode history in ${dir}`);
    for (const { records } of read.files) builder.addFile(records);
    const found = read.files.reduce((sum, { records }) => sum + records.length, 0);
    yield* Effect.log(`${found} requests read from ${dir}`);
  }
  const archive = builder.build();
  const contents = yield* encodeUsageArchiveFile(archive);
  yield* writeFileStringAtomically({ filePath: out, contents });
  const requests = archive.rows.reduce((sum, row) => sum + row.requests, 0);
  yield* Effect.log(
    `${out}: ${requests} requests in ${archive.rows.length} rows, id ${archive.id}`,
  );
}).pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
