import { describe, expect, it } from 'vitest';
import { HillProjection, lngLatToUtm, utmToLngLat } from './projection';

describe('UTM projection', () => {
  it('projects Hart Highlands into UTM zone 10N', () => {
    const [easting, northing] = lngLatToUtm(-122.7939647, 53.9835313, 10, true);
    expect(easting).toBeGreaterThan(513000);
    expect(easting).toBeLessThan(514000);
    expect(northing).toBeGreaterThan(5981000);
    expect(northing).toBeLessThan(5982500);
  });

  it('round-trips lon/lat through UTM', () => {
    const lon = -122.7939647;
    const lat = 53.9835313;
    const [easting, northing] = lngLatToUtm(lon, lat, 10, true);
    const [lon2, lat2] = utmToLngLat(easting, northing, 10, true);
    expect(lon2).toBeCloseTo(lon, 8);
    expect(lat2).toBeCloseTo(lat, 8);
  });

  it('projects onto a hill-local metric plane and back', () => {
    const projection = new HillProjection({
      zone: 10,
      northern: true,
      west: 513239.5,
      north: 5981995.5,
    });
    const local = projection.toLocal(-122.7939647, 53.9835313);
    expect(local.x).toBeGreaterThan(0);
    expect(local.x).toBeLessThan(598);
    expect(local.z).toBeGreaterThan(0);
    expect(local.z).toBeLessThan(554);
    const back = projection.toLngLat(local.x, local.z);
    expect(back.lon).toBeCloseTo(-122.7939647, 8);
    expect(back.lat).toBeCloseTo(53.9835313, 8);
  });
});
