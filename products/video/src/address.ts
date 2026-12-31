/** Where people and programs reach this server, for the links in answers. */
import { Context } from "effect";

export class Address extends Context.Service<Address, { readonly origin: string }>()("video/Address") {
  static readonly film = ({ origin }: { readonly origin: string }, video: string, revision: number) =>
    `${origin}/v1/videos/${video}/exports/${revision}`;
  static readonly studio = ({ origin }: { readonly origin: string }, video: string) =>
    `${origin}/studio#${video}`;
}

/** What Agent Access has to know about Video at this address. */
export const projectOf = (address: string) => {
  const origin = new URL(address).origin;
  return { project: "video", origin, resource: `${origin}/mcp`, scopes: ["read", "write"] } as const;
};
