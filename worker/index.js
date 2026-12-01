const NUMISTA_BASE = 'https://api.numista.com/v3';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/interactions';
const GRADES = ['g', 'vg', 'f', 'vf', 'xf', 'au', 'unc'];
const PROMPT = `Identify the coin shown in the attached obverse and, if supplied, reverse photo. Consider the design, denomination, visible color, legends, date, mintmark and country together. Do not infer a year or mintmark if it is not visibly supported. A color suggesting an unusual metal or error variety is only a possibility: plating, altered dates and replicas cannot be ruled out by photos. Mention that uncertainty in the clues. Never authenticate, identify actual metal from color alone, or grade the coin. If this might not be a coin, say so. Return concise observations, and a search-ready series or design name (for example "Lincoln Wheat Cent"), not a catalog ID. Empty strings mean unknown. Confidence refers to the proposed type, not authenticity.`;
const SCHEMA = {
  type: 'object',
  properties: {
    isCoin: { type: 'boolean' },
    country: { type: 'string' },
    denomination: { type: 'string' },
    series: { type: 'string' },
    year: { type: 'string' },
    mintMark: { type: 'string' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    clues: { type: 'array', items: { type: 'string' } },
    uncertainty: { type: 'string' },
  },
  required: ['isCoin', 'country', 'denomination', 'series', 'year', 'mintMark', 'confidence', 'clues', 'uncertainty'],
};

const clean = (v, max = 160) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const id = v => /^\d{1,10}$/.test(String(v)) && Number(v) > 0 ? Number(v) : null;
const positive = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null;
const url = v => { try { const u = new URL(v); return u.protocol === 'https:' ? u.href : null; } catch { return null; } };
const photoUrl = v => { const u = url(v); return u && /(^|\.)numista\.com$/.test(new URL(u).hostname) ? u : null; };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });

class ApiError extends Error {
  constructor(message, status = 502) { super(message); this.status = status; }
}

async function upstream(response, service) {
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new ApiError(`${service} rejected its API key or plan access.`, 502);
    if (response.status === 429) throw new ApiError(`${service} rate limit or monthly quota reached. Try again later.`, 503);
    if (response.status === 404) throw new ApiError(service === 'Gemini' ? 'The selected Gemini model is unavailable for this API account.' : `${service} did not find that record.`, service === 'Gemini' ? 502 : 404);
    throw new ApiError(`${service} is temporarily unavailable (${response.status}).`, 502);
  }
  try { return await response.json(); } catch { throw new ApiError(`${service} returned an unreadable response.`); }
}

