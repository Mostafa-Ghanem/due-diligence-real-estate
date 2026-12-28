# Project media (project-first)

One folder per project ID (use the slug for folder names):

```
media/projects/<slug>/
  hero/  exterior/  interior/  masterplan/  amenities/  floorplans/  brochure/  developer/
```

Rules:
- Originals only (long side >= 2000px for hero/exterior). No thumbnails, no duplicates, no AI images.
- Every file has a known source (developer site, brochure, official social account).
- Register each asset in `media/manifest.json`:

```json
{ "BM-030": { "hero": [{ "file": "projects/fouka-bay/hero/01.jpg", "source": "https://...", "width": 3000, "height": 2000 }] } }
```

Then run `npm run audit:pilot` to refresh `docs/pilot/AUDIT.md`.
