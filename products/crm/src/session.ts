/** Who asks, in which organization, and through what. Only people.ts makes one from a request. */
export interface Session {
  readonly organization: string;
  /** The member's id in that organization. */
  readonly member: string;
  /** What the connection may do. A member who only views cannot write through any connection. */
  readonly write: boolean;
  /** Stands in the history of every change. */
  readonly via: "api" | "mcp" | "kit" | "demo";
  /** The agent that acts for the member. */
  readonly agent?: { id: string; trace?: string };
}
