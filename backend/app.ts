// Must run before any other import: several modules (db/client.ts, server/auth.ts) read
// process.env at import time, which happens before this file's own top-level code runs.
import './env.ts';
import * as Sentry from '@sentry/node';
import compression from 'compression';
import cors from 'cors';
import express, {type ErrorRequestHandler} from 'express';
import helmet from 'helmet';
import {readFileSync} from 'fs';
import path from 'path';
import {toNodeHandler} from 'better-auth/node';
import cron from 'node-cron';
import {auth} from './server/auth.ts';
import {CLIENT_IP_HEADER, clientIpAddress} from './server/http/rateLimits.ts';
import {HOST, PORT, deploymentOrigins, isAppHostname, isLegacyHostUrl, isProduction, nonSecretConfigStatus, officialAppUrl, publicSiteUrl} from './server/http/config.ts';
import {
  apiLimiter,
  authLimiter,
  codeResendHourlyLimiter,
  codeResendLimiter,
  credentialLimiter,
  signInBurstLimiter,
  webhookLimiter,
  writeLimiter,
} from './server/http/middleware.ts';
import {runDailyJobs} from './server/services/dailyJobs.ts';
import {staticCacheControl} from './server/http/cache.ts';
import {renderSpaShell} from './server/http/seo.ts';
import {stripeWebhookHandler} from './server/services/payments.ts';
import {registerPublicRoutes} from './server/routes/public.ts';
import {registerInviteRoutes} from './server/routes/invites.ts';
import {registerUserRoutes} from './server/routes/users.ts';
import {registerTenantRoutes} from './server/routes/tenant.ts';
import {registerHunterRoutes} from './server/routes/hunter.ts';
import {registerLandlordRoutes} from './server/routes/landlord.ts';
import {registerBillingRoutes} from './server/routes/billing.ts';
import {registerReportRoutes} from './server/routes/reports.ts';
import {registerAgencyRoutes} from './server/routes/agency.ts';
import {registerAdminRoutes} from './server/routes/admin.ts';
import {registerPaymentRoutes} from './server/routes/payments.ts';
import {registerCaretakerRoutes} from './server/routes/caretaker.ts';
import {registerCoManagerRoutes} from './server/routes/coManagers.ts';
import {registerFirebaseAuthRoutes} from './server/routes/firebaseAuth.ts';
import {registerDemoRoutes} from './server/routes/demo.ts';
import {handlePaystackWebhook} from './server/services/paystack.ts';
import {ensureAccountLifecycleColumns} from './server/services/accountLifecycleSchema.ts';

const app = express();
// gzip/brotli for text responses (HTML, JS, CSS, JSON); images are skipped by its filter.
app.use(compression());

if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV || 'development',
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE || '0.1'),
    sendDefaultPii: false,
    beforeSend(event) {
      // Scrub password fields from request body to prevent cleartext secrets in error reports
      if (event.request?.data && typeof event.request.data === 'object') {
        const data = event.request.data as Record<string, unknown>;
        const scrubbed = {...data};
        const sensitiveKeys = ['password', 'confirmPassword', 'newPassword', 'secret', 'token'];
        for (const key of sensitiveKeys) {
          if (key in scrubbed) scrubbed[key] = '[Filtered]';
        }
        event.request.data = scrubbed;
      }
      return event;
    },
  });
}

