import axios from 'axios';
import { API_BASE_URL } from './api';

const adminApi = axios.create({ baseURL: API_BASE_URL, withCredentials: true, headers: { 'Content-Type': 'application/json' } });

adminApi.interceptors.request.use((config) => {
  const token = localStorage.getItem('adminToken');
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

/* Access tokens last 15 minutes: renew with the refresh token instead of logging the admin out */
let refreshing: Promise<string> | null = null;
const signOut = () => {
  localStorage.removeItem('adminToken');
  localStorage.removeItem('adminRefreshToken');
  localStorage.removeItem('adminRole');
  if (window.location.pathname !== '/admin/login') window.location.href = '/admin/login';
};

adminApi.interceptors.response.use(
  (r) => r,
  async (err) => {
    const original = err.config;
    const refreshToken = localStorage.getItem('adminRefreshToken');
    if (err.response?.status === 401 && refreshToken && !original._retry && !original.url?.includes('/admin/login')) {
      original._retry = true;
      try {
        refreshing ??= axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken }).then((res) => {
          localStorage.setItem('adminToken', res.data.data.accessToken);
          localStorage.setItem('adminRefreshToken', res.data.data.refreshToken);
          return res.data.data.accessToken as string;
        }).finally(() => { refreshing = null; });
        original.headers.Authorization = `Bearer ${await refreshing}`;
        return adminApi(original);
      } catch {
        signOut();
        return Promise.reject(err);
      }
    }
    // 403 with NO_SECTION / SUPER_ONLY means "not allowed here" for an employee: stay signed in
    const code = err.response?.data?.code;
    if (err.response?.status === 401 || (err.response?.status === 403 && code !== 'NO_SECTION' && code !== 'SUPER_ONLY')) signOut();
    return Promise.reject(err);
  },
);

export type DriverBucket = 'all' | 'incomplete' | 'completed' | 'rc_pending' | 'resubmission' | 'approved' | 'rejected';

export const adminService = {
  login: (email: string, password: string) => adminApi.post('/admin/login', { email, password }),
  getStats: () => adminApi.get('/admin/stats'),
  getDrivers: (params: { bucket?: DriverBucket; search?: string; page?: number }) => adminApi.get('/admin/drivers', { params }),
  getDriver: (id: string) => adminApi.get(`/admin/drivers/${id}`),
  createDriver: (data: object) => adminApi.post('/admin/drivers', data),
  updateStatus: (id: string, status: string, rejectionReason?: string) => adminApi.put(`/admin/drivers/${id}/status`, { status, rejectionReason }),
  reviewDocument: (id: string, status: 'VERIFIED' | 'RESUBMISSION_REQUIRED', reason?: string) => adminApi.put(`/admin/documents/${id}`, { status, reason }),
  getFleetOwners: (params: { status?: string; search?: string }) => adminApi.get('/admin/fleet-owners', { params }),
  getFleetOwner: (id: string) => adminApi.get(`/admin/fleet-owners/${id}`),
  updateFleetOwnerStatus: (id: string, status: string, rejectionReason?: string) => adminApi.put(`/admin/fleet-owners/${id}/status`, { status, rejectionReason }),
  reviewFleetVehicle: (id: string, status: 'VERIFIED' | 'RESUBMISSION_REQUIRED', reason?: string) => adminApi.put(`/admin/fleet-vehicles/${id}`, { status, reason }),
  getPayments: (params: { status?: string; method?: string }) => adminApi.get('/admin/payments', { params }),
  decidePayment: (id: string, decision: 'CONFIRM' | 'REJECT') => adminApi.put(`/admin/payments/${id}`, { decision }),
  invoiceLink: (id: string) => adminApi.get(`/admin/payments/${id}/invoice`),
  // v0.0.4 tools
  editDriver: (id: string, data: object) => adminApi.put(`/admin/drivers/${id}`, data),
  editFleetOwner: (id: string, data: object) => adminApi.put(`/admin/fleet-owners/${id}`, data),
  setAccountActive: (userId: string, active: boolean, reason?: string) => adminApi.put(`/admin/accounts/${userId}/active`, { active, reason }),
  getDuplicates: () => adminApi.get('/admin/duplicates'),
  resolveDuplicate: (mobileNumber: string, keepDriverId: string) => adminApi.post('/admin/duplicates/resolve', { mobileNumber, keepDriverId }),
  exportCsv: (kind: 'drivers' | 'fleet-owners' | 'payments') => adminApi.get(`/admin/export/${kind}`, { responseType: 'blob' }),
  getAudit: (params: { entity?: string; action?: string; entityId?: string; page?: number }) => adminApi.get('/admin/audit', { params }),
  // v0.0.4 part 2: staff, tasks, affiliates, road alerts
  me: () => adminApi.get('/admin/me'),
  getEmployees: () => adminApi.get('/admin/employees'),
  createEmployee: (data: { name: string; email: string; password: string; sections: string[] }) => adminApi.post('/admin/employees', data),
  updateEmployee: (id: string, data: { name?: string; sections?: string[]; isActive?: boolean; password?: string }) => adminApi.put(`/admin/employees/${id}`, data),
  getTasks: (params: { status?: string; assignedTo?: string; mine?: '1' }) => adminApi.get('/admin/tasks', { params }),
  createTask: (data: { title: string; details?: string; link?: string; priority?: string; dueAt?: string; assignedToId: string }) => adminApi.post('/admin/tasks', data),
  updateTask: (id: string, data: { status?: string; note?: string; title?: string; details?: string; priority?: string; dueAt?: string | null }) => adminApi.put(`/admin/tasks/${id}`, data),
  getAffiliates: () => adminApi.get('/admin/affiliates'),
  getAffiliate: (id: string) => adminApi.get(`/admin/affiliates/${id}`),
  setAffiliateActive: (id: string, isActive: boolean) => adminApi.put(`/admin/affiliates/${id}/active`, { isActive }),
  getInvites: () => adminApi.get('/admin/affiliates/invites'),
  createInvite: (data: { name?: string; phone?: string }) => adminApi.post('/admin/affiliates/invites', data),
  revokeInvite: (id: string) => adminApi.delete(`/admin/affiliates/invites/${id}`),
  getRoadAlerts: (params: { status?: string; kind?: string; page?: number }) => adminApi.get('/admin/road-alerts', { params }),
  setRoadAlertHidden: (id: string, hidden: boolean, reason?: string) => adminApi.put(`/admin/road-alerts/${id}`, { hidden, reason }),
};
