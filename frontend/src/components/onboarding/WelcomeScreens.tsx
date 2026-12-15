import { useLayoutEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import {
  Building2,
  CheckCircle2,
  ChevronRight,
  Heart,
  Home,
  MapPin,
  Search,
  Smartphone,
  Users,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';
import { IconTile, type TileTone } from '@/components/ui/icon-tile';
import { tenantConfig } from '../../config/tenant';
import { WELCOME_DONE_KEY, type WelcomeChoice } from './welcome';

interface Chip {
  icon: LucideIcon;
  tone: TileTone;
  text: string;
  /** Absolute position inside the illustration box. */
  className: string;
}

interface Step {
  icon: LucideIcon;
  title: string;
  body: string;
  chips: Chip[];
}

const STEPS: Step[] = [
  {
    icon: Smartphone,
    title: 'Collect rent straight to M‑Pesa',
    body: 'Tenants pay by M-Pesa and you see every payment the moment it lands.',
    chips: [
      { icon: CheckCircle2, tone: 'payments', text: 'KES 18,000 received', className: 'left-0 top-6' },
      { icon: Wallet, tone: 'brand', text: 'Paid to your M-Pesa', className: 'bottom-8 right-0' },
    ],
  },
  {
    icon: Wrench,
    title: 'Track repairs and tenants in one place',
    body: 'Repair requests, leases and receipts stay organised. No more spreadsheets.',
    chips: [
      { icon: Wrench, tone: 'maintenance', text: 'Leaking tap, Unit B4', className: 'right-0 top-6' },
      { icon: Users, tone: 'tenants', text: '12 tenants, all paid', className: 'bottom-8 left-0' },
    ],
  },
  {
    icon: Home,
    title: 'Find your next home',
    body: 'Browse homes near you, save the ones you like and contact landlords.',
    chips: [
      { icon: MapPin, tone: 'saved', text: 'Kilimani, Nairobi', className: 'left-0 top-6' },
      { icon: Heart, tone: 'liked', text: 'Saved to your list', className: 'bottom-8 right-0' },
    ],
  },
];

const SLIDE_COUNT = STEPS.length + 1;
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

function Illustration({ step, active }: { step: Step; active: boolean }) {
  const Icon = step.icon;
  return (
    <div className="relative mx-auto h-64 w-full max-w-[18rem]" aria-hidden>
      <div className="absolute inset-6 rounded-full bg-violet-100/70" />
      <div className="absolute inset-14 rounded-full bg-violet-200/50" />
      <div
        className={`absolute left-1/2 top-1/2 flex h-28 w-28 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[2rem] bg-[#5B21B6] text-white shadow-xl shadow-violet-900/25 transition-[transform,opacity] duration-500 motion-reduce:transition-none ${active ? 'scale-100 opacity-100' : 'scale-90 opacity-0'}`}
        style={{ transitionTimingFunction: EASE }}
      >
        <Icon className="h-12 w-12" strokeWidth={1.75} />
      </div>
      {step.chips.map((chip, i) => (
        <div
          key={chip.text}
          className={`absolute flex items-center gap-2 rounded-2xl bg-white py-2 pl-2 pr-3 text-xs font-semibold text-zinc-800 shadow-lg shadow-zinc-900/10 ring-1 ring-zinc-900/5 transition-[transform,opacity] duration-500 motion-reduce:transition-none ${chip.className} ${active ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'}`}
          style={{ transitionDelay: active ? `${150 + i * 120}ms` : '0ms', transitionTimingFunction: EASE }}
        >
          <IconTile icon={chip.icon} tone={chip.tone} size="sm" />
          {chip.text}
        </div>
      ))}
    </div>
  );
}

function ChoiceCard({
  icon,
  tone,
  title,
  body,
  onClick,
}: {
  icon: LucideIcon;
  tone: TileTone;
  title: string;
  body: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-2xl border border-zinc-200 bg-white p-4 text-left shadow-sm transition active:scale-[0.98] active:bg-zinc-50"
    >
      <IconTile icon={icon} tone={tone} size="lg" className="h-12 w-12 rounded-2xl" />
      <span className="min-w-0 flex-1">
        <span className="block text-base font-bold text-zinc-950">{title}</span>
        <span className="mt-0.5 block text-sm text-zinc-500">{body}</span>
      </span>
      <ChevronRight className="h-5 w-5 shrink-0 text-zinc-400" />
    </button>
  );
}

/**
 * First-launch intro for the native app: three swipeable steps, then a choice between
 * managing rentals and looking for a home. Swiping uses touch events and transforms only.
 */
export default function WelcomeScreens({ onDone }: { onDone: (choice: WelcomeChoice) => void }) {
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const trackRef = useRef<HTMLDivElement>(null);
  const indexRef = useRef(0);
  const drag = useRef<{ x: number; y: number; t: number; dx: number; axis: 'x' | 'y' | null } | null>(null);

  const place = (dx: number, animate: boolean) => {
    const el = trackRef.current;
    if (!el) return;
    el.style.transition = animate ? `transform 420ms ${EASE}` : 'none';
    el.style.transform = `translate3d(calc(${-indexRef.current * 100}% + ${dx}px), 0, 0)`;
  };

  useLayoutEffect(() => {
    const first = indexRef.current === index && !trackRef.current?.style.transform;
    indexRef.current = index;
    place(0, !first);
  }, [index]);

  const goTo = (next: number) => setIndex(Math.max(0, Math.min(SLIDE_COUNT - 1, next)));

  const finish = (choice: WelcomeChoice) => {
    try {
      localStorage.setItem(WELCOME_DONE_KEY, '1');
    } catch {
      /* storage unavailable */
    }
    setLeaving(true);
    window.setTimeout(() => onDone(choice), 220);
  };

  const onTouchStart = (e: TouchEvent) => {
    const touch = e.touches[0];
    drag.current = { x: touch.clientX, y: touch.clientY, t: Date.now(), dx: 0, axis: null };
  };

  const onTouchMove = (e: TouchEvent) => {
    const state = drag.current;
    if (!state) return;
    const touch = e.touches[0];
    const dx = touch.clientX - state.x;
    const dy = touch.clientY - state.y;
    if (!state.axis) {
      if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
      state.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    }
    if (state.axis !== 'x') return;
    const atEdge = (indexRef.current === 0 && dx > 0) || (indexRef.current === SLIDE_COUNT - 1 && dx < 0);
    state.dx = atEdge ? dx / 3 : dx;
    place(state.dx, false);
  };

  const onTouchEnd = () => {
    const state = drag.current;
    drag.current = null;
    if (!state || state.axis !== 'x') return;
    const width = trackRef.current?.parentElement?.clientWidth || window.innerWidth;
    const velocity = state.dx / Math.max(1, Date.now() - state.t);
    if ((state.dx < -width * 0.2 || velocity < -0.45) && indexRef.current < SLIDE_COUNT - 1) goTo(indexRef.current + 1);
    else if ((state.dx > width * 0.2 || velocity > 0.45) && indexRef.current > 0) goTo(indexRef.current - 1);
    else place(0, true);
  };

  const onChoiceStep = index === SLIDE_COUNT - 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Welcome to MyBoma"
      className={`fixed inset-0 z-[100] flex flex-col bg-white transition-opacity duration-200 ${leaving ? 'opacity-0' : 'opacity-100'}`}
      style={{ paddingTop: 'var(--sat)', paddingBottom: 'var(--sab)' }}
    >
      <header className="flex h-14 shrink-0 items-center justify-between px-5">
        <span className="flex items-center gap-2">
          <img src={tenantConfig.logoUrl} alt="" className="h-8 w-8 object-contain" width="32" height="32" />
          <span className="text-base font-extrabold tracking-tight text-zinc-950">MyBoma</span>
        </span>
        <button
          type="button"
          onClick={() => goTo(SLIDE_COUNT - 1)}
          className={`h-9 rounded-full px-3 text-sm font-semibold text-zinc-500 transition-opacity active:bg-zinc-100 ${onChoiceStep ? 'pointer-events-none opacity-0' : 'opacity-100'}`}
          tabIndex={onChoiceStep ? -1 : 0}
        >
          Skip
        </button>
      </header>

      <div
        className="relative min-h-0 flex-1 overflow-hidden"
        style={{ touchAction: 'pan-y' }}
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
      >
        <div ref={trackRef} className="flex h-full will-change-transform">
          {STEPS.map((step, i) => (
            <Slide key={step.title} hidden={i !== index}>
              <div className="flex flex-1 items-center">
                <Illustration step={step} active={i === index} />
              </div>
              <div className="pb-6 text-center">
                <h2 className="text-[1.65rem] font-extrabold leading-tight tracking-tight text-zinc-950">{step.title}</h2>
                <p className="mx-auto mt-3 max-w-xs text-[0.95rem] leading-relaxed text-zinc-500">{step.body}</p>
              </div>
            </Slide>
          ))}

          <Slide hidden={!onChoiceStep}>
            <div className="flex flex-1 flex-col justify-center">
              <h2 className="text-[1.65rem] font-extrabold leading-tight tracking-tight text-zinc-950">
                How will you use MyBoma?
              </h2>
              <p className="mt-2 text-[0.95rem] text-zinc-500">You can change this later.</p>
              <div className="mt-7 space-y-3">
                <ChoiceCard
                  icon={Building2}
                  tone="brand"
                  title="I manage rentals"
                  body="Collect rent, track tenants and repairs"
                  onClick={() => finish('landlord')}
                />
                <ChoiceCard
                  icon={Search}
                  tone="properties"
                  title="I'm looking for a home"
                  body="Browse homes, no account needed"
                  onClick={() => finish('seeker')}
                />
              </div>
            </div>
          </Slide>
        </div>
      </div>

      <footer className="shrink-0 px-6 pb-6 pt-2">
        <div className="mb-5 flex justify-center gap-2" aria-hidden>
          {Array.from({ length: SLIDE_COUNT }, (_, i) => (
            <span
              key={i}
              className={`h-2 w-2 rounded-full bg-[#5B21B6] transition-[transform,opacity] duration-300 ${i === index ? 'scale-125 opacity-100' : 'opacity-20'}`}
            />
          ))}
        </div>
        {onChoiceStep ? (
          <button
            type="button"
            onClick={() => finish('signin')}
            className="h-12 w-full rounded-2xl text-sm font-semibold text-zinc-600 transition active:bg-zinc-100"
          >
            I already have an account. <span className="text-[#5B21B6]">Sign in</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            className="h-12 w-full rounded-2xl bg-[#5B21B6] text-sm font-semibold text-white shadow-lg shadow-violet-900/20 transition active:scale-[0.98]"
          >
            {index === STEPS.length - 1 ? 'Get started' : 'Next'}
          </button>
        )}
      </footer>
    </div>
  );
}

function Slide({ hidden, children }: { hidden: boolean; children: ReactNode }) {
  return (
    <section aria-hidden={hidden} className="flex h-full w-full shrink-0 flex-col overflow-y-auto px-6">
      {children}
    </section>
  );
}
