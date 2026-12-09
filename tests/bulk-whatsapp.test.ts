import assert from "node:assert/strict";
import test from "node:test";

import { buildConsolidatedMessage, groupPendingServices, pendingSummary } from "@/lib/bulk-whatsapp";
import { mapsLink, prazoFromParts, whatsappLink } from "@/lib/domain";
import { decodeMapSearchParams } from "@/lib/map-link";
import type { PhoneEntry, Service } from "@/lib/types";

const MAP_ORIGIN = "https://servicos-em-campo.vercel.app";

const NOW = Date.parse(prazoFromParts(2026, 10, 31, 12, 0, 0)!);

function service(codigoTdc: string, extra: Partial<Service> = {}): Service {
  return {
    id: codigoTdc,
    codigoTdc,
    chefe: "Jorge José Henrique",
    endereco: "Rua A",
    cliente: "MARIA SECRETA",
    prazoIso: prazoFromParts(2026, 10, 31, 18, 0, 0)!,
    lat: -7.23,
    lng: -39.31,
    municipio: "CRATO",
    estadoTdc: "Enviado ao Campo",
    equipe: "Equipe",
    status: "aberto",
    ...extra,
  };
}

const agent: PhoneEntry = {
  nome: "Jorge José Henrique",
  telefone: "5585999990000",
  telefoneOriginal: "85999990000",
  info: "agente",
  papel: "agente",
};

test("agrupa só o que está em aberto e junta o mesmo responsável pelo telefone", () => {
  const groups = groupPendingServices(
    [
      service("100", { prazoIso: prazoFromParts(2026, 10, 31, 10, 0, 0)! }),
      service("200", { chefe: "JORGE JOSE", prazoIso: prazoFromParts(2026, 11, 1, 9, 0, 0)! }),
      service("300", { status: "feito" }),
      service("500", { noArquivoAtual: false }),
      service("600", {
        chefe: "Ana Lima",
        prazoIso: prazoFromParts(2026, 10, 31, 15, 0, 0)!,
      }),
    ],
    [agent],
    NOW,
  );

  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.nome, "Jorge José Henrique");
  assert.equal(groups[0]?.phone, "5585999990000");
  assert.deepEqual(groups[0]?.services.map((item) => item.codigoTdc), ["100", "200"]);
  assert.equal(groups[0]?.vencidos, 1);
  assert.equal(groups[0]?.vencemHoje, 0);
  assert.equal(groups[1]?.nome, "Ana Lima");
  assert.equal(groups[1]?.phone, null);
  assert.deepEqual(groups[1]?.services.map((item) => item.codigoTdc), ["600"]);
  assert.equal(groups[1]?.vencemHoje, 1);
  assert.equal(pendingSummary(groups[0]!), "2 em aberto · 1 vencido");
  assert.equal(pendingSummary(groups[1]!), "1 em aberto · 1 vence hoje");
});

test("a mensagem única lista código, endereço, prazo e rota, sem o nome do cliente", () => {
  const message = buildConsolidatedMessage(
    "Jorge José Henrique",
    [
      service("200", { prazoIso: prazoFromParts(2026, 11, 2, 9, 0, 0)!, endereco: "Rua B" }),
      service("100", { prazoIso: prazoFromParts(2026, 10, 31, 10, 0, 0)!, endereco: "Rua A" }),
    ],
    NOW,
  );

  const text = message.text;
  assert.match(text, /^Olá, Jorge José Henrique\. Seguem 2 serviços em aberto/);
  assert.doesNotMatch(text, /Parte \d+ de/);
  assert.doesNotMatch(text, /não coube/);
  assert.match(text, /1\/2 · Código TdC: 100/);
  assert.match(text, /2\/2 · Código TdC: 200/);
  assert.ok(text.indexOf("Código TdC: 100") < text.indexOf("Código TdC: 200"));
  assert.match(text, /Endereço: Rua A/);
  assert.match(text, /Prazo ANS legal:/);
  assert.match(text, /Situação: vencido há/);
  assert.match(text, /Localização: https:\/\/www\.google\.com\/maps\/dir\/\?api=1&destination=-7\.23,-39\.31/);
  assert.match(text, /Confira cada serviço e avise quando concluir/);
  assert.doesNotMatch(text, /MARIA SECRETA/);
  assert.doesNotMatch(text, /Cliente:/);
  const link = whatsappLink("5585999990000", text);
  assert.ok(link.startsWith("https://wa.me/5585999990000?text="));
  assert.doesNotMatch(decodeURIComponent(link), /MARIA SECRETA/);
});

