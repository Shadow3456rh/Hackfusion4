export interface CityWardCatalogEntry {
  id: string;
  name: string;
  state: string;
  source: "INDIAN-SHAPEFILES" | "DataMeet";
  url: string;
  localPath?: string;
  /** Approximate [minLon, minLat, maxLon, maxLat] bbox for viewport-aware lazy loading */
  bbox: [number, number, number, number];
}

export const INDIA_STATES_GEOJSON_URL =
  "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/INDIA/INDIA_STATES.geojson";

export const INDIA_WARD_CATALOG: CityWardCatalogEntry[] = [
  // --- datta07/INDIAN-SHAPEFILES (20 major metros) ---
  {
    id: "ahmedabad",
    name: "Ahmedabad",
    state: "Gujarat",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/AHMADABAD.geojson",
    bbox: [72.42, 22.88, 72.74, 23.18],
  },
  {
    id: "bengaluru",
    name: "Bengaluru",
    state: "Karnataka",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/BENGALURU.geojson",
    bbox: [77.42, 12.8, 77.78, 13.16],
  },
  {
    id: "bhopal",
    name: "Bhopal",
    state: "Madhya Pradesh",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/BHOPAL.geojson",
    bbox: [77.26, 23.12, 77.56, 23.38],
  },
  {
    id: "chennai",
    name: "Chennai",
    state: "Tamil Nadu",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/CHENNAI.geojson",
    bbox: [80.1, 12.85, 80.36, 13.24],
  },
  {
    id: "delhi",
    name: "Delhi",
    state: "Delhi",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/DELHI.geojson",
    bbox: [76.84, 28.4, 77.36, 28.88],
  },
  {
    id: "hyderabad",
    name: "Hyderabad",
    state: "Telangana",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/HYDERABAD.geojson",
    bbox: [78.26, 17.22, 78.66, 17.58],
  },
  {
    id: "indore",
    name: "Indore",
    state: "Madhya Pradesh",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/INDORE.geojson",
    bbox: [75.74, 22.62, 75.98, 22.84],
  },
  {
    id: "jaipur",
    name: "Jaipur",
    state: "Rajasthan",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/JAIPUR.geojson",
    bbox: [75.66, 26.76, 75.96, 27.06],
  },
  {
    id: "kanpur",
    name: "Kanpur",
    state: "Uttar Pradesh",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/KANPUR.geojson",
    bbox: [80.2, 26.34, 80.46, 26.58],
  },
  {
    id: "lucknow",
    name: "Lucknow",
    state: "Uttar Pradesh",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/LUCKNOW.geojson",
    bbox: [80.8, 26.72, 81.08, 26.98],
  },
  {
    id: "mumbai",
    name: "Mumbai",
    state: "Maharashtra",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/MUMBAI.geojson",
    bbox: [72.76, 18.88, 72.98, 19.28],
  },
  {
    id: "nagpur",
    name: "Nagpur",
    state: "Maharashtra",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/NAGPUR.geojson",
    localPath: "/data/ward-boundaries.geojson",
    bbox: [78.96, 21.02, 79.22, 21.25],
  },
  {
    id: "navi-mumbai",
    name: "Navi Mumbai",
    state: "Maharashtra",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/NAVI%20MUMBAI.geojson",
    bbox: [72.96, 18.96, 73.14, 19.22],
  },
  {
    id: "patna",
    name: "Patna",
    state: "Bihar",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/PATNA.geojson",
    bbox: [85.02, 25.52, 85.26, 25.68],
  },
  {
    id: "pimpri-chinchwad",
    name: "Pimpri-Chinchwad",
    state: "Maharashtra",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/PIMPRI%20CHINCHWAD.geojson",
    bbox: [73.7, 18.56, 73.92, 18.72],
  },
  {
    id: "pune",
    name: "Pune",
    state: "Maharashtra",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/PUNE.geojson",
    bbox: [73.74, 18.42, 73.98, 18.62],
  },
  {
    id: "surat",
    name: "Surat",
    state: "Gujarat",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/SURAT.geojson",
    bbox: [72.72, 21.08, 72.94, 21.28],
  },
  {
    id: "thane",
    name: "Thane",
    state: "Maharashtra",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/THANE.geojson",
    bbox: [72.9, 19.14, 73.06, 19.3],
  },
  {
    id: "vadodara",
    name: "Vadodara",
    state: "Gujarat",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/VADODARA.geojson",
    bbox: [73.08, 22.22, 73.3, 22.4],
  },
  {
    id: "visakhapatnam",
    name: "Visakhapatnam",
    state: "Andhra Pradesh",
    source: "INDIAN-SHAPEFILES",
    url: "https://raw.githubusercontent.com/datta07/INDIAN-SHAPEFILES/master/METROPOLITAN%20CITIES/VISAKHAPATNAM.geojson",
    bbox: [83.14, 17.6, 83.42, 17.88],
  },

  // --- DataMeet Municipal_Spatial_Data (additional cities) ---
  {
    id: "kolkata",
    name: "Kolkata",
    state: "West Bengal",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Kolkata/kolkata.geojson",
    bbox: [88.24, 22.44, 88.46, 22.64],
  },
  {
    id: "kochi",
    name: "Kochi",
    state: "Kerala",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Kochi/KCH_wards.geojson",
    bbox: [76.2, 9.88, 76.38, 10.08],
  },
  {
    id: "chandigarh",
    name: "Chandigarh",
    state: "Chandigarh",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Chandigarh/Chandigarh_Sectors.geojson",
    bbox: [76.68, 30.66, 76.86, 30.8],
  },
  {
    id: "coimbatore",
    name: "Coimbatore",
    state: "Tamil Nadu",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Coimbatore/Cbe2011Wards.geojson",
    bbox: [76.88, 10.92, 77.08, 11.12],
  },
  {
    id: "vijayawada",
    name: "Vijayawada",
    state: "Andhra Pradesh",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Vijayawada/Vijayawada_Wards.geojson",
    bbox: [80.56, 16.46, 80.72, 16.58],
  },
  {
    id: "faridabad",
    name: "Faridabad",
    state: "Haryana",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Faridabad/Faridabad_Wards.geojson",
    bbox: [77.22, 28.3, 77.4, 28.5],
  },
  {
    id: "bhubaneswar",
    name: "Bhubaneswar",
    state: "Odisha",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Bhubaneswar/BMC%20Boundary.GeoJSON",
    bbox: [85.72, 20.18, 85.94, 20.38],
  },
  {
    id: "katihar",
    name: "Katihar",
    state: "Bihar",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Katihar/Katihar_Wards.geojson",
    bbox: [87.52, 25.5, 87.64, 25.6],
  },
  {
    id: "purnia",
    name: "Purnia",
    state: "Bihar",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Purnia/Purnia_Wards.geojson",
    bbox: [87.4, 25.72, 87.56, 25.84],
  },
  {
    id: "bodh-gaya",
    name: "Bodh Gaya",
    state: "Bihar",
    source: "DataMeet",
    url: "https://raw.githubusercontent.com/datameet/Municipal_Spatial_Data/master/Bodh_Gaya/Bodh_Gaya_Wards.geojson",
    bbox: [84.94, 24.66, 85.04, 24.74],
  },
];

