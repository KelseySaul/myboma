import { useReducer, type FormEvent } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  HelpCircle,
  Home,
  KeyRound,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { submitPublicContact } from '../lib/api';
import { tenantConfig } from '../config/tenant';

/* Explicit Contact Flow Finite State Machine ------------------------------- */

type ContactPhase = 'role' | 'topic' | 'detail' | 'priority' | 'contact_info' | 'sent';

const PHASE_ORDER: readonly ContactPhase[] = ['role', 'topic', 'detail', 'priority', 'contact_info', 'sent'];

const PHASE_RAIL: { phase: Exclude<ContactPhase, 'sent'>; num: string; label: string }[] = [
  { phase: 'role', num: '01', label: 'Who you are' },
  { phase: 'topic', num: '02', label: 'Enquiry topic' },
  { phase: 'detail', num: '03', label: 'Specific need' },
  { phase: 'priority', num: '04', label: 'Reply & urgency' },
  { phase: 'contact_info', num: '05', label: 'Name & email' },
];

interface ContactFlowState {
  phase: ContactPhase;
  role: string;
  topicId: string;
  topicLabel: string;
  detail: string;
  urgency: string;
  preferredContact: 'Email' | 'Email & Phone call';
  name: string;
  email: string;
  phone: string;
  note: string;
  showNote: boolean;
  submitting: boolean;
  error: string | null;
  ticketRef: string | null;
}

type ContactFlowAction =
  | { type: 'SELECT_ROLE'; role: string }
  | { type: 'SELECT_TOPIC'; topicId: string; topicLabel: string }
  | { type: 'SELECT_DETAIL'; detail: string }
  | { type: 'SET_CHANNEL'; channel: 'Email' | 'Email & Phone call' }
  | { type: 'SELECT_URGENCY'; urgency: string }
  | { type: 'SET_FIELD'; field: 'name' | 'email' | 'phone' | 'note'; value: string }
  | { type: 'SHOW_NOTE' }
  | { type: 'JUMP_PHASE'; phase: Exclude<ContactPhase, 'sent'> }
  | { type: 'BACK' }
  | { type: 'SUBMIT_START' }
  | { type: 'SUBMIT_SUCCESS'; ticketRef: string }
  | { type: 'SUBMIT_ERROR'; error: string }
  | { type: 'RESET' };

const INITIAL_FLOW_STATE: ContactFlowState = {
  phase: 'role',
  role: '',
  topicId: '',
  topicLabel: '',
  detail: '',
  urgency: '',
  preferredContact: 'Email',
  name: '',
  email: '',
  phone: '',
  note: '',
  showNote: false,
  submitting: false,
  error: null,
  ticketRef: null,
};

function contactFlowReducer(state: ContactFlowState, action: ContactFlowAction): ContactFlowState {
  switch (action.type) {
    case 'SELECT_ROLE':
      return { ...state, role: action.role, phase: 'topic', error: null };
    case 'SELECT_TOPIC':
      return {
        ...state,
        topicId: action.topicId,
        topicLabel: action.topicLabel,
        detail: action.topicId === state.topicId ? state.detail : '',
        phase: 'detail',
        error: null,
      };
    case 'SELECT_DETAIL':
      return { ...state, detail: action.detail, phase: 'priority', error: null };
    case 'SET_CHANNEL':
      return { ...state, preferredContact: action.channel, error: null };
    case 'SELECT_URGENCY':
      return { ...state, urgency: action.urgency, phase: 'contact_info', error: null };
    case 'SET_FIELD':
      return { ...state, [action.field]: action.value, error: null };
    case 'SHOW_NOTE':
      return { ...state, showNote: true };
    case 'JUMP_PHASE':
      return { ...state, phase: action.phase, error: null };
    case 'BACK': {
      const idx = PHASE_ORDER.indexOf(state.phase);
      const prev = idx > 0 ? PHASE_ORDER[idx - 1] : 'role';
      return { ...state, phase: prev, error: null };
    }
    case 'SUBMIT_START':
      return { ...state, submitting: true, error: null };
    case 'SUBMIT_SUCCESS':
      return { ...state, submitting: false, ticketRef: action.ticketRef, phase: 'sent', error: null };
    case 'SUBMIT_ERROR':
      return { ...state, submitting: false, error: action.error };
    case 'RESET':
      return INITIAL_FLOW_STATE;
  }
}

