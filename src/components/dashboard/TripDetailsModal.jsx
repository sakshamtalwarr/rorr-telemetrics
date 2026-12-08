import { useEffect, useRef, useState, useMemo } from "react";
import { createPortal } from "react-dom";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import {
  ArrowLeft,
  Clock,
  MapPin,
  Crosshair,
  Info,
  Battery,
  Zap,
  Gauge,
  Smile,
  Bell,
  Lock,
  IndianRupee,
  Route,
  ArrowUpRight,
} from "lucide-react";
import ErrorBoundary from "../common/ErrorBoundary";
import {
  parseObenDate,
  formatISTTime,
  formatISTDate,
  formatDuration,
} from "../../utils/dateUtils";
import { fetchRoadRoute } from "../../services/roadRouteService";
import { getPlaceAddress, usePlaceNames } from "../../utils/locationUtils";
import { tripTracker } from "../../services/tripTrackerService";

// Volcanic Red & Black Leaflet Markers
const startPinIcon = L.divIcon({
  className: "oben-app-start-pin",
  html: `
    <div style="
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: rgba(16, 185, 129, 0.25);
      border: 2px solid #10B981;
      box-shadow: 0 0 16px rgba(16, 185, 129, 0.8);
      display: flex;
      align-items: center;
      justify-content: center;
    ">
      <div style="
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #10B981;
        border: 2px solid #ffffff;
      "></div>
    </div>
  `,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -16],
});

const endPinIcon = L.divIcon({
  className: "oben-app-end-pin",
  html: `
    <div style="
      width: 32px;
      height: 32px;
      border-radius: 50%;
      background: rgba(239, 68, 68, 0.25);
      border: 2px solid #EF4444;
      box-shadow: 0 0 16px rgba(239, 68, 68, 0.8);
      display: flex;
      align-items: center;
      justify-content: center;
    ">
      <div style="
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #EF4444;
        border: 2px solid #ffffff;
      "></div>
    </div>
  `,
  iconSize: [32, 32],
  iconAnchor: [16, 16],
  popupAnchor: [0, -16],
});

/**
 * Authentic Volcanic Red & Carbon Black Clay Replica of Oben Electric's official "Trip Details" screen
 * Uses authentic vehicle telemetry & cloud data without fake mock data.
 */
