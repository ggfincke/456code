import { describe, expect, it } from "vite-plus/test";

import {
  parseNewThreadLink,
  parseThreadLinkPrompt,
  promptLinkAppPath,
  promptLinkRepositoryName,
  type PromptLinkSourceControl,
  sanitizeLinkedPrompt,
  withoutPromptLinkParams,
} from "./promptLinks.ts";

describe("sanitizeLinkedPrompt", () => {
  it("removes characters a reader cannot see and counts them", () => {
    const tagged = "rate me" + String.fromCodePoint(0xe0041, 0xe0042);
    expect(sanitizeLinkedPrompt(`a\u200Bb\u202Ec\uFEFF${tagged}`)).toEqual({
      text: "abcrate me",
      hiddenCharacters: 5,
    });
    expect(sanitizeLinkedPrompt("a\u2028b\u2029c")).toEqual({
      text: "a\nb\nc",
      hiddenCharacters: 0,
    });
  });

  it("keeps the first line's indentation of a multiline prompt", () => {
    expect(sanitizeLinkedPrompt('\n    if ready:\n        print("go")\n')).toEqual({
      text: '    if ready:\n        print("go")',
      hiddenCharacters: 0,
    });
    expect(sanitizeLinkedPrompt("  Rate me  ").text).toBe("Rate me");
  });
});

const noSourceControl: PromptLinkSourceControl = {
  repository: () => null,
  pullRequest: () => null,
};

describe("parseNewThreadLink", () => {
  it("reads a shared prompt with its optional model", () => {
    expect(
      parseNewThreadLink("?prompt=Rate+me&provider=Codex&model=gpt-5", noSourceControl),
    ).toEqual({
      ok: true,
      value: {
        kind: "new",
        prompt: { text: "Rate me", hiddenCharacters: 0 },
        repository: null,
        provider: "codex",
        model: "gpt-5",
      },
    });
  });

  it("expands GitHub short forms and reads full URLs as written", () => {
    const seen: Array<string> = [];
    const recording: PromptLinkSourceControl = {
      repository: (url) => (seen.push(url), null),
      pullRequest: (url) => (seen.push(url), null),
    };
    for (const search of [
      "?prompt=x&repo=octocat/Hello-World.git",
      "?prompt=x&repo=mona_acme/tool",
      "?prompt=x&repo=https://bitbucket.org/a/b",
      "?pr=octocat/Hello-World/4",
      "?pr=octocat/Hello-World%234",
      "?pr=mona_acme/tool%2342",
      "?pr=https://bitbucket.org/a/b/pull-requests/4",
    ]) {
      parseNewThreadLink(search, recording);
    }
    expect(seen).toEqual([
      "https://github.com/octocat/Hello-World",
      "https://github.com/mona_acme/tool",
      "https://bitbucket.org/a/b",
      "https://github.com/octocat/Hello-World/pull/4",
      "https://github.com/octocat/Hello-World/pull/4",
      "https://github.com/mona_acme/tool/pull/42",
      "https://bitbucket.org/a/b/pull-requests/4",
    ]);
  });

  it("refuses links it cannot open safely", () => {
    expect(parseNewThreadLink("?repo=a/b", noSourceControl).ok).toBe(false);
    expect(parseNewThreadLink("?prompt=%E2%80%8B", noSourceControl).ok).toBe(false);
    expect(parseThreadLinkPrompt("?prompt=%E2%80%8B").ok).toBe(false);
    expect(parseNewThreadLink("?prompt=x&repo=a/b", noSourceControl).ok).toBe(false);
    expect(parseNewThreadLink("?pr=a/b/1", noSourceControl).ok).toBe(false);
    expect(parseNewThreadLink(`?prompt=${"x".repeat(8_001)}`, noSourceControl).ok).toBe(false);
    const acceptAll: PromptLinkSourceControl = {
      ...noSourceControl,
      repository: (url) => ({ host: "github.com", path: "a/b", url }),
    };
    for (const owner of ["_foo", "foo_", "a".repeat(40)]) {
      expect(parseNewThreadLink(`?prompt=x&repo=${owner}/tool`, acceptAll).ok, owner).toBe(false);
    }
  });
});

describe("promptLinkRepositoryName", () => {
  it("names a repository off GitHub with its host", () => {
    const repository = (host: string) => ({ host, path: "a/b", url: `https://${host}/a/b` });
    expect(promptLinkRepositoryName(repository("github.com"))).toBe("a/b");
    expect(promptLinkRepositoryName(repository("bitbucket.org"))).toBe("bitbucket.org/a/b");
  });
});

describe("thread links", () => {
  it("reads the prompt and leaves other parameters in place", () => {
    expect(parseThreadLinkPrompt("?prompt=Fix+it")).toEqual({
      ok: true,
      value: { text: "Fix it", hiddenCharacters: 0 },
    });
    expect(parseThreadLinkPrompt("?panel=diff")).toEqual({ ok: true, value: null });
    expect(withoutPromptLinkParams("?prompt=x&panel=diff")).toBe("?panel=diff");
  });
});

describe("promptLinkAppPath", () => {
  it("maps app scheme links to in-app paths, and nothing else", () => {
    expect(promptLinkAppPath("t3code://new?prompt=hi")).toBe("/new?prompt=hi");
    expect(promptLinkAppPath("t3code-dev://threads/env-1/thread-1")).toBe("/env-1/thread-1");
    expect(promptLinkAppPath("https://app.t3.codes/env-1/thread-1?prompt=go")).toBeNull();
    expect(promptLinkAppPath("https://evil.test/new?prompt=hi")).toBeNull();
    expect(promptLinkAppPath("t3code://app/index.html")).toBeNull();
  });

  it("maps links in browsers without URL.canParse, such as Safari before 17", () => {
    const canParse = URL.canParse;
    Reflect.deleteProperty(URL, "canParse");
    try {
      expect(promptLinkAppPath("t3code://new?prompt=hi")).toBe("/new?prompt=hi");
      expect(promptLinkAppPath("t3code://app/index.html")).toBeNull();
      expect(promptLinkAppPath("not a url")).toBeNull();
    } finally {
      URL.canParse = canParse;
    }
  });
});