const allowedOrigins = deploymentOrigins;

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use(
  helmet({
    // OpenStreetMap refuses map tiles requested without a Referer; helmet's default
    // `no-referrer` broke the building map in production only (dev has no helmet).
    referrerPolicy: {policy: 'strict-origin-when-cross-origin'},
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        baseUri: ["'self'"],
        objectSrc: ["'none'"],
        frameAncestors: ["'none'"],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        // cdn.onesignal.com: web push SDK; google.com / gstatic.com: Firebase Phone Auth reCAPTCHA;
        // static.cloudflareinsights.com: the Cloudflare Web Analytics beacon Cloudflare injects.
        scriptSrc: [
          "'self'",
          'https://static.cloudflareinsights.com',
          'https://cdn.onesignal.com',
          'https://api.onesignal.com',
          'https://www.google.com',
          'https://www.gstatic.com',
          'https://www.recaptcha.net',
          'https://apis.google.com',
        ],
        frameSrc: [
          "'self'",
          'https://www.google.com',
          'https://accounts.google.com',
          'https://apis.google.com',
          'https://www.recaptcha.net',
          'https://*.firebaseapp.com',
        ],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://cdn.jsdelivr.net', 'https://onesignal.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com', 'https://cdn.jsdelivr.net'],
        connectSrc: [
          "'self'",
          'https://*.sentry.io',
          'https://checkout.stripe.com',
          'https://api.stripe.com',
          'https://sandbox.safaricom.co.ke',
          'https://api.safaricom.co.ke',
          'https://cybqa.pesapal.com',
          'https://pay.pesapal.com',
          'https://onesignal.com',
          'https://cdn.onesignal.com',
          'https://api.onesignal.com',
          'https://identitytoolkit.googleapis.com',
          'https://securetoken.googleapis.com',
          'https://www.googleapis.com',
          'https://*.firebaseapp.com',
          // Address search in the building form (OpenStreetMap geocoder, no API key).
          'https://nominatim.openstreetmap.org',
          // Cloudflare Web Analytics beacon reports.
          'https://cloudflareinsights.com',
        ].filter(Boolean),
      },
    },
    crossOriginEmbedderPolicy: false,
    // Disable COOP so Firebase signInWithPopup (Google OAuth popup) can poll popup.closed
    // without Chrome logging "Cross-Origin-Opener-Policy policy would block the window.closed call".
    crossOriginOpenerPolicy: false,
  }),
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    credentials: true,
    allowedHeaders: ['Authorization', 'Content-Type', 'Stripe-Signature', 'sentry-trace', 'baggage', 'X-Impersonate-User', 'X-Act-As'],
  }),
);

// Baseline for every /api request (per session, or per IP when signed out). Provider
// webhooks are exempt here and keep their own webhookLimiter.
app.use('/api', apiLimiter);

// Firebase Phone OTP & Google token exchanges (parse JSON before Better-Auth's wildcard handler).
app.post(['/api/auth/firebase-phone', '/api/auth/google'], express.json({limit: '32kb'}));
registerFirebaseAuthRoutes(app);
// Read-only demo sign-in, and the guard that keeps the demo account's auth details fixed.
registerDemoRoutes(app);

// Better-Auth parses its own request body, so it's mounted before express.json() too.
// Sign-in / sign-up endpoints get both a failed-attempt lockout and a total burst ceiling.
app.use(
  ['/api/auth/sign-in', '/api/auth/sign-up'],
  signInBurstLimiter,
  credentialLimiter,
);
// Resend / reset / verification code routes MUST count 200 responses so attackers cannot
// spam inboxes or burn email/SMS quota.
app.use(
  [
    '/api/auth/forget-password',
    '/api/auth/request-password-reset',
    '/api/auth/reset-password',
    '/api/auth/send-verification-email',
    '/api/auth/verify-email',
  ],
  codeResendLimiter,
  codeResendHourlyLimiter,
);
// Better Auth's own limiter keys on the client IP. Behind Cloudflare + the reverse proxy,
// X-Forwarded-For carries several hops, which Better Auth refuses to trust, so every visitor
// fell into one shared bucket and sign-ins (and the session check right after) were refused
// with 429s. Hand it the IP our own limiters already resolve, overwriting anything the client sent.
app.use('/api/auth', (req, _res, next) => {
  req.headers[CLIENT_IP_HEADER] = clientIpAddress(req);
  next();
});
app.all('/api/auth/*', toNodeHandler(auth));

