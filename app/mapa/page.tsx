import type { Metadata } from "next";
import { Suspense } from "react";

import { MapQuery } from "@/components/map-query";
import { MapStatus } from "@/components/map-status";

export const metadata: Metadata = {
  title: "Mapa dos serviços",
  robots: "noindex",
};

export default function MapaPage() {
  return (
    <Suspense fallback={<MapStatus title="Mapa dos serviços" body="Carregando o mapa…" />}>
      <MapQuery />
    </Suspense>
  );
}
