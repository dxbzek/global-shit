"""Makes the sample weather the tests run on, in the shape NOAA publishes it.

    pip install h5py numpy eccodes
    python scripts/fixtures/weather/make.py

Two moments of a made-up sky: a cyclone north-east of the Philippines and a
band of rain over France, both a little further on in the second. Everything
else is dry. The files are the full size of the real ones, 18000 by 6501, but
being nearly all zeros they pack into a few kilobytes. They are kept packed.

The forecast is for some hours on, by when both have moved further, as fields of NOAA's
global model: how hard it rains, and how cold a satellite would find each place.
"""
import gzip, io, os
import eccodes
import h5py
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
PACKED = dict(compression='gzip', compression_opts=6, shuffle=True)

def sky(lon, lat, later):
    """How hard it rains at a place, mm/h, and how high the cloud is, 0 to 1."""
    # The cyclone: arms that wind out from an eye.
    x, y = (lon - (131 - later)) * np.cos(np.radians(16)), lat - (16 + later * 0.5)
    r, a = np.hypot(x, y), np.arctan2(y, x)
    arms = np.clip(np.sin(2 * a + r * 1.1) * 1.4, 0, 1) * np.clip(1 - r / 7, 0, 1) * (r > 0.4)
    # The front, from the Bay of Biscay to the Rhine.
    across = (lat - 46.5 - later * 0.5) - (lon - 2.5) * 0.25
    front = np.clip(1 - np.abs(across) / 1.6, 0, 1) * np.clip(1 - np.abs(lon - 2.5) / 6, 0, 1)
    rain = np.where(arms > 0.25, arms * 30, 0) + np.where(front > 0.15, front * 8, 0)
    cloud = np.clip(np.maximum(np.clip(1.3 - r / 8, 0, 1), np.clip(front * 1.6, 0, 1)), 0, 1)
    return rain, cloud

def save(name, fill):
    raw = io.BytesIO()
    with h5py.File(raw, 'w') as f:
        fill(f)
    with open(os.path.join(HERE, name), 'wb') as out, gzip.GzipFile(filename='', fileobj=out, mode='wb', compresslevel=9, mtime=0) as z:
        z.write(raw.getvalue())
    print(name, os.path.getsize(os.path.join(HERE, name)) // 1024, 'KB')

def rain(f, later, low=62):
    """`low` is how far north satellites begin to see at too low an angle."""
    lon, lat = -180 + np.arange(18000) * 0.02, 70 - np.arange(6501) * 0.02
    grid = np.zeros((6501, 18000), 'i2')
    for w, s, e, n in ((120, 6, 142, 27), (-5, 41, 11, 52)):
        cols, rows = np.where((lon >= w) & (lon <= e))[0], np.where((lat >= s) & (lat <= n))[0]
        grid[np.ix_(rows, cols)] = np.round(sky(*np.meshgrid(lon[cols], lat[rows]), later)[0] * 10)
    flags = np.zeros((6501, 18000), 'i1')
    flags[lat > low] = 2
    f.create_dataset('RRQPE', data=grid, chunks=(1084, 1800), **PACKED)
    f.create_dataset('DQF', data=flags, chunks=(1084, 1800), **PACKED)

def clouds(f, later):
    lon = -180.000386 + 0.07200896 * np.arange(4999)
    lat = np.degrees(2 * np.arctan(np.exp(1.883933708 - 0.001256793 * np.arange(3000)))) - 90
    high = sky(*np.meshgrid(lon, lat), later)[1]
    # Brightness from 110, clear ground, to 240, the top of a storm.
    f.create_dataset('data', data=np.round(110 + 130 * high)[None].astype('f4'), chunks=(1, 600, 1000), **PACKED)
    f.create_dataset('dqf', data=np.zeros((1, 3000, 4999), 'i1'), chunks=(1, 600, 1000), **PACKED)

for later in (0, 1):
    save(f'rain-{later}.nc.gz', lambda f: rain(f, later))
    save(f'clouds-{later}.nc.gz', lambda f: clouds(f, later))
# The first again, with everything north of 30 seen too badly to tell.
save('unseen.nc.gz', lambda f: rain(f, 0, low=30))

def ahead(name, values):
    """One GRIB message, packed the way NOAA packs its own."""
    h = eccodes.codes_grib_new_from_samples('regular_ll_sfc_grib2')
    for key, value in dict(Ni=1440, Nj=721, latitudeOfFirstGridPointInDegrees=90, longitudeOfFirstGridPointInDegrees=0,
                           latitudeOfLastGridPointInDegrees=-90, longitudeOfLastGridPointInDegrees=359.75,
                           iDirectionIncrementInDegrees=0.25, jDirectionIncrementInDegrees=0.25).items():
        eccodes.codes_set(h, key, value)
    eccodes.codes_set(h, 'packingType', 'grid_complex_spatial_differencing')
    eccodes.codes_set(h, 'orderOfSpatialDifferencing', 2)
    eccodes.codes_set(h, 'bitsPerValue', 12)
    eccodes.codes_set_values(h, values.ravel())
    raw = eccodes.codes_get_message(h)
    with open(os.path.join(HERE, name), 'wb') as out, gzip.GzipFile(filename='', fileobj=out, mode='wb', compresslevel=9, mtime=0) as z:
        z.write(raw)
    print(name, os.path.getsize(os.path.join(HERE, name)) // 1024, 'KB')

lon, lat = np.meshgrid((np.arange(1440) * 0.25 + 180) % 360 - 180, 90 - np.arange(721) * 0.25)
wet, high = sky(lon, lat, 2)
ahead('ahead-rain.grb.gz', wet / 3600)
ahead('ahead-clouds.grb.gz', 288 - 88 * high)
