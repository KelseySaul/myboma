import { useState } from 'react';
import { Building2, Loader2, Mail, MapPin, MessageCircle, Phone, User } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import type { ListingForVerification } from '../../lib/api';
import { resolveMediaUrl } from '../../lib/fileUrl';

const TYPE_LABELS: Record<ListingForVerification['type'], string> = {
  residential: 'Residential',
  commercial: 'Commercial',
  bnb: 'Short stay (BnB)',
};

const formatDate = (value: string) => new Date(value).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });

/** Kenyan numbers written locally (07..., 01...) become 2547... for wa.me links. */
const whatsappUrl = (phone: string) => `https://wa.me/${phone.replace(/\D/g, '').replace(/^0/, '254')}`;

/**
 * Everything the team needs on the verification call: every photo, the description, the
 * charges and all the ways to reach the landlord. Verifying here publishes the listing and
 * notifies the landlord.
 */
export default function ListingReviewDialog({
  listing,
  pending,
  busy,
  onClose,
  onToggle,
}: {
  listing: ListingForVerification;
  pending: boolean;
  busy: boolean;
  onClose: () => void;
  onToggle: (listing: ListingForVerification, next: boolean) => void;
}) {
  const [activePhoto, setActivePhoto] = useState(0);
  const photo = listing.images[activePhoto];
  const contacts = [
    { label: 'Listing contact', phone: listing.contactPhone },
    { label: 'Account phone', phone: listing.landlordPhone },
  ].filter((c, i, all): c is { label: string; phone: string } => Boolean(c.phone) && all.findIndex((o) => o.phone === c.phone) === i);

  return (
    <Dialog open onOpenChange={(next) => !next && !busy && onClose()}>
      <DialogContent size="xl">
        <DialogHeader>
          <DialogTitle>
            {listing.title}
            {listing.unitNumber ? ` (${listing.unitNumber})` : ''}
          </DialogTitle>
          <DialogDescription>
            Submitted {formatDate(listing.createdAt)}
            {listing.listingVerifiedAt ? ` · Verified ${formatDate(listing.listingVerifiedAt)}` : ' · Awaiting verification'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-2">
            {photo ? (
              <a href={resolveMediaUrl(photo)} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg bg-zinc-100 dark:bg-zinc-800">
                <img src={resolveMediaUrl(photo)} alt={`${listing.title}, photo ${activePhoto + 1}`} className="aspect-[4/3] w-full object-cover" />
              </a>
            ) : (
              <div className="flex aspect-[4/3] items-center justify-center rounded-lg bg-zinc-100 text-sm text-zinc-400 dark:bg-zinc-800">No photos uploaded</div>
            )}
            {listing.images.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {listing.images.map((src, index) => (
                  <button
                    key={src}
                    type="button"
                    onClick={() => setActivePhoto(index)}
                    aria-label={`Show photo ${index + 1}`}
                    aria-pressed={index === activePhoto}
                    className={`shrink-0 overflow-hidden rounded-md ring-2 ${index === activePhoto ? 'ring-violet-600' : 'ring-transparent'}`}
                  >
                    <img src={resolveMediaUrl(src)} alt="" loading="lazy" className="h-14 w-16 object-cover" />
                  </button>
                ))}
              </div>
            )}
            <p className="text-xs text-zinc-500">
              {listing.images.length} {listing.images.length === 1 ? 'photo' : 'photos'}
              {!listing.meetsPhotoRule && (
                <span className="font-medium text-amber-700 dark:text-amber-300"> · needs at least 2 to show on the homepage</span>
              )}
            </p>
          </div>

          <div className="space-y-4 text-sm">
            <section>
              <p className="text-lg font-semibold text-zinc-950 dark:text-white">
                KES {listing.price.toLocaleString('en-KE')}
                <span className="text-sm font-normal text-zinc-500">{listing.type === 'bnb' ? ' / night' : ' / month'}</span>
              </p>
              <p className="text-zinc-500">{TYPE_LABELS[listing.type]}</p>
              <p className="mt-1 flex items-start gap-1.5 text-zinc-700 dark:text-zinc-300">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0" /> {listing.location}
              </p>
              {listing.building && (
                <p className="mt-1 flex items-start gap-1.5 text-zinc-700 dark:text-zinc-300">
                  <Building2 className="mt-0.5 h-4 w-4 shrink-0" />
                  {listing.building.name}
                  {listing.building.address ? `, ${listing.building.address}` : ''}
                </p>
              )}
            </section>

            <section className="rounded-lg border border-zinc-200 p-3 dark:border-white/10">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">Contact</h3>
              <p className="flex items-center gap-1.5 text-zinc-800 dark:text-zinc-200">
                <User className="h-4 w-4 shrink-0" /> {listing.landlordName || 'Unnamed landlord'}
              </p>
              {listing.landlordEmail && (
                <a href={`mailto:${listing.landlordEmail}`} className="mt-1 flex items-center gap-1.5 break-all text-zinc-700 hover:underline dark:text-zinc-300">
                  <Mail className="h-4 w-4 shrink-0" /> {listing.landlordEmail}
                </a>
              )}
              {contacts.length ? (
                contacts.map((c) => (
                  <div key={c.phone} className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <a href={`tel:${c.phone}`} className="inline-flex items-center gap-1.5 font-medium text-zinc-900 hover:underline dark:text-white">
                      <Phone className="h-4 w-4" /> {c.phone}
                    </a>
                    <span className="text-xs text-zinc-500">{c.label}</span>
                    <a
                      href={whatsappUrl(c.phone)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline dark:text-emerald-400"
                    >
                      <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                    </a>
                  </div>
                ))
              ) : (
                <p className="mt-2 text-xs font-medium text-amber-700 dark:text-amber-300">No phone number on this listing or account</p>
              )}
            </section>

            {listing.description?.trim() && (
              <section>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Description</h3>
                <p className="whitespace-pre-line text-zinc-700 dark:text-zinc-300">{listing.description}</p>
              </section>
            )}

            {listing.amenities.length > 0 && (
              <section>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Amenities</h3>
                <div className="flex flex-wrap gap-1.5">
                  {listing.amenities.map((amenity) => (
                    <span key={amenity} className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-700 dark:bg-white/10 dark:text-zinc-300">
                      {amenity}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {listing.recurringCharges.length > 0 && (
              <section>
                <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-zinc-500">Monthly charges</h3>
                <ul className="space-y-0.5 text-zinc-700 dark:text-zinc-300">
                  {listing.recurringCharges.map((charge, index) => (
                    <li key={index} className="flex justify-between gap-3">
                      <span className="capitalize">{charge.description || charge.kind.replace(/_/g, ' ')}</span>
                      <span>KES {Number(charge.amount).toLocaleString('en-KE')}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
            Close
          </Button>
          <Button type="button" variant={pending ? 'default' : 'outline'} disabled={busy} onClick={() => onToggle(listing, pending)}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {pending ? 'Verify and publish' : 'Unverify'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
