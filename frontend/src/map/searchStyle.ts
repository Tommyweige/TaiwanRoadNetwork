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

export interface FeatheredPaths {
  length: number;
  startIndices: Uint32Array;
  positions: Float64Array;
  /** One value per vertex, or null when the source had no filter. */
  filterValues: Float32Array | null;
  /** RGBA per vertex. Both ends of a short piece share the fade at its midpoint. */
  colors: Uint8Array;
}

/**
 * Breaks each road into consecutive vertex pairs and paints each pair by how close
 * its midpoint is to the analysis rectangle. A road that runs into the clip then
 * fades along its length instead of ending in one solid colour.
 * Without a usable box, the original paths are kept and painted solid.
 */
export function featherSegments(
  positions: Float64Array,
  startIndices: Uint32Array,
  bbox: BBox | undefined,
  rgb: readonly [number, number, number],
  baseAlpha: number,
  filterValues?: Float32Array,
): FeatheredPaths {
  const vertices = positions.length / 2;
  const paths = startIndices.length;
  const [minLon, minLat, maxLon, maxLat] = bbox ?? [0, 0, 0, 0];
  const fade = bbox !== undefined && maxLon > minLon && maxLat > minLat;
  if (!fade) {
    const colors = new Uint8Array(vertices * 4);
    for (let i = 0; i < vertices; i++) {
      const index = i * 4;
      colors[index] = rgb[0];
      colors[index + 1] = rgb[1];
      colors[index + 2] = rgb[2];
      colors[index + 3] = baseAlpha;
    }
    return { length: paths, startIndices, positions, filterValues: filterValues ?? null, colors };
  }

  let segments = 0;
  for (let path = 0; path < paths; path++) {
    const from = startIndices[path] as number;
    const to = path + 1 < paths ? (startIndices[path + 1] as number) : vertices;
    if (to - from >= 2) segments += to - from - 1;
  }
  const startOut = new Uint32Array(segments);
  const posOut = new Float64Array(segments * 4);
  const filtOut = filterValues ? new Float32Array(segments * 2) : null;
  const colors = new Uint8Array(segments * 8);
  let piece = 0;
  for (let path = 0; path < paths; path++) {
    const from = startIndices[path] as number;
    const to = path + 1 < paths ? (startIndices[path + 1] as number) : vertices;
    for (let vertex = from; vertex < to - 1; vertex++) {
      const lon0 = positions[vertex * 2] as number;
      const lat0 = positions[vertex * 2 + 1] as number;
      const lon1 = positions[(vertex + 1) * 2] as number;
      const lat1 = positions[(vertex + 1) * 2 + 1] as number;
      const alpha = Math.round(baseAlpha * regionEdgeFade((lon0 + lon1) / 2, (lat0 + lat1) / 2, bbox));
      startOut[piece] = piece * 2;
      const at = piece * 4;
      posOut[at] = lon0;
      posOut[at + 1] = lat0;
      posOut[at + 2] = lon1;
      posOut[at + 3] = lat1;
      const colorAt = piece * 8;
      for (const off of [0, 4]) {
        colors[colorAt + off] = rgb[0];
        colors[colorAt + off + 1] = rgb[1];
        colors[colorAt + off + 2] = rgb[2];
        colors[colorAt + off + 3] = alpha;
      }
      if (filtOut && filterValues) {
        const value = filterValues[vertex] as number;
        filtOut[piece * 2] = value;
        filtOut[piece * 2 + 1] = value;
      }
      piece++;
    }
  }
  return { length: segments, startIndices: startOut, positions: posOut, filterValues: filtOut, colors };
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
