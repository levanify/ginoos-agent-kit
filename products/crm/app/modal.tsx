import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";

export function Modal({
  close,
  ended,
  children,
}: {
  close: () => void;
  /** Their session is over, and what they filled in is still here. */
  ended: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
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
          in another tab, then come back here and save.
        </p>
      )}
      {children}
    </dialog>
  );
}
