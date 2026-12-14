import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {describe, it} from 'node:test';
import {PUBLIC_PAGES, renderSpaShell} from '../server/http/seo.ts';

const template = readFileSync(path.join(process.cwd(), 'frontend', 'index.html'), 'utf8');

describe('renderSpaShell', () => {
  it('gives each public page its own title, description and canonical URL', () => {
    for (const [route, page] of Object.entries(PUBLIC_PAGES)) {
      const html = renderSpaShell(template, route);
      const url = `https://myboma.org${route}`;
      assert.ok(html.includes(`<title>${page.title}</title>`), route);
      assert.ok(html.includes(`<link rel="canonical" href="${url}" />`), route);
      assert.ok(html.includes(`<meta property="og:url" content="${url}" />`), route);
      assert.ok(html.includes(`<meta name="description" content="${page.description}" />`), route);
      assert.ok(html.includes(`>${page.heading}</h1>`), route);
      assert.ok(!html.includes('noindex'), route);
    }
  });

  it('paints the homepage hero only on the homepage', () => {
    assert.ok(renderSpaShell(template, '/').includes('Manage your rentals.'));
    for (const route of ['/about', '/listings', '/dashboard']) {
      const html = renderSpaShell(template, route);
      assert.ok(!html.includes('Manage your rentals.'), route);
      assert.ok(!html.includes('home-shell'), route);
    }
  });

  it('treats a trailing slash as the same page', () => {
    assert.ok(renderSpaShell(template, '/about/').includes('<link rel="canonical" href="https://myboma.org/about" />'));
  });

  it('marks non-public paths noindex', () => {
    for (const route of ['/invite', '/reset-password', '/dashboard']) {
      assert.ok(renderSpaShell(template, route).includes('<meta name="robots" content="noindex, follow" />'), route);
    }
  });
});
