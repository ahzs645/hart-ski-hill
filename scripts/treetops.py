"""The one tree detector: single trees found in NRCan's HRDEM canopy (1 m surface minus 1 m ground).

Both builders of a hill's trees use this file: this repository's build_surroundings.py, for the ride's
trees.bin, and PGMaps' scripts/ski-hills/build_forest.py, which imports it from this submodule for the
map's trees (and, for a hill with a ride package, reads that package's trees.bin with `package_trees`
rather than finding them again). Change the rules here and rebuild both.

Trees are found in HRDEM's own 1 m cells (or blocks of them, `cell` > 1), never warped onto another
grid: warping first blurred the canopy, and on Hart found a fifth fewer tops than the survey's own
cells, 0.8 m lower (measured against LiDARBC's sharper 2024 survey). So a box asked for in any
projection finds the same tops wherever it overlaps another, and only the points are carried into
the caller's projection.

Natural Resources Canada HRDEM mosaic, Open Government Licence - Canada; read over HTTP, never
downloaded whole.
"""

import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import Affine
from rasterio.warp import transform as warp_transform
from rasterio.windows import Window, from_bounds
from scipy import ndimage

HRDEM = "/vsicurl/https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m/2_4-mosaic-1m-{}.tif"
HRDEM_ATTRIBUTION = {
    "id": "hrdem",
    "name": "Natural Resources Canada HRDEM mosaic",
    "data": "Surrounding ground, and trees found in the 1 m surface minus ground",
    "licence": "Open Government Licence - Canada",
    "url": "https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b",
}
MIN_TREE_M = 3.0
# Canopy heights are clipped to this: anything taller is a mast or a cliff, not a tree.
TALLEST_M = 45
# A top is the highest point of the smoothed canopy within a radius that grows with the tree.
BANDS = ((MIN_TREE_M, 8, 1), (8, 16, 2), (16, 99, 3))


def find_tops(canopy, cell=1):
    """The cells of a canopy height model (metres, `cell` metres square) that are tree tops."""
    smooth = ndimage.gaussian_filter(canopy, 0.8 / cell)
    tops = np.zeros(canopy.shape, bool)
    for low, high, radius in BANDS:
        r = max(1, round(radius / cell))
        yy, xx = np.ogrid[-r : r + 1, -r : r + 1]
        highest = ndimage.maximum_filter(smooth, footprint=xx * xx + yy * yy <= r * r + 1)
        tops |= (smooth == highest) & (canopy >= low) & (canopy < high)
    # A roof OpenStreetMap does not map is flat; a crown is not.
    mean = ndimage.uniform_filter(canopy, 5)
    rough = np.sqrt(np.maximum(0, ndimage.uniform_filter(canopy**2, 5) - mean**2))
    return tops & ~((rough < 0.6) & (canopy < 12))


def crown_radius(heights):
    """A crown's radius in metres: a rule of height, not surveyed."""
    return np.clip(0.6 + 0.11 * np.asarray(heights), 0.8, 3.6)


def trees_in(crs, west, south, east, north, cell=1):
    """Every tree top in a box of a projected `crs`: x and y in that crs, height and crown in metres.

    `cell` is the size of the cells the canopy is searched in, a whole number of HRDEM's 1 m cells
    (1 keeps every tree; 2 is a quarter of the reading for a large hill, and finds fewer). Ground
    without LiDAR has no trees; the share of it is returned last.
    """
    if cell != int(cell) or cell < 1:
        raise ValueError("cell is a whole number of HRDEM's 1 m cells")
    cell = int(cell)
    with rasterio.open(HRDEM.format("dsm")) as dsm, rasterio.open(HRDEM.format("dtm")) as dtm:
        if dsm.transform != dtm.transform or dsm.res != (1.0, 1.0):
            raise SystemExit("HRDEM's surface and ground are no longer one 1 m grid")
        xs, ys = warp_transform(crs, dsm.crs, [west, east, east, west], [north, north, south, south])
        box = from_bounds(min(xs), min(ys), max(xs), max(ys), dsm.transform)
        # Whole blocks of `cell` cells, counted from the mosaic's corner so every box has the same
        # blocks, and a margin wider than anything the rules look across, so a top at the box's edge
        # is found as it would be inside a bigger one.
        pad = 12 * cell
        col0 = (math.floor(box.col_off) - pad) // cell * cell
        row0 = (math.floor(box.row_off) - pad) // cell * cell
        cols = -(-(math.ceil(box.col_off + box.width) + pad - col0) // cell)
        rows = -(-(math.ceil(box.row_off + box.height) + pad - row0) // cell)
        window = Window(col0, row0, cols * cell, rows * cell)

        def band(src):
            return src.read(1, window=window, out_shape=(rows, cols), masked=True, resampling=Resampling.average)

        surface, ground = band(dsm), band(dtm)
        at = dsm.window_transform(window) * Affine.scale(cell)
        native = dsm.crs
    missing = np.ma.getmaskarray(surface) | np.ma.getmaskarray(ground)
    canopy = np.clip(np.where(missing, 0, surface.filled(0) - ground.filled(0)), 0, TALLEST_M).astype("float32")
    r, c = np.nonzero(find_tops(canopy, cell))
    heights = canopy[r, c]
    x, y = at * (c + 0.5, r + 0.5)
    x, y = (np.asarray(v) for v in warp_transform(native, crs, x, y))
    inside = (x >= west) & (x < east) & (y > south) & (y <= north)
    # North to south, then west to east: the same trees always come in the same order.
    x, y, heights = x[inside], y[inside], heights[inside]
    order = np.lexsort((x, -y))
    return x[order], y[order], heights[order], crown_radius(heights[order]), float(missing.mean())


TREE_RECORD = np.dtype([("x", "<u2"), ("z", "<u2"), ("h", "u1"), ("r", "u1")])


def package_trees(folder):
    """A hill package's trees.bin as its UTM crs and each tree's easting, northing, height and crown.

    The heights and crowns are the file's own, in its fifths of a metre and tenths.
    """
    meta = json.loads((Path(folder) / "hill.json").read_text())
    utm, trees = meta["terrain"]["utm"], meta["trees"]
    rec = np.frombuffer((Path(folder) / trees["file"]).read_bytes(), TREE_RECORD)
    if len(rec) != trees["count"]:
        raise SystemExit(f"{folder}: trees.bin holds {len(rec)} trees, hill.json says {trees['count']}")
    crs = f"EPSG:{26900 + utm['zone']}"
    east = utm["west"] + trees["x"] + rec["x"] / 20
    north = utm["north"] - trees["z"] - rec["z"] / 20
    square = (utm["west"] + trees["x"], utm["north"] - trees["z"] - trees["spanM"],
              utm["west"] + trees["x"] + trees["spanM"], utm["north"] - trees["z"])
    return crs, square, east, north, rec["h"] / 5, rec["r"] / 10
