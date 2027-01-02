import type { ReactNode } from "react";
import type { Look } from "./press.tsx";

interface FileWish {
  readonly says: string;
  /** As in HTML: `.json,image/*`. Empty is every kind. */
  readonly accept: string;
  /** Never called without a file. */
  readonly onFiles: (files: readonly File[]) => void;
  readonly off?: boolean | undefined;
  readonly many?: boolean | undefined;
  /** A phone opens its camera. */
  readonly camera?: boolean | undefined;
}
/** The field of the browser, which draws a box of its own. So it is hidden, and a button right before it asks. */
export function FileField({ says, accept, onFiles, off, many, camera }: FileWish): ReactNode {
  return (
    <input
      type="file"
      hidden
      aria-label={says}
      accept={accept}
      multiple={many}
      disabled={off}
      capture={camera === true ? "environment" : undefined}
      onChange={(event) => {
        const files = [...(event.currentTarget.files ?? [])];
        // Otherwise choosing the same file again would be no change.
        event.currentTarget.value = "";
        if (files.length > 0) onFiles(files);
      }}
    />
  );
}
/** Opens the `FileField` that stands right after this button. */
export function askBeside(button: HTMLElement): void {
  const field = button.nextElementSibling;
  if (field instanceof HTMLInputElement) field.click();
}
/** Asks for files without a field on the page. */
export function askForFiles({
  accept,
  many,
  onFiles,
}: Pick<FileWish, "accept" | "many" | "onFiles">): void {
  const field = document.createElement("input");
  field.type = "file";
  field.accept = accept;
  field.multiple = many === true;
  field.onchange = () => onFiles([...(field.files ?? [])]);
  field.click();
}
export function ChooseFiles({
  shown,
  chosen,
  look = "plain",
  ...wish
}: FileWish & {
  /** A shorter word on the button. `says` stays the name of the field. */
  readonly shown?: string;
  /** The names of the files that were chosen. */
  readonly chosen?: string | undefined;
  readonly look?: Look;
}): ReactNode {
  return (
    <span className="ao-choose-file">
      <button
        type="button"
        className="ao-press"
        data-look={look}
        disabled={wish.off}
        onClick={(event) => askBeside(event.currentTarget)}
      >
        {shown ?? wish.says}
      </button>
      <FileField {...wish} />
      {chosen === undefined ? null : <span className="ao-chosen-file">{chosen}</span>}
    </span>
  );
}
/** A large place for files. `hint` stands under what it says, such as "or drop it here". */
export function DropFiles({ hint, ...wish }: FileWish & { readonly hint: string }): ReactNode {
  return (
    <>
      <button
        type="button"
        className="ao-drop-files"
        disabled={wish.off}
        onClick={(event) => askBeside(event.currentTarget)}
        onDragOver={(event) => event.preventDefault()}
        onDrop={(event) => {
          event.preventDefault();
          wish.onFiles([...event.dataTransfer.files]);
        }}
      >
        <b>{wish.says}</b>
        <span>{hint}</span>
      </button>
      <FileField {...wish} />
    </>
  );
}
