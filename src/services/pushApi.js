import { getAuthHeaders, handleUnauthorized } from "./authApi";

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

export function isPushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function getNotificationPermission() {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export async function getCurrentPushSubscription() {
  if (!isPushSupported()) return null;
  const registration = await navigator.serviceWorker.ready;
  return registration.pushManager.getSubscription();
}

export async function subscribeToPush(preferences = {}) {
  if (!isPushSupported()) {
    throw new Error("Push notifications are not supported in this browser. On iPhone, install this app to Home Screen first.");
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    throw new Error("Notification permission was denied.");
  }

  const keyRes = await fetch(`${API_BASE}/api/push/vapid-public-key`);
  const keyData = await keyRes.json();
  if (!keyRes.ok || !keyData?.publicKey) {
    throw new Error(keyData?.error || "Could not load VAPID public key from server.");
  }

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(keyData.publicKey),
    });
  }

  const subRes = await fetch(`${API_BASE}/api/push/subscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      subscription: subscription.toJSON(),
      preferences,
    }),
  });
  if (subRes.status === 401) handleUnauthorized();
  const subData = await subRes.json();
  if (!subRes.ok || !subData?.success) {
    throw new Error(subData?.error || "Failed to register push subscription on server.");
  }

  return { subscription, preferences: subData.preferences };
}

export async function unsubscribeFromPush() {
  const subscription = await getCurrentPushSubscription();
  if (!subscription) return true;

  const endpoint = subscription.endpoint;
  await subscription.unsubscribe();

  await fetch(`${API_BASE}/api/push/unsubscribe`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({ endpoint }),
  });

  return true;
}

export async function updatePushPreferences(preferences) {
  const subscription = await getCurrentPushSubscription();
  if (!subscription) {
    throw new Error("No active push subscription.");
  }

  const res = await fetch(`${API_BASE}/api/push/preferences`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
    body: JSON.stringify({
      endpoint: subscription.endpoint,
      ...preferences,
    }),
  });
  if (res.status === 401) handleUnauthorized();
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Failed to update notification preferences.");
  }
  return data.preferences;
}

export async function sendTestPushNotification() {
  const res = await fetch(`${API_BASE}/api/push/test`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
  });
  if (res.status === 401) handleUnauthorized();
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Failed to send test notification.");
  }
  return data;
}

export async function sendWeeklyReportNotification() {
  const res = await fetch(`${API_BASE}/api/push/weekly-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
  });
  if (res.status === 401) handleUnauthorized();
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Failed to send weekly report notification.");
  }
  return data;
}

export async function sendMonthlyReportNotification() {
  const res = await fetch(`${API_BASE}/api/push/monthly-report`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...getAuthHeaders() },
  });
  if (res.status === 401) handleUnauthorized();
  const data = await res.json();
  if (!res.ok || !data?.success) {
    throw new Error(data?.error || "Failed to send monthly report notification.");
  }
  return data;
}
