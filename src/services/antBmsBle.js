/**
 * ANT BMS (2021+ "ANT-BLE" models) Bluetooth protocol.
 *
 * Same protocol the official ANT BMS app uses:
 *   - GATT service 0xFFE0, characteristic 0xFFE1 (notify + write)
 *   - The BMS sends NOTHING until it is polled. Every request/response is
 *     a frame:  7E A1 | func | addr(2) | len | data(len) | crc16(2) | AA 55
 *     crc16 = Modbus CRC over bytes [1 .. 5+len], little endian.
 *   - Status request:  7E A1 01 00 00 BE 18 55 AA 55
 *     Status response: function 0x11, little-endian payload (see parser).
 *
 * Responses arrive split across several BLE notifications (MTU ~20 bytes),
 * so the hook reassembles them with AntFrameAssembler.
 */

export const ANT_SERVICE = "0000ffe0-0000-1000-8000-00805f9b34fb";
export const ANT_CHARACTERISTIC = "0000ffe1-0000-1000-8000-00805f9b34fb";

const FRAME_START = [0x7e, 0xa1];
const FRAME_END = [0xaa, 0x55];

export const ANT_FUNC_STATUS = 0x01;
export const ANT_FUNC_DEVICE_INFO = 0x02;

// -----------------------------------------------------
// Frame building
// -----------------------------------------------------

export function crc16Modbus(bytes, start = 0, end = bytes.length) {
  let crc = 0xffff;
  for (let i = start; i < end; i++) {
    crc ^= bytes[i];
    for (let b = 0; b < 8; b++) {
      crc = crc & 1 ? (crc >> 1) ^ 0xa001 : crc >> 1;
    }
  }
  return crc;
}

function buildFrame(func, address, value) {
  const f = [...FRAME_START, func, address & 0xff, (address >> 8) & 0xff, value & 0xff];
  const crc = crc16Modbus(f, 1);
  f.push(crc & 0xff, (crc >> 8) & 0xff, ...FRAME_END);
  return new Uint8Array(f);
}

// 7E A1 01 00 00 BE 18 55 AA 55
export const STATUS_REQUEST = buildFrame(ANT_FUNC_STATUS, 0x0000, 0xbe);
// 7E A1 02 6C 02 20 58 C4 AA 55
export const DEVICE_INFO_REQUEST = buildFrame(ANT_FUNC_DEVICE_INFO, 0x026c, 0x20);

// -----------------------------------------------------
// Frame reassembly
// -----------------------------------------------------

export class AntFrameAssembler {
  constructor() {
    this.buf = [];
  }

  reset() {
    this.buf = [];
  }

  /** Feed a notification chunk; returns an array of complete frames. */
  push(chunk) {
    for (const b of chunk) this.buf.push(b);
    if (this.buf.length > 2048) this.buf = this.buf.slice(-1024);

    const frames = [];
    for (;;) {
      let s = -1;
      for (let i = 0; i + 1 < this.buf.length; i++) {
        if (this.buf[i] === FRAME_START[0] && this.buf[i + 1] === FRAME_START[1]) {
          s = i;
          break;
        }
      }
      if (s === -1) {
        // keep a trailing 0x7E in case the next chunk starts with 0xA1
        this.buf = this.buf.length && this.buf[this.buf.length - 1] === 0x7e ? [0x7e] : [];
        break;
      }
      if (s > 0) this.buf = this.buf.slice(s);
      if (this.buf.length < 6) break;

      const total = 6 + this.buf[5] + 4;
      if (this.buf.length < total) break;

      const frame = Uint8Array.from(this.buf.slice(0, total));
      if (frame[total - 2] !== FRAME_END[0] || frame[total - 1] !== FRAME_END[1]) {
        // False header match — skip it and resync
        this.buf = this.buf.slice(2);
        continue;
      }
      this.buf = this.buf.slice(total);

      const crc = crc16Modbus(frame, 1, total - 4);
      const got = frame[total - 4] | (frame[total - 3] << 8);
      frames.push({ func: frame[2], bytes: frame, crcOk: crc === got });
    }
    return frames;
  }
}

// -----------------------------------------------------
// Status frame parsing (function 0x11)
// -----------------------------------------------------

const BATTERY_STATUS = {
  0: "UNKNOWN",
  1: "IDLE",
  2: "CHG",
  3: "DISCHG",
  4: "STANDBY",
  5: "ERROR",
};

