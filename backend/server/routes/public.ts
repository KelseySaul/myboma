import {randomUUID, timingSafeEqual} from 'node:crypto';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {and, desc, eq, inArray, isNotNull, sql} from 'drizzle-orm';
import {handlePaystackCallback, paystackConfigured} from '../services/paystack.ts';
import {type Express, type Request, type Response} from 'express';
import {z} from 'zod';
import {db, schema} from '../../db/client.ts';
import {LEGAL_DOCUMENTS} from '../../../shared/legalDocuments.ts';
import {verifyMpesaCallback} from '../helpers.ts';
import {appBaseUrl, isProduction, nonSecretConfigStatus, publicSiteUrl} from '../http/config.ts';
import {
  asyncHandler,
  getValidatedBody,
  cronLimiter,
  enquiryLimiter,
  paybillLimiter,
  publicLimiter,
  validateBody,
  waitlistLimiter,
  webhookLimiter,
} from '../http/middleware.ts';
import {uuidSchema} from '../http/schemas.ts';
import {publicListingsCache, weakEtag} from '../http/cache.ts';
import {normalizeStoredFileUrl} from '../http/fileUrls.ts';
import {runDailyJobs} from '../services/dailyJobs.ts';
import {streamStoredObject} from '../services/files.ts';
import {sendEmail} from '../services/notify.ts';
import {
  buildContactEmails,
  DEFAULT_SUPPORT_EMAIL,
  generateSupportTicketRef,
  publicContactSchema,
  type PublicContactInput,
} from '../contactPolicy.ts';
import {
  handleMpesaB2cResult,
  handleMpesaCallback,
  handleMpesaRentCallback,
  handlePesapalCallback,
  handlePesapalIpn,
} from '../services/payments.ts';
import {handleC2bConfirmation, handleC2bValidation} from '../services/paybill.ts';
import {listSubscriptionPlans} from '../services/subscriptionPlans.ts';
import {MIN_LISTING_PHOTOS} from '../listingPolicy.ts';

const waitlistSignupSchema = z
  .object({
    email: z.string().email().max(320),
    source: z.string().max(80).optional().default('landing-page'),
  })
  .strict();

const waitlistUnsubscribeSchema = z
  .object({
    email: z.string().email().max(320).optional(),
    token: uuidSchema.optional(),
  })
  .strict()
  .refine((value) => Boolean(value.email || value.token), {
    message: 'Email or unsubscribe token is required',
  });

const publicEnquirySchema = z
  .object({
    propertyId: uuidSchema,
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(320),
    phone: z.string().trim().min(9).max(40),
    message: z.string().trim().max(1000).optional(),
    checkIn: z.string().date().optional(),
    checkOut: z.string().date().optional(),
  })
  .strict();

const healthHandler = (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'MyBoma API Gateway',
    ...(isProduction ? {} : {config: nonSecretConfigStatus()}),
  });
};

/** Routes stored legacy Render / localhost file URLs cleanly for the current origin. */
const publicImageUrl = (request: Request, value: string) => normalizeStoredFileUrl(request, value);

/** Public (unauthenticated) routes and provider webhooks, registered after express.json(). */
/** Public feed: never expose tenant references or internal fields. */
/** The shared demo landlord's vacant units are sample data, never public listings, and an
 * account waiting out its 30-day deletion window is archived, so its units are hidden too. */
const notDemoLandlord = sql`${schema.properties.landlordId} NOT IN (SELECT uid FROM public.users WHERE "isDemo" OR "deletionScheduledFor" IS NOT NULL)`;

