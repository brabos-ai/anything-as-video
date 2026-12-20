# Migrations

Format changes between versions become numbered files `NNNN-description.mjs` that export `export async function up(ctx)`. `aav install`/`aav update` runs each migration once and records its id in `manifest.json` (`migrations`). There are no migrations yet.
