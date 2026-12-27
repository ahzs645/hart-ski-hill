// A GeoJSON foreign member on the piste collection keeps access paths out of
// piste counts, snow grooming, tree clearing and the simulator's downhill runs.
export function pisteCollection(features, ways, coordinatesOf, ring) {
  function inside([x, y]) {
    let yes = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      if ((ay > y) !== (by > y) && x < (bx - ax) * (y - ay) / (by - ay) + ax) yes = !yes;
    }
    return yes;
  }
  const hikes = [];
  for (const way of ways) {
    const tags = way.tags;
    if (tags?.['piste:type'] !== 'hike' || tags['piste:grooming'] === 'backcountry' || tags.area === 'yes') continue;
    if ([tags.access, tags.foot, tags.ski].some((access) => access && !['yes', 'permissive', 'designated'].includes(access))) continue;
    const coordinates = coordinatesOf(way);
    if (coordinates.length !== way.nodes.length || coordinates.length < 2 || !coordinates.every(inside)) continue;
    const direction = tags['oneway:foot'] ?? tags.oneway;
    if (direction === '-1') coordinates.reverse();
    hikes.push({
      id: way.id, name: tags['piste:name'] || tags.name || null,
      oneWay: ['yes', '1', 'true', '-1'].includes(direction), coordinates,
    });
  }
  return { type: 'FeatureCollection', features, ...(hikes.length && { hikes }) };
}