const loadAvailableListings = async (limit: number, offset: number) => {
  const rows = await db.query.properties.findMany({
    // Listing policy (listingPolicy.ts): verified by the MyBoma team and at least two photos.
    where: and(
      eq(schema.properties.status, 'available'),
      notDemoLandlord,
      isNotNull(schema.properties.listingVerifiedAt),
      sql`cardinality(${schema.properties.images}) >= ${MIN_LISTING_PHOTOS}`,
    ),
    orderBy: desc(schema.properties.createdAt),
    columns: {
      id: true, landlordId: true, platformId: true, buildingId: true, unitNumber: true, title: true,
      description: true, type: true, price: true, location: true, images: true, status: true,
      amenities: true, listingVerifiedAt: true, createdAt: true,
    },
    limit,
    offset,
  });
  // Building names let the homepage show a block of flats once instead of every vacant unit.
  // Landlord display names (never email or private payout fields) give house hunters clear provenance.
  const buildingIds = [...new Set(rows.map((row) => row.buildingId).filter((id): id is string => Boolean(id)))];
  const landlordIds = [...new Set(rows.map((row) => row.landlordId).filter((id): id is string => Boolean(id)))];
  const [buildingRows, landlordRows] = await Promise.all([
    buildingIds.length
      ? db.query.buildings.findMany({where: inArray(schema.buildings.id, buildingIds), columns: {id: true, name: true}})
      : Promise.resolve([]),
    landlordIds.length
      ? db.query.users.findMany({where: inArray(schema.users.uid, landlordIds), columns: {uid: true, displayName: true}})
      : Promise.resolve([]),
  ]);
  const names = new Map(buildingRows.map((b) => [b.id, b.name]));
  const landlordNames = new Map(
    landlordRows.map((u) => [u.uid, (u.displayName || '').trim() || null]),
  );
  return rows.map((row) => ({
    ...row,
    buildingName: row.buildingId ? names.get(row.buildingId) ?? null : null,
    landlordName: landlordNames.get(row.landlordId) ?? null,
  }));
};

