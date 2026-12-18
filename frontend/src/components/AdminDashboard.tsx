import { greetingName } from '../../../shared/coManagerScope';
import { Fragment, useState, useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Pagination, usePagination } from '@/components/ui/pagination';
import {
  DEFAULT_SUBSCRIPTION_PLANS,
  formatPlanPrice,
  formatPlanTagline,
  getSubscriptionFeatures,
  type SubscriptionTier,
} from '../../../shared/landlordSubscription';
import { FREE_TRIAL_MONTH_OPTIONS, trialLengthLabel } from '../../../shared/freeTrial';
import { resolveMediaUrl } from '../lib/fileUrl';
import {
  provisionUser,
  resendInvitation,
  cancelLandlordInvitation,
  updateUserStatus,
  deleteUserAccount,
  updateUserRole,
  createBuilding,
  updateBuilding,
  adminDeleteBuildingCascade,
  createProperties,
  updateProperty,
  deleteProperty,
  createPlatform,
  togglePlatformStatus as togglePlatformStatusRequest,
  updateMyProfile,
  uploadFile,
} from '../lib/api';
import { UserProfile, UserRole } from '../App';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { toast } from 'sonner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import ListingVerificationPanel, { ListingVerificationSummary } from './admin/ListingVerificationPanel';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from '@/components/ui/input';
import MapPicker from './MapPicker';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  BedDouble,
  Briefcase,
  Building2,
  ChevronDown,
  CircleCheck,
  CircleX,
  ClipboardList,
  Copy,
  Download,
  EllipsisVertical,
  Eye,
  Globe,
  Home,
  ImagePlus,
  Layers,
  Loader2,
  MapPin,
  MoreHorizontal,
  Palette,
  Pencil,
  Plus,
  Search,
  ShieldHalf,
  ShieldUser,
  Trash2,
  User,
  UserCheck,
  X,
} from 'lucide-react';
import { getBrandFontOption } from '../../../shared/whitelabel';
import { useAdminDashboard, useAdminPendingInvites, useAuditLogs, useSubscriptionPlans, useSuperAdminAccounts } from '../lib/queries';
import AdminOverview from './admin/AdminOverview';
import AgencyPortfolio from './agency/AgencyPortfolio';
import AgencyStatements from './agency/AgencyStatements';
import AgencyBrandingSection from './agency/AgencyBrandingSection';
import SuperAdminRevenueView from './admin/SuperAdminRevenueView';
import SuperAdminPlansView from './admin/SuperAdminPlansView';
import UserPlanDialog, { type PlanTargetUser } from './admin/UserPlanDialog';
import SuperAdminWhitelabelDialog, {
  type WhitelabelTargetClient,
  type WhitelabelTargetPlatform,
} from './admin/SuperAdminWhitelabelDialog';
import { SuperAdminAccountFilterBar, SuperAdminAccountGate } from './admin/SuperAdminAccountFilter';
import PhotoCaptureControl from './PhotoCaptureControl';
import PropertyDescriptionPresets from './PropertyDescriptionPresets';

const formatKes = (amount: number | string | null | undefined) =>
  `KSh ${Math.round(Number(amount) || 0).toLocaleString('en-KE')}`;

const PROPERTY_TYPE_OPTIONS = [
  { id: 'residential', label: 'Home', suffix: '/mo', icon: Home },
  { id: 'commercial', label: 'Commercial', suffix: '/mo', icon: Briefcase },
  { id: 'bnb', label: 'Short stay', suffix: '/night', icon: BedDouble },
] as const;

const propertyTypeMeta = (type?: string) =>
  PROPERTY_TYPE_OPTIONS.find((item) => item.id === type) ?? PROPERTY_TYPE_OPTIONS[0];

const parseImageList = (images: unknown): string[] => {
  if (Array.isArray(images)) return images.filter((u): u is string => typeof u === 'string' && Boolean(u.trim()));
  if (typeof images === 'string') return images.split(',').map((u) => u.trim()).filter(Boolean);
  return [];
};

interface Platform {
  id: string;
  name: string;
  slug: string;
  ownerEmail: string;
  brandLogoUrl?: string | null;
  brandPrimaryColor?: string | null;
  brandSecondaryColor?: string | null;
  brandFont?: string | null;
  status: 'active' | 'suspended';
  createdAt: string;
}

interface AuditLog {
  id: string;
  userId: string;
  userEmail: string;
  action: string;
  resource: string | null;
  resourceId: string | null;
  metadata: Record<string, any> | null;
  platformId: string | null;
  createdAt: string;
}

const ACTION_COLORS: Record<string, string> = {
  LOGIN:                   'bg-violet-100 text-violet-700',
  LOGOUT:                  'bg-zinc-100 text-zinc-600',
  PROPERTY_CREATE:         'bg-blue-100 text-blue-700',
  PROPERTY_UPDATE:         'bg-sky-100 text-sky-700',
  PROPERTY_DELETE:         'bg-rose-100 text-rose-700',
  PROPERTY_VIEW:           'bg-violet-100 text-violet-700',
  BOOKING_CREATE:          'bg-indigo-100 text-indigo-700',
  BOOKING_CANCEL:          'bg-orange-100 text-orange-700',
  MAINTENANCE_CREATE:      'bg-amber-100 text-amber-700',
  MAINTENANCE_UPDATE:      'bg-yellow-100 text-yellow-700',
  PAYMENT_MARK_PAID:       'bg-purple-100 text-purple-700',
  TENANT_INVITE:           'bg-pink-100 text-pink-700',
  BUILDING_CREATE:         'bg-cyan-100 text-cyan-700',
  PROFILE_UPDATE:          'bg-purple-100 text-purple-700',
  ADMIN_IMPERSONATE_START: 'bg-amber-200 text-amber-900',
  ADMIN_IMPERSONATE_END:   'bg-zinc-200 text-zinc-700',
};

interface AdminDashboardProps {
  sharedPortfolio?: boolean;
  profile: UserProfile;
  onImpersonate?: (user: UserProfile) => void;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  superAdminAccountIds?: string[];
  onChangeSuperAdminAccountIds?: (ids: string[]) => void;
}

const TAB_TITLES: Record<string, { title: string; description: string }> = {
  dashboard: { title: 'Overview', description: 'How things are going across your properties and users.' },
  registered: { title: 'Users', description: 'Everyone with an account. Search, change roles or suspend access.' },
  pending: { title: 'Pending invites', description: "People you've invited who haven't set up their account yet." },
  properties: { title: 'Properties', description: 'Every unit and building, with its landlord and status.' },
  revenue: { title: 'Revenue & accounts', description: 'Self-registered vs created users, subscription earnings, receipts, and renewal reminders.' },
  plans: { title: 'Plans & pricing', description: 'Update prepaid prices, unit limits, building limits, and add custom plans for landlords & property managers.' },
  platforms: { title: 'Platforms', description: 'Separate workspaces for agencies and their landlords.' },
  verification: { title: 'Listing verification', description: 'Check new listings before they appear on the homepage.' },
  audit: { title: 'Activity log', description: 'A record of important actions, newest first.' },
  // Agency (Pro Plus property manager) pages
  landlords: { title: 'Landlords', description: 'The owners you manage for, with their units, rent and repairs.' },
  statements: { title: 'Owner statements', description: 'Monthly statements for each owner, ready to download.' },
  branding: { title: 'Branding', description: 'Your agency name, logo and colour.' },
};

/** An agency's home is its portfolio rather than the platform overview. */
const AGENCY_HOME_TITLE = { title: 'Portfolio', description: 'Your landlords, units and rent at a glance.' };
const AGENCY_TABS = ['landlords', 'statements', 'branding'];

