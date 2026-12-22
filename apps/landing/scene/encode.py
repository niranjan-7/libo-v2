"""Turns rendered PNG frames into what the page loads: pictures for scrolling, a video for the button, a sharing image.

python scene/encode.py RENDER_DIR FFMPEG   (needs Pillow; RENDER_DIR holds wide/, tall/ and the two stills)
"""
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

src, ffmpeg, here = Path(sys.argv[1]), sys.argv[2], Path(__file__).parent
out = here.parent / "public" / "film"
# Every how many frames scrolling gets a picture. Keep the counts in src/film.ts in step.
EVERY = {"wide": 2, "tall": 3}


def avif(job):
    a, b, q = job
    b.parent.mkdir(parents=True, exist_ok=True)
    Image.open(a).convert("RGB").save(b, "AVIF", quality=q, speed=4)
    return b.stat().st_size


for shape, every in EVERY.items():
    # The first picture is what people see while the rest load, so it gets more bytes.
    pngs = sorted((src / shape).glob("*.png"))[::every]
    jobs = [(p, out / shape / f"{i:03d}.avif", 75 if i == 0 else 46) for i, p in enumerate(pngs)]
    with ThreadPoolExecutor(8) as pool:
        sizes = list(pool.map(avif, jobs))
    # H.264 plays everywhere. Colours are tagged so the video matches the pictures it takes over from.
    subprocess.run([
        ffmpeg, "-y", "-loglevel", "error", "-framerate", "60", "-i", str(src / shape / "%03d.png"),
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p", "-c:v", "libx264", "-preset", "slow",
        "-crf", "23", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-movflags", "+faststart", "-an", str(out / f"{shape}.mp4")], check=True)
    video = (out / f"{shape}.mp4").stat().st_size
    print(shape, len(sizes), "pictures", round(sum(sizes) / 1e6, 2), "MB, video", round(video / 1e6, 2), "MB")
for shape in ("wide", "tall"):
    Image.open(src / f"still-{shape}.png").convert("RGB").save(out / f"still-{shape}.webp", quality=82, method=6)

im = Image.open(src / "still-wide.png").convert("RGB")
im = im.resize((1200, 675), Image.LANCZOS).crop((0, 22, 1200, 652))
d = ImageDraw.Draw(im)
font = ImageFont.truetype(str(here / "assets" / "anek-condensed.ttf"), 104)
for i, line in enumerate(("Know where", "every book is")):
    d.text((56, 392 + i * 94), line, font=font, fill="white")
im.save(here.parent / "public" / "og.jpg", quality=88)
