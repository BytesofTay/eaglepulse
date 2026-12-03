/**
 * Berkshire County, MA: the 32 cities and towns The Berkshire Eagle covers,
 * with approximate town-center coordinates for a schematic coverage map.
 */

export interface TownPoint {
  name: string;
  lat: number;
  lon: number;
  /** Rough relative size, used only to rank coverage gaps. */
  pop: number;
  city?: boolean;
  /** Which side of the dot the label goes on, where neighbours would collide. */
  labelSide?: "left" | "right";
}

export const BERKSHIRE_TOWNS: TownPoint[] = [
  { name: "Pittsfield", lat: 42.45, lon: -73.25, pop: 43900, city: true },
  { name: "North Adams", lat: 42.7, lon: -73.109, pop: 13000, city: true, labelSide: "right" },
  { name: "Adams", lat: 42.624, lon: -73.118, pop: 8200 },
  { name: "Williamstown", lat: 42.712, lon: -73.204, pop: 7500, labelSide: "left" },
  { name: "Great Barrington", lat: 42.196, lon: -73.362, pop: 7200 },
  { name: "Dalton", lat: 42.474, lon: -73.166, pop: 6300 },
  { name: "Lee", lat: 42.304, lon: -73.248, pop: 5800 },
  { name: "Lenox", lat: 42.357, lon: -73.285, pop: 5100 },
  { name: "Sheffield", lat: 42.11, lon: -73.355, pop: 3300 },
  { name: "Cheshire", lat: 42.562, lon: -73.158, pop: 3300 },
  { name: "Lanesborough", lat: 42.517, lon: -73.228, pop: 3000 },
  { name: "Stockbridge", lat: 42.282, lon: -73.31, pop: 2000 },
  { name: "Becket", lat: 42.332, lon: -73.083, pop: 1900 },
  { name: "Hinsdale", lat: 42.439, lon: -73.125, pop: 1900 },
  { name: "Clarksburg", lat: 42.722, lon: -73.083, pop: 1650 },
  { name: "Otis", lat: 42.193, lon: -73.092, pop: 1630 },
  { name: "New Marlborough", lat: 42.123, lon: -73.229, pop: 1500 },
  { name: "Richmond", lat: 42.373, lon: -73.367, pop: 1400 },
  { name: "Egremont", lat: 42.168, lon: -73.43, pop: 1370 },
  { name: "West Stockbridge", lat: 42.334, lon: -73.367, pop: 1340 },
  { name: "Monterey", lat: 42.182, lon: -73.215, pop: 1100 },
  { name: "Sandisfield", lat: 42.11, lon: -73.135, pop: 990 },
  { name: "Windsor", lat: 42.509, lon: -73.05, pop: 830 },
  { name: "Peru", lat: 42.437, lon: -73.045, pop: 820 },
  { name: "Hancock", lat: 42.54, lon: -73.3, pop: 760 },
  { name: "Florida", lat: 42.668, lon: -73.01, pop: 690 },
  { name: "Savoy", lat: 42.567, lon: -73.031, pop: 650 },
  { name: "Washington", lat: 42.374, lon: -73.135, pop: 490 },
  { name: "Alford", lat: 42.253, lon: -73.418, pop: 490 },
  { name: "Tyringham", lat: 42.245, lon: -73.2, pop: 430 },
  { name: "New Ashford", lat: 42.6, lon: -73.232, pop: 250 },
  { name: "Mount Washington", lat: 42.104, lon: -73.468, pop: 150 },
];

/** Always labelled on the map, covered or not. */
export const LABELLED_TOWNS = new Set([
  "Pittsfield",
  "North Adams",
  "Williamstown",
  "Adams",
  "Lenox",
  "Lee",
  "Stockbridge",
  "Great Barrington",
]);

const ALIASES: Record<string, string> = {
  lanesboro: "lanesborough",
  "new marlboro": "new marlborough",
  "mt washington": "mount washington",
  "mt. washington": "mount washington",
  "gt barrington": "great barrington",
  "gt. barrington": "great barrington",
  housatonic: "great barrington",
  "south egremont": "egremont",
  "north egremont": "egremont",
  "lenox dale": "lenox",
  "south lee": "lee",
  glendale: "stockbridge",
  "mill river": "new marlborough",
  "ashley falls": "sheffield",
  "west pittsfield": "pittsfield",
  berkshire: "lanesborough",
  "east otis": "otis",
};

const BY_KEY = new Map(BERKSHIRE_TOWNS.map((t) => [t.name.toLowerCase(), t]));

/** "Pittsfield, MA" / "pittsfield (west side)" / "Housatonic" -> "Pittsfield". Null if not a county town. */
export function matchTown(raw: string | null | undefined): TownPoint | null {
  if (!raw) return null;
  let key = raw
    .toLowerCase()
    .replace(/\(.*?\)/g, "")
    .replace(/,\s*(ma|mass\.?|massachusetts)\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
  key = ALIASES[key] ?? key;
  return BY_KEY.get(key) ?? null;
}

/* ---------------------------------------------------------------- */
/* Schematic projection                                              */
/* ---------------------------------------------------------------- */

const LON0 = -73.53;
const LAT1 = 42.765;
const KX = Math.cos((42.4 * Math.PI) / 180);
const SCALE = 707;
const PAD = 14;

export const MAP_W = Math.round(0.6 * KX * SCALE + PAD * 2);
export const MAP_H = Math.round(0.735 * SCALE + PAD * 2);

export function project(lat: number, lon: number): { x: number; y: number } {
  return { x: PAD + (lon - LON0) * KX * SCALE, y: PAD + (LAT1 - lat) * SCALE };
}

const path = (pts: [number, number][], close = false) =>
  pts
    .map(([lon, lat], i) => {
      const { x, y } = project(lat, lon);
      return `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ") + (close ? " Z" : "");

/** Simplified county boundary (NY to the west, VT north, CT south). */
export const COUNTY_PATH = path(
  [
    [-73.2645, 42.7459],
    [-72.95, 42.737],
    [-72.95, 42.66],
    [-72.975, 42.6],
    [-72.985, 42.5],
    [-72.98, 42.42],
    [-73.0, 42.35],
    [-72.995, 42.27],
    [-72.975, 42.2],
    [-72.99, 42.04],
    [-73.4874, 42.0496],
    [-73.508, 42.086],
  ],
  true,
);

export const ROADS: { label: string; d: string; at: [number, number] }[] = [
  {
    label: "Rt 7",
    d: path([
      [-73.27, 42.745],
      [-73.204, 42.712],
      [-73.232, 42.6],
      [-73.228, 42.517],
      [-73.25, 42.45],
      [-73.285, 42.357],
      [-73.31, 42.282],
      [-73.362, 42.196],
      [-73.355, 42.11],
      [-73.36, 42.047],
    ]),
    at: [-73.338, 42.155],
  },
  {
    label: "Rt 2",
    d: path([
      [-73.278, 42.718],
      [-73.204, 42.712],
      [-73.109, 42.7],
      [-73.01, 42.668],
      [-72.95, 42.655],
    ]),
    at: [-73.06, 42.7],
  },
  {
    label: "I-90",
    d: path([
      [-73.41, 42.33],
      [-73.367, 42.334],
      [-73.248, 42.304],
      [-73.15, 42.29],
      [-73.06, 42.27],
      [-72.995, 42.262],
    ]),
    at: [-73.13, 42.302],
  },
];
