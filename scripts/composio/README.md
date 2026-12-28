# Composio media + 2026 research job

Runs inside the Composio remote workbench (it has internet access, web search, page fetch
and an LLM helper), so it costs no Claude tokens per project.

Files:
- `job.py`: media download (curated Drive inventory first, then 2026 web images and
  brochures). Images are resized to max 1920px WebP q76, deduplicated by SHA-1, filed per
  project under `media/projects/<slug>/<category>/`. Max 12 images and 2 brochures per project.
- `job2.py`: per-project research. It runs `COMPOSIO_SEARCH_WEB`, fetches the top 4 sources with
  `COMPOSIO_SEARCH_FETCH_URL_CONTENT`, then runs an LLM extraction that must cite a source
  URL and a verbatim quote for every field. It also collects image links and PDF links for `job.py`.

Run in the workbench:
```python
exec(open('job.py').read()); exec(open('job2.py').read())
threading.Thread(target=runner, daemon=True).start()
```
Outputs: `manifest.json` → `media/manifest.json` and `research.json` → `data/research/research-2026.json`.
After both files are committed to the repo, run `node scripts/apply-research.mjs`.

Rights: assets with `sourceType: THIRD_PARTY_WEB` come from broker sites. Review them,
and replace them with official media before launch where needed (`reviewed: false` until checked).
