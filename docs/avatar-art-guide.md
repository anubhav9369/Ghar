# Ghar avatar art guide

This is the production handoff for replacing Ghar's built-in vector prototypes with polished 3D character renders. It turns one visual direction into **one coherent family of 10 mothers × 8 expressions** rather than 80 unrelated generations.

The application already understands the supported delivery formats below. No renderer code needs to change when final art arrives.

## 1. Creative target

Create a collection of cute, wholesome Indian mother avatars for a modern family-oriented application. Each mother is approximately 35–50 years old, with natural Indian facial features, warm medium-brown skin, expressive large brown eyes, softly rounded cheeks, expressive eyebrows, a small bindi, and a warm natural smile.

The family should feel:

- loving, caring, approachable and gently playful;
- adult and reassuring—not childlike, comedic or caricatured;
- polished enough for a modern desktop and mobile product;
- recognizably related through one design system while remaining easy to distinguish at 96–168 px.

Every image is a centered bust portrait. Both hands rest naturally along the bottom edge, as though the character is leaning over a ledge to check on the user.

## 2. Master generation prompt

Use this as the locked base prompt for every render. Replace only the bracketed fields.

> A polished high-quality 3D animated-film character portrait of an Indian mother, age 35–50, [VARIANT DESCRIPTION]. Warm medium-brown Indian skin, natural Indian facial features, softly rounded face, slightly chubby cheeks, large detailed warm-brown eyes with realistic catchlights, expressive natural eyebrows, a warm subtle smile, a small tasteful red bindi, [EARRING DESCRIPTION], and a reassuring caring “mom” presence. [EXPRESSION DIRECTION]. Head-and-shoulders / bust-up framing, centered and nearly symmetrical, facing camera at eye level, both hands resting naturally along the bottom edge in a welcoming leaning-in pose. Appealing adult proportions, detailed stylized eyes, realistic-but-stylized skin and hair, smooth premium textures, subtle subsurface scattering, soft studio key light from upper left, gentle warm fill, restrained rim light, soft dimensional shadows, consistent 50 mm portrait-camera feel. Transparent background with clean alpha, no environment. Same face proportions, camera distance, pose, lighting direction, rendering quality and color treatment as the approved Ghar character-family reference. Professional, wholesome, emotionally warm application avatar, readable at small size.

### Negative prompt

> child, teenager, elderly caricature, baby proportions, giant head, anime, chibi, flat vector, photorealistic photograph, uncanny skin, plastic doll, exaggerated comedy, angry face, shouting, open screaming mouth, crossed eyes, asymmetrical eyes, extra fingers, missing fingers, extra hands, floating hands, cropped hands, cropped hair, hat, heavy bridal makeup, heavy jewellery except where requested, nose ring, text, letters, logo, watermark, UI, frame, border, props, room, scenery, patterned background, opaque background, harsh spotlight, blown highlights, crushed shadows, inconsistent camera angle, profile view, full body

## 3. The ten approved variants

Use `id` exactly as written; it is the folder name and the persisted application value.

| ID | Product name | Append to `[VARIANT DESCRIPTION]` | Earrings | Personality to preserve |
|---|---|---|---|---|
| `classic` | Classic Maa | Neatly center-parted smooth black hair, gathered cleanly behind her head; timeless understated style; deep rose saree and blouse | tiny round gold studs | Warm, composed, quietly reassuring |
| `soft-waves` | Gentle Maa | Soft shoulder-length black-brown waves with a tidy center part and gentle volume; deep teal saree | simple short gold drops | Soft-spoken, patient, affectionate |
| `side-part` | Playful Maa | Smooth side-parted black hair with one softly swept section framing the forehead; indigo saree | tiny round gold studs | Bright, lightly playful, encouraging |
| `low-bun` | Calm Maa | Smooth hair gathered into a visible elegant low bun behind one side of the neck; muted plum saree | simple short gold drops | Grounded, practical, dependable |
| `loose-waves` | Sunny Maa | Loose flowing dark waves reaching the shoulders, slightly more open and lively than the soft-waves version; turmeric-gold saree | tiny round gold studs | Open-hearted, lively, optimistic |
| `swept-back` | Steady Maa | Dark hair swept cleanly back from the forehead with subtle volume and a neat gathered back; peacock-blue saree | simple short gold drops | Confident, capable, protective |
| `silver-strands` | Wise Maa | Dark charcoal hair with natural subtle silver strands concentrated around the center part and temples, neatly gathered; slate-blue saree | small silver or pearl studs | Wise, serene, deeply comforting |
| `traditional-bun` | Traditional Maa | Neatly center-parted hair gathered into a classic round Indian bun, graceful and traditional without flowers or props; deep vermilion saree | restrained small gold jhumkas | Graceful, nurturing, tradition-loving |
| `round-glasses` | Thoughtful Maa | Neatly center-parted dark hair and simple thin round glasses with clear lenses; mustard-olive saree | small cream pearl studs | Thoughtful, curious, gently amused |
| `elegant-earrings` | Festive Maa | Smooth side-parted black hair, tidy and elegant; berry-plum saree | elegant but restrained gold chandbali earrings, clearly visible | Elegant, celebratory, warmly expressive |

