#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "rasterio", "scipy", "shapely"]
# ///
"""Adds the land, trees, houses and roads around a hill to its package.

Run it after build-hill.mjs, which writes hill.json from scratch, with the same hill and extract:

    uv run scripts/build_surroundings.py <hill> --osm /path/to/osm.json [--out <dir>]

<hill> is a config's id (scripts/hills/<id>.json) or a config's path; its `surroundings` and `trees`
say how far the land and the single trees reach, and `out` where the package is.

Public sources:
  * Natural Resources Canada HRDEM mosaic, 1 m ground (DTM) and surface (DSM),
    Open Government Licence - Canada. Read over HTTP, so nothing is downloaded whole.
  * A config may use NRCan MRDEM 30 m and a credited canopy raster instead. Pass --canopy
    to read a local copy of trees.canopy.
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
import sys
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform as warp_transform
from rasterio.windows import from_bounds
from shapely import contains_xy, unary_union
from shapely.geometry import Polygon

sys.path.insert(0, str(Path(__file__).resolve().parent))
from treetops import HRDEM, MRDEM, HRDEM_ATTRIBUTION, TREE_RECORD, trees_in, canopy_trees, read_canopy  # noqa: E402

HERE = Path(__file__).resolve().parent.parent

ROAD_WIDTH_M = {"trunk": 12, "primary": 11, "secondary": 9, "tertiary": 8, "residential": 7,
                "unclassified": 7, "service": 4, "track": 3.5}


# NRCan's 30 m ground, Canada-wide: the land past HRDEM's LiDAR, which a large view reaches.
MRDEM_ATTRIBUTION = {
    "id": "mrdem",
    "name": "Natural Resources Canada MRDEM 30 m",
    "data": "Ground of the land around the hill where HRDEM has no LiDAR",
    "licence": "Open Government Licence - Canada",
    "url": "https://open.canada.ca/data/en/dataset/18752265-bda3-498c-a4ba-9dfe68cb98da",
}
GAPS = {}  # what was read, and the share of it HRDEM has no LiDAR for


def warped(url, crs, west, north, span, size):
    with rasterio.open(url) as src, WarpedVRT(src, crs=crs, resampling=Resampling.bilinear) as vrt:
        window = from_bounds(west, north - span, west + span, north, vrt.transform)
        return vrt.read(1, window=window, out_shape=(size, size), masked=True, resampling=Resampling.average)


def read(kind, crs, west, north, span, size, holes=None):
    """HRDEM's ground or surface. Where it has no LiDAR: the ground from MRDEM, and `holes` marked."""
    band = warped(HRDEM.format(kind), crs, west, north, span, size)
    missing = np.ma.getmaskarray(band)
    if not missing.any():
        return band.filled(0).astype("float32")
    GAPS[f"{kind} at {span / size:g} m"] = round(float(missing.mean()), 4)
    if holes is not None:
        holes |= missing
    coarse = warped(MRDEM, crs, west, north, span, size)
    if np.ma.getmaskarray(coarse)[missing].any():
        raise SystemExit(f"Neither HRDEM nor MRDEM has ground for all of this area")
    return np.where(missing, coarse.filled(0), band.filled(0)).astype("float32")


