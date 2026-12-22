# Libo landing page

Live at https://libo-library.vercel.app (Vercel project `libo-library`). Plain TypeScript and CSS built with Vite.

- Run it: `npm run dev -w @library/landing` (port 5175)
- Deploy it: with the Vercel project connected to GitHub, merging to `master` publishes it and pull requests get a preview.
  By hand, run `npx vercel deploy --prod` from the repository root (the project builds `apps/landing` itself).

## The opening film

`scene/library.py` builds the model library in Blender from `src/layout.json`, the same floor the page's search map
draws. If you change the layout, render the film again (about 15 minutes on an RTX 4070 Ti Super; needs an OptiX GPU):

```bash
blender -b --factory-startup --python scene/library.py -- --shape wide --out render/wide --frames 541
blender -b --factory-startup --python scene/library.py -- --shape tall --out render/tall --frames 541
blender -b --factory-startup --python scene/library.py -- --shape wide --out render --still
blender -b --factory-startup --python scene/library.py -- --shape tall --out render --still
python scene/encode.py render ffmpeg   # needs Pillow and ffmpeg; writes public/film and public/og.jpg
```

Scrolling draws pictures (every 2nd frame, or every 3rd on tall windows). The "Follow a book" button plays all 541 as
a 60 fps video through the same canvas, fetched only when someone reaches for the button.

Windows wider than they are tall get the wide film, others the tall one. With reduced motion or data saver on, or
without JavaScript, the page shows stills instead.
