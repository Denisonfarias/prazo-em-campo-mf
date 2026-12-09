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
 * Ceiling for one wa.me URL on mobile browsers, after percent-encoding.
 * A longer list is split into several messages. A service is never cut in half
 * and never dropped; if one service alone exceeds the ceiling, that part stays whole.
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

const CLOSING = "Confira cada serviço e avise quando concluir. Obrigado.";

export type MessagePart = {
  index: number;
  total: number;
  text: string;
};

function serviceBlock(service: Service, index: number, total: number, now: number): string {
  return [
    `${index}/${total} · Código TdC: ${service.codigoTdc}`,
    `Endereço: ${service.endereco || "não informado"}`,
    `Prazo ANS legal: ${formatPrazo(service.prazoIso)}`,
    `Situação: ${formatRemaining(service.prazoIso, now)}`,
    `Localização: ${mapsLink(service)}`,
  ].join("\n");
}

function renderPart(
  nome: string,
  blocks: string[],
  partIndex: number,
  partTotal: number,
  includeClosing: boolean,
  serviceCount: number,
): string {
  const lines: string[] = [];
  if (partTotal > 1) lines.push(`Parte ${partIndex} de ${partTotal}`);
  lines.push(greeting(nome, serviceCount));
  lines.push("");
  for (const block of blocks) {
    lines.push(block);
    lines.push("");
  }
  if (includeClosing) lines.push(CLOSING);
  return lines.join("\n").trim();
}

function urlLength(phone: string | null, text: string): number {
  const digits = phone?.replace(/\D/g, "") || "5500000000000";
  return whatsappLink(digits, text).length;
}

function chunkFits(
  nome: string,
  blocks: string[],
  serviceCount: number,
  phone: string | null,
): boolean {
  const asLast = renderPart(nome, blocks, 99, 99, true, serviceCount);
  return urlLength(phone, asLast) <= WHATSAPP_URL_MAX_LENGTH;
}

export function buildConsolidatedMessage(
  nome: string,
  services: Service[],
  now: number,
  phone: string | null,
): { parts: MessagePart[] } {
  const ordered = [...services].sort(byDeadline);
  const serviceCount = ordered.length;
  const blocks = ordered.map((service, index) =>
    serviceBlock(service, index + 1, serviceCount, now),
  );
  const single = renderPart(nome, blocks, 1, 1, true, serviceCount);
  if (serviceCount === 0 || urlLength(phone, single) <= WHATSAPP_URL_MAX_LENGTH) {
    return { parts: [{ index: 1, total: 1, text: single }] };
  }

  const chunks: string[][] = [];
  let current: string[] = [];
  for (const block of blocks) {
    const trial = [...current, block];
    if (current.length > 0 && !chunkFits(nome, trial, serviceCount, phone)) {
      chunks.push(current);
      current = [block];
    } else {
      current = trial;
    }
  }
  if (current.length > 0) chunks.push(current);

  const partTotal = chunks.length;
  return {
    parts: chunks.map((chunk, index) => ({
      index: index + 1,
      total: partTotal,
      text: renderPart(nome, chunk, index + 1, partTotal, index === partTotal - 1, serviceCount),
    })),
  };
}