// Stripe requires the raw body for signature verification, so this route stays before express.json().
app.post('/api/webhooks/stripe', webhookLimiter, express.raw({type: 'application/json'}), stripeWebhookHandler);
// Paystack signs the raw body, so it is read before express.json() too.
app.post('/api/webhooks/paystack', webhookLimiter, express.raw({type: 'application/json', limit: '256kb'}), handlePaystackWebhook);

app.use(express.json({limit: '256kb'}));

// health, cron, legal, public listings, public files, waitlist, M-Pesa/Pesapal webhooks
registerPublicRoutes(app);
registerInviteRoutes(app);

const bffRouter = express.Router();
bffRouter.use(authLimiter, writeLimiter);

// Centralized UUID parameter & query validation so malformed IDs return 400 instead of Postgres 22P02 500s.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
for (const paramName of ['uid', 'leaseId', 'paymentId'] as const) {
  bffRouter.param(paramName, (_req, res, next, value) => {
    if (typeof value !== 'string' || !UUID_RE.test(value)) {
      res.status(400).json({error: `Invalid ${paramName}`});
      return;
    }
    next();
  });
}
bffRouter.param('id', (req, res, next, value) => {
  // Plan IDs are human slugs (e.g. 'starter', 'pro', 'proplus'), not UUIDs.
  if (req.path.startsWith('/admin/plans/')) {
    next();
    return;
  }
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    res.status(400).json({error: 'Invalid id'});
    return;
  }
  next();
});
bffRouter.use((req, res, next) => {
  const platformId = typeof req.query.platformId === 'string' ? req.query.platformId.trim() : '';
  if (platformId && platformId !== 'all' && platformId !== 'none' && !UUID_RE.test(platformId)) {
    res.status(400).json({error: 'Invalid platformId'});
    return;
  }
  const userId = typeof req.query.userId === 'string' ? req.query.userId.trim() : '';
  if (userId && userId !== 'all' && !UUID_RE.test(userId)) {
    res.status(400).json({error: 'Invalid userId'});
    return;
  }
  next();
});

// BFF routes, shared by the web and mobile clients. Registration is grouped by area; no two
// routes in different groups match the same method + path, so group order is not significant.
registerUserRoutes(bffRouter);
registerTenantRoutes(bffRouter);
registerHunterRoutes(bffRouter);
registerLandlordRoutes(bffRouter);
registerBillingRoutes(bffRouter);
registerReportRoutes(bffRouter);
registerAgencyRoutes(bffRouter);
registerAdminRoutes(bffRouter);
registerPaymentRoutes(bffRouter);
registerCaretakerRoutes(bffRouter);
registerCoManagerRoutes(bffRouter);

app.use('/api/web', bffRouter);
app.use('/api/mobile', bffRouter);


