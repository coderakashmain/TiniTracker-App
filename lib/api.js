import axios from 'axios';
import { useAuthStore } from '@/store/authStore';
import { currentPath, withNext } from '@/lib/utils/nextPath';

const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  // Send the httpOnly session cookie with every request.
  withCredentials: true,
});

const SESSION_INVALID_CODES = new Set([
  'user_blocked',
  'hospital_blocked',
]);

// These don't end the session: AppLayout shows the password or plan-ended screen.
function showBlockedScreen(code) {
  const { user, updateUser } = useAuthStore.getState();
  if (!user) return false;
  if (code === 'password_change_required') {
    updateUser({ ...user, force_password_change: true });
    return true;
  }
  if (code === 'subscription_expired') {
    updateUser({ ...user, subscription_expired: true });
    return true;
  }
  return false;
}

// Auto-logout on an invalid session — but NOT on the login endpoint itself.
api.interceptors.response.use(
  (res) => res,
  (err) => {
    const url = err.config?.url || '';
    const isAuthAttempt =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/forgot-password');
    const status = err.response?.status;
    const code = err.response?.data?.error;
    const sessionInvalid =
      status === 401 || (status === 403 && SESSION_INVALID_CODES.has(code));

    if (status === 403 && showBlockedScreen(code)) return Promise.reject(err);

    if (sessionInvalid && !isAuthAttempt) {
      useAuthStore.getState().logout({ ended: true }).finally(() => {
        if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
          window.location.href = withNext('/login', currentPath());
        }
      });
    }
    return Promise.reject(err);
  }
);

export default api;
