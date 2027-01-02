import { pressWith } from "@agent-kit/controls";
import { icons } from "./icon.data.ts";

export type IconName = keyof typeof icons;
export const { Icon, IconPress, Press } = pressWith(icons);
