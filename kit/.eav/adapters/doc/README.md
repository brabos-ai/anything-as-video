# Adapter: doc (documents and spreadsheets)

`eav plan report.pdf data.xlsx [--draft]` or `eav plan --doc a.docx,b.pptx [--draft]`

- Picks up `.pdf`, `.docx`, `.pptx`, `.xlsx`, `.xls`, `.csv` and `.tsv` on its own.
- CSV and TSV are read directly. The other formats go through [MarkItDown](https://github.com/microsoft/markitdown) (MIT), which `eav setup --docs` installs in its own Python virtual environment with pinned, hashed requirements (`kit/.eav/docs/requirements.lock.txt`). Without it, the file stays in `inputs/` with a note saying to run `eav setup --docs`; nothing fails.
- Writes `inputs/doc/<id>/<name>.md` (the text, secrets masked) and `inputs/doc/<id>/tables.json` (each table with its numeric columns).
- Adds an `<id>-outline` claim (the headings) and one `<id>-t<n>` claim per table to `analysis.json`.
- With `--draft`: format `infographic` when the first table has numbers (a `ChartScene`, line for dates or months, bars otherwise), `doc-summary` when it does not.

## Rules it feeds

- `chart-data-source` (error): every value in a `ChartScene` matches the table in `props.source`, within rounding.
- `chart-items` (warning): up to 8 bars or points.

## Example and test

- Example spreadsheet: `examples/adapters/orders-by-month.csv`.
- Tests: `test/adapters.test.mjs` (tables, CSV chart, Excel through MarkItDown when installed, the note when it is not).
