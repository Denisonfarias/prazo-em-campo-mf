import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  MAP_URL_CHAR_BUDGET,
  MAX_MAP_POINTS,
  buildMapUrl,
  collectMapPoints,
  decodeMapSearchParams,
  directionsUrl,
  mapUrgency,
  type MapDecodeResult,
  type MapPoint,
  type MapPointInput,
} from "@/lib/map-link";
import type { Service } from "@/lib/types";

const ORIGIN = "https://servicos-em-campo.vercel.app";
const PRAZO_MS = Date.parse("2026-12-09T15:30:00.000Z");
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function point(ordem: number, extra: Partial<MapPointInput> = {}): MapPointInput {
  return {
    ordem,
    codigoTdc: String(48204954 + ordem),
    lat: -7.2157778,
    lng: -39.310056,
    prazoMs: PRAZO_MS + ordem * 60_000,
    endereco: "Rua São Benedito, 1394",
    ...extra,
  };
}

function decodeUrl(url: string): MapDecodeResult {
  return decodeMapSearchParams(new URL(url).searchParams);
}

function mustDecode(url: string): MapPoint[] {
  const decoded = decodeUrl(url);
  assert.equal(decoded.ok, true);
  if (!decoded.ok) throw new Error("link inválido");
  return decoded.points;
}

test("ida e volta preservam ordem, código, coordenada, prazo e endereço", () => {
  const url = buildMapUrl(ORIGIN, [
    point(2, { codigoTdc: "48206056", endereco: "Rua São Benedito, 1394" }),
    point(5, { codigoTdc: "TDCabc99", lat: 0, lng: 0, endereco: null }),
  ]);
  assert.ok(url);
  assert.match(url!, /^https:\/\/servicos-em-campo\.vercel\.app\/mapa\?v=1&d=[A-Za-z0-9_-]+$/);
  const payload = new URL(url!).searchParams.get("d");
  assert.equal(Buffer.from(payload!, "base64url")[0], 1);

  const points = mustDecode(url!);
  assert.equal(points.length, 2);
  assert.equal(points[0]?.ordem, 2);
  assert.equal(points[0]?.codigoTdc, "48206056");
  assert.ok(Math.abs(points[0]!.lat - -7.2157778) < 1e-6);
  assert.ok(Math.abs(points[0]!.lng - -39.310056) < 1e-6);
  assert.ok(Math.abs(points[0]!.prazoMs - (PRAZO_MS + 2 * 60_000)) <= 1000);
  assert.equal(points[0]?.endereco, "Rua São Benedito, 1394");
  assert.equal(points[1]?.ordem, 5);
  assert.equal(points[1]?.codigoTdc, "TDCabc99");
  assert.equal(points[1]?.endereco, null);
  assert.deepEqual(Object.keys(points[0]!).sort(), [
    "codigoTdc",
    "endereco",
    "lat",
    "lng",
    "ordem",
    "prazoMs",
  ]);
});

test("não carrega nome de cliente nem telefone e limita o que entra no link", () => {
  const services: Service[] = [
    service("100", { lat: null, lng: null }),
    service("200", { cliente: "MARIA SECRETA", endereco: "Rua A\n<script>" }),
    service("30 0", { codigoTdc: "30 0" }),
    service("999", { lat: 120, lng: 10 }),
  ];
  const collected = collectMapPoints(services);
  assert.deepEqual(
    collected.map((item) => item.ordem),
    [2],
  );
  assert.equal(collected[0]?.codigoTdc, "200");

  const url = buildMapUrl(ORIGIN, collected);
  assert.ok(url);
  const decoded = mustDecode(url!);
  const packed = JSON.stringify(decoded);
  assert.equal(packed.includes("MARIA"), false);
  assert.equal(packed.includes("55859"), false);
  assert.equal(decoded[0]?.endereco, "Rua A <script>");
  assert.doesNotMatch(decoded[0]?.endereco ?? "", /\n/);
});

