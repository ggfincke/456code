import type { MenuAction } from "@react-native-menu/menu";
import { msg, useGT, useMessages } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { useComposerCamera } from "./ComposerCamera";

const MEDIA_MENU_ACTIONS: MenuAction[] = [
  { id: "camera", title: msg("Take Photo"), image: "camera" },
  { id: "photos", title: msg("Photo Library"), image: "photo" },
];
const FILES_MENU_ACTION: MenuAction = { id: "files", title: msg("Choose Files"), image: "folder" };
const SECRET_MENU_ACTION: MenuAction = { id: "secret", title: msg("Add Secret"), image: "lock" };

export function ComposerAttachmentButton(props: {
  readonly disabled?: boolean;
  readonly size?: "regular" | "large";
  readonly supportsFiles?: boolean;
  /** Shown in the menu in place of its choices. */
  readonly unavailableReason?: string | null;
  readonly children?: ReactNode;
  readonly onPickMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickFiles?: () => Promise<void>;
  /** Present when the environment can keep a key out of chat. */
  readonly onAddSecret?: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { camera, captureMedia } = useComposerCamera();
  const label = props.children ? gt`Add image` : gt`Add attachment`;
  const button = props.children ?? (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center rounded-full active:opacity-70 disabled:opacity-50"
      style={props.unavailableReason ? { opacity: 0.5 } : undefined}
      disabled={props.disabled}
    >
      <SymbolView
        name="plus"
        size={props.size === "large" ? 26 : 20}
        weight="regular"
        tintColorClassName="accent-icon"
        type="monochrome"
      />
    </Pressable>
  );

  const actions = [
    ...MEDIA_MENU_ACTIONS,
    ...(props.supportsFiles && props.onPickFiles ? [FILES_MENU_ACTION] : []),
    ...(props.onAddSecret ? [SECRET_MENU_ACTION] : []),
  ];

  return (
    <>
      {camera}
      {props.disabled ? (
        button
      ) : (
        <Menu
          accessible
          accessibilityLabel={label}
          accessibilityRole="button"
          actions={
            props.unavailableReason
              ? [
                  {
                    id: "unavailable",
                    title: props.unavailableReason,
                    attributes: { disabled: true },
                  },
                ]
              : actions.map((action) => ({
                  ...action,
                  title: m(action.title),
                }))
          }
          onPressAction={({ nativeEvent }) => {
            if (nativeEvent.event === "camera") {
              void props.onPickMedia({ captureMedia });
            } else if (nativeEvent.event === "photos") {
              void props.onPickMedia("library");
            } else if (nativeEvent.event === "files") {
              void props.onPickFiles?.();
            } else if (nativeEvent.event === "secret") {
              props.onAddSecret?.();
            }
          }}
        >
          {button}
        </Menu>
      )}
    </>
  );
}
