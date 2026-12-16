#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "rasterio", "scipy", "shapely"]
# ///
"""Adds the land, trees, houses and roads around a hill to its package.

Run it after build-hart-data.mjs, which writes hill.json from scratch:

    uv run scripts/build_surroundings.py --osm ~/Downloads/hart-ski-hill/osm.json

Sources, both public:
  * Natural Resources Canada HRDEM mosaic, 1 m ground (DTM) and surface (DSM),
    Open Government Licence - Canada. Read over HTTP, so nothing is downloaded whole.
  * OpenStreetMap JSON extract (ODbL 1.0) for buildings and roads.

Writes next to hill.json:
  surroundings.bin    grid*grid Int16 ground heights (decimetres above baseElevation),
                      then grid*grid Uint8 tree cover (percent),
                      then grid*grid Uint8 mean canopy height (quarter metres)
  trees.bin           6 bytes a tree: Uint16 x, Uint16 z (1/20 m from the area's
                      north-west corner), Uint8 height (1/5 m), Uint8 crown radius (dm)
  neighbourhood.json  building footprints and roads in local metres
"""

import argparse
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.features import rasterize
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform as warp_transform
from rasterio.windows import from_bounds
from scipy import ndimage
from shapely.geometry import Polygon

HRDEM = "/vsicurl/https://canelevation-dem.s3.ca-central-1.amazonaws.com/hrdem-mosaic-1m/2_4-mosaic-1m-{}.tif"
SPAN_M, CELL_M = 5760, 16  # the whole view
TREE_SPAN_M = 2400  # the part where each tree is placed
MIN_TREE_M = 3.0

ROAD_WIDTH_M = {"trunk": 12, "primary": 11, "secondary": 9, "tertiary": 8, "residential": 7,
                "unclassified": 7, "service": 4, "track": 3.5}


def read(kind, crs, west, north, span, size):
    with rasterio.open(HRDEM.format(kind)) as src, WarpedVRT(src, crs=crs, resampling=Resampling.bilinear) as vrt:
        window = from_bounds(west, north - span, west + span, north, vrt.transform)
        band = vrt.read(1, window=window, out_shape=(size, size), masked=True, resampling=Resampling.average)
    if np.ma.getmaskarray(band).any():
        raise SystemExit(f"HRDEM {kind} has gaps in this area")
    return band.filled(0).astype("float32")


