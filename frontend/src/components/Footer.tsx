import { Capacitor } from '@capacitor/core';
import { Clock, Globe2, Mail, MapPin } from 'lucide-react';
import { tenantConfig } from '../config/tenant';

interface FooterProps {
  /** 'public' is the full marketing footer for logged-out pages; 'app' is the slim bar inside the dashboard. */
  variant?: 'public' | 'app';
}

export default function Footer({ variant = 'app' }: FooterProps) {
  const year = new Date().getFullYear();

  if (variant === 'app') {
    return (
      <footer className="mt-auto hidden w-full shrink-0 border-t border-slate-200/80 bg-white px-6 py-6 dark:border-slate-800 dark:bg-slate-900 sm:block">
        <div className="flex w-full flex-col items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400 sm:flex-row">
          <div className="flex items-center gap-2.5">
            <img src={tenantConfig.logoUrl} alt={tenantConfig.appName} className="h-5 w-5 rounded object-contain" width="20" height="20" />
            <span className="font-brand text-xl font-semibold leading-none text-slate-900 dark:text-white">{tenantConfig.appName}</span>
            <span>·</span>
            <span>© {year} {tenantConfig.companyName}. All rights reserved.</span>
          </div>
          <nav className="flex items-center gap-4 text-xs" aria-label="Legal">
            <a className="font-medium transition-colors hover:text-slate-900 dark:hover:text-white" href="/contact">Contact</a>
            <a className="font-medium transition-colors hover:text-slate-900 dark:hover:text-white" href="/terms">Terms</a>
            <a className="font-medium transition-colors hover:text-slate-900 dark:hover:text-white" href="/privacy">Privacy</a>
          </nav>
        </div>
      </footer>
    );
  }

  // The native app's logged-out screen is just the listings; no marketing footer there.
  if (Capacitor.isNativePlatform()) return null;

  const columns = [
    {
      title: 'Product',
      links: [
        { label: 'Verified listings', href: '/listings' },
        { label: 'Inside the workspace', href: '/#workspace-demo' },
        { label: 'Pricing', href: '/#pricing' },
        { label: 'About MY-BOMA CLOUD', href: '/about' },
      ],
    },
    {
      title: 'Trust & legal',
      links: [
        { label: 'Contact support', href: '/contact' },
        { label: 'Report a listing', href: '/contact?topic=report' },
        { label: 'Privacy policy', href: '/privacy' },
        { label: 'Terms of use', href: '/terms' },
      ],
    },
  ];

  return (
    <footer className="relative isolate mt-auto w-full overflow-hidden border-t border-[#1E3A63] bg-[#0B1A30] text-white">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-20 bg-cover bg-center opacity-35"
        style={{ backgroundImage: "url('/hero/hero-1.webp')" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-t from-[#0B1A30] via-[#102646]/90 to-[#173663]/80"
      />

      <div className="mx-auto max-w-7xl px-4 pb-10 pt-14 sm:px-6 sm:pt-18">
        <div className="grid gap-10 md:grid-cols-[1.45fr_1fr_1fr_1.3fr]">
          <div>
            <div className="flex items-center gap-3">
              <img src={tenantConfig.logoUrl} alt="" className="h-8 w-8 object-contain brightness-0 invert" width="32" height="32" />
              <span className="font-brand text-3xl font-semibold leading-none tracking-tight">{tenantConfig.appName}</span>
            </div>
            <p className="mt-4 max-w-xs text-sm leading-6 text-zinc-400">
              Property management software and verified rental listings operated by {tenantConfig.companyName}. Tenants pay landlords directly with 0% commission.
            </p>
            <div className="mt-4 space-y-1.5 text-xs text-zinc-500">
              <p className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Nairobi, Kenya
              </p>
              <p className="flex items-center gap-1.5">
                <Globe2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Works for landlords and agencies worldwide
              </p>
            </div>
          </div>

          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title}>
              <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">{column.title}</h2>
              <ul className="mt-4 space-y-2.5">
                {column.links.map((link) => (
                  <li key={link.href}>
                    <a className="text-sm text-zinc-300 transition hover:text-white" href={link.href}>
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          ))}

          <div>
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-500">Support desk</h2>
            <ul className="mt-4 space-y-3 text-sm text-zinc-300">
              <li>
                <a href={`mailto:${tenantConfig.supportEmail}`} className="inline-flex items-start gap-2 transition hover:text-white">
                  <Mail className="mt-0.5 h-4 w-4 shrink-0 text-zinc-500" aria-hidden />
                  <span>{tenantConfig.supportEmail}</span>
                </a>
              </li>
              <li className="flex items-start gap-2 text-xs leading-5 text-zinc-400">
                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-500" aria-hidden />
                <span>Monday to Friday, 8:00 AM to 5:00 PM EAT (UTC+3)</span>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-white/10 pt-6 text-xs text-zinc-500 sm:flex-row sm:items-center sm:justify-between">
          <p>© {year} {tenantConfig.companyName}. All rights reserved.</p>
          <p>
            Built by{' '}
            <a href="https://kelseysaul.dev" target="_blank" rel="noopener" className="font-medium text-zinc-300 transition hover:text-white">
              Kelsey Saul (kelseysaul.dev)
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
