# v0.3.0 · Wrong settings and hostile files

For products that use the client:

- A wrong address, a key that cannot be sent, a redirect and an answer that is no document parser's are `refused` at once.
  Before, some of them were tried again for an hour and then reported as `unavailable`.
- A result without a text is no longer taken for an empty file. It is `refused`, and the caller keeps the file.
- At most 200 MB of text is taken in. A file that holds more is `unreadable`.
- `parse` returns as soon as the text is ready. Before, it could wait up to three seconds longer.
- When you call a file off, `parse` always throws the reason of your signal.
- `ready()` is false for an address that sends the caller elsewhere.

For whoever runs the service:

- In Compose too, no container has more rights than it needs. Redis has an exact version, 8.12.2.
- The packages and the licence, Apache-2.0, are otherwise the same. Developing here needs Node 26.
