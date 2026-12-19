// apps/web/src/routes/_chat.settings.models.tsx
// new thread defaults and provider setup for the selected scope
import { createFileRoute } from "@tanstack/react-router";
import { plural, useGT } from "gt-react";

import { ProjectDefaultsSettings } from "../components/settings/ProjectDefaultsSettings";
import { SettingsLinks } from "../components/settings/settings-links";
import { SettingsPageContainer } from "../components/settings/settingsLayout";
import { useHasMcpGatewayEnvironment } from "../components/settings/useAvailableSettingsSearchItems";
import {
  useScopedSettings,
  useScopedSettingsMixed,
} from "../components/settings/useScopedSettings";

function ModelsSettingsPanel() {
  const gt = useGT();
  const count = useScopedSettings().favorites.length;
  const mixedFavorites = useScopedSettingsMixed(["favorites"]);
  const gateway = useHasMcpGatewayEnvironment();
  return (
    <SettingsPageContainer className="gap-5">
      <ProjectDefaultsSettings category="general" />
      <SettingsLinks
        title={gt`Providers & tools`}
        links={[
          {
            to: "/settings/providers",
            label: gt`Accounts & models`,
            detail:
              !mixedFavorites && count > 0
                ? gt`${{ count }} ${plural({ count }, { one: "favorite", other: "favorites" })}`
                : undefined,
          },
          { to: "/settings/threads", label: gt`Usage limits & fallback`, hash: "usage-limits" },
          gateway
            ? { to: "/settings/tools", label: gt`Agent tools & MCP` }
            : { to: "/settings/labs", label: gt`Agent tools & MCP`, hash: "mcp-gateway-beta" },
        ]}
      />
    </SettingsPageContainer>
  );
}

export const Route = createFileRoute("/_chat/settings/models")({
  component: ModelsSettingsPanel,
});