export function registerPublicRoutes(app: Express) {
  app.get('/api/health', healthHandler);

  app.get(
    '/api/cron/daily',
    cronLimiter,
    asyncHandler(async (req, res) => {
      const secret = process.env.CRON_SECRET;
      const provided = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const valid =
        Boolean(secret) && provided.length === secret!.length && timingSafeEqual(Buffer.from(provided), Buffer.from(secret!));
      if (!valid) {
        res.status(401).json({error: 'Unauthorized'});
        return;
      }
      const result = await runDailyJobs();
      console.log('[Cron] Daily jobs completed', JSON.stringify(result));
      res.json({ok: true, ...result});
    }),
  );
  app.get('/api/legal', publicLimiter, (_req, res) => res.json(LEGAL_DOCUMENTS));

  /**
   * Live update for the Android app: the web bundle the last deploy packaged
   * (deploy/deploy.sh writes frontend/dist/app-bundle/latest.json). The app compares the
   * version with its own build and downloads the zip when they differ, so the app always
   * matches the website. 204 when no bundle has been packaged.
   */
  app.get('/api/public/app-bundle', publicLimiter, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    try {
      const latest = JSON.parse(readFileSync(path.join(process.cwd(), 'frontend', 'dist', 'app-bundle', 'latest.json'), 'utf8'));
      if (typeof latest?.version !== 'string' || typeof latest?.url !== 'string') throw new Error('invalid');
      res.json({version: latest.version, url: new URL(latest.url, appBaseUrl).href});
    } catch {
      res.status(204).end();
    }
  });

  /** Public catalog of active prepaid plans (prices, unit limits, building limits, features). */
  app.get(
    '/api/public/plans',
    publicLimiter,
    asyncHandler(async (req, res) => {
      const plans = await listSubscriptionPlans({includeInactive: false});
      const body = JSON.stringify(plans);
      const etag = weakEtag(body);
      // Always revalidate so Superadmin price updates appear immediately on Home & About.
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('ETag', etag);
      if (req.headers['if-none-match'] === etag) {
        res.status(304).end();
        return;
      }
      res.type('application/json').send(body);
    }),
  );

  /**
   * Lets a visitor ask about an available listing without creating an account.
   * Recipient and property details are derived server-side so this cannot be used
   * as an open email relay. The visitor's address is a Reply-To only.
   */
  app.post(
    '/api/public/enquiries',
    enquiryLimiter,
    validateBody(publicEnquirySchema),
    asyncHandler(async (req, res) => {
      const enquiry = getValidatedBody<z.infer<typeof publicEnquirySchema>>(req);
      const property = await db.query.properties.findFirst({
        where: and(eq(schema.properties.id, enquiry.propertyId), notDemoLandlord),
        columns: {id: true, landlordId: true, title: true, location: true, type: true, price: true, status: true},
      });
      if (!property || property.status !== 'available') {
        res.status(404).json({error: 'This listing is not available'});
        return;
      }

      const landlord = await db.query.users.findFirst({
        where: eq(schema.users.uid, property.landlordId),
        columns: {email: true, displayName: true},
      });
      if (!landlord?.email) {
        // Do not reveal whether a particular listing has contact information.
        res.status(404).json({error: 'This listing is not available'});
        return;
      }

      if ((enquiry.checkIn && !enquiry.checkOut) || (!enquiry.checkIn && enquiry.checkOut)) {
        res.status(400).json({error: 'Please provide both check-in and check-out dates'});
        return;
      }
      if (enquiry.checkIn && enquiry.checkOut && enquiry.checkOut <= enquiry.checkIn) {
        res.status(400).json({error: 'Check-out must be after check-in'});
        return;
      }

      const price = Number(property.price).toLocaleString('en-KE');
      const dates = enquiry.checkIn && enquiry.checkOut ? `${enquiry.checkIn} to ${enquiry.checkOut}` : null;
      const listingUrl = `${appBaseUrl}/#homes`;
      try {
        await Promise.all([
          sendEmail({
            to: landlord.email,
            replyTo: enquiry.email,
            subject: `New enquiry: ${property.title}`,
            template: {
              preheader: `${enquiry.name} asked about ${property.title}.`,
              heading: `New enquiry for ${property.title}`,
              paragraphs: [
                `${enquiry.name} asked about ${property.title}. Reply directly to this email or call them on ${enquiry.phone}.`,
              ],
              details: [
                ['Listing', property.title],
                ['Location', property.location],
                ['Price', `KES ${price} / ${property.type === 'bnb' ? 'night' : 'month'}`],
                ['Name', enquiry.name],
                ['Email', enquiry.email],
                ['Phone', enquiry.phone],
                ...(dates ? [['Dates', dates] as [string, string]] : []),
                ...(enquiry.message ? [['Message', enquiry.message] as [string, string]] : []),
              ],
              button: {label: 'Open MyBoma', url: appBaseUrl},
              footerNote: 'Sent because you manage this listing on MyBoma.',
            },
          }),
          sendEmail({
            to: enquiry.email,
            subject: `Your enquiry about ${property.title}`,
            template: {
              preheader: `We passed your enquiry on to ${landlord.displayName || 'the landlord'}.`,
              heading: 'Enquiry sent',
              paragraphs: [
                `We sent your enquiry about ${property.title} to ${landlord.displayName || 'the landlord or agent'}. They can reply by email or call you directly.`,
              ],
              details: [
                ['Listing', property.title],
                ['Location', property.location],
                ...(dates ? [['Dates', dates] as [string, string]] : []),
              ],
              button: {label: 'Browse listings', url: listingUrl},
              closing: ['An enquiry is not a confirmed booking.'],
              footerNote: 'Sent because you submitted an enquiry on MyBoma.',
            },
          }),
        ]);
      } catch (error) {
        console.error('[Enquiry] Email delivery failed:', error);
        res.status(503).json({error: 'We could not send your enquiry right now. Please try again shortly.'});
        return;
      }

      res.status(201).json({ok: true});
    }),
  );

  /**
   * Interactive Contact Us submission: sends the structured enquiry to our support email
   * (with Reply-To set to the visitor) and sends the visitor an automated confirmation email.
   */
  app.post(
    '/api/public/contact',
    enquiryLimiter,
    validateBody(publicContactSchema),
    asyncHandler(async (req, res) => {
      const input = getValidatedBody<PublicContactInput>(req);
      const supportEmail = (process.env.SUPPORT_EMAIL || DEFAULT_SUPPORT_EMAIL).trim();
      const ticketRef = generateSupportTicketRef();
      const {toSupport, toSender} = buildContactEmails({
        input,
        ticketRef,
        supportEmail,
        appUrl: appBaseUrl,
      });

      try {
        await Promise.all([sendEmail(toSupport), sendEmail(toSender)]);
      } catch (error) {
        console.error('[Contact] Email delivery failed:', error);
        res.status(503).json({error: 'We could not send your message right now. Please try again shortly or email support@myboma.org.'});
        return;
      }

      res.status(201).json({ok: true, ticketRef, supportEmail});
    }),
  );

  /** Public listings — matches the old "Authenticated users read available properties"
   * RLS policy's `status = 'available'` branch, which was open to anyone (see db/authz.ts
   * canViewProperty). Logged-out hunters browse this same feed. */
  app.get('/api/public/properties/available', publicLimiter, asyncHandler(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 500);
    const offset = Math.max(Number(req.query.offset) || 0, 0);
    const cacheKey = `${limit}:${offset}`;
    type ListingRow = Awaited<ReturnType<typeof loadAvailableListings>>[number];
    let rows = publicListingsCache.get(cacheKey) as ListingRow[] | undefined;
    if (!rows) {
      rows = await loadAvailableListings(limit, offset);
      publicListingsCache.set(cacheKey, rows);
    }
    // Image URLs depend on the request host, so they are built per request, not cached.
    const body = JSON.stringify(rows.map((p) => ({
      ...p,
      price: Number(p.price),
      images: p.images.map((image) => publicImageUrl(req, image)),
    })));
    const etag = weakEtag(body);
    res.setHeader('Cache-Control', 'public, max-age=30, stale-while-revalidate=300');
    res.setHeader('ETag', etag);
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(body);
  }));

  /** Public file serving for marketing assets (listing photos, avatars, platform logos).
   * Private documents (receipts, IDs, expense evidence) live under `<uid>/private/` and are
   * NEVER served here — see the authenticated /files/private route on the BFF. */
  app.get('/api/files/*', publicLimiter, asyncHandler(async (req, res) => {
    const rawKey = (req.params as unknown as string[])[0] || '';
    const normalized = rawKey.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
    const segments = normalized.split('/');
    if (!normalized || segments.some((s) => !s || s === '.' || s === '..')) {
      res.status(400).json({error: 'Invalid file key'});
      return;
    }
    if (segments.some((s) => s.toLowerCase() === 'private')) {
      res.status(404).json({error: 'Not found'});
      return;
    }
    // Files on this endpoint are intentionally public listing/marketing assets.
    // Permit a listing photo to render if a native client or a preview uses another origin.
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    await streamStoredObject(normalized, res, 'public, max-age=31536000, immutable');
  }));

  app.post(
    '/api/waitlist',
    waitlistLimiter,
    validateBody(waitlistSignupSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof waitlistSignupSchema>>(req);
      const email = body.email.toLowerCase();
      const unsubscribeToken = randomUUID();
      const now = new Date();
      const values = {
        email,
        source: body.source,
        status: 'subscribed' as const,
        unsubscribeToken,
        consentAt: now,
        unsubscribedAt: null,
        updatedAt: now,
      };
      const [data] = await db
        .insert(schema.waitlistSignups)
        .values(values)
        .onConflictDoUpdate({target: schema.waitlistSignups.email, set: values})
        .returning({email: schema.waitlistSignups.email, unsubscribeToken: schema.waitlistSignups.unsubscribeToken});

      const unsubscribeUrl = `${publicSiteUrl}/?unsubscribe=${data.unsubscribeToken}`;
      try {
        await sendEmail({
          to: data.email,
          subject: 'You are on the MyBoma waitlist',
          template: {
            preheader: 'We will email you with product updates.',
            heading: "You're on the waitlist",
            paragraphs: ['Thanks for signing up. We will email you about major updates and launches.'],
            button: {label: 'Open MyBoma', url: appBaseUrl},
            closing: [`Unsubscribe any time: ${unsubscribeUrl}`],
            footerNote: 'Sent because you joined the MyBoma waitlist.',
          },
        });
      } catch (error) {
        console.error(`[Waitlist] Confirmation email failed for ${email}:`, error);
      }

      res.status(201).json({status: 'subscribed'});
    }),
  );
  app.post(
    '/api/waitlist/unsubscribe',
    waitlistLimiter,
    validateBody(waitlistUnsubscribeSchema),
    asyncHandler(async (req, res) => {
      const body = getValidatedBody<z.infer<typeof waitlistUnsubscribeSchema>>(req);
      const now = new Date();
      if (!body.token) {
        // Email-only requests can't prove mailbox ownership, so instead of unsubscribing we
        // email the one-click link. Same response either way (no address enumeration).
        const signup = await db.query.waitlistSignups.findFirst({
          where: eq(schema.waitlistSignups.email, body.email!.toLowerCase()),
          columns: {email: true, unsubscribeToken: true},
        });
        if (signup) {
          await sendEmail({
            to: signup.email,
            subject: 'Unsubscribe from MyBoma updates',
            template: {
              preheader: 'Confirm you want to unsubscribe.',
              heading: 'Unsubscribe from MyBoma updates',
              paragraphs: ['Use the button below to stop receiving MyBoma waitlist emails.'],
              button: {label: 'Unsubscribe', url: `${publicSiteUrl}/?unsubscribe=${signup.unsubscribeToken}`},
              closing: ['If you did not ask for this, ignore this email.'],
              footerNote: 'Sent because an unsubscribe was requested for this address.',
            },
          }).catch((error) => console.error('[Waitlist] Unsubscribe email failed:', error));
        }
        res.json({status: 'link_sent'});
        return;
      }
      const where = eq(schema.waitlistSignups.unsubscribeToken, body.token);

      await db.update(schema.waitlistSignups).set({status: 'unsubscribed', unsubscribedAt: now, updatedAt: now}).where(where);

      res.json({status: 'unsubscribed'});
    }),
  );
  app.post(
    '/api/webhooks/mpesa/stk',
    webhookLimiter,
    verifyMpesaCallback(isProduction),
    handleMpesaCallback,
  );
  app.post(
    '/api/webhooks/mpesa/subscription-stk',
    webhookLimiter,
    verifyMpesaCallback(isProduction, 'MPESA_SUBSCRIPTION_CALLBACK_SECRET'),
    handleMpesaCallback,
  );
  app.post('/api/webhooks/mpesa/rent-stk/:token', webhookLimiter, handleMpesaRentCallback);
  // Paybill/Till C2B (no "mpesa" in the path: Daraja rejects such URLs). The per-landlord
  // secret in the path authenticates Safaricom; unknown secrets get a 404.
  app.post('/api/hooks/c2b/:token/validation', paybillLimiter, asyncHandler(handleC2bValidation));
  app.post('/api/hooks/c2b/:token/confirmation', paybillLimiter, asyncHandler(handleC2bConfirmation));
  app.post('/api/webhooks/mpesa/b2c-result', webhookLimiter, verifyMpesaCallback(), handleMpesaB2cResult('result'));
  app.post('/api/webhooks/mpesa/b2c-timeout', webhookLimiter, verifyMpesaCallback(), handleMpesaB2cResult('timeout'));
  app.get('/api/payments/pesapal/callback', webhookLimiter, handlePesapalCallback);
  app.get('/api/payments/paystack/callback', webhookLimiter, handlePaystackCallback);
  /** Which online checkouts the app should offer (no secrets). */
  app.get('/api/public/payment-options', publicLimiter, (_req, res) => {
    res.json({pesapal: true, paystack: paystackConfigured()});
  });
  app.get('/api/webhooks/pesapal/ipn', webhookLimiter, handlePesapalIpn);
  app.post('/api/webhooks/pesapal/ipn', webhookLimiter, handlePesapalIpn);
}
