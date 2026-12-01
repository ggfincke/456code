import { expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { TerminalContextInlineChip } from "./TerminalContextInlineChip";

it.each([
  { lineEnd: 7, label: "Terminal 2 line 7" },
  { lineEnd: 9, label: "Terminal 2 lines 7-9" },
])("shows the exact line label $label", async ({ lineEnd, label }) => {
  await using screen = await render(
    <TerminalContextInlineChip
      terminalLabel="Terminal 2"
      lineStart={7}
      lineEnd={lineEnd}
      text="terminal output"
      detailsMode="popover"
    />,
  );

  await expect.element(screen.getByText(label, { exact: true })).toBeVisible();
});
