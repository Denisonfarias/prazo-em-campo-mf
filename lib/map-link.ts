import type { Service } from "@/lib/types";

/**
 * Link público do mapa, versão 1.
 *
 * Query: `v=1&d=<base64url>`.
 * O payload é binário, big-endian:
 *   byte 0: versão = 1
 *   registros até o fim (no máximo 200):
 *     uint16 ordem
 *     uint8  tamanho do código (1..32) + bytes ASCII
 *     int32  latitude em micrograus
 *     int32  longitude em micrograus
 *     uint32 prazo ANS em segundos unix
 *     uint8  tamanho do endereço em bytes (0..80) + UTF-8
 *
 * Não entram nome de cliente nem telefone.
 */

export const MAP_LINK_VERSION = "1";
export const MAP_URL_CHAR_BUDGET = 2000;
export const MAX_MAP_POINTS = 200;

const COORD_SCALE = 1_000_000;
const MAX_CODE_LEN = 32;
const MAX_ADDR_BYTES = 80;
const MAX_ADDR_CHARS = 80;
const MAX_PAYLOAD_CHARS = 16_000;
const MIN_PRAZO_SEC = Math.round(Date.UTC(2000, 0, 1) / 1000);
const MAX_PRAZO_SEC = Math.round(Date.UTC(2100, 0, 1) / 1000);
const ADDRESS_CHAR_BUDGETS = [48, 32, 24, 0];
const CODE_RE = /^[A-Za-z0-9]{1,32}$/;
const BASE64_URL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const MSG_INVALID = "Este link do mapa não pôde ser lido. Peça um novo envio pelo WhatsApp.";
const MSG_VERSION = "Este link do mapa é de uma versão que o aplicativo não reconhece.";
const MSG_CUT = "Este link do mapa parece cortado. Peça um novo envio pelo WhatsApp.";
const MSG_EMPTY = "Este link do mapa não tem serviço com localização válida.";

export type MapUrgency = "vencido" | "urgente" | "folgado";

export const MAP_PIN_COLOR: Record<MapUrgency, string> = {
  vencido: "#b91c1c",
  urgente: "#c2410c",
  folgado: "#15803d",
};

export type MapPointInput = {
  ordem: number;
  codigoTdc: string;
  lat: number;
  lng: number;
  prazoMs: number;
  endereco?: string | null;
};

export type MapPoint = {
  ordem: number;
  codigoTdc: string;
  lat: number;
  lng: number;
  prazoMs: number;
  endereco: string | null;
};

export type MapDecodeResult = { ok: true; points: MapPoint[] } | { ok: false; message: string };

type Prepared = {
  ordem: number;
  codigoTdc: string;
  latMicro: number;
  lngMicro: number;
  prazoSec: number;
  endereco: string;
};

const textEncoder = new TextEncoder();

export function mapUrgency(prazoMs: number, now: number): MapUrgency {
  const remaining = prazoMs - now;
  if (remaining <= 0) return "vencido";
  if (remaining < 2 * 60 * 60 * 1000) return "urgente";
  return "folgado";
}

export function directionsUrl(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return "";
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return "";
  return `https://www.google.com/maps/dir/?api=1&destination=${formatCoord(lat)},${formatCoord(lng)}`;
}

/** `ordered` já está na ordem da mensagem. A ordem 1 é o primeiro bloco. */
export function collectMapPoints(ordered: readonly Service[]): MapPointInput[] {
  const points: MapPointInput[] = [];
  for (let index = 0; index < ordered.length; index += 1) {
    const service = ordered[index];
    if (!service || service.lat == null || service.lng == null) continue;
    const prazoMs = Date.parse(service.prazoIso);
    const input: MapPointInput = {
      ordem: index + 1,
      codigoTdc: service.codigoTdc.trim(),
      lat: service.lat,
      lng: service.lng,
      prazoMs,
      endereco: service.endereco,
    };
    if (!preparePoint(input)) continue;
    points.push(input);
    if (points.length === MAX_MAP_POINTS) break;
  }
  return points;
}

