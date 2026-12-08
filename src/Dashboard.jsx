import {
  useEffect,
  useState,
  useCallback,
  useMemo,
} from "react";

import {
  Battery,
  Gauge,
  Navigation,
  Zap,
  MapPin,
  Activity,
  ArrowUpRight,
  ShieldCheck,
  Bike,
  User,
  TrendingUp,
  Bell,
} from "lucide-react";

import Header from "./components/dashboard/Header";
import Dock from "./components/dashboard/Dock";
import MetricCard from "./components/dashboard/MetricCard";
import VehicleActivity from "./components/dashboard/VehicleActivity";
import LiveTelemetry from "./components/dashboard/LiveTelemetry";
import GeofenceController from "./components/dashboard/GeofenceController";
import LiveMap from "./components/dashboard/LiveMap";
import SignalTrace from "./components/dashboard/SignalTrace";
import SubsystemArray from "./components/dashboard/SubsystemArray";
import FaultPanel from "./components/dashboard/FaultPanel";
import RidingTrends from "./components/dashboard/RidingTrends";
import TripLogs from "./components/dashboard/TripLogs";
import TripHistory from "./components/dashboard/TripHistory";
import AllRidesMap from "./components/dashboard/AllRidesMap";
import { getPlaceAddress, usePlaceNames } from "./utils/locationUtils";
import TripDetailsModal from "./components/dashboard/TripDetailsModal";
import Alerts from "./components/dashboard/Alerts";
import Profile from "./pages/Profile";
import AntBmsMonitor from "./components/dashboard/AntBmsMonitor";
import GlassCard from "./components/common/GlassCard";
import RedDustBackground from "./components/common/RedDustBackground";
import useVehicleTelemetry from "./hooks/useVehicleTelemetry";
import { vehicleApi } from "./services/vehicleApi";
import { tripTracker } from "./services/tripTrackerService";
import {
  parseObenDate,
  formatISTTime,
  formatISTDate,
  formatDuration,
} from "./utils/dateUtils";

// =====================================================
// INITIAL GEOFENCE
// =====================================================

const INITIAL_GEOFENCE = {
  geofenceId: null,
  name: "My Geofence",
  lat: null,
  lng: null,
  radius: 500,
  enabled: false,
  notify: {
    entry: true,
    exit: true,
  },
};

// =====================================================
// ROUTE MAPPING
// =====================================================

const VALID_PAGES = ["overview", "rides", "map", "alerts", "bms", "telemetry", "profile"];

