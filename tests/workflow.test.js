import test from 'node:test';
import assert from 'node:assert/strict';
import { handle, filterSales, metalContent, compareSoldComps } from '../worker/index.js';

const env = { GEMINI_API_KEY: 'private-test-key', NUMISTA_API_KEY: 'private-test-key' };
const response = value => new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' } });
const calls = [];
async function mockFetch(input, options) {
  const path = new URL(input).pathname; calls.push({ path, options });
  if (path.endsWith('/interactions')) return response({ steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify({ isCoin: true, country: 'United States', denomination: '1 Cent', series: 'Lincoln Wheat Cent', year: '1943', mintMark: 'D', confidence: 'medium', clues: ['Lincoln portrait', '1943 date'], uncertainty: 'Mintmark could be unclear' }) }] }] });
  if (path === '/v3/types') return response({ types: [{ id: 42, title: '1 Cent - Wheat', issuer: { name: 'United States' }, min_year: 1909, max_year: 1958 }] });
  if (path === '/v3/types/42') return response({ id: 42, title: '1 Cent - Wheat', issuer: { name: 'United States' }, value: { text: '1 Cent' }, composition: { text: 'Zinc coated steel' }, weight: 2.7, size: 19.05, obverse: { picture: 'https://en.numista.com/example.jpg', picture_copyright: 'Contributor' }, reverse: {}, references: [{ catalogue: { code: 'KM' }, number: '132' }] });
  if (path === '/v3/types/42/issues') return response([{ id: 99, year: 1943, mint_letter: 'D', mintage: 217660000, references: [] }]);
  if (path === '/v3/types/43') return response({ id: 43, title: 'Silver coin', composition: { text: 'Silver (.900)' }, weight: 10 });
  if (path === '/v3/types/43/issues') return response([{ id: 100, year: 1921 }]);
  if (path === '/v3/types/908') return response({ id: 908, title: '1 Cent "Lincoln - Wheat Ears Reverse"', issuer: { name: 'United States' }, value: { text: '1 Cent' }, composition: { text: 'Bronze' }, weight: 3.11, size: 19 });
  if (path === '/v3/types/908/issues') return response([{ id: 481966, year: 1943, mint_letter: '', mintage: 20, comment: 'Struck with copper instead of steel; around 20 examples estimated' }]);
  if (path === '/price/XAG') return response({ symbol: 'XAG', currency: 'USD', price: 31.1034768, updatedAt: new Date().toISOString() });
  if (path.endsWith('/prices')) return response({ currency: 'USD', prices: [{ grade: 'f', price: 2.25 }, { grade: 'unc', price: 18 }] });
  if (path === '/v3/types/908/sales_records') return response({ sales_count: 1, sales_records: [{ issue_id: 481966, grade: 'unc', auction_house: { name: 'Heritage Auctions' }, auction_date: '2021-02-18', lot_url: 'https://coins.ha.com/lot', price: { currency: 'USD', amount: 372000 } }] });
  if (path.endsWith('/sales_records')) return response({ sales_count: 6, sales_records: [2, 2.1, 2.2, 2.3, 2.4, 60].map((amount, i) => ({ issue_id: 99, grade: 'f', auction_house: { name: 'Auction House' }, auction_date: '2026-01-02', lot_url: `https://example.com/lot/${i}`, price: { currency: 'USD', amount } })) });
  if (new URL(input).hostname === 'api.sold-comps.com') return response({ items: [
    { itemId: '1', listingType: 'sold', title: '1943 Lincoln Wheat Copper Cent PCGS MS63', soldPrice: '200000', soldCurrency: 'USD', endedAt: '2026-09-01', bestOfferAccepted: false, url: 'https://www.ebay.com/itm/1' },
    { itemId: '2', listingType: 'sold', title: '1943 Lincoln Wheat Copper Cent Replica MS63', soldPrice: '5', soldCurrency: 'USD', endedAt: '2026-09-01', url: 'https://www.ebay.com/itm/2' },
    { itemId: '3', listingType: 'sold', title: '1943 Lincoln Wheat Copper Cent MS63', soldPrice: '999999', soldCurrency: 'USD', endedAt: '2026-09-01', bestOfferAccepted: true, url: 'https://www.ebay.com/itm/3' },
    { itemId: '4', listingType: 'sold', title: '1943 Lincoln Wheat Steel Cent MS63', soldPrice: '2', soldCurrency: 'USD', endedAt: '2026-09-01', url: 'https://www.ebay.com/itm/4' },
    { itemId: '5', listingType: 'sold', title: '1943-D Lincoln Wheat Copper Cent MS63', soldPrice: '500000', soldCurrency: 'USD', endedAt: '2026-09-01', url: 'https://www.ebay.com/itm/5' },
  ] });
  throw new Error(`Unexpected mock call: ${input}`);
}

