# Miso Agent Stack Documentation

The documentation site for Miso Agent Stack—open-source workspace products that people and AI agents use together on your own servers.

**Read it at [levanify.github.io/miso-agent-stack](https://levanify.github.io/miso-agent-stack/).**

[![One company, five agents: watch the 3-minute film about Miso Agent Stack](public/film-link.jpg)](https://levanify.github.io/miso-agent-stack/#film)

## Local development

Install the Node version listed in `.node-version` at the top of the repository, along with pnpm (`npm install --global pnpm@10.34.11`). Then, in this folder:

```sh
pnpm install
pnpm dev      # preview pages while you write
pnpm film     # fetch the film of the front page, 48 MB that git does not keep
pnpm check    # run all checks required by CI
```

Every page is a Markdown file. A merge into `main` publishes the site, once GitHub Pages is switched on: in the settings of the repository, under **Pages**, choose **GitHub Actions** as the source. Then start the workflow **Documentation** once by hand. See [AGENTS.md](AGENTS.md) for where everything lives.

## Updating after an SDK release

```sh
pnpm versions
pnpm check
```

`pnpm versions` looks up the latest release of each SDK on GitHub, and updates `versions.json`. All other pages pull their version numbers from `versions.json`.

License: Apache-2.0.
