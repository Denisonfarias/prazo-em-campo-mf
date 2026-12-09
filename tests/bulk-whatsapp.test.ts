import assert from "node:assert/strict";
import test from "node:test";

import {
  buildConsolidatedMessage,
  groupPendingServices,
  pendingSummary,
  WHATSAPP_URL_MAX_LENGTH,
} from "@/lib/bulk-whatsapp";
import { prazoFromParts, whatsappLink } from "@/lib/domain";
import type { PhoneEntry, Service } from "@/lib/types";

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
    "5585999990000",
  );

  assert.equal(message.parts.length, 1);
  const text = message.parts[0]!.text;
  assert.match(text, /^Olá, Jorge José Henrique\. Seguem 2 serviços em aberto/);
  assert.doesNotMatch(text, /Parte 1 de/);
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

test("divide em partes sem perder nem cortar serviço quando o link não cabe", () => {
  const many = Array.from({ length: 30 }, (_, index) =>
    service(String(1000 + index), {
      prazoIso: prazoFromParts(2026, 11, 1, 8, index, 0)!,
      endereco: `Rua muito longa do serviço ${index} `.repeat(8),
      cliente: `CLIENTE ${index}`,
    }),
  );
  const phone = "5585999990000";
  const message = buildConsolidatedMessage("Jorge José Henrique", many, NOW, phone);
  const joined = message.parts.map((part) => part.text).join("\n");

  assert.ok(message.parts.length > 1);
  assert.equal(message.parts.length, message.parts[0]?.total);
  message.parts.forEach((part, index) => {
    assert.equal(part.index, index + 1);
    assert.equal(part.total, message.parts.length);
    assert.match(part.text, new RegExp(`^Parte ${part.index} de ${part.total}`));
    assert.ok(whatsappLink(phone, part.text).length <= WHATSAPP_URL_MAX_LENGTH);
    assert.doesNotMatch(part.text, /não coube/);
    const codes = [...part.text.matchAll(/Código TdC: (\d+)/g)].map((match) => match[1]);
    assert.ok(codes.length > 0);
    for (const code of codes) {
      assert.match(
        part.text,
        new RegExp(
          `Código TdC: ${code}\\nEndereço:.*\\nPrazo ANS legal:.*\\nSituação:.*\\nLocalização: https://\\S+`,
        ),
      );
    }
  });
  for (const part of message.parts.slice(0, -1)) {
    assert.doesNotMatch(part.text, /Obrigado\.$/);
  }
  assert.match(message.parts.at(-1)!.text, /Obrigado\.$/);

  const codes = [...joined.matchAll(/Código TdC: (\d+)/g)].map((match) => match[1]);
  assert.deepEqual(
    codes,
    many.map((item) => item.codigoTdc),
  );
  assert.match(joined, /1\/30 · Código TdC: 1000/);
  assert.match(joined, /30\/30 · Código TdC: 1029/);
  assert.doesNotMatch(joined, /CLIENTE/);
});

test("um serviço longo demais fica inteiro na própria parte", () => {
  const huge = "A".repeat(2500);
  const phone = "5585999990000";
  const message = buildConsolidatedMessage(
    "Jorge José Henrique",
    [
      service("1", {
        endereco: huge,
        prazoIso: prazoFromParts(2026, 10, 31, 10, 0, 0)!,
      }),
      service("2", {
        endereco: "Rua curta",
        prazoIso: prazoFromParts(2026, 10, 31, 18, 0, 0)!,
      }),
    ],
    NOW,
    phone,
  );

  assert.ok(message.parts.length >= 2);
  const longPart = message.parts.find((part) => part.text.includes("Código TdC: 1"));
  const shortPart = message.parts.find((part) => part.text.includes("Código TdC: 2"));
  assert.ok(longPart);
  assert.ok(shortPart);
  assert.notEqual(longPart, shortPart);
  assert.ok(longPart.text.includes(huge));
  assert.match(longPart.text, /1\/2 · Código TdC: 1/);
  assert.match(shortPart.text, /2\/2 · Código TdC: 2/);
  assert.match(shortPart.text, /Endereço: Rua curta/);
  assert.ok(whatsappLink(phone, shortPart.text).length <= WHATSAPP_URL_MAX_LENGTH);
});