if (process.env.VERCEL !== '1') {
  // Every visitor lands on the canonical host: legacy domains (myboma.kelseysaul.dev,
  // myboma.onrender.com), www.myboma.org, and /index.html redirect cleanly without
  // touching API calls so clients never lose a POST.
  app.use((req, res, next) => {
    if (!isProduction || req.path.startsWith('/api/') || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
    const host = req.hostname.toLowerCase();
    const isLegacy = isLegacyHostUrl(host);
    const isWww = host === 'www.myboma.org';
    const isIndexFile = req.path === '/index.html';
    if (!isLegacy && !isWww && !isIndexFile) return next();
    const query = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
    const cleanPath = isIndexFile ? '/' : req.path;
    const isAppTarget =
      isLegacy &&
      (/^\/(invite|login|signup|demo|reset-password|p\/)/i.test(cleanPath) ||
        /[?&](co_manager_invite|invite_email|account|tab|rent_payment|subscription_payment|pesapal_payment|signup)=/i.test(query));
    const targetOrigin = isAppTarget ? officialAppUrl : publicSiteUrl;
    res.redirect(301, `${targetOrigin}${cleanPath}${query}`);
  });

  const distPath = path.join(process.cwd(), 'frontend', 'dist');
  // Read once in production (the file only changes on deploy, which restarts the process).
  let spaShell: string | undefined;
  const readSpaShell = () => {
    if (spaShell && isProduction) return spaShell;
    spaShell = readFileSync(path.join(distPath, 'index.html'), 'utf8');
    return spaShell;
  };
  // The app's host is kept out of search engines entirely; the website keeps public/robots.txt.
  app.get('/robots.txt', (req, res, next) => {
    if (!isAppHostname(req.hostname)) return next();
    res.type('text/plain').setHeader('Cache-Control', 'public, max-age=3600');
    res.send('User-agent: *\nDisallow: /\n');
  });
  app.use(
    express.static(distPath, {
      // index.html is served by the fallback below so it gets per-route meta tags.
      index: false,
      // Cache-Control is set per file below; express's default maxAge would override it.
      cacheControl: false,
      setHeaders: (res, filePath) => {
        res.setHeader('Cache-Control', isProduction ? staticCacheControl(path.relative(distPath, filePath)) : 'no-cache');
      },
    }),
  );

  app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({error: 'API route not found'});
    }
    // Missing static assets (e.g. a stale JS/CSS hash from an older deploy) must return
    // 404 instead of index.html, otherwise browsers reject the response as text/html MIME.
    if (req.path.startsWith('/assets/') || /\.[a-z0-9]{1,8}$/i.test(req.path)) {
      return res.status(404).type('text/plain').send('Asset not found');
    }
    // The SPA shell must always revalidate so a new deploy's asset hashes are picked up.
    res.setHeader('Cache-Control', 'no-cache');
    try {
      res.type('html').send(renderSpaShell(readSpaShell(), req.path, {appHost: isAppHostname(req.hostname)}));
    } catch {
      res.sendFile(path.join(distPath, 'index.html'));
    }
  });
} else {
  // On Vercel, just return 404 for unmatched API routes
  app.use((req, res, next) => {
    if (req.path.startsWith('/api/')) {
      return res.status(404).json({error: 'API route not found'});
    }
    next();
  });
}

Sentry.setupExpressErrorHandler(app);

const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  const status = Number(error.statusCode || error.status || 500);
  if (status >= 500) {
    Sentry.captureException(error);
    console.error(`[Server Error] ${status}: ${error.message}`, error);
  }

  res.status(status).json({
    error: (status >= 500 && isProduction) ? 'Internal server error' : error.message,
  });
};

app.use(errorHandler);

if (process.env.VERCEL !== '1') {
  void ensureAccountLifecycleColumns().catch((err) => {
    console.warn('[Startup] Could not verify account lifecycle columns yet:', err?.message || err);
  });
  app.listen(PORT, HOST, () => {
    console.log(`
    MyBoma API Gateway active
    Port: ${PORT} (${HOST})
    Web BFF: /api/web
    Mobile BFF: /api/mobile
    Public endpoints and webhooks are rate limited
    Configured services: ${JSON.stringify(nonSecretConfigStatus())}
    `);
  });
}

// In-process schedule for always-on hosts. Where the host sleeps (Vercel, Render free tier) the
// same jobs are triggered externally via /api/cron/daily and EXTERNAL_CRON=true disables this.
if (process.env.VERCEL !== '1' && process.env.EXTERNAL_CRON !== 'true') {
  cron.schedule(
    '0 8 * * *',
    async () => {
      try {
        const result = await runDailyJobs();
        console.log('[Cron] Daily jobs completed', JSON.stringify(result));
      } catch (err) {
        console.error('[Cron] Daily jobs failed:', err);
        Sentry.captureException(err);
      }
    },
    {timezone: 'Africa/Nairobi'},
  );
}

export default app;