function getPageFromHash() {
  try {
    const rawHash = window.location.hash.replace(/^#\/?/, "").toLowerCase().trim();
    if (!rawHash) return "overview";

    if (rawHash === "home" || rawHash === "dashboard") return "overview";
    if (rawHash === "systems" || rawHash === "diagnostic") return "telemetry";
    if (rawHash === "bms" || rawHash === "battery" || rawHash === "cells" || rawHash === "ant") return "bms";
    if (rawHash === "geofence" || rawHash === "navigation") return "map";
    if (rawHash === "trips" || rawHash === "trends" || rawHash === "history") return "rides";
    if (rawHash === "safety" || rawHash === "sos" || rawHash === "notifications" || rawHash === "alerts") return "alerts";
    if (rawHash === "account" || rawHash === "bike" || rawHash === "vehicle") return "profile";

    if (VALID_PAGES.includes(rawHash)) {
      return rawHash;
    }
  } catch (err) {
    console.warn("Unable to parse hash:", err);
  }
  return "overview";
}

// =====================================================
// DASHBOARD COMPONENT (DUALTONE RED & BLACK CLAY)
// =====================================================

// "3 min ago" / "2 h ago" / "4 d ago" for the last telemetry packet.
function formatTimeAgo(ms) {
  const t = Number(ms);
  if (!t) return "—";
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "JUST NOW";
  if (mins < 60) return `${mins} MIN AGO`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} H AGO`;
  return `${Math.round(hours / 24)} D AGO`;
}

export default function Dashboard({ profile, onLogout }) {
  const { liveData, connectionStatus } = useVehicleTelemetry();
  usePlaceNames(); // re-render when place names load

  const [alerts, setAlerts] = useState([]);
  const [trips, setTrips] = useState(() => {
    try {
      const cached = localStorage.getItem("oben_trips_cache");
      return cached ? JSON.parse(cached) : [];
    } catch {
      return [];
    }
  });
  const [recordedTrips, setRecordedTrips] = useState(() => tripTracker.getInitialTrips());
  const [selectedTrip, setSelectedTrip] = useState(null);
  const [activeTrip, setActiveTrip] = useState(null);
  const [previewTripFromOverview, setPreviewTripFromOverview] = useState(null);

  // Default to dark Red & Black theme for Red Oben Rorr Electric
  const [theme, setTheme] = useState("dark");

  const [geofence, setGeofence] = useState(INITIAL_GEOFENCE);
  const [geofenceSaving, setGeofenceSaving] = useState(false);
  const [geofenceLoading, setGeofenceLoading] = useState(false);

  const [activePage, setActivePage] = useState(() => getPageFromHash());

  const navigateTo = useCallback((page) => {
    if (!VALID_PAGES.includes(page)) return;
    setActivePage(page);
    if (window.location.hash !== `#/${page}`) {
      window.location.hash = `#/${page}`;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const handleSelectTrip = useCallback((trip) => {
    setSelectedTrip(trip);
    navigateTo("map");
  }, [navigateTo]);

  // Load recorded trips and subscribe to live trip logger events
  useEffect(() => {
    let isMounted = true;

    async function loadTrips() {
      const stored = await tripTracker.getAllRecordedTrips();
      if (isMounted) {
        setRecordedTrips(stored);
        if (tripTracker.activeTrip) {
          setActiveTrip({ ...tripTracker.activeTrip });
        }
      }
    }

    loadTrips();

    const unsub = tripTracker.subscribe((event, data) => {
      if (event === "TRIP_STARTED" || event === "POINT_RECORDED") {
        setActiveTrip({ ...data });
      } else if (event === "TRIP_COMPLETED") {
        setActiveTrip(null);
        tripTracker.getAllRecordedTrips().then(setRecordedTrips);
      }
    });

    return () => {
      isMounted = false;
      unsub();
    };
  }, []);

  // Ingest live telemetry frames into tripTracker to automatically record rides
  useEffect(() => {
    if (liveData) {
      tripTracker.processTelemetry(liveData);
    }
  }, [liveData]);

  // Helper to extract an array of trips from whatever shape the backend or Oben returns
  const extractTripsList = useCallback((res) => {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res.data)) return res.data;
    if (Array.isArray(res.data?.data)) return res.data.data;
    if (Array.isArray(res.data?.trips)) return res.data.trips;
    if (Array.isArray(res.trips)) return res.trips;
    if (Array.isArray(res.result)) return res.result;
    return [];
  }, []);

  const [tripFilter, setTripFilter] = useState(() => {
    const todayStr = new Date().toISOString().split("T")[0];
    return {
      preset: "all",
      from: "2024-01-01",
      to: todayStr,
      label: "All Recorded Rides",
    };
  });

  // Merge recorded local trips with cloud trips from Oben Argus API with accurate IST sorting & filtering
  const allDisplayTrips = useMemo(() => {
    const combined = [...recordedTrips];
    if (Array.isArray(trips)) {
      trips.forEach((ct) => {
        const id = ct.tripId || ct.id || ct._id;
        // Exclude any legacy mock or test seeds
        if (
          id &&
          !String(id).startsWith("delhi_trip_") &&
          !String(id).startsWith("oben_trip_") &&
          !String(id).startsWith("mock_")
        ) {
          if (!combined.some((rt) => (rt.tripId || rt.id || rt._id) === id)) {
            combined.push(ct);
          }
        }
      });
    }

    // Sort newest first
    combined.sort((a, b) => {
      const tA = parseObenDate(a.tripStartTime || a.startTime || a.timestamp || a.createdAt).getTime();
      const tB = parseObenDate(b.tripStartTime || b.startTime || b.timestamp || b.createdAt).getTime();
      return tB - tA;
    });

    // Filter by tripFilter with IST day boundaries (unless preset is "all")
    if (tripFilter?.preset && tripFilter.preset !== "all" && tripFilter?.from && tripFilter?.to) {
      const fromTime = new Date(`${tripFilter.from}T00:00:00+05:30`).getTime();
      const toTime = new Date(`${tripFilter.to}T23:59:59.999+05:30`).getTime();

      return combined.filter((t) => {
        const rawTime = t.tripStartTime || t.startTime || t.timestamp || t.createdAt;
        if (!rawTime) return true;
        const d = parseObenDate(rawTime);
        const tTime = d.getTime();
        if (Number.isNaN(tTime)) return true;
        return tTime >= fromTime && tTime <= toTime;
      });
    }

    return combined;
  }, [recordedTrips, trips, tripFilter]);

  useEffect(() => {
    function handleHashChange() {
      const page = getPageFromHash();
      setActivePage(page);
    }

    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("popstate", handleHashChange);

    if (!window.location.hash) {
      window.history.replaceState(null, "", "#/overview");
    }

    return () => {
      window.removeEventListener("hashchange", handleHashChange);
      window.removeEventListener("popstate", handleHashChange);
    };
  }, []);

  const vehicleId =
    profile?.vehicleDetails?.[0]?.vehicleId ||
    profile?.vehicleDetails?.vehicleId ||
    liveData?.vehicleId ||
    null;

  const changeTripFilter = useCallback(async (newFilter) => {
    setTripFilter(newFilter);
    try {
      const response = await vehicleApi.getTrips({
        from: newFilter.from,
        to: newFilter.to,
        pageSize: 100,
      });
      const list = extractTripsList(response);
      if (list.length > 0) {
        setTrips((prev) => {
          const merged = [...prev];
          list.forEach((item) => {
            const id = item.tripId || item.id || item._id;
            if (!merged.some((m) => (m.tripId || m.id || m._id) === id)) {
              merged.push(item);
            }
          });
          try {
            localStorage.setItem("oben_trips_cache", JSON.stringify(merged));
          } catch {}
          return merged;
        });
      }
    } catch (err) {
      console.warn("Trip filter fetch error:", err);
    }
  }, [extractTripsList]);

  useEffect(() => {
    let cancelled = false;

    // 1. Fetch Trips independently & immediately
    const todayStr = new Date().toISOString().split("T")[0];
    vehicleApi
      .getTrips({
        from: "2024-01-01",
        to: todayStr,
        pageSize: 100,
      })
      .then((res) => {
        if (cancelled) return;
        const list = extractTripsList(res);
        if (list.length > 0) {
          setTrips(list);
          try {
            localStorage.setItem("oben_trips_cache", JSON.stringify(list));
          } catch {}
        }
      })
      .catch((err) => {
        console.warn("⚠️ Trips API fetch error:", err);
      });

    // 2. Fetch Alerts independently with its own error boundary
    vehicleApi
      .getAlerts()
      .then((res) => {
        if (cancelled) return;
        const alertData = res?.data?.getAlertLogsByImei?.data;
        if (Array.isArray(alertData)) {
          setAlerts(alertData);
        }
      })
      .catch((err) => {
        console.warn("⚠️ Alerts API fetch error:", err);
      });

    return () => {
      cancelled = true;
    };
  }, [extractTripsList]);

  useEffect(() => {
    let cancelled = false;

    async function loadGeofence() {
      if (!vehicleId) return;

      try {
        setGeofenceLoading(true);
        const response = await vehicleApi.getGeofences(vehicleId);
        if (cancelled) return;

        const fences =
          response?.data?.getGeofences ||
          response?.getGeofences ||
          response?.data ||
          [];

        if (!Array.isArray(fences) || fences.length === 0) return;

        const serverGeofence = fences[0];
        const mappedGeofence = {
          geofenceId: serverGeofence.geofenceId || null,
          name: serverGeofence.name || "My Geofence",
          lat: Number(serverGeofence.latitude),
          lng: Number(serverGeofence.longitude),
          radius: Number(serverGeofence.radius) || 500,
          enabled: true,
          notify: {
            entry: serverGeofence.notify?.entry ?? true,
            exit: serverGeofence.notify?.exit ?? true,
          },
        };

        setGeofence(mappedGeofence);
      } catch (error) {
        if (!cancelled) {
          console.error("❌ Failed to load geofence:", error);
        }
      } finally {
        if (!cancelled) {
          setGeofenceLoading(false);
        }
      }
    }

    loadGeofence();
    return () => {
      cancelled = true;
    };
  }, [vehicleId]);

  function changeGeofence(updatedGeofence) {
    if (!updatedGeofence) return;
    setGeofence((prev) => ({
      ...prev,
      ...updatedGeofence,
      notify: {
        ...prev.notify,
        ...updatedGeofence.notify,
      },
    }));
  }

  function changeGeofenceRadius(radius) {
    const numericRadius = Number(radius);
    if (!Number.isFinite(numericRadius)) return;
    setGeofence((prev) => ({
      ...prev,
      radius: numericRadius,
    }));
  }

  function changeGeofenceLocation(lat, lng) {
    const numericLat = Number(lat);
    const numericLng = Number(lng);
    if (!Number.isFinite(numericLat) || !Number.isFinite(numericLng)) return;

    setGeofence((prev) => ({
      ...prev,
      lat: numericLat,
      lng: numericLng,
    }));
  }

  function useBikeLocationForGeofence() {
    const lat = Number(liveData?.latitude);
    const lng = Number(liveData?.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) {
      console.warn("GPS coordinates unavailable");
      return;
    }

    setGeofence((prev) => ({
      ...prev,
      lat,
      lng,
    }));
  }

  function toggleGeofence() {
    setGeofence((prev) => ({
      ...prev,
      enabled: !prev.enabled,
    }));
  }

  async function saveGeofence() {
    if (!geofence?.geofenceId) return;
    if (!Number.isFinite(Number(geofence.lat)) || !Number.isFinite(Number(geofence.lng))) return;
    if (!Number.isFinite(Number(geofence.radius))) return;

    try {
      setGeofenceSaving(true);
      const response = await vehicleApi.updateGeofence(geofence);
      const updatedFence = response?.data?.updateGeofence || response?.updateGeofence || null;

      if (updatedFence) {
        setGeofence((prev) => ({
          ...prev,
          name: updatedFence.name || prev.name,
          lat: Number(updatedFence.latitude) || prev.lat,
          lng: Number(updatedFence.longitude) || prev.lng,
          radius: Number(updatedFence.radius) || prev.radius,
        }));
      }
    } catch (error) {
      console.error("❌ Geofence update failed:", error);
    } finally {
      setGeofenceSaving(false);
    }
  }

  return (
    <div
      className={`
        min-h-screen w-full
        font-sans
        transition-colors duration-500
        ${theme === "dark" ? "clay-red-black-theme" : "clay-red-light-theme"}
        px-3 sm:px-6
        pt-2 sm:pt-4
        pb-28 md:pb-12
        overflow-x-hidden
        relative
      `}
      style={{
        paddingTop: "calc(0.5rem + env(safe-area-inset-top, 0px))",
      }}
    >
      {/* Animated Volcanic Red Gradient Mesh with Pixel Dust */}
      <RedDustBackground />

      {/* Volcanic Red & Black ambient lighting */}
      <div className="clay-red-ambient pointer-events-none" />

      {/* Floating Header */}
      <Header
        vehicle={{
          VIN: liveData?.VIN || liveData?.vin || null,
        }}
        connectionStatus={connectionStatus}
        profile={profile}
        activePage={activePage}
        onNavigate={navigateTo}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        onProfileClick={() => navigateTo("profile")}
        onLogout={onLogout}
      />

      {/* Page Title & Breadcrumb Indicator */}
      <div className="max-w-[1400px] mx-auto mt-4 mb-2 flex items-center justify-between px-1">
        <div className="flex items-center gap-2.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 shadow-[0_0_10px_rgba(239,68,68,0.8)]" />
          <h2 className="text-lg sm:text-2xl font-black tracking-tight text-white capitalize">
            {activePage === "map"
              ? "Live Tracking & Geofence"
              : activePage === "rides"
              ? "Riding Trends & Analytics"
              : activePage === "alerts"
              ? "Oben Active Safety & SOS"
              : activePage === "profile"
              ? "Rider & Bike Profile"
              : activePage === "telemetry"
              ? "Live Telemetry & Diagnostics"
              : activePage === "bms"
              ? "ANT BMS Bluetooth Interface"
              : "Oben Rorr Cockpit"}
          </h2>
        </div>

        <div className="text-[11px] font-mono font-bold text-red-400 hidden sm:flex items-center gap-2">
          <span className="px-2 py-0.5 rounded-lg bg-red-950/50 border border-red-500/30">
            #/{activePage}
          </span>
        </div>
      </div>

      {/* Main Content Area */}
      <main className="max-w-[1400px] mx-auto relative z-10 mt-3">
        {/* =========================================================
            PAGE 1: OVERVIEW (Clean, Punchy, No Endless Scroll!)
        ========================================================= */}
        {activePage === "overview" && (
          <div className="space-y-4 sm:space-y-6 fade-in-scale">
            {/* Homescreen Hero Brand Banner with Login Logo */}
            <div className="clay-card p-4 sm:p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 bg-gradient-to-r from-[#12141C] via-[#1A0C10] to-[#12141C] border border-red-500/25">
              <div className="flex items-center gap-3.5">
                <div className="p-2 sm:p-2.5 rounded-2xl bg-black/60 border border-red-500/30 shadow-inner flex items-center justify-center">
                  <img
                    src="/rorr-logo.png"
                    alt="RORR Logo"
                    className="h-7 sm:h-9 w-auto object-contain drop-shadow-[0_0_12px_rgba(220,38,38,0.7)]"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-base sm:text-lg font-black tracking-tight text-white">
                      OBEN RORR
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-red-600/30 border border-red-500/40 text-[9px] font-bold text-red-300 uppercase">
                      Volcanic Red
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">
                    High-Performance Electric Telematics Cockpit
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-black/40 border border-red-500/20 text-xs font-mono text-slate-300">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  <span>HAVOC READY</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTo("profile")}
                  className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1 active:scale-95"
                >
                  <span>My Bike</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Top Metric Cards - Dualtone Red & Black */}
            <section
              className="
                grid
                grid-cols-2
                sm:grid-cols-2
                md:grid-cols-3
                lg:grid-cols-5
                gap-3 sm:gap-4
              "
            >
              <MetricCard
                title="Velocity"
                value={liveData?.speed ?? 0}
                unit="km/h"
                icon={Gauge}
                iconClass="text-white"
                variant="red" // Hero Volcanic Red Clay Card
              />

              <MetricCard
                title="Battery SoC"
                value={liveData?.soc ?? 0}
                unit="%"
                icon={Battery}
                iconClass={liveData?.soc < 20 ? "text-red-500" : "text-emerald-400"}
                variant="default" // Carbon Black Clay Card
              />

              <MetricCard
                title="Est. Range"
                value={liveData?.range ?? 0}
                unit="km"
                icon={Navigation}
                iconClass="text-red-400"
                variant="default"
              />

              <MetricCard
                title="Pack Voltage"
                value={liveData?.packVoltage ?? 0}
                unit="V"
                icon={Zap}
                iconClass="text-red-400"
                variant="wine" // Deep Dark Red Wine Clay Card
              />

              {/* Oben's cloud never reports motor temperature (always 0),
                  so show the odometer instead. */}
              <MetricCard
                title="Odometer"
                value={Number(liveData?.odometer ?? 0).toLocaleString("en-IN")}
                unit="km"
                icon={Gauge}
                iconClass="text-slate-300"
                variant="default"
                className="col-span-2 sm:col-span-1 md:col-span-1"
              />
            </section>

            {/* Overview Cockpit Hub */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
              {/* Quick Map Preview & Shortcut */}
              <div className="lg:col-span-7">
                <GlassCard variant="default" className="p-5 sm:p-6 flex flex-col justify-between h-full">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-2xl bg-red-500/20 text-red-400 border border-red-500/30">
                        <MapPin className="w-5 h-5" />
                      </div>
                      <div>
                        <h3 className="font-bold text-white text-sm sm:text-base">
                          Live GPS Tracking
                        </h3>
                        <p className="text-xs text-slate-400">
                          Real-time bike telemetry & location guard
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => navigateTo("map")}
                      className="
                        clay-button
                        px-3.5 py-1.5 rounded-2xl
                        bg-red-600 hover:bg-red-500
                        text-white text-xs font-bold
                        flex items-center gap-1.5
                        shadow-[0_4px_12px_rgba(220,38,38,0.4)]
                      "
                    >
                      <span>Full Map</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Compact Map Preview Banner */}
                  <div className="relative rounded-2xl overflow-hidden border border-red-500/20 bg-[#0B0C11] h-48 sm:h-56 mb-4">
                    <div className="absolute inset-0 bg-gradient-to-br from-red-950/30 via-black to-black/80 flex flex-col items-center justify-center p-4 text-center">
                      <div className="p-3.5 rounded-full bg-red-600 shadow-[0_0_20px_rgba(220,38,38,0.7)] text-white mb-2 animate-pulse">
                        <MapPin className="w-6 h-6" />
                      </div>
                      <p className="text-sm font-bold text-slate-100">
                        {liveData?.latitude && liveData?.longitude
                          ? getPlaceAddress(liveData.latitude, liveData.longitude)
                          : "Acquiring GPS Signal..."}
                      </p>
                      {liveData?.latitude && liveData?.longitude && (
                        <p className="text-[10px] font-mono text-slate-500 mt-0.5">
                          {Number(liveData.latitude).toFixed(5)}, {Number(liveData.longitude).toFixed(5)}
                        </p>
                      )}
                      <span className="text-[11px] text-red-300 font-medium mt-1">
                        Geofence: {geofence?.enabled ? `Active (${geofence.radius}m)` : "Disabled"}
                      </span>
                    </div>

                    <div className="absolute bottom-3 left-3 right-3 flex justify-between items-center">
                      <span className="px-2.5 py-1 rounded-xl bg-black/80 backdrop-blur-md text-[10px] font-bold text-slate-200 border border-white/10">
                        Odometer: {liveData?.odometer ?? 0} km
                      </span>
                      <span className="px-2.5 py-1 rounded-xl bg-black/80 backdrop-blur-md text-[10px] font-bold text-red-400 border border-red-500/30">
                        Ignition: {liveData?.ignition ? "ON" : "OFF"}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400 px-1">
                    <span>Last packet: {liveData?.packetCreatedAt ? new Date(liveData.packetCreatedAt).toLocaleTimeString() : "Live"}</span>
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => navigateTo("rides")}
                        className="text-red-400 font-bold hover:underline"
                      >
                        Trip Logs →
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateTo("map")}
                        className="text-slate-400 hover:text-white font-medium hover:underline"
                      >
                        Map & Fence →
                      </button>
                    </div>
                  </div>
                </GlassCard>
              </div>

              {/* Subsystems & Profile Summary */}
              <div className="lg:col-span-5 flex flex-col gap-4">
                <GlassCard variant="wine" className="p-5 sm:p-6 flex-1">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <div className="p-2 rounded-2xl bg-red-500/20 text-red-400">
                        <ShieldCheck className="w-4 h-4" />
                      </div>
                      <h4 className="font-bold text-white text-sm">
                        Vehicle Core Status
                      </h4>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo("telemetry")}
                      className="text-xs font-bold text-red-400 hover:underline"
                    >
                      Diagnostics →
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-3 rounded-2xl bg-black/40 border border-white/5 flex items-center justify-between">
                      <span className="text-slate-400 font-medium">Ignition</span>
                      <span className={`font-bold px-2 py-0.5 rounded-lg text-[10px] ${liveData?.ignition ? "bg-emerald-950/60 text-emerald-400 border border-emerald-500/30" : "bg-black/40 text-slate-500"}`}>
                        {liveData?.ignition ? "ON" : "OFF"}
                      </span>
                    </div>

                    {/* Oben's cloud doesn't report charger, side stand or
                        kill switch (always false), so show real data only. */}
                    <div className="p-3 rounded-2xl bg-black/40 border border-white/5 flex items-center justify-between">
                      <span className="text-slate-400 font-medium">Status</span>
                      <span className={`font-bold px-2 py-0.5 rounded-lg text-[10px] ${Number(liveData?.speed) > 0 ? "bg-red-950/60 text-red-400 border border-red-500/30" : "bg-black/40 text-slate-300"}`}>
                        {Number(liveData?.speed) > 0 ? "RIDING" : "PARKED"}
                      </span>
                    </div>

                    <div className="p-3 rounded-2xl bg-black/40 border border-white/5 flex items-center justify-between">
                      <span className="text-slate-400 font-medium">Cloud Link</span>
                      <span className={`font-bold px-2 py-0.5 rounded-lg text-[10px] ${connectionStatus === "Telemetry Active" ? "bg-emerald-950/60 text-emerald-400 border border-emerald-500/30" : "bg-black/40 text-slate-500"}`}>
                        {connectionStatus === "Telemetry Active" ? "LIVE" : "OFFLINE"}
                      </span>
                    </div>

                    <div className="p-3 rounded-2xl bg-black/40 border border-white/5 flex items-center justify-between">
                      <span className="text-slate-400 font-medium">Last Update</span>
                      <span className="font-bold px-2 py-0.5 rounded-lg text-[10px] bg-black/40 text-slate-300">
                        {formatTimeAgo(liveData?.packetCreatedAt)}
                      </span>
                    </div>
                  </div>
                </GlassCard>

                {/* Latest Ride Highlight Card */}
                {allDisplayTrips.length > 0 && (
                  <GlassCard variant="default" className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <div className="flex items-center gap-2">
                        <div className="p-1.5 rounded-xl bg-red-600 text-white shadow-sm">
                          <TrendingUp className="w-3.5 h-3.5" />
                        </div>
                        <div>
                          <h4 className="font-bold text-white text-xs sm:text-sm">
                            Latest Ride Highlight
                          </h4>
                          <p className="text-[10px] text-slate-400 font-mono">
                            {formatISTDate(allDisplayTrips[0]?.tripStartTime || allDisplayTrips[0]?.startTime || allDisplayTrips[0]?.timestamp)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewTripFromOverview(allDisplayTrips[0])}
                        className="px-2.5 py-1 rounded-xl bg-red-600/30 hover:bg-red-600 text-red-300 hover:text-white text-[10px] font-bold border border-red-500/40 transition-colors"
                      >
                        Trip Breakdown →
                      </button>
                    </div>

                    <div className="p-3 rounded-2xl bg-black/50 border border-white/5 flex items-center justify-between">
                      <div>
                        <p className="text-base font-black text-red-400 font-mono">
                          {allDisplayTrips[0]?.tripDistance ?? allDisplayTrips[0]?.distanceKm ?? 0} km
                        </p>
                        <p className="text-[10px] text-slate-400 font-mono">
                          {formatDuration(allDisplayTrips[0]?.sessionDurationMinutes ?? allDisplayTrips[0]?.durationMinutes ?? 0)} • {formatISTTime(allDisplayTrips[0]?.tripStartTime || allDisplayTrips[0]?.startTime)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-xs font-bold text-emerald-400 font-mono">
                          ₹{allDisplayTrips[0]?.netSavings ?? (Number(allDisplayTrips[0]?.tripDistance || 0) * 2.28).toFixed(1)} saved
                        </p>
                        <p className="text-[10px] text-amber-400 font-mono">
                          Top: {allDisplayTrips[0]?.maxSpeed ?? allDisplayTrips[0]?.topSpeed ?? 0} km/h
                        </p>
                      </div>
                    </div>
                  </GlassCard>
                )}

                {/* Active Safety Guard Quick Status Card */}
                <GlassCard variant="default" className="p-4 sm:p-5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-red-600/20 text-red-400 border border-red-500/30">
                        <Bell className="w-4 h-4 text-red-400" />
                      </div>
                      <div>
                        <h4 className="font-bold text-white text-xs sm:text-sm">
                          Oben Safety Shield Active
                        </h4>
                        <p className="text-[10px] text-slate-400">
                          Fall / Crash SOS Armed • Anti-Theft Guard ON
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTo("alerts")}
                      className="px-2.5 py-1 rounded-xl bg-red-600/20 hover:bg-red-600 text-red-300 hover:text-white font-bold text-[10px] border border-red-500/40 transition-colors"
                    >
                      Safety Hub →
                    </button>
                  </div>
                </GlassCard>
              </div>
            </div>
          </div>
        )}

        {/* =========================================================
            PAGE: SAFETY & ALERTS (Oben Active Safety Engine)
        ========================================================= */}
        {activePage === "alerts" && (
          <div className="space-y-6 fade-in-scale">
            <Alerts alerts={alerts} onNavigate={navigateTo} />
          </div>
        )}

        {/* =========================================================
            PAGE 2: TELEMETRY & DIAGNOSTICS
        ========================================================= */}
        {activePage === "telemetry" && (
          <div className="space-y-6 fade-in-scale">
            {/* Quick Link Banner to Dedicated BMS Tab */}
            <div className="clay-card p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 bg-gradient-to-r from-red-950/40 via-black/60 to-red-950/30 border border-red-500/30">
              <div className="flex items-center gap-3">
                <div className="p-2 rounded-xl bg-red-600/20 text-red-400 border border-red-500/30">
                  <Zap className="w-5 h-5 text-red-400" />
                </div>
                <div>
                  <h4 className="font-bold text-white text-sm">
                    ANT Smart BMS (Bluetooth)
                  </h4>
                  <p className="text-xs text-slate-400">
                    Live 20S cell voltages, balancing, and MOS temp are located in the dedicated BMS tab.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigateTo("bms")}
                className="px-3.5 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-bold transition-all shadow-md active:scale-95 shrink-0"
              >
                Open ANT BMS Tab →
              </button>
            </div>

            <LiveTelemetry
              liveData={liveData}
              connectionStatus={connectionStatus}
            />

            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              <SubsystemArray liveData={liveData} />
              <FaultPanel liveData={liveData} />
            </div>

            <SignalTrace history={liveData?.history || []} />
          </div>
        )}

        {/* =========================================================
            PAGE 3: DEDICATED ANT BMS SMART BATTERY INTERFACE
        ========================================================= */}
        {activePage === "bms" && (
          <div className="space-y-6 fade-in-scale">
            <AntBmsMonitor />
          </div>
        )}

        {/* =========================================================
            PAGE 3: LIVE MAP & GEOFENCE (No API key needed!)
        ========================================================= */}
        {activePage === "map" && (
          <div className="space-y-6 fade-in-scale">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Full Interactive Map with Route-Wise Trip Tracker */}
              <div className="lg:col-span-8 min-w-0">
                <LiveMap
                  onGeofenceMove={changeGeofenceLocation}
                  onUseBikeLocation={useBikeLocationForGeofence}
                  latitude={liveData?.latitude}
                  longitude={liveData?.longitude}
                  address={null}
                  geofence={geofence}
                  speed={liveData?.speed}
                  batteryVoltage={liveData?.packVoltage}
                  SOC={liveData?.soc}
                  ignitionStatus={liveData?.ignitionStatus}
                  odometer={liveData?.odometer}
                  packetCreatedAt={liveData?.packetCreatedAt}
                  history={liveData?.history || []}
                  trips={allDisplayTrips}
                  selectedTrip={selectedTrip}
                  onSelectTrip={setSelectedTrip}
                  activeTrip={activeTrip}
                />
              </div>

              {/* Geofence Controller Sidebar */}
              <div className="lg:col-span-4 min-w-0">
                <GeofenceController
                  geofence={geofence}
                  onChange={(val) => {
                    if (typeof val === "number") changeGeofenceRadius(val);
                    else changeGeofence(val);
                  }}
                  onToggle={toggleGeofence}
                  onSave={saveGeofence}
                  onUseBikeLocation={useBikeLocationForGeofence}
                  saving={geofenceSaving || geofenceLoading}
                />
              </div>
            </div>
          </div>
        )}

        {/* =========================================================
            PAGE 4: RIDES & ANALYTICS
        ========================================================= */}
        {activePage === "rides" && (
          <div className="space-y-6 fade-in-scale">
            <TripHistory
              liveData={liveData}
              trips={allDisplayTrips}
              onSelectTrip={handleSelectTrip}
              tripFilter={tripFilter}
              onFilterChange={changeTripFilter}
            />

            <AllRidesMap />

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <RidingTrends />
              <TripLogs
                trips={allDisplayTrips}
                onSelectTrip={handleSelectTrip}
                tripFilter={tripFilter}
                onFilterChange={changeTripFilter}
                liveData={liveData}
              />
            </div>

            <VehicleActivity />
          </div>
        )}

        {/* =========================================================
            PAGE 5: DEDICATED PROFILE & BIKE SHOWCASE
        ========================================================= */}
        {activePage === "profile" && (
          <Profile
            profile={profile}
            liveData={liveData}
            onLogout={onLogout}
            onNavigate={navigateTo}
          />
        )}
      </main>

      {/* Floating Bottom Dock (Mobile & Handheld Navigation) */}
      <Dock activePage={activePage} onNavigate={navigateTo} />

      {/* Latest Ride Modal Preview from Overview */}
      {previewTripFromOverview && (
        <TripDetailsModal
          trip={previewTripFromOverview}
          onClose={() => setPreviewTripFromOverview(null)}
          liveData={liveData}
          onOpenFullMap={handleSelectTrip}
        />
      )}
    </div>
  );
}