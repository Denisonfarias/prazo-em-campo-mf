"use client";

import { useMemo } from "react";
import { MessageCircle } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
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
  const rows = useMemo(
    () =>
      open
        ? groupPendingServices(services, phones, now).map((group) => ({
            group,
            message: buildConsolidatedMessage(group.nome, group.services, now, group.phone),
          }))
        : [],
    [now, open, phones, services],
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Enviar serviços em aberto</DialogTitle>
          <DialogDescription>
            Cada responsável recebe uma mensagem só, com os serviços que ainda não foram marcados
            como feito. O nome do cliente fica de fora.
          </DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum serviço em aberto nesta lista.
          </p>
        ) : (
          <ul className="grid max-h-[min(24rem,60vh)] gap-2 overflow-y-auto pr-1">
            {rows.map(({ group, message }) => {
              const sent = sentKeys.has(group.key);
              const href = group.phone ? whatsappLink(group.phone, message.text) : null;
              return (
                <li key={group.key} className="rounded-lg border border-border px-3 py-2">
                  <div className="flex items-start justify-between gap-3">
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
                    {href ? (
                      <a
                        className={buttonVariants({ size: "sm" })}
                        href={href}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Enviar mensagem para ${group.nome}`}
                        onClick={() => onSent(group.key)}
                      >
                        <MessageCircle data-icon="inline-start" />
                        Enviar
                      </a>
                    ) : (
                      <Button type="button" size="sm" disabled>
                        Enviar
                      </Button>
                    )}
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-medium">Ver mensagem</summary>
                    <pre className="mt-2 max-h-40 overflow-auto rounded-lg bg-muted p-2 font-sans text-xs whitespace-pre-wrap">
                      {message.text}
                    </pre>
                    {message.omitted > 0 ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        O link leva só o que cabe no WhatsApp. O restante continua nesta lista.
                      </p>
                    ) : null}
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
