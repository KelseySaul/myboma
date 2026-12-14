import { useRef, useState, type FormEvent } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Flag,
  Globe2,
  Loader2,
  Mail,
  MapPin,
  Phone,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { toast } from 'sonner';
import { submitPublicContact } from '../lib/api';
import { tenantConfig } from '../config/tenant';
import Reveal from './landing/Reveal';

const ROLE_OPTIONS = [
  'Landlord / Property Owner',
  'Property Manager / Agency',
  'Tenant',
  'House Hunter',
  'Partner / Enterprise',
] as const;

interface TopicConfig {
  id: string;
  label: string;
  details: string[];
}

const TOPICS: TopicConfig[] = [
  {
    id: 'plans',
    label: 'Pricing, plans & onboarding',
    details: [
      '1 to 2 units (Free plan)',
      '3 to 10 units (Starter)',
      '11 to 20 units (Pro)',
      '20+ units or Agency / Enterprise',
    ],
  },
  {
    id: 'payments',
    label: 'M-Pesa, bank & rent payments',
    details: [
      'Direct payment routing (M-Pesa / Bank / Cash)',
      'M-Pesa reconciliation or Daraja setup',
      'Landlord subscription payment or receipt',
      'Arrears, advance rent, or invoice dates',
    ],
  },
  {
    id: 'support',
    label: 'Account or technical support',
    details: [
      'Sign in or Google login',
      'Invitation link or email issue',
      'Caretaker or tenant permissions',
      'Bug report or feature feedback',
    ],
  },
  {
    id: 'agency_setup',
    label: 'Property manager / agency setup',
    details: [
      'Onboarding 1 to 5 landlords',
      'Onboarding 6 to 20 landlords',
      '20+ landlords / custom whitelabeling',
      'Request a live walkthrough',
    ],
  },
  {
    id: 'listing',
    label: 'Listings & verification',
    details: [
      'Report an inaccurate or suspicious listing',
      'Help verifying my vacant unit',
      'Question about a specific listing',
      'Commercial or short-stay listing help',
    ],
  },
  {
    id: 'other',
    label: 'General question',
    details: [
      'Demo or product walkthrough',
      'Business partnership or integration',
      'Data protection / privacy request',
      'General support question',
    ],
  },
];

const URGENCY_OPTIONS = [
  'Normal (within 1 business day)',
  'Urgent (same business day)',
  'Just exploring',
] as const;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getInitialContactState() {
  if (typeof window === 'undefined') {
    return {
      role: ROLE_OPTIONS[0] as string,
      topicId: 'plans',
      detail: TOPICS[0].details[0],
      urgency: URGENCY_OPTIONS[0] as string,
      note: '',
    };
  }
  const params = new URLSearchParams(window.location.search);
  const topicParam = (params.get('topic') || '').toLowerCase();
  const listingParam = (params.get('listing') || '').trim();

  if (topicParam === 'report') {
    return {
      role: 'House Hunter',
      topicId: 'listing',
      detail: 'Report an inaccurate or suspicious listing',
      urgency: 'Urgent (same business day)',
      note: listingParam ? `Listing to review: ${listingParam}\nReason: ` : '',
    };
  }

  return {
    role: ROLE_OPTIONS[0] as string,
    topicId: 'plans',
    detail: TOPICS[0].details[0],
    urgency: URGENCY_OPTIONS[0] as string,
    note: '',
  };
}

