// apps/server/src/provider/acp/ReadOnlyShellCommand.ts
// identifies shell reads eligible for antigravity auto

// Reject control chars (except \t and \n) and Unicode spaces so shell IFS never disagrees with us.
const CONTROL_OR_NON_ASCII_SPACE =
  /[\x00-\x08\x0b-\x1f\x7f\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]/;

const REDIRECT_DELIMITERS = new Set([" ", "\t", "\n", ";", "|", "&", ">"]);

const ANY_ARGS = new Set([
  "basename",
  "cat",
  "cd",
  "cmp",
  "comm",
  "cut",
  "df",
  "diff",
  "dirname",
  "du",
  "echo",
  "egrep",
  "false",
  "fgrep",
  "grep",
  "head",
  "ls",
  "nl",
  "pwd",
  "readlink",
  "realpath",
  "stat",
  "tr",
  "true",
  "wc",
  "which",
]);

const FIND_ACTIONS = new Set([
  "-delete",
  "-exec",
  "-execdir",
  "-fls",
  "-fprint",
  "-fprint0",
  "-fprintf",
  "-ok",
  "-okdir",
]);

const GIT_READ_SUBCOMMANDS = new Set([
  "blame",
  "check-ignore",
  "describe",
  "diff",
  "log",
  "ls-files",
  "merge-base",
  "rev-list",
  "rev-parse",
  "show",
  "show-ref",
  "status",
]);

const QUOTED_REGEX_ESCAPE_COMMANDS = new Set(["rg", "grep", "egrep", "fgrep"]);

const GIT_WORKTREE_LIST_FLAGS = new Set(["--porcelain", "-v", "--verbose", "-z"]);

const GIT_REF_LIST_FLAGS = new Set([
  "--list",
  "--ignore-case",
  "--no-color",
  "--color",
  "--no-column",
  "--column",
  "--omit-empty",
  "--no-omit-empty",
]);

const GIT_BRANCH_EXTRA_FLAGS = new Set([
  "--all",
  "--remotes",
  "--verbose",
  "--quiet",
  "--show-current",
  "--no-abbrev",
  "--abbrev",
]);

const GIT_REF_LIST_VALUE_PREFIXES = [
  "--color=",
  "--column=",
  "--format=",
  "--sort=",
  "--contains=",
  "--no-contains=",
  "--merged=",
  "--no-merged=",
  "--points-at=",
];

const GIT_REF_LIST_REQUIRED_VALUE_FLAGS = new Set(["--format", "--sort"]);

const GIT_REF_LIST_OPTIONAL_VALUE_FLAGS = new Set([
  "--contains",
  "--no-contains",
  "--merged",
  "--no-merged",
  "--points-at",
]);

const UNIQ_VALUE_FLAGS = new Set([
  "-f",
  "-s",
  "-w",
  "--skip-fields",
  "--skip-chars",
  "--check-chars",
]);

// Line ranges and `$` only: other sed scripts can write files (`w`) or run commands (`e`).
const SED_PRINT_SCRIPT = /^(?:\d+|\$)(?:,(?:\+?\d+|\$))?p(?:;\d+q)?$/;

interface ParsedCommand {
  readonly words: Array<string>;
  readonly wordHasUnquotedGlob: Array<boolean>;
  readonly hasUnquotedGlob: boolean;
  readonly hasUnsafeUnquotedGlob: boolean;
}

// Output discarded to /dev/null or merged between stdout/stderr writes nothing.
function matchHarmlessRedirect(text: string, start: number, atWordStart: boolean): number {
  let index = start;
  if (atWordStart && (text[index] === "1" || text[index] === "2") && text[index + 1] === ">") {
    index++;
  }
  if (text[index] !== ">") return -1;
  index++;
  const append = text[index] === ">";
  if (append) index++;
  while (text[index] === " " || text[index] === "\t") index++;
  if (text.startsWith("/dev/null", index)) {
    index += "/dev/null".length;
  } else if (!append && (text.startsWith("&1", index) || text.startsWith("&2", index))) {
    index += 2;
  } else {
    return -1;
  }
  const next = text[index];
  return next === undefined || REDIRECT_DELIMITERS.has(next) ? index : -1;
}