export const INDIA_WARD_CITY_BY_ID: Record<string, CityWardCatalogEntry> =
  INDIA_WARD_CATALOG.reduce(
    (acc, entry) => {
      acc[entry.id] = entry;
      return acc;
    },
    {} as Record<string, CityWardCatalogEntry>
  );

export function findCitiesInBounds(
  west: number,
  south: number,
  east: number,
  north: number
): CityWardCatalogEntry[] {
  return INDIA_WARD_CATALOG.filter((city) => {
    const [minLon, minLat, maxLon, maxLat] = city.bbox;
    return !(maxLon < west || minLon > east || maxLat < south || minLat > north);
  });
}

export function extractBoundaryLabel(
  props: Record<string, unknown> | null | undefined,
  prefix?: string
): string | null {
  if (!props) return null;

  const candidates = [
    props.ward_name,
    props.WARD_NAME,
    props.wardname,
    props.WardName,
    props.name,
    props.NAME,
    props.Name,
    props.ward,
    props.WARD,
    props.WARD_NO,
    props.ward_no,
    props.wardcode,
    props.WARDNO,
    props.Sector,
    props.sector,
    props.ST_NM,
    props.statename,
    props.state_name,
    props.STATE,
  ];

  for (const val of candidates) {
    if (typeof val === "string" && val.trim().length > 0) {
      const t = val.trim();
      const formatted = /^\d+$/.test(t) ? `Ward ${t}` : t;
      return prefix ? `${prefix} · ${formatted}` : formatted;
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      const formatted = `Ward ${val}`;
      return prefix ? `${prefix} · ${formatted}` : formatted;
    }
  }

  return null;
}
