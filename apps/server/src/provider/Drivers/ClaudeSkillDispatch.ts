import type { ServerProviderSkill } from "@t3tools/contracts/server";
import { SKILL_MENTION_PATTERN } from "@t3tools/shared/composerInlineTokens";

/**
 * Claude expands one skill per message only when `/name` starts the text block.
 * Everything after the name, including newlines or a second `/x`, becomes `ARGUMENTS`.
 * https://github.com/anthropics/claude-code/issues/87113
 */

export function hasClaudeSkillMention(text: string): boolean {
  return !text.matchAll(SKILL_MENTION_PATTERN).next().done;
}

export type ClaudeSkillTarget = Pick<ServerProviderSkill, "path" | "userInvocationOnly">;

const LEADING_SLASH_SKILL_PATTERN = /^(\s*)\/([\w][\w.:-]*)(?=\s|$)/u;

export function findClaudeSkill(
  skills: ReadonlyMap<string, ClaudeSkillTarget>,
  name: string,
): { readonly name: string; readonly target: ClaudeSkillTarget } | undefined {
  const exact = skills.get(name);
  if (exact !== undefined) return { name, target: exact };
  const lower = name.toLowerCase();
  for (const [candidate, target] of skills) {
    if (candidate.toLowerCase() === lower) return { name: candidate, target };
  }
  return undefined;
}

/**
 * Claude Code holds `/name` blocks for a turn of their own instead of steering the running turn.
 * Rewriting steered skills into inline instructions lets Claude act on them mid-turn.
 */
export function rewriteClaudeSkillSteer(
  prompt: string,
  skills: ReadonlyMap<string, ClaudeSkillTarget>,
  initSkills?: ReadonlySet<string>,
): string {
  const annotated = new Set<string>();
  let result = prompt;
  let scanFrom = 0;

  const leading = LEADING_SLASH_SKILL_PATTERN.exec(prompt);
  if (leading !== null) {
    const indent = leading[1] ?? "";
    const rawName = leading[2] ?? "";
    const lower = rawName.toLowerCase();
    const matched = findClaudeSkill(skills, rawName);
    if (matched !== undefined) {
      const replacement = `${indent}$${matched.name} [The user invoked this skill. Follow the instructions at: ${matched.target.path}]`;
      result = `${replacement}${prompt.slice(leading[0].length)}`;
      scanFrom = replacement.length;
      annotated.add(lower);
    } else if (initSkills?.has(lower)) {
      const replacement = `${indent}$${rawName} [The user invoked this skill.]`;
      result = `${replacement}${prompt.slice(leading[0].length)}`;
      scanFrom = replacement.length;
      annotated.add(lower);
    }
  }

  const mentions = [...result.slice(scanFrom).matchAll(SKILL_MENTION_PATTERN)].flatMap((match) => {
    const rawName = match[2] ?? "";
    const matched = findClaudeSkill(skills, rawName);
    if (matched === undefined) return [];
    const start = scanFrom + (match.index ?? 0) + (match[1]?.length ?? 0);
    const end = scanFrom + (match.index ?? 0) + match[0].length;
    return [{ name: matched.name, path: matched.target.path, start, end }];
  });
  if (mentions.length === 0) return result;

  let rewritten = "";
  let cursor = 0;
  for (const mention of mentions) {
    const lower = mention.name.toLowerCase();
    if (annotated.has(lower)) continue;
    annotated.add(lower);
    rewritten += `${result.slice(cursor, mention.start)}$${mention.name} [The user invoked this skill. Follow the instructions at: ${mention.path}]`;
    cursor = mention.end;
  }
  return cursor === 0 ? result : `${rewritten}${result.slice(cursor)}`;
}

export interface ClaudeSkillDispatch {
  /** The whole prompt with mentions as `/name`, or `undefined` when the mention opens it. */
  readonly leadingText: string | undefined;
  /** `/name` plus the trailing text, ready to be the message's last text block. */
  readonly commandText: string;
}

export function planClaudeSkillDispatch(
  prompt: string,
  skills: ReadonlyMap<string, ClaudeSkillTarget>,
  /** Mentions before this offset, such as inline handoff history, stay plain text. */
  mentionsFrom = 0,
): ClaudeSkillDispatch | undefined {
  const mentions = [...prompt.matchAll(SKILL_MENTION_PATTERN)].flatMap((match) => {
    const name = match[2] ?? "";
    const skill = skills.get(name);
    const start = (match.index ?? 0) + (match[1]?.length ?? 0);
    if (!skill || start < mentionsFrom) return [];
    return [{ name, skill, start, end: (match.index ?? 0) + match[0].length }];
  });
  const last = mentions.at(-1);
  if (!last) {
    return undefined;
  }

  // Only the final skill gets native expansion. Earlier user-only skills need
  // a fallback to their raw file because Claude's Skill tool refuses them.
  const annotated = new Set([last.name]);
  let promptWithInlineSlashes = "";
  let cursor = 0;
  for (const mention of mentions) {
    promptWithInlineSlashes += `${prompt.slice(cursor, mention.start)}/${mention.name}`;
    if (mention.skill.userInvocationOnly === true && !annotated.has(mention.name)) {
      promptWithInlineSlashes += ` [The user invoked this skill. Follow the instructions at: ${mention.skill.path}]`;
      annotated.add(mention.name);
    }
    cursor = mention.end;
  }
  promptWithInlineSlashes = `${promptWithInlineSlashes}${prompt.slice(cursor)}`.trimEnd();

  const trailing = prompt.slice(last.end);
  // Claude splits slash command names on whitespace, so separate immediate punctuation from `/name`.
  const commandSeparator = trailing.length > 0 && !/^\s/.test(trailing) ? " " : "";
  return {
    leadingText:
      prompt.slice(0, last.start).trim().length > 0 ? promptWithInlineSlashes : undefined,
    commandText: `/${last.name}${commandSeparator}${trailing}`.trimEnd(),
  };
}
