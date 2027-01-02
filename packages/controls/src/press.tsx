import type { ReactNode } from "react";

/** `quiet` is for a bar or a list, `plain` has an edge, and `main` is the one that a form is for. */
export type Look = "quiet" | "plain" | "main" | "danger";
interface Pressed<Name> {
  readonly says: string;
  /** The whole name, for a word that stands on several buttons, such as "Delete Plans" on one that says "Delete". */
  readonly whole?: string;
  readonly onPress: () => void;
  readonly off?: boolean;
  readonly icon?: Name;
  /** Left out for a button that only does something, and is neither on nor off. */
  readonly on?: boolean;
  readonly look?: Look;
}
/** The buttons of an editor with its own icons. Each icon is one path in a square of 16 by 16. */
export function pressWith<Name extends string>(icons: Readonly<Record<Name, string>>) {
  function Icon({ name }: { readonly name: Name }): ReactNode {
    return (
      <svg className="ao-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d={icons[name]} />
      </svg>
    );
  }
  function Press({ says, whole, onPress, off, icon, on, look }: Pressed<Name>): ReactNode {
    return (
      <button
        type="button"
        className="ao-press"
        data-look={look ?? "quiet"}
        aria-label={whole}
        disabled={off}
        aria-pressed={on}
        onClick={onPress}
      >
        {icon === undefined ? null : <Icon name={icon} />}
        {says}
      </button>
    );
  }
  /** Only the icon is seen. The words are its name, and show when the mouse stays on it. */
  function IconPress({
    says,
    onPress,
    off,
    icon,
    on,
  }: Omit<Pressed<Name>, "whole" | "look"> & { readonly icon: Name }): ReactNode {
    return (
      <button
        type="button"
        className="ao-press"
        title={says}
        aria-label={says}
        disabled={off}
        aria-pressed={on}
        onClick={onPress}
      >
        <Icon name={icon} />
      </button>
    );
  }
  return { Icon, Press, IconPress };
}
/** Between two groups of buttons in a bar. */
export function BarGap(): ReactNode {
  return <span className="ao-bar-gap" role="separator" aria-orientation="vertical" />;
}
