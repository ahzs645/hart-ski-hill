#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.11"
# dependencies = ["numpy", "rasterio", "scipy", "shapely>=2"]
# ///
"""Fetches the two extracts a hill package is built from, as its config says where they are.

    uv run scripts/fetch_sources.py <hill> --dir /path/outside/the/repository

<hill> is a config's id (scripts/hills/<id>.json) or a config's path. Writes into --dir:

  osm.json   OpenStreetMap (ODbL 1.0): the API's map call for the config's osm.bbox, every node, way
             and relation in it with the whole of each way. The API answers at most 50,000 nodes and
             0.25 square degrees; past that, ask Overpass for the same box.
  dem.tif    the config's dem.tiles (1 m bare-earth GeoTIFFs in its UTM zone; LiDARBC's are OGL-BC)
             mosaicked over its dem.bbox, read over HTTP a window at a time; or, with dem.from "hrdem",
             NRCan's HRDEM 1 m ground (OGL-Canada) averaged onto dem.resolutionM in the UTM zone, for a
             hill LiDARBC does not cover. With "mrdem", interpolate the 30 m national ground instead.
             Ground the source lacks is left as nodata and reported.

Then build-hill.mjs and build_surroundings.py, with --osm and --dem pointing here. The extracts never
go into the repository (README, "Building a hill package").
"""

import argparse
import json
import urllib.request
from pathlib import Path

import math
import sys

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.merge import merge
from rasterio.transform import from_origin
from rasterio.vrt import WarpedVRT
from rasterio.warp import transform_bounds, transform as project

HERE = Path(__file__).resolve().parent.parent
OSM_API = "https://api.openstreetmap.org/api/0.6/map.json?bbox={west},{south},{east},{north}"


def trail_extent(elements, config):
    """A model footprint where OSM has no ski-area polygon. Keep it separate from real OSM ways."""
    from shapely import MultiLineString, concave_hull

    nodes = {e["id"]: (e["lon"], e["lat"]) for e in elements if e["type"] == "node"}
    crs = f"EPSG:{26900 + config['projection']['utmZone']}"
    excluded = set(config["osm"].get("excludeWays", []))
    lines = []
    for way in elements:
        if way["type"] != "way" or way["id"] in excluded:
            continue
        tags = way.get("tags", {})
        if tags.get("piste:type") in ("downhill", "snow_park") or "aerialway" in tags:
            coords = [nodes[i] for i in way["nodes"]]
            lines.append(list(zip(*project("EPSG:4326", crs, *zip(*coords)))))
    # A lift may have only two nodes. Include the span so the hull cannot cut across it.
    trails = MultiLineString(lines)
    margin = config["osm"]["extentMarginM"]
    outline = concave_hull(trails.segmentize(margin), ratio=0.45)
    footprint = outline.buffer(margin).simplify(8)
    if not footprint.contains(trails):
        raise ValueError("The model extent must enclose every run and lift")
    ring = footprint.exterior
    return list(zip(*project(crs, "EPSG:4326", *ring.xy)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("hill")
    ap.add_argument("--dir", required=True, type=Path)
    ap.add_argument("--only", choices=["osm", "dem"])
    args = ap.parse_args()
    path = Path(args.hill) if args.hill.endswith(".json") else HERE / "scripts/hills" / f"{args.hill}.json"
    config = json.loads(path.read_text())
    if args.dir.resolve().is_relative_to(HERE):
        raise SystemExit("Keep the extracts outside the repository")
    args.dir.mkdir(parents=True, exist_ok=True)

    if args.only in (None, "osm"):
        url = OSM_API.format(**config["osm"]["bbox"])
        request = urllib.request.Request(url, headers={"User-Agent": "hill-package-builder/1.0"})
        with urllib.request.urlopen(request, timeout=180) as response:
            body = response.read()
        print(f"osm.json: {len(json.loads(body)['elements'])} elements")
        if "extentMarginM" in config["osm"]:
            extract = json.loads(body)
            extract["modelExtent"] = trail_extent(extract["elements"], config)
            body = json.dumps(extract).encode()
        (args.dir / "osm.json").write_bytes(body)

    if args.only in (None, "dem") and config["dem"].get("from") in ("hrdem", "mrdem"):
        sys.path.insert(0, str(HERE / "scripts"))
        from treetops import HRDEM, MRDEM

        coarse = config["dem"]["from"] == "mrdem"
        zone, res, box = config["projection"]["utmZone"], config["dem"]["resolutionM"], config["dem"]["bbox"]
        crs = f"EPSG:{26900 + zone}"
        w, s, e, n = transform_bounds("EPSG:4326", crs, box["west"], box["south"], box["east"], box["north"])
        w, n = math.floor(w / res) * res, math.ceil(n / res) * res
        width, height = math.ceil((e - w) / res), math.ceil((n - s) / res)
        transform = from_origin(w, n, res, res)
        with rasterio.open(MRDEM if coarse else HRDEM.format("dtm")) as src, WarpedVRT(
            src, crs=crs, transform=transform, width=width, height=height,
            resampling=Resampling.cubic_spline if coarse else Resampling.average
        ) as vrt:
            band = vrt.read(1, masked=True)
        missing = np.ma.getmaskarray(band)
        print(f"dem.tif: {width} x {height} at {res} m in {crs} from {config['dem']['from']}, {1 - missing.mean():.1%} with ground")
        profile = dict(driver="GTiff", width=width, height=height, count=1, dtype="float32",
                       crs=crs, transform=transform, nodata=-9999, compress="deflate")
        with rasterio.open(args.dir / "dem.tif", "w", **profile) as out:
            out.write(band.filled(-9999).astype("float32"), 1)
    elif args.only in (None, "dem"):
        tiles = [rasterio.open("/vsicurl/" + url) for url in config["dem"]["tiles"]]
        crs, res = tiles[0].crs, config["dem"]["resolutionM"]
        box = config["dem"]["bbox"]
        bounds = [round(v) for v in transform_bounds("EPSG:4326", crs, box["west"], box["south"], box["east"], box["north"])]
        mosaic, transform = merge(tiles, bounds=bounds, res=res, nodata=-9999)
        band = mosaic[0]
        print(f"dem.tif: {band.shape[1]} x {band.shape[0]} at {res} m in {crs}, {(band > -100).mean():.1%} with ground")
        profile = dict(driver="GTiff", width=band.shape[1], height=band.shape[0], count=1, dtype="float32",
                       crs=crs, transform=transform, nodata=-9999, compress="deflate")
        with rasterio.open(args.dir / "dem.tif", "w", **profile) as out:
            out.write(band.astype("float32"), 1)


main()
