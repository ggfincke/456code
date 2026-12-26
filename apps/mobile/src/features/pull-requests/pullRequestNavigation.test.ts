import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { describe, expect, it } from "vite-plus/test";
import { nativePullRequestDestination as destination } from "../../lib/pullRequestNavigation";

const context = { environmentId: "remote", projectId: "project" };
const project = (id: string, canonicalKey: string, provider: string, remoteUrl: string) => ({
  id: ProjectId.make(id),
  environmentId: EnvironmentId.make("remote"),
  repositoryIdentity: {
    canonicalKey,
    locator: { source: "git-remote" as const, remoteName: "origin", remoteUrl },
    displayName: canonicalKey.split("/").slice(1).join("/"),
    provider: SourceControlProviderKind.make(provider),
  },
});
const projects = [
  project("project", "github.com/org/repo", "github", "git@github.com:org/repo.git"),
];

const nativePullRequestDestination = (
  url: string,
  linkContext: typeof context | null,
  linkProjects: typeof projects,
  configLoaded: Parameters<typeof destination>[3] = () => true,
) => destination(url, linkContext, linkProjects, configLoaded);

describe("native PR entry points", () => {
  it("keeps a GitHub thread link in its own environment", () => {
    expect(
      nativePullRequestDestination(
        "https://github.com/org/repo/pull/12/files#diff",
        context,
        projects,
      ),
    ).toEqual({
      ...context,
      host: "github.com",
      repository: "org/repo",
      number: 12,
      navigationUrl: "https://github.com/org/repo/pull/12/files#diff",
    });
  });

  it("leaves issues, unknown sites, and unscoped links to the external opener", () => {
    expect(
      nativePullRequestDestination("https://github.com/org/repo/issues/12", context, projects),
    ).toBeNull();
    expect(
      nativePullRequestDestination("https://example.com/org/repo/pull/12", context, projects),
    ).toBeNull();
    expect(
      nativePullRequestDestination("https://github.com/org/repo/pull/12", null, projects),
    ).toBeNull();
  });
});