Do not change apparent ethnicity, age range, face scale, eye scale, nose style or body framing to create variety. Variety comes from hair silhouette, accessory, jewel-tone clothing and subtle personality.

## 4. The eight expression frames

The order is an application contract. For an atlas, it is row-major: four across the top, four across the bottom.

| Frame | File | Direction |
|---:|---|---|
| 0 | `caring.png` | Default warmth. Soft closed-mouth smile, attentive eyes, relaxed brows. This is the identity/reference frame. |
| 1 | `cheerful.png` | Brighter natural smile, eyes a little more open, pleased but not laughing. |
| 2 | `sleepy.png` | Gently lowered eyelids and a tiny tired smile; calm, never ill or sad. |
| 3 | `concerned.png` | Inner brows subtly raised, attentive eyes, small concerned mouth; caring rather than alarmed. |
| 4 | `scolding.png` | One brow slightly raised, eyes gently narrowed, restrained straight mouth—the affectionate “I told you” look, never angry. |
| 5 | `delighted.png` | Warm celebratory smile, softly crinkled eyes; joyful but not exaggerated or open-mouthed shouting. |
| 6 | `approving.png` | Small proud smile and a subtle nod-like chin angle while keeping the camera/pose effectively fixed. |
| 7 | `affectionate.png` | Deepest warmth: very soft eyes, relaxed brows and tender natural smile; no hearts or added props. |

### Atlas layout

```text
┌────────────┬────────────┬────────────┬────────────┐
│ 0 caring   │ 1 cheerful│ 2 sleepy   │ 3 concerned│
├────────────┼────────────┼────────────┼────────────┤
│ 4 scolding │ 5 delighted│ 6 approving│7 affectionate│
└────────────┴────────────┴────────────┴────────────┘
```

## 5. Consistency workflow

A text prompt alone will not keep 80 images consistent. Use this order:

1. **Create one anchor:** generate `classic/caring.png` first. Iterate until the face, age, hands, lighting and crop are approved.
2. **Lock the identity system:** retain the seed and use the approved image as an image-reference / character-reference for all following work. Use the strongest identity weight that still allows hair changes.
3. **Create the other nine caring frames:** change only the variant paragraph. Compare all ten side by side before making expressions.
4. **Lock each mother:** for each variant, use its approved caring frame as the primary character reference and the Classic frame as a secondary family/style reference.
5. **Create seven expression frames per mother:** change only `[EXPRESSION DIRECTION]`. Keep camera, pose, hand placement, clothing, hair and accessories fixed.
6. **Normalize:** align and scale every frame to the same guides before export. Do not rely on the generator's crop.
7. **Review at product size:** inspect at 168×154 px (overlay) and 54×54 px (settings thumbnail), not only at 1024 px.

If the generator supports a fixed seed, ControlNet/reference pose, character reference, or style reference, use all applicable controls. A stable reference image matters more than repeatedly expanding the prose prompt.

## 6. Technical delivery

### Message-specific format: the uploaded 6×4 mood sheet

Save the original 24-cell PNG as:

```text
public/avatars/classic/moods.png
```

The sheet must have six columns and four rows in row-major order. Cells should be near-square and at least 128×128 px; 1536×1024 (256 px per cell) or larger is recommended. Transparent cells are best, but a true black background also blends into Ghar's black ledge. Do not add outer margins or unequal gutters.

Ghar maps reminder meaning directly to the uploaded props and poses:

| Reminder | Cell | Visual from supplied sheet |
|---|---:|---|
| Morning greeting | 0 | Waving hello |
| Drink water | 1 | Drinking from glass |
| Have a meal | 2 | Eating |
| Take a break | 3 | Relaxed, chin in hands |
| Long screen session | 4 | Looking at laptop |
| Charger connected | 6 | Holding charger plug |
| Bedtime | 8 | Yawning |
| Call home | 9 | Happy phone call |
| Weather | 10 | Looking toward rain cloud |
| Birthday | 11 | Birthday cake |
| Festival | 12 | Namaste |
| Posture | 13 | Gently scolding / pointing |
| Custom reminder | 15 | Raised reminder finger |
| Low battery | 17 | Worried with low-battery icon |

Cells 5, 7, 14, 16, and 18–23 remain available for future reminder tones. Props in this sheet are intentional semantic cues; they are an exception to the no-props rule for generic expression assets.

The original chat attachment must also be saved into the workspace. Chat preview pixels are not exposed as a packageable source file.

