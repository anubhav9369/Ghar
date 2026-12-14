# Production avatar assets

Follow [`docs/avatar-art-guide.md`](../../docs/avatar-art-guide.md). For each appearance ID, use exactly one format:

1. **Message-aware 6×4 mood sheet:** `avatars/<id>/moods.png`
   - best match for the supplied 24-image Maa collection;
   - six columns, four rows, row-major indexing;
   - near-square cells, at least 128 px per cell; 1536×1024 or larger recommended.
2. **One uploaded image:** `avatars/<id>/portrait.png`
   - square PNG, 1024×1024 recommended, 512×512 minimum;
   - transparent background strongly preferred;
   - the same pose is reused for every reminder.
3. **Eight generic expression images:** `caring.png`, `cheerful.png`, `sleepy.png`, `concerned.png`, `scolding.png`, `delighted.png`, `approving.png`, and `affectionate.png`.
4. **Expression atlas:** `avatars/<id>/atlas.png`, arranged as 4×2 square cells in the documented expression order.

For the uploaded 24-mood default Maa sheet, save the original PNG as:

```text
public/avatars/classic/moods.png
```

Then run:

```sh
pnpm avatars:sync
pnpm build
```

## Reminder-to-cell mapping

```text
Row 1:  0 greeting/wave · 1 water · 2 meal · 3 break · 4 screen time · 5 unused
Row 2:  6 charger       · 7 unused · 8 bedtime · 9 call · 10 weather · 11 birthday
Row 3: 12 festival      · 13 posture/scold · 14 unused · 15 custom · 16 unused · 17 low battery
Row 4: 18–23 reserved for future reminder tones
```

Missing folders are valid and use the built-in vector prototype. Mixing formats, incomplete frame sets, incorrect dimensions, or invalid PNGs stop the build instead of shipping blank artwork.
