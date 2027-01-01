import { Context, Effect, Layer } from "effect";
import { createTransport } from "nodemailer";
import { type Answer, answerToMail, unknownMail } from "../rules/sending.ts";

/**
 * Sends one email to one address. It throws if the mail server does not take it. Where nobody knows whether it did, the
 * error has `maybeTaken: true`, or a code such as ECONNRESET, and the email is not sent again. The signal says that
 * nobody waits for it any more.
 */
export type Mail = (
  message: { to: string; subject: string; text: string },
  signal?: AbortSignal,
) => Promise<void>;

/** Sends over SMTP. `url` is such as smtps://user:password@smtp.example.com. */
export function smtpMail(url: string, from: string): Mail {
  const transport = createTransport({
    url,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  // What is wrong with the message itself rejects too.
  return (message, signal) =>
    Promise.try(() => {
      const { to, subject, text } = message;
      return transport.sendMail({
        from,
        // As an object it is one address, whatever is in it.
        to: { name: "", address: to },
        subject: subject.replaceAll(/[\s\p{Cc}]+/gu, " "),
        text,
        signal,
        // Asks programs that answer by themselves not to.
        headers: { "Auto-Submitted": "auto-generated" },
      });
    }).then(() => undefined);
}

/** One that takes longer is given up. A mail server answers within seconds. */
const longestMail = "1 minute";
/** What the mail server said is not kept, because it can name the account that sends. */
export const sendMail = (mail: Mail, message: Parameters<Mail>[0]): Effect.Effect<Answer> =>
  Effect.tryPromise({ try: (signal) => mail(message, signal), catch: answerToMail }).pipe(
    Effect.match({ onSuccess: (): Answer => ({}), onFailure: (answer) => answer }),
    Effect.timeoutOrElse({ duration: longestMail, orElse: () => Effect.succeed(unknownMail) }),
  );
export const noMail =
  "This server has no mail set up. Its owner can do that with SMTP_URL and MAIL_FROM";

/** The mail server, if there is one. */
export class Mailer extends Context.Service<
  Mailer,
  {
    readonly canMail: boolean;
    /** It goes on when the server stops, because nobody knows then whether it was taken. */
    readonly send: (message: Parameters<Mail>[0]) => Effect.Effect<Answer>;
  }
>()("@agent-tables/server/services/mail/Mailer") {}
export const mailerLayer = (mail?: Mail) =>
  Layer.succeed(
    Mailer,
    Mailer.of({
      canMail: mail !== undefined,
      send: (message) =>
        mail === undefined ? Effect.succeed({ problem: noMail }) : sendMail(mail, message),
    }),
  );
