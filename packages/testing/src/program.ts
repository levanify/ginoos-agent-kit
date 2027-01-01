/** What the test program of a product says when its server answers. The failure tests start it as a process of its own. */

/** Who asks, such as `{ authorization: "Bearer …" }`. */
export type Who = Readonly<Record<string, string>>;
export interface Callers {
  /** May do everything with what it makes. */
  readonly able: Who;
  /** For each right that a connection can have: somebody who has all the others. */
  readonly without: Readonly<Record<string, Who>>;
  /** Signed in, and without any right. */
  readonly nobody: Who;
  /** May do everything, in another organization. */
  readonly elsewhere: Who;
  /** Somebody else in the organization of `able`. During a test they lose what lets them in. */
  readonly losing: Who;
}
export interface Ready {
  /** The address at which it answers. */
  readonly origin: string;
  /** The same ones each time that it starts. */
  readonly callers: Callers;
  /** More that the functions of the test need, such as an ID. */
  readonly more?: Readonly<Record<string, string>>;
  /** What a test can ask for with `tell(name)`, such as that somebody leaves the organization. */
  readonly controls?: Readonly<Record<string, () => unknown>>;
}
/** The last line of the test program, when the server listens. */
export function ready({ controls = {}, ...told }: Ready): void {
  const { send } = process;
  if (!send) {
    console.log(JSON.stringify(told, null, 2));
    return;
  }
  process.on("message", (name) => {
    const control = typeof name === "string" ? controls[name] : undefined;
    Promise.resolve(
      control ? control() : Promise.reject(new Error(`There is no ${name} in controls.`)),
    ).then(
      () => process.send?.({ done: name }),
      (error: unknown) => process.send?.({ done: name, wrong: String(error) }),
    );
  });
  // Whoever started it does not keep it from ending.
  process.channel?.unref();
  process.send?.({ ready: told });
}
