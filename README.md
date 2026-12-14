Replace existing:

apps/backend/medusa-config.ts
apps/backend/modules
apps/backend/subscribers

## Keep the overlay in sync

From this repository, run `./sync-from-medusa.sh sync` to copy the files already
present in `code/` from the local `../medusajs-andyswatches/apps/backend` tree.
Run `./sync-from-medusa.sh check` to report differences without changing files.
The script never adds new overlay paths or deletes existing ones; review those
changes separately because the overlay replaces whole directories on deployment.

To sync automatically before commits in this checkout, run:

```sh
git config core.hooksPath .githooks
```

The pre-commit hook syncs and stages changed overlay files. The two repositories
still need separate commits and pushes before deployment.
