import { useEffect, useRef, useState, type CSSProperties, type ElementType, type ReactNode } from 'react';

export type RevealVariant = 'up' | 'left' | 'right' | 'scale';

interface RevealProps {
  children: ReactNode;
  as?: ElementType;
  className?: string;
  /** Delay in ms, for staggering items in a row or grid. */
  delay?: number;
  /** Motion direction when entering the viewport. */
  variant?: RevealVariant;
  /** Distance in px for slide variants (defaults to 24). */
  distance?: number;
}

// Smooth ease-out-quint: responsive start, graceful architectural settle.
const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

function hiddenTransform(variant: RevealVariant, distance: number): string {
  switch (variant) {
    case 'left':
      return `translate3d(-${distance}px, 0, 0)`;
    case 'right':
      return `translate3d(${distance}px, 0, 0)`;
    case 'scale':
      return 'translate3d(0, 14px, 0) scale(0.97)';
    case 'up':
    default:
      return `translate3d(0, ${distance}px, 0)`;
  }
}

/** Smoothly fades and glides content into view the first time it enters the viewport. */
export default function Reveal({
  children,
  as: Tag = 'div',
  className = '',
  delay = 0,
  variant = 'up',
  distance = 24,
}: RevealProps) {
  const ref = useRef<HTMLElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [settled, setSettled] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      setVisible(true);
      setSettled(true);
      return;
    }

    // If the element is already in view on initial mount, reveal smoothly on the next frame.
    const rect = node.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.94 && rect.bottom > 0) {
      const raf = window.requestAnimationFrame(() => setVisible(true));
      return () => window.cancelAnimationFrame(raf);
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '0px 0px -6% 0px', threshold: 0.04 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  const style: CSSProperties = settled
    ? {}
    : {
        opacity: visible ? 1 : 0,
        transform: visible ? 'translate3d(0, 0, 0) scale(1)' : hiddenTransform(variant, distance),
        transition: `opacity 750ms ${EASING} ${delay}ms, transform 750ms ${EASING} ${delay}ms`,
        willChange: visible ? 'auto' : 'opacity, transform',
      };

  return (
    <Tag
      ref={ref}
      style={style}
      onTransitionEnd={(event: React.TransitionEvent) => {
        if (visible && event.target === event.currentTarget && event.propertyName === 'transform') {
          setSettled(true);
        }
      }}
      className={className}
    >
      {children}
    </Tag>
  );
}
