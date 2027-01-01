// What Agent Mail takes and gives, as plain types. They are published with the SDK, so this file imports nothing.
export type Provider = "gmail" | "outlook";
export type Folder = "inbox" | "archive" | "sent" | "trash" | "drafts" | "junk" | "other";
export type Address = { email: string; name?: string | undefined };
export type Collection = { id: string; name: string; kind: "label" | "folder" | "category" };
export type Account = {
  id: string;
  provider: Provider;
  email: string;
  name: string;
  signature: string;
  demo: boolean;
  collections: Collection[];
  aliases: string[];
  synced: number;
  error?: string | undefined;
  partial?: boolean | undefined;
  /** How many messages the provider could not give. Every sync asks for them again. */
  missing?: number | undefined;
  pushError?: boolean | undefined;
  /** The organization that it was connected for. Without one it belongs to the person alone. */
  organization?: string | undefined;
};
export type FilePart = {
  name: string;
  type: string;
  size: number;
  data: string;
  cid?: string | undefined;
  remoteId?: string | undefined;
};
export type Message = {
  accountId: string;
  id: string;
  thread: string;
  revision: string;
  date: number;
  from: Address;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  replyTo: Address[];
  subject: string;
  preview: string;
  folder: Folder;
  unread: boolean;
  starred: boolean;
  tags: string[];
  hasFiles: boolean;
  draftId?: string | undefined;
  internetId?: string | undefined;
  references?: string[] | undefined;
};
export type Detail = Message & {
  text: string;
  html: string;
  files: FilePart[];
  /** The names of attachments that only the mail program of the provider can open, such as an attached mail. */
  omitted?: string[] | undefined;
};
export type Draft = {
  draftId?: string | undefined;
  revision?: string | undefined;
  kind: "new" | "reply" | "replyAll" | "forward";
  parent?: string | undefined;
  /** For a new draft in place of one that can no longer be saved. It stays in the same conversation. */
  copyOf?: { id: string; thread: string; references?: string[] | undefined } | undefined;
  from: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  text: string;
  html?: string | undefined;
  files: FilePart[];
};
export type Action =
  | { type: "undo"; folder: "trash" | "archive" }
  | { type: "read" | "star"; value: boolean }
  | { type: "archive" | "trash" | "restore" }
  | { type: "tag"; id: string; value: boolean }
  | { type: "move"; id: string };
export type Query = {
  accountId?: string | undefined;
  folder?: Folder | "starred" | "all" | undefined;
  tag?: string | undefined;
  q?: string | undefined;
  from?: string | undefined;
  to?: string | undefined;
  subject?: string | undefined;
  unread?: boolean | undefined;
  files?: boolean | undefined;
  after?: number | undefined;
  before?: number | undefined;
  cursor?: string | undefined;
  limit?: number | undefined;
};
export type Page = {
  items: Message[];
  next?: string | undefined;
  total: number;
  unavailable: string[];
  partial: string[];
};
export type Submission = {
  at?: number | undefined;
  subject?: string | undefined;
  id: string;
  draftId: string;
  revision: string;
  state: "checking" | "submitted" | "sent" | "rejected";
  messageId?: string | undefined;
};
export type Overview = {
  pending?: Array<Submission & { accountId: string }> | undefined;
  accounts: Account[];
  providers: Provider[];
  demo: boolean;
  counts: Record<string, number>;
  /** Those that the person is in now. With more than one, `connect` has to say which a mailbox is for. */
  organizations?: { id: string; name: string }[] | undefined;
};
