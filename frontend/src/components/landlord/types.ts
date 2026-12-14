import type { InvoiceLine, RecurringCharge } from '../../../../shared/billing';

export interface Building {
  id: string;
  platformId?: string;
  name: string;
  address: string;
  latitude?: number | null;
  longitude?: number | null;
  landlordId: string;
  waterRatePerUnit?: number | string | null;
  managementFeePercent?: number | string | null;
}

export type PropertyType = 'residential' | 'commercial' | 'bnb';
export type PropertyStatus = 'available' | 'rented' | 'booked';

export interface Property {
  id: string;
  platformId?: string;
  landlordId: string;
  buildingId?: string | null;
  unitNumber?: string | null;
  title: string;
  description: string;
  type: PropertyType;
  price: number;
  location: string;
  images: string[];
  status: PropertyStatus;
  amenities: string[];
  tenantId?: string | null;
  recurringCharges?: RecurringCharge[];
  accountRef?: string | null;
  contactPhone?: string | null;
  /** Set once the MyBoma team verifies the listing for the homepage feed. */
  listingVerifiedAt?: string | null;
}

export type RequestStatus = 'pending' | 'in-progress' | 'resolved';

export interface MaintenanceRequest {
  id: string;
  tenantId: string;
  propertyId: string;
  landlordId: string;
  title: string;
  description: string;
  status: RequestStatus;
  priority: 'low' | 'medium' | 'high' | 'urgent';
  resolutionNotes?: string | null;
  updatedAt?: string | null;
  createdAt: string;
}

export interface CaretakerMember {
  uid: string;
  email: string;
  displayName: string;
  phone?: string | null;
  avatarUrl?: string | null;
  status: 'active' | 'suspended';
  createdAt: string;
  /** Units the caretaker is linked to; empty means all of the landlord's properties. */
  assignedPropertyIds?: string[];
}

export interface CaretakerReport {
  id: string;
  landlordId: string;
  caretakerId: string;
  propertyId?: string | null;
  buildingId?: string | null;
  category: 'maintenance' | 'security' | 'cleanliness' | 'utility' | 'tenant_issue' | 'inspection' | 'other';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  title: string;
  description: string;
  images: string[];
  status: 'open' | 'acknowledged' | 'resolved';
  landlordNotes?: string | null;
  caretakerName?: string | null;
  caretakerEmail?: string | null;
  caretakerPhone?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RentPayment {
  id: string;
  tenantId: string;
  propertyId: string;
  landlordId: string;
  amount: number;
  amountPaid?: number;
  lineItems?: InvoiceLine[];
  invoiceType?: 'rent' | 'deposit' | 'move_in';
  depositPortion?: number;
  status: 'paid' | 'pending' | 'overdue' | 'verifying';
  dueDate: string;
  paidAt?: string | null;
  createdAt?: string | null;
  paymentProvider?: string | null;
  paymentMetadata?: Record<string, unknown> | null;
}

export interface Booking {
  id: string;
  propertyId: string;
  startDate: string;
  endDate: string;
  totalPrice: number;
  status: 'pending' | 'confirmed' | 'cancelled';
}

export interface Expense {
  id: string;
  propertyId?: string | null;
  category: string;
  description: string;
  amount: number;
  expenseDate: string;
}

export interface Invitation {
  email: string;
  displayName?: string | null;
  phone?: string | null;
  role: string;
  landlordId: string;
  createdAt: string;
}

export interface Lease {
  id: string;
  propertyId: string;
  tenantEmail: string;
  status?: 'active' | 'ended';
  startDate: string;
  endDate?: string | null;
  endedAt?: string | null;
  rentAmount: number;
  dueDay: number;
  /** Scheduled rent increase: percent every escalationIntervalMonths, next on nextEscalationDate. */
  escalationPercent?: number;
  escalationIntervalMonths?: number;
  nextEscalationDate?: string | null;
  depositAmount: number;
  depositStatus?: 'none' | 'unpaid' | 'held' | 'partially_refunded' | 'refunded' | 'forfeited';
  depositPaidAt?: string | null;
  depositPaymentMethod?: string | null;
  depositPaymentReference?: string | null;
  moveOutDeductions?: Array<{ id: string; category: string; description: string; amount: number }>;
  depositDeductionsTotal?: number;
  depositRefundAmount?: number;
  depositBalanceOwed?: number;
  depositRefundStatus?: 'none' | 'pending' | 'refunded' | 'settled';
  depositRefundMethod?: 'mpesa' | 'bank' | 'cash' | null;
  depositRefundReference?: string | null;
  depositRefundedAt?: string | null;
  moveOutNotes?: string | null;
}

export interface Notification {
  id: string;
  title: string;
  message: string;
  type?: string;
  read: boolean;
  createdAt: string;
}

export interface Tenant {
  email: string;
  name: string;
  phone: string;
  /** invited = has not created an account yet. */
  status: 'invited' | 'active' | 'no-unit' | 'overdue';
  hasAccount: boolean;
  units: Property[];
  lease?: Lease;
  balance: number;
  invitedAt: string;
}

export type LandlordTab = 'dashboard' | 'properties' | 'tenants' | 'caretakers' | 'pending' | 'finances' | 'maintenance' | 'automations';
