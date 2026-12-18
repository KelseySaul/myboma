import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAccountPortalUrl,
  isLegacyHostUrl,
  isWebsiteHostUrl,
  officialAppUrl,
  resolveAppBaseUrl,
  resolveAuthBaseUrl,
} from '../server/http/config.ts';
import {buildOfficialReceiptAttachment} from '../server/services/email.ts';
import {BRAND_FONTS, getBrandFontOption, HEX_COLOR_RE, isValidBrandFont} from '../../shared/whitelabel.ts';
import {landlordSubscriptionCheckoutSchema} from '../server/landlordSubscriptionSchemas.ts';

test('isLegacyHostUrl detects both myboma.kelseysaul.dev and myboma.onrender.com', () => {
  assert.equal(isLegacyHostUrl('https://myboma.kelseysaul.dev/api/payments/pesapal/callback'), true);
  assert.equal(isLegacyHostUrl('https://www.myboma.kelseysaul.dev:443/invite?token=abc'), true);
  assert.equal(isLegacyHostUrl('https://myboma.onrender.com/api/webhooks/pesapal/ipn'), true);
  assert.equal(isLegacyHostUrl('https://myboma.org/api/payments/pesapal/callback'), false);
  assert.equal(isLegacyHostUrl('https://app.myboma.org/invite?token=abc'), false);
  assert.equal(isLegacyHostUrl('http://localhost:3002/api/payments/pesapal/callback'), false);
});

test('resolveAppBaseUrl and resolveAuthBaseUrl never emit legacy hosts or bare marketing host in prod', () => {
  assert.equal(isWebsiteHostUrl('https://myboma.org'), true);
  assert.equal(isWebsiteHostUrl('https://www.myboma.org/'), true);
  assert.equal(isWebsiteHostUrl('https://app.myboma.org'), false);

  // Legacy domains are rewritten even when NODE_ENV is not production.
  assert.equal(resolveAppBaseUrl({NODE_ENV: 'development', APP_BASE_URL: 'https://myboma.kelseysaul.dev'}), officialAppUrl);
  assert.equal(resolveAppBaseUrl({NODE_ENV: 'production', APP_BASE_URL: 'https://myboma.kelseysaul.dev/'}), officialAppUrl);
  assert.equal(resolveAuthBaseUrl({NODE_ENV: 'development', BETTER_AUTH_URL: 'https://myboma.kelseysaul.dev'}), officialAppUrl);
  assert.equal(resolveAuthBaseUrl({NODE_ENV: 'production', BETTER_AUTH_URL: 'https://myboma.onrender.com'}), officialAppUrl);

  // Pre-split marketing host in production upgrades automatically to app.myboma.org.
  assert.equal(resolveAppBaseUrl({NODE_ENV: 'production', APP_BASE_URL: 'https://myboma.org'}), officialAppUrl);
  assert.equal(resolveAuthBaseUrl({NODE_ENV: 'production', BETTER_AUTH_URL: 'https://www.myboma.org'}), officialAppUrl);
  assert.equal(resolveAuthBaseUrl({NODE_ENV: 'production'}), officialAppUrl);

  // Explicit new app host and local dev URLs stay untouched.
  assert.equal(resolveAppBaseUrl({NODE_ENV: 'production', APP_BASE_URL: 'https://app.myboma.cloud/'}), 'https://app.myboma.cloud');
  assert.equal(resolveAppBaseUrl({NODE_ENV: 'development', APP_BASE_URL: 'http://localhost:5173/'}), 'http://localhost:5173');
  assert.equal(resolveAuthBaseUrl({NODE_ENV: 'development', BETTER_AUTH_URL: 'http://localhost:5173/'}), 'http://localhost:5173');
});

test('buildAccountPortalUrl creates strict account-scoped email links', () => {
  assert.equal(
    buildAccountPortalUrl('Jane@Example.com', {tab: 'settings', baseUrl: 'https://myboma.org'}),
    'https://myboma.org/?account=jane%40example.com&tab=settings',
  );
  assert.equal(
    buildAccountPortalUrl('landlord@myboma.org', {baseUrl: 'https://myboma.org/'}),
    'https://myboma.org/?account=landlord%40myboma.org',
  );
});

test('buildOfficialReceiptAttachment builds a printable HTML receipt with escaped fields', () => {
  const att = buildOfficialReceiptAttachment({
    receiptNumber: 'MB-SUB-TEST-1234',
    title: 'Pro Plus (Monthly) Subscription',
    recipientName: 'Amina & Co <Properties>',
    recipientEmail: 'amina@example.com',
    accountType: 'Property Manager',
    amountFormatted: 'KES 12,500',
    paidAt: new Date('2026-11-30T08:00:00Z'),
    rows: [
      ['Plan', 'Pro Plus (Monthly)'],
      ['Reference', 'PESAPAL-999'],
    ],
  });

  assert.equal(att.filename, 'MyBoma-Receipt-MB-SUB-TEST-1234.html');
  assert.equal(att.contentType, 'text/html; charset=utf-8');
  const html = String(att.content);
  assert.ok(html.includes('PAID'));
  assert.ok(html.includes('KES 12,500'));
  assert.ok(html.includes('Amina &amp; Co &lt;Properties&gt;'));
  assert.ok(html.includes('Property Manager'));
});

test('whitelabel font registry validates curated fonts and hex colors safely', () => {
  assert.ok(BRAND_FONTS.length >= 8);
  assert.equal(isValidBrandFont('playfair'), true);
  assert.equal(isValidBrandFont('plus-jakarta'), true);
  assert.equal(isValidBrandFont('evil-font; background:url(x)'), false);
  assert.equal(getBrandFontOption('unknown-font').id, 'geist');
  assert.equal(getBrandFontOption('playfair').headingFamily.includes('Playfair Display'), true);
  assert.equal(HEX_COLOR_RE.test('#1E3A8A'), true);
  assert.equal(HEX_COLOR_RE.test('#fff'), true);
  assert.equal(HEX_COLOR_RE.test('javascript:alert(1)'), false);
});

test('landlordSubscriptionCheckoutSchema allows lossless upgrades with preserveExistingDetails', () => {
  const upgradeOk = landlordSubscriptionCheckoutSchema.safeParse({
    tier: 'proplus',
    billing: 'monthly',
    paymentMethod: 'pesapal',
    preserveExistingDetails: true,
  });
  assert.equal(upgradeOk.success, true);

  const initialWithoutPayout = landlordSubscriptionCheckoutSchema.safeParse({
    tier: 'starter',
    billing: 'monthly',
    paymentMethod: 'pesapal',
  });
  assert.equal(initialWithoutPayout.success, false);
});