/** Splits a command line into the words of each command, or undefined when the shell would expand, substitute or redirect anything. */
function splitCommands(commandLine: string): Array<ParsedCommand> | undefined {
  if (CONTROL_OR_NON_ASCII_SPACE.test(commandLine)) return undefined;
  const commands: Array<ParsedCommand> = [];
  let words: Array<string> = [];
  let wordHasUnquotedGlob: Array<boolean> = [];
  let word: string | undefined;
  let currentWordHasUnquotedGlob = false;
  let hasUnquotedGlob = false;
  let hasUnsafeUnquotedGlob = false;
  let expectingCommand = false;
  const endWord = () => {
    if (word !== undefined) {
      if (currentWordHasUnquotedGlob) {
        hasUnquotedGlob = true;
        const first = word[0];
        if (
          words.length === 0 ||
          first === undefined ||
          first === "-" ||
          first === "*" ||
          first === "?" ||
          first === "["
        ) {
          hasUnsafeUnquotedGlob = true;
        }
      }
      words.push(word);
      wordHasUnquotedGlob.push(currentWordHasUnquotedGlob);
    }
    word = undefined;
    currentWordHasUnquotedGlob = false;
  };
  const endCommand = () => {
    endWord();
    if (words.length === 0) return false;
    commands.push({ words, wordHasUnquotedGlob, hasUnquotedGlob, hasUnsafeUnquotedGlob });
    words = [];
    wordHasUnquotedGlob = [];
    hasUnquotedGlob = false;
    hasUnsafeUnquotedGlob = false;
    return true;
  };
  for (let index = 0; index < commandLine.length; index++) {
    const char = commandLine[index]!;
    if (char === "'") {
      const close = commandLine.indexOf("'", index + 1);
      if (close === -1) return undefined;
      word = (word ?? "") + commandLine.slice(index + 1, close);
      expectingCommand = false;
      index = close;
    } else if (char === '"') {
      const close = commandLine.indexOf('"', index + 1);
      if (close === -1) return undefined;
      const quoted = commandLine.slice(index + 1, close);
      if (/[$`]/.test(quoted)) return undefined;
      const allowsRegexEscape =
        words[0] !== undefined &&
        (QUOTED_REGEX_ESCAPE_COMMANDS.has(words[0]) ||
          (words[0] === "git" && words.includes("grep")));
      // POSIX double quotes preserve `\X` literally for these regex escapes; reject `\"`, `\\`, `\\\n`, or trailing `\`.
      if (quoted.includes("\\") && (!allowsRegexEscape || /\\(?![.bBdDsSwW|+?()])/.test(quoted))) {
        return undefined;
      }
      word = (word ?? "") + quoted;
      expectingCommand = false;
      index = close;
    } else if (char === "\\") {
      const next = commandLine[index + 1];
      if (next === undefined) return undefined;
      if (next === "\n") {
        index++;
        continue;
      }
      word = (word ?? "") + next;
      expectingCommand = false;
      index++;
    } else if (char === " " || char === "\t") {
      endWord();
    } else if (char === "\n") {
      if (word !== undefined || words.length > 0) {
        endCommand();
        expectingCommand = false;
      }
    } else if (char === ";") {
      if (!endCommand()) return undefined;
      expectingCommand = false;
    } else if (char === "|" || char === "&") {
      // `|`, `||`, `|&` and `&&` chain commands; a lone `&` backgrounds one.
      const next = commandLine[index + 1];
      const twoChar =
        (char === "|" && (next === "|" || next === "&")) || (char === "&" && next === "&");
      if (char === "&" && !twoChar) return undefined;
      if (!endCommand()) return undefined;
      expectingCommand = true;
      if (twoChar) index++;
    } else if (
      word === undefined &&
      (char === "1" || char === "2") &&
      commandLine[index + 1] === ">"
    ) {
      const end = matchHarmlessRedirect(commandLine, index, true);
      if (end === -1) return undefined;
      index = end - 1;
    } else if (char === ">") {
      endWord();
      const end = matchHarmlessRedirect(commandLine, index, false);
      if (end === -1) return undefined;
      index = end - 1;
    } else if ("$`()<>{}#".includes(char)) {
      // Braces expand and `#` comments can desync quotes across lines.
      return undefined;
    } else {
      if (char === "*" || char === "?" || char === "[") currentWordHasUnquotedGlob = true;
      word = (word ?? "") + char;
      expectingCommand = false;
    }
  }
  if (expectingCommand) return undefined;
  endCommand();
  return commands;
}

function isReadOnlyUniq(args: ReadonlyArray<string>): boolean {
  let operands = 0;
  let afterDoubleDash = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (!afterDoubleDash && arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (!afterDoubleDash && UNIQ_VALUE_FLAGS.has(arg)) {
      if (index + 1 >= args.length) return false;
      index++;
      continue;
    }
    if (afterDoubleDash || arg === "-" || !arg.startsWith("-")) {
      operands++;
      if (operands > 1) return false;
    }
  }
  return true;
}

function isReadOnlySed(args: ReadonlyArray<string>): boolean {
  if (!args.includes("-n")) return false;
  let hasExplicitScript = false;
  const operands: Array<string> = [];
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]!;
    if (arg === "-n" || arg === "-E" || arg === "-r") continue;
    if (arg === "-e") {
      const script = args[index + 1];
      if (script === undefined || !SED_PRINT_SCRIPT.test(script)) return false;
      hasExplicitScript = true;
      index++;
      continue;
    }
    if (arg.startsWith("-")) return false;
    operands.push(arg);
  }
  return hasExplicitScript || (operands[0] !== undefined && SED_PRINT_SCRIPT.test(operands[0]));
}

