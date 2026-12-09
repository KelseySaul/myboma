// Tiny, always-loaded half of the command palette so callers (Sidebar, the launcher) can open it
// without pulling the palette UI into the startup bundle.
export const OPEN_COMMAND_PALETTE_EVENT = 'myboma:open-command-palette';

export function openCommandPalette() {
  window.dispatchEvent(new Event(OPEN_COMMAND_PALETTE_EVENT));
}

/** Ctrl/Cmd+K — the palette's keyboard shortcut. */
export const isCommandPaletteShortcut = (e: KeyboardEvent) =>
  (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k';
