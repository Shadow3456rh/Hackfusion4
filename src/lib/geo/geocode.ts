import { getTalukas } from "@/lib/catalog/categories";

export async function reverseGeocode(
  lat: number,
  lng: number
): Promise<string | null> {
  const userAgent = process.env.NOMINATIM_USER_AGENT || "civitas-lens/1.0";

  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}&zoom=18&addressdetails=1`,
      {
        headers: {
          "User-Agent": userAgent,
        },
      }
    );

    if (!response.ok) {
      console.warn(`[Geocode] Nominatim returned ${response.status}`);
      return null;
    }

    const data = await response.json();
    return data.display_name || null;
  } catch (error) {
    console.warn("[Geocode] Reverse geocoding failed:", error);
    return null;
  }
}

export function getDefaultCityCoords(): { lat: number; lng: number } {
  const lat = Number(process.env.GEOCODE_DEFAULT_LAT ?? process.env.NEXT_PUBLIC_DEFAULT_LAT);
  const lng = Number(process.env.GEOCODE_DEFAULT_LNG ?? process.env.NEXT_PUBLIC_DEFAULT_LNG);
  return {
    lat: Number.isFinite(lat) && lat !== 0 ? lat : 20.5937,
    lng: Number.isFinite(lng) && lng !== 0 ? lng : 78.9629,
  };
}

export async function forwardGeocode(
  locationText: string | null | undefined
): Promise<{ lat: number; lng: number }> {
  const fallback = getDefaultCityCoords();

  if (locationText && locationText.trim()) {
    const trimmed = locationText.trim();
    const normalized = trimmed.toLowerCase();
    const suffix = process.env.GEOCODE_SEARCH_SUFFIX || "India";

    let matchedTaluka: string | undefined;
    try {
      const talukas = await getTalukas();
      matchedTaluka = talukas.find((t) =>
        normalized.includes(t.toLowerCase())
      );
    } catch {
      // Non-fatal if DB catalog isn't seeded yet
    }

    const queryParts = [trimmed];
    if (matchedTaluka && !normalized.includes(matchedTaluka.toLowerCase())) {
      queryParts.push(matchedTaluka);
    }
    if (!normalized.includes(suffix.toLowerCase())) {
      queryParts.push(suffix);
    }

    const userAgent = process.env.NOMINATIM_USER_AGENT || "civitas-lens/1.0";
    try {
      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(
          queryParts.join(", ")
        )}&limit=1`,
        {
          headers: {
            "User-Agent": userAgent,
          },
        }
      );

      if (response.ok) {
        const results = await response.json();
        if (Array.isArray(results) && results.length > 0) {
          const lat = parseFloat(results[0].lat);
          const lng = parseFloat(results[0].lon);
          if (Number.isFinite(lat) && Number.isFinite(lng)) {
            return { lat, lng };
          }
        }
      }
    } catch (error) {
      console.warn("[Geocode] Forward geocoding failed:", error);
    }
  }

  return fallback;
}
