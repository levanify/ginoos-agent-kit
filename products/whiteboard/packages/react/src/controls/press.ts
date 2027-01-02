import { pressWith } from "@miso-agent-stack/controls";
import { icons } from "./icon.data.ts";

export type IconName = keyof typeof icons;
export const { Icon, IconPress, Press } = pressWith(icons);
