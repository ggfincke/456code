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

// No `grep`: its `-O` opens matches in another program.
const GIT_READ_SUBCOMMANDS = new Set([
  "blame",
  "diff",
  "log",
  "ls-files",
  "rev-parse",
  "show",
  "status",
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
  readonly hasUnquotedGlob: boolean;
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
  let word: string | undefined;
  let hasUnquotedGlob = false;
  let expectingCommand = false;
  const endWord = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  const endCommand = () => {
    endWord();
    if (words.length === 0) return false;
    commands.push({ words, hasUnquotedGlob });
    words = [];
    hasUnquotedGlob = false;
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
      // the shell preserves these rg escapes. a trailing backslash could hide the closing quote.
      if (quoted.includes("\\") && (words[0] !== "rg" || /\\(?![.bBdDsSwW])/.test(quoted))) {
        return undefined;
      }
      word = (word ?? "") + quoted;
      expectingCommand = false;
      index = close;
    } else if (char === "\\") {
      const next = commandLine[index + 1];
      if (next === undefined || next === "\n") return undefined;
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
      if (char === "*" || char === "?" || char === "[") hasUnquotedGlob = true;
      word = (word ?? "") + char;
      expectingCommand = false;
    }
  }
  endWord();
  if (expectingCommand) return undefined;
  if (words.length > 0) commands.push({ words, hasUnquotedGlob });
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

function isReadOnlyGit(args: ReadonlyArray<string>): boolean {
  let index = 0;
  while (index < args.length) {
    const arg = args[index]!;
    if (arg === "--no-pager" || (arg.startsWith("-C") && arg.length > 2)) {
      index++;
    } else if (arg === "-C") {
      if (index + 1 >= args.length) return false;
      index += 2;
    } else {
      break;
    }
  }
  const subcommand = args[index];
  if (subcommand === undefined || !GIT_READ_SUBCOMMANDS.has(subcommand)) return false;
  const rest = args.slice(index + 1);
  // Git accepts abbreviated long options: `--ou…` writes a file, `--ext…` runs a diff program.
  return !rest.some(
    (arg) =>
      arg.startsWith("--ou") ||
      arg === "--ex" ||
      arg.startsWith("--ext") ||
      arg.startsWith("--textc") ||
      arg.startsWith("--show-sig") ||
      arg === "--help",
  );
}

function isReadOnlyCommand({ words: [name, ...args], hasUnquotedGlob }: ParsedCommand): boolean {
  if (name === undefined) return false;
  if (ANY_ARGS.has(name)) return true;
  // Unquoted globs can expand into flags (`-delete`, `-i`, `-o…`) or a second `uniq` operand.
  if (hasUnquotedGlob) return false;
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
    case "sort":
      // GNU accepts clustered short flags and abbreviated long ones, e.g. `-uo` and `--o`.
      return !args.some(
        (arg) => /^-[^-]*o/.test(arg) || arg.startsWith("--o") || arg.startsWith("--co"),
      );
    case "uniq":
      return isReadOnlyUniq(args);
    case "sed":
      return isReadOnlySed(args);
    case "git":
      return isReadOnlyGit(args);
    default:
      return false;
  }
}

/** True when every command in the line is an allowlisted read-only program, with nothing that could write, spawn or expand. */
export function isReadOnlyShellCommand(commandLine: string): boolean {
  const commands = splitCommands(commandLine);
  return commands !== undefined && commands.length > 0 && commands.every(isReadOnlyCommand);
}