function bitList(bytes, offset, len, label) {
  const out = [];
  for (let i = 0; i < len; i++) {
    const byte = bytes[offset + i];
    for (let bit = 0; bit < 8; bit++) {
      if (byte & (1 << bit)) out.push(`${label} #${i * 8 + bit + 1}`);
    }
  }
  return out;
}

function formatHours(hours) {
  if (!Number.isFinite(hours) || hours <= 0 || hours > 500) return "--";
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h}H ${m}M`;
}

function formatSeconds(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return "--";
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return d > 0 ? `${d}D ${h}H` : `${h}H ${m}M`;
}

/**
 * Parse a complete status response frame (Uint8Array incl. header/footer).
 * Returns null if it isn't a sane status frame.
 */
export function parseAntStatusFrame(f) {
  if (!f || f.length < 40 || f[2] !== 0x11) return null;

  const u16 = (i) => f[i] | (f[i + 1] << 8);
  const i16 = (i) => {
    const v = u16(i);
    return v & 0x8000 ? v - 0x10000 : v;
  };
  const u32 = (i) => (f[i] | (f[i + 1] << 8) | (f[i + 2] << 16) | (f[i + 3] << 24)) >>> 0;
  const i32 = (i) => f[i] | (f[i + 1] << 8) | (f[i + 2] << 16) | (f[i + 3] << 24);

  const tempCount = f[8];
  const cellCount = f[9];
  if (cellCount < 1 || cellCount > 32 || tempCount > 16) return null;

  let o = 34 + cellCount * 2;
  if (f.length < o + tempCount * 2 + 52) return null;

  const cells = [];
  for (let i = 0; i < cellCount; i++) cells.push(Number((u16(34 + i * 2) / 1000).toFixed(3)));

  const temps = [];
  for (let i = 0; i < tempCount; i++) temps.push(i16(o + i * 2));
  o += tempCount * 2;

  const mosTemp = i16(o + 0);
  const balanceTemp = i16(o + 2);
  let packVoltage = u16(o + 4) / 100;
  const current = i16(o + 6) / 10;
  const soc = u16(o + 8);
  const soh = u16(o + 10);
  const dischargeMos = f[o + 12] === 1;
  const chargeMos = f[o + 13] === 1;
  const balanceStatus = f[o + 14] !== 0;
  const totalAh = u32(o + 16) / 1e6;
  const remainingAh = u32(o + 20) / 1e6;
  const totalCycleAh = u32(o + 24) / 1000;
  const powerWatts = i32(o + 28);
  const runtimeSec = u32(o + 32);
  const maxCellMv = u16(o + 40);
  const maxIndex = u16(o + 42);
  const minCellMv = u16(o + 44);
  const minIndex = u16(o + 46);
  const deltaMv = u16(o + 48);
  const avgCellMv = u16(o + 50);

  const cellSum = cells.reduce((a, b) => a + b, 0);
  if (!(packVoltage > 1) || Math.abs(packVoltage - cellSum) > cellSum * 0.2) {
    packVoltage = cellSum;
  }

  const batteryStatus = BATTERY_STATUS[f[7]] || "UNKNOWN";
  const amps = Math.abs(current);
  let chargeRemaining = "--";
  if (amps > 0.2 && totalAh > 0) {
    chargeRemaining =
      batteryStatus === "CHG"
        ? formatHours((totalAh - remainingAh) / amps)
        : formatHours(remainingAh / amps);
  }

  const protections = bitList(f, 10, 8, "Protection");
  const warnings = bitList(f, 18, 8, "Warning");
  if (batteryStatus === "CHG") warnings.unshift("Charging");
  if (chargeMos) warnings.push("ChargeMosOn");
  if (dischargeMos) warnings.push("DischargeMosOn");
  if (balanceStatus) warnings.push("AutoBalance");

  const valid = cells.filter((v) => v > 0);
  const maxCell = maxCellMv ? maxCellMv / 1000 : Math.max(...valid, 0);
  const minCell = minCellMv ? minCellMv / 1000 : Math.min(...valid, 0);

  return {
    cells,
    cellCount,
    packVoltage: Number(packVoltage.toFixed(2)),
    totalVoltage: Number(packVoltage.toFixed(2)),
    current: Number(current.toFixed(1)),
    powerWatts: powerWatts || Math.round(packVoltage * current),
    soc: Math.min(100, Math.max(0, soc)),
    soh,
    totalAh: Number(totalAh.toFixed(1)),
    remainingAh: Number(remainingAh.toFixed(2)),
    totalCycleAh: Number(totalCycleAh.toFixed(1)),
    batteryStatus,
    chargeMos,
    dischargeMos,
    balanceStatus,
    // The BMS reports total runtime, not "time on charger"
    chargeDuration: formatSeconds(runtimeSec),
    chargeRemaining,
    maxCell: Number(maxCell.toFixed(3)),
    maxIndex,
    minCell: Number(minCell.toFixed(3)),
    minIndex,
    avgCell: Number(((avgCellMv || (cellSum / cellCount) * 1000) / 1000).toFixed(3)),
    deltaV: Number((deltaMv / 1000).toFixed(3)),
    deltaMv,
    mosTemp,
    balanceTemp,
    temps,
    temp1: temps[0] ?? null,
    temp2: temps[1] ?? null,
    temp3: temps[2] ?? null,
    temp4: temps[3] ?? null,
    warnings,
    protections,
    timestamp: Date.now(),
  };
}

// -----------------------------------------------------
// Placeholder / demo data
// -----------------------------------------------------

export function getZeroAntBmsData() {
  const cellCount = 20;
  return {
    cells: new Array(cellCount).fill(0),
    cellCount,
    packVoltage: 0,
    totalVoltage: 0,
    current: 0,
    powerWatts: 0,
    soc: 0,
    soh: 0,
    totalAh: 0,
    remainingAh: 0,
    totalCycleAh: 0,
    batteryStatus: "STANDBY",
    chargeMos: false,
    dischargeMos: false,
    balanceStatus: false,
    chargeDuration: "--",
    chargeRemaining: "--",
    maxCell: 0,
    maxIndex: 0,
    minCell: 0,
    minIndex: 0,
    avgCell: 0,
    deltaV: 0,
    deltaMv: 0,
    mosTemp: 0,
    balanceTemp: 0,
    temps: [],
    temp1: 0,
    temp2: 0,
    temp3: 0,
    temp4: 0,
    warnings: [],
    protections: [],
    timestamp: null,
  };
}

/** Simulated 20S LFP pack for the demo button. */
export function generateMockAntBmsData() {
  const base = [
    3.292, 3.327, 3.327, 3.327, 3.327, 3.327, 3.327, 3.327,
    3.289, 3.327, 3.327, 3.327, 3.327, 3.327, 3.327, 3.327,
    3.327, 3.327, 3.327, 3.367,
  ];
  const jitter = Math.sin(Date.now() / 2000) * 0.003;
  const cells = base.map((v, i) => Number((v + (i % 2 === 0 ? jitter : -jitter)).toFixed(3)));
  const maxCell = Math.max(...cells);
  const minCell = Math.min(...cells);
  const packVoltage = Number(cells.reduce((a, b) => a + b, 0).toFixed(2));
  const current = 10.0;

  return {
    cells,
    cellCount: cells.length,
    packVoltage,
    totalVoltage: packVoltage,
    current,
    powerWatts: Math.round(packVoltage * current),
    soc: 9,
    soh: 100,
    totalAh: 61.0,
    remainingAh: 6.46,
    totalCycleAh: 9255.1,
    batteryStatus: "CHG",
    chargeMos: true,
    dischargeMos: true,
    balanceStatus: true,
    chargeDuration: "12D 4H",
    chargeRemaining: "5H 28M",
    maxCell,
    maxIndex: cells.indexOf(maxCell) + 1,
    minCell,
    minIndex: cells.indexOf(minCell) + 1,
    avgCell: Number((packVoltage / cells.length).toFixed(3)),
    deltaV: Number((maxCell - minCell).toFixed(3)),
    deltaMv: Math.round((maxCell - minCell) * 1000),
    mosTemp: 33,
    balanceTemp: 51,
    temps: [31, 30, 31, 30],
    temp1: 31,
    temp2: 30,
    temp3: 31,
    temp4: 30,
    warnings: ["Charging", "ChargeMosOn", "DischargeMosOn", "AutoBalance"],
    protections: [],
    timestamp: Date.now(),
  };
}