test("endereço curto cabe em poucos serviços e a URL de 10, 23 e 25 fica dentro do orçamento", () => {
  const one = buildMapUrl(ORIGIN, [point(1)])!;
  assert.equal(mustDecode(one)[0]?.endereco, "Rua São Benedito, 1394");
  assert.ok(one.length <= MAP_URL_CHAR_BUDGET);

  const address = "RU SAO BENEDITO 01394 SL 10 - FRANCISCANOS, JUAZEIRO DO NORTE - CE";
  const measure = (count: number) => {
    const url = buildMapUrl(
      ORIGIN,
      Array.from({ length: count }, (_, index) =>
        point(index + 1, {
          codigoTdc: String(48200000 + index),
          lat: -7.2 - index * 0.001,
          lng: -39.3 - index * 0.001,
          endereco: `${address} ${index}`,
        }),
      ),
    );
    assert.ok(url);
    assert.ok(url!.length <= MAP_URL_CHAR_BUDGET, `${count}: ${url!.length}`);
    const decoded = mustDecode(url!);
    assert.equal(decoded.length, count);
    for (const item of decoded) {
      if (item.endereco) {
        assert.ok(item.endereco.length <= 48);
        assert.ok(`${address} ${item.ordem - 1}`.startsWith(item.endereco));
      }
    }
    return { length: url!.length, withAddress: decoded.some((item) => item.endereco) };
  };

  const ten = measure(10);
  const twentyThree = measure(23);
  const twentyFive = measure(25);
  assert.equal(ten.withAddress, true);
  assert.ok(twentyThree.length <= MAP_URL_CHAR_BUDGET);
  assert.ok(twentyFive.length <= MAP_URL_CHAR_BUDGET);
});

test("rejeita versão, link cortado, código ruim e coordenada fora do intervalo", () => {
  const missing = decodeMapSearchParams(new URLSearchParams());
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.match(missing.message, /não pôde ser lido/);
  const otherVersion = decodeMapSearchParams(new URLSearchParams({ v: "2", d: "QQ" }));
  assert.equal(otherVersion.ok, false);
  if (!otherVersion.ok) assert.match(otherVersion.message, /versão/);
  assert.equal(buildMapUrl("javascript:alert(1)", [point(1)]), null);
  assert.equal(buildMapUrl(ORIGIN, [point(1, { lat: 91 })]), null);
  assert.equal(buildMapUrl(ORIGIN, [point(1, { codigoTdc: "48-20" })]), null);
  assert.equal(directionsUrl(91, 0), "");
  assert.equal(
    directionsUrl(-7.2157778, -39.310056),
    "https://www.google.com/maps/dir/?api=1&destination=-7.215778,-39.310056",
  );

  const url = buildMapUrl(ORIGIN, [point(1)])!;
  const payload = new URL(url).searchParams.get("d")!;
  const cut = decodeMapSearchParams(new URLSearchParams({ v: "1", d: payload.slice(0, -2) }));
  assert.equal(cut.ok, false);

  const skipped = decodeMapSearchParams(
    new URLSearchParams({
      v: "1",
      d: payloadOf([
        record({ ordem: 1, code: "48204954", latMicro: 91_000_000, lngMicro: 0, prazoSec: prazoSec() }),
        record({
          ordem: 4,
          code: "48206056",
          latMicro: -7_215_778,
          lngMicro: -39_310_056,
          prazoSec: prazoSec(),
          addr: "Rua B",
        }),
      ]),
    }),
  );
  assert.equal(skipped.ok, true);
  if (skipped.ok) {
    assert.equal(skipped.points.length, 1);
    assert.equal(skipped.points[0]?.ordem, 4);
    assert.equal(skipped.points[0]?.codigoTdc, "48206056");
  }

  const badLength = decodeMapSearchParams(
    new URLSearchParams({
      v: "1",
      d: payloadOf([record({ ordem: 1, code: "A", latMicro: 0, lngMicro: 0, prazoSec: prazoSec(), addrLen: 81 })]),
    }),
  );
  assert.equal(badLength.ok, false);
  if (!badLength.ok) assert.match(badLength.message, /não pôde ser lido/);
});