/* Predetermined Choices ---------------------------------------------------- */

interface OptionItem {
  id: string;
  label: string;
  description: string;
  icon: typeof KeyRound;
}

const ROLE_OPTIONS: OptionItem[] = [
  { id: 'landlord', label: 'Landlord / Property Owner', description: 'I own rental units or apartments', icon: KeyRound },
  { id: 'agency', label: 'Property Manager / Agency', description: 'I manage units on behalf of landlords', icon: Building2 },
  { id: 'tenant', label: 'Tenant', description: 'I rent a home listed or billed on MyBoma', icon: Users },
  { id: 'hunter', label: 'House Hunter', description: 'I am looking for a home or space to rent', icon: Home },
  { id: 'partner', label: 'Partner / Enterprise', description: 'Custom whitelabeling, press, or partnership', icon: Sparkles },
];

const TOPIC_OPTIONS: OptionItem[] = [
  { id: 'plans', label: 'Pricing, plans & onboarding', description: 'Choosing a prepaid plan or getting set up', icon: Sparkles },
  { id: 'payments', label: 'M-Pesa, Pesapal & rent payments', description: 'Rent collection, payout routing, or receipts', icon: CreditCard },
  { id: 'support', label: 'Account or technical support', description: 'Login, invite links, or troubleshooting', icon: Wrench },
  { id: 'agency_setup', label: 'Property manager / agency setup', description: 'Inviting landlords, whitelabeling & portfolios', icon: Building2 },
  { id: 'listing', label: 'Listing a property or enquiry help', description: 'Publishing vacancies or reaching a landlord', icon: Home },
  { id: 'other', label: 'General question', description: 'Anything else you want to ask our team', icon: HelpCircle },
];

const DETAIL_OPTIONS_BY_TOPIC: Record<string, { label: string; description: string }[]> = {
  plans: [
    { label: '1–2 units (Free plan)', description: 'Getting started with 1 building at KES 0' },
    { label: '3–10 units (Starter)', description: 'Small plot or residential court' },
    { label: '11–20 units (Pro)', description: 'Apartment block with caretaker access' },
    { label: '20+ units or Agency / Enterprise', description: 'Large portfolio, whitelabeling, or custom tier' },
  ],
  payments: [
    { label: 'M-Pesa or Pesapal rent checkout', description: 'Setting up or troubleshooting rent payments' },
    { label: 'Landlord subscription payment or receipt', description: 'Plan renewal, activation, or billing receipt' },
    { label: 'Payout routing (M-Pesa / Bank / Cash)', description: 'Where tenant rent settles' },
    { label: 'Arrears, advance rent, or invoice dates', description: 'Adjusting tenant balances or due dates' },
  ],
  support: [
    { label: 'Sign in, Google login, or SMS OTP', description: 'Trouble signing into my account' },
    { label: 'Invitation link or email issue', description: 'Accepting or resending a setup link' },
    { label: 'Caretaker or tenant permissions', description: 'Managing access on buildings and units' },
    { label: 'Bug report or feature feedback', description: 'Something did not work as expected' },
  ],
  agency_setup: [
    { label: 'Onboarding 1–5 landlords', description: 'Small agency getting started' },
    { label: 'Onboarding 6–20 landlords', description: 'Growing management firm' },
    { label: '20+ landlords / custom whitelabeling', description: 'Custom logo, colors, fonts & enterprise support' },
    { label: 'Request a live walkthrough', description: 'Walk our team through agency features' },
  ],
  listing: [
    { label: 'Help listing my vacant units', description: 'Photos, pricing, or publishing' },
    { label: 'Question about a specific listing', description: 'Availability or landlord contact' },
    { label: 'Report an inaccurate listing', description: 'Flag outdated price or unavailable unit' },
    { label: 'Short-stay / commercial space enquiry', description: 'Offices, retail, or furnished stays' },
  ],
  other: [
    { label: 'Demo or product walkthrough', description: 'See how MyBoma works for my team' },
    { label: 'Business partnership or integration', description: 'Payments, banking, or estate partners' },
    { label: 'Feedback or suggestion', description: 'Share an idea for MyBoma' },
    { label: 'General support question', description: 'Speak directly with support' },
  ],
};

