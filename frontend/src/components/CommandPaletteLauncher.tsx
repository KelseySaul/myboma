import { lazy, Suspense, useEffect, useState, type ComponentProps } from 'react';
import { isCommandPaletteShortcut, OPEN_COMMAND_PALETTE_EVENT } from './commandPaletteEvents';

const CommandPalette = lazy(() => import('./CommandPalette'));

type Props = Omit<ComponentProps<typeof CommandPalette>, 'defaultOpen'>;

/**
 * Always-mounted stand-in for the command palette. It listens for Ctrl/Cmd+K and the
 * open event, and only then downloads and mounts the palette (opened). From then on the
 * palette handles its own shortcut and events.
 */
export default function CommandPaletteLauncher(props: Props) {
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (loaded) return;
    const load = () => setLoaded(true);
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isCommandPaletteShortcut(e)) return;
      e.preventDefault();
      load();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener(OPEN_COMMAND_PALETTE_EVENT, load);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener(OPEN_COMMAND_PALETTE_EVENT, load);
    };
  }, [loaded]);

  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <CommandPalette {...props} defaultOpen />
    </Suspense>
  );
}
