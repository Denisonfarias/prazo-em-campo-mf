import { TIMEZONE } from "@/lib/config";
import {
  formatPrazo,
  formatRemaining,
  mapsLink,
  matchAgent,
  normalizeName,
  whatsappLink,
} from "@/lib/domain";
import type { PhoneEntry, Service } from "@/lib/types";
import { isOpenWork } from "@/lib/workflow";

/**
 * Practical ceiling for a wa.me URL on mobile browsers. The text is
 * percent-encoded, so the raw message has to stay shorter than this.
 */
export const WHATSAPP_URL_MAX_LENGTH = 1900;

export type PendingGroup = {
  key: string;
  nome: string;
  phone: string | null;
  services: Service[];
  total: number;
  vencidos: number;
  vencemHoje: number;
};

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export function saoPauloDay(value: number | string): string {
  return dayFormatter.format(new Date(value));
}

function byDeadline(a: Service, b: Service): number {
  return Date.parse(a.prazoIso) - Date.parse(b.prazoIso);
}

export function groupPendingServices(
  services: Service[],
  phones: PhoneEntry[],
  now: number,
): PendingGroup[] {
  const buckets = new Map<string, { nome: string; phone: string | null; services: Service[] }>();

  for (const service of services) {
    if (!isOpenWork(service)) continue;
    const agent = matchAgent(service.chefe, phones);
    const phone = agent?.telefone ?? null;
    const nome = (agent?.nome || service.chefe).trim() || "Não informado";
    const key = phone ? `tel:${phone}` : `nome:${normalizeName(nome) || "sem-nome"}`;
    const current = buckets.get(key);
    if (current) current.services.push(service);
    else buckets.set(key, { nome, phone, services: [service] });
  }

  const today = saoPauloDay(now);
  const groups: PendingGroup[] = [];
  for (const [key, bucket] of buckets) {
    const ordered = [...bucket.services].sort(byDeadline);
    let vencidos = 0;
    let vencemHoje = 0;
    for (const service of ordered) {
      if (Date.parse(service.prazoIso) <= now) vencidos += 1;
      else if (saoPauloDay(service.prazoIso) === today) vencemHoje += 1;
    }
    groups.push({
      key,
      nome: bucket.nome,
      phone: bucket.phone,
      services: ordered,
      total: ordered.length,
      vencidos,
      vencemHoje,
    });
  }

  groups.sort((a, b) => {
    const delta = byDeadline(a.services[0]!, b.services[0]!);
    if (delta !== 0) return delta;
    return a.nome.localeCompare(b.nome, "pt-BR");
  });
  return groups;
}

export function pendingSummary(group: Pick<PendingGroup, "total" | "vencidos" | "vencemHoje">): string {
  const parts = [group.total === 1 ? "1 em aberto" : `${group.total} em aberto`];
  if (group.vencidos === 1) parts.push("1 vencido");
  else if (group.vencidos > 1) parts.push(`${group.vencidos} vencidos`);
  if (group.vencemHoje === 1) parts.push("1 vence hoje");
  else if (group.vencemHoje > 1) parts.push(`${group.vencemHoje} vencem hoje`);
  return parts.join(" · ");
}

function greeting(nome: string, count: number): string {
  const quantidade = count === 1 ? "1 serviço em aberto" : `${count} serviços em aberto`;
  const verb = count === 1 ? "Segue" : "Seguem";
  if (!nome.trim() || normalizeName(nome) === "nao informado") {
    return `Olá. ${verb} ${quantidade} sem responsável informado, do mais urgente ao mais folgado.`;
  }
  return `Olá, ${nome}. ${verb} ${quantidade} no seu nome, do mais urgente ao mais folgado.`;
}

function serviceBlock(service: Service, index: number, now: number): string {
  return [
    `${index}. Código TdC: ${service.codigoTdc}`,
    `Endereço: ${service.endereco || "não informado"}`,
    `Prazo ANS legal: ${formatPrazo(service.prazoIso)}`,
    `Situação: ${formatRemaining(service.prazoIso, now)}`,
    `Localização: ${mapsLink(service)}`,
  ].join("\n");
}

function renderMessage(nome: string, services: Service[], now: number, omitted: number): string {
  const count = services.length + omitted;
  const lines = [greeting(nome, count), ""];
  services.forEach((service, index) => {
    lines.push(serviceBlock(service, index + 1, now));
    lines.push("");
  });
  if (omitted > 0) {
    lines.push(
      omitted === 1
        ? "Mais 1 serviço em aberto não coube nesta mensagem. Ele continua no painel Prazo em Campo."
        : `Mais ${omitted} serviços em aberto não couberam nesta mensagem. Eles continuam no painel Prazo em Campo.`,
    );
    lines.push("");
  }
  lines.push("Confira cada serviço e avise quando concluir. Obrigado.");
  return lines.join("\n").trim();
}

export function buildConsolidatedMessage(
  nome: string,
  services: Service[],
  now: number,
  phone: string | null,
): { text: string; omitted: number } {
  const ordered = [...services].sort(byDeadline);
  const full = renderMessage(nome, ordered, now, 0);
  if (ordered.length === 0) return { text: full, omitted: 0 };
  if (!phone || whatsappLink(phone, full).length <= WHATSAPP_URL_MAX_LENGTH) {
    return { text: full, omitted: 0 };
  }

  let best = 0;
  let low = 0;
  let high = ordered.length;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const text = renderMessage(nome, ordered.slice(0, mid), now, ordered.length - mid);
    if (whatsappLink(phone, text).length <= WHATSAPP_URL_MAX_LENGTH) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }

  if (best === 0) {
    return {
      text: [
        `Olá, ${nome}. Há ${ordered.length} serviços em aberto, mas a lista não cabe numa mensagem de WhatsApp.`,
        "Abra o painel Prazo em Campo para ver o código, o endereço, o prazo e a rota de cada um.",
      ].join("\n\n"),
      omitted: ordered.length,
    };
  }

  return {
    text: renderMessage(nome, ordered.slice(0, best), now, ordered.length - best),
    omitted: ordered.length - best,
  };
}