export default function ContactPage() {
  const initial = useRef(getInitialContactState()).current;
  const noteRef = useRef<HTMLTextAreaElement>(null);

  const [role, setRole] = useState(initial.role);
  const [topicId, setTopicId] = useState(initial.topicId);
  const [detail, setDetail] = useState(initial.detail);
  const [urgency, setUrgency] = useState(initial.urgency);
  const [preferredContact, setPreferredContact] = useState<'Email' | 'Email & Phone call'>('Email');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState(initial.note);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ticketRef, setTicketRef] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);

  const activeTopic = TOPICS.find((t) => t.id === topicId) ?? TOPICS[0];

  const handleTopicChange = (nextId: string) => {
    setTopicId(nextId);
    const nextTopic = TOPICS.find((t) => t.id === nextId) ?? TOPICS[0];
    setDetail(nextTopic.details[0]);
    setError(null);
  };

  const prefillReportListing = () => {
    setRole('House Hunter');
    setTopicId('listing');
    setDetail('Report an inaccurate or suspicious listing');
    setUrgency('Urgent (same business day)');
    setError(null);
    setTicketRef(null);
    requestAnimationFrame(() => noteRef.current?.focus());
  };

  const copySupportEmail = async () => {
    try {
      await navigator.clipboard.writeText(tenantConfig.supportEmail);
      setCopiedEmail(true);
      toast.success('Support email copied');
      window.setTimeout(() => setCopiedEmail(false), 2000);
    } catch {
      toast.info(tenantConfig.supportEmail);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanPhone = phone.trim();

    if (cleanName.length < 2) {
      setError('Please enter your full name so we know who we are replying to.');
      return;
    }
    if (!EMAIL_RE.test(cleanEmail)) {
      setError('Please enter a valid email address so we can send your ticket confirmation and reply.');
      return;
    }
    if (preferredContact === 'Email & Phone call' && cleanPhone.replace(/[^\d]/g, '').length < 9) {
      setError('Please enter a phone number for a callback, or switch reply preference to Email.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const res = await submitPublicContact({
        role,
        topic: activeTopic.label,
        detail,
        urgency,
        preferredContact,
        name: cleanName,
        email: cleanEmail,
        phone: cleanPhone || undefined,
        note: note.trim() || undefined,
      });
      setTicketRef(res.ticketRef);
      toast.success('Enquiry sent. Check your email for your reference number.');
    } catch (err: any) {
      setError(err?.message || 'Could not send your enquiry right now. Please email support@myboma.org directly.');
    } finally {
      setSubmitting(false);
    }
  };

  const resetForm = () => {
    setTicketRef(null);
    setError(null);
    setNote('');
  };

  const fieldClass =
    'h-11 w-full rounded-xl border border-slate-300/90 bg-white px-3.5 text-sm text-slate-950 placeholder:text-slate-400 outline-none transition focus:border-[#13294B] focus:ring-2 focus:ring-[#13294B]/12';

  return (
    <div className="min-h-screen bg-white text-slate-950 selection:bg-blue-100 selection:text-[#0B1A30]">
      {/* Cool Mist Editorial Header (Direct Contact Immediately Visible) */}
      <section className="border-b border-slate-200/80 bg-[#F2F5FA] px-4 pb-8 pt-28 sm:px-6 sm:pb-12 sm:pt-32">
        <Reveal className="mx-auto max-w-6xl">
          <h1 className="max-w-3xl text-3xl font-extrabold leading-[1.08] tracking-[-0.03em] text-slate-950 sm:text-5xl">
            Talk directly with our support team.
          </h1>
          <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-600 sm:text-base sm:leading-7">
            Ask about plans, agency onboarding, rent billing, or report a suspicious listing. Every enquiry receives an instant confirmation email with a reference number.
          </p>
        </Reveal>
      </section>

      {/* Main Two-Column Contact Desk */}
      <section id="enquiry" className="scroll-mt-24 bg-[#F7F6F3] px-4 py-10 sm:px-6 sm:py-16">
        <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-12 lg:items-start lg:gap-8">
          {/* Left Column: Direct Details, Location, Hours & Safety Escalation */}
          <Reveal variant="left" className="space-y-4 lg:sticky lg:top-24 lg:col-span-4">
            <aside className="space-y-4">
              <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-2xs sm:p-6">
                <p className="text-xs font-bold text-[#102646]">
                  Direct support desk
                </p>

                <div className="mt-4 flex items-center justify-between gap-2 rounded-xl border border-[#173663]/15 bg-[#EDF3FC] px-3.5 py-2.5">
                  <a
                    href={`mailto:${tenantConfig.supportEmail}`}
                    className="inline-flex min-w-0 items-center gap-2 text-sm font-bold text-[#102646] hover:underline"
                  >
                    <Mail className="h-4 w-4 shrink-0 text-[#173663]" aria-hidden />
                    <span className="truncate">{tenantConfig.supportEmail}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void copySupportEmail()}
                    aria-label="Copy support email"
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-[#173663] transition hover:border-[#173663]"
                  >
                    {copiedEmail ? <Check className="h-3.5 w-3.5 text-[#173663]" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedEmail ? 'Copied' : 'Copy'}
                  </button>
                </div>

                <dl className="mt-5 divide-y divide-slate-100 text-xs">
                  <div className="flex items-start gap-3 py-3 first:pt-0">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#173663]" aria-hidden />
                    <div>
                      <dt className="font-semibold text-slate-950">Office location</dt>
                      <dd className="mt-0.5 leading-5 text-slate-600">Nairobi, Kenya</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 py-3">
                    <Globe2 className="mt-0.5 h-4 w-4 shrink-0 text-[#173663]" aria-hidden />
                    <div>
                      <dt className="font-semibold text-slate-950">Service availability</dt>
                      <dd className="mt-0.5 leading-5 text-slate-600">Software works for landlords, agencies, and tenants anywhere in the world.</dd>
                    </div>
                  </div>
                  <div className="flex items-start gap-3 py-3 last:pb-0">
                    <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#173663]" aria-hidden />
                    <div>
                      <dt className="font-semibold text-slate-950">Business hours</dt>
                      <dd className="mt-0.5 leading-5 text-slate-600">Monday to Friday, 8:00 AM to 5:00 PM EAT (UTC+3)</dd>
                    </div>
                  </div>
                </dl>
              </div>

              <div className="rounded-2xl border border-amber-200/80 bg-amber-50/55 p-5 sm:p-6">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-amber-700" aria-hidden />
                  <h2 className="text-sm font-bold text-slate-950">Listing safety &amp; data rights</h2>
                </div>
                <p className="mt-2 text-xs leading-5 text-slate-700">
                  Spotted an inaccurate price, unavailable unit, or someone asking for a viewing fee? Flag it directly and our team will investigate and remove abusive listings.
                </p>
                <button
                  type="button"
                  onClick={prefillReportListing}
                  className="mt-3.5 inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 text-xs font-semibold text-amber-950 transition hover:border-amber-500 hover:bg-amber-50"
                >
                  <Flag className="h-3.5 w-3.5 text-amber-700" aria-hidden />
                  Report a suspicious listing
                </button>
                <div className="mt-4 flex flex-wrap gap-3 border-t border-amber-900/10 pt-3.5 text-xs font-medium text-slate-700">
                  <a href="/privacy" className="underline decoration-amber-400/70 underline-offset-4 hover:text-slate-950">
                    Privacy Policy
                  </a>
                  <a href="/terms" className="underline decoration-amber-400/70 underline-offset-4 hover:text-slate-950">
                    Terms of Use
                  </a>
                  <a href="/about" className="underline decoration-amber-400/70 underline-offset-4 hover:text-slate-950">
                    About us
                  </a>
                </div>
              </div>
            </aside>
          </Reveal>

          {/* Right Column: Single-Screen Enquiry Form */}
          <Reveal variant="right" delay={80} className="lg:col-span-8">
            <div className="overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xs">
              {ticketRef ? (
                <div className="space-y-6 px-6 py-10 text-center sm:px-10 sm:py-12 animate-in fade-in duration-200">
                  <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 bg-[#EEF3FA] text-[#13294B]">
                    <CheckCircle2 className="h-6 w-6" />
                  </div>
                  <div>
                    <h2 className="text-2xl font-extrabold tracking-tight text-slate-950">
                      Enquiry received
                    </h2>
                    <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-slate-600">
                      We sent a confirmation to <strong className="text-slate-950">{email}</strong> and routed your message to{' '}
                      <strong className="text-slate-950">{tenantConfig.supportEmail}</strong>. Our team replies during business hours (Monday to Friday, 8:00 AM to 5:00 PM EAT).
                    </p>
                  </div>

                  <div className="mx-auto max-w-md space-y-2 rounded-2xl border border-slate-200 bg-[#F2F5FA] p-5 text-left text-xs">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                      <span className="font-semibold uppercase tracking-wider text-[#1D4378]">Reference</span>
                      <span className="font-mono text-sm font-bold text-slate-950">{ticketRef}</span>
                    </div>
                    <div className="flex items-center justify-between pt-1">
                      <span className="text-slate-500">Role</span>
                      <span className="font-semibold text-slate-900">{role}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Topic</span>
                      <span className="font-semibold text-slate-900">{activeTopic.label}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Detail</span>
                      <span className="font-semibold text-slate-900">{detail}</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500">Priority</span>
                      <span className="font-semibold text-slate-900">{urgency}</span>
                    </div>
                  </div>

                  <div className="flex flex-col justify-center gap-3 pt-2 sm:flex-row">
                    <button
                      type="button"
                      onClick={resetForm}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-5 text-sm font-semibold text-slate-800 transition hover:border-[#13294B]"
                    >
                      <RotateCcw className="h-4 w-4" />
                      Send another message
                    </button>
                    <a
                      href="/"
                      className="inline-flex h-11 items-center justify-center rounded-xl bg-[#173663] px-6 text-sm font-semibold text-white transition hover:bg-[#102646]"
                    >
                      Back to home
                    </a>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="p-5 sm:p-8">
                  <div className="border-b border-slate-100 pb-5">
                    <h2 className="text-xl font-extrabold tracking-tight text-slate-950 sm:text-2xl">
                      Send a message
                    </h2>
                    <p className="mt-1 text-sm text-slate-500">
                      Fill in your details below. Everything goes straight to our Nairobi support desk.
                    </p>
                  </div>

                  <div className="mt-6 space-y-5">
                    {/* Role pills */}
                    <div>
                      <span className="block text-xs font-semibold text-slate-700">I am a</span>
                      <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="Your role">
                        {ROLE_OPTIONS.map((opt) => {
                          const selected = role === opt;
                          return (
                            <button
                              key={opt}
                              type="button"
                              role="radio"
                              aria-checked={selected}
                              onClick={() => setRole(opt)}
                              className={`rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                                selected
                                  ? 'bg-[#173663] text-white shadow-2xs'
                                  : 'border border-slate-200 bg-white text-slate-700 hover:border-[#173663]/40 hover:text-[#173663]'
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Topic & Context-Aware Specific Need */}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">Topic</span>
                        <select
                          value={topicId}
                          onChange={(e) => handleTopicChange(e.target.value)}
                          className={fieldClass}
                        >
                          {TOPICS.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">What best fits your request?</span>
                        <select
                          value={detail}
                          onChange={(e) => setDetail(e.target.value)}
                          className={fieldClass}
                        >
                          {activeTopic.details.map((d) => (
                            <option key={d} value={d}>
                              {d}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {/* Name & Email */}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">Full name *</span>
                        <input
                          type="text"
                          autoComplete="name"
                          required
                          placeholder="e.g. Jane Wanjiku"
                          value={name}
                          onChange={(e) => {
                            setName(e.target.value);
                            setError(null);
                          }}
                          className={fieldClass}
                        />
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">Email address *</span>
                        <input
                          type="email"
                          inputMode="email"
                          autoComplete="email"
                          required
                          placeholder="you@example.com"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value);
                            setError(null);
                          }}
                          className={fieldClass}
                        />
                      </label>
                    </div>

                    {/* Reply channel & Urgency */}
                    <div className="grid gap-4 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <span className="block text-xs font-semibold text-slate-700">Preferred reply</span>
                        <div className="grid grid-cols-2 gap-2">
                          {(['Email', 'Email & Phone call'] as const).map((channel) => {
                            const selected = preferredContact === channel;
                            return (
                              <button
                                key={channel}
                                type="button"
                                onClick={() => {
                                  setPreferredContact(channel);
                                  setError(null);
                                }}
                                className={`inline-flex h-11 items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                                  selected
                                    ? 'border-[#173663] bg-[#173663] text-white'
                                    : 'border-slate-200 bg-white text-slate-700 hover:border-[#173663]/40'
                                }`}
                              >
                                {channel === 'Email' ? <Mail className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
                                {channel === 'Email' ? 'Email' : 'Email + Call'}
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">Urgency</span>
                        <select
                          value={urgency}
                          onChange={(e) => setUrgency(e.target.value)}
                          className={fieldClass}
                        >
                          {URGENCY_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    {preferredContact === 'Email & Phone call' && (
                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-slate-700">Phone number for callback *</span>
                        <input
                          type="tel"
                          inputMode="tel"
                          autoComplete="tel"
                          placeholder="e.g. +254 712 345 678"
                          value={phone}
                          onChange={(e) => {
                            setPhone(e.target.value);
                            setError(null);
                          }}
                          className={fieldClass}
                        />
                      </label>
                    )}

                    {/* Always-visible message field */}
                    <label className="block space-y-1.5">
                      <span className="text-xs font-semibold text-slate-700">Message</span>
                      <textarea
                        ref={noteRef}
                        rows={4}
                        maxLength={1000}
                        placeholder="Share unit count, listing name, receipt reference, or your question..."
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        className="w-full rounded-xl border border-slate-300/90 bg-white p-3.5 text-sm text-slate-950 placeholder:text-slate-400 outline-none transition focus:border-[#13294B] focus:ring-2 focus:ring-[#13294B]/12"
                      />
                    </label>

                    {error && (
                      <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-700">
                        {error}
                      </p>
                    )}

                    <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-[#173663] px-7 text-sm font-semibold text-white shadow-sm transition hover:bg-[#102646] active:scale-[0.98] disabled:opacity-60"
                      >
                        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                        {submitting ? 'Sending enquiry...' : 'Send enquiry'}
                      </button>
                      <p className="text-xs text-slate-500">
                        Instant email confirmation with reference code.
                      </p>
                    </div>
                  </div>
                </form>
              )}
            </div>
          </Reveal>
        </div>
      </section>
    </div>
  );
}