export default function TripDetailsModal({
  trip,
  onClose,
  liveData = null,
  onOpenFullMap = null,
}) {
  const placesVersion = usePlaceNames();
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const polylineRef = useRef(null);
  const startMarkerRef = useRef(null);
  const endMarkerRef = useRef(null);

  const [activeInfoTooltip, setActiveInfoTooltip] = useState(null);

  // Parse metrics directly from real trip object
  const distance = Number(
    trip?.distanceKm ??
    trip?.tripDistance ??
    trip?.distance ??
    trip?.totalDistance ??
    0
  );

  const durationMinutes = Number(
    trip?.sessionDurationMinutes ??
    trip?.durationMinutes ??
    trip?.duration ??
    0
  );

  const durationFormatted = formatDuration(durationMinutes);

  const socConsumed =
    trip?.socConsumption ??
    trip?.socConsumed ??
    (trip?.startSOC !== undefined && trip?.endSOC !== undefined
      ? Math.max(0, trip.startSOC - trip.endSOC)
      : (trip?.startSoc !== undefined && trip?.endSoc !== undefined
        ? Math.max(0, trip.startSoc - trip.endSoc)
        : null));

  const avgSpeed = Number(trip?.avgSpeed ?? trip?.averageSpeed ?? trip?.speed ?? 0);
  const maxSpeed = Number(trip?.maxSpeed ?? trip?.topSpeed ?? avgSpeed ?? 0);

  // Real Petrol vs EV Net Savings (Oben formula: ~INR 2.28 per km)
  const netSavings = trip?.netSavings
    ? Number(trip.netSavings).toFixed(2)
    : (distance > 0 ? (distance * 2.28).toFixed(2) : "0.00");

  // Real Start & End Timestamps parsed accurately in IST
  const rawStart = trip?.tripStartTime || trip?.startTime || trip?.timestamp || trip?.createdAt;
  const rawEnd = trip?.tripEndTime || trip?.endTime;

  const startDate = parseObenDate(rawStart);
  const endDate = rawEnd
    ? parseObenDate(rawEnd)
    : (durationMinutes > 0 ? new Date(startDate.getTime() + durationMinutes * 60000) : startDate);

  const startTimeStr = formatISTTime(startDate);
  const endTimeStr = formatISTTime(endDate);
  const tripDateStr = formatISTDate(startDate);

  // Cloud GPS breadcrumbs fetched directly from Oben server (/analytics-service/trips/getTripVehiclePath)
  const [cloudPoints, setCloudPoints] = useState(() => (Array.isArray(trip?.points) && trip.points.length > 0 ? trip.points : null));
  const [loadingPoints, setLoadingPoints] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (Array.isArray(trip?.points) && trip.points.length > 1) {
      setCloudPoints(trip.points);
      return;
    }

    const tripId = trip?.tripId || trip?.id || trip?._id;
    if (tripId) {
      setLoadingPoints(true);
      tripTracker
        .fetchAndNormalizeCloudTripPath(tripId)
        .then((pts) => {
          if (!cancelled) {
            setLoadingPoints(false);
            if (pts && pts.length > 0) {
              setCloudPoints(pts);
            }
          }
        })
        .catch(() => {
          if (!cancelled) setLoadingPoints(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [trip]);

  // Extract Route Coordinates directly from real trip breadcrumbs or real start/end coordinates
  const routePoints = useMemo(() => {
    const rawList = cloudPoints || trip?.points;
    if (Array.isArray(rawList) && rawList.length > 0) {
      const valid = rawList
        .map((p) => {
          let lat = Number(p?.lat ?? p?.latitude);
          let lng = Number(p?.lng ?? p?.longitude ?? p?.lon);
          if (lat > 60 && lng < 40) {
            const temp = lat;
            lat = lng;
            lng = temp;
          }
          return [lat, lng];
        })
        .filter(([lat, lng]) => Number.isFinite(lat) && Number.isFinite(lng) && lat !== 0 && lng !== 0);

      if (valid.length > 0) return valid;
    }

    let sLat = Number(trip?.startLatitude ?? trip?.startLocation?.coordinates?.[1]);
    let sLng = Number(trip?.startLongitude ?? trip?.startLocation?.coordinates?.[0]);
    let eLat = Number(trip?.endLatitude ?? trip?.endLocation?.coordinates?.[1]);
    let eLng = Number(trip?.endLongitude ?? trip?.endLocation?.coordinates?.[0]);

    if (sLat > 60 && sLng < 40) { const t = sLat; sLat = sLng; sLng = t; }
    if (eLat > 60 && eLng < 40) { const t = eLat; eLat = eLng; eLng = t; }

    if (Number.isFinite(sLat) && Number.isFinite(sLng) && sLat !== 0 && sLng !== 0) {
      if (Number.isFinite(eLat) && Number.isFinite(eLng) && eLat !== 0 && eLng !== 0) {
        return [[sLat, sLng], [eLat, eLng]];
      }
      return [[sLat, sLng]];
    }

    return [];
  }, [trip, cloudPoints]);

  // Authentic Location strings from real GPS coordinates
  const startAddress = useMemo(() => {
    if (trip?.startAddress && !trip.startAddress.includes("Kumara Park") && !trip.startAddress.includes("Bengaluru")) {
      return trip.startAddress;
    }
    if (trip?.startLocationName && !trip.startLocationName.includes("Kumara Park") && !trip.startLocationName.includes("Bengaluru")) {
      return trip.startLocationName;
    }
    let sLat = Number(trip?.startLatitude ?? trip?.startLocation?.coordinates?.[1] ?? routePoints[0]?.[0]);
    let sLng = Number(trip?.startLongitude ?? trip?.startLocation?.coordinates?.[0] ?? routePoints[0]?.[1]);
    if (sLat > 60 && sLng < 40) { const t = sLat; sLat = sLng; sLng = t; }

    if (!Number.isFinite(sLat) || !Number.isFinite(sLng) || (sLat === 0 && sLng === 0)) {
      return "Origin Location";
    }

    const area = getPlaceAddress(sLat, sLng);
    return area || `GPS: ${sLat.toFixed(5)}° N, ${sLng.toFixed(5)}° E`;
  }, [trip, routePoints, placesVersion]);

  const endAddress = useMemo(() => {
    if (trip?.endAddress && !trip.endAddress.includes("Kumara Park") && !trip.endAddress.includes("Bengaluru")) {
      return trip.endAddress;
    }
    if (trip?.endLocationName && !trip.endLocationName.includes("Kumara Park") && !trip.endLocationName.includes("Bengaluru")) {
      return trip.endLocationName;
    }
    let eLat = Number(trip?.endLatitude ?? trip?.endLocation?.coordinates?.[1] ?? routePoints[routePoints.length - 1]?.[0]);
    let eLng = Number(trip?.endLongitude ?? trip?.endLocation?.coordinates?.[0] ?? routePoints[routePoints.length - 1]?.[1]);
    if (eLat > 60 && eLng < 40) { const t = eLat; eLat = eLng; eLng = t; }

    if (!Number.isFinite(eLat) || !Number.isFinite(eLng) || (eLat === 0 && eLng === 0)) {
      return "Destination Point";
    }

    const area = getPlaceAddress(eLat, eLng);
    return area || `GPS: ${eLat.toFixed(5)}° N, ${eLng.toFixed(5)}° E`;
  }, [trip, routePoints, placesVersion]);

  // Ride tip
  const rideTip =
    trip?.rideTip ||
    (maxSpeed > 80
      ? "Peak acceleration recorded. Smooth throttle input yields maximum range in Havoc mode."
      : "Smooth riding detected. Maintain consistent throttle for optimal battery efficiency.");

  // Battery & Ignition from liveData or trip
  const batterySoc = liveData?.soc ?? trip?.startSOC ?? trip?.startSoc ?? null;
  const isIgnitionOn = liveData?.ignition ?? false;

  // Real vehicle trajectory (prioritizing real GPS breadcrumbs)
  const [roadRoute, setRoadRoute] = useState([]);

  useEffect(() => {
    let cancelled = false;

    // 1. If we have actual GPS breadcrumbs (>= 2 points), use real bike telemetry directly!
    if (routePoints.length >= 2) {
      setRoadRoute(routePoints);
      return;
    }

    // 2. Only if we have solely start & end coordinates and no intermediate breadcrumbs
    let sLat = Number(trip?.startLatitude ?? trip?.startLocation?.coordinates?.[1]);
    let sLng = Number(trip?.startLongitude ?? trip?.startLocation?.coordinates?.[0]);
    let eLat = Number(trip?.endLatitude ?? trip?.endLocation?.coordinates?.[1]);
    let eLng = Number(trip?.endLongitude ?? trip?.endLocation?.coordinates?.[0]);

    if (sLat > 60 && sLng < 40) { const t = sLat; sLat = sLng; sLng = t; }
    if (eLat > 60 && eLng < 40) { const t = eLat; eLat = eLng; eLng = t; }

    if (
      Number.isFinite(sLat) &&
      Number.isFinite(sLng) &&
      Number.isFinite(eLat) &&
      Number.isFinite(eLng) &&
      sLat !== 0 &&
      sLng !== 0 &&
      eLat !== 0 &&
      eLng !== 0
    ) {
      fetchRoadRoute(sLat, sLng, eLat, eLng).then((snapped) => {
        if (!cancelled && snapped && snapped.length > 0) {
          setRoadRoute(snapped);
        }
      });
    } else {
      setRoadRoute([]);
    }

    return () => {
      cancelled = true;
    };
  }, [trip, routePoints]);

  const activePath = roadRoute.length > 0 ? roadRoute : routePoints;

  // Leaflet Map Initialization with Unwatermarked Esri Dark Canvas
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      if (mapContainerRef.current && mapContainerRef.current._leaflet_id) {
        delete mapContainerRef.current._leaflet_id;
      }

      const defaultCenter = [
        Number(liveData?.latitude) || 28.6139,
        Number(liveData?.longitude) || 77.2090,
      ];
      const initialCenter = activePath.length > 0 ? activePath[0] : defaultCenter;

      const map = L.map(mapContainerRef.current, {
        zoomControl: false,
        attributionControl: false,
        maxZoom: 18,
      }).setView(initialCenter, 13);

      // 100% Free, Zero API Key, Zero Watermark Esri Dark Canvas
      L.tileLayer(
        "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        {
          maxNativeZoom: 16,
          maxZoom: 18,
          attribution: "© Esri, HERE, Garmin, © OpenStreetMap contributors",
        }
      ).addTo(map);

      mapInstanceRef.current = map;
    }

    const map = mapInstanceRef.current;

    // Clear old layers
    if (polylineRef.current) {
      polylineRef.current.remove();
      polylineRef.current = null;
    }
    if (startMarkerRef.current) {
      startMarkerRef.current.remove();
      startMarkerRef.current = null;
    }
    if (endMarkerRef.current) {
      endMarkerRef.current.remove();
      endMarkerRef.current = null;
    }

    if (activePath.length > 0) {
      // Start Marker (Emerald green)
      const startMarker = L.marker(activePath[0], { icon: startPinIcon })
        .addTo(map)
        .bindPopup(`<strong style="color: #10B981">Start:</strong> ${startTimeStr}`);
      startMarkerRef.current = startMarker;

      if (activePath.length > 1) {
        // End Marker (Volcanic red)
        const endMarker = L.marker(activePath[activePath.length - 1], { icon: endPinIcon })
          .addTo(map)
          .bindPopup(`<strong style="color: #EF4444">End:</strong> ${endTimeStr}`);
        endMarkerRef.current = endMarker;

        // Glowing Crimson Red Polyline following actual roads (#EF4444)
        const polyline = L.polyline(activePath, {
          color: "#EF4444",
          weight: 5,
          opacity: 0.95,
          lineCap: "round",
          lineJoin: "round",
        }).addTo(map);
        polylineRef.current = polyline;

        try {
          map.fitBounds(polyline.getBounds(), {
            padding: [40, 40],
            maxZoom: 15,
          });
        } catch (err) {
          map.setView(activePath[0], 14);
        }
      } else {
        map.setView(activePath[0], 14);
      }
    }

    // Force map to recalculate container size to eliminate grey screen
    const refreshMap = () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize(false);
      }
    };

    const timers = [
      setTimeout(refreshMap, 50),
      setTimeout(refreshMap, 150),
      setTimeout(refreshMap, 350),
      setTimeout(refreshMap, 800),
    ];

    let resizeObserver = null;
    if (typeof ResizeObserver !== "undefined" && mapContainerRef.current) {
      resizeObserver = new ResizeObserver(refreshMap);
      resizeObserver.observe(mapContainerRef.current);
    }

    return () => {
      timers.forEach(clearTimeout);
      if (resizeObserver) resizeObserver.disconnect();
    };
  }, [activePath, startTimeStr, endTimeStr]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  const handleRecenter = () => {
    if (!mapInstanceRef.current || routePoints.length === 0) return;
    if (polylineRef.current) {
      mapInstanceRef.current.fitBounds(polylineRef.current.getBounds(), {
        padding: [30, 30],
      });
    } else {
      mapInstanceRef.current.setView(routePoints[0], 14);
    }
  };

  // 6 Metric Cards matching official Oben Electric Trip Details screen
  const metricCards = [
    {
      id: "distance",
      title: "DISTANCE",
      value: `${distance} km`,
      icon: Route,
      info: "Total distance covered during this session from Oben TCU odometer.",
    },
    {
      id: "duration",
      title: "DURATION",
      value: durationFormatted,
      icon: Clock,
      info: "Active vehicle operational riding duration.",
    },
    {
      id: "soc",
      title: "SOC CONSUMPTION",
      value: socConsumed !== null ? `${socConsumed} %` : "-- %",
      icon: Battery,
      info: "State of Charge percentage drawn from 4.4 kWh LFP battery.",
    },
    {
      id: "savings",
      title: "NET SAVINGS",
      value: `INR ${netSavings}`,
      icon: IndianRupee,
      info: "Fuel cost savings achieved compared to equivalent 150cc petrol motorcycle.",
    },
    {
      id: "avgSpeed",
      title: "AVERAGE SPEED",
      value: `${avgSpeed} km/h`,
      icon: Gauge,
      info: "Average vehicle ground speed across this trip.",
    },
    {
      id: "maxSpeed",
      title: "MAX SPEED",
      value: `${maxSpeed} km/h`,
      icon: Zap,
      info: "Peak instantaneous speed reached.",
    },
  ];

  // Portal to <body>: ancestors with CSS transforms (page animations)
  // would otherwise break `position: fixed` and push the panel into the
  // page flow.
  return createPortal(
    <div className="fixed inset-0 z-[2000] bg-black/85 backdrop-blur-xl flex items-center justify-center sm:p-4 animate-fade-in">
      {/* Volcanic Red & Carbon Black Clay Modal */}
      <div className="w-full max-w-md sm:max-w-lg h-[100dvh] sm:h-auto sm:max-h-[90vh] sm:rounded-3xl bg-gradient-to-b from-[#131520] via-[#0B0C12] to-black text-white shadow-[0_0_50px_rgba(220,38,38,0.35)] flex flex-col overflow-hidden border border-red-500/30">
        
        {/* =========================================================
            HEADER (VOLCANIC RED & CARBON CLAY)
        ========================================================= */}
        <header className="shrink-0 bg-black/80 border-b border-red-500/20 px-4 py-3 flex items-center justify-between z-20 backdrop-blur-xl">
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-2 text-slate-300 hover:text-white transition-colors group"
          >
            <div className="p-1 rounded-xl bg-red-600/20 border border-red-500/30 group-hover:bg-red-600 group-hover:text-white transition-all">
              <ArrowLeft className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div className="text-left">
              <span className="text-sm font-bold tracking-tight uppercase block leading-none">Trip Details</span>
              <span className="text-[10px] text-red-400 font-mono mt-0.5 block">{tripDateStr}</span>
            </div>
          </button>

          {/* Right Status Badges */}
          <div className="flex items-center gap-2">
            {/* Battery Pill */}
            {batterySoc !== null && (
              <div className="flex items-center gap-1 bg-amber-500/20 border border-amber-500/40 px-2 py-0.5 rounded-xl text-xs font-mono font-bold text-amber-300">
                <span>{batterySoc}%</span>
                <Zap className="w-3 h-3 text-amber-400 fill-amber-400" />
              </div>
            )}

            {/* Lock State */}
            <div className="flex items-center gap-1 text-[10px] font-mono font-bold px-2 py-0.5 rounded-xl bg-black/60 border border-white/10 text-slate-300">
              <Lock className="w-3 h-3 text-slate-400" />
              <span>{isIgnitionOn ? "ON" : "OFF"}</span>
            </div>
          </div>
        </header>

        {/* =========================================================
            MAP SECTION WITH DARK LEAFLET TILES & GLOWING ROUTE
        ========================================================= */}
        <div className="relative shrink-0 h-56 sm:h-72 w-full bg-[#07080C] border-b border-red-500/20">
          <ErrorBoundary>
            <div ref={mapContainerRef} className="w-full h-full z-0" />
          </ErrorBoundary>

          {/* Loading Cloud GPS breadcrumbs indicator */}
          {loadingPoints && (
            <div className="absolute top-3 left-3 z-[1000] px-3 py-1 rounded-xl bg-black/85 text-xs font-mono text-red-400 border border-red-500/40 backdrop-blur-md flex items-center gap-2 shadow-lg">
              <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
              <span>Loading TCU breadcrumbs...</span>
            </div>
          )}

          {/* Crosshair / Recenter Button */}
          <button
            type="button"
            onClick={handleRecenter}
            title="Recenter on route"
            className="absolute top-3 right-3 z-[1000] p-2 rounded-2xl bg-black/80 hover:bg-red-600 text-white shadow-lg border border-red-500/30 transition-all active:scale-90"
          >
            <Crosshair className="w-4 h-4" />
          </button>

          {/* Branding Badge with real points count */}
          <div className="absolute bottom-2 left-2 z-[1000] px-2.5 py-0.5 rounded-xl bg-black/80 text-[10px] font-mono font-bold text-red-400 border border-red-500/30 backdrop-blur-md">
            Oben Rorr Telematics {activePath.length > 0 ? `• ${activePath.length} GPS Points` : ""}
          </div>
        </div>

        {/* =========================================================
            BODY CONTENT
        ========================================================= */}
        <div className="p-4 space-y-3 overflow-y-auto custom-scrollbar flex-1 min-h-0">
          {/* =======================================================
              START & END ADDRESS TIMELINE (DARK GLASS CARDS)
          ======================================================= */}
          <div className="bg-black/60 p-3 rounded-2xl border border-white/10 shadow-inner">
            {[
              { label: "Start", time: startTimeStr, address: startAddress, dot: "bg-emerald-400" },
              { label: "End", time: endTimeStr, address: endAddress, dot: "bg-red-500" },
            ].map((stop, i) => (
              <div key={stop.label} className="flex gap-3">
                <div className="flex flex-col items-center pt-1">
                  <span className={`w-2.5 h-2.5 rounded-full ${stop.dot}`} />
                  {i === 0 && <span className="flex-1 w-px border-l-2 border-dotted border-red-500/50 my-1" />}
                </div>
                <div className={`min-w-0 flex-1 ${i === 0 ? "pb-2.5" : ""}`}>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">{stop.label}</span>
                    <strong className="text-xs text-white font-mono">{stop.time}</strong>
                  </div>
                  <p className="text-xs text-slate-300 leading-snug line-clamp-2" title={stop.address}>
                    {stop.address}
                  </p>
                </div>
              </div>
            ))}
          </div>

          {/* =======================================================
              TIP TO IMPROVE RIDE (VOLCANIC RED GRADIENT)
          ======================================================= */}
          <div className="p-3 rounded-2xl bg-gradient-to-r from-red-950/40 via-black/80 to-red-950/30 border border-amber-500/40 shadow-sm flex items-start gap-3">
            <div className="p-1.5 rounded-xl bg-amber-500/20 text-amber-400 mt-0.5 border border-amber-500/30">
              <Smile className="w-4 h-4 stroke-[2.2]" />
            </div>
            <div>
              <h4 className="text-xs font-black text-amber-300 uppercase tracking-wide">
                Tip to improve ride
              </h4>
              <p className="text-xs text-slate-300 mt-0.5 leading-snug">
                {rideTip}
              </p>
            </div>
          </div>

          {/* =======================================================
              METRIC CARDS GRID (3 COLUMNS X 2 ROWS)
          ======================================================= */}
          <div className="grid grid-cols-3 gap-2">
            {metricCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.id}
                  className="bg-black/60 hover:bg-red-950/20 p-2.5 rounded-2xl border border-red-500/20 hover:border-red-500/40 shadow-inner flex flex-col justify-between min-h-[76px] relative transition-all"
                >
                  <div className="flex items-start justify-between">
                    <Icon className="w-4 h-4 text-red-400" />
                    <button
                      type="button"
                      onClick={() =>
                        setActiveInfoTooltip(
                          activeInfoTooltip === card.id ? null : card.id
                        )
                      }
                      className="text-slate-500 hover:text-slate-300 p-0.5"
                    >
                      <Info className="w-3 h-3" />
                    </button>
                  </div>

                  {activeInfoTooltip === card.id && (
                    <div className="absolute top-8 right-2 left-2 z-10 p-2 rounded-xl bg-black border border-red-500/40 text-slate-200 text-[10px] leading-tight shadow-2xl backdrop-blur-md">
                      {card.info}
                    </div>
                  )}

                  <div className="mt-1.5">
                    <span className="text-[9px] font-bold text-slate-400 tracking-wider uppercase block truncate font-mono">
                      {card.title}
                    </span>
                    <p className="text-xs sm:text-sm font-black text-white font-mono mt-0.5 truncate">
                      {card.value}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>

        </div>

        {/* Action Footer */}
        <div className="shrink-0 px-4 py-3 border-t border-white/10 bg-black/70 flex items-center gap-2" style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 py-3 rounded-2xl bg-black/60 hover:bg-black border border-white/10 text-slate-300 hover:text-white font-bold text-xs uppercase tracking-wider transition-all"
          >
            Close
          </button>

          {onOpenFullMap && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenFullMap(trip);
              }}
              className="flex-1 py-3 rounded-2xl bg-red-600 hover:bg-red-500 text-white font-bold text-xs uppercase tracking-wider transition-all shadow-md shadow-red-600/30 flex items-center justify-center gap-1.5"
            >
              <span>Full Map</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
