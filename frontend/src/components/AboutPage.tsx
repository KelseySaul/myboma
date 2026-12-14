import { useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Clock,
  Globe2,
  KeyRound,
  Mail,
  MapPin,
  Search,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { DEFAULT_SUBSCRIPTION_PLANS } from '../../../shared/landlordSubscription';
import { tenantConfig } from '../config/tenant';
import { useSubscriptionPlans } from '../lib/queries';
import Reveal from './landing/Reveal';
import { HeroBackdrop, PricingPreviewSection } from './landing/LandingSections';

const ABOUT_HERO_IMAGES = ['/hero/hero-2.webp', '/hero/hero-4.webp', '/hero/hero-1.webp'] as const;

type GuideId = 'landlords' | 'tenants' | 'hunters';

interface Guide {
  label: string;
  icon: typeof KeyRound;
  intro: string;
  steps: { title: string; body: string }[];
  tips: string[];
}

const GUIDES: Record<GuideId, Guide> = {
  landlords: {
    label: 'Landlords & managers',
    icon: KeyRound,
    intro:
      'Use MY-BOMA CLOUD to list vacant units, track paid and unpaid rent across buildings, assign caretakers for on-site repairs and meter readings, and reconcile direct M-Pesa, bank, or cash payments in one ledger.',
    steps: [
      {
        title: 'Create your account',
        body: 'Sign up with email or Google as a Landlord or Property Manager / Agency. Start free on the starter tier and upgrade to a prepaid plan only when your portfolio grows.',
      },
      {
        title: 'Set how tenants pay you directly',
        body: 'Enter your own M-Pesa Paybill, Till, phone number, bank details, or cash preference. Payout details are only shown to your assigned tenants and never appear on public listings.',
      },
      {
        title: 'Add buildings, units, and photos',
        body: 'Add units quickly with templates and upload photos from your gallery or camera. Vacant units with at least 2 clear photos and a reachable phone number can be verified for public listings.',
      },
      {
        title: 'Invite tenants and caretakers',
        body: 'Send 7-day setup links to tenants and caretakers. Caretakers can handle repair tickets, log utility meters, and submit photo inspections without accessing owner payout settings.',
      },
      {
        title: 'Track monthly rent and issue receipts',
        body: 'Monthly invoices generate automatically. Confirm payments in one tap (or import M-Pesa/bank CSV statements), send push and email reminders, and email branded PDF receipts.',
      },
    ],
    tips: [
      'Put the agreed rent, security deposit, notice period, and due date in a written tenancy agreement before move-in.',
      'Issue a receipt for every rent payment, including cash, so balances stay clear for both sides.',
      'Keep clean digital rent records for accounting and tax reporting (such as KRA residential rental income declarations in Kenya).',
      'Give written notice before entering an occupied unit, except in an emergency.',
    ],
  },
  tenants: {
    label: 'Tenants',
    icon: Users,
    intro:
      'When your landlord manages your unit on MY-BOMA CLOUD, you can view your lease terms, see monthly invoices, pay your landlord directly, submit repair tickets, and download PDF receipts anytime.',
    steps: [
      {
        title: 'Accept your landlord invite',
        body: 'Open the 7-day setup link sent by your landlord, or sign up with the exact email address your landlord registered so your unit links automatically.',
      },
      {
        title: 'Review your monthly invoice',
        body: 'Each month you receive an itemized invoice showing rent, utilities, and due date, plus reminders before payment is due.',
      },
      {
        title: 'Pay your landlord directly',
        body: 'Send rent directly to your landlord via their listed M-Pesa Paybill, Till, bank account, or cash, then submit your confirmation code in one tap (or approve an M-Pesa prompt where your landlord connects Daraja).',
      },
      {
        title: 'Track repairs and receipts',
        body: 'Log maintenance issues from your phone, read status updates from your landlord or caretaker, and download official receipts for every confirmed payment.',
      },
    ],
    tips: [
      'Always confirm the recipient name matches your landlord or verified managing agency before sending rent or deposits.',
      'Read your lease carefully before signing, checking rent, deposit refund rules, notice period, and utility charges.',
      'Take dated move-in photos on day one so both you and your landlord have a fair baseline at move-out.',
    ],
  },
  hunters: {
    label: 'House hunters',
    icon: Search,
    intro:
      'Browse verified homes, offices, and short stays and message landlords directly, with no account required to send an enquiry.',
    steps: [
      {
        title: 'Filter by area, category, and budget',
        body: 'Search by neighborhood, building name, bedrooms, or monthly rent, and bookmark listings locally without creating an account.',
      },
      {
        title: 'Review verified photos and details',
        body: 'Every public listing requires at least two genuine photos and a reachable phone number reviewed by our team before going live.',
      },
      {
        title: 'Contact the landlord directly',
        body: 'Send your name, phone number, and email for free. We send you a confirmation copy and forward your enquiry straight to the landlord or manager.',
      },
    ],
    tips: [
      'Always inspect the property in person before paying any deposit or rent.',
      'Never pay a viewing fee or holding deposit to someone you have not met and verified at the property.',
      'Request a written tenancy agreement and receipt for every payment.',
    ],
  },
};

const OPERATING_STANDARDS = [
  {
    num: '01',
    icon: Wallet,
    title: 'Zero rent custody',
    summary: 'Tenants pay straight to your M-Pesa Paybill, Till, bank account, or in cash.',
    detail: 'MY-BOMA CLOUD takes 0% commission on rent and never sits in the middle of your tenancy funds.',
  },
  {
    num: '02',
    icon: Globe2,
    title: 'Built in Nairobi, ready anywhere',
    summary: 'Engineered in Kenya and used by landlords, agencies, and tenants worldwide.',
    detail: 'Supports local M-Pesa reconciliation alongside standard bank transfers, cash receipts, and digital leases anywhere.',
  },
  {
    num: '03',
    icon: BadgeCheck,
    title: 'Verified before going public',
    summary: 'Every public listing needs 2+ real photos and a reachable contact phone.',
    detail: 'Our team checks listings before publishing them to house hunters and removes abusive or inaccurate units promptly.',
  },
  {
    num: '04',
    icon: ShieldCheck,
    title: 'Security & data protection',
    summary: 'Follows Kenya Data Protection Act 2019 with strict landlord data isolation.',
    detail: 'Encrypted in transit, hashed credentials, and automated ClamAV malware scanning on every uploaded file.',
  },
  {
    num: '05',
    icon: KeyRound,
    title: 'Prepaid plans, zero lock-in',
    summary: 'Start free and pay only for the period you choose via M-Pesa, Pesapal, or Paystack.',
    detail: 'No surprise auto-renewals. Your property records, leases, and payment history stay safe even if a plan expires.',
  },
  {
    num: '06',
    icon: Mail,
    title: 'Accountable human support',
    summary: `Reach our Nairobi team directly at ${tenantConfig.supportEmail}.`,
    detail: 'Business hours are Monday to Friday, 8:00 AM to 5:00 PM EAT (UTC+3), with ticket tracking on every enquiry.',
  },
] as const;

export default function AboutPage({ onSignUp }: { onSignUp: () => void }) {
  const [guide, setGuide] = useState<GuideId>('landlords');
  const { data: livePlans } = useSubscriptionPlans();
  const plans = Array.isArray(livePlans) && livePlans.length ? livePlans : DEFAULT_SUBSCRIPTION_PLANS;
  const freeUnitLimit = plans.find((p) => p.monthlyPriceKes <= 0)?.maxListings ?? 2;
  const current = GUIDES[guide];

  return (
    <div className="bg-white text-slate-950 selection:bg-blue-100 selection:text-[#0B1A30]">
      {/* Full-Height Architectural Hero (Natural Neutral Scrim, Zero Eyebrow) */}
      <section className="relative isolate flex min-h-[100svh] flex-col justify-end overflow-hidden bg-zinc-950 pt-20 text-white sm:min-h-[86svh] sm:pt-28">
        <HeroBackdrop images={ABOUT_HERO_IMAGES} />
        <div
          aria-hidden
          className="absolute inset-0 -z-10 bg-gradient-to-b from-zinc-950/65 via-zinc-950/42 to-zinc-950/92 sm:from-zinc-950/78 sm:via-zinc-950/50 sm:to-zinc-950/90"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_center,transparent_25%,rgba(9,9,11,0.54)_100%)]"
        />

        <div className="mx-auto w-full max-w-6xl px-5 pb-10 pt-16 sm:px-8 sm:pb-16">
          <div className="grid items-end gap-8 lg:grid-cols-12 lg:gap-12">
            <div className="lg:col-span-7 animate-in fade-in slide-in-from-bottom-4 duration-700">
              <h1 className="text-[2.25rem] font-extrabold leading-[1.06] tracking-[-0.03em] text-white sm:text-5xl lg:text-[3.75rem]">
                Property management software built in Nairobi,
                <span className="mt-1.5 block text-zinc-300">ready anywhere.</span>
              </h1>
            </div>

            <div className="lg:col-span-5 animate-in fade-in slide-in-from-bottom-4 duration-700 [animation-delay:120ms] [animation-fill-mode:both]">
              <p className="max-w-md text-sm leading-6 text-zinc-200 sm:text-base sm:leading-7">
                {tenantConfig.companyName} replaces notebooks, scattered spreadsheets, and manual rent messages with one workspace for landlords, agencies, caretakers, tenants, and house hunters.
              </p>
              <div className="mt-6 flex flex-col gap-3 sm:flex-row">
                <button
                  type="button"
                  onClick={onSignUp}
                  className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-white px-6 text-sm font-semibold text-[#102646] shadow-lg shadow-black/30 transition hover:bg-zinc-100 active:scale-[0.98]"
                >
                  Start free (up to {freeUnitLimit} units)
                  <ArrowRight className="h-4 w-4" />
                </button>
                <a
                  href="/contact"
                  className="inline-flex h-12 items-center justify-center rounded-xl border border-white/25 bg-white/10 px-6 text-sm font-semibold text-white backdrop-blur-md transition hover:border-white/45 hover:bg-white/15"
                >
                  Contact our team
                </a>
              </div>
            </div>
          </div>

          <dl className="mt-10 hidden grid-cols-3 gap-6 border-t border-white/15 pt-6 sm:grid">
            {[
              { value: '0% commission', label: 'Rent paid directly to landlords' },
              { value: 'KSh 0', label: `Free starter tier up to ${freeUnitLimit} units` },
              { value: 'Nairobi, KE', label: 'Built locally, works worldwide' },
            ].map(({ value, label }) => (
              <div key={label}>
                <dt className="text-xs text-zinc-300">{label}</dt>
                <dd className="mt-1 text-xl font-bold tracking-tight text-white">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Redesigned Company Facts & Operating Standards Section */}
      <section aria-labelledby="who-we-are" className="border-b border-slate-200/80 bg-[#F7F6F3] px-4 py-14 sm:px-6 sm:py-24">
        <div className="mx-auto max-w-6xl">
          <Reveal className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div className="max-w-2xl">
              <h2 id="who-we-are" className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
                How {tenantConfig.companyName} operates
              </h2>
              <p className="mt-2.5 text-sm leading-6 text-slate-600 sm:text-base">
                Rent and housing involve real money and personal records. These six standards govern our software, verification checks, and support desk every day.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <a
                href="/terms"
                className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition hover:border-[#173663] hover:text-[#173663]"
              >
                Terms of Use
              </a>
              <a
                href="/privacy"
                className="inline-flex h-9 items-center rounded-lg border border-slate-300 bg-white px-3.5 text-xs font-semibold text-slate-800 transition hover:border-[#173663] hover:text-[#173663]"
              >
                Privacy Policy
              </a>
            </div>
          </Reveal>

          {/* 3x2 Staggered Clean Editorial Cards */}
          <div className="mt-8 grid gap-4 sm:mt-10 sm:grid-cols-2 lg:grid-cols-3">
            {OPERATING_STANDARDS.map(({ num, icon: Icon, title, summary, detail }, idx) => (
              <Reveal
                key={num}
                as="article"
                delay={idx * 70}
                className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-6 transition duration-300 hover:-translate-y-0.5 hover:border-[#173663]/40 hover:shadow-md hover:shadow-slate-900/5 sm:p-7"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#173663]/15 bg-[#EDF3FC] text-[#173663]">
                      <Icon className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="font-mono text-[11px] font-semibold text-slate-400">{num}</span>
                  </div>
                  <h3 className="mt-5 text-base font-bold tracking-tight text-slate-950">{title}</h3>
                  <p className="mt-2 text-sm font-medium leading-5 text-slate-800">{summary}</p>
                  <p className="mt-2 text-xs leading-5 text-slate-500 sm:text-[13px] sm:leading-6">{detail}</p>
                </div>
              </Reveal>
            ))}
          </div>

          {/* Compact Entity & Support Strip */}
          <Reveal delay={120} className="mt-5 rounded-2xl border border-slate-200/90 bg-white px-5 py-4 shadow-2xs sm:px-6">
            <div className="flex flex-col gap-3 text-xs text-slate-600 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-950">
                  <MapPin className="h-3.5 w-3.5 text-[#173663]" aria-hidden />
                  {tenantConfig.companyName} · Nairobi, Kenya
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-3.5 w-3.5 text-[#173663]" aria-hidden />
                  Monday to Friday, 8:00 AM to 5:00 PM EAT (UTC+3)
                </span>
              </div>
              <a
                href={`mailto:${tenantConfig.supportEmail}`}
                className="inline-flex w-fit items-center gap-1.5 font-semibold text-[#173663] underline decoration-[#173663]/35 underline-offset-4 hover:text-[#102646] hover:decoration-[#173663]"
              >
                <Mail className="h-3.5 w-3.5 text-[#173663]" aria-hidden />
                {tenantConfig.supportEmail}
              </a>
            </div>
          </Reveal>
        </div>
      </section>

      {/* Role-Based Step-by-Step Playbook */}
      <section id="guides" className="scroll-mt-24 bg-white px-4 py-14 sm:px-6 sm:py-24">
        <div className="mx-auto max-w-6xl">
          <Reveal>
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-950 sm:text-4xl">
              Step-by-step guide by role
            </h2>
            <p className="mt-2 text-sm text-slate-600 sm:text-base">
              Choose your role to see the exact workflow from setup to monthly records.
            </p>
          </Reveal>

          <label className="mt-5 block text-sm font-medium text-slate-700 sm:hidden">
            Your role
            <select
              value={guide}
              onChange={(event) => setGuide(event.target.value as GuideId)}
              className="mt-1.5 block h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base text-slate-950"
            >
              {(Object.keys(GUIDES) as GuideId[]).map((id) => (
                <option key={id} value={id}>
                  {GUIDES[id].label}
                </option>
              ))}
            </select>
          </label>

          <div
            role="tablist"
            aria-label="Guides by role"
            className="no-scrollbar mt-7 hidden gap-2 overflow-x-auto pb-1 sm:flex sm:flex-wrap"
          >
            {(Object.keys(GUIDES) as GuideId[]).map((id) => {
              const { label, icon: Icon } = GUIDES[id];
              const selected = id === guide;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setGuide(id)}
                  className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition ${
                    selected
                      ? 'bg-[#173663] text-white shadow-xs'
                      : 'border border-slate-200 bg-white text-slate-600 hover:border-[#173663]/40 hover:text-[#173663]'
                  }`}
                >
                  <Icon className="h-4 w-4" aria-hidden />
                  {label}
                </button>
              );
            })}
          </div>

          <div key={guide} role="tabpanel" className="mt-8 grid gap-8 animate-in fade-in duration-300 lg:grid-cols-[1.5fr_1fr]">
            <Reveal variant="left">
              <p className="max-w-2xl text-sm leading-7 text-slate-700 sm:text-base">{current.intro}</p>
              <ol className="mt-6 divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
                {current.steps.map((step, index) => (
                  <li key={step.title} className="flex gap-4 p-4 sm:p-5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#173663]/15 bg-[#EDF3FC] font-mono text-xs font-bold text-[#173663]">
                      0{index + 1}
                    </span>
                    <div>
                      <h3 className="text-sm font-bold text-slate-950 sm:text-base">{step.title}</h3>
                      <p className="mt-1 text-xs leading-5 text-slate-600 sm:text-sm sm:leading-6">{step.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </Reveal>

            <Reveal variant="right" delay={80} className="h-fit lg:sticky lg:top-28">
              <aside className="rounded-2xl border border-slate-200/90 bg-[#F2F5FA] p-6">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-[#173663]" aria-hidden />
                  <h3 className="text-sm font-bold text-[#102646]">Good practice &amp; safety</h3>
                </div>
                <ul className="mt-4 space-y-3">
                  {current.tips.map((tip) => (
                    <li key={tip} className="flex gap-2.5 text-xs leading-5 text-slate-700 sm:text-sm sm:leading-6">
                      <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#173663]" aria-hidden />
                      <span>{tip}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-6 border-t border-slate-200 pt-4 text-xs leading-5 text-slate-500">
                  General operational guidance only, not legal advice.
                </p>
              </aside>
            </Reveal>
          </div>
        </div>
      </section>

      {/* Live Superadmin-Synced Prepaid Pricing Section (Shared With Homepage) */}
      <PricingPreviewSection onStartLandlord={onSignUp} />

      {/* Grounded Support & Start CTA */}
      <section className="bg-white px-4 py-14 sm:px-6 sm:py-20">
        <Reveal
          variant="scale"
          className="mx-auto flex max-w-6xl flex-col gap-6 rounded-2xl border border-[#1E3A63] bg-gradient-to-br from-[#0B1A30] via-[#102646] to-[#173663] px-6 py-9 text-white shadow-xl shadow-[#081324]/15 sm:flex-row sm:items-center sm:justify-between sm:px-10 sm:py-12"
        >
          <div className="max-w-xl">
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Managing 20+ units or have a question before starting?
            </h2>
            <p className="mt-2 text-sm leading-6 text-slate-200/90">
              Email{' '}
              <a
                href={`mailto:${tenantConfig.supportEmail}`}
                className="font-semibold text-white underline decoration-sky-300 underline-offset-4 hover:decoration-white"
              >
                {tenantConfig.supportEmail}
              </a>{' '}
              Monday to Friday, 8:00 AM to 5:00 PM EAT, or create your free landlord workspace now.
            </p>
          </div>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={onSignUp}
              className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-5 text-sm font-semibold text-[#0B1A30] transition hover:bg-blue-50 active:scale-[0.98]"
            >
              Start free
              <ArrowRight className="h-4 w-4" />
            </button>
            <a
              href="/contact"
              className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl border border-white/25 bg-white/10 px-5 text-sm font-semibold text-white transition hover:bg-white/15"
            >
              Contact support
            </a>
          </div>
        </Reveal>
      </section>
    </div>
  );
}