const URGENCY_OPTIONS = [
  { label: 'Normal (within 24 hours)', description: 'Standard response from our support desk' },
  { label: 'Urgent (today)', description: 'Time-sensitive payment or access issue' },
  { label: 'Just exploring', description: 'No rush — comparing options for later' },
];

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function ContactPage() {
  const [state, dispatch] = useReducer(contactFlowReducer, INITIAL_FLOW_STATE);

  const stepIndex = PHASE_ORDER.indexOf(state.phase);
  const stepNumber = Math.min(stepIndex + 1, 5);
  const detailOptions = DETAIL_OPTIONS_BY_TOPIC[state.topicId] ?? DETAIL_OPTIONS_BY_TOPIC.other;
  const progressPct = state.phase === 'sent' ? 100 : Math.round((stepIndex / 5) * 100);

  const valueForPhase = (phase: Exclude<ContactPhase, 'sent'>): string => {
    switch (phase) {
      case 'role':
        return state.role;
      case 'topic':
        return state.topicLabel;
      case 'detail':
        return state.detail;
      case 'priority':
        return state.urgency ? `${state.preferredContact} · ${state.urgency}` : '';
      case 'contact_info':
        return state.email;
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = state.name.trim();
    const cleanEmail = state.email.trim().toLowerCase();
    const cleanPhone = state.phone.trim();

    if (cleanName.length < 2) {
      dispatch({ type: 'SUBMIT_ERROR', error: 'Please enter your name so we know who we are replying to.' });
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      dispatch({ type: 'SUBMIT_ERROR', error: 'Please enter a valid email address so we can send your confirmation and reply.' });
      return;
    }
    if (state.preferredContact === 'Email & Phone call' && cleanPhone.replace(/[^\d]/g, '').length < 9) {
      dispatch({ type: 'SUBMIT_ERROR', error: 'Please enter your phone number for a callback, or switch to Email reply.' });
      return;
    }

    dispatch({ type: 'SUBMIT_START' });
    try {
      const res = await submitPublicContact({
        role: state.role,
        topic: state.topicLabel,
        detail: state.detail,
        urgency: state.urgency,
        preferredContact: state.preferredContact,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone || undefined,
        note: state.note.trim() || undefined,
      });
      dispatch({ type: 'SUBMIT_SUCCESS', ticketRef: res.ticketRef });
      toast.success('Enquiry sent! Check your email for confirmation.');
    } catch (err: any) {
      dispatch({ type: 'SUBMIT_ERROR', error: err?.message || 'Could not send your enquiry. Please try again.' });
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F6F9] selection:bg-violet-200 selection:text-zinc-950">
      {/* Architectural Editorial Contact Hero */}
      <section className="relative isolate overflow-hidden bg-zinc-950 px-4 pb-24 pt-32 text-white sm:px-6 sm:pb-28 sm:pt-40">
        <img
          src="/hero/hero-4.webp"
          alt=""
          aria-hidden
          fetchPriority="high"
          decoding="async"
          className="pointer-events-none absolute inset-0 -z-20 h-full w-full scale-105 object-cover"
        />
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-gradient-to-br from-zinc-950/90 via-zinc-950/72 to-zinc-950/92"
        />

        <div className="mx-auto max-w-6xl animate-in fade-in slide-in-from-bottom-4 duration-700">
          <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/[0.08] px-3.5 py-1 text-xs font-medium text-zinc-200 backdrop-blur-sm">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Direct team support · Typical reply under 24 hours
              </div>
              <h1 className="mt-5 text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] sm:text-5xl lg:text-[3.5rem]">
                How can we help you?
              </h1>
              <p className="mt-4 max-w-xl text-sm leading-7 text-zinc-300 sm:text-base sm:leading-7">
                Tap through four quick prompts — no long forms to fill out. Our team at{' '}
                <a
                  href={`mailto:${tenantConfig.supportEmail}`}
                  className="font-semibold text-white underline decoration-violet-400 underline-offset-4 hover:text-violet-200"
                >
                  {tenantConfig.supportEmail}
                </a>{' '}
                receives your enquiry immediately and emails you a confirmation.
              </p>
            </div>

            <div className="flex flex-wrap gap-3 lg:justify-end">
              <a
                href={`mailto:${tenantConfig.supportEmail}`}
                className="inline-flex items-center gap-2.5 rounded-2xl border border-white/15 bg-zinc-950/55 px-4 py-3 text-left backdrop-blur-md transition hover:border-white/30 hover:bg-zinc-900/70"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
                  <Mail className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-[11px] font-medium text-zinc-400">Support desk</span>
                  <span className="block text-xs font-semibold text-white">{tenantConfig.supportEmail}</span>
                </span>
              </a>
              <a
                href={`mailto:${tenantConfig.infoEmail}`}
                className="inline-flex items-center gap-2.5 rounded-2xl border border-white/15 bg-zinc-950/55 px-4 py-3 text-left backdrop-blur-md transition hover:border-white/30 hover:bg-zinc-900/70"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white">
                  <ShieldCheck className="h-4 w-4" />
                </span>
                <span>
                  <span className="block text-[11px] font-medium text-zinc-400">Partnerships &amp; general</span>
                  <span className="block text-xs font-semibold text-white">{tenantConfig.infoEmail}</span>
                </span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* Two-Column Architectural Support Studio */}
      <section className="-mt-12 px-4 pb-24 sm:px-6">
        <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-12 lg:items-start">
          {/* Left Sticky Journey Rail */}
          <aside className="lg:sticky lg:top-24 lg:col-span-4 space-y-4">
            <div className="rounded-3xl border border-zinc-200/90 bg-white p-6 shadow-[0_18px_45px_-22px_rgba(15,23,42,0.14)]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-500">Your enquiry</span>
                <span className="rounded-full bg-zinc-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-zinc-700 tabular-nums">
                  {state.phase === 'sent' ? 'Done' : `${stepNumber} / 5`}
                </span>
              </div>

              <ol className="mt-5 space-y-1">
                {PHASE_RAIL.map((item, idx) => {
                  const chosen = valueForPhase(item.phase);
                  const isCurrent = state.phase === item.phase;
                  const isCompleted = state.phase === 'sent' || idx < stepIndex;
                  const canJump = isCompleted && state.phase !== 'sent';
                  return (
                    <li key={item.phase}>
                      <button
                        type="button"
                        disabled={!canJump}
                        onClick={() => canJump && dispatch({ type: 'JUMP_PHASE', phase: item.phase })}
                        className={`flex w-full items-start gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                          isCurrent
                            ? 'bg-zinc-950 text-white'
                            : canJump
                              ? 'hover:bg-zinc-50 cursor-pointer'
                              : 'opacity-55 cursor-default'
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${
                            isCurrent
                              ? 'bg-white text-zinc-950'
                              : isCompleted
                                ? 'bg-violet-100 text-violet-700'
                                : 'bg-zinc-100 text-zinc-500'
                          }`}
                        >
                          {isCompleted && !isCurrent ? <Check className="h-3.5 w-3.5" /> : item.num}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className={`block text-xs font-semibold ${isCurrent ? 'text-white' : 'text-zinc-900'}`}>
                            {item.label}
                          </span>
                          {chosen && (
                            <span
                              className={`mt-0.5 block truncate text-[11px] ${
                                isCurrent ? 'text-zinc-300' : 'text-zinc-500'
                              }`}
                            >
                              {chosen}
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ol>

              <div className="mt-5 border-t border-zinc-100 pt-4 text-xs leading-5 text-zinc-500">
                Tap any completed step above to update your selection before sending.
              </div>
            </div>

            <div className="hidden rounded-3xl border border-zinc-200/80 bg-[#14141A] p-6 text-white lg:block">
              <p className="text-xs font-semibold uppercase tracking-[0.14em] text-zinc-400">What happens next</p>
              <ul className="mt-4 space-y-3 text-xs leading-5 text-zinc-300">
                <li className="flex gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
                  <span>You receive an instant confirmation email with your reference code.</span>
                </li>
                <li className="flex gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
                  <span>Your enquiry routes straight to our support desk with full context.</span>
                </li>
                <li className="flex gap-2.5">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-violet-400" />
                  <span>A real MyBoma team member replies by email (or calls you if selected).</span>
                </li>
              </ul>
            </div>
          </aside>

          {/* Right Interactive Decision Surface */}
          <div className="lg:col-span-8">
            <div className="overflow-hidden rounded-3xl border border-zinc-200/90 bg-white shadow-[0_24px_60px_-20px_rgba(15,23,42,0.14)]">
              {/* Top Progress Header */}
              <div className="border-b border-zinc-100 bg-zinc-50/70 px-6 py-4 sm:px-8">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-2.5">
                    {stepIndex > 0 && state.phase !== 'sent' && (
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'BACK' })}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-semibold text-zinc-700 transition hover:bg-zinc-50"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Back
                      </button>
                    )}
                    <span className="font-mono text-xs font-semibold uppercase tracking-wider text-zinc-500">
                      {state.phase === 'sent' ? 'Enquiry confirmed' : `Step 0${stepNumber} of 05`}
                    </span>
                  </div>
                  <span className="font-mono text-xs font-medium text-zinc-400 tabular-nums">{progressPct}%</span>
                </div>
                <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                  <div
                    className="h-full rounded-full bg-[#5B21B6] transition-all duration-300"
                    style={{ width: `${Math.max(progressPct, state.phase === 'role' ? 16 : progressPct)}%` }}
                  />
                </div>
              </div>

              <div className="p-6 sm:p-9">
                {/* STEP 1: Role */}
                {state.phase === 'role' && (
                  <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-200">
                    <div>
                      <h2 className="text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-[1.75rem]">
                        Which best describes you?
                      </h2>
                      <p className="mt-1.5 text-sm text-zinc-500">
                        Select an option below so we route your message to the right person.
                      </p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {ROLE_OPTIONS.map((opt) => {
                        const Icon = opt.icon;
                        const selected = state.role === opt.label;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => dispatch({ type: 'SELECT_ROLE', role: opt.label })}
                            className={`group flex items-start gap-3.5 rounded-2xl border p-4 text-left transition duration-150 hover:-translate-y-0.5 ${
                              selected
                                ? 'border-[#5B21B6] bg-violet-50/70 ring-1 ring-[#5B21B6]'
                                : 'border-zinc-200/90 bg-white hover:border-zinc-900 hover:shadow-sm'
                            }`}
                          >
                            <span
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                                selected
                                  ? 'bg-[#5B21B6] text-white'
                                  : 'bg-zinc-100 text-zinc-800 group-hover:bg-zinc-950 group-hover:text-white'
                              }`}
                            >
                              <Icon className="h-5 w-5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-bold text-zinc-950">{opt.label}</span>
                              <span className="mt-0.5 block text-xs leading-5 text-zinc-500">{opt.description}</span>
                            </span>
                            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-zinc-300 transition group-hover:translate-x-0.5 group-hover:text-zinc-900" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* STEP 2: Topic */}
                {state.phase === 'topic' && (
                  <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-200">
                    <div>
                      <h2 className="text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-[1.75rem]">
                        What can we help you with?
                      </h2>
                      <p className="mt-1.5 text-sm text-zinc-500">Pick the topic closest to your question.</p>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      {TOPIC_OPTIONS.map((opt) => {
                        const Icon = opt.icon;
                        const selected = state.topicId === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => dispatch({ type: 'SELECT_TOPIC', topicId: opt.id, topicLabel: opt.label })}
                            className={`group flex items-start gap-3.5 rounded-2xl border p-4 text-left transition duration-150 hover:-translate-y-0.5 ${
                              selected
                                ? 'border-[#5B21B6] bg-violet-50/70 ring-1 ring-[#5B21B6]'
                                : 'border-zinc-200/90 bg-white hover:border-zinc-900 hover:shadow-sm'
                            }`}
                          >
                            <span
                              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                                selected
                                  ? 'bg-[#5B21B6] text-white'
                                  : 'bg-zinc-100 text-zinc-800 group-hover:bg-zinc-950 group-hover:text-white'
                              }`}
                            >
                              <Icon className="h-5 w-5" />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-sm font-bold text-zinc-950">{opt.label}</span>
                              <span className="mt-0.5 block text-xs leading-5 text-zinc-500">{opt.description}</span>
                            </span>
                            <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-zinc-300 transition group-hover:translate-x-0.5 group-hover:text-zinc-900" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* STEP 3: Context-aware Detail */}
                {state.phase === 'detail' && (
                  <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-200">
                    <div>
                      <h2 className="text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-[1.75rem]">
                        Tell us a bit more
                      </h2>
                      <p className="mt-1.5 text-sm text-zinc-500">
                        Choose the option that best matches your {state.topicLabel.toLowerCase()} request.
                      </p>
                    </div>

                    <div className="grid gap-3">
                      {detailOptions.map((opt) => {
                        const selected = state.detail === opt.label;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => dispatch({ type: 'SELECT_DETAIL', detail: opt.label })}
                            className={`group flex items-center justify-between gap-4 rounded-2xl border p-4 text-left transition duration-150 hover:-translate-y-0.5 ${
                              selected
                                ? 'border-[#5B21B6] bg-violet-50/70 ring-1 ring-[#5B21B6]'
                                : 'border-zinc-200/90 bg-white hover:border-zinc-900 hover:shadow-sm'
                            }`}
                          >
                            <div>
                              <span className="block text-sm font-bold text-zinc-950">{opt.label}</span>
                              <span className="mt-0.5 block text-xs text-zinc-500">{opt.description}</span>
                            </div>
                            <ArrowRight className="h-4 w-4 shrink-0 text-zinc-400 transition group-hover:translate-x-1 group-hover:text-zinc-950" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* STEP 4: Reply channel & Urgency */}
                {state.phase === 'priority' && (
                  <div className="space-y-6 animate-in fade-in slide-in-from-right-2 duration-200">
                    <div>
                      <h2 className="text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-[1.75rem]">
                        How should we follow up?
                      </h2>
                      <p className="mt-1.5 text-sm text-zinc-500">
                        Pick your reply preference, then tap how soon you need help.
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      {(['Email', 'Email & Phone call'] as const).map((channel) => {
                        const selected = state.preferredContact === channel;
                        return (
                          <button
                            key={channel}
                            type="button"
                            onClick={() => dispatch({ type: 'SET_CHANNEL', channel })}
                            className={`flex items-center justify-center gap-2 rounded-2xl border px-4 py-3.5 text-xs font-semibold transition sm:text-sm ${
                              selected
                                ? 'border-zinc-950 bg-zinc-950 text-white shadow-sm'
                                : 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-400'
                            }`}
                          >
                            {channel === 'Email' ? <Mail className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                            {channel}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid gap-3">
                      {URGENCY_OPTIONS.map((opt) => {
                        const selected = state.urgency === opt.label;
                        return (
                          <button
                            key={opt.label}
                            type="button"
                            onClick={() => dispatch({ type: 'SELECT_URGENCY', urgency: opt.label })}
                            className={`group flex items-center justify-between gap-4 rounded-2xl border p-4 text-left transition duration-150 hover:-translate-y-0.5 ${
                              selected
                                ? 'border-[#5B21B6] bg-violet-50/70 ring-1 ring-[#5B21B6]'
                                : 'border-zinc-200/90 bg-white hover:border-zinc-900 hover:shadow-sm'
                            }`}
                          >
                            <div className="flex items-center gap-3.5">
                              <span
                                className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition ${
                                  selected
                                    ? 'bg-[#5B21B6] text-white'
                                    : 'bg-zinc-100 text-zinc-700 group-hover:bg-zinc-950 group-hover:text-white'
                                }`}
                              >
                                <Clock className="h-4 w-4" />
                              </span>
                              <div>
                                <span className="block text-sm font-bold text-zinc-950">{opt.label}</span>
                                <span className="mt-0.5 block text-xs text-zinc-500">{opt.description}</span>
                              </div>
                            </div>
                            <ArrowRight className="h-4 w-4 shrink-0 text-zinc-400 transition group-hover:translate-x-1 group-hover:text-zinc-950" />
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* STEP 5: Type ONLY Name & Email (+ phone if callback selected) */}
                {state.phase === 'contact_info' && (
                  <form onSubmit={handleSubmit} noValidate className="space-y-5 animate-in fade-in slide-in-from-right-2 duration-200">
                    <div>
                      <h2 className="text-2xl font-extrabold tracking-tight text-zinc-950 sm:text-[1.75rem]">
                        Where should we send our reply?
                      </h2>
                      <p className="mt-1.5 text-sm text-zinc-500">
                        Just enter your name and email. You&apos;ll get an instant confirmation email and our team will reach out.
                      </p>
                    </div>

                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <label htmlFor="contact-name" className="text-xs font-semibold text-zinc-700">
                          Your name *
                        </label>
                        <input
                          id="contact-name"
                          type="text"
                          autoComplete="name"
                          required
                          placeholder="e.g. Jane Wanjiku"
                          value={state.name}
                          onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'name', value: e.target.value })}
                          className="h-12 w-full rounded-xl border border-zinc-200 bg-white px-4 text-sm text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="contact-email" className="text-xs font-semibold text-zinc-700">
                          Your email *
                        </label>
                        <input
                          id="contact-email"
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          required
                          placeholder="you@example.com"
                          value={state.email}
                          onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'email', value: e.target.value })}
                          className="h-12 w-full rounded-xl border border-zinc-200 bg-white px-4 text-sm text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                    </div>

                    {state.preferredContact === 'Email & Phone call' && (
                      <div className="space-y-1.5">
                        <label htmlFor="contact-phone" className="text-xs font-semibold text-zinc-700">
                          Phone number for callback *
                        </label>
                        <input
                          id="contact-phone"
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          placeholder="e.g. 0712 345 678"
                          value={state.phone}
                          onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'phone', value: e.target.value })}
                          className="h-12 w-full rounded-xl border border-zinc-200 bg-white px-4 text-sm text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                    )}

                    {!state.showNote ? (
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'SHOW_NOTE' })}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#5B21B6] hover:underline"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Add a short extra note (optional)
                      </button>
                    ) : (
                      <div className="space-y-1.5">
                        <label htmlFor="contact-note" className="text-xs font-semibold text-zinc-700">
                          Extra note (optional)
                        </label>
                        <textarea
                          id="contact-note"
                          rows={3}
                          maxLength={1000}
                          placeholder="Any property name, receipt number, or quick context…"
                          value={state.note}
                          onChange={(e) => dispatch({ type: 'SET_FIELD', field: 'note', value: e.target.value })}
                          className="w-full rounded-xl border border-zinc-200 bg-white p-3.5 text-sm text-zinc-950 outline-none transition focus:border-zinc-950 focus:ring-2 focus:ring-zinc-950/10"
                        />
                      </div>
                    )}

                    {state.error && (
                      <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                        {state.error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={state.submitting}
                      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#5B21B6] px-6 text-sm font-semibold text-white shadow-sm transition hover:bg-[#4C1D95] disabled:opacity-60"
                    >
                      {state.submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                      {state.submitting ? 'Sending to MyBoma Support…' : 'Send to MyBoma Support'}
                    </button>
                  </form>
                )}

                {/* STEP 6: Confirmation Receipt */}
                {state.phase === 'sent' && (
                  <div className="space-y-6 py-4 text-center animate-in fade-in zoom-in-95 duration-200">
                    <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600 ring-1 ring-emerald-200">
                      <CheckCircle2 className="h-7 w-7" />
                    </div>
                    <div>
                      <h2 className="text-2xl font-extrabold tracking-tight text-zinc-950">
                        We&apos;ve got your enquiry
                      </h2>
                      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-zinc-600">
                        A confirmation email has been sent to <strong className="text-zinc-950">{state.email}</strong> and your details have been routed to{' '}
                        <strong className="text-zinc-950">{tenantConfig.supportEmail}</strong>. Our team will be in touch shortly.
                      </p>
                    </div>

                    {state.ticketRef && (
                      <div className="mx-auto max-w-md space-y-2 rounded-2xl border border-zinc-200 bg-zinc-50 p-5 text-left text-xs">
                        <div className="flex items-center justify-between border-b border-zinc-200/80 pb-2.5">
                          <span className="font-semibold uppercase tracking-wider text-zinc-500">Reference</span>
                          <span className="font-mono text-sm font-bold text-zinc-950">{state.ticketRef}</span>
                        </div>
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-zinc-500">Role</span>
                          <span className="font-semibold text-zinc-900">{state.role}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-500">Topic</span>
                          <span className="font-semibold text-zinc-900">{state.topicLabel}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-500">Detail</span>
                          <span className="font-semibold text-zinc-900">{state.detail}</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-zinc-500">Priority</span>
                          <span className="font-semibold text-zinc-900">{state.urgency}</span>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-col justify-center gap-3 pt-2 sm:flex-row">
                      <button
                        type="button"
                        onClick={() => dispatch({ type: 'RESET' })}
                        className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-zinc-200 bg-white px-5 text-sm font-semibold text-zinc-800 transition hover:bg-zinc-50"
                      >
                        <RotateCcw className="h-4 w-4" />
                        Send another enquiry
                      </button>
                      <a
                        href="/"
                        className="inline-flex h-11 items-center justify-center rounded-xl bg-zinc-950 px-6 text-sm font-semibold text-white transition hover:bg-zinc-800"
                      >
                        Back to MyBoma
                      </a>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
