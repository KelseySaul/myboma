import { openPlanAndBilling } from './PlanLockedBadge';
import { greetingName } from '../../../shared/coManagerScope';
import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Banknote, Building2, HardHat, Home, KeyRound, LayoutGrid, Receipt, UserPlus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { getExtraUnitMonthlyPrice, getSubscriptionFeatures, isFreePlan, parseSubscriptionPlan, type PendingLandlordSubscription } from '../../../shared/landlordSubscription';
import { normalizeRentPayment } from '../../../shared/rentUtils';
import LandlordSignupFields, { defaultLandlordSignupState } from './LandlordSignupFields';
import LandlordSubscriptionPay from './LandlordSubscriptionPay';
import AddUnitsDialog from './AddUnitsDialog';
import {
  addPropertyManager,
  assignTenant,
  type AssignTenantOptions,
  cancelLandlordInvitation,
  completeLeaseDepositRefund,
  createBuilding,
  createExpense,
  createProperties,
  deleteBuilding,
  deleteNotification,
  deleteProperty,
  deleteTenant,
  markAllNotificationsRead,
  markNotificationRead,
  markRentPaymentManual,
  rejectRentPaymentManual,
  type MoveOutSettlementPayload,
  provisionUser,
  removeCaretaker,
  resendLandlordInvitation,
  sendBulkRentReminders,
  sendRentReminder,
  settleTenantMoveOut,
  syncRentInvoices,
  updateBuilding,
  updateCaretakerAssignments,
  updateCaretakerReport,
  updateMaintenanceRequestStatus,
  updateProperty,
} from '../lib/api';
import { logAudit } from '../lib/audit';
import { queryKeys, useLandlordDashboard, useSubscriptionPlans } from '../lib/queries';
import type { UserProfile } from '../App';
import OverviewTab from './landlord/OverviewTab';
import PropertiesTab from './landlord/PropertiesTab';
import TenantsTab from './landlord/TenantsTab';
import TeamTab from './landlord/TeamTab';
import PendingInvitesTab from './landlord/PendingInvitesTab';
import PaymentsTab from './landlord/PaymentsTab';
import MaintenanceTab from './landlord/MaintenanceTab';
import NotificationsTab from './landlord/NotificationsTab';
import DemoLockedPage, { isDemoLockedTab } from './DemoLockedPage';
import { SuperAdminAccountFilterBar, SuperAdminAccountGate } from './admin/SuperAdminAccountFilter';
import PropertyFormDialog, { type PropertyFormValues } from './landlord/PropertyFormDialog';
import {
  AssignDialog,
  BuildingDialog,
  type BuildingSaveValues,
  BulkUnitsDialog,
  ConfirmDialog,
  ExpenseDialog,
  InviteTenantDialog,
  ManagerDialog,
  type ConfirmRequest,
} from './landlord/dialogs';
import { CompleteDepositRefundDialog, MoveOutSettlementDialog } from './landlord/MoveOutSettlementDialog';
import { useBusy } from './landlord/ui';
import LeaseTermsDialog from './landlord/LeaseTermsDialog';
import { BottomSheet, SheetAction } from './ui-mobile/BottomSheet';
import { FloatingActionButton } from './ui-mobile/FloatingActionButton';
import type { TileTone } from '@/components/ui/icon-tile';
import type { LucideIcon } from 'lucide-react';
import { invoiceBalance } from '../../../shared/billing';
import type {
  Booking,
  Building,
  CaretakerMember,
  CaretakerReport,
  Expense,
  Invitation,
  LandlordTab,
  Lease,
  MaintenanceRequest,
  Notification,
  Property,
  RentPayment,
  Tenant,
} from './landlord/types';

interface LandlordDashboardProps {
  sharedPortfolio?: boolean;
  portfolioPhone?: string;
  showRentSetup?: boolean;
  profile: UserProfile;
  activeTab: string;
  setActiveTab: (tab: string) => void;
  superAdminAccountIds?: string[];
  onChangeSuperAdminAccountIds?: (ids: string[]) => void;
}

const SUPER_ADMIN_TAB_CONTEXT: Record<LandlordTab, string> = {
  dashboard: 'Overview',
  properties: 'Properties',
  tenants: 'Tenants',
  caretakers: 'Caretakers & reports',
  pending: 'Pending invites',
  finances: 'Rent & payments',
  maintenance: 'Maintenance',
  automations: 'Notifications',
};

const SUPER_ADMIN_TAB_GATE_LABEL: Record<LandlordTab, string> = {
  dashboard: 'the dashboard overview',
  properties: 'properties',
  tenants: 'tenants',
  caretakers: 'caretakers & reports',
  pending: 'pending invites',
  finances: 'rent & payments',
  maintenance: 'maintenance requests',
  automations: 'notifications',
};

