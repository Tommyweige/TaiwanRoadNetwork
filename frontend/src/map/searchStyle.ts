/**
 * How far inside the analysis rectangle, as a fraction of its width and height,
 * the searched roads fade in. Wide enough that the clip does not read as a wall.
 */
export const REGION_FADE_MARGIN = 0.22;

export type BBox = readonly [number, number, number, number];

function smoothstep(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/** 0 on the rectangle edge, 1 once `margin` of the box inward. A flat box does not fade. */
export function regionEdgeFade(lon: number, lat: number, bbox: BBox, margin = REGION_FADE_MARGIN): number {
  const [minLon, minLat, maxLon, maxLat] = bbox;
  const width = maxLon - minLon;
  const height = maxLat - minLat;
  if (!(width > 0) || !(height > 0) || !(margin > 0)) return 1;
  const dx = Math.min(lon - minLon, maxLon - lon) / width;
  const dy = Math.min(lat - minLat, maxLat - lat) / height;
  const edge = Math.min(dx, dy);
  if (edge >= margin) return 1;
  if (edge <= 0) return 0;
  return smoothstep(edge / margin);
}

/**
 * One RGBA per vertex of the original roads. The path geometry is not rebuilt:
 * PathLayer draws each segment from a vertex to the next vertex in the same path,
 * so splitting a road into separate two-point paths makes it stroke the gap between
 * those paths instead of the road.
 * A segment uses its starting vertex's colour, so that vertex takes the more transparent
 * end of the segment and a road fades as it runs into the rectangle.
 */
export function featherVertexColors(
  positions: Float64Array,
  startIndices: Uint32Array,
  bbox: BBox | undefined,
  rgb: readonly [number, number, number],
  baseAlpha: number,
): Uint8Array {
  const vertices = positions.length / 2;
  const colors = new Uint8Array(vertices * 4);
  const paths = startIndices.length;
  const [minLon, minLat, maxLon, maxLat] = bbox ?? [0, 0, 0, 0];
  const fade = bbox !== undefined && maxLon > minLon && maxLat > minLat;
  for (let path = 0; path < paths; path++) {
    const from = startIndices[path] as number;
    const to = path + 1 < paths ? (startIndices[path + 1] as number) : vertices;
    for (let vertex = from; vertex < to; vertex++) {
      const lon = positions[vertex * 2] as number;
      const lat = positions[vertex * 2 + 1] as number;
      let amount = fade ? regionEdgeFade(lon, lat, bbox) : 1;
      if (fade && vertex + 1 < to) {
        const midLon = (lon + (positions[(vertex + 1) * 2] as number)) / 2;
        const midLat = (lat + (positions[(vertex + 1) * 2 + 1] as number)) / 2;
        amount = Math.min(amount, regionEdgeFade(midLon, midLat, bbox));
      }
      const index = vertex * 4;
      colors[index] = rgb[0];
      colors[index + 1] = rgb[1];
      colors[index + 2] = rgb[2];
      colors[index + 3] = Math.round(baseAlpha * amount);
    }
  }
  return colors;
}

/** RGBA per point, faded by the same rectangle. Solid when there is no box. */
export function featherPoints(
  positions: Float64Array,
  rgb: readonly [number, number, number],
  baseAlpha: number,
  bbox: BBox | undefined,
): Uint8Array {
  const count = positions.length / 2;
  const colors = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) {
    const fade = bbox ? regionEdgeFade(positions[i * 2] as number, positions[i * 2 + 1] as number, bbox) : 1;
    const index = i * 4;
    colors[index] = rgb[0];
    colors[index + 1] = rgb[1];
    colors[index + 2] = rgb[2];
    colors[index + 3] = Math.round(baseAlpha * fade);
  }
  return colors;
}

/** Sideways shift, in path-widths, so overlapping friends sit beside each other and one friend stays centered. */
export function friendOffsets(count: number): number[] {
  if (count <= 0) return [];
  const mid = (count - 1) / 2;
  return Array.from({ length: count }, (_, index) => index - mid);
}

/** Max sideways shift (in core path-widths) so even 10 overlapping routes stay on the real road. */
export const MAX_ROUTE_OFFSET_UNITS = 1.0;

/**
 * Bounded sideways shift (in core path-widths) for overlapping routes and trees.
 * Keeps 1 friend centered, 2 friends at ±0.5, and clamps 3–10 friends within ±1.0
 * so lines never drift off the street or blow up miter joins at sharp turns.
 */
export function routeCoreOffsets(count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  const mid = (count - 1) / 2;
  const step = Math.min(1, MAX_ROUTE_OFFSET_UNITS / mid);
  return Array.from({ length: count }, (_, index) => (index - mid) * step);
}
