/** Region road network as typed arrays; indices match the playback data. */
export interface Roads {
  nodeLon: Float64Array;
  nodeLat: Float64Array;
  edgeFrom: Int32Array;
  edgeTo: Int32Array;
  /** n_edges + 1 cumulative offsets, counted in [lon, lat] pairs. */
  coordOffsets: Uint32Array;
  /** Flat lon, lat, lon, lat, ... */
  coords: Float64Array;
}

/**
 * Per-edge twin flags from roads.bin. A two-way road is stored as two edges with the same
 * shape reversed: the later one is a copy, the earlier one is kept.
 */
export const TWIN_COPY = 1;
export const TWIN_KEPT = 2;