export default function AdminDashboard({
  sharedPortfolio = false,
  profile,
  onImpersonate,
  activeTab,
  setActiveTab,
  superAdminAccountIds,
  onChangeSuperAdminAccountIds,
}: AdminDashboardProps) {
  const queryClient = useQueryClient();
  const { data: livePlans = DEFAULT_SUBSCRIPTION_PLANS } = useSubscriptionPlans();
  const isSuperAdminScoped = Boolean(profile.isSuperAdmin && onChangeSuperAdminAccountIds);
  const isAgencyManager = profile.role === 'admin' && !profile.isAdmin && !profile.isSuperAdmin;
  const selectedAccountIds = superAdminAccountIds ?? [];
  const selectedAccountIdsKey = selectedAccountIds.join(',');
  // Platform-wide aggregate is supported on the backend when no individual account is selected,
  // so Superadmins see live numbers immediately without a blocking gate.
  const needsAccountSelection = false;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [buildings, setBuildings] = useState<any[]>([]);
  const buildingPager = usePagination(buildings, 10);
  const busyRef = useRef(false);
  const guard = <A extends unknown[]>(key: string, fn: (...args: A) => Promise<unknown>) => async (...args: A) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusyAction(key);
    try {
      await fn(...args);
    } finally {
      busyRef.current = false;
      setBusyAction(null);
    }
  };
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [invitations, setInvitations] = useState<any[]>([]);
  const [properties, setProperties] = useState<any[]>([]);
  const [rentPayments, setRentPayments] = useState<any[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);

  // Platform selection for SuperAdmins
  const [selectedPlatformId, setSelectedPlatformId] = useState<string>('all');
  const [isAddPlatformOpen, setIsAddPlatformOpen] = useState(false);
  const [newPlatform, setNewPlatform] = useState({ name: '', slug: '', ownerEmail: '', ownerPassword: '' });
  const [provisionedPlatform, setProvisionedPlatform] = useState<Platform | null>(null);
  const [showPlatformPassword, setShowPlatformPassword] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [userPage, setUserPage] = useState(1);
  const usersPerPage = 10;
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [inviteSearch, setInviteSearch] = useState('');
  const [invitePage, setInvitePage] = useState(1);
  const [adminPropertySearch, setAdminPropertySearch] = useState('');
  const [adminPropertyStatusFilter, setAdminPropertyStatusFilter] = useState<'all' | 'available' | 'rented' | 'booked'>('all');
  const [adminPropertyPage, setAdminPropertyPage] = useState(1);
  const [expandedBuildingIds, setExpandedBuildingIds] = useState<string[]>([]);
  const [inspectingProperty, setInspectingProperty] = useState<any | null>(null);
  const addImageInputRef = useRef<HTMLInputElement>(null);
  const editImageInputRef = useRef<HTMLInputElement>(null);
  const [platformSearch, setPlatformSearch] = useState('');
  const [platformPage, setPlatformPage] = useState(1);
  const [whitelabelOpen, setWhitelabelOpen] = useState(false);
  const [whitelabelPlatform, setWhitelabelPlatform] = useState<WhitelabelTargetPlatform | null>(null);
  const [whitelabelClient, setWhitelabelClient] = useState<WhitelabelTargetClient | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditLogPage, setAuditLogPage] = useState(1);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);

  // Admin capabilities states
  const [isInviteUserOpen, setIsInviteUserOpen] = useState(false);
  const [planTarget, setPlanTarget] = useState<PlanTargetUser | null>(null);
  const [inviteForm, setInviteForm] = useState<{ 
    email: string; 
    displayName: string; 
    password?: string; 
    role: UserRole;
    rentRouting?: 'admin' | 'direct';
    rentPayoutMethod?: 'cash' | 'mpesa' | 'bank';
    mpesaSettlementPhone?: string;
    subscriptionTier?: SubscriptionTier;
    subscriptionBilling?: 'monthly' | 'quarterly' | 'yearly';
    /** Super admin: property manager (agency) account. */
    propertyManager?: boolean;
    complimentary?: boolean;
    /** With `complimentary`: "" = free forever, otherwise free-trial months. */
    trialMonths?: string;
    /** "" = plan default, "0" = unlimited. */
    unitLimit?: string;
    buildingLimit?: string;
  }>({ 
    email: '', 
    displayName: '', 
    password: '', 
    role: profile.role === 'landlord' ? 'tenant' : 'landlord',
    rentRouting: 'admin',
    rentPayoutMethod: 'mpesa',
    mpesaSettlementPhone: '',
    subscriptionTier: 'pro',
    subscriptionBilling: 'monthly',
  });
  const [isAddPropertyOpen, setIsAddPropertyOpen] = useState(false);
  const [propertyForm, setPropertyForm] = useState({ title: '', description: '', type: 'residential', price: '', location: '', landlordId: '', images: '' });
  const [isAddBuildingOpen, setIsAddBuildingOpen] = useState(false);
  const [isEditBuildingOpen, setIsEditBuildingOpen] = useState(false);
  const [isBulkAddOpen, setIsBulkAddOpen] = useState(false);
  const [buildingForm, setBuildingForm] = useState({ name: '', address: '', landlordId: '', latitude: null as number | null, longitude: null as number | null });
  const [editBuildingForm, setEditBuildingForm] = useState({ id: '', name: '', address: '', latitude: null as number | null, longitude: null as number | null });
  const [bulkAddForm, setBulkAddForm] = useState({
    landlordId: '',
    buildingId: 'none',
    type: 'residential' as 'residential' | 'commercial' | 'bnb',
    price: '',
    prefix: '',
    startNumber: 1,
    count: 10,
    amenities: '',
    images: '',
  });
  const [isUpdateRoleOpen, setIsUpdateRoleOpen] = useState(false);
  const [selectedUserForRole, setSelectedUserForRole] = useState<any>(null);
  const [updateRoleForm, setUpdateRoleForm] = useState({ role: 'landlord' });
  
  // Property administration states
  const [selectedPropertyToAssign, setSelectedPropertyToAssign] = useState<string | null>(null);
  const [assignLandlordId, setAssignLandlordId] = useState<string>('');
  const [isAssignLandlordOpen, setIsAssignLandlordOpen] = useState(false);
  const [editingProperty, setEditingProperty] = useState<any>(null);
  const [isEditPropertyOpen, setIsEditPropertyOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [adminProfile, setAdminProfile] = useState({
    displayName: profile.displayName || '',
    phone: profile.phone || '',
    address: profile.address || '',
    avatarUrl: profile.avatarUrl || '',
  });

  // Audit log state (SuperAdmin only)
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [auditUserId, setAuditUserId] = useState<string>('all');

  const auditLogsQuery = useAuditLogs({ uid: profile.uid, userId: auditUserId }, Boolean(profile.isSuperAdmin));
  const auditLoading = auditLogsQuery.isFetching;
  useEffect(() => {
    if (auditLogsQuery.data) setAuditLogs(auditLogsQuery.data as AuditLog[]);
  }, [auditLogsQuery.data]);
  useEffect(() => {
    if (auditLogsQuery.error) console.error('Failed to load audit logs:', auditLogsQuery.error);
  }, [auditLogsQuery.error]);

  // Polls the consolidated admin dashboard endpoint (TanStack Query, keyed by viewer uid
  // and platform scope) — replaces the old five-table Supabase Realtime channel.
  // Filtering (platform scope, admin-vs-superadmin reach) is applied server-side; see
  // /admin/dashboard in app.ts. Query data is copied into local state because handlers
  // below update it optimistically.
  const dashboardPlatformId = profile.isSuperAdmin ? (selectedPlatformId === 'all' ? undefined : selectedPlatformId) : undefined;
  const superAdminAccountsQuery = useSuperAdminAccounts(profile.uid, isSuperAdminScoped);
  const accountLookup = new Map((superAdminAccountsQuery.data ?? []).map((acc) => [acc.uid, acc]));
  const pendingInvitesQuery = useAdminPendingInvites(
    {
      uid: profile.uid,
      platformId: dashboardPlatformId,
      accountIds: isSuperAdminScoped && selectedAccountIds.length > 0 ? selectedAccountIds : undefined,
    },
    activeTab === 'pending',
  );
  useEffect(() => {
    setInvitePage(1);
  }, [selectedAccountIdsKey, dashboardPlatformId]);

  const {
    data: dashboardData,
    error: dashboardError,
    errorUpdatedAt: dashboardErrorAt,
  } = useAdminDashboard({ uid: profile.uid, viewerPlatformId: profile.platformId, platformId: dashboardPlatformId });

  // A scope change shows the loading state until that scope's data arrives (as before).
  useEffect(() => {
    if (!dashboardData && !dashboardError) setLoading(true);
  }, [profile.uid, profile.platformId, dashboardPlatformId]);

  useEffect(() => {
    if (!dashboardData) return;
    setUsers(dashboardData.users as UserProfile[]);
    setUserPage(1);
    setProperties(dashboardData.properties);
    setInvitations(dashboardData.invitations);
    setRentPayments(dashboardData.payments);
    setBuildings(dashboardData.buildings);
    if (profile.isSuperAdmin) setPlatforms(dashboardData.platforms as Platform[]);
    setLoading(false);
  }, [dashboardData]);

  useEffect(() => {
    if (!dashboardError) return;
    console.error('Admin dashboard fetch failed:', dashboardError);
    toast.error('Could not load dashboard data');
    setLoading(false);
  }, [dashboardError, dashboardErrorAt]);

  const handleUpdateRoleImpl = async () => {
    if (!selectedUserForRole) return;
    try {
      const updated = await updateUserRole(selectedUserForRole.uid, updateRoleForm.role as any);
      setUsers(prev => prev.map(u => u.uid === updated.uid ? (updated as UserProfile) : u));
      toast.success('Role updated successfully');
      setIsUpdateRoleOpen(false);
      setSelectedUserForRole(null);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handlePauseAccountImpl = async (u: any) => {
    if (u.isSuperAdmin) {
      toast.error('Super admin accounts cannot be paused.');
      return;
    }
    const newStatus = u.status === 'suspended' ? 'active' : 'suspended';
    try {
      await updateUserStatus(u.uid, newStatus);
      toast.success(`Account ${newStatus === 'suspended' ? 'paused' : 'unpaused'} successfully`);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleDeleteAccountImpl = async (u: any) => {
    if (u.isSuperAdmin) {
      toast.error('Super admin accounts cannot be deleted.');
      return;
    }
    if (!window.confirm(`Are you sure you want to permanently delete ${u.displayName}?`)) return;
    try {
      await deleteUserAccount(u.uid);
      toast.success('Account deleted successfully');
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleBulkDeleteUsersImpl = async () => {
    const deletableIds = selectedUserIds.filter((uid) => !users.find((u) => u.uid === uid)?.isSuperAdmin);
    if (deletableIds.length === 0) return;
    if (!window.confirm(`Are you sure you want to permanently delete ${deletableIds.length} users?`)) return;
    try {
      await Promise.all(deletableIds.map(uid => deleteUserAccount(uid)));
      toast.success(`${deletableIds.length} accounts deleted successfully`);
      setSelectedUserIds([]);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleBulkPauseUsersImpl = async () => {
    const targetIds = selectedUserIds.filter((uid) => !users.find((u) => u.uid === uid)?.isSuperAdmin);
    if (targetIds.length === 0) return;
    try {
      await Promise.all(
        targetIds.map(uid => {
          const user = users.find(u => u.uid === uid);
          if (user) {
            const newStatus = user.status === 'suspended' ? 'active' : 'suspended';
            return updateUserStatus(uid, newStatus);
          }
          return Promise.resolve();
        })
      );
      toast.success(`${targetIds.length} accounts paused/unpaused successfully`);
      setSelectedUserIds([]);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const escapeCsvCell = (value: unknown) => {
    const raw = String(value ?? '');
    const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
    return `"${safe.replace(/"/g, '""')}"`;
  };

  const handleBulkExportUsers = () => {
    const targetUsers = selectedUserIds.length > 0
      ? users.filter(u => selectedUserIds.includes(u.uid))
      : filteredUsers;
    if (targetUsers.length === 0) {
      toast.info('No users to export.');
      return;
    }
    const csvContent = [
      ['Email', 'Display Name', 'Role', 'Status'].map(escapeCsvCell).join(','),
      ...targetUsers.map(u => [u.email, u.displayName, u.role, u.status || 'active'].map(escapeCsvCell).join(','))
    ].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `users_export_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`${targetUsers.length} ${targetUsers.length === 1 ? 'user' : 'users'} exported.`);
    setSelectedUserIds([]);
  };

  const toggleUserSelection = (uid: string) => {
    const target = users.find((u) => u.uid === uid);
    if (target?.isSuperAdmin) return;
    setSelectedUserIds(prev => prev.includes(uid) ? prev.filter(id => id !== uid) : [...prev, uid]);
  };

  const toggleAllUsers = () => {
    const selectableUids = filteredUsers.filter((u) => !u.isSuperAdmin).map((u) => u.uid);
    if (selectedUserIds.length === selectableUids.length && selectableUids.length > 0) {
      setSelectedUserIds([]);
    } else {
      setSelectedUserIds(selectableUids);
    }
  };


  const [resendingEmail, setResendingEmail] = useState<string | null>(null);
  const [cancellingInviteEmail, setCancellingInviteEmail] = useState<string | null>(null);
  const handleResendInvite = async (email: string) => {
    setResendingEmail(email);
    try {
      await resendInvitation(email);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'pending-invites'] });
      toast.success(`New invite sent to ${email}. The link expires in 7 days.`);
    } catch (error: any) {
      toast.error(error.message || 'Could not resend the invite.');
    } finally {
      setResendingEmail(null);
    }
  };

  const handleCancelPendingInvite = async (email: string) => {
    if (!window.confirm(`Cancel the pending invitation for ${email}? Their setup link will stop working.`)) return;
    setCancellingInviteEmail(email);
    try {
      await cancelLandlordInvitation(email);
      setInvitations((prev) => prev.filter((i) => String(i.email || '').toLowerCase() !== email.toLowerCase()));
      await queryClient.invalidateQueries({ queryKey: ['admin', 'pending-invites'] });
      await queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });
      toast.success(`Invitation for ${email} cancelled.`);
    } catch (error: any) {
      toast.error(error.message || 'Could not cancel the invite.');
    } finally {
      setCancellingInviteEmail(null);
    }
  };

  const handleInviteUserImpl = async () => {
    if (!inviteForm.email || !inviteForm.displayName) {
      toast.error("Please fill in all required fields.");
      return;
    }
    try {
      const targetPlatformId = profile.isSuperAdmin ? (selectedPlatformId === 'all' ? null : selectedPlatformId) : profile.platformId;
      
      const result = await provisionUser({
        email: inviteForm.email.toLowerCase(),
        displayName: inviteForm.displayName,
        role: inviteForm.role,
        platformId: targetPlatformId,
        landlordId: profile.uid,
        mustChangePassword: true,
        // A property manager collects their own rent.
        rentRouting: inviteForm.role === 'landlord' ? (inviteForm.propertyManager ? 'direct' : inviteForm.rentRouting) : undefined,
        rentPayoutMethod: inviteForm.role === 'landlord' && inviteForm.rentRouting === 'direct' ? inviteForm.rentPayoutMethod : undefined,
        mpesaSettlementPhone: inviteForm.role === 'landlord' && inviteForm.rentRouting === 'direct' ? inviteForm.mpesaSettlementPhone : undefined,
        subscriptionTier: profile.isSuperAdmin && inviteForm.role === 'landlord' ? inviteForm.subscriptionTier : undefined,
        ...(profile.isSuperAdmin && inviteForm.role === 'landlord'
          ? {
              propertyManager: Boolean(inviteForm.propertyManager),
              complimentary: Boolean(inviteForm.complimentary),
              trialMonths: inviteForm.complimentary && inviteForm.trialMonths ? Number(inviteForm.trialMonths) : undefined,
              customUnitLimit: inviteForm.unitLimit?.trim() ? Math.max(0, Math.floor(Number(inviteForm.unitLimit) || 0)) : undefined,
              customBuildingLimit: inviteForm.buildingLimit?.trim() ? Math.max(0, Math.floor(Number(inviteForm.buildingLimit) || 0)) : undefined,
            }
          : {}),
        subscriptionBilling:
          profile.isSuperAdmin && inviteForm.role === 'landlord' && inviteForm.subscriptionTier && inviteForm.subscriptionTier !== 'free'
            ? inviteForm.subscriptionBilling
            : undefined,
      });

      if (result.invitation) {
        setInvitations(prev => {
          const exists = prev.some(i => i.email.toLowerCase() === result.email.toLowerCase());
          if (exists) {
            return prev.map(i => i.email.toLowerCase() === result.email.toLowerCase() ? result.invitation : i);
          }
          return [...prev, result.invitation];
        });
      }

      void queryClient.invalidateQueries({ queryKey: ['admin', 'pending-invites'] });
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] });

      toast.success(`Invitation sent to ${result.email}`);
      setIsInviteUserOpen(false);
      setInviteForm({
        propertyManager: false,
        complimentary: false,
        trialMonths: '',
        unitLimit: '',
        buildingLimit: '',
        email: '',
        displayName: '',
        password: '',
        role: 'landlord',
        rentRouting: 'admin',
        rentPayoutMethod: 'mpesa',
        mpesaSettlementPhone: '',
        subscriptionTier: 'pro',
        subscriptionBilling: 'monthly',
      });
    } catch (err: any) {
      toast.error(err.message || "Failed to create user");
    }
  };

  const handleAddBuildingImpl = async () => {
    if (!buildingForm.name || !buildingForm.landlordId) {
      toast.error("Please fill in all required fields.");
      return;
    }
    try {
      const targetPlatformId = profile.isSuperAdmin ? (selectedPlatformId === 'all' ? null : selectedPlatformId) : profile.platformId;
      const created = await createBuilding({
        name: buildingForm.name,
        address: buildingForm.address,
        latitude: buildingForm.latitude,
        longitude: buildingForm.longitude,
        landlordId: buildingForm.landlordId,
        platformId: targetPlatformId,
      });
      setBuildings(prev => [...prev, created]);
      toast.success("Building added successfully!");
      setIsAddBuildingOpen(false);
      setBuildingForm({ name: '', address: '', landlordId: '', latitude: null, longitude: null });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleUpdateBuildingImpl = async () => {
    if (!editBuildingForm.name) return;
    try {
      const updated = await updateBuilding(editBuildingForm.id, {
        name: editBuildingForm.name,
        address: editBuildingForm.address,
        latitude: editBuildingForm.latitude,
        longitude: editBuildingForm.longitude,
      });
      setBuildings(prev => prev.map(b => b.id === editBuildingForm.id ? updated : b));
      toast.success('Building updated');
      setIsEditBuildingOpen(false);
    } catch (err: any) {
      toast.error(err.message || "Failed to update asset group");
    }
  };

  // Server-side cascade: also deletes every property in the building and the accounts
  // of any tenants assigned to them — see /admin/buildings/:id in app.ts.
  const handleDeleteBuildingImpl = async (id: string) => {
    if (!confirm("Are you sure you want to delete this asset group? ALL units inside and their associated tenant accounts will be PERMANENTLY deleted.")) return;
    try {
      await adminDeleteBuildingCascade(id);
      setBuildings(prev => prev.filter(b => b.id !== id));
      setProperties(prev => prev.filter(p => p.buildingId !== id));
      toast.success('Building, its units and tenant accounts deleted');
    } catch (err: any) {
      toast.error(err.message || "Failed to delete asset group");
    }
  };

  const handleAddPropertyImpl = async () => {
    if (!propertyForm.title || !propertyForm.price || !propertyForm.location || !propertyForm.landlordId) {
      toast.error("Please fill in all required fields.");
      return;
    }

    // Check landlord subscription limit
    const landlord = users.find(u => u.uid === propertyForm.landlordId);
    if (landlord) {
      const landlordPropertiesCount = properties.filter(p => p.landlordId === landlord.uid).length;
      const features = getSubscriptionFeatures(landlord);
      if (features.maxListings != null && landlordPropertiesCount >= features.maxListings) {
        toast.error(`Landlord ${landlord.displayName} has reached their plan limit of ${features.maxListings} listings.`);
        return;
      }
    }

    try {
      const targetPlatformId = profile.isSuperAdmin ? (selectedPlatformId === 'all' ? null : selectedPlatformId) : profile.platformId;
      if (!targetPlatformId && profile.isSuperAdmin && selectedPlatformId === 'all') {
        toast.error("Please select a specific platform before adding a property.");
        return;
      }
      const imagesArr = propertyForm.images ? propertyForm.images.split(',').map(url => url.trim()).filter(url => url) : [];
      const created = await createProperties(
        [{
          title: propertyForm.title,
          description: propertyForm.description,
          type: propertyForm.type,
          price: Number(propertyForm.price),
          location: propertyForm.location,
          images: imagesArr,
        }],
        propertyForm.landlordId,
        targetPlatformId,
      );
      setProperties(prev => [...prev, ...created]);
      toast.success("Property added successfully!");
      setIsAddPropertyOpen(false);
      setPropertyForm({ title: '', description: '', type: 'residential', price: '', location: '', landlordId: '', images: '' });
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleBulkAddPropertiesImpl = async () => {
    if (!bulkAddForm.landlordId) {
      toast.error('Please select a landlord');
      return;
    }

    // Check landlord subscription limit
    const landlord = users.find(u => u.uid === bulkAddForm.landlordId);
    if (landlord) {
      const landlordPropertiesCount = properties.filter(p => p.landlordId === landlord.uid).length;
      const features = getSubscriptionFeatures(landlord);
      if (features.maxListings != null && landlordPropertiesCount + bulkAddForm.count > features.maxListings) {
        toast.error(`Landlord ${landlord.displayName} can only add ${features.maxListings - landlordPropertiesCount} more units on their current plan.`);
        return;
      }
    }

    if (bulkAddForm.buildingId === 'none') {
      toast.error('Please select a building');
      return;
    }
    const building = buildings.find(b => b.id === bulkAddForm.buildingId);
    if (!building) return;

    try {
      const targetPlatformId = profile.isSuperAdmin ? (selectedPlatformId === 'all' ? null : selectedPlatformId) : profile.platformId;
      if (!targetPlatformId && profile.isSuperAdmin && selectedPlatformId === 'all') {
        toast.error("Please select a specific platform before adding properties.");
        return;
      }
      
      const inserts = [];
      for (let i = 0; i < bulkAddForm.count; i++) {
        const unitNum = `${bulkAddForm.prefix}${Number(bulkAddForm.startNumber) + i}`;
        inserts.push({
          buildingId: bulkAddForm.buildingId,
          unitNumber: unitNum,
          title: `${building.name} - ${unitNum}`,
          description: `Bulk created ${bulkAddForm.type} unit in ${building.name}.`,
          type: bulkAddForm.type,
          price: Number(bulkAddForm.price),
          location: building.address,
          amenities: bulkAddForm.amenities.split(',').map(a => a.trim()).filter(a => a),
          images: bulkAddForm.images.split(',').map(url => url.trim()).filter(url => url),
        });
      }
      const created = await createProperties(inserts, bulkAddForm.landlordId, targetPlatformId);
      setProperties(prev => [...prev, ...created]);

      toast.success(`Successfully created ${bulkAddForm.count} units!`);
      setIsBulkAddOpen(false);
      setBulkAddForm({ landlordId: '', buildingId: 'none', type: 'residential', price: '', prefix: '', startNumber: 1, count: 10, amenities: '', images: '' });
    } catch (error) {
      toast.error('Failed to create units in bulk');
    }
  };

  const handleImageUploadFiles = async (files: File[]) => {
    if (!files.length) return;

    setIsUploading(true);
    const uploadedUrls: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = file.name.split('.').pop() || 'jpg';
        const { url } = await uploadFile(file, `${Date.now()}-${i}.${ext}`);
        uploadedUrls.push(url);
      }

      setPropertyForm(prev => ({
        ...prev,
        images: [...(prev.images || '').split(',').map((x) => x.trim()).filter(Boolean), ...uploadedUrls].join(', ')
      }));
      toast.success(uploadedUrls.length === 1 ? 'Photo uploaded' : `${uploadedUrls.length} photos uploaded`);
    } catch {
      toast.error('Upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  const handleEditImageUploadFiles = async (files: File[]) => {
    if (!files.length) return;

    setIsUploading(true);
    const uploadedUrls: string[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const ext = file.name.split('.').pop() || 'jpg';
        const { url } = await uploadFile(file, `${Date.now()}-${i}.${ext}`);
        uploadedUrls.push(url);
      }

      setEditingProperty((prev: any) => {
        if (!prev) return null;
        return {
          ...prev,
          images: [...parseImageList(prev.images), ...uploadedUrls]
        };
      });
      toast.success(uploadedUrls.length === 1 ? 'Photo uploaded' : `${uploadedUrls.length} photos uploaded`);
    } catch {
      toast.error('Upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDeletePropertyImpl = async (id: string) => {
    if (!window.confirm("Are you sure you want to delete this property?")) return;
    try {
      await deleteProperty(id);
      toast.success("Property deleted successfully!");
      setProperties(prev => prev.filter(p => p.id !== id));
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleAssignPropertyLandlordImpl = async () => {
    if (!selectedPropertyToAssign || !assignLandlordId) return;
    try {
      await updateProperty(selectedPropertyToAssign, { landlordId: assignLandlordId });
      toast.success("Landlord assigned successfully!");
      setProperties(prev => prev.map(p => p.id === selectedPropertyToAssign ? { ...p, landlordId: assignLandlordId } : p));
      setIsAssignLandlordOpen(false);
      setSelectedPropertyToAssign(null);
      setAssignLandlordId('');
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleUpdatePropertyImpl = async () => {
    if (!editingProperty) return;
    try {
      const { id, ...data } = editingProperty;
      const payload = {
        title: data.title,
        description: data.description,
        type: data.type,
        price: Number(data.price),
        location: data.location,
        landlordId: data.landlordId,
        images: Array.isArray(data.images) ? data.images : (data.images || '').split(',').map((url: any) => url.trim()).filter((url: any) => url)
      };
      await updateProperty(id, payload);
      toast.success("Property updated successfully!");
      setProperties(prev => prev.map(p => p.id === id ? { ...p, ...payload } : p));
      setIsEditPropertyOpen(false);
      setEditingProperty(null);
    } catch (err: any) {
      toast.error(err.message);
    }
  };

  const handleAddPlatform = async () => {
    if (!newPlatform.name || !newPlatform.slug || !newPlatform.ownerEmail) {
      toast.error("Please fill in all required fields.");
      return;
    }
    try {
      // Server creates the platform + the admin invitation linked to it in one step.
      const createdPlat = await createPlatform({
        name: newPlatform.name,
        slug: newPlatform.slug,
        ownerEmail: newPlatform.ownerEmail.toLowerCase(),
      }) as Platform;

      try {
        await provisionUser({
          email: newPlatform.ownerEmail.toLowerCase(),
          displayName: `${newPlatform.name} Owner`,
          role: 'admin',
          platformId: createdPlat.id,
          mustChangePassword: true,
        });
      } catch (signUpError: any) {
        console.error('Master Admin auth registration error:', signUpError);
        toast.error(`Auth creation failed: ${signUpError.message}`);
      }

      toast.success(`Platform created. Invitation sent to ${newPlatform.ownerEmail.toLowerCase()}`);

      // Update local state synchronously to react instantly
      setPlatforms(prev => [...prev, createdPlat]);
      setProvisionedPlatform(createdPlat);
      setIsAddPlatformOpen(false);
      setNewPlatform({ name: '', slug: '', ownerEmail: '', ownerPassword: '' });
    } catch (error: any) {
      toast.error(error.message);
    }
  };

  const handleUpdateProfileImpl = async () => {
    try {
      await updateMyProfile(adminProfile);
      toast.success("Profile updated");
      setIsProfileOpen(false);
    } catch (error) {
      toast.error("Failed to update profile");
    }
  };

  const handleAvatarUploadFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setIsUploading(true);
    try {
      const { url } = await uploadFile(file, file.name, 'avatar');
      setAdminProfile((prev) => ({ ...prev, avatarUrl: url }));
      toast.success('Photo ready. Save changes to update.');
    } catch {
      toast.error('Failed to upload profile picture');
    } finally {
      setIsUploading(false);
    }
  };

  const togglePlatformStatus = async (id: string, currentStatus: string, platformName?: string) => {
    const newStatus = currentStatus === 'active' ? 'suspended' : 'active';
    if (
      newStatus === 'suspended' &&
      !window.confirm(`Suspend ${platformName ? `"${platformName}"` : 'this platform'}? Landlords and tenants under it will lose access until reactivated.`)
    ) {
      return;
    }
    try {
      await togglePlatformStatusRequest(id, newStatus);
      setPlatforms(prev => prev.map(p => p.id === id ? { ...p, status: newStatus as Platform['status'] } : p));
      toast.success(`Platform ${newStatus}`);
    } catch (error: any) {
      toast.error(error.message);
    }
  };

  const exportAuditCSV = () => {
    const rows = filteredAudits.map(l => [
      new Date(l.createdAt).toISOString(),
      l.userEmail || 'system',
      l.action,
      l.resource ?? '',
      l.resourceId ?? '',
      JSON.stringify(l.metadata ?? {}),
    ]);
    const header = ['Timestamp', 'User Email', 'Action', 'Resource', 'Resource ID', 'Metadata'];
    const csv = [header, ...rows].map(r => r.map(escapeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `audit-log-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // One request at a time from this screen's buttons: repeat clicks are ignored while busy.
  const handleUpdateRole = guard('handleUpdateRole', handleUpdateRoleImpl);
  const handlePauseAccount = guard('handlePauseAccount', handlePauseAccountImpl);
  const handleDeleteAccount = guard('handleDeleteAccount', handleDeleteAccountImpl);
  const handleBulkDeleteUsers = guard('handleBulkDeleteUsers', handleBulkDeleteUsersImpl);
  const handleBulkPauseUsers = guard('handleBulkPauseUsers', handleBulkPauseUsersImpl);
  const handleInviteUser = guard('handleInviteUser', handleInviteUserImpl);
  const handleAddBuilding = guard('handleAddBuilding', handleAddBuildingImpl);
  const handleUpdateBuilding = guard('handleUpdateBuilding', handleUpdateBuildingImpl);
  const handleDeleteBuilding = guard('handleDeleteBuilding', handleDeleteBuildingImpl);
  const handleAddProperty = guard('handleAddProperty', handleAddPropertyImpl);
  const handleBulkAddProperties = guard('handleBulkAddProperties', handleBulkAddPropertiesImpl);
  const handleDeleteProperty = guard('handleDeleteProperty', handleDeletePropertyImpl);
  const handleAssignPropertyLandlord = guard('handleAssignPropertyLandlord', handleAssignPropertyLandlordImpl);
  const handleUpdateProperty = guard('handleUpdateProperty', handleUpdatePropertyImpl);
  const handleUpdateProfile = guard('handleUpdateProfile', handleUpdateProfileImpl);

  if (loading && platforms.length === 0 && users.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 gap-4">
        <div className="relative">
          <div className="absolute inset-0 rounded-2xl bg-zinc-100/80 blur-lg animate-pulse scale-150" />
          <img src="/bomalog.webp" alt="myboma" className="relative h-12 w-12 object-contain rounded-xl animate-logo-reveal" width="48" height="48" />
        </div>
        <p className="text-sm text-zinc-500">Loading…</p>
      </div>
    );
  }


  // Pagination calculations - User Registry
  const filteredUsers = users.filter(u => {
    const search = userSearch.toLowerCase();
    const platName = platforms.find(p => p.id === u.platformId)?.name || 'No platform';
    const matchesSearch = (
      (u.displayName || '').toLowerCase().includes(search) ||
      (u.email || '').toLowerCase().includes(search) ||
      (u.role || '').toLowerCase().includes(search) ||
      platName.toLowerCase().includes(search)
    );
    const matchesRole = userRoleFilter === 'all' || u.role === userRoleFilter;
    return matchesSearch && matchesRole;
  });
  const indexOfLastUser = userPage * usersPerPage;
  const indexOfFirstUser = indexOfLastUser - usersPerPage;
  const currentUsers = filteredUsers.slice(indexOfFirstUser, indexOfLastUser);
  const totalUserPages = Math.ceil(filteredUsers.length / usersPerPage);

  // Pagination calculations - Invitations (Awaiting Auth)
  const pendingSource = isSuperAdminScoped
    ? (pendingInvitesQuery.data ?? [])
    : (pendingInvitesQuery.data ?? invitations);
  const filteredInvs = pendingSource.filter(inv => {
    const search = inviteSearch.toLowerCase();
    const platName = platforms.find(p => p.id === inv.platformId)?.name || 'No platform';
    const inviter = inv.landlordId ? accountLookup.get(inv.landlordId) : undefined;
    const inviterLabel = inviter ? `${inviter.displayName} ${inviter.email}` : '';
    return (
      (inv.displayName || '').toLowerCase().includes(search) ||
      (inv.email || '').toLowerCase().includes(search) ||
      (inv.role || '').toLowerCase().includes(search) ||
      platName.toLowerCase().includes(search) ||
      inviterLabel.toLowerCase().includes(search)
    );
  });
  const totalInvitePages = Math.ceil(filteredInvs.length / 10);
  const paginatedInvs = filteredInvs.slice(
    (invitePage - 1) * 10,
    invitePage * 10
  );

  // Pagination calculations - Properties Assets
  const propertyStatusCounts = {
    all: properties.length,
    available: properties.filter((p) => p.status === 'available').length,
    rented: properties.filter((p) => p.status === 'rented').length,
    booked: properties.filter((p) => p.status === 'booked').length,
  };
  const filteredProps = properties.filter(p => {
    if (adminPropertyStatusFilter !== 'all' && p.status !== adminPropertyStatusFilter) return false;
    const search = adminPropertySearch.toLowerCase();
    if (!search) return true;
    const platName = platforms.find(plat => plat.id === p.platformId)?.name || '';
    const landlordName = users.find(u => u.uid === p.landlordId)?.displayName || '';
    return (
      (p.title || '').toLowerCase().includes(search) ||
      (p.location || '').toLowerCase().includes(search) ||
      String(p.price || '').includes(search) ||
      (p.status || '').toLowerCase().includes(search) ||
      landlordName.toLowerCase().includes(search) ||
      platName.toLowerCase().includes(search)
    );
  });
  // A building with several units is one row; its units show when the row is opened.
  type AdminPropertyListRow =
    | { kind: 'unit'; unit: any }
    | { kind: 'building'; id: string; building: any; units: any[] };
  const adminPropertyRows: AdminPropertyListRow[] = (() => {
    const unitsByBuilding = new Map<string, any[]>();
    for (const p of filteredProps) {
      if (!p.buildingId || !buildings.some((b) => b.id === p.buildingId)) continue;
      unitsByBuilding.set(p.buildingId, [...(unitsByBuilding.get(p.buildingId) ?? []), p]);
    }
    const rows: AdminPropertyListRow[] = [];
    const seen = new Set<string>();
    for (const p of filteredProps) {
      const group = p.buildingId ? unitsByBuilding.get(p.buildingId) : undefined;
      if (!group || group.length < 2) {
        rows.push({ kind: 'unit', unit: p });
      } else if (!seen.has(p.buildingId)) {
        seen.add(p.buildingId);
        rows.push({ kind: 'building', id: p.buildingId, building: buildings.find((b) => b.id === p.buildingId), units: group });
      }
    }
    return rows;
  })();
  const totalAdminPropertyPages = Math.ceil(adminPropertyRows.length / 10);
  const paginatedPropertyRows = adminPropertyRows.slice(
    (adminPropertyPage - 1) * 10,
    adminPropertyPage * 10
  );

  const renderAdminUnitRow = (p: any, nested = false) => {
                    const typeInfo = propertyTypeMeta(p.type);
                    const TypeIcon = typeInfo.icon;
                    const coverUrl = parseImageList(p.images)[0];
                    const landlord = users.find((u) => u.uid === p.landlordId);
                    const platformName = platforms.find((plat) => plat.id === p.platformId)?.name;

                    return (
                      <TableRow
                        key={p.id}
                        onClick={() => setInspectingProperty(p)}
                        className={`group cursor-pointer ${nested ? 'bg-zinc-50/70 dark:bg-white/[0.02]' : ''}`}
                      >
                        <TableCell className={`py-3 sm:px-5 ${nested ? 'pl-9 sm:pl-12' : 'px-4'}`}>
                          <div className="flex items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[#1C2B33]/[0.08] bg-[#F0F2F5] text-[#5F6C7B] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-slate-300">
                              {coverUrl ? (
                                <img src={resolveMediaUrl(coverUrl)} alt="" className="h-full w-full object-cover" loading="lazy" />
                              ) : (
                                <TypeIcon className="h-4 w-4" strokeWidth={1.75} />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="max-w-[12rem] truncate text-[13.5px] font-semibold text-[#161426] group-hover:text-violet-700 sm:max-w-xs dark:text-white dark:group-hover:text-violet-300">
                                {p.title}
                              </p>
                              <p className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-[#5D5A73] dark:text-slate-400">
                                <span className="truncate">{p.location || 'No area'}</span>
                                <span className="text-[#CBD5E1] dark:text-slate-600">·</span>
                                <span className="shrink-0">{typeInfo.label}</span>
                              </p>
                              <div className="mt-1 flex items-center gap-2 md:hidden">
                                <span className="text-xs font-semibold tabular-nums text-[#161426] dark:text-white">
                                  {formatKes(p.price)}{typeInfo.suffix}
                                </span>
                                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.2 text-[10px] font-semibold sm:hidden ${
                                  p.status === 'available'
                                    ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300'
                                    : p.status === 'rented'
                                      ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300'
                                      : 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                                }`}>
                                  {p.status === 'available' ? 'Available' : p.status === 'rented' ? 'Rented' : 'Booked'}
                                </span>
                              </div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="hidden md:table-cell">
                          {landlord ? (
                            <div className="flex items-center gap-2">
                              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#F0F2F5] text-[11px] font-semibold text-[#1C2B33] dark:bg-white/10 dark:text-slate-200">
                                {landlord.displayName?.charAt(0).toUpperCase() || 'L'}
                              </span>
                              <span className="max-w-[9rem] truncate text-[13px] font-medium text-[#1C2B33] dark:text-slate-200">
                                {landlord.displayName}
                              </span>
                            </div>
                          ) : (
                            <span className="text-xs text-[#8A94A6]">Unassigned</span>
                          )}
                        </TableCell>
                        <TableCell className="hidden text-right md:table-cell">
                          <span className="font-semibold tabular-nums text-[#1C2B33] dark:text-white">
                            {formatKes(p.price)}
                          </span>
                          <span className="ml-0.5 text-xs font-normal text-[#8A94A6]">{typeInfo.suffix}</span>
                        </TableCell>
                        <TableCell className="hidden sm:table-cell">
                          <span
                            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium ${
                              p.status === 'available'
                                ? 'bg-violet-50 text-violet-700 ring-1 ring-violet-600/20 dark:bg-violet-500/15 dark:text-violet-300'
                                : p.status === 'rented'
                                  ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300'
                                  : 'bg-amber-50 text-amber-700 ring-1 ring-amber-600/15 dark:bg-amber-500/15 dark:text-amber-300'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                p.status === 'available'
                                  ? 'bg-violet-600'
                                  : p.status === 'rented'
                                    ? 'bg-indigo-500'
                                    : 'bg-amber-500'
                              }`}
                            />
                            {p.status === 'available' ? 'Available' : p.status === 'rented' ? 'Rented' : 'Booked'}
                          </span>
                        </TableCell>
                        {profile.isSuperAdmin && (
                          <TableCell className="hidden lg:table-cell">
                            {platformName ? (
                              <span className="inline-flex rounded-md bg-[#F0F2F5] px-2 py-0.5 text-xs font-medium text-[#5F6C7B] dark:bg-white/8 dark:text-slate-300">
                                {platformName}
                              </span>
                            ) : (
                              <span className="text-xs text-[#8A94A6]">-</span>
                            )}
                          </TableCell>
                        )}
                        <TableCell className="px-4 py-3 text-right sm:px-5" onClick={(e) => e.stopPropagation()}>
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Edit property"
                              aria-label="Edit property"
                              onClick={() => { setEditingProperty(p); setIsEditPropertyOpen(true); }}
                            >
                              <Pencil />
                            </Button>
                            <DropdownMenu>
                              <DropdownMenuTrigger render={
                                <Button variant="ghost" size="icon-sm" aria-label={`More actions for ${p.title}`}>
                                  <MoreHorizontal />
                                </Button>
                              } />
                              <DropdownMenuContent align="end" className="w-44 rounded-lg border border-[#1C2B33]/[0.10] bg-white p-1 shadow-lg dark:border-white/[0.10] dark:bg-[#1A1D21]">
                                <DropdownMenuItem onClick={() => setInspectingProperty(p)} className="rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer">
                                  <Eye className="mr-2 h-3.5 w-3.5 text-[#5F6C7B]" /> Inspect details
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => { setEditingProperty(p); setIsEditPropertyOpen(true); }} className="rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer">
                                  <Pencil className="mr-2 h-3.5 w-3.5 text-[#5F6C7B]" /> Edit property
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => { setSelectedPropertyToAssign(p.id); setAssignLandlordId(p.landlordId || ''); setIsAssignLandlordOpen(true); }} className="rounded-md px-2.5 py-1.5 text-xs font-medium cursor-pointer">
                                  <UserCheck className="mr-2 h-3.5 w-3.5 text-[#5F6C7B]" /> Assign landlord
                                </DropdownMenuItem>
                                <DropdownMenuSeparator className="my-1" />
                                <DropdownMenuItem onClick={() => handleDeleteProperty(p.id)} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30 cursor-pointer">
                                  <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete property
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
  };
  const toggleBuildingRow = (id: string) =>
    setExpandedBuildingIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  // Pagination calculations - Platform Leases
  const filteredPlats = platforms.filter(plat => {
    const search = platformSearch.toLowerCase();
    return (
      (plat.name || '').toLowerCase().includes(search) ||
      (plat.slug || '').toLowerCase().includes(search) ||
      (plat.ownerEmail || '').toLowerCase().includes(search) ||
      (plat.status || '').toLowerCase().includes(search)
    );
  });
  const totalPlatformPages = Math.ceil(filteredPlats.length / 10);
  const paginatedPlats = filteredPlats.slice(
    (platformPage - 1) * 10,
    platformPage * 10
  );

  // Pagination calculations - Audit Logs
  const filteredAudits = auditLogs.filter(log => {
    const search = auditSearch.toLowerCase();
    return (
      (log.userEmail || '').toLowerCase().includes(search) ||
      (log.action || '').toLowerCase().includes(search) ||
      (log.resource || '').toLowerCase().includes(search) ||
      (log.resourceId || '').toLowerCase().includes(search)
    );
  });
  const totalAuditLogPages = Math.ceil(filteredAudits.length / 15);
  const paginatedAudits = filteredAudits.slice(
    (auditLogPage - 1) * 15,
    auditLogPage * 15
  );

  const showPlatformFilter = profile.isSuperAdmin && !['revenue', 'plans', 'audit', 'verification'].includes(activeTab);
  const tabTitle =
    isAgencyManager && (activeTab === 'dashboard' || !activeTab) ? AGENCY_HOME_TITLE : TAB_TITLES[activeTab || 'dashboard'];
  const openInviteLandlord = () => {
    setActiveTab('registered');
    setIsInviteUserOpen(true);
  };

  return (
    <div className="db w-full min-w-0 pb-6 sm:pb-12 animate-in fade-in duration-300">
      {/* ── Workspace Top Bar ── */}
      <div className="sticky top-0 z-30 border-b border-zinc-200/80 bg-white/95 px-3.5 py-2.5 backdrop-blur-md dark:border-white/[0.08] dark:bg-[#1A1D21]/95 sm:px-6 sm:py-3.5 md:px-8">
        <div className="flex flex-col justify-between gap-2 md:flex-row md:items-center sm:gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-base font-semibold tracking-[-0.02em] text-zinc-950 sm:text-xl dark:text-white">
              {tabTitle?.title ?? 'Overview'}
            </h1>
            <p className="mt-0.5 truncate text-[11px] text-zinc-500 sm:text-xs dark:text-slate-400">
              {tabTitle?.description ?? ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {profile.isSuperAdmin && (
              <>
                {showPlatformFilter && (
                  <div className="relative flex items-center">
                    <Globe className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#8A86A1]" />
                    <select
                      aria-label="Filter by platform"
                      className="h-8.5 cursor-pointer appearance-none rounded-lg border border-[#D5D2E3] bg-white pl-8 pr-7 text-xs font-medium text-[#161426] shadow-2xs outline-none transition hover:border-violet-300 focus:border-violet-600 focus:ring-2 focus:ring-violet-600/15 dark:border-white/12 dark:bg-[#161722] dark:text-slate-200"
                      value={selectedPlatformId}
                      onChange={(e) => setSelectedPlatformId(e.target.value)}
                    >
                      <option value="all">All platforms</option>
                      {platforms.map(p => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-[#8A94A6]" />
                  </div>
                )}

                {/* Provision New Platform Modal (triggered from Platforms tab) */}
                <Dialog open={isAddPlatformOpen} onOpenChange={setIsAddPlatformOpen}>
                  <DialogContent className="sm:max-w-xl p-0 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
                    <div className="px-6 pt-6 pb-4 border-b border-slate-100 dark:border-slate-800">
                      <div className="flex items-center gap-2 mb-1">
                        <div className="h-7 w-7 rounded-lg bg-slate-900 dark:bg-slate-50 text-white dark:text-slate-900 flex items-center justify-center text-xs">
                          <Globe size="1em" />
                        </div>
                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Platforms</span>
                      </div>
                      <DialogTitle className="text-xl font-bold text-slate-900 dark:text-white">
                        Add a platform
                      </DialogTitle>
                      <DialogDescription className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                        Create a separate workspace for an agency. Its owner gets an email to set up their account.
                      </DialogDescription>
                    </div>

                    <div className="p-6 space-y-5 max-h-[70vh] overflow-y-auto">
                      {/* Section 1: Platform Identity */}
                      <div className="space-y-3.5">
                        <div className="flex items-center gap-2 pb-1 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-200">1. Platform details</span>
                        </div>
                        <div className="grid gap-3.5">
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Business / Platform Name <span className="text-rose-500">*</span>
                            </label>
                            <Input
                              className="h-10"
                              value={newPlatform.name}
                              onChange={e => setNewPlatform({...newPlatform, name: e.target.value})}
                              placeholder="e.g. Skyline Real Estate Ltd"
                              required
                            />
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Subdomain / Routing Slug <span className="text-rose-500">*</span>
                            </label>
                            <div className="relative">
                              <Input
                                className="h-10 font-mono text-xs"
                                value={newPlatform.slug}
                                onChange={e => setNewPlatform({...newPlatform, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-')})}
                                placeholder="e.g. skyline-properties"
                                required
                              />
                            </div>
                            <p className="text-[11px] text-slate-400 font-mono">
                              Tenant access URL: <span className="text-slate-600 dark:text-slate-300 font-medium">{window.location.origin}/p/{newPlatform.slug || 'slug'}</span>
                            </p>
                          </div>
                        </div>
                      </div>

                      {/* Section 2: Master Admin Credentials */}
                      <div className="space-y-3.5 pt-2">
                        <div className="flex items-center gap-2 pb-1 border-b border-slate-100 dark:border-slate-800">
                          <span className="text-xs font-bold uppercase tracking-wider text-slate-900 dark:text-slate-200">2. Owner</span>
                        </div>
                        <div className="grid gap-3.5">
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                              Owner's email <span className="text-rose-500">*</span>
                            </label>
                            <Input
                              className="h-10"
                              type="email"
                              value={newPlatform.ownerEmail}
                              onChange={e => setNewPlatform({...newPlatform, ownerEmail: e.target.value})}
                              placeholder="admin@skylineproperties.com"
                              required
                            />
                          </div>

                          <p className="text-[11px] text-slate-500">
                            The owner gets an email with a private link to set up their account. It works once and expires in 7 days.
                          </p>
                        </div>
                      </div>

                      {/* Security Notice */}
                      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/80 flex items-start gap-2.5">
                        <ShieldHalf className="h-3.5 w-3.5 text-slate-500 mt-0.5 shrink-0" />
                        <div className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          The platform's data is kept separate from every other platform. The owner's invitation email is sent straight away.
                        </div>
                      </div>
                    </div>

                    <div className="px-6 py-4 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2.5">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setIsAddPlatformOpen(false)}
                        disabled={isProvisioning}
                      >
                        Cancel
                      </Button>
                      <Button
                        size="sm"
                        onClick={async () => {
                          setIsProvisioning(true);
                          try {
                            await handleAddPlatform();
                          } finally {
                            setIsProvisioning(false);
                          }
                        }}
                        disabled={isProvisioning || !newPlatform.name || !newPlatform.slug || !newPlatform.ownerEmail}
                      >
                        {isProvisioning ? (
                          <>
                            <Loader2 size="1em" className="animate-spin" />
                            Creating…
                          </>
                        ) : (
                          'Add platform'
                        )}
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>

                {/* Provision Success Modal */}
                <Dialog open={!!provisionedPlatform} onOpenChange={(open) => { if (!open) setProvisionedPlatform(null); }}>
                  <DialogContent className="sm:max-w-lg p-0 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
                    <div className="bg-slate-900 text-white p-6 relative">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-xl bg-violet-500/20 text-violet-300 border border-violet-500/30 flex items-center justify-center shrink-0">
                          <CircleCheck className="h-5 w-5" />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">Platform created</span>
                          <h3 className="text-lg font-bold tracking-tight text-white">{provisionedPlatform?.name}</h3>
                        </div>
                      </div>
                      <p className="text-xs text-slate-400 mt-2">
                        The platform is ready. We've emailed the owner a link to set up their account.
                      </p>
                    </div>

                    <div className="p-6 space-y-4">
                      <div className="space-y-3">
                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Platform link</span>
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-mono font-semibold text-slate-900 dark:text-white truncate">
                              {window.location.origin}/p/{provisionedPlatform?.slug}
                            </span>
                            <Button
                              variant="outline"
                              size="xs"
                              className="shrink-0"
                              onClick={() => {
                                navigator.clipboard.writeText(`${window.location.origin}/p/${provisionedPlatform?.slug}`);
                                toast.success('Link copied');
                              }}
                            >
                              Copy Link
                            </Button>
                          </div>
                        </div>

                        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-1">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Owner</span>
                          <p className="text-xs font-semibold text-slate-900 dark:text-white">
                            {provisionedPlatform?.ownerEmail}
                          </p>
                        </div>
                      </div>

                      <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/20 border border-amber-200/60 text-amber-800 dark:text-amber-300 text-xs leading-relaxed">
                        The owner's setup link works once and expires in 7 days. You can resend it from Pending invites.
                      </div>

                      <Button
                        size="lg"
                        className="w-full"
                        onClick={() => setProvisionedPlatform(null)}
                      >
                        Done
                      </Button>
                    </div>
                  </DialogContent>
                </Dialog>
              </>
            )}

            <Button
              variant="ghost"
              size="sm"
              className="hidden sm:inline-flex"
              onClick={() => sharedPortfolio ? setActiveTab('settings') : setIsProfileOpen(true)}
            >
              <User />
              Profile
            </Button>
          </div>
        </div>
      </div>

      {/* ── Agency pages: portfolio home, landlords, owner statements, branding ── */}
      {isAgencyManager && (activeTab === 'dashboard' || !activeTab || AGENCY_TABS.includes(activeTab)) && (
        <div className="px-3 pt-3.5 sm:px-6 sm:pt-6 md:px-8">
          {(activeTab === 'dashboard' || !activeTab || activeTab === 'landlords') && (
            <AgencyPortfolio
              key={activeTab || 'dashboard'}
              profile={profile}
              view={activeTab === 'landlords' ? 'landlords' : 'portfolio'}
              onNavigate={setActiveTab}
              onInviteLandlord={openInviteLandlord}
            />
          )}
          {activeTab === 'statements' && <AgencyStatements profile={profile} onNavigate={setActiveTab} />}
          {activeTab === 'branding' && (
            <div className="max-w-3xl">
              <AgencyBrandingSection uid={profile.uid} />
            </div>
          )}
        </div>
      )}

      {/* ── Overview (real numbers from /admin/overview) ── */}
      {!isAgencyManager && (activeTab === 'dashboard' || !activeTab) && (
        <div className="px-3 pt-3.5 sm:px-6 sm:pt-6 md:px-8">
          {isSuperAdminScoped && (
            <SuperAdminAccountFilterBar
              profile={profile}
              selectedIds={selectedAccountIds}
              onChange={onChangeSuperAdminAccountIds!}
              contextLabel="Overview"
            />
          )}
          {needsAccountSelection ? (
            <SuperAdminAccountGate
              profile={profile}
              pageLabel="the dashboard overview"
              onSelectIds={onChangeSuperAdminAccountIds!}
            />
          ) : (
            <AdminOverview
              firstName={greetingName(profile.displayName)}
              platformId={dashboardPlatformId ?? 'all'}
              accountIds={isSuperAdminScoped && selectedAccountIds.length > 0 ? selectedAccountIds : undefined}
              isSuperAdmin={Boolean(profile.isSuperAdmin)}
              onNavigate={(tab) => setActiveTab(tab)}
              onInviteUser={() => {
                setActiveTab('registered');
                setIsInviteUserOpen(true);
              }}
              onAddProperty={() => {
                setActiveTab('properties');
                setIsAddPropertyOpen(true);
              }}
            />
          )}
        </div>
      )}

      {/* Tab Panels */}
      <div className="mt-3.5 px-3 sm:mt-5 sm:px-6 md:px-8">
        {/* ── USERS TAB ── */}
        {activeTab === 'registered' && (
          <Card className="overflow-hidden py-0 gap-0">
            <CardHeader className="p-4 sm:px-5 sm:py-3.5 border-b border-[#1C2B33]/[0.07] dark:border-white/[0.07]">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="hidden items-center gap-2 md:flex">
                  <span className="text-xs font-semibold text-[#5F6C7B] dark:text-slate-400">
                    Showing <strong className="tabular-nums text-[#1C2B33] dark:text-white">{filteredUsers.length}</strong> {filteredUsers.length === 1 ? 'account' : 'accounts'}
                  </span>
                </div>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="flex w-full items-stretch gap-2 sm:w-auto sm:items-center">
                    <div className="relative w-full sm:max-w-xs">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
                      <Input 
                        placeholder="Search users..." 
                        className="h-9 pl-8 text-xs font-semibold rounded-xl" 
                        value={userSearch} 
                        onChange={(e) => { setUserSearch(e.target.value); setUserPage(1); }} 
                      />
                    </div>
                    <select
                      className="h-9 w-32 shrink-0 cursor-pointer rounded-xl border border-slate-200/80 bg-white px-3 text-xs font-semibold text-slate-700 outline-none focus:ring-2 focus:ring-slate-900/10 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 sm:w-auto"
                      value={userRoleFilter}
                      onChange={(e) => { setUserRoleFilter(e.target.value); setUserPage(1); }}
                    >
                      <option value="all">All Roles</option>
                      <option value="admin">Platform Admins</option>
                      <option value="landlord">Landlords</option>
                      <option value="caretaker">Caretakers</option>
                      <option value="tenant">Tenants</option>
                      <option value="hunter">Hunters</option>
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <Dialog open={isInviteUserOpen} onOpenChange={setIsInviteUserOpen}>
                      <DialogTrigger render={
                        <Button data-tour="admin-invite-btn" size="sm">
                          <Plus size="1em" />
                          {profile.isSuperAdmin ? 'Invite User' : 'Invite Landlord / User'}
                        </Button>
                      } />
                      <DialogContent className="sm:max-w-md p-0 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
                        <div className="px-6 pt-6 pb-4 border-b border-slate-100 dark:border-slate-800">
                          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white">Invite a user</DialogTitle>
                          <DialogDescription className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            We'll email them a link to set up their account. The link expires in 7 days.
                          </DialogDescription>
                        </div>
                        <div className="p-6 space-y-3.5 max-h-[70vh] overflow-y-auto">
                          {profile.isSuperAdmin && (
                            <div className="space-y-1.5">
                              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Platform</label>
                              <select
                                className="h-10 w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-slate-900/10 cursor-pointer"
                                value={selectedPlatformId}
                                onChange={(e) => setSelectedPlatformId(e.target.value)}
                              >
                                <option value="all">No platform</option>
                                {platforms.map((platform) => (
                                  <option key={platform.id} value={platform.id}>{platform.name}</option>
                                ))}
                              </select>
                            </div>
                          )}
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Full Name</label>
                            <Input className="h-10" value={inviteForm.displayName} onChange={e => setInviteForm({...inviteForm, displayName: e.target.value})} placeholder="e.g. Jane Doe" />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Email Address</label>
                            <Input className="h-10" type="email" value={inviteForm.email} onChange={e => setInviteForm({...inviteForm, email: e.target.value})} placeholder="e.g. jane@example.com" />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Assigned Role</label>
                            <select className="h-10 w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-slate-900/10" value={inviteForm.propertyManager ? 'property_manager' : inviteForm.role} onChange={e => setInviteForm(e.target.value === 'property_manager' ? {...inviteForm, role: 'landlord', propertyManager: true, subscriptionTier: 'proplus'} : {...inviteForm, role: e.target.value as UserRole, propertyManager: false})}>
                              <option value="landlord">Landlord</option>
                              {profile.isSuperAdmin && <option value="property_manager">Property Manager / Agency</option>}
                              <option value="caretaker">Caretaker</option>
                              <option value="tenant">Tenant</option>
                              <option value="hunter">Hunter</option>
                              {(profile.isSuperAdmin || profile.isAdmin) && <option value="admin">Platform Admin</option>}
                            </select>
                          </div>

                          {inviteForm.role === 'landlord' && profile.isSuperAdmin && (
                            <div className="rounded-xl border border-violet-200/80 dark:border-violet-500/25 p-3.5 space-y-3 bg-violet-50/40 dark:bg-violet-950/20">
                              <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">{inviteForm.propertyManager ? 'Property Manager' : 'Landlord'} Subscription Plan</h4>
                              <label className="flex cursor-pointer items-start gap-2.5">
                                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={Boolean(inviteForm.complimentary)} onChange={(e) => setInviteForm({ ...inviteForm, complimentary: e.target.checked })} />
                                <span className="text-xs">
                                  <span className="block font-semibold text-slate-900 dark:text-white">No payment</span>
                                  <span className="block text-slate-500">Free forever, or a free trial for a set time.</span>
                                </span>
                              </label>
                              {inviteForm.complimentary && (
                                <div className="space-y-1.5 pl-6">
                                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300" htmlFor="invite-trial-months">Free for</label>
                                  <select
                                    id="invite-trial-months"
                                    className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold outline-none"
                                    value={inviteForm.trialMonths ?? ''}
                                    onChange={(e) => setInviteForm({ ...inviteForm, trialMonths: e.target.value })}
                                  >
                                    <option value="">Forever (complimentary)</option>
                                    {FREE_TRIAL_MONTH_OPTIONS.map((m) => (
                                      <option key={m} value={String(m)}>{trialLengthLabel(m)} free trial</option>
                                    ))}
                                  </select>
                                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                    {inviteForm.trialMonths
                                      ? `Counted from the day they accept. They get an email a week before and the day before it ends; then the account pauses until they choose a plan. They can upgrade any time.`
                                      : 'Never pays, never expires, never asked to renew.'}
                                  </p>
                                </div>
                              )}
                              <div className="grid grid-cols-2 gap-3">
                                <div className="space-y-1.5">
                                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Max units</label>
                                  <input type="number" min={0} placeholder="Plan default" className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs outline-none" value={inviteForm.unitLimit ?? ''} onChange={(e) => setInviteForm({ ...inviteForm, unitLimit: e.target.value })} />
                                </div>
                                <div className="space-y-1.5">
                                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Max buildings</label>
                                  <input type="number" min={0} placeholder="Plan default" className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs outline-none" value={inviteForm.buildingLimit ?? ''} onChange={(e) => setInviteForm({ ...inviteForm, buildingLimit: e.target.value })} />
                                </div>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">Leave limits blank to use the plan's. Enter 0 for unlimited.</p>
                              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                <div className="space-y-1.5">
                                  <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Plan Tier</label>
                                  <select
                                    className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold outline-none"
                                    value={inviteForm.subscriptionTier || 'pro'}
                                    onChange={(e) => setInviteForm({ ...inviteForm, subscriptionTier: e.target.value as SubscriptionTier })}
                                  >
                                    {livePlans.map((info) => {
                                      const priceLabel =
                                        info.monthlyPriceKes === 0
                                          ? `KSh 0 (${formatPlanTagline(info.maxListings, info.maxBuildings)})`
                                          : `${formatPlanPrice(info.monthlyPriceKes)}/mo`;
                                      return (
                                        <option key={info.id} value={info.id}>
                                          {info.label}: {priceLabel}
                                        </option>
                                      );
                                    })}
                                  </select>
                                </div>
                                {inviteForm.subscriptionTier !== 'free' && !inviteForm.complimentary && (
                                  <div className="space-y-1.5">
                                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Duration</label>
                                    <select
                                      className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold outline-none"
                                      value={inviteForm.subscriptionBilling || 'monthly'}
                                      onChange={(e) => setInviteForm({ ...inviteForm, subscriptionBilling: e.target.value as 'monthly' | 'quarterly' | 'yearly' })}
                                    >
                                      <option value="monthly">Monthly (30 days)</option>
                                      <option value="quarterly">Quarterly (90 days)</option>
                                      <option value="yearly">Yearly (365 days)</option>
                                    </select>
                                  </div>
                                )}
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                                {(() => {
                                  const picked = livePlans.find((p) => p.id === (inviteForm.subscriptionTier || 'pro'));
                                  return picked ? formatPlanTagline(picked.maxListings, picked.maxBuildings) : '';
                                })()}
                              </p>
                            </div>
                          )}

                          {inviteForm.role === 'landlord' && !inviteForm.propertyManager && (profile.isAdmin || profile.role === 'admin') && (
                            <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 p-3.5 space-y-3 bg-slate-50 dark:bg-slate-800/40">
                              <h4 className="text-xs font-bold text-slate-900 dark:text-white uppercase tracking-wider">Rent Payment Routing</h4>
                              <div className="space-y-1.5">
                                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Settlement Beneficiary</label>
                                <select 
                                  className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold outline-none" 
                                  value={inviteForm.rentRouting} 
                                  onChange={e => setInviteForm({...inviteForm, rentRouting: e.target.value as 'admin' | 'direct'})}
                                >
                                  <option value="admin">Centralized Platform Account</option>
                                  <option value="direct">Direct Landlord Account</option>
                                </select>
                              </div>

                              {inviteForm.rentRouting === 'direct' && (
                                <>
                                  <div className="space-y-1.5">
                                    <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Payout Method</label>
                                    <select 
                                      className="h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold outline-none" 
                                      value={inviteForm.rentPayoutMethod} 
                                      onChange={e => setInviteForm({...inviteForm, rentPayoutMethod: e.target.value as 'mpesa' | 'bank' | 'cash'})}
                                    >
                                      <option value="mpesa">M-Pesa</option>
                                      <option value="bank">Bank Transfer</option>
                                      <option value="cash">Cash / Manual</option>
                                    </select>
                                  </div>
                                  {inviteForm.rentPayoutMethod === 'mpesa' && (
                                    <div className="space-y-1.5">
                                      <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">M-Pesa Settlement Phone / Till Number</label>
                                      <Input className="h-9 text-xs" value={inviteForm.mpesaSettlementPhone || ''} onChange={e => setInviteForm({...inviteForm, mpesaSettlementPhone: e.target.value})} placeholder="e.g. 254700000000 or Till No" />
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setIsInviteUserOpen(false)}>Cancel</Button>
                          <Button size="sm" onClick={handleInviteUser} disabled={busyAction !== null}>Send Invitation</Button>
                        </div>
                      </DialogContent>
                    </Dialog>

                    <UserPlanDialog
                      user={planTarget}
                      plans={livePlans}
                      onOpenChange={(open) => { if (!open) setPlanTarget(null); }}
                      onSaved={(updated) => setUsers(prev => prev.map(u => u.uid === (updated as { uid?: string }).uid ? ({ ...u, ...updated } as UserProfile) : u))}
                    />
                    <Dialog open={isUpdateRoleOpen} onOpenChange={setIsUpdateRoleOpen}>
                      <DialogContent className="sm:max-w-md p-0 rounded-2xl border border-slate-200/90 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden">
                        <div className="px-6 pt-6 pb-4 border-b border-slate-100 dark:border-slate-800">
                          <DialogTitle className="text-lg font-bold text-slate-900 dark:text-white">Update Access Role</DialogTitle>
                          <DialogDescription className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                            Choose what {selectedUserForRole?.displayName} can do.
                          </DialogDescription>
                        </div>
                        <div className="p-6 space-y-3.5">
                          <div className="space-y-1.5">
                            <label className="text-xs font-semibold text-slate-700 dark:text-slate-300">Assigned Role Tier</label>
                            <select className="h-10 w-full rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 text-xs font-semibold outline-none" value={updateRoleForm.role} onChange={e => setUpdateRoleForm({ role: e.target.value })}>
                              <option value="landlord">Landlord</option>
                              <option value="caretaker">Caretaker</option>
                              <option value="tenant">Tenant</option>
                              <option value="hunter">Hunter</option>
                              {(profile.isSuperAdmin || profile.isAdmin) && <option value="admin">Platform Admin</option>}
                              {profile.isSuperAdmin && <option value="superadmin">Super Admin</option>}
                            </select>
                          </div>
                        </div>
                        <div className="px-6 py-3.5 bg-slate-50 dark:bg-slate-800/40 border-t border-slate-100 dark:border-slate-800 flex items-center justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setIsUpdateRoleOpen(false)}>Cancel</Button>
                          <Button size="sm" onClick={handleUpdateRole} disabled={busyAction !== null}>Save Role</Button>
                        </div>
                      </DialogContent>
                    </Dialog>

                    <Button variant="outline" size="sm" onClick={handleBulkExportUsers}>
                      <Download size="1em" className="text-zinc-400" />
                      Export CSV
                    </Button>
                  </div>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {selectedUserIds.length > 0 && (
                <div className="flex items-center gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 mx-4 my-3 rounded-xl border border-slate-200/80 dark:border-slate-700">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">{selectedUserIds.length} users selected</span>
                  <div className="flex gap-2">
                    <Button size="xs" variant="outline" onClick={handleBulkExportUsers}>Export</Button>
                    <Button size="xs" variant="outline" onClick={handleBulkPauseUsers} disabled={busyAction !== null}>Pause / Resume</Button>
                    <Button size="xs" variant="destructive" onClick={handleBulkDeleteUsers} disabled={busyAction !== null}>Delete</Button>
                  </div>
                </div>
              )}
                <Table className="max-sm:[&_td]:px-2.5 max-sm:[&_th]:px-2.5">
                  <TableHeader>
                    <TableRow className="bg-slate-50/70 dark:bg-slate-800/40">
                      <TableHead className="hidden w-10 px-4 sm:table-cell">
                        <Checkbox
                          checked={
                            filteredUsers.filter((u) => !u.isSuperAdmin).length > 0 &&
                            selectedUserIds.length === filteredUsers.filter((u) => !u.isSuperAdmin).length
                          }
                          onCheckedChange={toggleAllUsers}
                        />
                      </TableHead>
                      <TableHead className="px-4 py-3">Name</TableHead>
                      <TableHead className="px-4 py-3 hidden sm:table-cell">Email Address</TableHead>
                      <TableHead className="px-4 py-3">Access Level</TableHead>
                      {profile.isSuperAdmin && <TableHead className="px-4 py-3 hidden lg:table-cell">Platform</TableHead>}
                      <TableHead className="px-4 py-3 text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {currentUsers.map((u, i) => (
                      <TableRow key={i} className={`hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors ${selectedUserIds.includes(u.uid) ? 'bg-slate-50 dark:bg-slate-800/40' : ''}`}>
                        <TableCell className="hidden px-4 sm:table-cell">
                          {u.isSuperAdmin ? (
                            <span className="inline-block h-4 w-4" aria-hidden />
                          ) : (
                            <Checkbox checked={selectedUserIds.includes(u.uid)} onCheckedChange={() => toggleUserSelection(u.uid)} />
                          )}
                        </TableCell>
                        <TableCell className="px-4 py-3">
                          <div className="flex items-center gap-2.5">
                            <div className="h-8 w-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center text-xs font-bold shrink-0 border border-slate-200/60 dark:border-slate-700">
                              {u.displayName?.charAt(0) ?? '?'}
                            </div>
                            <span className="max-w-24 truncate font-semibold text-xs text-slate-900 dark:text-white sm:max-w-none">{u.displayName}</span>
                          </div>
                        </TableCell>
                        <TableCell className="px-4 py-3 text-xs text-slate-500 font-normal hidden sm:table-cell">{u.email}</TableCell>
                        <TableCell className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge variant={u.isSuperAdmin ? 'destructive' : u.role === 'admin' ? 'warning' : u.role === 'landlord' ? 'indigo' : u.role === 'tenant' ? 'success' : 'purple'}>
                              {u.isSuperAdmin ? 'Super Admin' : u.role}
                            </Badge>
                            {u.status === 'suspended' && (
                              <Badge variant="destructive">Suspended</Badge>
                            )}
                          </div>
                        </TableCell>
                        {profile.isSuperAdmin && (
                          <TableCell className="px-4 py-3 text-xs text-slate-500 font-medium hidden lg:table-cell">
                            {platforms.find(p => p.id === u.platformId)?.name || 'Root Platform'}
                          </TableCell>
                        )}
                        <TableCell className="px-4 py-3 text-right">
                          {u.isSuperAdmin ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-[10px] font-semibold text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                              <ShieldHalf className="h-2.5 w-2.5" />
                              Protected
                            </span>
                          ) : !profile.isSuperAdmin && u.isAdmin ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-[10px] font-semibold text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400">
                              Admin
                            </span>
                          ) : (
                            <DropdownMenu>
                              <DropdownMenuTrigger render={
                                <Button variant="ghost" size="icon-sm" aria-label="User actions">
                                  <EllipsisVertical size="1em" />
                                </Button>
                              } />
                              <DropdownMenuContent align="end" className="w-48 rounded-xl p-1 shadow-lg border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900">
                                <DropdownMenuLabel className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">Actions</DropdownMenuLabel>
                                <DropdownMenuSeparator className="my-1 bg-slate-100 dark:bg-slate-800" />
                                {onImpersonate && profile.isSuperAdmin && !u.isSuperAdmin && u.uid !== profile.uid && (
                                  <DropdownMenuItem onClick={() => onImpersonate(u)} className="text-xs font-semibold cursor-pointer rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">
                                    <Eye className="mr-2 h-3.5 w-3.5 text-slate-400" /> View as this user
                                  </DropdownMenuItem>
                                )}
                                {profile.isSuperAdmin && !u.isSuperAdmin && (u.role === 'landlord' || u.role === 'admin') && (
                                  <DropdownMenuItem
                                    onClick={() => {
                                      const existingPlat = u.platformId ? platforms.find((pl) => pl.id === u.platformId) ?? null : null;
                                      setWhitelabelPlatform(existingPlat);
                                      setWhitelabelClient({
                                        uid: u.uid,
                                        displayName: u.displayName,
                                        email: u.email,
                                        role: u.role,
                                        platformId: u.platformId ?? null,
                                      });
                                      setWhitelabelOpen(true);
                                    }}
                                    className="text-xs font-semibold cursor-pointer rounded-lg px-2.5 py-1.5 text-violet-700 hover:bg-violet-50 dark:text-violet-300 dark:hover:bg-violet-950/30"
                                  >
                                    <Palette className="mr-2 h-3.5 w-3.5" /> Whitelabel workspace
                                  </DropdownMenuItem>
                                )}
                                {profile.isSuperAdmin && !u.isSuperAdmin && (u.role === 'landlord' || (u.role === 'admin' && !u.isAdmin)) && (
                                  <DropdownMenuItem onClick={() => setPlanTarget(u)} className="text-xs font-semibold cursor-pointer rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">
                                    Plan &amp; limits
                                  </DropdownMenuItem>
                                )}
                                <DropdownMenuItem onClick={() => { setSelectedUserForRole(u); setUpdateRoleForm({ role: u.role }); setIsUpdateRoleOpen(true); }} className="text-xs font-semibold cursor-pointer rounded-lg px-2.5 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800">
                                  <ShieldUser className="mr-2 h-3.5 w-3.5 text-slate-400" /> Change Role
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handlePauseAccount(u)} className="text-xs font-semibold cursor-pointer rounded-lg px-2.5 py-1.5 text-amber-600 hover:bg-amber-50 dark:hover:bg-amber-950/20">
                                  {u.status === 'suspended' ? <CircleCheck className="mr-2 h-3.5 w-3.5" /> : <CircleX className="mr-2 h-3.5 w-3.5" />} {u.status === 'suspended' ? 'Activate Account' : 'Pause Access'}
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => handleDeleteAccount(u)} className="text-xs font-semibold cursor-pointer rounded-lg px-2.5 py-1.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/20">
                                  <Trash2 className="mr-2 h-3.5 w-3.5" /> Delete Account
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                    {filteredUsers.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={profile.isSuperAdmin ? 6 : 5} className="h-32 text-center text-slate-400 font-medium text-xs">
                          No accounts matched your current search or role filter.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              
              {/* Pagination Controls */}
              <div className="px-4 pb-4 sm:px-5">
                <Pagination
                  page={userPage}
                  pageCount={Math.max(1, totalUserPages)}
                  total={filteredUsers.length}
                  pageSize={usersPerPage}
                  onPageChange={setUserPage}
                  label="users"
                />
              </div>
            </CardContent>
          </Card>
        )}

        {/* ── PENDING TAB ── */}
        {activeTab === 'pending' && (
          <>
            {isSuperAdminScoped && (
              <SuperAdminAccountFilterBar
                profile={profile}
                selectedIds={selectedAccountIds}
                onChange={onChangeSuperAdminAccountIds!}
                contextLabel="Pending invites"
              />
            )}
            {needsAccountSelection ? (
              <SuperAdminAccountGate
                profile={profile}
                pageLabel="pending invites"
                onSelectIds={onChangeSuperAdminAccountIds!}
              />
            ) : (
              <Card className="overflow-hidden py-0 gap-0">
                <CardHeader className="p-4 sm:px-5 sm:py-3.5 border-b border-[#1C2B33]/[0.07] dark:border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <span className="hidden text-xs font-semibold text-[#5F6C7B] sm:inline dark:text-slate-400">
                    <strong className="tabular-nums text-[#1C2B33] dark:text-white">{filteredInvs.length}</strong> pending {filteredInvs.length === 1 ? 'invitation' : 'invitations'} · links expire after 7 days
                  </span>
                  <div className="relative w-full sm:max-w-xs shrink-0">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
                    <Input 
                      placeholder="Search invitations..." 
                      className="h-9 pl-8 text-xs font-semibold rounded-xl" 
                      value={inviteSearch} 
                      onChange={(e) => { setInviteSearch(e.target.value); setInvitePage(1); }} 
                    />
                  </div>
                </CardHeader>
                <CardContent className="p-0">
                  <Table className="max-sm:[&_td]:px-2.5 max-sm:[&_th]:px-2.5">
                    <TableHeader>
                      <TableRow className="bg-slate-50/70 dark:bg-slate-800/40">
                        <TableHead className="px-4 py-3">Name</TableHead>
                        <TableHead className="hidden px-4 py-3 sm:table-cell">Email</TableHead>
                        <TableHead className="px-4 py-3">Role</TableHead>
                        {isSuperAdminScoped && <TableHead className="hidden px-4 py-3 md:table-cell">Invited by</TableHead>}
                        {profile.isSuperAdmin && <TableHead className="hidden px-4 py-3 lg:table-cell">Platform</TableHead>}
                        <TableHead className="px-4 py-3 text-right"><span className="sr-only">Actions</span></TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pendingInvitesQuery.isPending && pendingSource.length === 0 ? (
                        <TableRow>
                          <TableCell colSpan={isSuperAdminScoped ? 6 : profile.isSuperAdmin ? 5 : 4} className="h-32 text-center text-slate-400 font-medium text-xs">
                            Loading pending invitations…
                          </TableCell>
                        </TableRow>
                      ) : (
                        <>
                          {paginatedInvs.map((inv, i) => {
                            const inviter = inv.landlordId ? accountLookup.get(inv.landlordId) : undefined;
                            const inviterName =
                              inv.landlordId === profile.uid
                                ? `${profile.displayName || 'You'} (You)`
                                : inviter?.displayName || inviter?.email || '-';
                            return (
                              <TableRow key={inv.email ?? i} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                                <TableCell className="px-4 py-3 text-xs font-semibold text-slate-900 dark:text-white">
                                  <span className="block truncate">{inv.displayName || inv.email}</span>
                                  <span className="mt-0.5 block truncate text-[11px] font-normal text-slate-500 sm:hidden">{inv.email}</span>
                                </TableCell>
                                <TableCell className="hidden px-4 py-3 text-xs font-normal text-slate-500 sm:table-cell">{inv.email}</TableCell>
                                <TableCell className="px-4 py-3"><Badge variant="secondary">{inv.role}</Badge></TableCell>
                                {isSuperAdminScoped && (
                                  <TableCell className="hidden px-4 py-3 text-xs font-medium text-slate-600 dark:text-slate-300 md:table-cell">
                                    {inviterName}
                                  </TableCell>
                                )}
                                {profile.isSuperAdmin && (
                                  <TableCell className="hidden px-4 py-3 text-xs font-medium text-slate-500 lg:table-cell">
                                    {platforms.find(p => p.id === inv.platformId)?.name || 'No platform'}
                                  </TableCell>
                                )}
                                <TableCell className="px-4 py-3 text-right">
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <Button
                                      variant="outline"
                                      size="sm"
                                      disabled={resendingEmail === inv.email || cancellingInviteEmail === inv.email}
                                      onClick={() => handleResendInvite(inv.email)}
                                    >
                                      {resendingEmail === inv.email ? <Loader2 size="1em" className="animate-spin" /> : <><span className="sm:hidden">Resend</span><span className="hidden sm:inline">Resend invite</span></>}
                                    </Button>
                                    <Button
                                      variant="destructive"
                                      size="sm"
                                      disabled={resendingEmail === inv.email || cancellingInviteEmail === inv.email}
                                      onClick={() => handleCancelPendingInvite(inv.email)}
                                      title="Cancel invite"
                                    >
                                      {cancellingInviteEmail === inv.email ? <Loader2 size="1em" className="animate-spin" /> : 'Cancel'}
                                    </Button>
                                  </div>
                                </TableCell>
                              </TableRow>
                            );
                          })}
                          {paginatedInvs.length === 0 && (
                            <TableRow>
                              <TableCell colSpan={isSuperAdminScoped ? 6 : profile.isSuperAdmin ? 5 : 4} className="h-32 text-center text-slate-400 font-medium text-xs">
                                {isSuperAdminScoped
                                  ? 'No pending invites for the selected account(s).'
                                  : 'No pending invites. Use "Invite user" on the Users page to add someone.'}
                              </TableCell>
                            </TableRow>
                          )}
                        </>
                      )}
                    </TableBody>
                  </Table>

                  <div className="px-4 pb-4 sm:px-5">
                    <Pagination
                      page={invitePage}
                      pageCount={Math.max(1, totalInvitePages)}
                      total={filteredInvs.length}
                      pageSize={10}
                      onPageChange={setInvitePage}
                      label="pending invites"
                    />
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        )}

        {/* ── ASSETS TAB ── */}
        {activeTab === 'properties' && (
          <div className="space-y-5 animate-in fade-in duration-300">
          {profile.isSuperAdmin && <ListingVerificationSummary onOpen={() => setActiveTab('verification')} />}
          <Card className="overflow-hidden py-0 gap-0">
            <CardHeader className="border-b border-[#1C2B33]/[0.07] px-4 py-3.5 dark:border-white/[0.07] sm:px-5">
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                {/* Status filter pills (Ads Manager style) */}
                <div className="inline-flex flex-wrap self-start rounded-lg bg-zinc-100 p-0.5 dark:bg-white/[0.06]" role="tablist" aria-label="Filter properties by status">
                  {(
                    [
                      { id: 'all', label: 'All', count: propertyStatusCounts.all },
                      { id: 'available', label: 'Available', count: propertyStatusCounts.available },
                      { id: 'rented', label: 'Rented', count: propertyStatusCounts.rented },
                      { id: 'booked', label: 'Booked', count: propertyStatusCounts.booked },
                    ] as const
                  ).map((chip) => {
                    const active = adminPropertyStatusFilter === chip.id;
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setAdminPropertyStatusFilter(chip.id);
                          setAdminPropertyPage(1);
                        }}
                        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-white text-zinc-900 shadow-xs dark:bg-white/10 dark:text-white'
                            : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400'
                        }`}
                      >
                        {chip.label}
                        <span className="tabular-nums opacity-70">{chip.count}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Search + Action toolbar */}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <div className="relative w-full sm:w-60">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A94A6]" />
                    <Input
                      placeholder="Search properties, areas…"
                      className="h-8.5 pl-8.5 text-xs"
                      value={adminPropertySearch}
                      onChange={(e) => { setAdminPropertySearch(e.target.value); setAdminPropertyPage(1); }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Dialog open={isBulkAddOpen} onOpenChange={setIsBulkAddOpen}>
                      <DialogTrigger render={<Button variant="outline" size="sm" />}>
                        <Layers className="text-[#5F6C7B]" />
                        <span className="sm:hidden">Bulk</span><span className="hidden sm:inline">Bulk add</span>
                      </DialogTrigger>
                      <DialogContent className="sm:max-w-[640px] p-0 gap-0 overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
                          <DialogTitle className="text-base font-semibold">Bulk add units</DialogTitle>
                          <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">Generate multiple numbered units inside an existing building.</DialogDescription>
                        </div>
                        <div className="p-6 overflow-y-auto space-y-5 flex-1">
                          <div className="grid sm:grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Landlord <span className="text-rose-500">*</span></label>
                              <Select value={bulkAddForm.landlordId} onValueChange={(val) => setBulkAddForm({ ...bulkAddForm, landlordId: val })}>
                                <SelectTrigger className="h-9.5 rounded-lg">
                                  <SelectValue placeholder="Select landlord" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value={profile.uid}>Self ({profile.displayName})</SelectItem>
                                  {users.filter(u => u.role === 'landlord').map(u => (
                                    <SelectItem key={u.uid} value={u.uid}>{u.displayName} ({u.email})</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Building</label>
                              <Select value={bulkAddForm.buildingId} onValueChange={(val) => setBulkAddForm({ ...bulkAddForm, buildingId: val })}>
                                <SelectTrigger className="h-9.5 rounded-lg">
                                  <SelectValue placeholder="Select building" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">No building (standalone)</SelectItem>
                                  {buildings.map(b => (
                                    <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Unit type</label>
                              <Select value={bulkAddForm.type} onValueChange={(val: any) => setBulkAddForm({ ...bulkAddForm, type: val })}>
                                <SelectTrigger className="h-9.5 rounded-lg">
                                  <SelectValue placeholder="Type" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="residential">Home (monthly)</SelectItem>
                                  <SelectItem value="commercial">Commercial (monthly)</SelectItem>
                                  <SelectItem value="bnb">Short stay (daily)</SelectItem>
                                </SelectContent>
                              </Select>
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Base rent (KSh)</label>
                              <div className="relative">
                                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#8A94A6]">KSh</span>
                                <Input type="number" className="pl-11 tabular-nums" value={bulkAddForm.price} onChange={e => setBulkAddForm({...bulkAddForm, price: e.target.value})} placeholder="50,000" />
                              </div>
                            </div>
                          </div>

                          <div className="grid sm:grid-cols-3 gap-3.5 p-4 rounded-xl bg-[#F7F8FA] border border-[#1C2B33]/[0.06] dark:bg-white/[0.03] dark:border-white/[0.06]">
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Unit prefix</label>
                              <Input value={bulkAddForm.prefix} onChange={e => setBulkAddForm({...bulkAddForm, prefix: e.target.value})} placeholder="A-" />
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Start number</label>
                              <Input type="number" className="tabular-nums" value={bulkAddForm.startNumber} onChange={e => setBulkAddForm({...bulkAddForm, startNumber: parseInt(e.target.value) || 1})} placeholder="101" />
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Total units</label>
                              <Input type="number" className="tabular-nums" value={bulkAddForm.count} onChange={e => setBulkAddForm({...bulkAddForm, count: parseInt(e.target.value) || 10})} placeholder="10" />
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Shared amenities</label>
                            <Input value={bulkAddForm.amenities} onChange={e => setBulkAddForm({...bulkAddForm, amenities: e.target.value})} placeholder="WiFi, Borehole, Backup generator, Parking" />
                          </div>
                        </div>
                        <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setIsBulkAddOpen(false)}>Cancel</Button>
                          <Button size="sm" onClick={handleBulkAddProperties} disabled={busyAction !== null}>Generate {bulkAddForm.count} units</Button>
                        </div>
                      </DialogContent>
                    </Dialog>

                    <Dialog open={isAddBuildingOpen} onOpenChange={setIsAddBuildingOpen}>
                      <DialogTrigger render={<Button variant="outline" size="sm" />}>
                        <Building2 className="h-3.5 w-3.5 text-[#5F6C7B]" />
                        Building
                      </DialogTrigger>
                      <DialogContent className="sm:max-w-lg p-0 gap-0 overflow-hidden">
                        <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
                          <DialogTitle className="text-base font-semibold">Add new building</DialogTitle>
                          <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">Group multiple units under one physical building.</DialogDescription>
                        </div>
                        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Building name <span className="text-rose-500">*</span></label>
                            <Input value={buildingForm.name} onChange={e => setBuildingForm({...buildingForm, name: e.target.value})} placeholder="e.g. Sunset Apartments" />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Address / Area</label>
                            <Input value={buildingForm.address} onChange={e => setBuildingForm({...buildingForm, address: e.target.value})} placeholder="e.g. Kilimani, Nairobi" />
                          </div>
                          <MapPicker
                            value={buildingForm.latitude === null || buildingForm.longitude === null ? null : { latitude: buildingForm.latitude, longitude: buildingForm.longitude }}
                            onChange={({ latitude, longitude }) => setBuildingForm({ ...buildingForm, latitude, longitude })}
                            onClear={() => setBuildingForm({ ...buildingForm, latitude: null, longitude: null })}
                          />
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Assign landlord</label>
                            <Select value={buildingForm.landlordId} onValueChange={(val) => setBuildingForm({ ...buildingForm, landlordId: val })}>
                              <SelectTrigger className="h-9.5 rounded-lg">
                                <SelectValue placeholder="Select a landlord…" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={profile.uid}>Self ({profile.displayName})</SelectItem>
                                {users.filter(u => u.role === 'landlord').map(u => (
                                  <SelectItem key={u.uid} value={u.uid}>{u.displayName} ({u.email})</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>
                        <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setIsAddBuildingOpen(false)}>Cancel</Button>
                          <Button size="sm" onClick={handleAddBuilding} disabled={busyAction !== null}>Add building</Button>
                        </div>
                      </DialogContent>
                    </Dialog>

                    <Dialog open={isEditBuildingOpen} onOpenChange={setIsEditBuildingOpen}>
                      <DialogContent className="sm:max-w-lg p-0 gap-0 overflow-hidden">
                        <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
                          <DialogTitle className="text-base font-semibold">Edit building</DialogTitle>
                          <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">Update the building&apos;s name, address, or map location.</DialogDescription>
                        </div>
                        <div className="p-6 space-y-4 max-h-[70vh] overflow-y-auto">
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Building name <span className="text-rose-500">*</span></label>
                            <Input value={editBuildingForm.name} onChange={e => setEditBuildingForm({...editBuildingForm, name: e.target.value})} placeholder="e.g. Sunset Apartments" />
                          </div>
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Address / Location</label>
                            <Input value={editBuildingForm.address} onChange={e => setEditBuildingForm({...editBuildingForm, address: e.target.value})} placeholder="123 Sunset Blvd" />
                          </div>
                          <MapPicker
                            value={editBuildingForm.latitude === null || editBuildingForm.longitude === null ? null : { latitude: editBuildingForm.latitude, longitude: editBuildingForm.longitude }}
                            onChange={({ latitude, longitude }) => setEditBuildingForm({ ...editBuildingForm, latitude, longitude })}
                            onClear={() => setEditBuildingForm({ ...editBuildingForm, latitude: null, longitude: null })}
                          />
                        </div>
                        <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setIsEditBuildingOpen(false)}>Cancel</Button>
                          <Button size="sm" onClick={handleUpdateBuilding} disabled={busyAction !== null}>Save changes</Button>
                        </div>
                      </DialogContent>
                    </Dialog>

                    {/* Meta-Grade Add New Property Dialog */}
                    <Dialog open={isAddPropertyOpen} onOpenChange={setIsAddPropertyOpen}>
                      <DialogTrigger render={<Button size="sm" />}>
                        <Plus />
                        <span className="sm:hidden">Add</span><span className="hidden sm:inline">Add property</span>
                      </DialogTrigger>
                      <DialogContent className="sm:max-w-[520px] p-0 gap-0 overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
                          <DialogTitle className="text-base font-semibold">Add new property</DialogTitle>
                          <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">
                            Create a single rental unit or listing. Vacant units appear automatically on public search.
                          </DialogDescription>
                        </div>

                        <div className="p-6 space-y-4 overflow-y-auto flex-1">
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">
                              Property title <span className="text-rose-500">*</span>
                            </label>
                            <Input
                              value={propertyForm.title}
                              onChange={e => setPropertyForm({ ...propertyForm, title: e.target.value })}
                              placeholder="e.g. 2 Bedroom Apartment, Kilimani"
                            />
                          </div>

                          {/* Segmented Property Type Picker */}
                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Property type</label>
                            <div className="grid grid-cols-3 gap-2">
                              {PROPERTY_TYPE_OPTIONS.map((opt) => {
                                const Icon = opt.icon;
                                const selected = propertyForm.type === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    onClick={() => setPropertyForm({ ...propertyForm, type: opt.id })}
                                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                                      selected
                                        ? 'border-[#5B21B6] ring-2 ring-violet-500/20 text-violet-800 dark:border-violet-400 dark:text-violet-300'
                                        : 'border-[#D5D2E3] bg-white text-[#5D5A73] hover:bg-[#F8F7FC] hover:text-[#161426] dark:border-white/12 dark:bg-[#161722] dark:text-slate-400'
                                    }`}
                                  >
                                    <Icon className="h-3.5 w-3.5" />
                                    {opt.label}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">
                                Location <span className="text-rose-500">*</span>
                              </label>
                              <div className="relative">
                                <MapPin className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A94A6]" />
                                <Input
                                  className="pl-8.5"
                                  value={propertyForm.location}
                                  onChange={e => setPropertyForm({ ...propertyForm, location: e.target.value })}
                                  placeholder="e.g. Westlands, Nairobi"
                                />
                              </div>
                            </div>
                            <div className="space-y-1.5">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">
                                {propertyForm.type === 'bnb' ? 'Nightly rate' : 'Monthly rent'} <span className="text-rose-500">*</span>
                              </label>
                              <div className="relative">
                                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#8A94A6]">KSh</span>
                                <Input
                                  type="number"
                                  className="pl-11 pr-14 tabular-nums"
                                  value={propertyForm.price}
                                  onChange={e => setPropertyForm({ ...propertyForm, price: e.target.value })}
                                  placeholder="25,000"
                                />
                                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#8A94A6]">
                                  {propertyForm.type === 'bnb' ? '/night' : '/mo'}
                                </span>
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1.5">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Assign landlord</label>
                            <Select
                              value={propertyForm.landlordId}
                              onValueChange={(val) => setPropertyForm({ ...propertyForm, landlordId: val })}
                            >
                              <SelectTrigger className="h-9.5 rounded-lg">
                                <SelectValue placeholder="Select a landlord…" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={profile.uid}>Self ({profile.displayName})</SelectItem>
                                {users.filter(u => u.role === 'landlord').map(u => (
                                  <SelectItem key={u.uid} value={u.uid}>{u.displayName} ({u.email})</SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="space-y-2">
                            <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Description</label>
                            <PropertyDescriptionPresets
                              type={propertyForm.type as 'residential' | 'commercial' | 'bnb'}
                              location={propertyForm.location}
                              description={propertyForm.description}
                              onChangeDescription={(next) => setPropertyForm((prev) => ({ ...prev, description: next }))}
                            />
                            <Textarea
                              className="min-h-[76px] rounded-lg border-[#D0D5DD] text-sm dark:border-white/12 dark:bg-[#16191D]"
                              value={propertyForm.description}
                              onChange={e => setPropertyForm({ ...propertyForm, description: e.target.value })}
                              placeholder="Spacious, natural light, backup water, parking…"
                            />
                          </div>

                          {/* Custom Drag/Click Photo Dropzone with Thumbnails */}
                          <div className="space-y-2">
                            <div className="flex items-center justify-between">
                              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Photos</label>
                              {parseImageList(propertyForm.images).length > 0 && (
                                <span className="text-[11px] font-medium text-[#5F6C7B]">
                                  {parseImageList(propertyForm.images).length} attached
                                </span>
                              )}
                            </div>
                            {parseImageList(propertyForm.images).length > 0 && (
                              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                                {parseImageList(propertyForm.images).map((url, idx) => (
                                  <div key={`${url}-${idx}`} className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-[#221844]/[0.08] bg-[#F8F7FC] dark:border-white/10 dark:bg-white/5">
                                    <img src={resolveMediaUrl(url)} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
                                    <button
                                      type="button"
                                      aria-label="Remove photo"
                                      onClick={() => {
                                        const next = parseImageList(propertyForm.images).filter((_, i) => i !== idx);
                                        setPropertyForm({ ...propertyForm, images: next.join(', ') });
                                      }}
                                      className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white opacity-90 transition hover:bg-black"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                    {idx === 0 && (
                                      <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                                        Cover
                                      </span>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                            <PhotoCaptureControl
                              variant="tile"
                              multiple
                              defaultFacingMode="environment"
                              uploading={isUploading}
                              uploadLabel={parseImageList(propertyForm.images).length > 0 ? 'Upload more' : 'Upload photos'}
                              captureLabel="Take photo"
                              onFiles={handleImageUploadFiles}
                            />
                          </div>
                        </div>

                        <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex items-center justify-end gap-2">
                          <Button variant="outline" size="sm" onClick={() => setIsAddPropertyOpen(false)}>Cancel</Button>
                          <Button size="sm" onClick={handleAddProperty} disabled={busyAction !== null || isUploading}>
                            Add property
                          </Button>
                        </div>
                      </DialogContent>
                    </Dialog>
                  </div>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              <Table className="max-sm:[&_td]:px-3 max-sm:[&_th]:px-3">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="px-4 sm:px-5">Property</TableHead>
                    <TableHead className="hidden md:table-cell">Landlord</TableHead>
                    <TableHead className="hidden text-right md:table-cell">Rate</TableHead>
                    <TableHead className="hidden sm:table-cell">Status</TableHead>
                    {profile.isSuperAdmin && <TableHead className="hidden lg:table-cell">Platform</TableHead>}
                    <TableHead className="px-4 text-right sm:px-5"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedPropertyRows.map((row) => {
                    if (row.kind === 'unit') return renderAdminUnitRow(row.unit);
                    const open = expandedBuildingIds.includes(row.id) || Boolean(adminPropertySearch);
                    const landlord = users.find((u) => u.uid === (row.building?.landlordId || row.units[0]?.landlordId));
                    const available = row.units.filter((u) => u.status === 'available').length;
                    const rented = row.units.filter((u) => u.status === 'rented').length;
                    const prices = row.units.map((u) => Number(u.price) || 0);
                    const minPrice = Math.min(...prices);
                    const maxPrice = Math.max(...prices);
                    const platformName = platforms.find((plat) => plat.id === row.units[0]?.platformId)?.name;
                    return (
                      <Fragment key={`building-${row.id}`}>
                        <TableRow onClick={() => toggleBuildingRow(row.id)} className="group cursor-pointer" aria-expanded={open}>
                          <TableCell className="px-4 py-3 sm:px-5">
                            <div className="flex items-center gap-3">
                              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-sky-500 text-white">
                                <Building2 className="h-4.5 w-4.5" strokeWidth={1.75} />
                              </div>
                              <div className="min-w-0">
                                <p className="max-w-[12rem] truncate text-[13.5px] font-semibold text-[#161426] group-hover:text-violet-700 sm:max-w-xs dark:text-white dark:group-hover:text-violet-300">
                                  {row.building?.name || 'Building'}
                                </p>
                                <p className="mt-0.5 truncate text-xs text-[#5D5A73] dark:text-slate-400">
                                  {row.units.length} units · {available} available · {rented} rented
                                </p>
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="hidden md:table-cell">
                            <span className="max-w-[9rem] truncate text-[13px] font-medium text-[#1C2B33] dark:text-slate-200">
                              {landlord?.displayName || 'Unassigned'}
                            </span>
                          </TableCell>
                          <TableCell className="hidden text-right md:table-cell">
                            <span className="font-semibold tabular-nums text-[#1C2B33] dark:text-white">
                              {minPrice === maxPrice ? formatKes(minPrice) : `${formatKes(minPrice)} - ${formatKes(maxPrice)}`}
                            </span>
                          </TableCell>
                          <TableCell className="hidden sm:table-cell">
                            <span className="inline-flex items-center rounded-full bg-sky-50 px-2.5 py-0.5 text-[11.5px] font-medium text-sky-700 ring-1 ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300">
                              Building
                            </span>
                          </TableCell>
                          {profile.isSuperAdmin && (
                            <TableCell className="hidden lg:table-cell">
                              {platformName ? (
                                <span className="inline-flex rounded-md bg-[#F0F2F5] px-2 py-0.5 text-xs font-medium text-[#5F6C7B] dark:bg-white/8 dark:text-slate-300">{platformName}</span>
                              ) : (
                                <span className="text-xs text-[#8A94A6]">-</span>
                              )}
                            </TableCell>
                          )}
                          <TableCell className="px-4 py-3 text-right sm:px-5">
                            <ChevronDown className={`ml-auto h-4 w-4 text-[#8A94A6] transition-transform ${open ? 'rotate-180' : ''}`} />
                          </TableCell>
                        </TableRow>
                        {open && row.units.map((unit) => renderAdminUnitRow(unit, true))}
                      </Fragment>
                    );
                  })}
                  {paginatedPropertyRows.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={profile.isSuperAdmin ? 6 : 5} className="h-44 text-center">
                        <div className="flex flex-col items-center justify-center gap-2">
                          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#F0F2F5] text-[#5F6C7B] dark:bg-white/8 dark:text-slate-400">
                            <Building2 className="h-4 w-4" />
                          </span>
                          <p className="text-sm font-semibold text-[#1C2B33] dark:text-white">No matching properties</p>
                          <p className="text-xs text-[#5F6C7B] dark:text-slate-400">Try adjusting your status filter or add a new property.</p>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>

              <div className="px-4 pb-4 sm:px-5">
                <Pagination
                  page={adminPropertyPage}
                  pageCount={Math.max(1, totalAdminPropertyPages)}
                  total={adminPropertyRows.length}
                  pageSize={10}
                  onPageChange={setAdminPropertyPage}
                  label="buildings and units"
                />
              </div>
            </CardContent>
          </Card>

          <Card className="overflow-hidden py-0 gap-0">
            <CardHeader className="border-b border-[#1C2B33]/[0.07] px-4 py-4 dark:border-white/[0.07] sm:px-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardTitle className="text-[15px] font-semibold text-[#1C2B33] dark:text-white">Buildings</CardTitle>
                  <CardDescription className="text-xs text-[#5F6C7B] mt-0.5">Multi-unit structures and the units grouped inside them.</CardDescription>
                </div>
                <span className="rounded-full bg-[#F0F2F5] px-2.5 py-0.5 text-xs font-semibold tabular-nums text-[#5F6C7B] dark:bg-white/8 dark:text-slate-300">
                  {buildings.length}
                </span>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table className="max-sm:[&_td]:px-3 max-sm:[&_th]:px-3">
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="px-4 sm:px-5">Building</TableHead>
                    <TableHead className="hidden sm:table-cell">Location</TableHead>
                    <TableHead className="hidden text-right sm:table-cell">Units</TableHead>
                    <TableHead className="px-4 text-right sm:px-5"><span className="sr-only">Actions</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {buildingPager.pageItems.map((b) => {
                    const unitCount = properties.filter(p => p.buildingId === b.id).length;
                    return (
                      <TableRow key={b.id}>
                        <TableCell className="px-4 py-3 font-semibold text-[#1C2B33] sm:px-5 dark:text-white">{b.name}</TableCell>
                        <TableCell className="hidden text-xs text-[#5F6C7B] sm:table-cell dark:text-slate-400">{b.address || '-'}</TableCell>
                        <TableCell className="hidden text-right text-xs font-semibold tabular-nums text-[#1C2B33] sm:table-cell dark:text-slate-200">{unitCount}</TableCell>
                        <TableCell className="px-4 py-3 text-right sm:px-5">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Edit building"
                              aria-label="Edit building"
                              onClick={() => {
                                setEditBuildingForm({
                                  id: b.id,
                                  name: b.name,
                                  address: b.address || '',
                                  latitude: b.latitude == null ? null : Number(b.latitude),
                                  longitude: b.longitude == null ? null : Number(b.longitude),
                                });
                                setIsEditBuildingOpen(true);
                              }}
                            >
                              <Pencil />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              title="Delete building"
                              aria-label="Delete building"
                              onClick={() => handleDeleteBuilding(b.id)}
                              className="hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 dark:hover:text-red-300"
                            >
                              <Trash2 />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {buildings.length === 0 && (
                    <TableRow className="hover:bg-transparent">
                      <TableCell colSpan={4} className="h-32 text-center text-xs font-medium text-[#8A94A6]">
                        No buildings added yet.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
              <div className="px-4 pb-4 sm:px-5">
                <Pagination page={buildingPager.page} pageCount={buildingPager.pageCount} total={buildingPager.total} pageSize={buildingPager.pageSize} onPageChange={buildingPager.setPage} label="buildings" />
              </div>
            </CardContent>
          </Card>
          </div>
        )}

        {/* ── SUPER ADMIN REVENUE & ACCOUNTS TAB ── */}
        {activeTab === 'revenue' && profile.isSuperAdmin && (
          <SuperAdminRevenueView />
        )}

        {/* ── SUPER ADMIN PLANS & PRICING TAB ── */}
        {activeTab === 'plans' && profile.isSuperAdmin && (
          <SuperAdminPlansView />
        )}

        {/* ── NETWORK / WHITELABEL PLATFORMS TAB ── */}
        {activeTab === 'platforms' && profile.isSuperAdmin && (
          <Card className="overflow-hidden py-0 gap-0">
            <CardHeader className="p-4 sm:px-5 sm:py-3.5 border-b border-[#1C2B33]/[0.07] dark:border-white/[0.07] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-semibold text-[#5F6C7B] dark:text-slate-400">
                  <strong className="tabular-nums text-[#1C2B33] dark:text-white">{filteredPlats.length}</strong> whitelabel {filteredPlats.length === 1 ? 'workspace' : 'workspaces'}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setIsAddPlatformOpen(true)}
                >
                  <Plus />
                  Add platform
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setWhitelabelPlatform(null);
                    setWhitelabelClient(null);
                    setWhitelabelOpen(true);
                  }}
                >
                  <Palette />
                  Whitelabel a client
                </Button>
              </div>
              <div className="relative w-full sm:max-w-xs shrink-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
                <Input 
                  placeholder="Search platforms..." 
                  className="h-9 pl-8 text-xs font-semibold rounded-xl" 
                  value={platformSearch} 
                  onChange={(e) => { setPlatformSearch(e.target.value); setPlatformPage(1); }} 
                />
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <Table className="max-sm:[&_td]:px-2.5 max-sm:[&_th]:px-2.5">
                <TableHeader>
                  <TableRow className="bg-slate-50/70 dark:bg-slate-800/40">
                    <TableHead className="px-4 py-3">Platform</TableHead>
                    <TableHead className="hidden px-4 py-3 sm:table-cell">Theme &amp; font</TableHead>
                    <TableHead className="hidden px-4 py-3 md:table-cell">Owner</TableHead>
                    <TableHead className="px-4 py-3">Status</TableHead>
                    <TableHead className="text-right px-4 py-3">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedPlats.map((plat) => (
                    <TableRow key={plat.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                      <TableCell className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-zinc-200 bg-zinc-50 dark:border-zinc-700 dark:bg-zinc-800">
                            {plat.brandLogoUrl ? (
                              <img src={resolveMediaUrl(plat.brandLogoUrl)} alt="" className="h-full w-full object-contain p-0.5" />
                            ) : (
                              <Globe className="h-3.5 w-3.5 text-zinc-400" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-xs text-slate-900 dark:text-white">{plat.name}</p>
                            <p className="truncate font-mono text-[10px] text-slate-400">{plat.slug}</p>
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden px-4 py-3 text-xs sm:table-cell">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {plat.brandPrimaryColor && (
                            <span
                              title={`Primary: ${plat.brandPrimaryColor}`}
                              className="h-4 w-4 rounded-full border border-black/10"
                              style={{ backgroundColor: plat.brandPrimaryColor }}
                            />
                          )}
                          {plat.brandSecondaryColor && (
                            <span
                              title={`Secondary: ${plat.brandSecondaryColor}`}
                              className="h-4 w-4 rounded-full border border-black/10"
                              style={{ backgroundColor: plat.brandSecondaryColor }}
                            />
                          )}
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            {getBrandFontOption(plat.brandFont).label}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="hidden px-4 py-3 text-xs font-normal text-slate-500 md:table-cell">{plat.ownerEmail}</TableCell>
                      <TableCell className="px-4 py-3">
                        <Badge variant={plat.status === 'active' ? 'success' : 'destructive'}>
                          {plat.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right px-4 py-3">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => {
                              navigator.clipboard.writeText(`${window.location.origin}/p/${plat.slug}`);
                              toast.success(`Copied /p/${plat.slug} link`);
                            }}
                            title="Copy platform link"
                          >
                            <Copy />
                            <span className="hidden md:inline">Copy URL</span>
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => {
                              setWhitelabelPlatform(plat);
                              setWhitelabelClient(null);
                              setWhitelabelOpen(true);
                            }}
                          >
                            <Palette />
                            Branding
                          </Button>
                          <Button
                            variant="outline"
                            size="xs"
                            onClick={() => togglePlatformStatus(plat.id, plat.status, plat.name)}
                          >
                            {plat.status === 'active' ? 'Suspend' : 'Activate'}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                  {paginatedPlats.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={5} className="h-32 text-center text-slate-400 font-medium text-xs">
                        No whitelabeled client workspaces yet. Click &ldquo;Whitelabel a client&rdquo; to customize a client&apos;s logo, colors, and font.
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>

              <div className="px-4 pb-4 sm:px-5">
                <Pagination
                  page={platformPage}
                  pageCount={Math.max(1, totalPlatformPages)}
                  total={filteredPlats.length}
                  pageSize={10}
                  onPageChange={setPlatformPage}
                  label="platforms"
                />
              </div>
            </CardContent>
          </Card>
        )}

        {/* ── LISTING VERIFICATION TAB ── */}
        {activeTab === 'verification' && profile.isSuperAdmin && (
          <div className="animate-in fade-in duration-300">
            <ListingVerificationPanel />
          </div>
        )}

        {/* ── AUDIT LOG TAB ── */}
        {activeTab === 'audit' && profile.isSuperAdmin && (
          <Card className="border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-2xl shadow-xs overflow-hidden">
            <CardHeader className="p-4 sm:p-6 border-b border-slate-100 dark:border-slate-800">
              <div className="flex flex-col xl:flex-row xl:items-center gap-4 justify-between">
                <div className="max-sm:hidden">
                  <CardTitle className="text-lg font-bold flex items-center gap-2 text-slate-900 dark:text-white">
                    <ClipboardList className="h-4 w-4 text-slate-400" />
                    System Audit Trail
                  </CardTitle>
                  <CardDescription className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Important actions by admins and users, newest first.
                  </CardDescription>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="relative w-full sm:max-w-xs shrink-0">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3 w-3 text-slate-400" />
                    <Input 
                      placeholder="Search audit events..." 
                      className="h-9 pl-8 text-xs font-semibold rounded-xl" 
                      value={auditSearch} 
                      onChange={(e) => { setAuditSearch(e.target.value); setAuditLogPage(1); }} 
                    />
                  </div>
                  {/* User filter */}
                  <div className="relative">
                    <select
                      className="h-9 rounded-xl border border-slate-200/80 dark:border-slate-700 bg-white dark:bg-slate-800 pl-3 pr-8 text-xs font-semibold text-slate-700 dark:text-slate-200 outline-none focus:ring-2 focus:ring-slate-900/10 cursor-pointer"
                      value={auditUserId}
                      onChange={e => { setAuditUserId(e.target.value); setAuditLogPage(1); }}
                    >
                      <option value="all">All Actors</option>
                      {users.map(u => (
                        <option key={u.uid} value={u.uid}>{u.displayName} ({u.email})</option>
                      ))}
                    </select>
                  </div>

                  <Button variant="outline" size="sm" onClick={exportAuditCSV}>
                    <Download size="1em" className="text-zinc-400" />
                    Export CSV
                  </Button>
                </div>
              </div>
            </CardHeader>

            <CardContent className="p-0">
              {auditLoading ? (
                <div className="flex items-center justify-center py-16 gap-3">
                  <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                  <span className="text-xs font-semibold text-slate-400">Loading audit trail...</span>
                </div>
              ) : (
                <>
                  {/* Mobile stacked cards — prevents horizontal scroll on 390px viewports */}
                  <ul className="divide-y divide-slate-100 dark:divide-slate-800 sm:hidden">
                    {paginatedAudits.map((log) => {
                      const email = log.userEmail || 'system';
                      const colorClass = ACTION_COLORS[log.action] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
                      return (
                        <li key={log.id} className="space-y-2 px-4 py-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className={`inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${colorClass}`}>
                              {log.action.replace(/_/g, ' ')}
                            </span>
                            <span className="text-[11px] font-mono text-slate-400">
                              {new Date(log.createdAt).toLocaleDateString('en-KE', { day: '2-digit', month: 'short' })}{' '}
                              {new Date(log.createdAt).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="truncate font-medium text-slate-700 dark:text-slate-200">{email}</span>
                            <span className="shrink-0 capitalize text-slate-500">{log.resource || '-'}</span>
                          </div>
                          {log.metadata && Object.keys(log.metadata).length > 0 && (
                            <details className="cursor-pointer">
                              <summary className="text-[11px] font-semibold text-slate-500 list-none">View details</summary>
                              <pre className="mt-1 overflow-x-auto rounded-lg border border-slate-200/80 bg-slate-50 p-2 font-mono text-[10px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                                {JSON.stringify(log.metadata, null, 2)}
                              </pre>
                            </details>
                          )}
                        </li>
                      );
                    })}
                    {paginatedAudits.length === 0 && (
                      <li className="py-12 text-center text-xs font-medium text-slate-400">
                        No audit trail entries matched the filter criteria.
                      </li>
                    )}
                  </ul>

                  <Table className="hidden sm:table">
                    <TableHeader>
                      <TableRow className="bg-slate-50/70 dark:bg-slate-800/40">
                        <TableHead className="px-4 py-3">Timestamp</TableHead>
                        <TableHead className="px-4 py-3">User</TableHead>
                        <TableHead className="px-4 py-3">Action</TableHead>
                        <TableHead className="px-4 py-3">Resource</TableHead>
                        <TableHead className="px-4 py-3 text-right">Metadata</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {paginatedAudits.map((log) => {
                        const email = log.userEmail || 'system';
                        const colorClass = ACTION_COLORS[log.action] || 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300';
                        return (
                          <TableRow key={log.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/30 transition-colors">
                            <TableCell className="px-4 py-3">
                              <div className="flex flex-col">
                                <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                  {new Date(log.createdAt).toLocaleDateString('en-KE', { day: '2-digit', month: 'short', year: 'numeric' })}
                                </span>
                                <span className="text-[10px] text-slate-400 font-mono">
                                  {new Date(log.createdAt).toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <div className="h-6 w-6 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center text-[10px] font-bold shrink-0">
                                  {email.charAt(0).toUpperCase()}
                                </div>
                                <span className="text-xs text-slate-600 dark:text-slate-300 truncate max-w-[160px]">
                                  {email}
                                </span>
                              </div>
                            </TableCell>
                            <TableCell className="px-4 py-3">
                              <span className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${colorClass}`}>
                                {log.action.replace(/_/g, ' ')}
                              </span>
                            </TableCell>
                            <TableCell className="px-4 py-3 text-xs text-slate-500 capitalize">
                              {log.resource || '-'}
                            </TableCell>
                            <TableCell className="px-4 py-3 text-right">
                              {log.metadata && Object.keys(log.metadata).length > 0 ? (
                                <details className="cursor-pointer inline-block text-left">
                                  <summary className="text-[11px] font-semibold text-slate-500 hover:text-slate-900 transition-colors list-none">
                                    View JSON
                                  </summary>
                                  <pre className="mt-1 text-[10px] bg-slate-50 dark:bg-slate-800 rounded-lg p-2 font-mono text-slate-700 dark:text-slate-300 max-w-xs overflow-x-auto border border-slate-200/80 dark:border-slate-700">
                                    {JSON.stringify(log.metadata, null, 2)}
                                  </pre>
                                </details>
                              ) : (
                                <span className="text-slate-300 text-xs">-</span>
                              )}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      {paginatedAudits.length === 0 && (
                        <TableRow>
                          <TableCell colSpan={5} className="h-32 text-center text-slate-400 font-medium text-xs">
                            No audit trail entries matched the filter criteria.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </>
              )}

              <div className="px-4 pb-4 sm:px-5">
                <Pagination
                  page={auditLogPage}
                  pageCount={Math.max(1, totalAuditLogPages)}
                  total={filteredAudits.length}
                  pageSize={15}
                  onPageChange={setAuditLogPage}
                  label="events"
                />
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Slide-Over Property Inspector Drawer (Meta Business Suite style) */}
      {inspectingProperty && (() => {
        const p = inspectingProperty;
        const typeInfo = propertyTypeMeta(p.type);
        const TypeIcon = typeInfo.icon;
        const photos = parseImageList(p.images);
        const landlord = users.find((u) => u.uid === p.landlordId);
        const platformName = platforms.find((plat) => plat.id === p.platformId)?.name;

        return (
          <div
            className="fixed inset-0 z-50 flex justify-end bg-[#0F172A]/45 backdrop-blur-[2px] animate-in fade-in duration-150"
            onClick={() => setInspectingProperty(null)}
            role="dialog"
            aria-modal="true"
            aria-label={`Inspect ${p.title}`}
          >
            <div
              className="flex h-full w-full max-w-md flex-col border-l border-[#1C2B33]/[0.10] bg-white shadow-2xl animate-in slide-in-from-right duration-200 dark:border-white/[0.10] dark:bg-[#1A1D21]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-[#1C2B33]/[0.08] px-5 py-4 dark:border-white/[0.08]">
                <div className="min-w-0 pr-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-[#8A94A6]">Property inspector</p>
                  <h3 className="truncate text-base font-semibold text-[#1C2B33] dark:text-white">{p.title}</h3>
                </div>
                <Button variant="ghost" size="icon-sm" onClick={() => setInspectingProperty(null)} aria-label="Close inspector">
                  <X className="h-4 w-4" />
                </Button>
              </div>

              <div className="flex-1 space-y-5 overflow-y-auto p-5">
                {/* Cover Preview */}
                <div className="relative aspect-[16/10] w-full overflow-hidden rounded-xl border border-[#1C2B33]/[0.08] bg-[#F0F2F5] dark:border-white/[0.08] dark:bg-white/[0.04]">
                  {photos[0] ? (
                    <img src={resolveMediaUrl(photos[0])} alt="" className="h-full w-full object-cover" />
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1.5 text-[#8A94A6]">
                      <TypeIcon className="h-7 w-7" strokeWidth={1.5} />
                      <span className="text-xs font-medium">No cover photo</span>
                    </div>
                  )}
                  <span
                    className={`absolute left-3 top-3 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold shadow-sm backdrop-blur-md ${
                      p.status === 'available'
                        ? 'bg-white/95 text-violet-700'
                        : p.status === 'rented'
                          ? 'bg-white/95 text-indigo-700'
                          : 'bg-white/95 text-amber-700'
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${p.status === 'available' ? 'bg-violet-600' : p.status === 'rented' ? 'bg-indigo-500' : 'bg-amber-500'}`} />
                    {p.status === 'available' ? 'Available' : p.status === 'rented' ? 'Rented' : 'Booked'}
                  </span>
                </div>

                {photos.length > 1 && (
                  <div className="grid grid-cols-4 gap-2">
                    {photos.slice(1, 5).map((url, idx) => (
                      <div key={idx} className="aspect-square overflow-hidden rounded-lg border border-[#1C2B33]/[0.08] bg-[#F7F8FA]">
                        <img src={resolveMediaUrl(url)} alt="" className="h-full w-full object-cover" loading="lazy" />
                      </div>
                    ))}
                  </div>
                )}

                {/* Key Metrics Grid */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-xl border border-[#1C2B33]/[0.08] bg-[#F7F8FA] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <p className="text-[11px] font-medium text-[#5F6C7B] dark:text-slate-400">Rate</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums text-[#1C2B33] dark:text-white">
                      {formatKes(p.price)}
                      <span className="text-xs font-normal text-[#8A94A6]">{typeInfo.suffix}</span>
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#1C2B33]/[0.08] bg-[#F7F8FA] p-3.5 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <p className="text-[11px] font-medium text-[#5F6C7B] dark:text-slate-400">Category</p>
                    <p className="mt-1 flex items-center gap-1.5 text-sm font-semibold text-[#161426] dark:text-white">
                      <TypeIcon className="h-4 w-4 text-violet-700 dark:text-violet-400" />
                      {typeInfo.label}
                    </p>
                  </div>
                </div>

                {/* Metadata rows */}
                <div className="divide-y divide-[#1C2B33]/[0.07] rounded-xl border border-[#1C2B33]/[0.08] dark:divide-white/[0.07] dark:border-white/[0.08]">
                  <div className="flex items-center justify-between px-4 py-3 text-xs">
                    <span className="text-[#5F6C7B] dark:text-slate-400">Location</span>
                    <span className="font-medium text-[#1C2B33] dark:text-slate-100">{p.location || '-'}</span>
                  </div>
                  <div className="flex items-center justify-between px-4 py-3 text-xs">
                    <span className="text-[#5F6C7B] dark:text-slate-400">Landlord</span>
                    <span className="font-medium text-[#1C2B33] dark:text-slate-100">{landlord ? landlord.displayName : 'Unassigned'}</span>
                  </div>
                  {profile.isSuperAdmin && (
                    <div className="flex items-center justify-between px-4 py-3 text-xs">
                      <span className="text-[#5F6C7B] dark:text-slate-400">Platform</span>
                      <span className="font-medium text-[#1C2B33] dark:text-slate-100">{platformName || 'Root'}</span>
                    </div>
                  )}
                </div>

                {p.description && (
                  <div className="space-y-1.5">
                    <p className="text-xs font-semibold text-[#1C2B33] dark:text-white">Description</p>
                    <p className="text-xs leading-relaxed text-[#5F6C7B] dark:text-slate-400">{p.description}</p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] px-5 py-3.5 dark:border-white/[0.08] dark:bg-[#16191D]">
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => {
                    const id = p.id;
                    setInspectingProperty(null);
                    handleDeleteProperty(id);
                  }}
                >
                  <Trash2 />
                  Delete
                </Button>
                <div className="flex items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelectedPropertyToAssign(p.id);
                      setAssignLandlordId(p.landlordId || '');
                      setInspectingProperty(null);
                      setIsAssignLandlordOpen(true);
                    }}
                  >
                    Assign landlord
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setEditingProperty(p);
                      setInspectingProperty(null);
                      setIsEditPropertyOpen(true);
                    }}
                  >
                    Edit unit
                  </Button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Profile Settings Dialog */}
      <Dialog open={isProfileOpen} onOpenChange={setIsProfileOpen}>
        <DialogContent className="sm:max-w-[440px] p-0 gap-0 overflow-hidden">
          <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
            <DialogTitle className="text-base font-semibold">Account settings</DialogTitle>
            <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">Update your personal details and profile photo.</DialogDescription>
          </div>
          <div className="p-6 space-y-4">
            <div className="flex flex-col items-center gap-3">
              <div className="relative h-20 w-20 rounded-full overflow-hidden bg-violet-50 dark:bg-white/10 ring-2 ring-violet-500/20">
                <img src={resolveMediaUrl(adminProfile.avatarUrl) || `https://api.dicebear.com/7.x/avataaars/svg?seed=${profile.uid}`} alt="Profile" className="h-full w-full object-cover" />
              </div>
              <PhotoCaptureControl
                defaultFacingMode="user"
                uploading={isUploading}
                uploadLabel="Upload photo"
                captureLabel="Take photo"
                onFiles={handleAvatarUploadFiles}
              />
              {isUploading && <p className="text-xs font-medium text-violet-700 animate-pulse">Uploading photo…</p>}
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Display name</label>
              <Input value={adminProfile.displayName} onChange={e => setAdminProfile({...adminProfile, displayName: e.target.value})} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Phone</label>
              <Input value={adminProfile.phone} onChange={e => setAdminProfile({...adminProfile, phone: e.target.value})} />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Address</label>
              <Textarea className="rounded-lg border-[#D0D5DD] dark:border-white/12 dark:bg-[#16191D]" value={adminProfile.address} onChange={e => setAdminProfile({...adminProfile, address: e.target.value})} />
            </div>
          </div>
          <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setIsProfileOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={handleUpdateProfile} disabled={busyAction !== null}>Save changes</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Assign Landlord Dialog */}
      <Dialog open={isAssignLandlordOpen} onOpenChange={setIsAssignLandlordOpen}>
        <DialogContent className="sm:max-w-[440px] p-0 gap-0 overflow-hidden">
          <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
            <DialogTitle className="text-base font-semibold">Assign landlord</DialogTitle>
            <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">
              Transfer management ownership of this unit to a landlord account.
            </DialogDescription>
          </div>
          <div className="p-6 space-y-4">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Landlord</label>
              <Select value={assignLandlordId} onValueChange={setAssignLandlordId}>
                <SelectTrigger className="h-9.5 rounded-lg">
                  <SelectValue placeholder="Choose a landlord…" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={profile.uid}>Self ({profile.displayName})</SelectItem>
                  {users.filter(u => u.role === 'landlord').map(u => (
                    <SelectItem key={u.uid} value={u.uid}>{u.displayName} ({u.email})</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setIsAssignLandlordOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={handleAssignPropertyLandlord} disabled={busyAction !== null || !assignLandlordId}>Save assignment</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Property Dialog */}
      <Dialog open={isEditPropertyOpen} onOpenChange={setIsEditPropertyOpen}>
        <DialogContent className="sm:max-w-[520px] p-0 gap-0 overflow-hidden flex flex-col max-h-[90vh]">
          <div className="px-6 py-4 border-b border-[#1C2B33]/[0.08] dark:border-white/[0.08]">
            <DialogTitle className="text-base font-semibold">Edit property</DialogTitle>
            <DialogDescription className="text-xs text-[#5F6C7B] mt-0.5">Changes update live for tenants and house hunters.</DialogDescription>
          </div>
          {editingProperty && (
            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Property title</label>
                <Input
                  value={editingProperty.title}
                  onChange={e => setEditingProperty({ ...editingProperty, title: e.target.value })}
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Property type</label>
                <div className="grid grid-cols-3 gap-2">
                  {PROPERTY_TYPE_OPTIONS.map((opt) => {
                    const Icon = opt.icon;
                    const selected = editingProperty.type === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setEditingProperty({ ...editingProperty, type: opt.id })}
                        className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                          selected
                            ? 'border-[#5B21B6] ring-2 ring-violet-500/20 text-violet-800 dark:border-violet-400 dark:text-violet-300'
                            : 'border-[#D5D2E3] bg-white text-[#5D5A73] hover:bg-[#F8F7FC] hover:text-[#161426] dark:border-white/12 dark:bg-[#161722] dark:text-slate-400'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Location</label>
                  <div className="relative">
                    <MapPin className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#8A94A6]" />
                    <Input
                      className="pl-8.5"
                      value={editingProperty.location}
                      onChange={e => setEditingProperty({ ...editingProperty, location: e.target.value })}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">
                    {editingProperty.type === 'bnb' ? 'Nightly rate' : 'Monthly rent'}
                  </label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-[#8A94A6]">KSh</span>
                    <Input
                      type="number"
                      className="pl-11 pr-14 tabular-nums"
                      value={editingProperty.price}
                      onChange={e => setEditingProperty({ ...editingProperty, price: parseFloat(e.target.value) || 0 })}
                    />
                    <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-medium text-[#8A94A6]">
                      {editingProperty.type === 'bnb' ? '/night' : '/mo'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Landlord</label>
                <Select
                  value={editingProperty.landlordId || ''}
                  onValueChange={(val) => setEditingProperty({ ...editingProperty, landlordId: val })}
                >
                  <SelectTrigger className="h-9.5 rounded-lg">
                    <SelectValue placeholder="Choose a landlord…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={profile.uid}>Self ({profile.displayName})</SelectItem>
                    {users.filter(u => u.role === 'landlord').map(u => (
                      <SelectItem key={u.uid} value={u.uid}>{u.displayName} ({u.email})</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-2">
                <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Description</label>
                <PropertyDescriptionPresets
                  type={(editingProperty.type || 'residential') as 'residential' | 'commercial' | 'bnb'}
                  location={editingProperty.location}
                  description={editingProperty.description || ''}
                  onChangeDescription={(next) => setEditingProperty({ ...editingProperty, description: next })}
                />
                <Textarea
                  className="min-h-[76px] rounded-lg border-[#D0D5DD] text-sm dark:border-white/12 dark:bg-[#16191D]"
                  value={editingProperty.description || ''}
                  onChange={e => setEditingProperty({ ...editingProperty, description: e.target.value })}
                />
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-[#1C2B33] dark:text-slate-200">Photos</label>
                  {parseImageList(editingProperty.images).length > 0 && (
                    <span className="text-[11px] font-medium text-[#5F6C7B]">
                      {parseImageList(editingProperty.images).length} attached
                    </span>
                  )}
                </div>
                {parseImageList(editingProperty.images).length > 0 && (
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {parseImageList(editingProperty.images).map((url, idx) => (
                      <div key={`${url}-${idx}`} className="group relative aspect-[4/3] overflow-hidden rounded-lg border border-[#221844]/[0.08] bg-[#F8F7FC] dark:border-white/10 dark:bg-white/5">
                        <img src={resolveMediaUrl(url)} alt="" className="h-full w-full object-cover" loading="lazy" decoding="async" />
                        <button
                          type="button"
                          aria-label="Remove photo"
                          onClick={() => {
                            const next = parseImageList(editingProperty.images).filter((_, i) => i !== idx);
                            setEditingProperty({ ...editingProperty, images: next });
                          }}
                          className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white opacity-90 transition hover:bg-black"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                        {idx === 0 && (
                          <span className="absolute bottom-1 left-1 rounded bg-black/65 px-1.5 py-0.5 text-[10px] font-semibold text-white">
                            Cover
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <PhotoCaptureControl
                  variant="tile"
                  multiple
                  defaultFacingMode="environment"
                  uploading={isUploading}
                  uploadLabel={parseImageList(editingProperty.images).length > 0 ? 'Upload more' : 'Upload photos'}
                  captureLabel="Take photo"
                  onFiles={handleEditImageUploadFiles}
                />
              </div>
            </div>
          )}
          <div className="px-6 py-3.5 border-t border-[#1C2B33]/[0.08] bg-[#F7F8FA] dark:border-white/[0.08] dark:bg-[#16191D] flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => setIsEditPropertyOpen(false)}>Cancel</Button>
            <Button size="sm" onClick={handleUpdateProperty} disabled={busyAction !== null || isUploading}>Save changes</Button>
          </div>
        </DialogContent>
      </Dialog>

      {profile.isSuperAdmin && (
        <SuperAdminWhitelabelDialog
          open={whitelabelOpen}
          onOpenChange={setWhitelabelOpen}
          platform={whitelabelPlatform}
          client={whitelabelClient}
          eligibleClients={users
            .filter((u) => !u.isSuperAdmin && (u.role === 'landlord' || u.role === 'admin'))
            .map((u) => ({
              uid: u.uid,
              displayName: u.displayName,
              email: u.email,
              role: u.role,
              platformId: u.platformId ?? null,
            }))}
          onSaved={(savedPlat, clientUid) => {
            setPlatforms((prev) => {
              const exists = prev.some((p) => p.id === savedPlat.id);
              if (exists) {
                return prev.map((p) => (p.id === savedPlat.id ? { ...p, ...savedPlat } : p));
              }
              return [{ ...(savedPlat as Platform), createdAt: new Date().toISOString() }, ...prev];
            });
            if (clientUid) {
              setUsers((prev) =>
                prev.map((u) => (u.uid === clientUid ? { ...u, platformId: savedPlat.id } : u)),
              );
            }
            void queryClient.invalidateQueries({ queryKey: ['admin-dashboard'] });
          }}
        />
      )}

    </div>
  );
}
