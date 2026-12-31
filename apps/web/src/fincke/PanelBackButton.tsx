// apps/web/src/fincke/PanelBackButton.tsx
// the way back from a panel to the chat or list it covers

import { useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";

import { Button } from "../components/ui/button";

export function PanelBackButton(props: {
  /** Names what the panel covers, when that is not the chat. */
  readonly label?: string;
  readonly approvalWaiting?: boolean;
  readonly questionWaiting?: boolean;
  readonly onBack: () => void;
}) {
  const gt = useGT();
  const { approvalWaiting, questionWaiting } = props;
  let label = props.label ?? gt`Back to chat`;
  if (approvalWaiting && questionWaiting) label = gt`Approval and question waiting`;
  else if (approvalWaiting) label = gt`Approval waiting`;
  else if (questionWaiting) label = gt`Question waiting`;
  return (
    <Button size="sm" variant="ghost" onClick={props.onBack} data-panel-back>
      <ArrowLeftIcon />
      {/* A phone's header has no room for both the words and the tabs. */}
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}
