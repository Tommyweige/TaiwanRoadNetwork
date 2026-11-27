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
