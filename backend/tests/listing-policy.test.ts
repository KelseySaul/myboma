import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {
  buildListingPolicyNoticeEmail,
  buildListingSubmittedEmail,
  buildSignupAlertEmail,
  MIN_LISTING_PHOTOS,
  qualifiesForPublicListing,
} from '../server/listingPolicy';
import {renderEmail} from '../server/services/email';

describe('homepage listing policy', () => {
  const photos = ['a.webp', 'b.webp'];

  it('lists only verified vacant units with at least two photos', () => {
    assert.equal(MIN_LISTING_PHOTOS, 2);
    assert.ok(qualifiesForPublicListing({status: 'available', images: photos, listingVerifiedAt: new Date()}));
    assert.ok(!qualifiesForPublicListing({status: 'available', images: photos, listingVerifiedAt: null}));
    assert.ok(!qualifiesForPublicListing({status: 'available', images: ['a.webp'], listingVerifiedAt: new Date()}));
    assert.ok(!qualifiesForPublicListing({status: 'available', images: [], listingVerifiedAt: new Date()}));
    assert.ok(!qualifiesForPublicListing({status: 'rented', images: photos, listingVerifiedAt: new Date()}));
  });

  it('alerts support about every signup with the account details', () => {
    const message = buildSignupAlertEmail({
      supportEmail: 'support@myboma.org',
      email: 'new.landlord@example.com',
      displayName: 'Jane Landlord',
      role: 'landlord',
      phone: '+254712345678',
      method: 'Google',
      invited: false,
      adminUrl: 'https://myboma.org/?tab=registered',
    });
    assert.equal(message.to, 'support@myboma.org');
    assert.equal(message.replyTo, 'new.landlord@example.com');
    assert.equal(message.subject, 'New MyBoma signup: Jane Landlord (Landlord)');
    const {text} = renderEmail(message.template!);
    assert.match(text, /Phone: \+254712345678/);
    assert.match(text, /Signed up with: Google/);
    assert.match(text, /Source: Self-registered/);
  });

  it('never sets a synthetic phone-signup address as reply-to', () => {
    const message = buildSignupAlertEmail({
      supportEmail: 'support@myboma.org',
      email: '254712345678@phone.myboma.app',
      role: 'hunter',
      method: 'Phone (SMS code)',
      invited: false,
      adminUrl: 'https://myboma.org/',
    });
    assert.equal(message.replyTo, undefined);
  });

  it('tells the landlord about verification and missing photos', () => {
    const message = buildListingSubmittedEmail({
      to: 'jane@example.com',
      name: 'Jane',
      listings: [{title: 'Bedsitter', location: 'Kilimani', images: ['a.webp'], contactPhone: '0712345678'}],
      dashboardUrl: 'https://myboma.org/?tab=properties',
    });
    const {text} = renderEmail(message.template!);
    assert.match(text, /verifies it/);
    assert.match(text, /at least 2 photos/);
    assert.match(text, /Bedsitter/);
  });

  it('explains the policy change and that management is unaffected', () => {
    const message = buildListingPolicyNoticeEmail({
      to: 'jane@example.com',
      name: 'Jane',
      dashboardUrl: 'https://myboma.org/?tab=properties',
      termsUrl: 'https://myboma.org/terms',
    });
    assert.equal(message.subject, 'We have updated our listing policy and Terms of Use');
    const {text} = renderEmail(message.template!);
    assert.match(text, /at least 2 photos/);
    assert.match(text, /reachable contact phone number/);
    assert.match(text, /removed it from the homepage listings/);
    assert.match(text, /keep managing it/);
    assert.match(text, /https:\/\/myboma\.org\/terms/);
  });
});