function isReadOnlyGitWorktree(rest: ReadonlyArray<string>): boolean {
  return rest[0] === "list" && rest.slice(1).every((arg) => GIT_WORKTREE_LIST_FLAGS.has(arg));
}

function isReadOnlyGitRemote(rest: ReadonlyArray<string>): boolean {
  let index = 0;
  while (rest[index] === "-v" || rest[index] === "--verbose") index++;
  if (index === rest.length) return true;
  const action = rest[index];
  const actionArgs = rest.slice(index + 1);
  if (action === "get-url") {
    let remoteCount = 0;
    for (const arg of actionArgs) {
      if (arg === "--push" || arg === "--all") continue;
      if (arg.startsWith("-")) return false;
      remoteCount++;
    }
    return remoteCount === 1;
  }
  if (action === "show") {
    let noQuery = false;
    let remoteCount = 0;
    for (const arg of actionArgs) {
      if (arg === "-n") {
        noQuery = true;
        continue;
      }
      if (arg.startsWith("-")) return false;
      remoteCount++;
    }
    return noQuery && remoteCount >= 1;
  }
  return false;
}

// Positional args create branches/tags unless `-l`/`--list` is explicit; globs without list can expand into extra positionals.
function isReadOnlyGitRefList(
  rest: ReadonlyArray<string>,
  hasUnquotedGlob: boolean,
  mode: "branch" | "tag",
): boolean {
  let hasList = false;
  let hasPositional = false;
  let afterDoubleDash = false;
  for (let index = 0; index < rest.length; index++) {
    const arg = rest[index]!;
    if (afterDoubleDash) {
      hasPositional = true;
      continue;
    }
    if (arg === "--") {
      afterDoubleDash = true;
      continue;
    }
    if (arg === "--list") {
      hasList = true;
      continue;
    }
    if (mode === "branch" && /^-[arlvqi]+$/.test(arg)) {
      if (arg.includes("l")) hasList = true;
      continue;
    }
    if (mode === "tag" && (/^-[li]+$/.test(arg) || /^-n\d*$/.test(arg))) {
      if (arg.includes("l")) hasList = true;
      continue;
    }
    if (
      GIT_REF_LIST_FLAGS.has(arg) ||
      (mode === "branch" && (GIT_BRANCH_EXTRA_FLAGS.has(arg) || arg.startsWith("--abbrev="))) ||
      GIT_REF_LIST_VALUE_PREFIXES.some((prefix) => arg.startsWith(prefix))
    ) {
      continue;
    }
    if (GIT_REF_LIST_REQUIRED_VALUE_FLAGS.has(arg)) {
      if (index + 1 >= rest.length) return false;
      index++;
      continue;
    }
    if (GIT_REF_LIST_OPTIONAL_VALUE_FLAGS.has(arg)) {
      const next = rest[index + 1];
      if (next !== undefined && !next.startsWith("-")) index++;
      continue;
    }
    if (arg.startsWith("-")) return false;
    hasPositional = true;
  }
  return hasList || (!hasPositional && !hasUnquotedGlob);
}

