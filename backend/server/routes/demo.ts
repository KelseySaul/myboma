import {fromNodeHeaders} from 'better-auth/node';
import {eq} from 'drizzle-orm';
import {type Express, type NextFunction, type Request, type Response} from 'express';
import {rootDb as db, schema} from '../../db/client.ts';
import {auth} from '../auth.ts';
import {deploymentOrigins} from '../http/config.ts';
import {asyncHandler} from '../http/middleware.ts';
import {makeLimiter} from '../http/rateLimits.ts';
import {ensureDemoAccount} from '../services/demoAccount.ts';
import {createBetterAuthSessionForUser} from './firebaseAuth.ts';

const demoSessionLimiter = makeLimiter('demo-session', {
  windowMs: 60 * 1000,
  limit: 10,
  key: 'ip',
  error: 'Too many demo sign-ins. Please wait a minute and try again.',
});

/** Better-Auth routes the demo session may still use: reading the session and signing out. */
const DEMO_ALLOWED_AUTH = /^\/api\/auth\/(get-session|sign-out|demo)(\/|$)/;

/**
 * Must be registered before Better-Auth's `/api/auth/*` handler:
 * - POST /api/auth/demo signs the visitor in as the shared read-only demo landlord;
 * - every other mutating /api/auth call is refused for the demo account, so nobody can change
 *   its password, email or profile, link providers, or delete it.
 */
export function registerDemoRoutes(app: Express) {
  app.post(
    '/api/auth/demo',
    demoSessionLimiter,
    asyncHandler(async (req, res) => {
      // A cross-site page must not be able to sign a visitor into the demo (login CSRF).
      const origin = req.headers.origin;
      if (origin && !deploymentOrigins.includes(origin)) {
        res.status(403).json({error: 'Origin not allowed'});
        return;
      }
      const demoUid = await ensureDemoAccount();
      const session = await createBetterAuthSessionForUser(demoUid, req, false);
      res.setHeader('Set-Cookie', session.setCookies);
      res.setHeader('set-auth-token', session.token);
      res.json({ok: true, token: session.token});
    }),
  );

  app.use('/api/auth', async (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'GET' || req.method === 'OPTIONS' || DEMO_ALLOWED_AUTH.test(req.originalUrl)) return next();
    try {
      const session = await auth.api.getSession({headers: fromNodeHeaders(req.headers)});
      if (!session?.user?.id) return next();
      const user = await db.query.users.findFirst({
        where: eq(schema.users.uid, session.user.id),
        columns: {isDemo: true},
      });
      if (user?.isDemo) {
        res.status(403).json({error: 'This is a read-only demo. Create a free account to make changes.', code: 'demo_read_only'});
        return;
      }
    } catch {
      // No readable session: let Better-Auth handle the request as usual.
    }
    next();
  });
}
