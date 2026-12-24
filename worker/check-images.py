"""Verify the same content-addressed filenames used by the Worker, including animated WebP."""

from hashlib import sha256
from pathlib import Path
from PIL import Image


images = list(Path("assets/img/blog").glob("*/*.webp"))
images += list(Path("assets/img/documents").glob("*/*.webp"))
frames = 0
for path in images:
    if path.stem != sha256(path.read_bytes()).hexdigest()[:24]:
        raise ValueError(f"Image filename does not match content: {path}")
    with Image.open(path, formats=["WEBP"]) as image:
        for frame in range(image.n_frames):
            image.seek(frame)
            image.load()
            frames += 1

print(f"Verified {len(images)} article images, {frames} frames")

thumbnails = list(Path("assets/img/youtube").glob("yt-*.jpg"))
for path in thumbnails:
    with Image.open(path, formats=["JPEG"]) as image:
        if image.width < 320 or image.height < 180:
            raise ValueError(f"Unexpected thumbnail size: {path}")
        image.load()
print(f"Verified {len(thumbnails)} YouTube thumbnails")
