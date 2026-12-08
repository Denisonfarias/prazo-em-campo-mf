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

  assert.equal(message.omitted, 0);
  assert.match(message.text, /^Olá, Jorge José Henrique\. Seguem 2 serviços em aberto/);
  assert.ok(message.text.indexOf("Código TdC: 100") < message.text.indexOf("Código TdC: 200"));
  assert.match(message.text, /Endereço: Rua A/);
  assert.match(message.text, /Prazo ANS legal:/);
  assert.match(message.text, /Situação: vencido há/);
  assert.match(message.text, /destination=-7\.23,-39\.31/);
  assert.match(message.text, /Confira cada serviço e avise quando concluir/);
  assert.doesNotMatch(message.text, /MARIA SECRETA/);
  assert.doesNotMatch(message.text, /Cliente:/);
  const link = whatsappLink("5585999990000", message.text);
  assert.ok(link.startsWith("https://wa.me/5585999990000?text="));
  assert.doesNotMatch(decodeURIComponent(link), /MARIA SECRETA/);
});

test("encurta a lista quando o link do WhatsApp passaria do limite", () => {
  const many = Array.from({ length: 30 }, (_, index) =>
    service(String(1000 + index), {
      prazoIso: prazoFromParts(2026, 11, 1, 8, index, 0)!,
      endereco: `Rua muito longa do serviço ${index} `.repeat(8),
      cliente: `CLIENTE ${index}`,
    }),
  );
  const phone = "5585999990000";
  const message = buildConsolidatedMessage("Jorge José Henrique", many, NOW, phone);
  const link = whatsappLink(phone, message.text);

  assert.ok(message.omitted > 0);
  assert.ok(message.omitted < many.length);
  assert.ok(link.length <= WHATSAPP_URL_MAX_LENGTH);
  assert.match(message.text, /Código TdC: 1000/);
  assert.doesNotMatch(message.text, /Código TdC: 1029/);
  assert.match(message.text, /não couberam nesta mensagem/);
  assert.doesNotMatch(message.text, /CLIENTE/);
});