### Fastest format: one uploaded portrait

For an immediate replacement, provide one image:

```text
public/avatars/classic/portrait.png
```

It must be a square PNG, 1024×1024 px preferred and 512×512 px minimum. A clean transparent background is strongly preferred. Keep the entire hairstyle, shoulders, and both hands inside the canvas with at least 3% breathing room.

Ghar reuses this one caring pose for every reminder. This is ideal for approving the character identity before commissioning all moods. Later, remove `portrait.png` and replace it with `moods.png`, the complete individual frame set, or `atlas.png`; do not mix formats in one folder.

If you upload the image in chat, also save or drag the original PNG into the workspace at the path above. A chat preview alone is not a packageable project file.

### Preferred full format: individual frames

```text
public/avatars/
  classic/
    caring.png
    cheerful.png
    sleepy.png
    concerned.png
    scolding.png
    delighted.png
    approving.png
    affectionate.png
  soft-waves/
    ...same eight names...
  ...one folder per ID...
```

Requirements:

- PNG with full alpha transparency (RGBA), sRGB;
- 1024×1024 px preferred; 512×512 px minimum;
- all eight frames for one mother must have exactly the same dimensions;
- truly transparent background—not white, checkerboard, or matte-colour pixels;
- no external drop shadow cut off by the canvas; contained soft character shading is expected;
- crown/hair begins around 3–6% from the top;
- eye line around 39–43% of canvas height;
- shoulders fill approximately 82–96% of canvas width near the bottom;
- fingertips/hands finish on the bottom edge without being cropped above the knuckles;
- at least 3% transparent side breathing room at the widest hair/accessory point.

The application loads only the active expression image. Individual files are preferred while art is being revised because one bad expression can be replaced independently.

### Alternative format: one atlas

Place `atlas.png` in the variant folder and provide no individual frame files.

- 4096×2048 px preferred (eight 1024×1024 cells);
- 2048×1024 px minimum (eight 512×512 cells);
- exactly 4 columns × 2 rows;
- cells must be square;
- each character must have identical alignment and scale within its cell;
- transparent RGBA PNG, sRGB.

PNG is intentionally the shipping baseline. It preserves alpha and works across the project's macOS 10.15+ and Windows WebView targets without relying on newer AVIF/WebP support. Optimized alternatives can be evaluated after final art is approved.

## 7. Import workflow

Run:

```sh
pnpm avatars:sync
```

This runs automatically before `pnpm dev` and `pnpm build`. The script:

1. scans the ten known folders;
2. accepts exactly one of `moods.png`, `portrait.png`, `atlas.png`, or all eight named frame PNGs;
3. reads PNG IHDR dimensions without an image-processing dependency;
4. validates a 6×4 near-square mood grid, or rejects non-square/static cells, undersized art, mismatched frame sizes, partial sets, mixed formats, and unknown folder names;
5. writes `src/data/avatar-assets.generated.ts` with web asset URLs;
6. leaves any missing variant on its built-in vector prototype.

Never edit `avatar-assets.generated.ts` by hand. It is deterministic generated code.

The renderer's priority is:

```text
message-specific mood cell → individual expression frame → atlas cell → one static portrait → built-in vector prototype
```

A file that later fails to load at runtime also falls back to the vector version, so broken art cannot leave a blank avatar.

## 8. Acceptance checklist

Before approving a mother:

- [ ] Reads as an Indian woman around 35–50, not a teenager or elderly caricature.
- [ ] Same core face proportions, eye construction and render language as Classic Maa.
- [ ] Large eyes are warm brown and detailed, not black discs.
- [ ] Expression is readable at 54 px without becoming exaggerated.
- [ ] Hair silhouette clearly matches the assigned variant and differs from neighbouring variants.
- [ ] Bindi is small and consistently positioned.
- [ ] Earrings match the assigned type and remain inside the safe canvas.
- [ ] Glasses have clear lenses and do not distort or hide the eyes.
- [ ] Both hands are anatomically plausible, rest along the bottom, and have the correct number of fingers.
- [ ] Hair, shoulders, earrings and hands do not jump between expression frames.
- [ ] Lighting direction, skin treatment, camera and crop match all other family members.
- [ ] Alpha edge is clean at 200% zoom: no white/grey halo or leftover background.
- [ ] No text, logo, watermark, scenery, frame or UI; only the explicitly mapped mood-sheet props are allowed.
- [ ] You have commercial rights to use and redistribute the generated/rendered work in the free application.

## 9. Mobile-safe composition

The same frames will later appear in phone widgets and notification surfaces. Keep the face and bindi inside the central 60% of width and the upper 68% of height. Hair and earrings may enter the outer area; eyes, mouth and bindi may not. This leaves room for circular, squircle and rounded-rectangle crops without regenerating the family.
