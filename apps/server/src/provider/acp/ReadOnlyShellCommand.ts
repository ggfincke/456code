// Output discarded to /dev/null or merged into another stream writes nothing.
const HARMLESS_REDIRECT = /(?:\d|&)?>>?\s*(?:\/dev\/null|&[12])(?=$|[\s;|&])/g;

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
  "jq",
  "ls",
  "nl",
  "pwd",
  "readlink",
  "realpath",
  "stat",
  "tail",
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

// Line ranges and `$` only: other sed scripts can write files (`w`) or run commands (`e`).
const SED_PRINT_SCRIPT = /^(?:\d+|\$)(?:,(?:\d+|\$))?p$/;

/** Splits a command line into the words of each command, or undefined when the shell would expand, substitute or redirect anything. */
function splitCommands(commandLine: string): Array<Array<string>> | undefined {
  const commands: Array<Array<string>> = [];
  let words: Array<string> = [];
  let word: string | undefined;
  const endWord = () => {
    if (word !== undefined) words.push(word);
    word = undefined;
  };
  const endCommand = () => {
    endWord();
    if (words.length === 0) return false;
    commands.push(words);
    words = [];
    return true;
  };
  const text = commandLine.replace(HARMLESS_REDIRECT, " ");
  for (let index = 0; index < text.length; index++) {
    const char = text[index]!;
    if (char === "'") {
      const close = text.indexOf("'", index + 1);
      if (close === -1) return undefined;
      word = (word ?? "") + text.slice(index + 1, close);
      index = close;
    } else if (char === '"') {
      const close = text.indexOf('"', index + 1);
      if (close === -1) return undefined;
      const quoted = text.slice(index + 1, close);
      // A backslash can escape the closing quote, which would hide the real one.
      if (/[$`\\]/.test(quoted)) return undefined;
      word = (word ?? "") + quoted;
      index = close;
    } else if (char === "\\") {
      const next = text[index + 1];
      if (next === undefined || next === "\n") return undefined;
      word = (word ?? "") + next;
      index++;
    } else if (char === " " || char === "\t") {
      endWord();
    } else if (char === ";" || char === "\n") {
      if (!endCommand()) return undefined;
    } else if (char === "|" || char === "&") {
      // `|`, `||` and `&&` chain commands; a lone `&` backgrounds one.
      const doubled = text[index + 1] === char;
      if (char === "&" && !doubled) return undefined;
      if (!endCommand()) return undefined;
      if (doubled) index++;
    } else if ("$`()<>{}".includes(char)) {
      // Braces expand, so `{-delete,}` would reach find as a flag the checks below never see.
      return undefined;
    } else {
      word = (word ?? "") + char;
    }
  }
  endWord();
  if (words.length > 0) commands.push(words);
  return commands;
}

function isReadOnlyCommand([name, ...args]: Array<string>): boolean {
  if (name === undefined) return false;
  if (ANY_ARGS.has(name)) return true;
  switch (name) {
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
      // A second operand is an output file.
      return args.filter((arg) => !arg.startsWith("-")).length <= 1;
    case "sed": {
      if (!args.includes("-n")) return false;
      const operands = args.filter((arg) => !["-n", "-E", "-r"].includes(arg));
      return (
        operands.every((arg) => !arg.startsWith("-")) &&
        operands[0] !== undefined &&
        SED_PRINT_SCRIPT.test(operands[0])
      );
    }
    case "git": {
      const [subcommand, ...rest] = args;
      return (
        subcommand !== undefined &&
        GIT_READ_SUBCOMMANDS.has(subcommand) &&
        // Git accepts abbreviated long options: `--ou…` writes a file, `--ex…` runs a diff program.
        !rest.some((arg) => arg.startsWith("--ou") || arg.startsWith("--ex"))
      );
    }
    default:
      return false;
  }
}

/** True when every command in the line is an allowlisted read-only program, with nothing that could write, spawn or expand. */
export function isReadOnlyShellCommand(commandLine: string): boolean {
  const commands = splitCommands(commandLine);
  return commands !== undefined && commands.length > 0 && commands.every(isReadOnlyCommand);
}
