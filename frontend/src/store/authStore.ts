import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/* DRIVER_FLEET = "driver with fleet": one account with both the driver and the fleet owner apps */
export type Role = 'DRIVER' | 'FLEET_OWNER' | 'DRIVER_FLEET' | 'AFFILIATE' | 'FLEET_STAFF';
export type Mode = 'driver' | 'fleet';

export type SessionUser = {
  id: string;
  email: string | null;
  phone: string | null;
  role: Role;
  language: string;
};

export type SessionProfile = {
  id: string;
  fullName: string;
  firstName?: string | null;
  lastName?: string | null;
  registrationId?: string;
  mobileNumber: string;
  verificationStatus: string;
  code?: string; // affiliates: their referral code
  registrationType?: string;
  vehicleTypes?: string[];
  staffRole?: 'MANAGER' | 'ACCOUNTANT'; // company staff logins
  business?: string; // staff: the owner's business they work for
};

export type Session = {
  accessToken: string; refreshToken: string; user: SessionUser;
  profile: SessionProfile | null; fleetProfile?: SessionProfile | null;
};

type AuthState = {
  user: SessionUser | null;
  /* driver profile for drivers and "driver with fleet"; fleet profile for fleet owners */
  profile: SessionProfile | null;
  fleetProfile: SessionProfile | null;
  mode: Mode;
  isAuthenticated: boolean;
  setSession: (s: Session) => void;
  setProfile: (p: Partial<SessionProfile>) => void;
  setMode: (m: Mode) => void;
  logout: () => void;
};

export const canDrive = (role?: string) => role === 'DRIVER' || role === 'DRIVER_FLEET';
export const canFleet = (role?: string) => role === 'FLEET_OWNER' || role === 'DRIVER_FLEET';

export const homePathFor = (role?: string, mode?: Mode) => {
  if (role === 'AFFILIATE') return '/partner';
  if (role === 'FLEET_STAFF') return '/staff';
  if (role === 'FLEET_OWNER') return '/fleet';
  if (role === 'DRIVER_FLEET' && mode === 'fleet') return '/fleet';
  return '/driver';
};

export const useAuthStore = create<AuthState>()(
  persist(
    (set) => ({
      user: null,
      profile: null,
      fleetProfile: null,
      mode: 'driver',
      isAuthenticated: false,
      setSession: ({ accessToken, refreshToken, user, profile, fleetProfile }) => {
        localStorage.setItem('accessToken', accessToken);
        localStorage.setItem('refreshToken', refreshToken);
        set({ user, profile, fleetProfile: fleetProfile ?? null, isAuthenticated: true, mode: user.role === 'FLEET_OWNER' ? 'fleet' : 'driver' });
      },
      setProfile: (p) => set((s) => (s.profile ? { profile: { ...s.profile, ...p } } : s)),
      setMode: (mode) => set({ mode }),
      logout: () => {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        set({ user: null, profile: null, fleetProfile: null, isAuthenticated: false, mode: 'driver' });
      },
    }),
    { name: 'rw-session' },
  ),
);

/* Home of the signed-in user in their current mode */
export const useHomePath = () => {
  const user = useAuthStore((s) => s.user);
  const mode = useAuthStore((s) => s.mode);
  return homePathFor(user?.role, mode);
};
