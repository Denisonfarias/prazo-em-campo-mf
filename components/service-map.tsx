"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MapContainer, Marker, Popup, TileLayer, useMap } from "react-leaflet";
import type { Marker as LeafletMarker } from "leaflet";
import L from "leaflet";
import { LocateFixed } from "lucide-react";
import "leaflet/dist/leaflet.css";

import { Button } from "@/components/ui/button";
import { formatPrazo, formatRemaining } from "@/lib/domain";
import {
  directionsUrl,
  MAP_PIN_COLOR,
  mapUrgency,
  type MapPoint,
  type MapUrgency,
} from "@/lib/map-link";

const PIN = 36;
const USER_DOT = 18;

const LEGEND: { tone: MapUrgency; label: string }[] = [
  { tone: "vencido", label: "Vencido" },
  { tone: "urgente", label: "Vence em menos de 2 h" },
  { tone: "folgado", label: "Folgado" },
];

type GeoPoint = { lat: number; lng: number };

export default function ServiceMap({ points }: { points: MapPoint[] }) {
  const [now, setNow] = useState(() => Date.now());
  const [me, setMe] = useState<GeoPoint | null>(null);
  const [locating, setLocating] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ index: number; nonce: number } | null>(null);
  const userIcon = useMemo(() => createUserIcon(), []);
  const selected = selection ? points[selection.index] ?? null : null;

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  function requestLocation() {
    if (!("geolocation" in navigator)) {
      setLocError("Este navegador não informa a localização.");
      return;
    }
    setLocating(true);
    setLocError(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
          setLocError("A posição recebida não é válida. Tente de novo.");
          setLocating(false);
          return;
        }
        setMe({ lat, lng });
        setLocating(false);
      },
      (error) => {
        setLocating(false);
        if (error.code === error.PERMISSION_DENIED) {
          setLocError(
            "O navegador bloqueou a localização. Libere o acesso para este site e toque de novo em Minha localização.",
          );
          return;
        }
        if (error.code === error.TIMEOUT) {
          setLocError("A busca da localização demorou demais. Tente de novo.");
          return;
        }
        setLocError("Não conseguimos achar sua posição agora. Tente de novo em um lugar aberto.");
      },
      { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 },
    );
  }

  const countLabel = points.length === 1 ? "1 serviço" : `${points.length} serviços`;

  return (
    <main className="flex h-dvh flex-col bg-background">
      <header className="shrink-0 border-b border-border px-3 py-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0">
            <h1 className="font-heading text-lg leading-tight">Serviços no mapa</h1>
            <p className="text-xs text-muted-foreground">
              {countLabel}. Toque um item da lista para centralizar o marcador.
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="w-full sm:w-auto"
            disabled={locating}
            onClick={requestLocation}
          >
            <LocateFixed data-icon="inline-start" />
            {locating ? "Buscando…" : "Minha localização"}
          </Button>
        </div>
        {locError ? (
          <p role="status" className="mt-2 text-xs text-amber-800">
            {locError}
          </p>
        ) : me ? (
          <p role="status" className="mt-2 text-xs text-muted-foreground">
            Sua posição está no mapa, em azul.
          </p>
        ) : null}
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
          {LEGEND.map((item) => (
            <li key={item.tone} className="flex items-center gap-1">
              <span className="size-2 rounded-full" style={{ background: MAP_PIN_COLOR[item.tone] }} />
              {item.label}
            </li>
          ))}
          {me ? (
            <li className="flex items-center gap-1">
              <span className="size-2 rounded-full bg-blue-600" />
              Você
            </li>
          ) : null}
        </ul>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div className="h-[52vh] min-h-56 md:h-auto md:min-h-0 md:flex-1">
          <MapContainer
            center={[points[0]!.lat, points[0]!.lng]}
            zoom={13}
            scrollWheelZoom
            className="h-full w-full"
            style={{ height: "100%", width: "100%" }}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
              maxZoom={19}
            />
            <FitToPoints points={points} me={me} />
            <FocusSelection point={selected} nonce={selection?.nonce ?? 0} />
            {points.map((point, index) => (
              <ServiceMarker
                key={`${point.ordem}-${point.codigoTdc}-${index}`}
                point={point}
                now={now}
                activeNonce={selection?.index === index ? selection.nonce : 0}
              />
            ))}
            {me ? (
              <Marker position={[me.lat, me.lng]} icon={userIcon} zIndexOffset={1000} title="Você está aqui">
                <Popup className="service-popup">
                  <p className="text-sm font-medium text-neutral-900">Você está aqui</p>
                </Popup>
              </Marker>
            ) : null}
          </MapContainer>
        </div>

        <section
          className="min-h-0 flex-1 overflow-y-auto border-t border-border pb-[env(safe-area-inset-bottom)] md:w-96 md:flex-none md:border-t-0 md:border-l"
          aria-label="Serviços na ordem da mensagem"
        >
          <ol className="grid gap-1 p-2">
            {points.map((point, index) => {
              const tone = mapUrgency(point.prazoMs, now);
              const iso = new Date(point.prazoMs).toISOString();
              const selectedRow = selection?.index === index;
              return (
                <li key={`${point.ordem}-${point.codigoTdc}-${index}`}>
                  <button
                    type="button"
                    aria-current={selectedRow ? "true" : undefined}
                    onClick={() => setSelection({ index, nonce: Date.now() })}
                    className={`flex w-full gap-2 rounded-lg px-2 py-2 text-left ${
                      selectedRow ? "bg-accent" : "hover:bg-muted"
                    }`}
                  >
                    <span
                      className="grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold text-white"
                      style={{ background: MAP_PIN_COLOR[tone] }}
                    >
                      {point.ordem}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium">Código TdC: {point.codigoTdc}</span>
                      <span className="block text-xs text-muted-foreground">
                        {formatRemaining(iso, now)} · {formatPrazo(iso)}
                      </span>
                      {point.endereco ? (
                        <span className="block truncate text-xs text-muted-foreground">{point.endereco}</span>
                      ) : null}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      </div>
    </main>
  );
}

function ServiceMarker({
  point,
  now,
  activeNonce,
}: {
  point: MapPoint;
  now: number;
  activeNonce: number;
}) {
  const markerRef = useRef<LeafletMarker>(null);
  const tone = mapUrgency(point.prazoMs, now);
  const color = MAP_PIN_COLOR[tone];
  const icon = useMemo(() => createPinIcon(point.ordem, color), [point.ordem, color]);
  const iso = new Date(point.prazoMs).toISOString();
  const route = directionsUrl(point.lat, point.lng);

  useEffect(() => {
    if (!activeNonce) return;
    markerRef.current?.openPopup();
  }, [activeNonce]);

  return (
    <Marker
      ref={markerRef}
      position={[point.lat, point.lng]}
      icon={icon}
      zIndexOffset={tone === "vencido" ? 300 : tone === "urgente" ? 200 : 100}
      title={`Serviço ${point.ordem}, código ${point.codigoTdc}`}
    >
      <Popup className="service-popup" maxWidth={280}>
        <div className="grid gap-1 text-sm text-neutral-900">
          <p className="text-base font-semibold">{point.ordem}</p>
          <p>Código TdC: {point.codigoTdc}</p>
          {point.endereco ? <p>Endereço: {point.endereco}</p> : null}
          <p>Prazo ANS legal: {formatPrazo(iso)}</p>
          <p>Situação: {formatRemaining(iso, now)}</p>
          {route ? (
            <a
              href={route}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 inline-flex h-8 items-center justify-center rounded-lg bg-neutral-900 px-3 text-sm font-medium text-white no-underline"
            >
              Ir
            </a>
          ) : null}
        </div>
      </Popup>
    </Marker>
  );
}

function FitToPoints({ points, me }: { points: MapPoint[]; me: GeoPoint | null }) {
  const map = useMap();
  const signature = `${points.map((point) => `${point.lat},${point.lng}`).join("|")}|${me?.lat ?? ""},${me?.lng ?? ""}`;
  useEffect(() => {
    const fit = () => {
      map.invalidateSize();
      const bounds = L.latLngBounds(points.map((point) => [point.lat, point.lng] as [number, number]));
      if (me) bounds.extend([me.lat, me.lng]);
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [28, 28], maxZoom: 16 });
    };
    fit();
    const frame = window.requestAnimationFrame(fit);
    return () => window.cancelAnimationFrame(frame);
  }, [map, me, points, signature]);
  useEffect(() => {
    const onResize = () => map.invalidateSize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [map]);
  return null;
}

function FocusSelection({ point, nonce }: { point: MapPoint | null; nonce: number }) {
  const map = useMap();
  useEffect(() => {
    if (!point || !nonce) return;
    map.flyTo([point.lat, point.lng], Math.max(map.getZoom(), 16), { duration: 0.35 });
  }, [map, nonce, point]);
  return null;
}

function createPinIcon(ordem: number, color: string): L.DivIcon {
  const face = document.createElement("div");
  face.style.width = `${PIN}px`;
  face.style.height = `${PIN}px`;
  face.style.borderRadius = "999px";
  face.style.background = color;
  face.style.color = "#ffffff";
  face.style.display = "grid";
  face.style.placeItems = "center";
  face.style.font = `700 ${ordem >= 100 ? 11 : 13}px/1 sans-serif`;
  face.style.border = "2px solid #ffffff";
  face.style.boxShadow = "0 1px 4px rgb(0 0 0 / 0.35)";
  const label = document.createElement("span");
  label.textContent = Number.isInteger(ordem) && ordem > 0 ? String(ordem) : "";
  face.appendChild(label);
  return L.divIcon({
    className: "service-pin",
    html: face,
    iconSize: [PIN, PIN],
    iconAnchor: [PIN / 2, PIN / 2],
    popupAnchor: [0, -(PIN / 2)],
  });
}

function createUserIcon(): L.DivIcon {
  const face = document.createElement("div");
  face.style.width = `${USER_DOT}px`;
  face.style.height = `${USER_DOT}px`;
  face.style.borderRadius = "999px";
  face.style.background = "#2563eb";
  face.style.border = "3px solid #ffffff";
  face.style.boxShadow = "0 0 0 6px rgb(37 99 235 / 0.25)";
  return L.divIcon({
    className: "service-pin",
    html: face,
    iconSize: [USER_DOT, USER_DOT],
    iconAnchor: [USER_DOT / 2, USER_DOT / 2],
    popupAnchor: [0, -(USER_DOT / 2)],
  });
}
