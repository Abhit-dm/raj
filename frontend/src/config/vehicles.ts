import { Ambulance, Bus, Car, Caravan, Construction, Container, Forklift, Tractor, Truck, Van, type LucideIcon } from 'lucide-react';
import type { TranslationKey } from '../i18n';

/* Must match VEHICLE_TYPES in backend/src/controllers/auth.controller.ts. Order agreed with the client (sprint 3). */
export const VEHICLE_TYPES: { code: string; icon: LucideIcon; key: TranslationKey; emoji: string; tint: string }[] = [
  { code: 'TRUCK', icon: Truck, key: 'v_TRUCK', emoji: '🚚', tint: 'from-orange-100 to-amber-50' },
  { code: 'LORRY', icon: Container, key: 'v_LORRY', emoji: '🚛', tint: 'from-sky-100 to-blue-50' },
  { code: 'TRAILER', icon: Caravan, key: 'v_TRAILER', emoji: '🚛', tint: 'from-indigo-100 to-violet-50' },
  { code: 'TANKER', icon: Container, key: 'v_TANKER', emoji: '🛢️', tint: 'from-slate-200 to-slate-50' },
  { code: 'MINI_TRUCK', icon: Truck, key: 'v_MINI_TRUCK', emoji: '🛻', tint: 'from-lime-100 to-green-50' },
  { code: 'BUS', icon: Bus, key: 'v_BUS', emoji: '🚌', tint: 'from-yellow-100 to-amber-50' },
  { code: 'VAN', icon: Van, key: 'v_VAN', emoji: '🚐', tint: 'from-teal-100 to-emerald-50' },
  { code: 'CRANE', icon: Construction, key: 'v_CRANE', emoji: '🏗️', tint: 'from-amber-100 to-yellow-50' },
  { code: 'TRACTOR', icon: Tractor, key: 'v_TRACTOR', emoji: '🚜', tint: 'from-green-100 to-lime-50' },
  { code: 'AMBULANCE', icon: Ambulance, key: 'v_AMBULANCE', emoji: '🚑', tint: 'from-rose-100 to-red-50' },
  { code: 'CAR', icon: Car, key: 'v_CAR', emoji: '🚗', tint: 'from-red-100 to-orange-50' },
  { code: 'AUTO', icon: Forklift, key: 'v_AUTO', emoji: '🛺', tint: 'from-yellow-100 to-lime-50' },
];
export const vehicleEmoji = (code: string) => VEHICLE_TYPES.find((v) => v.code === code)?.emoji ?? '🚚';

export const ROUTE_TYPES: { code: 'LOCAL' | 'INTERCITY' | 'INTERSTATE'; key: TranslationKey; subKey: TranslationKey }[] = [
  { code: 'LOCAL', key: 'route_LOCAL', subKey: 'route_LOCAL_sub' },
  { code: 'INTERCITY', key: 'route_INTERCITY', subKey: 'route_INTERCITY_sub' },
  { code: 'INTERSTATE', key: 'route_INTERSTATE', subKey: 'route_INTERSTATE_sub' },
];
export const routeKey = (code: string) => (`route_${code}`) as TranslationKey;

export const vehicleKey = (code: string) => (VEHICLE_TYPES.find((v) => v.code === code)?.key ?? 'v_CAR') as TranslationKey;

export const INDIAN_STATES = ['Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana',
  'Himachal Pradesh', 'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram',
  'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand',
  'West Bengal', 'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi',
  'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry'] as const;
