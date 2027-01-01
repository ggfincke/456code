// apps/web/src/components/chat/ConversationRecovery.tsx
// continues a cut-off response from the row that says it was interrupted

import { useGT } from "gt-react";

import { Button } from "../ui/button";

export function ConversationRecovery({ onResume }: { readonly onResume: () => void }) {
  const gt = useGT();
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane" data-timeline-root="true">
        <div className="ms-7 pb-2">
          <Button size="xs" variant="outline" onClick={onResume}>
            {gt({ context: "verb, continues a response that was interrupted" })`Resume`}
          </Button>
        </div>
      </div>
    </div>
  );
}