export default function LandlordDashboard({
  sharedPortfolio = false,
  portfolioPhone,
  showRentSetup = true,
  profile,
  activeTab,
  setActiveTab,
  superAdminAccountIds,
  onChangeSuperAdminAccountIds,
}: LandlordDashboardProps) {
  const queryClient = useQueryClient();
  const isSuperAdminScoped = Boolean(profile.isSuperAdmin && onChangeSuperAdminAccountIds);
  const selectedAccountIds = superAdminAccountIds ?? [];
  const needsAccountSelection = isSuperAdminScoped && selectedAccountIds.length === 0;
  const shouldSyncOwnInvoices = !isSuperAdminScoped || selectedAccountIds.includes(profile.uid);
  const { data: livePlans } = useSubscriptionPlans();
  const features = useMemo(
    () => getSubscriptionFeatures(profile, livePlans),
    [profile.subscriptionPlan, profile.role, profile.extraUnits, profile.customUnitLimit, profile.customBuildingLimit, livePlans],
  );
  // Paid plans with a unit limit can buy extra units instead of upgrading the whole plan.
  const canAddUnits = useMemo(() => {
    const parsed = parseSubscriptionPlan(profile.subscriptionPlan ?? null);
    const current = parsed ? livePlans?.find((p) => p.id === parsed.tier) : undefined;
    const expires = profile.subscriptionExpiresAt ? new Date(profile.subscriptionExpiresAt).getTime() : 0;
    return Boolean(
      !profile.complimentary &&
        !profile.trialEndsAt &&
        current &&
        getExtraUnitMonthlyPrice(current) !== null &&
        profile.subscriptionStatus === 'active' &&
        expires > Date.now(),
    );
  }, [profile.subscriptionPlan, profile.subscriptionStatus, profile.subscriptionExpiresAt, profile.complimentary, profile.trialEndsAt, livePlans]);
  const isPlatformAdmin = Boolean(profile.isAdmin || profile.isSuperAdmin);
  // Free plan allows up to 2 units and 1 building; paid plans scale up to unlimited.
  const onFreePlan = isFreePlan(profile.subscriptionPlan) && !isPlatformAdmin;
  const allowBuildings = features.maxBuildings === null || features.maxBuildings > 0;
  const { run, isBusy } = useBusy();

  // Catch-up invoice generation once per visit (the daily job is the main path); the
  // dashboard GET never writes, so the first fetch waits for this.
  const [syncedUid, setSyncedUid] = useState<string | null>(null);
  useEffect(() => {
    if (!shouldSyncOwnInvoices) {
      setSyncedUid(profile.uid);
      return;
    }
    let active = true;
    syncRentInvoices()
      .catch(() => undefined)
      .finally(() => active && setSyncedUid(profile.uid));
    return () => {
      active = false;
    };
  }, [profile.uid, shouldSyncOwnInvoices]);

  const { data, error, isPending } = useLandlordDashboard(profile.uid, {
    enabled: !needsAccountSelection && (!shouldSyncOwnInvoices || syncedUid === profile.uid),
    accountIds: isSuperAdminScoped ? selectedAccountIds : undefined,
  });
  useEffect(() => {
    if (error) toast.error('Could not load your dashboard. Check your connection and try again.');
  }, [error]);

  const raw = data as (typeof data & { leases?: Lease[]; endedLeases?: Lease[]; registeredEmails?: string[]; caretakers?: CaretakerMember[]; caretakerReports?: CaretakerReport[] }) | undefined;
  const properties = (raw?.properties ?? []) as Property[];
  const buildings = (raw?.buildings ?? []) as Building[];
  const requests = (raw?.requests ?? []) as MaintenanceRequest[];
  const payments = useMemo(() => (raw?.payments ?? []).map((row) => normalizeRentPayment(row as any) as RentPayment), [raw?.payments]);
  const bookings = (raw?.bookings ?? []) as Booking[];
  const expenses = (raw?.expenses ?? []) as Expense[];
  const invitations = (raw?.invitations ?? []) as Invitation[];
  const notifications = (raw?.notifications ?? []) as Notification[];
  const leases = (raw?.leases ?? []) as Lease[];
  const endedLeases = (raw?.endedLeases ?? []) as Lease[];
  const depositsHeldTotal = useMemo(
    () =>
      leases
        .filter((l) => l.depositStatus !== 'unpaid' && l.depositStatus !== 'none')
        .reduce((sum, l) => sum + Number(l.depositAmount || 0), 0),
    [leases],
  );
  const caretakers = (raw?.caretakers ?? []) as CaretakerMember[];
  const caretakerReports = (raw?.caretakerReports ?? []) as CaretakerReport[];
  const registered = useMemo(() => new Set((raw?.registeredEmails ?? []).map((e) => e.toLowerCase())), [raw?.registeredEmails]);
  const pendingInvitations = useMemo(
    () => invitations.filter((inv) => !registered.has(inv.email.toLowerCase())),
    [invitations, registered],
  );
  const pendingCaretakerInvites = useMemo(
    () => pendingInvitations.filter((inv) => inv.role === 'caretaker'),
    [pendingInvitations],
  );
  const loading = !needsAccountSelection && (isPending || (shouldSyncOwnInvoices && syncedUid !== profile.uid));

  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: queryKeys.landlordDashboard(profile.uid, isSuperAdminScoped ? selectedAccountIds : undefined),
    });

  /* Derived lookups ---------------------------------------------------------- */

  const nameByEmail = useMemo(() => {
    const map = new Map<string, string>();
    for (const inv of invitations) if (inv.displayName) map.set(inv.email.toLowerCase(), inv.displayName);
    return map;
  }, [invitations]);

  const tenantName = (emailOrId: string) => nameByEmail.get(String(emailOrId).toLowerCase()) || emailOrId || 'Tenant';
  const propertyName = (id: string) => {
    const p = properties.find((x) => x.id === id);
    return p ? `${p.title}${p.unitNumber ? ` (${p.unitNumber})` : ''}` : 'Removed property';
  };

  const tenants = useMemo<Tenant[]>(() => {
    const emails = new Map<string, Invitation | null>();
    for (const inv of invitations) {
      if (inv.role === 'caretaker') continue;
      emails.set(inv.email.toLowerCase(), inv);
    }
    for (const p of properties) if (p.tenantId?.includes('@') && !emails.has(p.tenantId.toLowerCase())) emails.set(p.tenantId.toLowerCase(), null);

    return [...emails.entries()].map(([email, inv]) => {
      const units = properties.filter((p) => p.tenantId?.toLowerCase() === email);
      const unpaid = payments.filter((p) => String(p.tenantId).toLowerCase() === email && p.status !== 'paid');
      const overdue = unpaid.some((p) => p.status === 'overdue' || new Date(p.dueDate).getTime() < Date.now() - 86_400_000);
      const hasAccount = registered.has(email) || !inv;
      return {
        email,
        name: inv?.displayName || '',
        phone: inv?.phone || '',
        hasAccount,
        units,
        lease: leases.find((l) => l.tenantEmail.toLowerCase() === email),
        balance: unpaid.reduce((s, p) => s + invoiceBalance(p), 0),
        status: (!hasAccount ? 'invited' : overdue ? 'overdue' : units.length ? 'active' : 'no-unit') as Tenant['status'],
        invitedAt: inv?.createdAt ?? '',
      };
    }).sort((a, b) => Number(b.status === 'overdue') - Number(a.status === 'overdue') || a.email.localeCompare(b.email));
  }, [invitations, properties, payments, leases, registered]);

  const vacantUnits = properties.filter((p) => p.status === 'available');
  const remainingUnits = features.maxListings == null ? null : Math.max(features.maxListings - properties.length, 0);

  /* Dialog state ------------------------------------------------------------- */

  const [propertyDialog, setPropertyDialog] = useState<{ open: boolean; property: Property | null }>({ open: false, property: null });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [assign, setAssign] = useState<{ open: boolean; property?: Property | null; email?: string | null }>({ open: false });
  const [buildingDialog, setBuildingDialog] = useState<{ open: boolean; building: Building | null }>({ open: false, building: null });
  const [bulkOpen, setBulkOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [managerFor, setManagerFor] = useState<Property | null>(null);
  const [confirm, setConfirm] = useState<ConfirmRequest | null>(null);
  const [leaseTerms, setLeaseTerms] = useState<{ lease: Lease; label: string } | null>(null);
  const [moveOutTarget, setMoveOutTarget] = useState<Tenant | null>(null);
  const [refundLeaseTarget, setRefundLeaseTarget] = useState<Lease | null>(null);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [addUnitsOpen, setAddUnitsOpen] = useState(false);
  const [upgradeForm, setUpgradeForm] = useState<PendingLandlordSubscription>(() => ({
    ...defaultLandlordSignupState(),
    tier: 'starter',
    rentPayoutMethod: profile.rentPayoutMethod ?? 'cash',
    mpesaSettlementPhone: profile.phone ?? '',
    bankName: profile.bankName ?? '',
    bankAccountNumber: profile.bankAccountNumber ?? '',
    bankAccountName: profile.bankAccountName ?? '',
  }));

  const tab: LandlordTab = (['properties', 'tenants', 'caretakers', 'pending', 'finances', 'maintenance', 'automations'] as const).includes(activeTab as any)
    ? (activeTab as LandlordTab)
    : 'dashboard';

  /* Actions ------------------------------------------------------------------ */

  const showPlan = () => {
    if (sharedPortfolio) openPlanAndBilling(() => setActiveTab('settings'));
    else setUpgradeOpen(true);
  };

  const openAddProperty = () => {
    if (remainingUnits === 0) {
      if (sharedPortfolio) {
        toast.info('This portfolio has reached its unit limit. Ask the landlord to add more units.');
        return;
      }
      if (profile.complimentary) {
        toast.info(`Your account allows ${features.maxListings} ${features.maxListings === 1 ? 'unit' : 'units'}. Contact MyBoma support to raise your limit.`);
        return;
      }
      if (canAddUnits) {
        toast.info(`You're using all ${features.maxListings} units. Add more units to keep going.`);
        setAddUnitsOpen(true);
      } else {
        toast.info(`Your ${features.label} plan allows ${features.maxListings} ${features.maxListings === 1 ? 'unit' : 'units'}. Upgrade to add more.`);
        setUpgradeOpen(true);
      }
      return;
    }
    setPropertyDialog({ open: true, property: null });
  };

  const saveProperty = async (values: PropertyFormValues) => {
    const body = {
      title: values.title.trim(),
      unitNumber: values.unitNumber.trim() || null,
      buildingId: allowBuildings && values.buildingId !== 'none' ? values.buildingId : null,
      type: values.type,
      price: Number(values.price),
      location: values.location.trim(),
      description: values.description.trim(),
      amenities: values.amenities.split(',').map((a) => a.trim()).filter(Boolean),
      images: values.images,
      contactPhone: values.contactPhone.trim() || null,
    };
    try {
      if (propertyDialog.property) {
        const { status } = values;
        await updateProperty(propertyDialog.property.id, propertyDialog.property.status === 'rented' ? body : { ...body, status });
        toast.success('Property updated');
      } else {
        await createProperties([body]);
        toast.success('Property added. The MyBoma team will call you to verify it before it appears on the homepage listings.');
      }
      await refresh();
      setPropertyDialog({ open: false, property: null });
    } catch (err: any) {
      toast.error(err.message || 'Could not save the property');
    }
  };

  const remind = (payment: RentPayment) =>
    run(`remind-${payment.id}`, async () => {
      try {
        await sendRentReminder(payment.id);
        toast.success(`Reminder sent to ${tenantName(payment.tenantId)}`);
      } catch (err: any) {
        toast.error(err.message || 'Could not send the reminder');
      }
    });

  const remindAll = (targets: RentPayment[]) => {
    if (!targets.length) return;
    setConfirm({
      title: `Send ${targets.length} rent ${targets.length === 1 ? 'reminder' : 'reminders'}?`,
      body: `MyBoma will notify ${targets.length} ${targets.length === 1 ? 'tenant' : 'tenants'} with unpaid or upcoming rent by email, push and in-app notice.`,
      confirmLabel: `Send ${targets.length} ${targets.length === 1 ? 'reminder' : 'reminders'}`,
      action: async () => {
        await run('remind-bulk', async () => {
          const result = await sendBulkRentReminders(targets.map((p) => p.id));
          toast.success(result.sent > 0 ? `Sent ${result.sent} rent ${result.sent === 1 ? 'reminder' : 'reminders'}` : 'No reminders were sent');
        });
      },
    });
  };

  const recordCash = (payment: RentPayment) => {
    const submittedReceipt =
      typeof payment.paymentMetadata?.submittedReceipt === 'string'
        ? payment.paymentMetadata.submittedReceipt
        : null;
    const isVerifying = payment.status === 'verifying';
    setConfirm({
      title: isVerifying ? 'Confirm tenant payment' : 'Mark rent as paid',
      body: isVerifying
        ? `Confirm ${tenantName(payment.tenantId)}'s payment of KSh ${invoiceBalance(payment).toLocaleString('en-KE')}${submittedReceipt ? ` (${submittedReceipt})` : ''}? They will receive a receipt immediately.`
        : `Mark ${tenantName(payment.tenantId)}'s remaining KSh ${invoiceBalance(payment).toLocaleString('en-KE')} as paid? They will get a receipt.`,
      confirmLabel: isVerifying ? 'Confirm paid' : 'Mark as paid',
      action: async () => {
        await run(`cash-${payment.id}`, async () => {
          await markRentPaymentManual(
            payment.id,
            isVerifying
              ? `Confirmed tenant payment${submittedReceipt ? ` (${submittedReceipt})` : ''}`
              : 'Landlord recorded a cash payment',
          );
          logAudit('PAYMENT_MARK_PAID', 'rentPayment', payment.id, { provider: 'manual' });
          await syncRentInvoices().catch(() => undefined);
          await refresh();
          toast.success(isVerifying ? 'Payment confirmed' : 'Payment recorded');
        });
      },
    });
  };

  const rejectCash = (payment: RentPayment) => {
    const submittedReceipt =
      typeof payment.paymentMetadata?.submittedReceipt === 'string'
        ? payment.paymentMetadata.submittedReceipt
        : null;
    setConfirm({
      title: 'Reject payment reference',
      body: `Reject ${tenantName(payment.tenantId)}'s submitted proof${submittedReceipt ? ` (${submittedReceipt})` : ''}? The invoice will reopen so the tenant can submit the correct M-Pesa code or bank reference.`,
      confirmLabel: 'Reject submission',
      danger: true,
      action: async () => {
        await run(`reject-${payment.id}`, async () => {
          await rejectRentPaymentManual(payment.id, 'Payment could not be verified in landlord account');
          await refresh();
          toast.success('Submission rejected. Tenant notified to resubmit.');
        });
      },
    });
  };

  const inviteTenant = async (values: {
    email: string;
    name: string;
    phone: string;
    propertyId: string;
    initialPayments?: AssignTenantOptions;
  }) => {
    const targetLandlordId = isSuperAdminScoped && selectedAccountIds.length === 1 ? selectedAccountIds[0] : profile.uid;
    const result = await provisionUser({
      email: values.email,
      displayName: values.name,
      phone: values.phone || undefined,
      role: 'tenant',
      platformId: profile.platformId,
      landlordId: targetLandlordId,
    });
    logAudit('TENANT_INVITE', 'user', values.email);
    if (values.propertyId !== 'none') await assignTenant(values.propertyId, values.email, values.initialPayments);
    await refresh();
    toast.success(result.existing ? `${values.email} already has an account and was added to your tenants` : `Invite sent to ${values.email}`);
  };

  const updateCaretakerCoverage = async (caretaker: CaretakerMember, propertyIds: string[]) => {
    await updateCaretakerAssignments(caretaker.uid, propertyIds);
    await refresh();
    toast.success(`${caretaker.displayName}'s buildings updated`);
  };

  const inviteCaretaker = async (values: { displayName: string; email: string; phone: string; propertyIds: string[] }) => {
    const targetLandlordId = isSuperAdminScoped && selectedAccountIds.length === 1 ? selectedAccountIds[0] : profile.uid;
    await provisionUser({
      email: values.email,
      displayName: values.displayName,
      phone: values.phone || undefined,
      role: 'caretaker',
      platformId: profile.platformId,
      landlordId: targetLandlordId,
      propertyIds: values.propertyIds.length ? values.propertyIds : undefined,
    });
    logAudit('CARETAKER_INVITE', 'user', values.email);
    await refresh();
    toast.success(`Caretaker invite sent to ${values.email}`);
  };

  const handleRemoveCaretaker = (caretaker: CaretakerMember) => {
    setConfirm({
      title: 'Remove caretaker',
      body: `Remove ${caretaker.displayName} (${caretaker.email}) from your team? They will lose access to your units and repair queue.`,
      confirmLabel: 'Remove caretaker',
      danger: true,
      action: async () => {
        await run(`remove-ct-${caretaker.uid}`, async () => {
          await removeCaretaker(caretaker.uid);
          await refresh();
          toast.success(`${caretaker.displayName} removed from your team`);
        });
      },
    });
  };

  const handleUpdateCaretakerReport = (
    report: CaretakerReport,
    status: 'open' | 'acknowledged' | 'resolved',
    landlordNotes?: string,
  ) =>
    run(`report-${report.id}`, async () => {
      try {
        await updateCaretakerReport(report.id, {
          status,
          landlordNotes: landlordNotes?.trim() || null,
        });
        await refresh();
        toast.success(`Report marked ${status}. Your caretaker has been notified.`);
      } catch (err: any) {
        toast.error(err.message || 'Could not update report');
      }
    });

  const resendInvite = (target: { email: string }) => {
    const emailLower = target.email.toLowerCase();
    return run(`resend-${emailLower}`, async () => {
      try {
        await resendLandlordInvitation(emailLower);
        await refresh();
        toast.success(`New invite sent to ${emailLower}. The old link no longer works.`);
      } catch (err: any) {
        toast.error(err.message || 'Could not resend the invite');
      }
    });
  };

  const cancelInvite = (inv: Invitation) => {
    const emailLower = inv.email.toLowerCase();
    setConfirm({
      title: 'Cancel pending invite',
      body: `Cancel the invitation for ${inv.displayName || inv.email}? Their setup link will stop working and any pre-assigned unit will become available again.`,
      confirmLabel: 'Cancel invite',
      danger: true,
      action: async () => {
        await run(`cancel-invite-${emailLower}`, async () => {
          await cancelLandlordInvitation(emailLower);
          await refresh();
          toast.success(`Invitation for ${inv.email} cancelled`);
        });
      },
    });
  };

  const assignToUnit = async (propertyId: string, email: string, options?: AssignTenantOptions) => {
    const res = await assignTenant(propertyId, email, options);
    await refresh();
    if (options?.prepaidMonths && options.prepaidMonths > 0) {
      toast.success(
        `Tenant assigned. ${options.prepaidMonths} ${options.prepaidMonths === 1 ? 'month' : 'months'} of rent recorded as paid${res.nextDueDate ? ` (next invoice due ${res.nextDueDate})` : ''}.`,
      );
    } else if (options?.depositPaid) {
      toast.success('Tenant assigned with security deposit recorded as held.');
    } else if (options?.requireDeposit || options?.billDepositWithFirstRent) {
      toast.success('Tenant assigned. Combined move-in invoice (deposit + 1st month rent) created.');
    } else {
      toast.success('Tenant assigned. Their first rent invoice has been created.');
    }
  };

  const tenantMoveOut = (tenant: Tenant) => {
    setMoveOutTarget(tenant);
  };

  const handleConfirmMoveOut = async (email: string, payload: MoveOutSettlementPayload) => {
    const res = await settleTenantMoveOut(email, payload);
    await refresh();
    if (res.summary && res.summary.refundDue > 0) {
      toast.success(
        res.refundStatus === 'refunded'
          ? `Tenant moved out. KSh ${Math.round(res.summary.refundDue).toLocaleString('en-KE')} deposit refund recorded & statement emailed.`
          : `Tenant moved out. KSh ${Math.round(res.summary.refundDue).toLocaleString('en-KE')} deposit refund queued & statement emailed.`,
      );
    } else {
      toast.success('Tenant moved out & move-out settlement statement emailed.');
    }
  };

  const handleCompleteDepositRefund = async (
    leaseId: string,
    body: { refundMethod: 'mpesa' | 'bank' | 'cash'; refundReference?: string | null },
  ) => {
    await completeLeaseDepositRefund(leaseId, body);
    await refresh();
    toast.success('Deposit refund recorded and confirmation receipt emailed to the tenant.');
  };

  const removeTenant = (tenant: Tenant) =>
    setConfirm({
      title: 'Remove tenant',
      body: `Remove ${tenant.name || tenant.email} from your tenants? They are moved out of any unit and unpaid invoices are cancelled. Paid records are kept.`,
      confirmLabel: 'Remove tenant',
      danger: true,
      action: async () => {
        await deleteTenant(tenant.email);
        await refresh();
        toast.success('Tenant removed');
      },
    });

  const removeProperty = (property: Property) =>
    setConfirm({
      title: 'Delete property',
      body: `Delete ${property.title}? Its listing, photos and invoices are removed. This cannot be undone.`,
      confirmLabel: 'Delete property',
      danger: true,
      action: async () => {
        await deleteProperty(property.id);
        await refresh();
        toast.success('Property deleted');
      },
    });

  const saveBuilding = async ({ photoUrl, photoUnitKeys, newUnits, ...details }: BuildingSaveValues) => {
    const editing = buildingDialog.building;
    const saved = editing ? await updateBuilding(editing.id, details) : await createBuilding(details);
    const buildingId = editing?.id ?? String(saved.id);
    const withPhoto = (key: string, images: string[]) =>
      photoUrl && photoUnitKeys.includes(key) ? [photoUrl, ...images.filter((url) => url !== photoUrl)] : images;

    if (newUnits && newUnits.count > 0) {
      await createProperties(
        Array.from({ length: newUnits.count }, (_, i) => {
          const unitNumber = `${newUnits.prefix}${newUnits.start + i}`;
          return {
            buildingId,
            unitNumber,
            title: `${details.name} ${unitNumber}`,
            description: '',
            type: newUnits.type,
            price: newUnits.price,
            location: details.address || details.name,
            amenities: [],
            images: withPhoto(`new:${unitNumber}`, []),
          };
        }),
      );
    }
    if (photoUrl && editing) {
      // The photo becomes the cover of each chosen existing unit.
      const existing = properties.filter((p) => p.buildingId === editing.id && photoUnitKeys.includes(p.id));
      await Promise.all(existing.map((unit) => updateProperty(unit.id, { images: withPhoto(unit.id, unit.images || []) })));
    }
    await refresh();
    const added = newUnits?.count ? ` with ${newUnits.count} ${newUnits.count === 1 ? 'unit' : 'units'}` : '';
    toast.success(editing ? `Building updated${added ? ` and ${newUnits!.count} added` : ''}` : `Building added${added}`);
  };

  const removeBuilding = (building: Building) =>
    setConfirm({
      title: 'Delete building',
      body: `Delete ${building.name}? Units inside it are kept and simply no longer grouped.`,
      confirmLabel: 'Delete building',
      danger: true,
      action: async () => {
        await deleteBuilding(building.id);
        await refresh();
        toast.success('Building deleted');
      },
    });

  const createBulk = async (values: { buildingId: string; type: Property['type']; price: number; prefix: string; start: number; count: number }) => {
    const building = buildings.find((b) => b.id === values.buildingId);
    if (!building) throw new Error('Choose a building.');
    const units = Array.from({ length: values.count }, (_, i) => {
      const unitNumber = `${values.prefix}${values.start + i}`;
      return {
        buildingId: building.id,
        unitNumber,
        title: `${building.name} ${unitNumber}`,
        description: '',
        type: values.type,
        price: values.price,
        location: building.address || building.name,
        amenities: [],
        images: [],
      };
    });
    await createProperties(units);
    await refresh();
    toast.success(`${values.count} units created`);
  };

  const saveExpense = async (values: Parameters<typeof createExpense>[0]) => {
    await createExpense(values);
    await refresh();
    toast.success('Expense saved');
  };

  const addManager = async (email: string) => {
    if (!managerFor) return;
    await addPropertyManager(managerFor.id, email, 'manager');
    toast.success(`${email} can now help manage ${managerFor.title}`);
  };

  const setRequestStatus = (request: MaintenanceRequest, status: MaintenanceRequest['status'], resolutionNotes?: string) =>
    run(`req-${request.id}`, async () => {
      try {
        await updateMaintenanceRequestStatus(
          request.id,
          status,
          resolutionNotes !== undefined ? resolutionNotes.trim() || null : undefined,
        );
        await refresh();
        toast.success(
          status === 'resolved'
            ? 'Marked as fixed. The tenant has been told.'
            : status === request.status
              ? 'Update note saved for the tenant.'
              : 'Status updated',
        );
      } catch (err: any) {
        toast.error(err.message || 'Could not update the request');
      }
    });

  const findOpenInvoiceForTenant = (tenant: Tenant) =>
    payments
      .filter((p) => String(p.tenantId).toLowerCase() === tenant.email.toLowerCase() && p.status !== 'paid')
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime())[0] ?? null;

  const remindTenant = (tenant: Tenant) => {
    const invoice = findOpenInvoiceForTenant(tenant);
    if (!invoice) {
      toast.info(`${tenant.name || tenant.email} has no unpaid invoices.`);
      return;
    }
    void remind(invoice);
  };

  const recordTenantPayment = (tenant: Tenant) => {
    const invoice = findOpenInvoiceForTenant(tenant);
    if (!invoice) {
      toast.info(`${tenant.name || tenant.email} has no unpaid invoices.`);
      return;
    }
    recordCash(invoice);
  };

  const invalidateUnread = () => queryClient.invalidateQueries({ queryKey: queryKeys.unreadCountAll() });

  const markRead = (n: Notification) =>
    run(`read-${n.id}`, async () => {
      try {
        await markNotificationRead(n.id);
        await Promise.all([refresh(), invalidateUnread()]);
      } catch {
        toast.error('Could not update the notification');
      }
    });

  const markAllRead = () =>
    run('read-all', async () => {
      try {
        await markAllNotificationsRead();
        await Promise.all([refresh(), invalidateUnread()]);
      } catch {
        toast.error('Could not update notifications');
      }
    });

  const removeNotification = (n: Notification) =>
    run(`del-${n.id}`, async () => {
      try {
        await deleteNotification(n.id);
        await Promise.all([refresh(), invalidateUnread()]);
      } catch (err: any) {
        toast.error(err.message || 'Could not delete the notification');
      }
    });

  const openAssignForProperty = (property: Property) => setAssign({ open: true, property });
  const openAssignForTenant = (tenant: Tenant) => {
    if (!vacantUnits.length) {
      toast.info('All your units are occupied. Add a property or move a tenant out first.');
      return;
    }
    setAssign({ open: true, email: tenant.email });
  };

  /* Phone "+" button --------------------------------------------------------- */

  // Phones get one "+" button for every add action instead of rows of buttons. Only the
  // landlord's own workspace uses it; admins viewing these tabs keep the page buttons.
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  const fabTabs: LandlordTab[] = ['dashboard', 'properties', 'tenants', 'maintenance', 'pending'];
  const mobileFab =
    profile.role === 'landlord' && !needsAccountSelection && !(profile.isDemo && isDemoLockedTab(tab)) && fabTabs.includes(tab);

  // Rent goes somewhere only once a payout method (and its details) is saved in Settings.
  const payoutReady = useMemo(() => {
    if (profile.role !== 'landlord' || isSuperAdminScoped) return null;
    const method = profile.rentPayoutMethod;
    if (method === 'cash') return true;
    if (method === 'bank') return Boolean(profile.bankName && profile.bankAccountNumber);
    if (method === 'mpesa') {
      if (profile.mpesaAccountType === 'paybill') return Boolean(profile.mpesaPaybillNumber && profile.mpesaPaybillAccount);
      if (profile.mpesaAccountType === 'till') return Boolean(profile.mpesaTillNumber);
      return Boolean(profile.mpesaSettlementPhone);
    }
    return false;
  }, [profile, isSuperAdminScoped]);

  const addActions: { id: string; icon: LucideIcon; tone: TileTone; label: string; hint: string; onSelect: () => void }[] = [
    { id: 'property', icon: Home, tone: 'properties', label: 'Add property', hint: 'A house or unit with its rent', onSelect: openAddProperty },
    ...(allowBuildings
      ? [{ id: 'building', icon: Building2, tone: 'commercial' as TileTone, label: 'Add building', hint: 'Group units under one address', onSelect: () => setBuildingDialog({ open: true, building: null }) }]
      : []),
    ...(allowBuildings && buildings.length > 0
      ? [{ id: 'units', icon: LayoutGrid, tone: 'properties' as TileTone, label: 'Add units', hint: 'Several units in a building at once', onSelect: () => setBulkOpen(true) }]
      : []),
    { id: 'tenant', icon: UserPlus, tone: 'tenants', label: 'Invite tenant', hint: 'Send them a setup link by email', onSelect: () => setInviteOpen(true) },
    ...(vacantUnits.length > 0
      ? [{ id: 'assign', icon: KeyRound, tone: 'invites' as TileTone, label: 'Move a tenant in', hint: 'Put a tenant in a vacant unit', onSelect: () => setAssign({ open: true }) }]
      : []),
    { id: 'payment', icon: Banknote, tone: 'payments', label: 'Record payment', hint: 'Rent received in cash, M-Pesa or bank', onSelect: () => setActiveTab('finances') },
    { id: 'expense', icon: Receipt, tone: 'revenue', label: 'Log expense', hint: 'Repairs, bills and other costs', onSelect: () => setExpenseOpen(true) },
    { id: 'caretaker', icon: HardHat, tone: 'caretakers', label: 'Add a caretaker', hint: 'Someone to look after your buildings', onSelect: () => setActiveTab('caretakers') },
  ];
  // The current page's main action goes first.
  const leadAction = tab === 'properties' ? 'property' : tab === 'tenants' || tab === 'pending' ? 'tenant' : null;
  const sortedAddActions = leadAction
    ? [...addActions.filter((a) => a.id === leadAction), ...addActions.filter((a) => a.id !== leadAction)]
    : addActions;

  /* Render ------------------------------------------------------------------- */

  const firstName = greetingName(profile.displayName);

  return (
    <div className={`w-full min-w-0 px-3.5 pt-4 sm:px-6 sm:pb-10 sm:pt-6 lg:px-8 animate-in fade-in duration-300 ${mobileFab ? 'pb-20' : 'pb-6'}`}>
      {isSuperAdminScoped && (
        <SuperAdminAccountFilterBar
          profile={profile}
          selectedIds={selectedAccountIds}
          onChange={onChangeSuperAdminAccountIds!}
          contextLabel={SUPER_ADMIN_TAB_CONTEXT[tab]}
        />
      )}

      {needsAccountSelection ? (
        <SuperAdminAccountGate
          profile={profile}
          pageLabel={SUPER_ADMIN_TAB_GATE_LABEL[tab]}
          onSelectIds={onChangeSuperAdminAccountIds!}
        />
      ) : profile.isDemo && isDemoLockedTab(tab) ? (
        <DemoLockedPage tab={tab} />
      ) : (
        <>
          {tab === 'dashboard' && (
            <OverviewTab
              firstName={firstName}
              loading={loading}
              properties={properties}
              payments={payments}
              requests={requests}
              pendingInvitesCount={pendingInvitations.length}
              uid={profile.uid}
              buildingsCount={buildings.length}
              tenantsCount={tenants.length}
              payoutReady={showRentSetup ? payoutReady : null}
              mobileFab={mobileFab}
              onOpenSettings={() => setActiveTab('settings')}
              onAddUnitsToBuilding={allowBuildings && buildings.length > 0 ? () => setBulkOpen(true) : undefined}
              tenantName={tenantName}
              propertyName={propertyName}
              maintenanceEnabled={features.maintenanceHub}
              planLabel={features.label}
              sharedPortfolio={sharedPortfolio}
              buildingLimit={features.maxBuildings}
              unitLimit={features.maxListings}
              onFreePlan={onFreePlan}
              isBusy={isBusy}
              onOpenTab={(next) => setActiveTab(next)}
              onRemind={remind}
              onRemindAll={remindAll}
              onRecordCash={recordCash}
              onRejectCash={rejectCash}
              onAssignProperty={openAssignForProperty}
              onAddProperty={openAddProperty}
              onInviteTenant={() => setInviteOpen(true)}
              onUpgrade={showPlan}
              onAddUnits={!sharedPortfolio && canAddUnits ? () => setAddUnitsOpen(true) : undefined}
            />
          )}

          {tab === 'properties' && (
            <PropertiesTab
              properties={properties}
              buildings={buildings}
              allowBuildings={allowBuildings}
              onFreePlan={onFreePlan && !sharedPortfolio}
              mobileFab={mobileFab}
              tenantName={tenantName}
              onAdd={openAddProperty}
              onAddBulk={() => setBulkOpen(true)}
              onEdit={(property) => setPropertyDialog({ open: true, property })}
              onDelete={removeProperty}
              onAssign={openAssignForProperty}
              onShareAccess={setManagerFor}
              onAddBuilding={() => setBuildingDialog({ open: true, building: null })}
              onEditBuilding={(building) => setBuildingDialog({ open: true, building })}
              onDeleteBuilding={removeBuilding}
              onUpgrade={showPlan}
            />
          )}

          {tab === 'tenants' && (
            <TenantsTab
              tenants={tenants}
              endedLeases={endedLeases}
              tenantName={tenantName}
              propertyName={propertyName}
              isBusy={isBusy}
              mobileFab={mobileFab}
              onInvite={() => setInviteOpen(true)}
              onResend={resendInvite}
              onAssign={openAssignForTenant}
              onUnassign={tenantMoveOut}
              onRemove={removeTenant}
              onCompleteDepositRefund={setRefundLeaseTarget}
              onEditLeaseTerms={(lease, label) => setLeaseTerms({ lease, label })}
              onRemindTenant={remindTenant}
              onRecordTenantPayment={recordTenantPayment}
            />
          )}

          {tab === 'caretakers' && (
            <TeamTab
              enabled={features.caretakerAccess || isPlatformAdmin}
              onUpgrade={showPlan}
              caretakers={caretakers}
              pendingCaretakerInvites={pendingCaretakerInvites}
              reports={caretakerReports}
              properties={properties}
              buildings={buildings}
              isBusy={isBusy}
              onInviteCaretaker={inviteCaretaker}
              onUpdateCaretakerCoverage={updateCaretakerCoverage}
              onResendInvite={resendInvite}
              onCancelInvite={cancelInvite}
              onRemoveCaretaker={handleRemoveCaretaker}
              onUpdateReport={handleUpdateCaretakerReport}
            />
          )}

          {tab === 'pending' && (
            <PendingInvitesTab
              invitations={pendingInvitations}
              properties={properties}
              isBusy={isBusy}
              mobileFab={mobileFab}
              onInvite={() => setInviteOpen(true)}
              onResend={resendInvite}
              onCancel={cancelInvite}
            />
          )}

          {tab === 'finances' && (
            <PaymentsTab
              profile={profile}
              buildings={buildings}
              accountIds={isSuperAdminScoped ? selectedAccountIds : undefined}
              onRefresh={refresh}
              properties={properties}
              payments={payments}
              expenses={expenses}
              bookings={bookings}
              depositsHeldTotal={depositsHeldTotal}
              tenantName={tenantName}
              propertyName={propertyName}
              isBusy={isBusy}
              onRemind={remind}
              onRemindAll={remindAll}
              onRecordCash={recordCash}
              onRejectCash={rejectCash}
              onAssignProperty={openAssignForProperty}
              onRecordExpense={() => setExpenseOpen(true)}
              onOpenSettings={() => setActiveTab('settings')}
            />
          )}

          {tab === 'maintenance' && (
            <MaintenanceTab
              enabled={features.maintenanceHub}
              requests={requests}
              propertyName={propertyName}
              tenantName={tenantName}
              isBusy={isBusy}
              onStatusChange={setRequestStatus}
              onUpgrade={showPlan}
            />
          )}

          {tab === 'automations' && (
            <NotificationsTab
              notifications={notifications}
              isBusy={isBusy}
              onMarkRead={markRead}
              onMarkAllRead={markAllRead}
              onDelete={removeNotification}
              onOpenTab={(next) => setActiveTab(next)}
            />
          )}
        </>
      )}

      {mobileFab && !loading && (
        <>
          <FloatingActionButton
            aria-label="Add"
            data-tour={tab === 'properties' ? 'landlord-add-property' : tab === 'dashboard' ? 'landlord-quick-actions' : undefined}
            onClick={() => setAddSheetOpen(true)}
          />
          <BottomSheet open={addSheetOpen} onOpenChange={setAddSheetOpen} title="Add">
            {sortedAddActions.map(({ id, ...action }) => (
              <SheetAction key={id} {...action} />
            ))}
          </BottomSheet>
        </>
      )}

      <PropertyFormDialog
        open={propertyDialog.open}
        property={propertyDialog.property}
        buildings={buildings}
        allowBuildings={allowBuildings}
        defaultContactPhone={sharedPortfolio ? portfolioPhone : profile.phone}
        onClose={() => setPropertyDialog({ open: false, property: null })}
        onSubmit={saveProperty}
      />
      <InviteTenantDialog open={inviteOpen} onClose={() => setInviteOpen(false)} vacantUnits={vacantUnits} onInvite={inviteTenant} />
      <AssignDialog
        open={assign.open}
        onClose={() => setAssign({ open: false })}
        fixedProperty={assign.property}
        fixedEmail={assign.email}
        vacantUnits={vacantUnits}
        tenantOptions={tenants.filter((t) => t.units.length === 0).map((t) => ({ email: t.email, name: t.name }))}
        onAssign={assignToUnit}
      />
      <BuildingDialog
        open={buildingDialog.open}
        building={buildingDialog.building}
        existingUnits={buildingDialog.building ? properties.filter((p) => p.buildingId === buildingDialog.building!.id) : []}
        remainingUnits={remainingUnits}
        onClose={() => setBuildingDialog({ open: false, building: null })}
        onSave={saveBuilding}
      />
      <BulkUnitsDialog open={bulkOpen} onClose={() => setBulkOpen(false)} buildings={buildings} remaining={remainingUnits} onCreate={createBulk} />
      <ExpenseDialog open={expenseOpen} onClose={() => setExpenseOpen(false)} properties={properties} onSave={saveExpense} />
      <ManagerDialog open={Boolean(managerFor)} property={managerFor} onClose={() => setManagerFor(null)} onAdd={addManager} />
      <MoveOutSettlementDialog tenant={moveOutTarget} onClose={() => setMoveOutTarget(null)} onConfirm={handleConfirmMoveOut} />
      <CompleteDepositRefundDialog
        lease={refundLeaseTarget}
        tenantName={refundLeaseTarget ? tenantName(refundLeaseTarget.tenantEmail) : ''}
        propertyName={refundLeaseTarget ? propertyName(refundLeaseTarget.propertyId) : ''}
        onClose={() => setRefundLeaseTarget(null)}
        onSubmit={handleCompleteDepositRefund}
      />
      <ConfirmDialog request={confirm} onClose={() => setConfirm(null)} />
      <LeaseTermsDialog
        lease={leaseTerms?.lease ?? null}
        tenantLabel={leaseTerms?.label ?? ''}
        onClose={() => setLeaseTerms(null)}
        onSaved={() => {
          toast.success('Lease terms saved.');
          refresh();
        }}
      />

      <AddUnitsDialog open={addUnitsOpen} onOpenChange={setAddUnitsOpen} profile={profile} onUpgrade={showPlan} />

      <Dialog open={upgradeOpen} onOpenChange={setUpgradeOpen}>
        <DialogContent size="md">
          <DialogHeader>
            <DialogTitle>Upgrade your plan</DialogTitle>
            <DialogDescription>Add more units, buildings and repair tracking. Plans are prepaid and never renew automatically.</DialogDescription>
          </DialogHeader>
          <LandlordSignupFields
            value={upgradeForm}
            onChange={setUpgradeForm}
            showPayment
            paymentSlot={
              upgradeForm.tier === 'free' ? (
                <p className="rounded-xl bg-zinc-50 px-3 py-2 text-center text-sm text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300">
                  You are already on the free plan. Choose a paid plan to upgrade.
                </p>
              ) : (
                <LandlordSubscriptionPay payload={upgradeForm} phone={profile.phone ?? undefined} />
              )
            }
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
