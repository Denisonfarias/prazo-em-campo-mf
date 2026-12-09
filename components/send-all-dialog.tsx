"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import { Copy, MapPin, MessageCircle } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildConsolidatedMessage,
  groupPendingServices,
  pendingSummary,
} from "@/lib/bulk-whatsapp";
import { formatPhone, whatsappLink } from "@/lib/domain";
import type { PhoneEntry, Service } from "@/lib/types";

export function SendAllDialog({
  open,
  onOpenChange,
  services,
  phones,
  now,
  sentKeys,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  services: Service[];
  phones: PhoneEntry[];
  now: number;
  sentKeys: ReadonlySet<string>;
  onSent: (key: string) => void;
}) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const origin = useBrowserOrigin();
  const rows = useMemo(
    () =>
      open
        ? groupPendingServices(services, phones, now).map((group) => ({
            group,
            message: buildConsolidatedMessage(group.nome, group.services, now, origin || undefined),
          }))
        : [],
    [now, open, origin, phones, services],
  );

  async function copyMessage(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 2000);
    } catch {
      toast.error("Não foi possível copiar a mensagem.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Enviar serviços em aberto</DialogTitle>
          <DialogDescription>
            Cada responsável recebe uma mensagem com todos os serviços em aberto, do mais urgente
            ao mais folgado. O nome do cliente fica de fora. Quando há localização, a mensagem
            inclui um link com todos os pontos no mapa.
          </DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nenhum serviço em aberto nesta lista.</p>
        ) : (
          <ul className="grid max-h-[min(24rem,60vh)] gap-2 overflow-y-auto pr-1">
            {rows.map(({ group, message }) => {
              const sent = sentKeys.has(group.key);
              return (
                <li key={group.key} className="rounded-lg border border-border px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{group.nome}</p>
                    <p className="text-xs text-muted-foreground">{pendingSummary(group)}</p>
                    {group.phone ? (
                      <p className="text-xs text-muted-foreground">{formatPhone(group.phone)}</p>
                    ) : (
                      <p className="text-xs text-amber-800">Sem telefone na planilha</p>
                    )}
                    {sent ? (
                      <Badge variant="secondary" className="mt-1">
                        Enviado nesta sessão
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={!group.phone}
                      aria-label={`Enviar mensagem para ${group.nome}`}
                      onClick={() => {
                        if (!group.phone) return;
                        window.open(
                          whatsappLink(group.phone, message.text),
                          "_blank",
                          "noopener,noreferrer",
                        );
                        onSent(group.key);
                      }}
                    >
                      <MessageCircle data-icon="inline-start" />
                      Enviar
                    </Button>
                    {message.mapUrl ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Ver no mapa os serviços de ${group.nome}`}
                        onClick={() => {
                          window.open(message.mapUrl ?? "", "_blank", "noopener,noreferrer");
                        }}
                      >
                        <MapPin data-icon="inline-start" />
                        Ver no mapa
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-label={`Copiar mensagem para ${group.nome}`}
                      onClick={() => void copyMessage(group.key, message.text)}
                    >
                      <Copy data-icon="inline-start" />
                      {copiedKey === group.key ? "Copiado" : "Copiar mensagem"}
                    </Button>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-medium">Ver mensagem</summary>
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted p-2 font-sans text-xs whitespace-pre-wrap">
                      {message.text}
                    </pre>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

function useBrowserOrigin(): string {
  return useSyncExternalStore(subscribeOrigin, getOrigin, getServerOrigin);
}

function subscribeOrigin() {
  return () => {};
}

function getOrigin(): string {
  return window.location.origin;
}

function getServerOrigin(): string {
  return "";
}