test("limita a 200 pontos na ida e na volta", () => {
  const many = Array.from({ length: MAX_MAP_POINTS + 1 }, (_, index) =>
    point(index + 1, { codigoTdc: `C${index}`, endereco: "" }),
  );
  const decoded = mustDecode(buildMapUrl(ORIGIN, many)!);
  assert.equal(decoded.length, MAX_MAP_POINTS);
  assert.equal(decoded.at(-1)?.codigoTdc, `C${MAX_MAP_POINTS - 1}`);

  const records = Array.from({ length: MAX_MAP_POINTS + 1 }, (_, index) =>
    record({
      ordem: index + 1,
      code: `D${index}`,
      latMicro: -7_000_000,
      lngMicro: -39_000_000,
      prazoSec: prazoSec(),
    }),
  );
  const capped = decodeMapSearchParams(new URLSearchParams({ v: "1", d: payloadOf(records) }));
  assert.equal(capped.ok, true);
  if (capped.ok) {
    assert.equal(capped.points.length, MAX_MAP_POINTS);
    assert.equal(capped.points.at(-1)?.ordem, MAX_MAP_POINTS);
  }
});

test("urgência usa o horário atual: vencido, menos de 2 h e folgado", () => {
  const now = Date.parse("2026-12-09T15:00:00.000Z");
  assert.equal(mapUrgency(now - 1, now), "vencido");
  assert.equal(mapUrgency(now, now), "vencido");
  assert.equal(mapUrgency(now + 2 * 60 * 60 * 1000 - 1, now), "urgente");
  assert.equal(mapUrgency(now + 2 * 60 * 60 * 1000, now), "folgado");
});

test("a página do mapa não injeta HTML do link", () => {
  const files = [
    "components/service-map.tsx",
    "components/map-query.tsx",
    "components/map-status.tsx",
    "app/mapa/page.tsx",
    "lib/map-link.ts",
  ];
  for (const file of files) {
    const source = readFileSync(join(ROOT, file), "utf8");
    assert.doesNotMatch(source, /dangerouslySetInnerHTML/);
    assert.doesNotMatch(source, /innerHTML/);
    assert.doesNotMatch(source, /bindPopup\s*\(/);
    assert.doesNotMatch(source, /html:\s*[`"']/);
  }
  const page = readFileSync(join(ROOT, "app/mapa/page.tsx"), "utf8");
  assert.match(page, /robots:\s*"noindex"/);
});

function prazoSec(): number {
  return Math.round(PRAZO_MS / 1000);
}

function payloadOf(records: Buffer[]): string {
  return Buffer.concat([Buffer.from([1]), ...records]).toString("base64url");
}

function record(parts: {
  ordem: number;
  code: string;
  latMicro: number;
  lngMicro: number;
  prazoSec: number;
  addr?: string;
  addrLen?: number;
}): Buffer {
  const code = Buffer.from(parts.code, "utf8");
  const addr = Buffer.from(parts.addr ?? "", "utf8");
  const addrLen = parts.addrLen ?? addr.length;
  const out = Buffer.alloc(2 + 1 + code.length + 12 + 1 + addr.length);
  let offset = 0;
  out.writeUInt16BE(parts.ordem, offset);
  offset += 2;
  out.writeUInt8(code.length, offset);
  offset += 1;
  code.copy(out, offset);
  offset += code.length;
  out.writeInt32BE(parts.latMicro, offset);
  offset += 4;
  out.writeInt32BE(parts.lngMicro, offset);
  offset += 4;
  out.writeUInt32BE(parts.prazoSec, offset);
  offset += 4;
  out.writeUInt8(addrLen, offset);
  offset += 1;
  addr.copy(out, offset);
  return out;
}

function service(codigoTdc: string, extra: Partial<Service> = {}): Service {
  return {
    id: codigoTdc,
    codigoTdc,
    chefe: "Jorge",
    endereco: "Rua A",
    cliente: "MARIA SECRETA",
    prazoIso: new Date(PRAZO_MS).toISOString(),
    lat: -7.23,
    lng: -39.31,
    municipio: "CRATO",
    estadoTdc: "Enviado ao Campo",
    equipe: "Equipe",
    status: "aberto",
    ...extra,
  };
}
