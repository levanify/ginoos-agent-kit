/**
 * What bridge.js gives to the script of a panel. Both stand in one page without modules, so these are global names.
 * Keep the panel in a folder of its own, whose tsconfig.json has `"types": ["@miso-agent-stack/product/bridge"]`. Otherwise
 * other pages see them too, and nobody notices there that an import is missing.
 */

/** What the tool was called with that opened the panel. */
declare const args: Readonly<Record<string, unknown>>;
/** Whether the person may change something, as the last answer said. */
declare const writable: boolean;
/** The brain of the last answer, for products that have several. */
declare const brainId: string | undefined;
/** Whether something is typed in a `draft` that is not saved. */
declare let dirty: boolean;

declare function node(tag: string, text?: string | null, look?: string): HTMLElement;
declare function row(...parts: readonly Node[]): HTMLElement;
/** `click` runs through `run`. */
declare function button(text: string, click: () => unknown, look?: string): HTMLButtonElement;
declare function link(text: string, id: string, click: () => unknown): HTMLButtonElement;
declare function input(label: string, value?: string): HTMLInputElement;
/** A field whose text would be missed. It is given back when the panel has to be emptied. */
declare function draft(label: string, value?: string): HTMLInputElement;
declare function select(
  label: string,
  entries: readonly { readonly id: string; readonly name: string }[],
  id: string,
  change: (id: string) => unknown,
): HTMLSelectElement;
/** An answer written for the agent: without what only the agent needs, and with `act(id)` in place of each id. */
declare function answer(
  content: string,
  ids: RegExp,
  act: (id: string) => readonly Node[],
): HTMLElement;
/** Shows the panel anew. */
declare function draw(...parts: readonly Node[]): void;
/** The line that says how it stands. */
declare function say(message: string, error?: boolean): void;

/** One thing at a time. What goes wrong is said in the panel. */
declare function run(work: () => unknown): Promise<void>;
/** Reads with a tool. Whatever was shown goes when access to it may be gone. */
declare function tool(name: string, params: object): Promise<string>;
/** The same for a tool that answers with JSON. */
declare function data(name: string, params: object): Promise<unknown>;
/** Writes. What people typed stays, and `check` reads again to find out whether they may still see the rest. */
declare function change(
  name: string,
  params: object,
  check: () => Promise<unknown>,
): Promise<string>;
/** For tools that take a `changeId`: the same change sent again keeps it, so it is made once. */
declare function edit(
  name: string,
  params: object,
  check: () => Promise<unknown>,
): Promise<unknown>;
/** Tells the chat what is chosen here. */
declare function context(selection: object): void;
/** Reads again now and then, less often where nothing happens. `show` waits while somebody types. */
declare function watch<Shown>(read: () => Promise<Shown>, show: (now: Shown) => unknown): void;
/** Starts the panel. `onEmpty` puts back what holds nothing of the product, such as a search field. */
declare function boot(
  onOpen: (content: string) => unknown,
  onReload: () => unknown,
  onEmpty?: () => void,
): void;
