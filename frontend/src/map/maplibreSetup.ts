import * as maplibregl from "maplibre-gl";
// MapLibre 6 derives its worker URL from import.meta.url, which Vite's dependency
// pre-bundling breaks; point it at the (self-contained) worker file explicitly.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

maplibregl.setWorkerUrl(workerUrl);

export { maplibregl };
