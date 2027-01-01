import { Cloud, Mail } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import type { FilePart, Provider } from "../src/types.ts";
export function Avatar({ name }: { name: string }) {
  const colors = [
    ["#e1e7fc", "#435eaa"],
    ["#fbe4d5", "#a84c25"],
    ["#d5eee8", "#1a7561"],
    ["#f7dfed", "#9c477a"],
    ["#ebe2fa", "#7349a3"],
  ];
  const [background, color] =
    colors[Array.from(name).reduce((a, x) => a + x.charCodeAt(0), 0) % colors.length] ?? [];
  return (
    <span className="avatar" style={{ background, color }}>
      {name
        .split(/[ .@]+/)
        .slice(0, 2)
        .map((x) => x[0]?.toUpperCase())}
    </span>
  );
}
export function Icon({
  title,
  click,
  children,
  disabled = false,
}: {
  title: string;
  click: () => void;
  children: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="icon"
      aria-label={title}
      title={title}
      disabled={disabled}
      onClick={click}
    >
      {children}
    </button>
  );
}
export function ProviderIcon({ provider: p }: { provider: Provider }) {
  return p === "outlook" ? (
    <span className="provider blue">
      <Cloud size={14} fill="currentColor" />
    </span>
  ) : (
    <span className="provider">
      <Mail size={15} />
    </span>
  );
}
export function Modal({
  title,
  close,
  children,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {children}
    </dialog>
  );
}
export function download(f: FilePart) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], {
      type: "application/octet-stream",
    }),
  );
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
