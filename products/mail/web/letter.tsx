import { Download, FileText } from "lucide-react";
import { useState } from "react";
import type { Detail } from "../src/types.ts";
import { download } from "./common.tsx";
import { size } from "./words.ts";
/** The body of a message. */
export function Letter({ m }: { m: Detail }) {
  const [text, setText] = useState(false);
  const html = m.html.replace(/<img\b[^>]*>/gi, (tag) => {
    const cid = tag.match(/src="cid:([a-z0-9._@+-]+)"/i)?.[1];
    const f = cid && m.files.find((f) => f.cid === cid);
    return f && /^image\/(png|gif|jpeg|webp)$/i.test(f.type) && /^[a-z0-9+/]+=*$/i.test(f.data)
      ? tag.replace("cid:" + cid, "data:" + f.type + ";base64," + f.data)
      : "";
  });
  return (
    <>
      {m.html && (
        <button type="button" className="texttoggle" onClick={() => setText(!text)}>
          {text ? "Show formatted" : "Plain text"}
        </button>
      )}
      {!m.text.trim() && !html.includes("<img") && (
        <p className="letter">
          This message has no text. Pictures from other sites are not loaded.
        </p>
      )}
      {m.html && !text ? (
        <div
          className="letter"
          // biome-ignore lint/security/noDangerouslySetInnerHtml: the one place for it, after `safe` on the server
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div className="letter plaintext" dir="auto">
          {m.text}
        </div>
      )}
      {!!(m.files.length || m.omitted) && (
        <div className="attachments">
          {m.files.map((f, i) => (
            <button type="button" key={i} onClick={() => download(f)}>
              <FileText />
              <span>
                {f.name}
                <small>{size(f.size)}</small>
              </span>
              <Download />
            </button>
          ))}
          {m.omitted?.map((name, i) => (
            <span key={i}>
              {name}
              <small>Attached. Open this message in Outlook to see it.</small>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
