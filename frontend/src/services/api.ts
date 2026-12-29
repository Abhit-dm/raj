import axios from 'axios';

export const API_BASE_URL: string = import.meta.env.VITE_API_URL || '/api';
/* Origin of the backend when the API URL is absolute (mobile app), '' when proxied (web) */
export const API_ORIGIN = /^https?:\/\//.test(API_BASE_URL) ? new URL(API_BASE_URL).origin : '';

/* Uploaded files are stored as /uploads/... paths; make them loadable from the app too */
export const fileUrl = (url?: string | null) => (!url ? '' : /^https?:\/\//.test(url) ? url : `${API_ORIGIN}${url}`);

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('accessToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

let refreshing: Promise<string> | null = null;

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    // Only try a refresh when we actually have a refresh token (not during sign-in)
    if (error.response?.status === 401 && !original._retry && localStorage.getItem('refreshToken')) {
      original._retry = true;
      try {
        // One refresh at a time: several screens can hit an expired token at once
        refreshing ??= axios
          .post(`${API_BASE_URL}/auth/refresh`, { refreshToken: localStorage.getItem('refreshToken') })
          .then((res) => {
            const { accessToken, refreshToken } = res.data.data;
            localStorage.setItem('accessToken', accessToken);
            if (refreshToken) localStorage.setItem('refreshToken', refreshToken);
            return accessToken as string;
          })
          .finally(() => { refreshing = null; });
        const accessToken = await refreshing;
        original.headers.Authorization = `Bearer ${accessToken}`;
        return api(original);
      } catch {
        localStorage.removeItem('accessToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('rw-session');
        if (!/^\/(signup|login)/.test(window.location.pathname)) window.location.href = '/login';
      }
    }
    return Promise.reject(error);
  },
);

export default api;

/* Readable message from an API error */
export const apiError = (e: unknown, fallback = 'Something went wrong') => {
  const err = e as { response?: { data?: { error?: string } }; message?: string };
  if (err?.response?.data?.error) return err.response.data.error;
  if (err?.message === 'Network Error') return 'Cannot reach the server. Check your internet connection.';
  return fallback;
};

export const authService = {
  sendOtp: (phone: string) => api.post('/auth/otp/send', { phone }),
  verifyOtp: (phone: string, otp: string) => api.post('/auth/otp/verify', { phone, otp }),
  signup: (data: object) => api.post('/auth/signup', data),
  logout: () => api.post('/auth/logout', { refreshToken: localStorage.getItem('refreshToken') }),
  me: () => api.get('/auth/me'),
  setLanguage: (language: string) => api.put('/auth/me/language', { language }),
  checkReferral: (code: string) => api.get(`/auth/referral/${encodeURIComponent(code)}`),
  checkInvite: (token: string) => api.get(`/auth/affiliate-invite/${encodeURIComponent(token)}`),
};

/* v0.0.4 road alerts (drivers) */
export type RoadAlertKind = 'RTO_CHECK' | 'TRAFFIC_JAM' | 'ACCIDENT' | 'ROAD_WORK' | 'ROAD_CLOSED' | 'DHABA' | 'SAFE_PARKING' | 'REST_STOP' | 'MECHANIC';
export type RoadAlert = {
  id: string; kind: RoadAlertKind; label: string; isPlace: boolean; title: string | null; note: string | null; photoUrl: string;
  lat: number; lng: number; createdAt: string; expiresAt: string | null; upCount: number; downCount: number;
  postedBy: string; mine: boolean; myVote: boolean | null; distanceKm: number | null; hidden: boolean;
};
export type RoadFeed = {
  mode: 'ROUTE' | 'HEADING' | 'AROUND' | 'NONE'; reason: 'NO_TRIP' | 'NO_LOCATION' | null;
  from: { lat: number; lng: number } | null; to: { lat: number; lng: number } | null;
  canPost: boolean; alerts: RoadAlert[]; places: RoadAlert[]; mine: RoadAlert[];
};
export const roadAlertService = {
  feed: () => api.get('/drivers/road-alerts'),
  create: (data: { kind: RoadAlertKind; lat: number; lng: number; photoUrl: string; title?: string; note?: string }) => api.post('/drivers/road-alerts', data),
  vote: (id: string, up: boolean) => api.put(`/drivers/road-alerts/${id}/vote`, { up }),
  remove: (id: string) => api.delete(`/drivers/road-alerts/${id}`),
};

/* v0.0.4 affiliate (partner) app */
export const partnerService = {
  me: () => api.get('/partner/me'),
  downline: () => api.get('/partner/downline'),
};

export const driverService = {
  accounts: () => api.get('/drivers/accounts'),
  statement: (id: string, month: string) => api.get(`/drivers/accounts/${id}/statement`, { params: { month } }),
  addBill: (data: object) => api.post('/drivers/bills', data),
  getMe: () => api.get('/drivers/me'),
  updateProfile: (data: { preferredRoutes?: string[]; badgeNumber?: string; badgeExpiry?: string | null }) => api.put('/drivers/me/profile', data),
  setCurrentRoute: (route: string | null) => api.put('/drivers/me/route', { route }),
  addEmployment: (data: object) => api.post('/drivers/me/employments', data),
  updateEmployment: (id: string, data: object) => api.put(`/drivers/me/employments/${id}`, data),
  deleteEmployment: (id: string) => api.delete(`/drivers/me/employments/${id}`),
  openJobs: (params: { vehicleType?: string; routeType?: string; mine?: '1' }) => api.get('/drivers/jobs', { params }),
  myApplications: () => api.get('/drivers/applications'),
  apply: (jobId: string, note?: string) => api.post(`/drivers/jobs/${jobId}/apply`, { note }),
  withdraw: (jobId: string) => api.delete(`/drivers/jobs/${jobId}/apply`),
  bookings: () => api.get('/drivers/bookings'),
  booking: (id: string) => api.get(`/drivers/bookings/${id}`),
  bookingAction: (id: string, data: { action: 'ACCEPT' | 'DECLINE' | 'REPORT' | 'START' | 'END'; reason?: string; latitude?: number; longitude?: number; photoUrl?: string }) =>
    api.put(`/drivers/bookings/${id}`, data),
  ping: (id: string, latitude: number, longitude: number, speedKmh?: number | null) => api.post(`/drivers/bookings/${id}/location`, { latitude, longitude, speedKmh }),
  saveStep: (step: 1 | 2, data: object) => api.put(`/drivers/registration/step/${step}`, data),
  submit: () => api.post('/drivers/registration/submit'),
  updateLocation: (latitude: number, longitude: number) => api.put('/drivers/me/location', { latitude, longitude }),
  setAvailability: (isAvailable: boolean) => api.put('/drivers/me/availability', { isAvailable }),
};

export const documentService = {
  saveUrl: (data: { documentType: string; fileUrl: string; fileName: string; mimeType?: string; fileSize?: number }) =>
    api.post('/documents/save-url', data),
  getMine: () => api.get('/documents/me'),
};

export const vehicleService = {
  create: (data: object) => api.post('/vehicles', data),
  update: (id: string, data: object) => api.put(`/vehicles/${id}`, data),
};

export const notificationService = {
  getAll: () => api.get('/notifications'),
  unreadCount: () => api.get('/notifications/unread-count'),
  markAllRead: () => api.put('/notifications/read-all'),
};

export const fleetService = {
  getMe: () => api.get('/fleet/me'),
  updateMe: (data: object) => api.put('/fleet/me', data),
  updateLocation: (latitude: number, longitude: number) => api.put('/fleet/me/location', { latitude, longitude }),
  submit: () => api.post('/fleet/me/submit'),
  addVehicle: (data: object) => api.post('/fleet/vehicles', data),
  deleteVehicle: (id: string) => api.delete(`/fleet/vehicles/${id}`),
  nearbyDrivers: (params: { lat: number; lng: number; radiusKm?: number; vehicleType?: string; routeType?: string }) =>
    api.get('/fleet/drivers/nearby', { params }),
  driverProfile: (id: string) => api.get(`/fleet/drivers/${id}`),
  myJobs: () => api.get('/fleet/jobs'),
  postJob: (data: object) => api.post('/fleet/jobs', data),
  setJobStatus: (id: string, status: 'OPEN' | 'CLOSED') => api.put(`/fleet/jobs/${id}/status`, { status }),
  applicants: (jobId: string) => api.get(`/fleet/jobs/${jobId}/applicants`),
  decideApplicant: (appId: string, decision: 'ACCEPT' | 'REJECT') => api.put(`/fleet/applications/${appId}`, { decision }),
  bookings: () => api.get('/fleet/bookings'),
  booking: (id: string) => api.get(`/fleet/bookings/${id}`),
  book: (data: object) => api.post('/fleet/bookings', data),
  bookingAction: (id: string, action: 'CANCEL' | 'APPROVE_HANDOVER' | 'RELEASE', reason?: string) => api.put(`/fleet/bookings/${id}`, { action, reason }),
  rate: (id: string, stars: number, comment?: string) => api.post(`/fleet/bookings/${id}/rating`, { stars, comment }),
  subscription: () => api.get('/fleet/subscription'),
  checkout: (method: 'PHONEPE' | 'CASH') => api.post('/fleet/subscription/checkout', { method }),
  orderStatus: (orderId: string) => api.get(`/fleet/subscription/orders/${orderId}`),
  updateBilling: (data: { companyName?: string; gstin?: string; billingAddress?: string; city?: string; state?: string }) => api.put('/fleet/subscription/billing', data),
  invoiceLink: (paymentId: string) => api.get(`/fleet/subscription/payments/${paymentId}/invoice`),
  journey: () => api.get('/fleet/journey'),
};

/* Owner management (free): the owner's books, also used by their manager / accountant logins */
/* v0.0.6: latest Android app version (public) */
export const appService = {
  version: () => api.get('/app/version'),
};

export const manageService = {
  me: () => api.get('/manage/me'),
  overview: () => api.get('/manage/overview'),
  summary: (month?: string) => api.get('/manage/summary', { params: { month } }),
  summaryCsv: (month?: string) => api.get('/manage/summary.csv', { params: { month }, responseType: 'blob' }),
  drivers: () => api.get('/manage/drivers'),
  driver: (id: string) => api.get(`/manage/drivers/${id}`),
  addDriver: (data: object) => api.post('/manage/drivers', data),
  updateDriver: (id: string, data: object) => api.put(`/manage/drivers/${id}`, data),
  addEntry: (id: string, data: { kind: string; amount: string | number; note?: string; direction?: string }) => api.post(`/manage/drivers/${id}/entries`, data),
  reverseEntry: (id: string, reason: string) => api.post(`/manage/entries/${id}/reverse`, { reason }),
  runSalaries: (month: string) => api.post('/manage/salaries', { month }),
  driverStatement: (id: string, month: string) => api.get(`/manage/drivers/${id}/statement`, { params: { month } }),
  bills: (params: { status?: string; flagged?: string; driverId?: string; vehicleId?: string; month?: string; page?: number }) => api.get('/manage/bills', { params }),
  addBill: (data: object) => api.post('/manage/bills', data),
  reviewBill: (id: string, action: 'ACCEPT' | 'REJECT', reason?: string) => api.put(`/manage/bills/${id}`, { action, reason }),
  reverseBill: (id: string, reason: string) => api.post(`/manage/bills/${id}/reverse`, { reason }),
  vehicles: () => api.get('/manage/vehicles'),
  vehicle: (id: string, month?: string) => api.get(`/manage/vehicles/${id}`, { params: { month } }),
  updateVehicle: (id: string, data: { currentKm?: string | number; serviceDueKm?: string | number | null }) => api.put(`/manage/vehicles/${id}`, data),
  savePaper: (id: string, type: string, data: { number?: string; expiryDate: string; fileUrl?: string | null }) => api.put(`/manage/vehicles/${id}/papers/${type}`, data),
  deletePaper: (id: string, type: string) => api.delete(`/manage/vehicles/${id}/papers/${type}`),
  trips: (params: { status?: string; month?: string }) => api.get('/manage/trips', { params }),
  addTrip: (data: object) => api.post('/manage/trips', data),
  updateTrip: (id: string, data: object) => api.put(`/manage/trips/${id}`, data),
  staff: () => api.get('/manage/staff'),
  addStaff: (data: { name: string; phone: string; role: string }) => api.post('/manage/staff', data),
  updateStaff: (id: string, data: { role?: string; isActive?: boolean }) => api.put(`/manage/staff/${id}`, data),
};

/* 402 from the API means the action needs the fleet subscription */
export const needsSubscription = (e: unknown) => (e as { response?: { status?: number } })?.response?.status === 402;

/* ₹ from paise, e.g. 117882 -> "1,178.82" */
export const rupees = (paise: number) => (paise / 100).toLocaleString('en-IN', { minimumFractionDigits: paise % 100 ? 2 : 0, maximumFractionDigits: 2 });

/* Phone push notifications (Firebase). The app registers its token after sign-in. */
export const pushService = {
  register: (token: string, platform: string) => api.post('/push/token', { token, platform }),
  unregister: (token: string) => api.delete('/push/token', { data: { token } }),
};
