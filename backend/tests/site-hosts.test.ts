import assert from 'node:assert/strict';
import {describe, it} from 'node:test';
import {appAuthUrl, crossHostRedirect, hostRole} from '../../frontend/src/lib/siteHosts';

const on = (url: string) => crossHostRedirect(new URL(url));

describe('website and app hosts', () => {
  it('knows which host it is on', () => {
    assert.equal(hostRole('myboma.org'), 'site');
    assert.equal(hostRole('www.myboma.org'), 'site');
    assert.equal(hostRole('app.myboma.org'), 'app');
    assert.equal(hostRole('localhost'), 'combined');
    assert.equal(hostRole('rentals.some-agency.co.ke'), 'combined');
  });

  it('keeps website pages on the website', () => {
    for (const path of ['/', '/listings', '/about', '/contact', '/terms', '/privacy', '/?q=kilimani', '/?unsubscribe=abc']) {
      assert.equal(on(`https://myboma.org${path}`), null, path);
    }
  });

  it('sends sign-in, invites, resets, portals and app links from the website to the app', () => {
    for (const path of [
      '/login',
      '/signup',
      '/demo',
      '/invite?token=abc',
      '/reset-password?token=abc',
      '/p/acme',
      '/?account=a%40b.com&tab=settings',
      '/?co_manager_invite=tok&invite_email=a%40b.com&new_account=1',
      '/?subscription_payment=success',
      '/?rent_payment=success',
      '/?signup=landlord',
    ]) {
      assert.equal(on(`https://myboma.org${path}`), `https://app.myboma.org${path}`, path);
    }
    assert.equal(on('https://www.myboma.org/login'), 'https://app.myboma.org/login');
  });

  it('sends marketing pages and website links from the app back to the website', () => {
    for (const path of ['/about', '/listings', '/terms', '/privacy', '/?unsubscribe=abc', '/?q=kilimani']) {
      assert.equal(on(`https://app.myboma.org${path}`), `https://myboma.org${path}`, path);
    }
  });

  it('keeps the app, contact and app links on the app', () => {
    for (const path of ['/', '/contact', '/login', '/signup', '/reset-password?token=x', '/?account=a%40b.com', '/invite?token=abc']) {
      assert.equal(on(`https://app.myboma.org${path}`), null, path);
    }
  });

  it('never redirects on localhost or white-label domains', () => {
    assert.equal(on('http://localhost:5173/login'), null);
    assert.equal(on('https://rentals.some-agency.co.ke/about'), null);
  });

  it('opens the sign-in the website button asked for', () => {
    assert.equal(appAuthUrl({mode: 'signin'}), 'https://app.myboma.org/login');
    assert.equal(appAuthUrl({mode: 'signup', role: 'landlord'}), 'https://app.myboma.org/signup');
    assert.equal(appAuthUrl({mode: 'signup'}), 'https://app.myboma.org/signup?as=hunter');
  });
});
