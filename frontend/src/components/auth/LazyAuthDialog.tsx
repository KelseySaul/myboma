import { lazy, Suspense, useState, type ComponentProps } from 'react';

const AuthDialog = lazy(() => import('./AuthDialog'));

type Props = ComponentProps<typeof AuthDialog>;

/**
 * Loads the sign-in / sign-up dialog (and its form code, legal text and Firebase helpers) only
 * the first time it opens. It stays mounted after that so the close animation and anything
 * typed into the form behave exactly as before.
 */
export default function LazyAuthDialog(props: Props) {
  const [hasOpened, setHasOpened] = useState(props.open);
  if (props.open && !hasOpened) setHasOpened(true);
  if (!hasOpened && !props.open) return null;
  return (
    <Suspense fallback={null}>
      <AuthDialog {...props} />
    </Suspense>
  );
}
