import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { Map as MapIcon, Loader2, Route, Gauge } from "lucide-react";

import GlassCard from "../common/GlassCard";
import { vehicleApi } from "../../services/vehicleApi";
import { getCityName, usePlaceNames } from "../../utils/locationUtils";

// =====================================================
// ALL RIDES MAP
// =====================================================
//
// Every ride's real GPS path on one map. Lines are semi-transparent so
// roads you ride often glow brighter. Rides are grouped into regions
// (Delhi, Bengaluru, ...) detected from the data, named by geocoding.
// =====================================================

const RANGES = [
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
  { label: "1 year", days: 365 },
  { label: "All time", days: 3650 },
];

// Rides whose start points fall in the same ~55 km grid cell share a region.
const REGION_CELL_DEG = 0.5;

function regionKey([lat, lng]) {
  return `${Math.round(lat / REGION_CELL_DEG)},${Math.round(lng / REGION_CELL_DEG)}`;
}

function formatDate(value) {
  if (!value) return "";
  const d = new Date(String(value).replace(" ", "T") + (String(value).includes("Z") ? "" : "Z"));
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  });
}

export default function AllRidesMap() {
  usePlaceNames(); // re-render when region names load

  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const layerRef = useRef(null);
  const fittedRef = useRef(false);

  const [days, setDays] = useState(90);
  const [trips, setTrips] = useState([]);
  const [progress, setProgress] = useState({ total: 0, pending: 0 });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [activeRegion, setActiveRegion] = useState(null);

  // ---------------------------------------------------
  // Load routes (the backend fetches missing paths in batches,
  // so keep calling while some are pending).
  // ---------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    let timer = null;
    fittedRef.current = false;
    setActiveRegion(null);
    setError("");
    setLoading(true);

    async function load(attempt = 0) {
      try {
        const res = await vehicleApi.getAllRoutes(days);
        if (cancelled) return;
        setTrips(res.trips || []);
        setProgress({ total: res.totalTrips || 0, pending: res.pending || 0 });
        if (res.pending > 0 && attempt < 40) {
          timer = setTimeout(() => load(attempt + 1), 1200);
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (cancelled) return;
        setError(err?.message || "Could not load rides.");
        setLoading(false);
      }
    }

    load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [days]);

  // ---------------------------------------------------
  // Regions detected from ride start points
  // ---------------------------------------------------
  const regionGroups = useMemo(() => {
    const byKey = new Map();
    for (const t of trips) {
      const key = regionKey(t.points[0]);
      if (!byKey.has(key)) byKey.set(key, { key, trips: [], km: 0 });
      const r = byKey.get(key);
      r.trips.push(t);
      r.km += t.distance;
    }
    return Array.from(byKey.values()).sort((a, b) => b.trips.length - a.trips.length);
  }, [trips]);

  // Names resolve asynchronously (usePlaceNames re-renders us).
  const regions = regionGroups.map((r) => {
    const [lat, lng] = r.trips[0].points[0];
    return { ...r, name: getCityName(lat, lng) };
  });

  const visibleTrips = useMemo(
    () =>
      activeRegion
        ? regionGroups.find((r) => r.key === activeRegion)?.trips || []
        : trips,
    [activeRegion, regionGroups, trips]
  );
  const visibleKm = visibleTrips.reduce((acc, t) => acc + t.distance, 0);

  // ---------------------------------------------------
  // Map setup
  // ---------------------------------------------------
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      zoomControl: true,
      attributionControl: false,
      preferCanvas: true, // fast with hundreds of lines
      maxZoom: 18,
    }).setView([20.5, 78.9], 5);

    L.tileLayer(
      "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
      { maxNativeZoom: 16, maxZoom: 18 }
    ).addTo(map);

    layerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ---------------------------------------------------
  // Draw routes
  // ---------------------------------------------------
  useEffect(() => {
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    const bounds = L.latLngBounds([]);

    for (const t of visibleTrips) {
      const line = L.polyline(t.points, {
        color: "#EF4444",
        weight: 3,
        opacity: 0.35,
        lineCap: "round",
        lineJoin: "round",
      });
      line.bindPopup(
        `<div style="font-family:sans-serif;font-size:12px">
          <b>${formatDate(t.startTime)}</b><br/>
          ${t.distance} km · top ${t.maxSpeed} km/h
        </div>`
      );
      line.on("mouseover", () => line.setStyle({ opacity: 1, weight: 5 }));
      line.on("mouseout", () => line.setStyle({ opacity: 0.35, weight: 3 }));
      line.addTo(layer);
      bounds.extend(line.getBounds());
    }

    // Fit once per range/region change (not on every progressive batch).
    if (bounds.isValid() && !fittedRef.current) {
      map.fitBounds(bounds, { padding: [24, 24] });
      fittedRef.current = !loading;
    }
  }, [visibleTrips, loading]);

  const selectRegion = (key) => {
    fittedRef.current = false;
    setActiveRegion((prev) => (prev === key ? null : key));
  };

  return (
    <GlassCard className="p-4 sm:p-5 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <MapIcon className="w-5 h-5 text-red-400" />
          <h3 className="text-sm sm:text-base font-bold text-white">All Rides Map</h3>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {RANGES.map((r) => (
            <button
              key={r.days}
              type="button"
              onClick={() => setDays(r.days)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-all ${
                days === r.days
                  ? "bg-red-600 border-red-500 text-white"
                  : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {regions.length > 1 && (
        <div className="flex flex-wrap gap-1.5">
          {regions.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => selectRegion(r.key)}
              className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-all ${
                activeRegion === r.key
                  ? "bg-red-500/20 border-red-500/50 text-red-200"
                  : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10"
              }`}
            >
              {r.name || "Region"} · {r.trips.length} rides
            </button>
          ))}
        </div>
      )}

      <div className="relative h-80 sm:h-[28rem] rounded-2xl overflow-hidden border border-red-500/20 bg-[#07080C]">
        <div ref={containerRef} className="w-full h-full z-0" />
        {loading && (
          <div className="absolute bottom-3 left-3 z-[1000] px-3 py-1 rounded-xl bg-black/85 text-xs font-mono text-red-300 border border-red-500/40 flex items-center gap-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            {progress.total > 0
              ? `Loading routes ${progress.total - progress.pending}/${progress.total}`
              : "Loading rides…"}
          </div>
        )}
        {error && (
          <div className="absolute inset-x-3 top-3 z-[1000] px-3 py-2 rounded-xl bg-black/90 text-xs text-red-300 border border-red-500/40">
            {error}
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4 text-xs text-slate-300">
        <span className="flex items-center gap-1.5">
          <Route className="w-3.5 h-3.5 text-red-400" />
          <b className="text-white">{visibleTrips.length}</b> rides
        </span>
        <span className="flex items-center gap-1.5">
          <Gauge className="w-3.5 h-3.5 text-red-400" />
          <b className="text-white">{Math.round(visibleKm).toLocaleString("en-IN")}</b> km
        </span>
        <span className="text-slate-500">Brighter lines = roads you ride more often</span>
      </div>
    </GlassCard>
  );
}
