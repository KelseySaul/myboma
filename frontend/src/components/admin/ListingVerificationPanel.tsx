import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, ChevronRight, Eye, Loader2, Phone, ShieldAlert } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import ListingReviewDialog from './ListingReviewDialog';
import { SectionTabs } from '@/components/ui/section-tabs';
import { Pagination, usePagination } from '@/components/ui/pagination';
import { getListingsForVerification, markAllNotificationsRead, setListingVerified, type ListingForVerification } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';

type View = 'pending' | 'verified';

/**
 * Super admin queue for the homepage listing policy: call the landlord on the contact
 * number, then verify. Only verified vacant units with at least 2 photos are public.
 */
export default function ListingVerificationPanel() {
  const queryClient = useQueryClient();
  const [view, setView] = useState<View>('pending');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<ListingForVerification | null>(null);
  const pending = useQuery({ queryKey: ['admin', 'listing-verification', 'pending'], queryFn: () => getListingsForVerification('pending') });
  const verified = useQuery({
    queryKey: ['admin', 'listing-verification', 'verified'],
    queryFn: () => getListingsForVerification('verified'),
    enabled: view === 'verified',
  });
  const active = view === 'pending' ? pending : verified;
  const { page, pageCount, pageItems, setPage, total, pageSize } = usePagination(active.data ?? [], 10);

  // Opening the queue is reading the "new listing to verify" alerts.
  useEffect(() => {
    markAllNotificationsRead('listing_review')
      .then(() => queryClient.invalidateQueries({ queryKey: ['notifications', 'unread-count'] }))
      .catch(() => undefined);
  }, [queryClient]);

  const toggle = async (listing: ListingForVerification, next: boolean) => {
    setBusyId(listing.id);
    try {
      await setListingVerified(listing.id, next);
      toast.success(
        next
          ? listing.meetsPhotoRule
            ? `${listing.title} is verified and now on the homepage`
            : `${listing.title} is verified; it will show once it has 2 photos`
          : `${listing.title} was removed from the homepage`,
      );
      setReviewing(null);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'listing-verification'] });
    } catch (err: any) {
      toast.error(err.message || 'Could not update the listing');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="px-4 pt-4 sm:px-5">
        <h2 className="text-base font-semibold text-zinc-950 dark:text-white">Listing verification</h2>
        <p className="mt-1 text-sm text-zinc-500">
          Call the landlord on the contact number, check the photos, then verify. Only verified vacant units with at least 2 photos appear on the homepage.
        </p>
        <SectionTabs<View>
          className="mt-3"
          value={view}
          onChange={setView}
          tabs={[
            { id: 'pending', label: 'Awaiting verification', icon: ShieldAlert, count: pending.data?.length },
            { id: 'verified', label: 'Verified', icon: BadgeCheck, count: verified.data?.length },
          ]}
        />
      </div>
      <CardContent className="px-4 py-4 sm:px-5">
        {active.isLoading ? (
          <div className="flex justify-center py-8 text-zinc-400"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : active.error ? (
          <p className="text-sm text-red-600">{(active.error as Error).message}</p>
        ) : !active.data?.length ? (
          <p className="py-6 text-center text-sm text-zinc-500">
            {view === 'pending' ? 'No listings are waiting for verification.' : 'No verified vacant listings yet.'}
          </p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-white/[0.06]">
            {pageItems.map((listing) => {
              const phone = listing.contactPhone || listing.landlordPhone;
              return (
                <li key={listing.id} className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center">
                  <button type="button" onClick={() => setReviewing(listing)} aria-label={`Review ${listing.title}`} className="flex shrink-0 gap-1.5 rounded-md text-left">
                    {listing.images.slice(0, 3).map((src) => (
                      <img key={src} src={resolveMediaUrl(src)} alt="" loading="lazy" className="h-14 w-16 rounded-md bg-zinc-100 object-cover dark:bg-zinc-800" />
                    ))}
                    {listing.images.length === 0 && (
                      <span className="flex h-14 w-16 items-center justify-center rounded-md bg-zinc-100 text-[11px] text-zinc-400 dark:bg-zinc-800">No photos</span>
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-zinc-950 dark:text-white">
                      {listing.title}{listing.unitNumber ? ` (${listing.unitNumber})` : ''}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {listing.location} · KES {listing.price.toLocaleString('en-KE')} · {listing.images.length} {listing.images.length === 1 ? 'photo' : 'photos'}
                    </p>
                    <p className="truncate text-xs text-zinc-500">
                      {listing.landlordName || '-'} · {listing.landlordEmail || '-'}
                    </p>
                    {!listing.meetsPhotoRule && (
                      <p className="text-xs font-medium text-amber-700 dark:text-amber-300">Needs at least 2 photos before it can show on the homepage</p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {phone ? (
                      <a href={`tel:${phone}`} className="inline-flex items-center gap-1 text-xs font-medium text-zinc-700 underline-offset-2 hover:underline dark:text-zinc-300">
                        <Phone className="h-3.5 w-3.5" /> {phone}
                      </a>
                    ) : (
                      <span className="text-xs text-amber-700 dark:text-amber-300">No phone</span>
                    )}
                    <Button type="button" size="sm" variant="outline" onClick={() => setReviewing(listing)}>
                      <Eye className="h-3.5 w-3.5" /> Review
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={view === 'pending' ? 'default' : 'outline'}
                      disabled={busyId === listing.id}
                      onClick={() => toggle(listing, view === 'pending')}
                    >
                      {busyId === listing.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      {view === 'pending' ? 'Verify' : 'Unverify'}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        <Pagination
          page={page}
          pageCount={pageCount}
          total={total}
          pageSize={pageSize}
          onPageChange={setPage}
          label={view === 'pending' ? 'listings awaiting verification' : 'verified listings'}
        />
      </CardContent>
      {reviewing && (
        <ListingReviewDialog
          key={reviewing.id}
          listing={reviewing}
          pending={view === 'pending'}
          busy={busyId === reviewing.id}
          onClose={() => setReviewing(null)}
          onToggle={toggle}
        />
      )}
    </Card>
  );
}

/** Compact Properties-page pointer to the verification queue, which has its own page. */
export function ListingVerificationSummary({ onOpen }: { onOpen: () => void }) {
  const pending = useQuery({ queryKey: ['admin', 'listing-verification', 'pending'], queryFn: () => getListingsForVerification('pending') });
  const count = pending.data?.length ?? 0;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-zinc-200/80 bg-white px-4 py-3.5 text-left transition-colors hover:bg-zinc-50 dark:border-white/[0.08] dark:bg-[#181922] dark:hover:bg-white/[0.04]"
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white ${count ? 'bg-amber-500' : 'bg-emerald-500'}`}>
        {count ? <ShieldAlert className="h-4.5 w-4.5" /> : <BadgeCheck className="h-4.5 w-4.5" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-zinc-950 dark:text-white">
          {pending.isLoading ? 'Listing verification' : count ? `${count} ${count === 1 ? 'listing' : 'listings'} awaiting verification` : 'No listings awaiting verification'}
        </span>
        <span className="block truncate text-xs text-zinc-500">Review photos and contacts before listings go on the homepage</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-zinc-300 dark:text-zinc-600" />
    </button>
  );
}
