import { useQuery } from '@tanstack/react-query';
import { getAgencyBranding, getAgencyLandlord, getAgencyPortfolio } from '../../lib/api';
import { DASHBOARD_POLL_MS } from '../../lib/polling';

/** Keys carry the agency uid so switching or impersonating accounts never shows stale data. */
export const agencyKeys = {
  all: ['agency'] as const,
  portfolio: (uid: string, month?: string) => ['agency', 'portfolio', uid, month ?? 'current'] as const,
  landlord: (uid: string, landlordId: string, month?: string) => ['agency', 'landlord', uid, landlordId, month ?? 'current'] as const,
  branding: (uid: string) => ['agency', 'branding', uid] as const,
};

export const useAgencyPortfolio = (uid: string, month?: string) =>
  useQuery({
    queryKey: agencyKeys.portfolio(uid, month),
    queryFn: () => getAgencyPortfolio(month),
    refetchInterval: DASHBOARD_POLL_MS,
    placeholderData: (previous) => previous,
  });

export const useAgencyLandlord = (uid: string, landlordId: string | null, month?: string) =>
  useQuery({
    queryKey: agencyKeys.landlord(uid, landlordId ?? 'none', month),
    queryFn: () => getAgencyLandlord(landlordId!, month),
    enabled: Boolean(landlordId),
    placeholderData: (previous) => previous,
  });

export const useAgencyBranding = (uid: string) =>
  useQuery({
    queryKey: agencyKeys.branding(uid),
    queryFn: getAgencyBranding,
  });

/** "2026-12" for the current month in the browser's calendar. */
export const currentMonth = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
};

/** "December 2026" */
export const monthLabel = (month: string) => {
  const [year, mon] = month.split('-').map(Number);
  return new Date(year, mon - 1, 1).toLocaleDateString('en-KE', { month: 'long', year: 'numeric' });
};

/** The last `count` months, newest first, for the month picker. */
export const recentMonths = (count = 12) => {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  });
};
