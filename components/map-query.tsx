"use client";

import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";

import { MapStatus } from "@/components/map-status";
import { decodeMapSearchParams } from "@/lib/map-link";

const ServiceMap = dynamic(() => import("@/components/service-map"), {
  ssr: false,
  loading: () => <MapStatus title="Mapa dos serviços" body="Carregando o mapa…" />,
});

export function MapQuery() {
  const searchParams = useSearchParams();
  const query = searchParams.toString();
  const decoded = useMemo(() => decodeMapSearchParams(new URLSearchParams(query)), [query]);
  if (!decoded.ok) {
    return <MapStatus title="Mapa dos serviços" body={decoded.message} />;
  }
  return <ServiceMap points={decoded.points} />;
}