test("uma lista longa continua numa mensagem só, com todos os serviços e sem parte", () => {
  const many = Array.from({ length: 30 }, (_, index) =>
    service(String(1000 + index), {
      prazoIso: prazoFromParts(2026, 11, 1, 8, index, 0)!,
      endereco: `Rua muito longa do serviço ${index} `.repeat(8),
      cliente: `CLIENTE ${index}`,
    }),
  );
  const message = buildConsolidatedMessage("Jorge José Henrique", many, NOW);
  const text = message.text;

  assert.doesNotMatch(text, /Parte \d+ de/);
  assert.doesNotMatch(text, /não coube/);
  assert.match(text, /1\/30 · Código TdC: 1000/);
  assert.match(text, /30\/30 · Código TdC: 1029/);
  assert.match(text, /Obrigado\.$/);
  const codes = [...text.matchAll(/Código TdC: (\d+)/g)].map((match) => match[1]);
  assert.deepEqual(
    codes,
    many.map((item) => item.codigoTdc),
  );
  for (const item of many) {
    assert.match(
      text,
      new RegExp(
        `Código TdC: ${item.codigoTdc}\\nEndereço:.*\\nPrazo ANS legal:.*\\nSituação:.*\\nLocalização: ${mapsLink(item).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
      ),
    );
  }
  assert.doesNotMatch(text, /CLIENTE/);
});

test("cada serviço usa o bloco aprovado, com numeração N/total e o link longo do mapa", () => {
  const prazoIso = prazoFromParts(2026, 12, 9, 13, 50, 0)!;
  const now = Date.parse(prazoIso) - (2 * 60 + 48) * 60 * 1000;
  const approved = service("48206056", {
    endereco: "RU SAO BENEDITO 01394 SL 10 - FRANCISCANOS, JUAZEIRO DO NORTE - CE",
    prazoIso,
    lat: -7.2157778,
    lng: -39.310056,
    cliente: "NAO PODE APARECER",
  });
  const others = Array.from({ length: 17 }, (_, index) =>
    service(String(1000 + index), {
      prazoIso: prazoFromParts(2026, 12, 9, 14, index, 0)!,
    }),
  );
  const text = buildConsolidatedMessage("Jorge José Henrique", [...others, approved], now).text;
  const block = [
    "1/18 · Código TdC: 48206056",
    "Endereço: RU SAO BENEDITO 01394 SL 10 - FRANCISCANOS, JUAZEIRO DO NORTE - CE",
    "Prazo ANS legal: 09/12/2026, 13:50",
    "Situação: faltam 2 h 48 min",
    "Localização: https://www.google.com/maps/dir/?api=1&destination=-7.2157778,-39.310056",
  ].join("\n");

  assert.ok(text.includes(block));
  assert.equal(text.split("Código TdC:").length - 1, 18);
  assert.doesNotMatch(text, /Parte \d+ de/);
  assert.doesNotMatch(text, /NAO PODE APARECER/);
  assert.doesNotMatch(text, /maps\.google\.com\/\?q=/);
});

test("a saudação ganha o link do mapa e os blocos aprovados continuam iguais", () => {
  const services = [
    service("200", { prazoIso: prazoFromParts(2026, 11, 2, 9, 0, 0)!, endereco: "Rua B", cliente: "MARIA SECRETA" }),
    service("100", { prazoIso: prazoFromParts(2026, 10, 31, 10, 0, 0)!, endereco: "Rua A", lat: null, lng: null }),
  ];
  const plain = buildConsolidatedMessage("Jorge José Henrique", services, NOW).text;
  const message = buildConsolidatedMessage("Jorge José Henrique", services, NOW, MAP_ORIGIN);
  const body = plain.slice(plain.indexOf("\n\n") + 2);

  assert.equal(message.mapUrl?.startsWith(`${MAP_ORIGIN}/mapa?v=1&d=`), true);
  assert.ok(message.text.endsWith(body));
  assert.match(message.text, /1\/2 · Código TdC: 100/);
  assert.match(message.text, /2\/2 · Código TdC: 200/);
  const lines = message.text.split("\n");
  assert.match(lines[0] ?? "", /^Olá, Jorge José Henrique\. Seguem 2 serviços em aberto/);
  assert.equal(lines[1], "");
  assert.equal(lines[2], `Ver todos no mapa: ${message.mapUrl}`);
  assert.equal(lines[3], "");
  assert.match(lines[4] ?? "", /^1\/2 · Código TdC: 100/);

  const decoded = decodeMapSearchParams(new URL(message.mapUrl!).searchParams);
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.deepEqual(
      decoded.points.map((item) => item.ordem),
      [2],
    );
    assert.equal(decoded.points[0]?.codigoTdc, "200");
    assert.equal(JSON.stringify(decoded.points).includes("MARIA"), false);
    assert.equal(JSON.stringify(decoded.points).includes("5585999990000"), false);
  }
  assert.doesNotMatch(message.text, /MARIA SECRETA/);
});

test("sem coordenada não entra a linha do mapa, e origem inválida também não", () => {
  const services = [service("100", { lat: null, lng: null })];
  const plain = buildConsolidatedMessage("Jorge José Henrique", services, NOW);
  const located = buildConsolidatedMessage("Jorge José Henrique", services, NOW, MAP_ORIGIN);
  const hostile = buildConsolidatedMessage(
    "Jorge José Henrique",
    [service("100")],
    NOW,
    "javascript:alert(1)",
  );

  assert.equal(located.mapUrl, null);
  assert.equal(located.text, plain.text);
  assert.doesNotMatch(located.text, /Ver todos no mapa/);
  assert.equal(hostile.mapUrl, null);
  assert.doesNotMatch(hostile.text, /javascript/);
  assert.doesNotMatch(hostile.text, /Ver todos no mapa/);
});
