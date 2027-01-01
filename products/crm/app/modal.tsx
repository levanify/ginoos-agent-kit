import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { tell } from "./store.ts";

const close = () => tell({ is: "close" });

export function Modal({
  ended,
  name,
  children,
}: {
  /** Their session is over, and what they filled in is still here. */
  ended: boolean;
  /** Who filled it in. */
  name: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  useEffect(() => {
    // What nobody touched was read from CRM, and only what they typed stays on the screen.
    const fields = ref.current?.querySelectorAll<
      HTMLInputElement | HTMLTextAreaElement
    >("input[name], textarea[name]");
    for (const field of fields ?? []) {
      const label = field.closest("label");
      if (label)
        label.hidden =
          ended && !!field.value && field.value === field.defaultValue;
    }
  }, [ended]);
  return (
    <dialog ref={ref} onCancel={close}>
      <button type="button" className="exit" aria-label="Close" onClick={close}>
        <X size={19} />
      </button>
      {ended && (
        <p role="alert">
          Your session ended.{" "}
          <a href="/" target="_blank" rel="noreferrer">
            Sign in
          </a>{" "}
          as {name} in another tab, then come back here and save.
        </p>
      )}
      {children}
    </dialog>
  );
}
