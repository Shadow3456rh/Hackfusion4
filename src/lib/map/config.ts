export type MapStyleId = "standard" | "minimal" | "dark" | "satellite";

export interface MapStyleConfig {
  id: MapStyleId;
  label: string;
  description: string;
  url: string;
  attribution: string;
  maxZoom: number;
  subdomains?: string;
  previewBg: string;
  previewLines: string[];
  previewAccent: string;
  isDark?: boolean;
}

export const MAP_STYLES: MapStyleConfig[] = [
  {
    id: "standard",
    label: "Standard",
    description: "Colourful street map",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19,
    subdomains: "abc",
    previewBg: "linear-gradient(135deg, #e8f1e4 0%, #f5f1e6 55%, #d6e9f8 100%)",
    previewLines: ["#ffffff", "#f4c97d", "#8cc0ea"],
    previewAccent: "#ea580c",
  },
  {
    id: "minimal",
    label: "Minimal",
    description: "Clean, muted basemap",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution:
      "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
    maxZoom: 16,
    previewBg: "linear-gradient(135deg, #f4f6f7 0%, #eceff1 60%, #e1e8ec 100%)",
    previewLines: ["#ffffff", "#d5dce0", "#c2ccd2"],
    previewAccent: "#0f172a",
  },
  {
    id: "dark",
    label: "Dark",
    description: "Dark-themed street map",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
    attribution:
      "Tiles &copy; Esri &mdash; Esri, DeLorme, NAVTEQ",
    maxZoom: 16,
    previewBg: "linear-gradient(135deg, #1b2230 0%, #0f172a 60%, #172033 100%)",
    previewLines: ["#334155", "#475569", "#f97316"],
    previewAccent: "#f97316",
    isDark: true,
  },
  {
    id: "satellite",
    label: "Satellite",
    description: "Real-world imagery",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution:
      "Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    maxZoom: 19,
    previewBg: "linear-gradient(135deg, #274133 0%, #3d523a 45%, #2b444f 100%)",
    previewLines: ["#71856c", "#9fa688", "#4d6e7b"],
    previewAccent: "#38bdf8",
    isDark: true,
  },
];

export const MAP_STYLE_BY_ID: Record<MapStyleId, MapStyleConfig> =
  MAP_STYLES.reduce(
    (acc, style) => {
      acc[style.id] = style;
      return acc;
    },
    {} as Record<MapStyleId, MapStyleConfig>
  );

export interface MapLayerState {
  civicReports: boolean;
  heatmap: boolean;
  liveTraffic: boolean;
  trafficIncidents: boolean;
  wardBoundaries: boolean;
  markerClustering: boolean;
}

export const DEFAULT_MAP_LAYERS: MapLayerState = {
  civicReports: true,
  heatmap: false,
  liveTraffic: false,
  trafficIncidents: false,
  wardBoundaries: false,
  markerClustering: true,
};

export const TRAFFIC_REFRESH_INTERVAL_MS = 3 * 60 * 1000; // 3 minutes (within 2-5 min requirement)

export function getTomTomTileUrl(browserKey: string): string {
  return `https://api.tomtom.com/traffic/map/4/tile/flow/relative0/{z}/{x}/{y}.png?key=${encodeURIComponent(
    browserKey
  )}&tileSize=256`;
}

export const TRAFFIC_FLOW_LEGEND = [
  { color: "#16A34A", label: "Free flow" },
  { color: "#EAB308", label: "Moderate" },
  { color: "#F97316", label: "Slow" },
  { color: "#DC2626", label: "Heavy / Jam" },
  { color: "#111827", label: "Closed" },
] as const;

export interface TrafficIncidentItem {
  id: string;
  iconCategory: number;
  label: string;
  description: string;
  roadName: string | null;
  from: string | null;
  to: string | null;
  delaySeconds: number;
  magnitudeOfDelay: number;
  isClosure: boolean;
  point: [number, number]; // [lat, lng]
  line: [number, number][]; // [lat, lng][]
}

export interface FlowSegmentInfo {
  currentSpeed: number;
  freeFlowSpeed: number;
  currentTravelTime: number;
  freeFlowTravelTime: number;
  speedReductionPct: number;
  estimatedDelayMinutes: number;
  confidence: number;
  roadClosure: boolean;
  frc: string | null;
  coordinates: [number, number][]; // [lat, lng][]
}

export interface TrafficIncidentsResponse {
  ok: boolean;
  configured: boolean;
  incidents: TrafficIncidentItem[];
  fetchedAt: string;
  cached?: boolean;
  error?: string;
}

export interface TrafficFlowResponse {
  ok: boolean;
  configured: boolean;
  segment: FlowSegmentInfo | null;
  fetchedAt: string;
  cached?: boolean;
  error?: string;
}

export function getTomTomCategoryLabel(code: number): string {
  switch (code) {
    case 1:
      return "Accident";
    case 2:
      return "Fog / Weather";
    case 3:
      return "Dangerous Conditions";
    case 4:
      return "Rain";
    case 5:
      return "Ice";
    case 6:
      return "Traffic Jam";
    case 7:
      return "Lane Closed";
    case 8:
      return "Road Closed";
    case 9:
      return "Road Works";
    case 10:
      return "Wind";
    case 11:
      return "Flooding";
    case 14:
      return "Broken Down Vehicle";
    default:
      return "Traffic Incident";
  }
}
