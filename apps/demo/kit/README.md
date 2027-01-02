# The setup of Miso Agent Stack

Asks a few questions, then gets the products you want, connects them to one sign-in and starts them.

Most people let [their agent](../SETUP.md) use it. By yourself, with the file of a [release](https://github.com/levanify/miso-agent-stack/releases), unpacked:

```sh
node package/dist/main.js ../agent-kit
```

From a checkout of this repository, in `apps/demo`, `pnpm run kit ../../../agent-kit` is the same. `--help` lists everything it can do without questions. Run it again in the same folder to start, or to change it.

It is not on npm yet. `create-agent-kit` there belongs to somebody else. This one is made to be published as `@levanify/create-agent-kit`, and then `npm create @levanify/agent-kit` does the same: `scripts/pack.sh <folder>` makes the file.

[`pins.json`](pins.json) names the release of each SDK. `pnpm pins` writes it.
