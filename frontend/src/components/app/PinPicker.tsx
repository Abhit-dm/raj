/* v0.0.4: tap the map to drop a pin. Used for the trip destination so road alerts can follow the route. */
import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapPin, X } from 'lucide-react';
import { useT } from '../../i18n';

export type Pin = { lat: number; lng: number };

const pinIcon = L.divIcon({
  className: '', iconSize: [34, 34], iconAnchor: [17, 32],
  html: '<div style="font-size:30px;line-height:34px;filter:drop-shadow(0 3px 4px rgba(0,0,0,.35))">📍</div>',
});

export const PinPicker = ({ value, onChange, label, hint }: { value: Pin | null; onChange: (p: Pin | null) => void; label: string; hint: string }) => {
  const t = useT();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const marker = useRef<L.Marker | null>(null);
  const change = useRef(onChange);
  change.current = onChange;

  useEffect(() => {
    if (!el.current || map.current) return;
    map.current = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([20.59, 78.96], 4);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map.current);
    map.current.on('click', (e: L.LeafletMouseEvent) => change.current({ lat: e.latlng.lat, lng: e.latlng.lng }));
    return () => { map.current?.remove(); map.current = null; marker.current = null; };
  }, []);

  useEffect(() => {
    if (!map.current) return;
    marker.current?.remove();
    marker.current = value ? L.marker([value.lat, value.lng], { icon: pinIcon, interactive: false }).addTo(map.current) : null;
  }, [value]);

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label className="text-[13px] font-semibold text-slate-600">{label}</label>
        {value && (
          <button type="button" onClick={() => onChange(null)} className="pressable inline-flex items-center gap-1 text-[12.5px] font-semibold text-slate-500">
            <X className="h-3.5 w-3.5" /> {t('remove')}
          </button>
        )}
      </div>
      {/* data-noswipe: dragging the map must not switch tabs */}
      <div data-noswipe ref={el} className="h-48 overflow-hidden rounded-2xl ring-1 ring-slate-200" />
      <p className="mt-1.5 flex items-center gap-1 text-[12.5px] text-slate-500">
        <MapPin className="h-3.5 w-3.5 shrink-0" />
        {value ? `${value.lat.toFixed(4)}, ${value.lng.toFixed(4)}` : hint}
      </p>
    </div>
  );
};