def main():
    here = Path(__file__).resolve().parent.parent
    ap = argparse.ArgumentParser()
    ap.add_argument("--osm", required=True, type=Path)
    ap.add_argument("--hill", type=Path, default=here / "public/hills/hart-highlands")
    args = ap.parse_args()
    meta_path = args.hill / "hill.json"
    meta = json.loads(meta_path.read_text())
    terrain = meta["terrain"]
    utm = terrain["utm"]
    crs = f"EPSG:{26900 + utm['zone']}"
    width = (terrain["width"] - 1) * terrain["pixelSize"]
    depth = (terrain["height"] - 1) * terrain["pixelSize"]
    mid_x, mid_z = width / 2, depth / 2

    # ---- the whole view, cells centred on the grid points ----
    n = SPAN_M // CELL_M
    x0, z0 = mid_x - SPAN_M / 2, mid_z - SPAN_M / 2
    fine = 4  # canopy is measured at 4 m, then averaged
    west, north = utm["west"] + x0 - CELL_M / 2, utm["north"] - z0 + CELL_M / 2
    ground = read("dtm", crs, west, north, SPAN_M, n)
    g4 = read("dtm", crs, west, north, SPAN_M, SPAN_M // fine)
    s4 = read("dsm", crs, west, north, SPAN_M, SPAN_M // fine)
    canopy4 = np.clip(s4 - g4, 0, 45)
    k = CELL_M // fine
    blocks = canopy4.reshape(n, k, n, k)
    cover = (blocks > 2.5).mean(axis=(1, 3))
    tall = np.where(blocks > 2.5, blocks, 0).sum(axis=(1, 3)) / np.maximum(1, (blocks > 2.5).sum(axis=(1, 3)))

    # ---- check the two elevation sources agree on the hill ----
    hill = np.frombuffer((args.hill / terrain["file"]).read_bytes(), "<i2").reshape(terrain["height"], terrain["width"])
    hill = terrain["baseElevation"] + hill / 10
    diffs = []
    for r in range(n):
        for c in range(n):
            x, z = x0 + c * CELL_M, z0 + r * CELL_M
            if 20 < x < width - 20 and 20 < z < depth - 20:
                px, pz = int(x / terrain["pixelSize"]), int(z / terrain["pixelSize"])
                diffs.append(ground[r, c] - hill[pz - 4:pz + 4, px - 4:px + 4].mean())
    print(f"HRDEM minus hill terrain: median {np.median(diffs):+.2f} m, 95% within {np.percentile(np.abs(diffs), 95):.2f} m")

    # ---- OpenStreetMap ----
    osm = json.loads(args.osm.read_text())
    nodes = {e["id"]: (e["lon"], e["lat"]) for e in osm["elements"] if e["type"] == "node" and "lon" in e}
    tx0, tz0 = mid_x - TREE_SPAN_M / 2, mid_z - TREE_SPAN_M / 2

    def local(way):
        pts = [nodes[i] for i in way["nodes"] if i in nodes]
        if len(pts) < 2:
            return []
        xs, ys = warp_transform("EPSG:4326", crs, [p[0] for p in pts], [p[1] for p in pts])
        return [(round(x - utm["west"], 1), round(utm["north"] - y, 1)) for x, y in zip(xs, ys)]

    def inside(pts):
        return any(tx0 <= x <= tx0 + TREE_SPAN_M and tz0 <= z <= tz0 + TREE_SPAN_M for x, z in pts)

    buildings, roads = [], []
    for e in osm["elements"]:
        tags = e.get("tags", {})
        if e["type"] != "way":
            continue
        if "building" in tags:
            pts = local(e)
            if len(pts) >= 4 and inside(pts) and Polygon(pts).is_valid:
                buildings.append(pts[:-1] if pts[0] == pts[-1] else pts)
        elif tags.get("highway") in ROAD_WIDTH_M:
            pts = local(e)
            if pts and inside(pts):
                roads.append({"width": ROAD_WIDTH_M[tags["highway"]], "points": pts})

    # ---- single trees: the tops in the 1 m canopy ----
    t_west, t_north = utm["west"] + tx0, utm["north"] - tz0
    canopy = read("dsm", crs, t_west, t_north, TREE_SPAN_M, TREE_SPAN_M)
    canopy -= read("dtm", crs, t_west, t_north, TREE_SPAN_M, TREE_SPAN_M)
    canopy = np.clip(canopy, 0, 45)
    grid = from_origin(tx0, -tz0, 1, 1)
    shapes = [Polygon([(x, -z) for x, z in b]).buffer(2.5) for b in buildings]
    roofs = rasterize(shapes, canopy.shape, transform=grid, default_value=1).astype(bool) if shapes else np.zeros(canopy.shape, bool)
    smooth = ndimage.gaussian_filter(canopy, 0.8)
    peaks = np.zeros(canopy.shape, bool)
    for low, high, radius in ((MIN_TREE_M, 8, 1), (8, 16, 2), (16, 99, 3)):
        yy, xx = np.ogrid[-radius:radius + 1, -radius:radius + 1]
        top = ndimage.maximum_filter(smooth, footprint=xx * xx + yy * yy <= radius * radius + 1)
        peaks |= (smooth == top) & (canopy >= low) & (canopy < high)
    # A roof OpenStreetMap does not map is flat; a crown is not.
    mean = ndimage.uniform_filter(canopy, 5)
    rough = np.sqrt(np.maximum(0, ndimage.uniform_filter(canopy ** 2, 5) - mean ** 2))
    flat = (rough < 0.6) & (canopy < 12)
    rows, cols = np.nonzero(peaks & ~roofs & ~flat)
    heights = canopy[rows, cols]
    x, z = cols + 0.5, rows + 0.5
    crown = np.clip(0.6 + 0.11 * heights, 0.8, 3.6)
    rec = np.zeros(len(rows), dtype=[("x", "<u2"), ("z", "<u2"), ("h", "u1"), ("r", "u1")])
    rec["x"], rec["z"] = np.round(x * 20), np.round(z * 20)
    rec["h"], rec["r"] = np.round(np.minimum(heights, 50) * 5), np.round(crown * 10)

    heights_dm = np.round((ground - terrain["baseElevation"]) * 10).astype("<i2")
    (args.hill / "surroundings.bin").write_bytes(
        heights_dm.tobytes() + np.round(cover * 100).astype("u1").tobytes()
        + np.round(np.minimum(tall, 60) * 4).astype("u1").tobytes())
    (args.hill / "trees.bin").write_bytes(rec.tobytes())
    (args.hill / "neighbourhood.json").write_text(json.dumps({"buildings": buildings, "roads": roads}, separators=(",", ":")))

    meta["surroundings"] = {"file": "surroundings.bin", "grid": n, "cellM": CELL_M, "x": x0, "z": z0}
    meta["trees"] = {"file": "trees.bin", "count": len(rec), "x": tx0, "z": tz0, "spanM": TREE_SPAN_M}
    meta["neighbourhood"] = {"file": "neighbourhood.json"}
    meta["attribution"] = [a for a in meta["attribution"] if a["id"] != "hrdem"] + [{
        "id": "hrdem",
        "name": "Natural Resources Canada HRDEM mosaic",
        "data": "Surrounding ground, and trees found in the 1 m surface minus ground",
        "licence": "Open Government Licence - Canada",
        "url": "https://open.canada.ca/data/en/dataset/0fe65119-e96e-4a57-8bfe-9d9245fba06b",
    }]
    meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(rec)} trees (median {np.median(heights):.1f} m), {len(buildings)} buildings, {len(roads)} roads, "
          f"cover {cover.mean():.0%}, ground {ground.min():.0f}-{ground.max():.0f} m")


main()
