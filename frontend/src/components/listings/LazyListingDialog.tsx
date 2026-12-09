import { lazy, Suspense, useState, type ComponentProps } from 'react';

const ListingDialog = lazy(() => import('./ListingDialog'));

type Props = ComponentProps<typeof ListingDialog>;

/**
 * Downloads and mounts the listing details dialog the first time a listing is selected, and
 * keeps it mounted afterwards so its close animation plays as before.
 */
export default function LazyListingDialog(props: Props) {
  const [hasOpened, setHasOpened] = useState(Boolean(props.listing));
  if (props.listing && !hasOpened) setHasOpened(true);
  if (!hasOpened && !props.listing) return null;
  return (
    <Suspense fallback={null}>
      <ListingDialog {...props} />
    </Suspense>
  );
}
