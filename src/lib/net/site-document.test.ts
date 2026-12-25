import { SITE_DISCOVERY_PATH, SiteDiscoverySchema } from '@agentage/extension/contracts';
import { describe, expect, it } from 'vitest';
import { discoverTarget } from './discovery.js';
import { listMarket } from './market.js';
import { siteDocumentUrl } from './site-document.js';

const SITE = 'next.agentage.io';
const DOC = {
  issuer: 'https://auth.agentage.io',
  platform: 'https://core.next.agentage.io',
  markets: ['https://core.next.agentage.io'],
  cloud: 'https://core.next.agentage.io',
};

const get = (body: unknown) => async () => Response.json(body);

// The market itself answers an empty list: only the discovery read is under test.
const marketDown = async (body: unknown) => {
  const empty = async () => Response.json({ success: true, data: [], meta: { nextCursor: null } });
  return (await listMarket(SITE, { get: get(body), fetch: empty })).down;
};

const accepted = (body: unknown): boolean => SiteDiscoverySchema.safeParse(body).success;

describe('the site discovery document of the kit', () => {
  it('is read at the path of the kit', () => {
    expect(siteDocumentUrl('https://x.test')).toBe(`https://x.test${SITE_DISCOVERY_PATH}`);
  });

  it('a document the kit schema accepts gives the platform, the issuer and the market', async () => {
    for (const doc of [DOC, { ...DOC, later: { any: 1 } }]) {
      expect(accepted(doc)).toBe(true);
      expect(await discoverTarget(SITE, get(doc))).toEqual({
        links: { site: `https://${SITE}`, auth: DOC.issuer },
        platform: { url: DOC.platform, machines: `${DOC.platform}/api/platform/machines` },
      });
      expect(await marketDown(doc)).toBeNull();
    }
  });

  it('a bad markets value is no market, and the sign-in still works', async () => {
    const doc = { ...DOC, markets: DOC.platform };
    expect(accepted(doc)).toBe(false);
    expect((await discoverTarget(SITE, get(doc))).platform?.url).toBe(DOC.platform);
    expect(await marketDown(doc)).toMatchObject({ code: 'no_market' });
  });

  it('a bad platform or issuer stops the sign-in with its message, not the market', async () => {
    const platform = { ...DOC, platform: 1 };
    const issuer = { ...DOC, issuer: 1 };
    for (const doc of [platform, issuer]) {
      expect(accepted(doc)).toBe(false);
      expect(await marketDown(doc)).toBeNull();
    }
    await expect(discoverTarget(SITE, get(platform))).rejects.toThrow('has no "platform"');
    await expect(discoverTarget(SITE, get(issuer))).rejects.toThrow('names an issuer outside');
  });

  it('a body that is no object has no platform and is not the document of a market', async () => {
    for (const body of [null, [], 'x']) {
      expect(accepted(body)).toBe(false);
      await expect(discoverTarget(SITE, get(body))).rejects.toThrow('has no "platform"');
      expect(await marketDown(body)).toMatchObject({ code: 'market_unreachable' });
    }
  });
});