export function buildMapUrl(origin: string, points: readonly MapPointInput[]): string | null {
  const base = safeOrigin(origin);
  if (!base) return null;
  const prepared: Prepared[] = [];
  for (const point of points) {
    const item = preparePoint(point);
    if (!item) continue;
    prepared.push(item);
    if (prepared.length === MAX_MAP_POINTS) break;
  }
  if (prepared.length === 0) return null;

  let chosen = 0;
  for (const budget of ADDRESS_CHAR_BUDGETS) {
    if (formatUrl(base, prepared, budget).length <= MAP_URL_CHAR_BUDGET) {
      chosen = budget;
      break;
    }
  }
  return formatUrl(base, prepared, chosen);
}

export function decodeMapSearchParams(params: { get(name: string): string | null }): MapDecodeResult {
  const version = params.get("v");
  const payload = params.get("d")?.trim() ?? "";
  if (!version && !payload) return { ok: false, message: MSG_INVALID };
  if (version !== MAP_LINK_VERSION) return { ok: false, message: MSG_VERSION };
  if (!payload || payload.length > MAX_PAYLOAD_CHARS) return { ok: false, message: MSG_INVALID };

  const bytes = decodeBase64Url(payload);
  if (!bytes || bytes.length < 1) return { ok: false, message: MSG_INVALID };
  if (bytes[0] !== 1) return { ok: false, message: MSG_VERSION };

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const points: MapPoint[] = [];
  let offset = 1;
  while (offset < bytes.length && points.length < MAX_MAP_POINTS) {
    const record = readRecord(bytes, view, offset);
    if (!record.ok) return { ok: false, message: record.message };
    if (record.next <= offset) return { ok: false, message: MSG_INVALID };
    offset = record.next;
    if (record.point) points.push(record.point);
  }
  if (points.length === 0) return { ok: false, message: MSG_EMPTY };
  return { ok: true, points };
}

function formatUrl(origin: string, points: readonly Prepared[], addressChars: number): string {
  return `${origin}/mapa?v=1&d=${encodeBase64Url(encodePoints(points, addressChars))}`;
}

function safeOrigin(origin: string): string | null {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function preparePoint(input: MapPointInput): Prepared | null {
  if (!Number.isInteger(input.ordem) || input.ordem < 1 || input.ordem > 65535) return null;
  const codigoTdc = input.codigoTdc.trim();
  if (!CODE_RE.test(codigoTdc)) return null;
  const latMicro = scaleCoord(input.lat, 90);
  const lngMicro = scaleCoord(input.lng, 180);
  if (latMicro == null || lngMicro == null) return null;
  if (!Number.isFinite(input.prazoMs)) return null;
  const prazoSec = Math.round(input.prazoMs / 1000);
  if (prazoSec < MIN_PRAZO_SEC || prazoSec > MAX_PRAZO_SEC || prazoSec > 0xffffffff) return null;
  return {
    ordem: input.ordem,
    codigoTdc,
    latMicro,
    lngMicro,
    prazoSec,
    endereco: cleanAddress(input.endereco ?? ""),
  };
}

function scaleCoord(value: number, max: number): number | null {
  if (!Number.isFinite(value) || Math.abs(value) > max) return null;
  const scaled = Math.round(value * COORD_SCALE);
  if (Math.abs(scaled) > max * COORD_SCALE) return null;
  return scaled;
}

function cleanAddress(value: string): string {
  return value.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim();
}

function shortAddress(value: string, maxChars: number): string {
  if (!value || maxChars <= 0) return "";
  const sliced = [...value].slice(0, Math.min(maxChars, MAX_ADDR_CHARS)).join("");
  return truncateUtf8(sliced, MAX_ADDR_BYTES);
}

function truncateUtf8(value: string, maxBytes: number): string {
  if (textEncoder.encode(value).length <= maxBytes) return value;
  let low = 0;
  let high = [...value].length;
  const chars = [...value];
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (textEncoder.encode(chars.slice(0, mid).join("")).length <= maxBytes) low = mid;
    else high = mid - 1;
  }
  return chars.slice(0, low).join("");
}

