/** Where people and programs reach this server, for the links in answers. */
import { Context } from "effect";

export class Address extends Context.Service<Address, { readonly origin: string }>()("video/Address") {
  static readonly film = ({ origin }: { readonly origin: string }, video: string, revision: number) =>
    `${origin}/v1/videos/${video}/exports/${revision}`;
  static readonly studio = ({ origin }: { readonly origin: string }, video: string) =>
    `${origin}/studio#${video}`;
}
