// Generates public/data/mugla-districts.topo.json from the official
// 13-district GeoJSON (src/data/muglaDistrictsGeoJSON.ts) using the
// topojson package. Run: npx tsx scripts/generate-mugla-topojson.ts
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import topojson from "topojson";
import { MUGLA_DISTRICTS_GEOJSON } from "../src/data/muglaDistrictsGeoJSON";

const __dirname = dirname(fileURLToPath(import.meta.url));
const outPath = join(__dirname, "..", "public", "data", "mugla-districts.topo.json");

const topo = topojson.topology({ districts: MUGLA_DISTRICTS_GEOJSON as any });
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, JSON.stringify(topo, null, 2) + "\n", "utf8");

const featureCount = (topo.objects?.districts as any)?.geometries?.length ?? 0;
console.log(`Wrote ${outPath} (type=${topo.type}, objects=${Object.keys(topo.objects ?? {})}, features=${featureCount}, arcs=${topo.arcs?.length ?? 0})`);
