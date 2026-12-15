import { useEffect, useState } from 'react';
import { ArrowUpRight, Building2, KeyRound, PlayCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { tenantConfig } from '../../config/tenant';
import { startDemoSession } from '../../lib/api';
import { SITE_ORIGIN } from '../../lib/siteHosts';
import type { AuthIntent } from './AuthDialog';
import AuthDialog from './LazyAuthDialog';

/** What the address asked for: /login, /signup (landlord), /signup?as=hunter, or /demo. */
const intentFromUrl = (): AuthIntent | 'demo' => {
  const path = window.location.pathname.replace(/\/+$/, '').toLowerCase();
  if (path === '/demo') return 'demo';
  if (path === '/signup') {
    const asHunter = new URLSearchParams(window.location.search).get('as') === 'hunter';
    return asHunter ? { mode: 'signup', role: 'hunter' } : { mode: 'signup', role: 'landlord' };
  }
  return { mode: 'signin' };
};

/**
 * The app host's signed-out screen (app.myboma.org): a focused sign-in page instead of the
 * marketing homepage, which lives on the website. Sign-in opens straight away; the page
 * behind it offers sign-up, the live demo and a way back to the website.
 */
export default function AppSignInScreen({ intent: externalIntent }: { intent?: AuthIntent | null }) {
  const [initial] = useState(intentFromUrl);
  const [intent, setIntent] = useState<AuthIntent>(initial === 'demo' ? { mode: 'signin' } : initial);
  const [open, setOpen] = useState(initial !== 'demo');

  // Another part of the app (an invite link, say) asked for a specific sign-in.
  useEffect(() => {
    if (!externalIntent) return;
    setIntent(externalIntent);
    setOpen(true);
  }, [externalIntent]);

  // The website's "Try the demo" lands on /demo.
  useEffect(() => {
    if (initial !== 'demo') return;
    const pending = toast.loading('Opening the live demo…');
    startDemoSession()
      .then(() => window.location.assign('/'))
      .catch((error: Error) => {
        toast.error(error.message || 'The demo could not be opened.', { id: pending });
        window.history.replaceState({}, '', '/');
      });
  }, [initial]);

  // Clean /login and /signup back to "/" so a refresh after signing in opens the app.
  useEffect(() => {
    if (window.location.pathname !== '/') window.history.replaceState({}, '', '/');
  }, []);

  const openAuth = (next: AuthIntent) => {
    setIntent(next);
    setOpen(true);
  };

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F3F8] dark:bg-[#0F1016]" style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm text-center">
          <img
            src={tenantConfig.logoUrl}
            alt=""
            width="56"
            height="56"
            className="mx-auto h-14 w-14 rounded-2xl border border-zinc-200/80 bg-white object-contain p-1.5 shadow-sm"
          />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight text-zinc-950 dark:text-white">Welcome to MyBoma</h1>
          <p className="mt-1.5 text-sm text-zinc-500 dark:text-zinc-400">Sign in to manage your properties, tenants and rent.</p>

          <div className="mt-7 space-y-2.5">
            <Button className="h-11 w-full" onClick={() => openAuth({ mode: 'signin' })}>
              <KeyRound />
              Sign in
            </Button>
            <Button variant="outline" className="h-11 w-full" onClick={() => openAuth({ mode: 'signup', role: 'landlord' })}>
              <Building2 />
              Create a landlord account
            </Button>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-sm">
            <button
              type="button"
              onClick={() => window.location.assign('/demo')}
              className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-violet-700 hover:underline dark:text-violet-300"
            >
              <PlayCircle className="h-4 w-4" />
              Try the live demo
            </button>
            <a href={SITE_ORIGIN} className="inline-flex items-center gap-1 font-medium text-zinc-600 hover:underline dark:text-zinc-300">
              Visit {SITE_ORIGIN.replace('https://', '')}
              <ArrowUpRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </main>
      <footer className="px-4 pb-6 text-center text-xs text-zinc-400">
        © {new Date().getFullYear()} {tenantConfig.companyName}
      </footer>
      <AuthDialog open={open} intent={intent} onOpenChange={setOpen} />
    </div>
  );
}
