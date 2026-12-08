import { useState, useEffect, useRef, useCallback } from "react";
import { BleClient, numbersToDataView } from "@capacitor-community/bluetooth-le";
import { Capacitor } from "@capacitor/core";

import {
  ANT_SERVICE,
  ANT_CHARACTERISTIC,
  STATUS_REQUEST,
  AntFrameAssembler,
  parseAntStatusFrame,
  generateMockAntBmsData,
  getZeroAntBmsData,
} from "../services/antBmsBle";

// The BMS only talks when polled. The official app polls ~1-2 s.
const POLL_MS = 2000;
const NO_DATA_HINT_MS = 7000;

const isNative = Capacitor.isNativePlatform();

let bleInitialized = false;
async function ensureBle() {
  if (bleInitialized) return;
  await BleClient.initialize({ androidNeverForLocation: true });
  bleInitialized = true;
}

export default function useAntBms() {
  // disconnected | connecting | connected | demo | error
  const [status, setStatus] = useState("disconnected");
  const [deviceName, setDeviceName] = useState(null);
  const [bmsData, setBmsData] = useState(() => getZeroAntBmsData());
  const [errorMessage, setErrorMessage] = useState("");
  const [lastUpdate, setLastUpdate] = useState(null);

  const isSupported =
    isNative || (typeof navigator !== "undefined" && !!navigator.bluetooth);

  const deviceIdRef = useRef(null);
  const assemblerRef = useRef(new AntFrameAssembler());
  const pollRef = useRef(null);
  const hintRef = useRef(null);
  const writeModeRef = useRef("withoutResponse");
  const demoRef = useRef(null);
  const gotDataRef = useRef(false);

  const stopTimers = useCallback(() => {
    clearInterval(pollRef.current);
    clearTimeout(hintRef.current);
    pollRef.current = null;
    hintRef.current = null;
  }, []);

  // ---------------------------------------------------
  // Demo loop
  // ---------------------------------------------------
  useEffect(() => {
    if (status !== "demo") return undefined;
    demoRef.current = setInterval(() => setBmsData(generateMockAntBmsData()), 1000);
    return () => clearInterval(demoRef.current);
  }, [status]);

  // ---------------------------------------------------
  // Incoming notifications
  // ---------------------------------------------------
  const onNotify = useCallback((view) => {
    const chunk = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
    for (const frame of assemblerRef.current.push(chunk)) {
      if (frame.func !== 0x11) continue;
      if (!frame.crcOk) {
        console.warn("ANT BMS: status frame CRC mismatch, ignoring");
        continue;
      }
      const parsed = parseAntStatusFrame(frame.bytes);
      if (!parsed) continue;
      gotDataRef.current = true;
      setBmsData(parsed);
      setLastUpdate(Date.now());
      setErrorMessage("");
    }
  }, []);

  // ---------------------------------------------------
  // Polling
  // ---------------------------------------------------
  const sendStatusRequest = useCallback(async () => {
    const id = deviceIdRef.current;
    if (!id) return;
    const payload = numbersToDataView(Array.from(STATUS_REQUEST));
    try {
      if (writeModeRef.current === "withoutResponse") {
        await BleClient.writeWithoutResponse(id, ANT_SERVICE, ANT_CHARACTERISTIC, payload);
      } else {
        await BleClient.write(id, ANT_SERVICE, ANT_CHARACTERISTIC, payload);
      }
    } catch (err) {
      // Some modules only accept one write type — switch and retry next tick.
      writeModeRef.current =
        writeModeRef.current === "withoutResponse" ? "withResponse" : "withoutResponse";
      console.warn("ANT BMS write failed, switching write mode:", err?.message || err);
    }
  }, []);

  const cleanupConnection = useCallback(() => {
    stopTimers();
    deviceIdRef.current = null;
    assemblerRef.current.reset();
  }, [stopTimers]);

  // ---------------------------------------------------
  // Connect
  // ---------------------------------------------------
  const connect = useCallback(
    async (showAllDevices = false) => {
      setErrorMessage("");

      if (!isSupported) {
        setStatus("error");
        setErrorMessage(
          "Bluetooth isn't available in this browser. Use the Android app, or Chrome on Android / desktop."
        );
        return;
      }

      try {
        setStatus("connecting");
        await ensureBle();

        const device = await BleClient.requestDevice(
          showAllDevices
            ? { optionalServices: [ANT_SERVICE] }
            : { namePrefix: "ANT", optionalServices: [ANT_SERVICE] }
        );

        setDeviceName(device.name || "ANT BMS");
        gotDataRef.current = false;
        assemblerRef.current.reset();

        await BleClient.connect(device.deviceId, () => {
          cleanupConnection();
          setStatus("disconnected");
          setDeviceName(null);
          setBmsData(getZeroAntBmsData());
          setLastUpdate(null);
        });
        deviceIdRef.current = device.deviceId;

        // Pick the write type the characteristic actually supports.
        try {
          const services = await BleClient.getServices(device.deviceId);
          const svc = services.find((s) => s.uuid.toLowerCase() === ANT_SERVICE);
          if (!svc) {
            throw new Error(
              "This device has no ANT BMS service (FFE0). Pick the device named ANT-BLE…"
            );
          }
          const chr = svc.characteristics.find(
            (c) => c.uuid.toLowerCase() === ANT_CHARACTERISTIC
          );
          const props = chr?.properties || {};
          writeModeRef.current = props.writeWithoutResponse ? "withoutResponse" : "withResponse";
        } catch (err) {
          if (String(err?.message || "").includes("ANT BMS service")) throw err;
          // getServices not critical
        }

        await BleClient.startNotifications(
          device.deviceId,
          ANT_SERVICE,
          ANT_CHARACTERISTIC,
          onNotify
        );

        setStatus("connected");

        await sendStatusRequest();
        pollRef.current = setInterval(sendStatusRequest, POLL_MS);

        hintRef.current = setTimeout(() => {
          if (!gotDataRef.current) {
            setErrorMessage(
              "Connected, but the BMS isn't answering. Fully close the official ANT BMS app " +
                "(it holds the only Bluetooth slot), then wake the BMS (switch the bike on) and reconnect."
            );
          }
        }, NO_DATA_HINT_MS);
      } catch (err) {
        console.warn("ANT BMS connect error:", err);
        const id = deviceIdRef.current;
        cleanupConnection();
        if (id) BleClient.disconnect(id).catch(() => {});

        const msg = String(err?.message || err || "");
        if (err?.name === "NotFoundError" || /cancel/i.test(msg)) {
          // User closed the picker
          setStatus("disconnected");
          return;
        }
        setStatus("error");
        setErrorMessage(msg || "Failed to connect to the ANT BMS.");
      }
    },
    [isSupported, onNotify, sendStatusRequest, cleanupConnection]
  );

  // ---------------------------------------------------
  // Disconnect
  // ---------------------------------------------------
  const disconnect = useCallback(async () => {
    const id = deviceIdRef.current;
    cleanupConnection();
    if (id) {
      try {
        await BleClient.stopNotifications(id, ANT_SERVICE, ANT_CHARACTERISTIC);
      } catch {
        // ignore
      }
      await BleClient.disconnect(id).catch(() => {});
    }
    setStatus("disconnected");
    setDeviceName(null);
    setBmsData(getZeroAntBmsData());
    setLastUpdate(null);
    setErrorMessage("");
  }, [cleanupConnection]);

  // Release the BMS when leaving the tab, so the official app can connect.
  useEffect(
    () => () => {
      const id = deviceIdRef.current;
      cleanupConnection();
      if (id) BleClient.disconnect(id).catch(() => {});
    },
    [cleanupConnection]
  );

  const toggleDemo = useCallback(() => {
    if (status === "demo") {
      setStatus("disconnected");
      setDeviceName(null);
      setBmsData(getZeroAntBmsData());
    } else {
      setStatus("demo");
      setDeviceName("ANT-BMS 20S (Demo Simulation)");
      setBmsData(generateMockAntBmsData());
    }
  }, [status]);

  return {
    status,
    deviceName,
    bmsData,
    errorMessage,
    isSupported,
    lastUpdate,
    connect,
    disconnect,
    toggleDemo,
  };
}
