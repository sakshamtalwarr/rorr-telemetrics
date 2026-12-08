/**
 * Location utilities for Oben Rorr Telemetrics.
 *
 * Place names come from real reverse geocoding (Google, via the backend's
 * /api/vehicle/geocode). Results are cached in memory and localStorage.
 * getAreaName() is synchronous: it returns the cached name, or
 * "Locating…" while a lookup runs; components re-render when names
 * arrive via usePlaceNames().
 */

import { useEffect, useState } from "react";
import { vehicleApi } from "../services/vehicleApi";

const CACHE_KEY = "oben_place_names_v1";
const CACHE_MAX = 2000;
const LOOKUP_CONCURRENCY = 2;
const PLACES_EVENT = "oben-places-updated";
export const LOCATING_LABEL = "Locating…";

const placeCache = new Map();
try {
  const saved = JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  for (const [k, v] of Object.entries(saved)) placeCache.set(k, v);
} catch {
  // ignore
}

const pending = new Set();
const queue = [];
let active = 0;
let persistTimer = null;
let notifyTimer = null;

function normalize(lat, lng) {
  let nLat = Number(lat);
  let nLng = Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng) || (nLat === 0 && nLng === 0)) {
    return null;
  }
  // Auto-correct inverted [lng, lat] GeoJSON coordinates for India
  if (nLat > 60 && nLng < 40) {
    const t = nLat;
    nLat = nLng;
    nLng = t;
  }
  return { lat: nLat, lng: nLng, key: `${nLat.toFixed(4)},${nLng.toFixed(4)}` };
}

function persist() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    try {
      const entries = Array.from(placeCache.entries()).slice(-CACHE_MAX);
      localStorage.setItem(CACHE_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch {
      // ignore
    }
  }, 500);
}

function notifyUpdated() {
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => window.dispatchEvent(new Event(PLACES_EVENT)), 100);
}

function pump() {
  while (active < LOOKUP_CONCURRENCY && queue.length > 0) {
    const { lat, lng, key } = queue.shift();
    active += 1;
    vehicleApi
      .geocode(lat, lng)
      .then((place) => {
        if (place && (place.area || place.street || place.city)) {
          const parts = String(place.street || "").split(",").map((x) => x.trim()).filter(Boolean);
          placeCache.set(key, {
            city: place.city || null,
            area: place.area || parts[parts.length - 1] || place.city,
            address: [place.street, place.city].filter(Boolean).join(", ") || place.formattedAddress,
          });
          persist();
          notifyUpdated();
        }
      })
      .catch(() => {
        // leave uncached; a later render may retry
      })
      .finally(() => {
        pending.delete(key);
        active -= 1;
        pump();
      });
  }
}

function lookup(lat, lng) {
  const n = normalize(lat, lng);
  if (!n) return undefined;
  const cached = placeCache.get(n.key);
  if (cached) return cached;
  if (!pending.has(n.key)) {
    pending.add(n.key);
    queue.push(n);
    pump();
  }
  return null;
}

/**
 * React hook: re-render the component when new place names arrive.
 */
export function usePlaceNames() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const onUpdate = () => setVersion((v) => v + 1);
    window.addEventListener(PLACES_EVENT, onUpdate);
    return () => window.removeEventListener(PLACES_EVENT, onUpdate);
  }, []);
  return version;
}

/**
 * Short area name for coordinates (e.g. "Rustam Bagh Layout").
 * Returns null for invalid coordinates, "Locating…" while loading.
 */
export function getAreaName(lat, lng) {
  const place = lookup(lat, lng);
  if (place === undefined) return null;
  return place?.area || LOCATING_LABEL;
}

/**
 * City for coordinates (e.g. "Bengaluru"), or null while loading.
 */
export function getCityName(lat, lng) {
  const place = lookup(lat, lng);
  return place?.city || null;
}

/**
 * Street-level address for coordinates (e.g. "Rustam Bagh Layout, Bengaluru").
 */
export function getPlaceAddress(lat, lng) {
  const place = lookup(lat, lng);
  if (place === undefined) return null;
  return place?.address || LOCATING_LABEL;
}

export function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

// Backward-compatible alias
export const getBangaloreAreaName = getAreaName;

/**
 * Generates an authentic trip title from trip coordinates & distance
 */
export function getTripRouteTitle(trip) {
  if (!trip) return "Ride Session";

  // If a clean custom title exists and doesn't mention fake defaults
  if (trip.title && !trip.title.includes("Kumara Park") && !trip.title.includes("Bengaluru")) {
    return trip.title;
  }

  let sLat = Number(trip.startLatitude ?? trip.startLocation?.coordinates?.[1] ?? trip.points?.[0]?.lat);
  let sLng = Number(trip.startLongitude ?? trip.startLocation?.coordinates?.[0] ?? trip.points?.[0]?.lng);
  let eLat = Number(trip.endLatitude ?? trip.endLocation?.coordinates?.[1] ?? trip.points?.[trip.points?.length - 1]?.lat);
  let eLng = Number(trip.endLongitude ?? trip.endLocation?.coordinates?.[0] ?? trip.points?.[trip.points?.length - 1]?.lng);

  // Invert check
  if (sLat > 60 && sLng < 40) { const t = sLat; sLat = sLng; sLng = t; }
  if (eLat > 60 && eLng < 40) { const t = eLat; eLat = eLng; eLng = t; }

  const startArea = getAreaName(sLat, sLng);
  const endArea = getAreaName(eLat, eLng);

  const rawDist = trip.tripDistance ?? trip.distanceKm ?? trip.distance ?? 0;
  const distanceKm = Number(rawDist) > 0 ? Number(rawDist).toFixed(1) : null;

  // While names are still loading, show a neutral title.
  if (startArea === LOCATING_LABEL || endArea === LOCATING_LABEL) {
    return distanceKm ? `Ride • ${distanceKm} km` : "Ride Session";
  }

  if (startArea && endArea) {
    if (startArea === endArea) {
      return distanceKm ? `${startArea} Ride (${distanceKm} km)` : `${startArea} Ride`;
    }
    return `${startArea} ➔ ${endArea}`;
  }

  if (startArea) {
    return distanceKm ? `${startArea} • ${distanceKm} km` : `${startArea} Ride`;
  }

  if (endArea) {
    return distanceKm ? `Ride to ${endArea} • ${distanceKm} km` : `Ride to ${endArea}`;
  }

  if (distanceKm) {
    return `Ride Session • ${distanceKm} km`;
  }

  return "Ride Session";
}
