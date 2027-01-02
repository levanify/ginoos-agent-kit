# Changes

What changed for people who use the setup program or the demo. Earlier notes are in the
[releases](https://github.com/levanify/miso-agent-stack/releases?q=demo).

## 0.9.0 (3 January 2027)

Agent Kit is now called **Miso Agent Stack**. This version installs Kit 0.4.0, the first one with the new name, and the same
releases of the products as 0.8.0.

- **Setup program:** it says Miso Agent Stack, and the addresses at the end stand in straight columns beside the longer name.
  In your Agent Access, the gateway gets the new name too. Your folder `.agent-kit/`, the file `agent-kit.json`, and the
  connection `agent-kit` in your chat apps stay as they are.
- **Demo:** its agent is called Miso.

To update a setup, stop it with `--stop`, get this version, and start it again in the same folder. It first copies all data
to `.agent-kit/backups/`.
