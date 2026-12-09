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
            Cada responsável recebe todos os serviços em aberto, do mais urgente ao mais folgado.
            Se a lista não couber num link só, ela vai em partes, sem cortar serviço. O nome do
            cliente fica de fora.
          </DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhum serviço em aberto nesta lista.
          </p>
        ) : (
          <ul className="grid max-h-[min(24rem,60vh)] gap-2 overflow-y-auto pr-1">
            {rows.map(({ group, message }) => {
              const partKey = (index: number) => `${group.key}:${index}`;
              const allSent = message.parts.every((part) => sentKeys.has(partKey(part.index)));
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
                    {allSent ? (
                      <Badge variant="secondary" className="mt-1">
                        Enviado nesta sessão
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {message.parts.map((part) => {
                      const label =
                        message.parts.length === 1
                          ? "Enviar"
                          : `Enviar parte ${part.index} de ${part.total}`;
                      const sent = sentKeys.has(partKey(part.index));
                      return (
                        <div key={part.index} className="flex flex-col items-start gap-1">
                          {group.phone ? (
                            <a
                              className={buttonVariants({ size: "sm", className: "h-auto whitespace-normal text-left" })}
                              href={whatsappLink(group.phone, part.text)}
                              target="_blank"
                              rel="noreferrer"
                              aria-label={`${label} para ${group.nome}`}
                              onClick={() => onSent(partKey(part.index))}
                            >
                              <MessageCircle data-icon="inline-start" />
                              {label}
                            </a>
                          ) : (
                            <Button type="button" size="sm" disabled>
                              {label}
                            </Button>
                          )}
                          {sent && message.parts.length > 1 ? (
                            <Badge variant="secondary">Parte {part.index} enviada</Badge>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs font-medium">Ver mensagem</summary>
                    <div className="mt-2 grid gap-2">
                      {message.parts.map((part) => (
                        <pre
                          key={part.index}
                          className="max-h-40 overflow-auto rounded-lg bg-muted p-2 font-sans text-xs whitespace-pre-wrap"
                        >
                          {part.text}
                        </pre>
                      ))}
                    </div>
                    {message.parts.length > 1 ? (
                      <p className="mt-1 text-xs text-muted-foreground">
                        São {message.parts.length} mensagens, na ordem. Cada parte leva serviços
                        inteiros e nenhuma ficou de fora.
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
