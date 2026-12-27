"""One tree detector for HRDEM (1 m surface minus 1 m ground) and canopy height rasters.

Both builders of a hill's trees use this file: this repository's build_surroundings.py, for the ride's
trees.bin, and PGMaps' scripts/ski-hills/build_forest.py, which imports it from this submodule for the
map's trees (and, for a hill with a ride package, reads that package's trees.bin with `package_trees`
rather than finding them again). Change the rules here and rebuild both.

For LiDAR, trees are found in HRDEM's own 1 m cells (or blocks of them, `cell` > 1), never warped onto another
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
from rasterio.transform import Affine, from_bounds as grid_for
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform as warp_transform
from rasterio.windows import Window, from_bounds
from scipy import ndimage

HRDEM = "/vsicurl/https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m/2_4-mosaic-1m-{}.tif"
MRDEM = "/vsicurl/https://canelevation-dem.s3.ca-central-1.amazonaws.com/mrdem-30/mrdem-30-dtm.tif"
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


# An overhead wire is a ridge in the canopy: from its "top" the canopy stays high along one line, both
# ways, and falls to the ground either side. A crown falls away in every direction, or, in a wood, has
# canopy all round. Looked at in a ring 2 to 6 m out: the cells still above WIRE_SHARE_OF_TOP of the
# top's height lie along one axis (their doubled angles agree, |mean of e^2iθ| >= WIRE_ALIGNED), on
# both sides of it (each side at least WIRE_EACH_SIDE of them), and fill at most WIRE_MOST_OF_RING of
# the ring. Tuned on Hart against LiDARBC's 2024 surface (README, "Building a hill package", Wires).
WIRE_RING_M = (2, 6)
WIRE_SHARE_OF_TOP = 0.4
WIRE_ALIGNED = 0.6
WIRE_EACH_SIDE = 0.25
WIRE_MOST_OF_RING = 0.4
# The test is made in cells up to this size: measured at Hart in 1 m and 2 m cells (README, "Building a hill
# package", Wires). Coarser, it is untried, and not made.
WIRE_COARSEST_CELL = 2


def find_tops(canopy, cell=1, wires=True):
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
    flat = (rough < 0.6) & (canopy < 12)
    tops &= ~flat
    if wires and cell <= WIRE_COARSEST_CELL:
        rows, cols = np.nonzero(tops)
        # Roofs beside a wire are not canopy round it.
        wire = on_wire(np.where(flat, 0, canopy), rows, cols, cell)
        tops[rows[wire], cols[wire]] = False
    return tops


def on_wire(canopy, rows, cols, cell=1):
    """Which of these tops lie on a wire rather than a crown (see WIRE_RING_M)."""
    inner, outer = WIRE_RING_M[0] / cell, WIRE_RING_M[1] / cell
    reach = int(np.ceil(outer))
    yy, xx = np.mgrid[-reach : reach + 1, -reach : reach + 1]
    ring = (np.hypot(yy, xx) >= inner) & (np.hypot(yy, xx) <= outer)
    dy, dx = yy[ring], xx[ring]
    angle = np.arctan2(dy, dx)
    turn = np.exp(2j * angle)
    padded = np.pad(canopy, reach)
    found = np.zeros(len(rows), bool)
    for start in range(0, len(rows), 100_000):
        r, c = rows[start : start + 100_000], cols[start : start + 100_000]
        top = canopy[r, c]
        high = padded[r[:, None] + reach + dy[None], c[:, None] + reach + dx[None]] >= WIRE_SHARE_OF_TOP * top[:, None]
        count = high.sum(1)
        mean = (high * turn[None]).sum(1) / np.maximum(count, 1)
        axis = np.angle(mean) / 2
        one_side = ((np.cos(angle[None] - axis[:, None]) > 0) & high).sum(1) / np.maximum(count, 1)
        found[start : start + 100_000] = (
            (count >= 4)
            & (np.abs(mean) >= WIRE_ALIGNED)
            & (np.minimum(one_side, 1 - one_side) >= WIRE_EACH_SIDE)
            & (high.mean(1) <= WIRE_MOST_OF_RING)
        )
    return found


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
    return tops_in_box(canopy, at, cell, native, crs, (west, south, east, north), float(missing.mean()))


def read_canopy(source, crs, bounds, shape):
    """An alternative canopy height raster, in metres, sampled over the requested grid."""
    rows, cols = shape
    grid = grid_for(*bounds, cols, rows)
    url = "/vsicurl/" + source if source.startswith("https://") else source
    with rasterio.open(url) as src, WarpedVRT(
        src, crs=crs, transform=grid, width=cols, height=rows, dtype="float32",
        resampling=Resampling.average, nodata=-9999,
    ) as vrt:
        heights = vrt.read(1, masked=True)
    if np.ma.getmaskarray(heights).any():
        raise ValueError("The canopy raster does not cover the requested area")
    return np.clip(heights.data, 0, TALLEST_M)


def canopy_trees(source, crs, west, south, east, north, cell):
    """Find tops on the same projected grid as the ride with a margin for the detector."""
    pad = 12 * cell
    bounds = west - pad, south - pad, east + pad, north + pad
    shape = (round((north - south) / cell) + 24, round((east - west) / cell) + 24)
    canopy = read_canopy(source, crs, bounds, shape)
    grid = grid_for(*bounds, shape[1], shape[0])
    return tops_in_box(canopy, grid, cell, crs, crs, (west, south, east, north), 0.0)


def tops_in_box(canopy, at, cell, native, crs, bounds, missing):
    west, south, east, north = bounds
    r, c = np.nonzero(find_tops(canopy, cell))
    heights = canopy[r, c]
    x, y = at * (c + 0.5, r + 0.5)
    x, y = (np.asarray(v) for v in warp_transform(native, crs, x, y))
    inside = (x >= west) & (x < east) & (y > south) & (y <= north)
    # North to south, then west to east: the same trees always come in the same order.
    x, y, heights = x[inside], y[inside], heights[inside]
    order = np.lexsort((x, -y))
    return x[order], y[order], heights[order], crown_radius(heights[order]), missing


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
    steps = 1 / trees["unitM"] if "unitM" in trees else 20  # steps in a metre (README, "Hill package format")
    east = utm["west"] + trees["x"] + rec["x"] / steps
    north = utm["north"] - trees["z"] - rec["z"] / steps
    square = (utm["west"] + trees["x"], utm["north"] - trees["z"] - trees["spanM"],
              utm["west"] + trees["x"] + trees["spanM"], utm["north"] - trees["z"])
    return crs, square, east, north, rec["h"] / 5, rec["r"] / 10