def config_of(hill):
    path = Path(hill) if hill.endswith(".json") else HERE / "scripts/hills" / f"{hill}.json"
    return json.loads(path.read_text())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("hill", help="a config's id (scripts/hills/<id>.json) or a config's path")
    ap.add_argument("--canopy", help="a local copy of trees.canopy")
    ap.add_argument("--osm", required=True, type=Path)
    ap.add_argument("--out", type=Path, help="the package folder; default the config's out")
    args = ap.parse_args()
    config = config_of(args.hill)
    args.hill = args.out or HERE / config["out"]
    SPAN_M, CELL_M = config["surroundings"]["spanM"], config["surroundings"]["cellM"]  # the whole view
    fine = config["surroundings"]["canopyCellM"]  # canopy is measured this fine, then averaged
    TREE_SPAN_M = config["trees"]["spanM"]  # the part where each tree is placed
    # A tree's place is a Uint16 in steps of unitM (1/20 m unless a config says otherwise), its trees are
    # found in cells of cellM (1 m), and at most `most` are kept (all unless a config says otherwise).
    unit = config["trees"].get("unitM", 0.05)
    tree_cell = config["trees"].get("cellM", 1)
    most = config["trees"].get("most")
    if SPAN_M % CELL_M or CELL_M % fine:
        raise SystemExit("surroundings.spanM must be whole cells, and cellM whole canopy cells")
    if TREE_SPAN_M / unit > 65535:
        raise SystemExit(f"trees.bin places a tree in steps of {unit} m as a Uint16: trees.spanM can be at most {65535 * unit:g} m")
    meta_path = args.hill / "hill.json"
    meta = json.loads(meta_path.read_text())
    terrain = meta["terrain"]
    utm = terrain["utm"]
    if not utm["northern"]:
        raise SystemExit("HRDEM covers Canada: a hill south of the equator needs another source")
    crs = f"EPSG:{26900 + utm['zone']}"
    width = (terrain["width"] - 1) * terrain["pixelSize"]
    depth = (terrain["height"] - 1) * terrain["pixelSize"]
    mid_x, mid_z = width / 2, depth / 2

    # ---- the whole view, cells centred on the grid points ----
    n = SPAN_M // CELL_M
    x0, z0 = mid_x - SPAN_M / 2, mid_z - SPAN_M / 2
    west, north = utm["west"] + x0 - CELL_M / 2, utm["north"] - z0 + CELL_M / 2
    canopy = config["trees"].get("canopy")
    if canopy and args.canopy:
        canopy = args.canopy
    coarse = config["dem"].get("from") == "mrdem"
    if coarse:
        ground = warped(MRDEM, crs, west, north, SPAN_M, n)
        if np.ma.getmaskarray(ground).any():
            raise SystemExit("Incomplete MRDEM coverage")
        ground = ground.data
    else:
        ground = read("dtm", crs, west, north, SPAN_M, n)
    if canopy:
        bounds = west, north - SPAN_M, west + SPAN_M, north
        canopy4 = read_canopy(canopy, crs, bounds, (SPAN_M // fine, SPAN_M // fine))
    else:
        holes = np.zeros((SPAN_M // fine, SPAN_M // fine), bool)
        g4 = read("dtm", crs, west, north, SPAN_M, SPAN_M // fine, holes)
        s4 = read("dsm", crs, west, north, SPAN_M, SPAN_M // fine, holes)
        # No LiDAR, no trees known: the cover there is none.
        canopy4 = np.where(holes, 0, np.clip(s4 - g4, 0, 45))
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
    print(f"Surrounding ground minus hill terrain: median {np.median(diffs):+.2f} m, 95% within {np.percentile(np.abs(diffs), 95):.2f} m")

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

    # ---- single trees: the tops the one detector finds (treetops.py), clear of the houses ----
    t_west, t_north = utm["west"] + tx0, utm["north"] - tz0
    search = crs, t_west, t_north - TREE_SPAN_M, t_west + TREE_SPAN_M, t_north, tree_cell
    east, north, heights, crown, missing = canopy_trees(canopy, *search) if canopy else trees_in(*search)
    if missing:
        print(f"{missing:.1%} of the tree area has no LiDAR, and so no trees")
    x, z = east - t_west, t_north - north
    roofs = unary_union([Polygon([(x, -z) for x, z in b]).buffer(2.5) for b in buildings])
    keep = ~contains_xy(roofs, x + tx0, -(z + tz0)) if buildings else np.ones(len(x), bool)
    x, z, heights, crown = x[keep], z[keep], heights[keep], crown[keep]
    found = len(x)
    if most is not None and found > most:
        # An even thinning, never the trees of one corner: a seeded draw, kept in the file's order.
        kept = np.sort(np.random.default_rng(1).choice(found, most, replace=False))
        x, z, heights, crown = x[kept], z[kept], heights[kept], crown[kept]
        print(f"{found} trees found, {most} kept (trees.most)")
    rec = np.zeros(len(x), dtype=TREE_RECORD)
    rec["x"], rec["z"] = np.round(x / unit), np.round(z / unit)
    rec["h"], rec["r"] = np.round(np.minimum(heights, 50) * 5), np.round(crown * 10)

    heights_dm = np.round((ground - terrain["baseElevation"]) * 10).astype("<i2")
    (args.hill / "surroundings.bin").write_bytes(
        heights_dm.tobytes() + np.round(cover * 100).astype("u1").tobytes()
        + np.round(np.minimum(tall, 60) * 4).astype("u1").tobytes())
    (args.hill / "trees.bin").write_bytes(rec.tobytes())
    (args.hill / "neighbourhood.json").write_text(json.dumps({"buildings": buildings, "roads": roads}, separators=(",", ":")))

    meta["surroundings"] = {"file": "surroundings.bin", "grid": n, "cellM": CELL_M, "x": x0, "z": z0}
    meta["trees"] = {"file": "trees.bin", "count": len(rec), "x": tx0, "z": tz0, "spanM": TREE_SPAN_M}
    # Only what differs from the format's defaults is written, so an older package reads as it always has.
    if "unitM" in config["trees"]:
        meta["trees"]["unitM"] = unit
    if "cellM" in config["trees"]:
        meta["trees"]["cellM"] = tree_cell
    if most is not None:
        meta["trees"]["found"] = found
        meta["trees"]["most"] = most
    if GAPS:
        meta["surroundings"]["noLidar"] = GAPS
    meta["neighbourhood"] = {"file": "neighbourhood.json"}
    meta["attribution"] = [a for a in meta["attribution"] if a["id"] not in ("hrdem", "mrdem")]
    if not coarse or not canopy:
        meta["attribution"].append(HRDEM_ATTRIBUTION)
    if coarse or GAPS:
        meta["attribution"].append({**MRDEM_ATTRIBUTION, "data": "Terrain and surrounding ground"} if coarse else MRDEM_ATTRIBUTION)
    meta_path.write_text(json.dumps(meta, indent=2, ensure_ascii=False) + "\n")
    print(f"{len(rec)} trees (median {np.median(heights):.1f} m), {len(buildings)} buildings, {len(roads)} roads, "
          f"cover {cover.mean():.0%}, ground {ground.min():.0f}-{ground.max():.0f} m")


main()
