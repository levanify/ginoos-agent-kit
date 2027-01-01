import { ArrowRight } from "lucide-react";
import { signIn } from "./browser.ts";

export const logo = (
  <div className="logo">
    <svg
      aria-hidden="true"
      width="29"
      height="29"
      viewBox="0 0 32 32"
      fill="currentColor"
    >
      <path d="M0 28 13 4h7L7 28zM11 28l11-20 4 7-7 13zM23 28l5-9 4 9z" />
    </svg>
    Agent CRM
  </div>
);

/** What stands instead of the workspace. Only a CRM without Agent Access asks for a token. */
export function Outside({
  asksToken,
  message,
}: {
  asksToken: boolean;
  message: string;
}) {
  return (
    <main className="login">
      <form
        className="panel"
        onSubmit={(event) => {
          event.preventDefault();
          signIn(String(new FormData(event.currentTarget).get("token")).trim());
        }}
      >
        {logo}
        {asksToken && (
          <>
            <h2>Sign in to your workspace</h2>
            <label>
              Access token
              <input name="token" type="password" required />
            </label>
            <button type="submit" className="primary">
              Sign in <ArrowRight size={16} />
            </button>
          </>
        )}
        {message && <small role="alert">{message}</small>}
      </form>
    </main>
  );
}
