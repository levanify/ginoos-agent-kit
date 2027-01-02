# v0.4.1 · In the repository of all products

Agent Doc Parser is now in the repository [ginoos-agent-kit](https://github.com/levanify/ginoos-agent-kit), in the folder
`products/doc-parser`. New releases are there, under names such as `doc-parser-v1.2.3`. Older ones stay where they are. The service and the client are the same.

# v0.4.0 · An entry for Effect

For products that use the client:

- Install `effect` 4.2.3 beside the client. It is the only thing that the client needs, and it was not needed before.
- `docParser`, its options, results, errors and times are as before.
- New: `@agent-doc-parser/client/effect` with `DocParser` as a service, and `FileUnreadable`, `ParserUnavailable` and
  `ParserRefused` as typed failures.

# v0.3.0 · Wrong settings and hostile files

For products that use the client:

- `reads` says no to `.doc`, `.xls`, `.ppt` and `.rtf`. The service never could read them, and a good file was reported as
  `unreadable`. Read again what was marked like that.
- `pages` is null for `.pptx`, `.odp` and `.key`. Docling divides slides in the wrong places, so the text was on the page
  before its own. `text` is as before.
- A file that is an archive of several documents is `unreadable`. Before, it looked like wrong settings.
- A wrong address, a key that cannot be sent, a redirect and an answer that is no document parser's are `refused` at once.
  Before, some of them were tried again for an hour and then reported as `unavailable`.
- A result without a text is no longer taken for an empty file. It is `refused`, and the caller keeps the file.
- At most 200 MB of text is taken in. A file that holds more is `unreadable`.
- `parse` returns as soon as the text is ready. Before, it could wait up to three seconds longer.
- When you call a file off, `parse` always throws the reason of your signal.
- `ready()` is false for an address that sends the caller elsewhere.

For whoever runs the service:

- In Compose too, no container has more rights than it needs. Redis has an exact version, 8.12.2.
- Developing here needs Node 26. The licence is Apache-2.0.