function isReadOnlyGit(
  args: ReadonlyArray<string>,
  argHasUnquotedGlob: ReadonlyArray<boolean>,
  hasUnquotedGlob: boolean,
): boolean {
  let index = 0;
  while (index < args.length) {
    const arg = args[index]!;
    if (arg === "--no-pager") {
      index++;
    } else if (arg.startsWith("-C") && arg.length > 2) {
      if (argHasUnquotedGlob[index]) return false;
      index++;
    } else if (arg === "-C") {
      if (index + 1 >= args.length || argHasUnquotedGlob[index + 1]) return false;
      index += 2;
    } else {
      break;
    }
  }
  const subcommand = args[index];
  if (subcommand === undefined || argHasUnquotedGlob[index]) return false;
  const rest = args.slice(index + 1);
  // Git accepts abbreviated long options: `--ou…` writes a file, `--ext…` runs a diff program, `--filters` runs smudge filters.
  if (
    rest.some(
      (arg) =>
        arg.startsWith("--ou") ||
        arg === "--ex" ||
        arg.startsWith("--ext") ||
        arg.startsWith("--textc") ||
        arg.startsWith("--show-sig") ||
        arg.startsWith("--filters") ||
        arg === "--help",
    )
  ) {
    return false;
  }
  if (GIT_READ_SUBCOMMANDS.has(subcommand)) return true;
  switch (subcommand) {
    case "cat-file":
      // `--textconv` is the only `--t*` option on `cat-file`, and Git < 2.50 abbreviates `--filters` down to `--fi`.
      return !rest.some(
        (arg) => arg.startsWith("--t") || (arg.startsWith("--fi") && !arg.startsWith("--filter=")),
      );
    case "grep":
      // `-O` / `--open-files-in-pager` opens matches in another program.
      return !rest.some((arg) => /^-[^-]*O/.test(arg) || arg.startsWith("--op"));
    case "worktree":
      return !hasUnquotedGlob && isReadOnlyGitWorktree(rest);
    case "remote":
      return !hasUnquotedGlob && isReadOnlyGitRemote(rest);
    case "branch":
      return isReadOnlyGitRefList(rest, hasUnquotedGlob, "branch");
    case "tag":
      return isReadOnlyGitRefList(rest, hasUnquotedGlob, "tag");
    default:
      return false;
  }
}

function isReadOnlyCommand({
  words: [name, ...args],
  wordHasUnquotedGlob: [nameHasUnquotedGlob, ...argHasUnquotedGlob],
  hasUnquotedGlob,
  hasUnsafeUnquotedGlob,
}: ParsedCommand): boolean {
  if (name === undefined || nameHasUnquotedGlob) return false;
  if (ANY_ARGS.has(name)) return true;
  // Leading globs or `-` globs can expand into flags (`-delete`, `-i`, `-o…`).
  if (hasUnsafeUnquotedGlob) return false;
  switch (name) {
    case "sha256sum":
      return args.length > 0 && args.every((arg) => !arg.startsWith("-"));
    case "tail":
      // `-f`/`-F`/`--follow` blocks until the command timeout.
      return !args.some((arg) => arg.startsWith("--f") || (/^-[^-]/.test(arg) && /[fF]/.test(arg)));
    case "jq":
      // `env` / `$ENV` reads the process environment, which carries auth tokens.
      return !args.some((arg) => /\b(?:env|ENV)\b/.test(arg));
    case "rg":
      // These run other programs on each file or decompress through them.
      return !args.some(
        (arg) =>
          arg === "--pre" ||
          arg.startsWith("--pre=") ||
          arg.startsWith("--pre-glob") ||
          arg === "--search-zip" ||
          arg.startsWith("--hostname-bin") ||
          (/^-[^-]/.test(arg) && arg.includes("z")),
      );
    case "find":
      return !args.some((arg) => FIND_ACTIONS.has(arg));
    case "test":
      // Bash expands a quoted array subscript here, so `test -v 'a[$(cmd)]'` runs `cmd`.
      return !args.some((arg) => arg === "-v" || arg === "-R");
    case "sort":
      // GNU accepts clustered short flags and abbreviated long ones, e.g. `-uo` and `--o`.
      return !args.some(
        (arg) => /^-[^-]*o/.test(arg) || arg.startsWith("--o") || arg.startsWith("--co"),
      );
    case "uniq":
      // Any unquoted glob can expand into a second operand, making `uniq` write to it.
      return !hasUnquotedGlob && isReadOnlyUniq(args);
    case "sed":
      return isReadOnlySed(args);
    case "git":
      return isReadOnlyGit(args, argHasUnquotedGlob, hasUnquotedGlob);
    default:
      return false;
  }
}

/** True when every command in the line is an allowlisted read-only program, with nothing that could write, spawn or expand. */
export function isReadOnlyShellCommand(commandLine: string): boolean {
  const commands = splitCommands(commandLine);
  return commands !== undefined && commands.length > 0 && commands.every(isReadOnlyCommand);
}
