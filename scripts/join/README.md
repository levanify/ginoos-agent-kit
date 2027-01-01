# Bring an old repository in

```sh
pip install git-filter-repo
scripts/join/join.sh . .. mail             # the history of ../agent-mail-sdk, below products/mail
node scripts/join/link.mjs mail            # shared code by name, one lockfile, one standard, the same versions
```

The first needs a clean folder and makes a merge commit. In the history, `v0.3.0` becomes `mail-v0.3.0`, and `#12` becomes
`agent-mail-sdk#12`, so that it does not lead to a pull request of this repository. Nothing changes in the old repository.

By hand, in this order:

1. The Dockerfile is built at the top: take one of `products/crm`, with `Dockerfile.dockerignore`.
2. `scripts/pack.sh` makes what a release attaches, and `scripts/image.sh` starts an image and looks at it.
3. Name the jobs of its old workflows as scripts: `test:browser`, `test:postgres`, `test:package`, `test:image`, `test:nightly`.
4. Tests and guides that look for the lockfile, the standard or a workflow beside the product.
5. Compare with the last release: unpack both packages, and see that only what you changed differs.