async function numista(path, key, fetcher) {
  const response = await fetcher(`${NUMISTA_BASE}${path}`, { headers: { 'Numista-API-Key': key, accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  return upstream(response, 'Numista');
}

function normalizeAnalysis(v) {
  if (!v || typeof v !== 'object') throw new ApiError('Gemini did not return a coin analysis.');
  return {
    isCoin: v.isCoin === true,
    country: clean(v.country, 80), denomination: clean(v.denomination, 80), series: clean(v.series, 100),
    year: /^\d{3,4}$/.test(String(v.year || '')) ? String(v.year) : '',
    mintMark: /^(none|unknown|not visible|no mint ?mark|n\/a)$/i.test(clean(v.mintMark, 20)) ? '' : clean(v.mintMark, 8).toUpperCase(),
    confidence: ['high', 'medium', 'low'].includes(v.confidence) ? v.confidence : 'low',
    clues: Array.isArray(v.clues) ? v.clues.slice(0, 6).map(x => clean(x, 140)).filter(Boolean) : [],
    uncertainty: clean(v.uncertainty, 240),
  };
}

function normalizeSearch(body) {
  return (Array.isArray(body.types) ? body.types : []).slice(0, 12).filter(x => id(x.id)).map(x => ({
    id: Number(x.id), title: clean(x.title), issuer: clean(x.issuer?.name),
    minYear: x.min_year ?? null, maxYear: x.max_year ?? null,
  }));
}

async function search(q, year, key, fetcher) {
  const params = new URLSearchParams({ q, order: 'relevance', count: '12', lang: 'en' });
  if (year) params.set('year', year);
  return normalizeSearch(await numista(`/types?${params}`, key, fetcher));
}

function normalizeType(v) {
  return {
    id: Number(v.id), title: clean(v.title), issuer: clean(v.issuer?.name),
    url: url(v.url) || `https://en.numista.com/catalogue/pieces${Number(v.id)}.html`,
    period: [v.min_year ?? null, v.max_year ?? null], denomination: clean(v.value?.text),
    composition: clean(v.composition?.text, 240), weight: positive(v.weight),
    diameter: positive(v.size), thickness: positive(v.thickness), shape: clean(v.shape),
    references: normalizeRefs(v.references),
    obverse: normalizeFace(v.obverse), reverse: normalizeFace(v.reverse),
  };
}

// Deliberately narrow: plated, bimetallic, and ambiguous descriptions have no melt figure.
export function metalContent(composition, weight) {
  if (!positive(weight)) return null;
  const match = /^(Silver|Gold)\s*\(\.(\d{3,4})\)(?:\s*\([^)]*\))?$/i.exec(composition || '');
  if (!match) return null;
  const fineness = Number(`0.${match[2]}`);
  if (fineness < .5 || fineness > 1) return null;
  return { metal: match[1].toLowerCase(), fineness, pureGrams: Number(weight) * fineness };
}

async function meltBaseline(type, fetcher) {
  const content = metalContent(type.composition, type.weight);
  if (!content) return null;
  const symbol = content.metal === 'gold' ? 'XAU' : 'XAG';
  try {
    const response = await fetcher(`https://api.gold-api.com/price/${symbol}`, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) return null;
    const spot = await response.json();
    const updatedAt = Date.parse(spot.updatedAt);
    if (spot.symbol !== symbol || spot.currency !== 'USD' || !positive(spot.price) || !Number.isFinite(updatedAt) || Math.abs(Date.now() - updatedAt) > 24 * 60 * 60 * 1000) return null;
    return { ...content, spotPerTroyOunce: Number(spot.price), value: content.pureGrams / 31.1034768 * Number(spot.price), updatedAt: spot.updatedAt,
      source: 'Gold API', sourceUrl: 'https://gold-api.com/docs' };
  } catch { return null; }
}

function normalizeRefs(refs) {
  return Array.isArray(refs) ? refs.slice(0, 12).map(r => ({ code: clean(r.catalogue?.code, 40), number: clean(r.number, 50) })).filter(r => r.code && r.number) : [];
}
function normalizeFace(face) {
  return { image: photoUrl(face?.picture || face?.thumbnail), copyright: clean(face?.picture_copyright, 100), copyrightUrl: url(face?.picture_copyright_url), description: clean(face?.description, 250) };
}
function normalizeIssue(v) {
  return { id: Number(v.id), year: v.year ?? null, gregorianYear: v.gregorian_year ?? null,
    mintMark: clean(v.mint_letter, 10), mintage: Number.isInteger(v.mintage) ? v.mintage : null,
    references: normalizeRefs(v.references), note: clean(v.comment, 160), exceptional: exceptionalIssue(v) };
}
// A type's ordinary grade table can be inherited by an off-metal/error issue.
// Numista's 1943 bronze-cent issue, for example, returns sub-$5 estimates alongside a six-figure sale.
function exceptionalIssue(issue) {
  const note = clean(issue.comment ?? issue.note, 240);
  return (Number.isInteger(issue.mintage) && issue.mintage > 0 && issue.mintage < 100) ||
    /(?:struck|minted)\s+(?:on|with|in)\b.*\b(?:instead of|wrong|error)\b|\b(?:off[ -]?metal|wrong planchet|transitional error)\b/i.test(note);
}
function issueWarning(issue) {
  return exceptionalIssue(issue) ? 'This unusually scarce or off-metal issue cannot be valued from the type-level grade table. A photo or seller title cannot authenticate it; use authenticated, comparable sales.' : null;
}
function normalizePrices(body) {
  return { currency: body.currency === 'USD' ? 'USD' : clean(body.currency, 3),
    grades: GRADES.map(grade => ({ grade, estimate: positive((body.prices || []).find(p => p.grade === grade)?.price) })) };
}

function median(values) {
  const s = [...values].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length ? s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 : null;
}

// Sales are filtered within each grade, never across grades or from asking prices.
export function filterSales(rows) {
  const sorted = [...rows].sort((a, b) => a.amount - b.amount);
  if (sorted.length < 5) return { kept: sorted, excluded: [], median: null, mean: null, filterApplied: false };
  const h = Math.floor(sorted.length / 2);
  const q1 = median(sorted.slice(0, h).map(x => x.amount));
  const q3 = median(sorted.slice(-h).map(x => x.amount));
  const low = Math.max(0, q1 - 1.5 * (q3 - q1));
  const high = q3 + 1.5 * (q3 - q1);
  const kept = sorted.filter(x => x.amount >= low && x.amount <= high);
  const excluded = sorted.filter(x => x.amount < low || x.amount > high);
  return { kept, excluded, median: kept.length >= 3 ? median(kept.map(x => x.amount)) : null,
    mean: kept.length >= 3 ? kept.reduce((a, x) => a + x.amount, 0) / kept.length : null, filterApplied: true };
}

function normalizeSales(body, issueId) {
  const items = Array.isArray(body.sales_records) ? body.sales_records : [];
  const usable = items.filter(r => r.issue_id === issueId && GRADES.includes(r.grade)).map(r => {
    const amount = r.price?.currency === 'USD' ? positive(r.price?.amount) : positive(r.price?.converted_amount);
    return { grade: r.grade, amount, house: clean(r.auction_house?.name, 100), date: clean(r.auction_date, 10),
      lot: clean(r.lot_number, 40), link: url(r.lot_url), premiumIncluded: r.price?.premium_included ?? null };
  }).filter(x => x.amount);
  return { totalAvailable: Number(body.sales_count) || 0, sampled: items.length,
    grades: GRADES.map(grade => ({ grade, ...filterSales(usable.filter(x => x.grade === grade)) })) };
}

const COIN_GRADE = /^(?:MS|PR|PF|AU|XF|EF|VF|VG|F|G)\s?\d{1,2}(?:BN|RB|RD)?$/i;
function compQuery(type, issue, grade) {
  const year = issue.gregorian_year || issue.year;
  const title = clean(type.title, 100);
  const design = /lincoln/i.test(title) ? 'Lincoln wheat cent' : /morgan/i.test(title) ? 'Morgan dollar' :
    title.replace(/["“”()]/g, ' ').replace(/\b(?:reverse|portrait|first|second|type)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const note = clean(issue.comment, 160);
  const offMetal = /copper|bronze/i.test(note) && /steel/i.test(note) ? 'copper' : '';
  return [issue.mint_letter ? `${year}-${issue.mint_letter}` : year, design, offMetal, grade].filter(Boolean).join(' ').replace(/\s+/g, ' ').slice(0, 190);
}
function matchingComp(item, type, issue, grade) {
  const title = clean(item.title, 250);
  const year = String(issue.gregorian_year || issue.year);
  if (!new RegExp(`(?:^|\\D)${year}(?:\\D|$)`).test(title)) return false;
  if (/\b(?:copy|replica|reproduction|repro|fake|counterfeit|souvenir|fantasy|plated|reprocessed|tribute|facsimile|novelty|altered|magnet|lot of|roll of|set of|bulk)\b/i.test(title)) return false;
  const significant = clean(type.title).toLowerCase().split(/[^a-z]+/).filter(x => x.length > 3 && !['cent','cents','dollar','silver','gold','reverse','portrait','type','with','first'].includes(x));
  if (significant.length && !significant.some(x => title.toLowerCase().includes(x))) return false;
  if (issue.mint_letter && !new RegExp(`(?:^|[\\s-])${issue.mint_letter}(?:[\\s,.-]|$)|\\b${issue.mint_letter === 'D' ? 'denver' : issue.mint_letter === 'S' ? 'san francisco' : 'philadelphia'}\\b`, 'i').test(title)) return false;
  if (!issue.mint_letter && /united states/i.test(type.issuer?.name || '') && new RegExp(`${year}[\\s-]*[DS]\\b|\\b(?:denver|san francisco|[DS][ -]?mint)\\b`, 'i').test(title)) return false;
  const note = clean(issue.comment);
  if (/copper|bronze/i.test(note) && /steel/i.test(note) && (!/\b(?:copper|bronze)\b/i.test(title) || /\bsteel\b/i.test(title))) return false;
  const gradeParts = /^([A-Z]+)\s?(\d{1,2})(BN|RB|RD)?$/i.exec(grade);
  if (!gradeParts) return false;
  const prefix = gradeParts[1] === 'EF' ? '(?:EF|XF)' : gradeParts[1] === 'PF' ? '(?:PF|PR)' : gradeParts[1];
  const suffix = gradeParts[3] || '';
  return new RegExp(`\\b${prefix}[\\s-]*${gradeParts[2]}${suffix ? `[\\s-]*${suffix}` : '(?:BN|RB|RD)?'}\\b`, 'i').test(title);
}
export function compareSoldComps(body, type, issue, grade) {
  const items = Array.isArray(body.items) ? body.items.slice(0, 40) : [];
  const seen = new Set();
  const usable = items.filter(item => {
    if (item.listingType && item.listingType !== 'sold') return false;
    if (item.bestOfferAccepted && item.boaHydrated !== true) return false; // asking price is not the accepted offer
    if (item.soldCurrency !== 'USD' || !positive(item.soldPrice) || !/^\d{4}-\d{2}-\d{2}$/.test(item.endedAt || '')) return false;
    if (!matchingComp(item, type, issue, grade)) return false;
    if (!item.itemId || seen.has(item.itemId)) return false;
    seen.add(item.itemId); return true;
  }).map(item => ({ id: clean(item.itemId, 30), title: clean(item.title, 250), amount: Number(item.soldPrice),
    shipping: item.shippingCurrency === 'USD' && item.shippingPrice != null && Number.isFinite(Number(item.shippingPrice)) ? Number(item.shippingPrice) : null,
    condition: clean(item.condition, 80), date: item.endedAt, link: /^https:\/\/(?:www\.)?ebay\.com\//.test(item.url || '') ? url(item.url) : null }));
  const filtered = filterSales(usable);
  const exceptional = exceptionalIssue(issue);
  return { source: 'SoldComps / eBay', query: compQuery(type, issue, grade), grade, sampled: items.length,
    rejected: items.length - usable.length, kept: filtered.kept, excluded: filtered.excluded,
    mean: exceptional ? null : filtered.mean, median: exceptional ? null : filtered.median,
    filterApplied: filtered.filterApplied, exceptional,
    note: exceptional ? 'Listings cannot authenticate this exceptional issue. No automated eBay valuation is calculated; inspect provenance and certified auction results.' :
      usable.length < 3 ? 'Fewer than three matching, priced sales. No average is calculated.' : null };
}

export async function handle(request, env = {}, fetcher = fetch) {
  const path = new URL(request.url).pathname;
  if (path === '/api/status' && request.method === 'GET') return json({ gemini: Boolean(env.GEMINI_API_KEY), numista: Boolean(env.NUMISTA_API_KEY), soldComps: Boolean(env.SOLDCOMPS_API_KEY), model: env.GEMINI_MODEL || 'gemini-3.6-flash' });
  if (!path.startsWith('/api/')) return env.ASSETS?.fetch(request) || new Response('Not found', { status: 404 });
  if (request.method === 'OPTIONS') return json({ error: 'Not allowed' }, 405);
  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'Cross-origin requests are not allowed.' }, 403);
  try {
    if (path === '/api/identify' && request.method === 'POST') {
      if (!env.GEMINI_API_KEY || !env.NUMISTA_API_KEY) throw new ApiError('Gemini and Numista API keys must be configured before analyzing a coin.', 503);
      if (Number(request.headers.get('content-length')) > 9_000_000) throw new ApiError('Photos are too large. Try smaller images.', 413);
      const body = await request.json();
      if (!Array.isArray(body.images) || body.images.length < 1 || body.images.length > 2) throw new ApiError('Add one or two photos.', 400);
      const images = body.images.map(x => {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(x.mimeType) || !/^[a-z\d+/]+={0,2}$/i.test(x.data || '') || x.data.length > 4_800_000) throw new ApiError('Upload a JPG, PNG or WebP image under 3.6 MB after resizing.', 400);
        return { type: 'image', mime_type: x.mimeType, data: x.data };
      });
      const response = await fetcher(GEMINI_BASE, { method: 'POST', headers: { 'x-goog-api-key': env.GEMINI_API_KEY, 'content-type': 'application/json' },
        body: JSON.stringify({ model: env.GEMINI_MODEL || 'gemini-3.6-flash', input: [{ type: 'text', text: PROMPT }, ...images],
          response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMA }, generation_config: { thinking_level: 'low' }, store: false }), signal: AbortSignal.timeout(45000) });
      const gemini = await upstream(response, 'Gemini');
      const raw = gemini.output_text || gemini.steps?.filter(s => s.type === 'model_output').flatMap(s => s.content || []).filter(p => p.type === 'text').map(p => p.text).join('') || gemini.outputs?.filter(o => o.type === 'text').map(o => o.text).join('') || '';
      let analysis;
      try { analysis = normalizeAnalysis(JSON.parse(raw)); } catch { throw new ApiError('Gemini could not produce a usable coin analysis. Try clearer photos.'); }
      const query = (analysis.series || analysis.denomination).slice(0, 160);
      let candidates = analysis.isCoin && query ? await search(query, analysis.year, env.NUMISTA_API_KEY, fetcher) : [];
      if (!candidates.length && analysis.isCoin && analysis.denomination && analysis.denomination !== query) candidates = await search(analysis.denomination, analysis.year, env.NUMISTA_API_KEY, fetcher);
      if (!candidates.length && analysis.isCoin && query && analysis.year) candidates = await search(query, '', env.NUMISTA_API_KEY, fetcher);
      if (analysis.country) candidates.sort((a, b) => Number(b.issuer.toLowerCase() === analysis.country.toLowerCase()) - Number(a.issuer.toLowerCase() === analysis.country.toLowerCase()));
      return json({ analysis, candidates, query });
    }
    if (path === '/api/search' && request.method === 'GET') {
      if (!env.NUMISTA_API_KEY) throw new ApiError('Numista API key is not configured.', 503);
      const params = new URL(request.url).searchParams;
      const q = clean(params.get('q'), 160), year = clean(params.get('year'), 4);
      if (q.length < 2 || (year && !/^\d{3,4}$/.test(year))) throw new ApiError('Enter a coin name or denomination, and a valid year if known.', 400);
      return json({ query: q, candidates: await search(q, year, env.NUMISTA_API_KEY, fetcher) });
    }
    if (path === '/api/type' && request.method === 'GET') {
      if (!env.NUMISTA_API_KEY) throw new ApiError('Numista API key is not configured.', 503);
      const typeId = id(new URL(request.url).searchParams.get('id'));
      if (!typeId) throw new ApiError('Choose a catalog type.', 400);
      const [type, issues] = await Promise.all([numista(`/types/${typeId}?lang=en`, env.NUMISTA_API_KEY, fetcher), numista(`/types/${typeId}/issues?lang=en`, env.NUMISTA_API_KEY, fetcher)]);
      const normalized = normalizeType(type);
      return json({ type: normalized, issues: (Array.isArray(issues) ? issues : []).filter(x => id(x.id)).map(normalizeIssue), melt: await meltBaseline(normalized, fetcher) });
    }
    if (path === '/api/prices' && request.method === 'GET') {
      if (!env.NUMISTA_API_KEY) throw new ApiError('Numista API key is not configured.', 503);
      const params = new URL(request.url).searchParams, typeId = id(params.get('type')), issueId = id(params.get('issue'));
      if (!typeId || !issueId) throw new ApiError('Choose an exact year and mint issue before comparing prices.', 400);
      const issueRows = await numista(`/types/${typeId}/issues?lang=en`, env.NUMISTA_API_KEY, fetcher);
      const issue = (Array.isArray(issueRows) ? issueRows : []).find(x => x.id === issueId);
      if (!issue) throw new ApiError('That issue does not belong to the selected catalog type.', 400);
      const warning = issueWarning(issue);
      const prices = warning ? { currency: 'USD', grades: GRADES.map(grade => ({ grade, estimate: null })) } :
        normalizePrices(await numista(`/types/${typeId}/issues/${issueId}/prices?currency=USD`, env.NUMISTA_API_KEY, fetcher));
      let sales = null, salesError = null;
      try {
        sales = normalizeSales(await numista(`/types/${typeId}/sales_records?issue_id=${issueId}&currency=USD&count=100`, env.NUMISTA_API_KEY, fetcher), issueId);
      } catch (error) { salesError = error instanceof ApiError ? error.message : 'Sales records could not be loaded.'; }
      return json({ prices, sales, salesError, warning, retrievedAt: new Date().toISOString() });
    }
    if (path === '/api/comps' && request.method === 'GET') {
      if (!env.NUMISTA_API_KEY || !env.SOLDCOMPS_API_KEY) throw new ApiError('SoldComps is not connected yet. Add its API key as a Site secret to search eBay sales.', 503);
      const params = new URL(request.url).searchParams, typeId = id(params.get('type')), issueId = id(params.get('issue'));
      const grade = clean(params.get('grade'), 10).toUpperCase().replace(/\s/g, '');
      if (!typeId || !issueId || !COIN_GRADE.test(grade)) throw new ApiError('Choose a catalog issue and a precise coin grade such as MS63 or XF40.', 400);
      const [type, issues] = await Promise.all([
        numista(`/types/${typeId}?lang=en`, env.NUMISTA_API_KEY, fetcher),
        numista(`/types/${typeId}/issues?lang=en`, env.NUMISTA_API_KEY, fetcher),
      ]);
      const issue = (Array.isArray(issues) ? issues : []).find(x => x.id === issueId);
      if (!issue) throw new ApiError('That issue does not belong to the selected catalog type.', 400);
      const query = compQuery(type, issue, grade);
      const searchParams = new URLSearchParams({ keyword: query, ebaySite: 'ebay.com', page: '1', count: '40', sortOrder: 'endedRecently', sold: 'true', exactMatch: 'true', includeCompleteListing: 'true' });
      const response = await fetcher(`https://api.sold-comps.com/v1/scrape?${searchParams}`, {
        headers: { authorization: `Bearer ${env.SOLDCOMPS_API_KEY}`, accept: 'application/json' }, signal: AbortSignal.timeout(25000),
      });
      return json({ ...compareSoldComps(await upstream(response, 'SoldComps'), type, issue, grade), retrievedAt: new Date().toISOString() });
    }
    return json({ error: 'Unknown API route.' }, 404);
  } catch (error) {
    if (!(error instanceof ApiError)) console.error('Coinfield request failed:', error);
    const timeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
    return json({ error: error instanceof ApiError ? error.message : timeout ? 'The analysis timed out. Try one smaller photo or try again.' : 'The request could not be completed. Try again.' }, error instanceof ApiError ? error.status : timeout ? 504 : 502);
  }
}

export default { fetch(request, env) { return handle(request, env); } };
