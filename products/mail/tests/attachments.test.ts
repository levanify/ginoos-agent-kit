// What happens to the files of a message when it is read, forwarded and saved.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { FilePart } from "../src/sdk.ts";
import { fake, input, must } from "./helpers.ts";

const json = Response.json.bind(Response);
const text = {
  "@odata.type": "#microsoft.graph.fileAttachment",
  id: "f",
  name: "a.txt",
  contentType: "text/plain",
  contentBytes: "aGk=",
};
const others = [
  { "@odata.type": "#microsoft.graph.itemAttachment", id: "i", name: "Attached mail" },
  { "@odata.type": "#microsoft.graph.referenceAttachment", id: "r", name: "Cloud file" },
];
test("Outlook mail with an attachment that only Outlook can open names it, and is not forwarded without it", async () => {
  for (const other of [undefined, ...others]) {
    const { box, calls, db, a } = await fake("outlook", (path) => {
      if (path.includes("/create")) return json({ id: "d" });
      const id = must(path.split(/[/?]/)[2]);
      if (path.endsWith("/attachments"))
        return json({ value: [text, ...(other && id === "m" ? [other] : [])] });
      return json({ id, isDraft: id === "d", hasAttachments: true, changeKey: "k" });
    });
    const m = await box.open("m");
    assert.deepEqual(
      m.files.map((f) => f.name),
      ["a.txt"],
    );
    assert.deepEqual(m.omitted, other && [other.name]);
    assert.ok(!("omitted" in must(await db.find(a, "m"))));
    const forward = box.drafts.save({ ...input, kind: "forward", parent: "m", files: m.files });
    if (other)
      await assert.rejects(forward, { code: "unsupported", message: /Forward it in Outlook/ });
    else await forward;
    assert.equal(calls.filter((c) => c.path.includes("/createForward")).length, other ? 0 : 1);
    // An answer does not take the attachments along.
    await box.drafts.save({ ...input, kind: "reply", parent: "m" });
  }
});
test("a picture inside an Outlook message stays inside, whatever its size", async () => {
  for (const size of [1000, 3200000])
    for (const cid of ["picture", undefined]) {
      const file: FilePart = {
        name: "p.png",
        type: "image/png",
        size,
        data: Buffer.alloc(size).toString("base64"),
        cid,
      };
      const { box, calls } = await fake("outlook", (path, init) => {
        if (path.endsWith("createUploadSession"))
          return json({ uploadUrl: "https://outlook.office.com/up" });
        if (path.endsWith("/attachments")) return json({ value: [] });
        return json(
          init.method === "POST" ? { id: "d" } : { id: "d", isDraft: true, changeKey: "k" },
        );
      });
      await box.drafts.save({ ...input, files: [file] });
      const upload = must(
        calls.find((c) => c.path.includes("/attachments") && c.init.method === "POST"),
      );
      const body = JSON.parse(String(upload.init.body));
      const { isInline, contentId } = body.AttachmentItem ?? body;
      assert.deepEqual([isInline, contentId], [!!cid, cid], size + " bytes");
    }
});
test("a file whose type is no type can be forwarded", async () => {
  const types = {
    "application/pdf": "application/pdf",
    pdf: "",
    "application/x-pdf file": "",
    "*/*": "",
    "": "",
    "text/plain; charset=utf-8": "text/plain",
  };
  for (const [type, right] of Object.entries(types)) {
    const lines = [
      "Subject: x",
      "MIME-Version: 1.0",
      "Content-Type: multipart/mixed; boundary=b",
      "",
      "--b",
      "Content-Type: " + type,
      "Content-Disposition: attachment" + (type && '; filename="a.txt"'),
      "Content-Transfer-Encoding: base64",
      "",
      "aGk=",
      "--b--",
      "",
    ];
    const raw = Buffer.from(lines.join("\r\n")).toString("base64url");
    const gmail = await fake("gmail", (path) => {
      const message = {
        id: "v",
        threadId: "t",
        raw,
        labelIds: [path.startsWith("/drafts") ? "DRAFT" : "INBOX"],
      };
      return json(path === "/drafts" ? { id: "d" } : { ...message, message });
    });
    const outlook = await fake("outlook", (path) => {
      if (path.endsWith("/attachments"))
        return json({ value: [{ ...text, contentType: type, name: type && text.name }] });
      return json({
        id: path.includes("/m") && !path.includes("create") ? "m" : "d",
        isDraft: !path.startsWith("/messages/m?"),
        hasAttachments: true,
        changeKey: "k",
      });
    });
    for (const { box } of [gmail, outlook]) {
      const { files } = await box.open("m");
      assert.deepEqual(files[0]?.name, type ? "a.txt" : "Attachment");
      assert.deepEqual(
        files.map((f) => f.type),
        [right || "application/octet-stream"],
        type,
      );
      await box.drafts.save({ ...input, kind: "forward", parent: "m", files });
    }
  }
});