test('photo → Gemini → Numista type, issue, grade prices, and filtered sold comps', async () => {
  calls.length = 0;
  const request = new Request('https://coinfield.example/api/identify', { method: 'POST', headers: { origin: 'https://coinfield.example', 'content-type': 'application/json' }, body: JSON.stringify({ images: [{ mimeType: 'image/jpeg', data: '/9j/AA==' }] }) });
  const identified = await (await handle(request, env, mockFetch)).json();
  assert.equal(identified.analysis.series, 'Lincoln Wheat Cent');
  assert.equal(identified.candidates[0].id, 42);
  const geminiBody = JSON.parse(calls[0].options.body);
  assert.equal(geminiBody.store, false);
  assert.equal(geminiBody.model, 'gemini-3.6-flash');
  assert.equal(geminiBody.generation_config.thinking_level, 'low');
  assert.equal(geminiBody.input[1].type, 'image');
  assert.equal(calls[0].options.headers['x-goog-api-key'], env.GEMINI_API_KEY);
  assert.equal(calls[1].options.headers['Numista-API-Key'], env.NUMISTA_API_KEY);

  const details = await (await handle(new Request('https://coinfield.example/api/type?id=42'), env, mockFetch)).json();
  assert.equal(details.type.composition, 'Zinc coated steel');
  assert.equal(details.type.obverse.copyright, 'Contributor');
  assert.equal(details.issues[0].mintage, 217660000);

  const values = await (await handle(new Request('https://coinfield.example/api/prices?type=42&issue=99'), env, mockFetch)).json();
  assert.equal(values.prices.grades.find(x => x.grade === 'f').estimate, 2.25);
  assert.equal(values.prices.grades.find(x => x.grade === 'vg').estimate, null);
  const sold = values.sales.grades.find(x => x.grade === 'f');
  assert.equal(sold.kept.length, 5);
  assert.equal(sold.excluded[0].amount, 60);
  assert.equal(sold.median, 2.2);
  assert.equal(sold.mean, 2.2);
});

test('small sold groups are never assigned a filtered median', () => {
  const result = filterSales([1, 2, 100].map(amount => ({ amount })));
  assert.equal(result.median, null);
  assert.equal(result.filterApplied, false);
});

test('melt is shown only for unambiguous fineness and current spot data', async () => {
  assert.equal(metalContent('Silver plated copper', 10), null);
  assert.equal(metalContent('Silver (.900)', 10).pureGrams, 9);
  const details = await (await handle(new Request('https://coinfield.example/api/type?id=43'), env, mockFetch)).json();
  assert.equal(details.melt.value, 9);
  assert.equal(details.melt.source, 'Gold API');
});

test('missing credentials and cross-origin requests fail without calling services', async () => {
  const absent = await handle(new Request('https://coinfield.example/api/identify', { method: 'POST', body: '{}' }), {}, mockFetch);
  assert.equal(absent.status, 503);
  const foreign = await handle(new Request('https://coinfield.example/api/search?q=cent', { headers: { origin: 'https://other.example' } }), env, mockFetch);
  assert.equal(foreign.status, 403);
});

test('rare 1943 bronze issue suppresses misleading Numista grade prices but shows the exact auction sale', async () => {
  calls.length = 0;
  const details = await (await handle(new Request('https://coinfield.example/api/type?id=908'), env, mockFetch)).json();
  assert.equal(details.issues[0].exceptional, true);
  const values = await (await handle(new Request('https://coinfield.example/api/prices?type=908&issue=481966'), env, mockFetch)).json();
  assert.match(values.warning, /cannot be valued/);
  assert.equal(values.prices.grades.find(x => x.grade === 'unc').estimate, null);
  assert.equal(values.sales.grades.find(x => x.grade === 'unc').kept[0].amount, 372000);
  assert.equal(values.sales.grades.find(x => x.grade === 'unc').mean, null);
  assert.equal(calls.some(x => x.path.endsWith('/prices')), false);
  const mismatched = await handle(new Request('https://coinfield.example/api/prices?type=908&issue=99'), env, mockFetch);
  assert.equal(mismatched.status, 400);
});

test('SoldComps excludes replicas, steel, and undisclosed Best Offers; rare issue never gets an automatic average', async () => {
  const connected = { ...env, SOLDCOMPS_API_KEY: 'private-test-key' };
  calls.length = 0;
  const result = await (await handle(new Request('https://coinfield.example/api/comps?type=908&issue=481966&grade=MS63'), connected, mockFetch)).json();
  assert.equal(result.query, '1943 Lincoln wheat cent copper MS63');
  assert.equal(result.kept.length, 1);
  assert.equal(result.rejected, 4);
  assert.equal(result.mean, null);
  assert.equal(result.exceptional, true);
  const call = calls.find(x => x.path === '/v1/scrape');
  assert.equal(new URL('https://api.sold-comps.com'+call.path).pathname, '/v1/scrape');
  assert.equal(call.options.headers.authorization, 'Bearer private-test-key');
  const missing = await handle(new Request('https://coinfield.example/api/comps?type=908&issue=481966&grade=MS63'), env, mockFetch);
  assert.equal(missing.status, 503);
});

test('ordinary sold comps use same coin and exact numeric grade before filtering outliers', () => {
  const type = { title: 'Morgan Silver Dollar' }, issue = { year: 1921, mint_letter: '' };
  const prices = [65, 68, 70, 72, 75, 600];
  const result = compareSoldComps({ items: prices.map((price, i) => ({ itemId: String(i), title: '1921 Morgan Silver Dollar PCGS MS63', listingType: 'sold', soldCurrency: 'USD', soldPrice: String(price), endedAt: '2026-08-01' })) }, type, issue, 'MS63');
  assert.equal(result.excluded.length, 1);
  assert.equal(result.kept.length, 5);
  assert.equal(result.mean, 70);
  assert.equal(result.median, 70);
});
