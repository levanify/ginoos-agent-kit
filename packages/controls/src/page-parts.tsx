import { Component, type FormEvent, type ReactNode, useState } from "react";

/** What these parts say. The product has them in every language. */
interface Words {
  readonly close: string;
  readonly copy: string;
  readonly copied: string;
  /** When the page breaks: a title, what it means for the work of this person, and the button that loads it again. */
  readonly broken: { readonly title: string; readonly about: string; readonly again: string };
  /** How to connect an agent. `about` says what it may do. */
  readonly agents: {
    readonly title: string;
    readonly about: string;
    readonly address: string;
    readonly signsIn: string;
    readonly key: string;
    readonly mine: string;
  };
}
/** What a server says of its address for agents. One that runs for one person has a `key`, and a shared one a `page`. */
interface Connecting {
  readonly address: string;
  readonly key: string | null;
  readonly page: string | null;
}
interface Titled {
  readonly title: string;
  readonly close: () => void;
  readonly children: ReactNode;
}
/** A `ref` that shows a dialog above everything else, as soon as it is on the page. */
export const openDialog = (dialog: HTMLDialogElement | null): void => {
  if (dialog !== null && !dialog.open) dialog.showModal();
};
/** `onSend` gets the fields when somebody sends the form. The page stays. */
export function Form({
  children,
  onSend,
}: {
  readonly children: ReactNode;
  readonly onSend: (fields: FormData, form: HTMLFormElement) => void;
}): ReactNode {
  return (
    <form
      className="aw-form"
      onSubmit={(event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        onSend(new FormData(event.currentTarget), event.currentTarget);
      }}
    >
      {children}
    </form>
  );
}
/** What went wrong, which a screen reader says at once. */
export const Wrong = ({ error }: { readonly error: string | undefined }): ReactNode =>
  error === undefined ? null : (
    <p role="alert" className="ao-wrong">
      {error}
    </p>
  );

/** The parts that say something by themselves. `words` is asked each time they are drawn, so a new language shows at once. */
export function partsWith(words: () => Words) {
  /** Opens by itself, and `close` takes it off the page. */
  function Dialog({ title, close, children }: Titled): ReactNode {
    return (
      <dialog ref={openDialog} className="ao ao-question" aria-label={title} onClose={close}>
        <div className="aw-row">
          <h2>{title}</h2>
          <span className="ao-spread" />
          <button type="button" className="ao-press" onClick={close}>
            {words().close}
          </button>
        </div>
        {children}
      </dialog>
    );
  }
  function CopyField({
    label,
    value,
  }: {
    readonly label: string;
    readonly value: string;
  }): ReactNode {
    const [isCopied, setCopied] = useState(false);
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(value);
        setCopied(true);
      } catch {
        // No clipboard without HTTPS, or the person said no. The text is chosen with one click, and the button still says "Copy".
      }
    };
    return (
      <label className="ao-field">
        {label}
        <span className="aw-row">
          <input
            className="ao-input"
            readOnly
            value={value}
            onFocus={(event) => event.currentTarget.select()}
          />
          <button type="button" className="ao-press" data-look="plain" onClick={() => void copy()}>
            {isCopied ? words().copied : words().copy}
          </button>
        </span>
      </label>
    );
  }
  /** Shown when the page breaks, in place of nothing at all. Saved work is on the server. */
  class Mishap extends Component<{ readonly children: ReactNode }, { readonly isBroken: boolean }> {
    override state = { isBroken: false };
    static getDerivedStateFromError() {
      return { isBroken: true };
    }
    override render(): ReactNode {
      if (!this.state.isBroken) return this.props.children;
      const { title, about, again } = words().broken;
      return (
        <main className="ao aw-door">
          <h1>{title}</h1>
          <p role="alert">{about}</p>
          <button
            type="button"
            className="ao-press"
            data-look="main"
            onClick={() => location.reload()}
          >
            {again}
          </button>
        </main>
      );
    }
  }
  /** How to connect an agent. `name` is what the agent calls the server, and `server` is what that said of itself. */
  function AgentKeys({
    name,
    server,
    error,
    close,
  }: {
    readonly name: string;
    readonly server: Connecting | undefined;
    readonly error: string | undefined;
    readonly close: () => void;
  }): ReactNode {
    const says = words().agents;
    return (
      <Dialog title={says.title} close={close}>
        <p>{says.about}</p>
        <Wrong error={error} />
        {server === undefined ? null : (
          <div className="aw-form">
            <CopyField label="Claude Code" value={commandFor(name, server)} />
            <CopyField label={says.address} value={server.address} />
            {server.key === null ? (
              <p>{says.signsIn}</p>
            ) : (
              <CopyField label={says.key} value={server.key} />
            )}
            {server.page === null ? null : (
              <a href={server.page} target="_blank" rel="noreferrer">
                {says.mine}
              </a>
            )}
          </div>
        )}
      </Dialog>
    );
  }
  return { AgentKeys, CopyField, Dialog, Mishap };
}
const commandFor = (name: string, { address, key }: Connecting) => {
  const command = `claude mcp add --transport http ${name} ${address}`;
  return key === null ? command : `${command} --header "Authorization: Bearer ${key}"`;
};