function encodePoints(points: readonly Prepared[], addressChars: number): Uint8Array {
  const chunks: Uint8Array[] = [Uint8Array.of(1)];
  for (const point of points) {
    const code = textEncoder.encode(point.codigoTdc);
    const address = textEncoder.encode(shortAddress(point.endereco, addressChars));
    const record = new Uint8Array(2 + 1 + code.length + 4 + 4 + 4 + 1 + address.length);
    const view = new DataView(record.buffer);
    let offset = 0;
    view.setUint16(offset, point.ordem);
    offset += 2;
    view.setUint8(offset, code.length);
    offset += 1;
    record.set(code, offset);
    offset += code.length;
    view.setInt32(offset, point.latMicro);
    offset += 4;
    view.setInt32(offset, point.lngMicro);
    offset += 4;
    view.setUint32(offset, point.prazoSec);
    offset += 4;
    view.setUint8(offset, address.length);
    offset += 1;
    record.set(address, offset);
    chunks.push(record);
  }
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function readRecord(
  bytes: Uint8Array,
  view: DataView,
  start: number,
): { ok: true; point: MapPoint | null; next: number } | { ok: false; message: string } {
  let offset = start;
  const need = (size: number) => offset + size <= bytes.length;
  if (!need(3)) return { ok: false, message: MSG_CUT };
  const ordem = view.getUint16(offset);
  offset += 2;
  const codeLen = view.getUint8(offset);
  offset += 1;
  if (codeLen < 1 || codeLen > MAX_CODE_LEN) return { ok: false, message: MSG_INVALID };
  if (!need(codeLen + 13)) return { ok: false, message: MSG_CUT };
  const codeBytes = bytes.subarray(offset, offset + codeLen);
  offset += codeLen;
  const latMicro = view.getInt32(offset);
  offset += 4;
  const lngMicro = view.getInt32(offset);
  offset += 4;
  const prazoSec = view.getUint32(offset);
  offset += 4;
  const addrLen = view.getUint8(offset);
  offset += 1;
  if (addrLen > MAX_ADDR_BYTES) return { ok: false, message: MSG_INVALID };
  if (!need(addrLen)) return { ok: false, message: MSG_CUT };
  const addrBytes = bytes.subarray(offset, offset + addrLen);
  offset += addrLen;

  let codigoTdc = "";
  let endereco = "";
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    codigoTdc = decoder.decode(codeBytes);
    if (addrLen > 0) endereco = decoder.decode(addrBytes);
  } catch {
    return { ok: false, message: MSG_INVALID };
  }

  const lat = latMicro / COORD_SCALE;
  const lng = lngMicro / COORD_SCALE;
  const prazoMs = prazoSec * 1000;
  if (
    !Number.isInteger(ordem) ||
    ordem < 1 ||
    ordem > 65535 ||
    !CODE_RE.test(codigoTdc) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    prazoSec < MIN_PRAZO_SEC ||
    prazoSec > MAX_PRAZO_SEC
  ) {
    return { ok: true, point: null, next: offset };
  }

  const cleaned = [...cleanAddress(endereco)].slice(0, MAX_ADDR_CHARS).join("");
  return {
    ok: true,
    next: offset,
    point: {
      ordem,
      codigoTdc,
      lat,
      lng,
      prazoMs,
      endereco: cleaned || null,
    },
  };
}

function encodeBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] ?? 0;
    const b1 = index + 1 < bytes.length ? bytes[index + 1]! : 0;
    const b2 = index + 2 < bytes.length ? bytes[index + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_URL[(triple >> 18) & 63]!;
    out += BASE64_URL[(triple >> 12) & 63]!;
    if (index + 1 < bytes.length) out += BASE64_URL[(triple >> 6) & 63]!;
    if (index + 2 < bytes.length) out += BASE64_URL[triple & 63]!;
  }
  return out;
}

function decodeBase64Url(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((value.length * 3) / 4));
  let written = 0;
  for (let index = 0; index < value.length; index += 4) {
    const c0 = BASE64_URL.indexOf(value[index] ?? "");
    const c1 = BASE64_URL.indexOf(value[index + 1] ?? "");
    const hasC2 = index + 2 < value.length;
    const hasC3 = index + 3 < value.length;
    const c2 = hasC2 ? BASE64_URL.indexOf(value[index + 2] ?? "") : 0;
    const c3 = hasC3 ? BASE64_URL.indexOf(value[index + 3] ?? "") : 0;
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return null;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[written] = (triple >> 16) & 255;
    written += 1;
    if (hasC2) {
      out[written] = (triple >> 8) & 255;
      written += 1;
    }
    if (hasC3) {
      out[written] = triple & 255;
      written += 1;
    }
  }
  return out.subarray(0, written);
}

function formatCoord(value: number): string {
  return value.toFixed(6).replace(/\.?0+$/, "");
}
