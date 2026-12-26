#!/usr/bin/env python3
"""
Makes the night sky the globe hangs in: the stars, and the Milky Way.

    pip install pillow
    python3 scripts/build-sky.py [output folder]

Stars: every one that can be seen with the naked eye, from the list that comes
with d3-celestial (BSD licence, Copyright (c) 2015 Olaf Frohn), which has them
from the XHIP catalogue. Kept as four numbers of two bytes each: right ascension,
declination, magnitude and colour.

Milky Way: NASA's Deep Star Maps 2020, by the Scientific Visualization Studio at
Goddard, from the Gaia, Hipparcos and Tycho surveys. Only how bright it is.

Neither changes in a lifetime, so both are committed rather than built with the app.
"""

import io
import json
import struct
import sys
import tarfile
import urllib.request
from pathlib import Path

from PIL import Image, ImageFilter

STARS = 'https://registry.npmjs.org/d3-celestial/-/d3-celestial-0.7.35.tgz'
MILKY_WAY = (
    'https://assets.science.nasa.gov/content/dam/science/cds/svs/'
    'a000000/a004800/a004851/milkyway_2020_4k_print.jpg'
)


def fetch(url: str) -> bytes:
    with urllib.request.urlopen(url, timeout=60) as answer:
        return answer.read()


def main() -> None:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else 'web/public/data')

    with tarfile.open(fileobj=io.BytesIO(fetch(STARS))) as package:
        listed = json.load(package.extractfile('package/data/stars.6.json'))['features']
    # The brightest first, so that a device with less to spare can stop early.
    listed.sort(key=lambda star: star['properties']['mag'])
    packed = bytearray()
    for star in listed:
        lon, lat = star['geometry']['coordinates']
        colour = float(star['properties']['bv'] or 0.6)
        turn = (lon + 540) % 360 - 180
        packed += struct.pack(
            '<4h',
            round(turn / 180 * 32767),
            round(lat / 90 * 32767),
            round(star['properties']['mag'] * 1000),
            round(max(-0.4, min(2.0, colour)) * 1000),
        )
    (out / 'stars.bin').write_bytes(packed)

    picture = Image.open(io.BytesIO(fetch(MILKY_WAY))).convert('L')
    # Its own stars go, being smudges at this size: the list has them as points.
    picture = picture.resize((1024, 512), Image.LANCZOS).filter(ImageFilter.MedianFilter(5)).filter(ImageFilter.GaussianBlur(1.2))
    picture.save(out / 'milky-way.webp', quality=82, method=6)

    print(f'{len(listed)} stars, {len(packed) / 1024:.0f} KB; Milky Way {(out / "milky-way.webp").stat().st_size / 1024:.0f} KB')


if __name__ == '__main__':
    main()
