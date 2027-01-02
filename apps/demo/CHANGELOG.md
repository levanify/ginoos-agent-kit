# Changes

What changed for people who use the setup program or the demo. Earlier notes are in the
[releases](https://github.com/levanify/miso-agent-stack/releases?q=demo).

## 0.9.0 (3 January 2027)

Agent Kit is now called **Miso Agent Stack**. This version installs the first releases with the new name: Kit 0.4.0,
Access 0.6.1, Sites 0.8.1, Harness 0.8.0 and Memory 0.12.1. The other products stay as they were in 0.8.0.

- **Setup program:** it says Miso Agent Stack, and the addresses at the end stand in straight columns beside the longer name.
  In your Agent Access, the gateway gets the new name too. Your folder `.agent-kit/`, the file `agent-kit.json`, and the
  connection `agent-kit` in your chat apps stay as they are.
- **Demo:** its agent is called Miso.

To update a setup, stop it with `--stop`, get this version, and start it again in the same folder. It first copies all data
to `.agent-kit/backups/`.
