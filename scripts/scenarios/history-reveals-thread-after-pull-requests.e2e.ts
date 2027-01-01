import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Going back from Pull Requests reveals the reopened thread in the sidebar",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("first-project");
    await t3.project("other-project");
    const thread = await t3.thread({
      project,
      title: "First project conversation",
      messages: ["Resume earlier work"],
    });
    await t3.open(thread, { legacySidebarEnabled: false });

    const threadRow = browser.locator(`[data-sidebar-row$=":${thread.threadId}"]`);
    await threadRow.waitFor({ timeout: 120_000 });
    await screen.getByRole("combobox", "Projects", { exact: true }).click();
    await screen.getByRole("option", "other-project", { exact: true }).click();
    await screen.getByRole("combobox", "Projects: other-project").waitFor();
    await threadRow.waitFor({ state: "hidden" });

    await screen.getByRole("link", "Pull requests", { exact: true }).click();
    await screen.getByRole("button", "Back to Threads", { exact: true }).waitFor();

    await browser.back();
    await screen.getByText("Resume earlier work", { exact: true }).waitFor();
    await app.screenshot("thread-reopened-from-pull-requests");
    await expect(threadRow).toBeVisible();
  },
);
