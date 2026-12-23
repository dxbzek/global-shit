#!/usr/bin/env python3
"""
Draws the city lights the globe shows on its night side.

    pip install pillow numpy
    python3 scripts/build-lights.py [output folder]

Source: NASA's Black Marble, a survey of the Earth at night by the VIIRS
instrument, from the Global Imagery Browse Services. It is fetched at twice the
size it is kept at, because averaging four pixels into one is what makes a small
town a clean point rather than a speck of noise.

Black Marble also shows moonlit land, ice and sea, all of it blue. Lamps are warm
or white, so what is left of the red once the blue is taken out is lamplight.

The result is one grey picture, white where it is lit, kept in two sizes: the
larger for screens that can show it. It changes only when NASA publishes a new
survey, so it is committed rather than built with the app.
"""

import io
import sys
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

WIDTH = 8192
TILE = 2048
DEGREES = 45
WMS = (
    'https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi?SERVICE=WMS&REQUEST=GetMap&VERSION=1.1.1'
    '&LAYERS=VIIRS_Black_Marble&SRS=EPSG:4326&STYLES=&FORMAT=image/png'
)


def lamps(place):
    """One tile of the survey, as lamplight from 0 to 1 at half its size."""
    column, row = place
    west, south = -180 + column * DEGREES, 90 - (row + 1) * DEGREES
    url = f'{WMS}&BBOX={west},{south},{west + DEGREES},{south + DEGREES}&WIDTH={TILE}&HEIGHT={TILE}'
    # When busy it answers with a note in XML, which is not a picture either.
    for left in range(7, -1, -1):
        try:
            with urllib.request.urlopen(url, timeout=60) as answer:
                picture = Image.open(io.BytesIO(answer.read())).convert('RGB')
            break
        except OSError:
            if not left:
                raise
            time.sleep(2)
    rgb = np.asarray(picture).astype(np.float32)
    light = np.clip((rgb[..., 0] - 0.62 * rgb[..., 2] - 5) / 92, 0, 1)
    half = TILE // 2
    return place, light.reshape(half, 2, half, 2).mean((1, 3))


def main():
    out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).parent.parent / 'web/public/data')
    half = TILE // 2
    world = np.zeros((WIDTH // 2, WIDTH), np.float32)
    places = [(c, r) for c in range(360 // DEGREES) for r in range(180 // DEGREES)]
    with ThreadPoolExecutor(4) as pool:
        for (c, r), light in pool.map(lamps, places):
            world[r * half : (r + 1) * half, c * half : (c + 1) * half] = light
    picture = Image.fromarray((world * 255).astype(np.uint8))
    picture.save(out / 'city-lights-8k.webp', quality=62, method=5)
    picture.resize((WIDTH // 2, WIDTH // 4), Image.BOX).save(out / 'city-lights.webp', quality=72, method=6)
    for name in ('city-lights-8k.webp', 'city-lights.webp'):
        print(f'{name}: {(out / name).stat().st_size / 1024:.0f} KB')


main()
