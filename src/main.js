import './style.css';
import './live.css';

const grades = { g: 'Good', vg: 'Very Good', f: 'Fine', vf: 'Very Fine', xf: 'Extremely Fine', au: 'About Uncirculated', unc: 'Uncirculated' };
const state = { photos: [null, null], photoUrls: [null, null], analysis: null, candidates: [], query: '', type: null, issues: [], issueId: null, values: null, melt: null, priceError: null, busy: false, showSales: false, soldCompsReady: false, comps: null, compsError: null, compsGrade: '', compsBusy: false };
const $ = selector => document.querySelector(selector);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = value => Number.isFinite(value) ? new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value) : '—';
const integer = value => Number.isInteger(value) ? new Intl.NumberFormat('en-US').format(value) : 'Not listed';
const safeLink = raw => { try { const u = new URL(raw); return u.protocol === 'https:' ? u.href : ''; } catch { return ''; } };

$('#app').innerHTML = `
  <header class="topbar"><div class="wrap top-inner"><a class="brand" href="#top"><span class="brand-mark">◉</span> coinfield<span class="brand-period">.</span></a><nav><a href="#identify">Identify</a><a href="#method">Sources & method</a></nav><span class="private-pill"><span class="private-dot"></span> Private site</span></div></header>
  <main id="top">
    <section class="workspace-section" id="identify"><div class="wrap">
      <div class="workspace-heading"><div><div class="section-kicker">COIN IDENTIFICATION</div><h1>Look closer at your coin.</h1><p>Upload the front, and add the back if you have it. Review the visual match against Numista before comparing values for the exact year and mint.</p></div><div class="workflow-steps"><span>01 &nbsp; Photos</span><span>02 &nbsp; Confirm type</span><span>03 &nbsp; Compare grades</span></div></div>
      <div class="work-grid"><div class="upload-panel"><div class="upload-header"><strong>Coin photos</strong><span>JPG, PNG, WebP · 12 MB each</span></div><div class="drop-grid">
        <label class="drop-zone" id="drop0" for="file0"><input id="file0" type="file" accept="image/*" hidden><div class="upload-empty"><span class="upload-glyph">↥</span><strong>Front / obverse</strong><span>Choose or drop a photo</span></div><img alt="Front of selected coin" class="preview" hidden><span class="replace">Replace photo</span></label>
        <label class="drop-zone" id="drop1" for="file1"><input id="file1" type="file" accept="image/*" hidden><div class="upload-empty"><span class="upload-glyph">↥</span><strong>Back / reverse</strong><span>Optional, but useful</span></div><img alt="Back of selected coin" class="preview" hidden><span class="replace">Replace photo</span></label></div>
        <div class="upload-footer"><p>Photos are sent to Google Gemini for analysis. This site does not keep them; Gemini requests opt out of interaction storage.</p><button class="primary-button" id="analyze" disabled>Analyze photos <span>↗</span></button></div><div id="upload-status" class="status" role="status" aria-live="polite"></div>
      </div><aside class="manual-panel"><div class="card-eyebrow">KNOW WHAT TO SEARCH?</div><h2>Search the catalog</h2><p>Find a type directly if the image suggestion is uncertain. Add the year to narrow results.</p><form id="search-form"><label for="search-term">Coin name or denomination</label><input id="search-term" required minlength="2" maxlength="160" placeholder="e.g. Lincoln Wheat cent"><label for="search-year">Year (optional)</label><input id="search-year" inputmode="numeric" maxlength="4" pattern="[0-9]{3,4}" placeholder="e.g. 1943"><button type="submit">Search Numista ↗</button></form><p class="catalog-note">Catalog facts, issue counts and grade estimates are retrieved from Numista when you select a result.</p></aside></div>
    </div></section>
    <section id="results" class="results-section wrap" hidden aria-live="polite"></section>
    <section id="method" class="method-section"><div class="wrap method-grid"><div><div class="section-kicker">SOURCES & METHOD</div><h2>What the numbers mean.</h2></div><div class="method-copy"><p>Gemini examines design, visible color, lettering, year and mintmark. It cannot establish metal, grade or authenticity from a photo. Confirm the Numista type and exact issue before using any value.</p><p>Numista supplies composition, dimensions, mintage, references and grade estimates. For exceptional off-metal or very low-mintage issues, the app suppresses potentially inherited type-level estimates. A Numista auction record is shown as an individual historical sale even when there are too few for an average.</p><p>With a SoldComps key connected, request recent eBay sold listings for a selected issue and exact grade. We reject obvious replicas, lots, mismatched years or grades, non-USD prices and Best Offer asking prices. Groups of five or more use a 1.5× IQR outlier filter; three comparable sales are needed for a mean and median. Seller labels and eBay condition are not proof of authenticity. Exceptional issues never get an automated eBay valuation.</p><p>Silver or gold melt baselines use Gold API spot data when fineness is unambiguous; metal value is separate from market value.</p><a href="https://en.numista.com/api/" target="_blank" rel="noopener noreferrer">Numista API ↗</a> · <a href="https://sold-comps.com/docs" target="_blank" rel="noopener noreferrer">SoldComps API ↗</a></div></div></section>
  </main><footer><div class="wrap footer-inner"><span class="brand footer-brand">◉ coinfield.</span><span>Catalog guidance, not authentication or a professional appraisal.</span><a href="#top">Back to top ↑</a></div></footer>`;

const status = (message, kind = '') => { $('#upload-status').textContent = message; $('#upload-status').className = `status ${kind}`; };
function busy(value, label = 'Working…') { state.busy = value; $('#analyze').disabled = value || !state.photos.some(Boolean) || !state.ready; $('#analyze').innerHTML = value ? `${label} <span class="spinner"></span>` : 'Analyze photos <span>↗</span>'; $('#search-form button').disabled = value || !state.numista; }

async function api(path, init) {
  const response = await fetch(path, { ...init, cache: 'no-store' });
  let body; try { body = await response.json(); } catch { throw new Error('The site could not read the server response.'); }
  if (!response.ok) throw new Error(body.error || 'The request could not be completed.');
  return body;
}

async function checkStatus() {
  try {
    const data = await api('/api/status');
    state.ready = data.gemini && data.numista; state.numista = data.numista; state.soldCompsReady = data.soldComps;
    $('#search-form button').disabled = !data.numista;
    if (!state.ready) {
      const missing = [!data.gemini && 'Gemini', !data.numista && 'Numista'].filter(Boolean).join(' and ');
      status(`Live analysis is waiting for the ${missing} API ${missing.includes(' and ') ? 'keys' : 'key'} to be configured.`, 'error');
    } else status('Ready for your photos. Clear, straight-on images work best.');
    busy(false);
  } catch { status('The analysis service is unavailable. Try again later.', 'error'); }
}
checkStatus();

for (let i = 0; i < 2; i++) {
  const zone = $(`#drop${i}`), input = zone.querySelector('input');
  input.addEventListener('change', () => setPhoto(i, input.files[0]));
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragging'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragging'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('dragging'); setPhoto(i, e.dataTransfer.files[0]); });
}
function setPhoto(index, file) {
  if (!file) return;
  if (!file.type.startsWith('image/')) return status('Choose an image file.', 'error');
  if (file.size > 12 * 1024 * 1024) return status('That photo is over 12 MB. Choose a smaller file.', 'error');
  if (state.photoUrls[index]) URL.revokeObjectURL(state.photoUrls[index]);
  state.photos[index] = file; state.photoUrls[index] = URL.createObjectURL(file);
  const zone = $(`#drop${index}`); zone.classList.add('has-image');
  zone.querySelector('.preview').src = state.photoUrls[index]; zone.querySelector('.preview').hidden = false;
  busy(false); if (state.ready) status('Ready to analyze.');
}

async function imagePayload(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas'); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d'); context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height); context.drawImage(bitmap, 0, 0, canvas.width, canvas.height); bitmap.close();
  return { mimeType: 'image/jpeg', data: canvas.toDataURL('image/jpeg', .82).split(',')[1] };
}

$('#analyze').addEventListener('click', async () => {
  if (state.busy || !state.ready) return;
  busy(true, 'Looking at photos'); status('Analyzing the images and searching Numista…');
  try {
    const images = await Promise.all(state.photos.filter(Boolean).map(imagePayload));
    const data = await api('/api/identify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ images }) });
    Object.assign(state, { analysis: data.analysis, candidates: data.candidates, query: data.query, type: null, issues: [], issueId: null, values: null, melt: null, priceError: null, comps: null, compsError: null });
    $('#search-term').value = data.query || ''; $('#search-year').value = data.analysis.year || '';
    renderResults(); status('Photo analysis complete. Review the catalog matches.', 'success');
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { status(error.message || 'The photos could not be analyzed.', 'error'); }
  finally { busy(false); }
});

$('#search-form').addEventListener('submit', async e => {
  e.preventDefault(); if (state.busy || !state.numista) return;
  busy(true, 'Searching'); status('Searching the Numista catalog…');
  try {
    const q = $('#search-term').value.trim(), year = $('#search-year').value.trim();
    const data = await api(`/api/search?q=${encodeURIComponent(q)}&year=${encodeURIComponent(year)}`);
    Object.assign(state, { analysis: null, candidates: data.candidates, query: data.query, type: null, issues: [], issueId: null, values: null, melt: null, priceError: null, comps: null, compsError: null });
    renderResults(); status(`${data.candidates.length} catalog ${data.candidates.length === 1 ? 'result' : 'results'} found.`, 'success');
    $('#results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { status(error.message, 'error'); }
  finally { busy(false); }
});

function candidateHTML(c) {
  const range = c.minYear ? `${c.minYear}${c.maxYear && c.maxYear !== c.minYear ? `–${c.maxYear}` : ''}` : 'Date not listed';
  return `<button class="candidate ${state.type?.id === c.id ? 'selected' : ''}" data-type="${c.id}"><span><strong>${esc(c.title)}</strong><small>${esc(c.issuer || 'Issuer not listed')} · ${esc(range)}</small></span><b>N# ${c.id}</b></button>`;
}
function analysisHTML() {
  if (!state.analysis) return '';
  const a = state.analysis;
  return `<div class="analysis-card"><div class="card-eyebrow">GEMINI PHOTO SUGGESTION <span class="confidence">${esc(a.confidence)} confidence</span></div><h3>${a.isCoin ? esc([a.year, a.mintMark, a.series || a.denomination].filter(Boolean).join(' · ') || 'Uncertain coin') : 'A coin could not be confirmed'}</h3><p>${esc([a.country, a.denomination].filter(Boolean).join(' · ') || 'Country and denomination unclear')}</p>${a.clues.length ? `<ul>${a.clues.map(clue => `<li>${esc(clue)}</li>`).join('')}</ul>` : ''}${a.uncertainty ? `<p class="uncertainty">Check: ${esc(a.uncertainty)}</p>` : ''}</div>`;
}
function imageHTML(face, label) {
  if (!face?.image) return '';
  const source = face.copyright ? `Image: ${esc(face.copyright)}` : 'Image via Numista';
  return `<figure><img src="${esc(face.image)}" alt="Numista catalog ${label} image" loading="lazy"><figcaption>${esc(label)} · ${face.copyrightUrl ? `<a href="${esc(safeLink(face.copyrightUrl))}" target="_blank" rel="noopener noreferrer">${source}</a>` : source}</figcaption></figure>`;
}
function refsHTML(refs) { return refs.length ? refs.map(r => `${esc(r.code)} ${esc(r.number)}`).join(' · ') : 'No additional references listed'; }
function typeHTML() {
  if (!state.type) return `<div class="empty-details"><h3>Choose a catalog match</h3><p>Compare the title and date with your coin. Its metal, dimensions, mintage and prices will appear here.</p></div>`;
  const t = state.type;
  const year = state.analysis?.year || $('#search-year').value.trim();
  const byYear = year ? state.issues.filter(i => String(i.gregorianYear || i.year) === year) : [];
  const visibleIssues = byYear.length ? byYear : state.issues;
  return `<div class="facts-card"><div class="card-eyebrow">NUMISTA CATALOG · N# ${t.id}</div><div class="facts-title"><h3>${esc(t.title)}</h3><span>${esc(t.issuer || 'Issuer unknown')}</span></div><div class="coin-images">${imageHTML(t.obverse, 'Front')}${imageHTML(t.reverse, 'Back')}</div>
    <div class="facts-grid"><div><span>COMPOSITION</span><strong>${esc(t.composition || 'Not listed')}</strong></div><div><span>WEIGHT</span><strong>${t.weight ? `${t.weight} g` : 'Not listed'}</strong></div><div><span>DIAMETER / SIZE</span><strong>${t.diameter ? `${t.diameter} mm` : 'Not listed'}</strong></div><div><span>DENOMINATION</span><strong>${esc(t.denomination || 'Not listed')}</strong></div><div><span>CATALOG REFERENCES</span><strong>${refsHTML(t.references)}</strong></div><div><span>ISSUE YEARS</span><strong>${t.period.filter(Boolean).join('–') || 'Not listed'}</strong></div></div>${state.melt ? `<div class="melt-note"><strong>Indicative metal melt baseline: ${money(state.melt.value)}</strong><span>${state.melt.pureGrams.toFixed(3)} g pure ${esc(state.melt.metal)} × ${money(state.melt.spotPerTroyOunce)} / troy oz, using Numista composition and weight. Spot from <a href="${esc(safeLink(state.melt.sourceUrl))}" target="_blank" rel="noopener noreferrer">Gold API</a> at ${esc(new Date(state.melt.updatedAt).toLocaleString())}. This is metal content only, before refining costs and not a coin sale price.</span></div>` : ''}<a class="mint-link" href="${esc(safeLink(t.url))}" target="_blank" rel="noopener noreferrer">Open N# ${t.id} at Numista ↗</a></div>
    <div class="values-card"><div class="card-eyebrow">SELECT THE EXACT ISSUE</div><h3>Year, mint & variety</h3><p>Prices and mintage are tied to a specific Numista issue. A missing mintmark is distinct from an unknown one.</p>
      <label for="issue-choice">Catalog issue${byYear.length ? ` · ${esc(year)}` : ''}</label><select id="issue-choice"><option value="">Choose year and mint…</option>${visibleIssues.map(i => `<option value="${i.id}" ${i.id === state.issueId ? 'selected' : ''}>${esc(issueLabel(i))}</option>`).join('')}</select>
      ${state.issueId ? selectedIssueHTML() : '<div class="inline-alert">Choose the exact issue to load live grade estimates and sold records.</div>'}</div>${state.issueId ? valuesHTML() : ''}`;
}
function issueLabel(issue) { return `${issue.year || issue.gregorianYear || 'Undated'} · ${issue.mintMark ? `mint ${issue.mintMark}` : 'no listed mintmark'}${issue.note ? ` · ${issue.note}` : ''} · issue ${issue.id}`; }
function selectedIssueHTML() {
  const i = state.issues.find(x => x.id === state.issueId);
  return `<div class="issue-facts"><div><span>NUMISTA REPORTED COUNT</span><strong>${integer(i.mintage)}</strong></div><div><span>ISSUE REFERENCES</span><strong>${refsHTML(i.references)}</strong></div></div>${i.note ? `<p class="issue-note">Numista note: ${esc(i.note)}</p>` : ''}${i.exceptional ? '<div class="rare-alert"><strong>Exceptional issue: verify before valuing.</strong><p>The Numista grade table may describe an ordinary coin, even when this issue is exceptionally scarce. A photo cannot prove its metal or authenticity. Examine the exact catalog note and seek professional authentication.</p></div>' : ''}`;
}
function valuesHTML() {
  if (!state.values) return `<div class="values-card"><p>${esc(state.priceError || 'Loading Numista prices…')}</p></div>`;
  const { prices, sales, salesError, warning, retrievedAt } = state.values;
  const max = Math.max(...prices.grades.map(x => x.estimate || 0), 1);
  const observed = sales?.grades.flatMap(g => [...g.kept, ...g.excluded].map(r => ({ ...r, grade: g.grade }))) || [];
  const notable = warning && observed.length ? observed.reduce((best, r) => r.amount > best.amount ? r : best) : null;
  return `<div class="values-card"><div class="values-heading"><div><div class="card-eyebrow">LIVE CONDITION COMPARISON</div><h3>${warning ? 'Catalog estimate withheld' : 'Estimated value by grade'}</h3></div><span class="data-tag">Numista · ${esc(prices.currency)}</span></div><p class="values-intro">${warning ? esc(warning) : `Numista's issue and grade estimates. No condition multiplier is applied.`} Retrieved ${esc(new Date(retrievedAt).toLocaleString())}.</p>
    ${notable ? `<div class="historic-sale"><span>INDIVIDUAL HISTORICAL SALE · NUMISTA</span><strong>${money(notable.amount)}</strong><p>${esc(grades[notable.grade])} · ${esc(notable.house || 'Auction')} · ${esc(notable.date)}${notable.premiumIncluded ? ' · buyer premium included' : ''}. One sale does not establish an average or the value of an unauthenticated coin.</p>${notable.link ? `<a href="${esc(safeLink(notable.link))}" target="_blank" rel="noopener noreferrer">Inspect auction record ↗</a>` : ''}</div>` : ''}
    <div class="chart" role="table" aria-label="Numista grade estimates and filtered sold-record averages"><div class="chart-column-head" role="row"><span>GRADE</span><span>ESTIMATE</span><span>SOLD AVERAGE</span></div>${prices.grades.map(p => { const s = sales?.grades.find(x => x.grade === p.grade); return `<div class="chart-row" role="row"><div class="chart-label"><strong>${esc(grades[p.grade])}</strong><span>${p.grade.toUpperCase()}</span></div><div class="estimate"><div class="track"><div class="bar" style="width:${p.estimate ? Math.max(2, p.estimate / max * 100) : 0}%"></div></div><strong>${money(p.estimate)}</strong></div><div class="sold-value"><strong>${money(s?.mean)}</strong><span>${s?.mean ? `Median ${money(s.median)} · ${s.kept.length}/${s.kept.length + s.excluded.length} sales` : 'insufficient data'}</span></div></div>`; }).join('')}</div>
    <p class="chart-note">Sold medians use exact issue and grade records with at least five observations. The 1.5× IQR rule excludes high and low outliers; at least three retained sales are required.</p>
    ${sales ? `<button class="outline-button" id="show-sales">${state.showSales ? 'Hide' : 'Inspect'} sold records (${sales.grades.reduce((n, g) => n + g.kept.length + g.excluded.length, 0)}) ↗</button><div id="sales-list" ${state.showSales ? '' : 'hidden'}>${salesHTML(sales)}</div><p class="value-disclaimer">${sales.sampled} of ${sales.totalAvailable} available sales returned on this page; exact-issue, graded, USD-comparable records shown. Auction results may include different premiums and certification levels.</p>` : `<p class="value-disclaimer">${esc(salesError || 'No sold records available for this issue.')}</p>`}
    <p class="value-disclaimer">A photo cannot establish grade, authenticity, variety or damage. These are estimates and past sales, not a formal appraisal.</p></div>${compsHTML()}`;
}
function compsHTML() {
  const c = state.comps;
  return `<div class="values-card comps-card"><div class="card-eyebrow">EBAY COMPLETED SALES · SOLDCOMPS</div><h3>Search comparable sales</h3><p>Enter the exact grade shown on a holder or otherwise documented. eBay's “Used” condition is not a coin grade; titles and certifications need review. This search is only run when you request it.</p>
    <form id="comps-form"><label for="comps-grade">Exact grade</label><div class="comps-controls"><input id="comps-grade" maxlength="8" pattern="(MS|PR|PF|AU|XF|EF|VF|VG|F|G)[0-9]{1,2}(BN|RB|RD)?" placeholder="e.g. MS63" value="${esc(state.compsGrade)}" ${state.soldCompsReady ? '' : 'disabled'}><button type="submit" class="outline-button" ${state.compsBusy || !state.soldCompsReady ? 'disabled' : ''}>${state.compsBusy ? 'Searching…' : 'Search sold listings ↗'}</button></div></form>
    ${!state.soldCompsReady ? '<p class="inline-alert">SoldComps is not connected yet. Numista catalog facts and auction records remain available.</p>' : ''}
    ${state.compsError ? `<p class="inline-alert">${esc(state.compsError)}</p>` : ''}
    ${c ? `<div class="comp-results"><p><strong>${esc(c.query)}</strong> · ${c.sampled} results returned · ${c.rejected} rejected for mismatch, unverifiable Best Offer price, or missing data · ${c.excluded.length} statistical outliers.</p>${c.mean !== null ? `<div class="comp-summary"><strong>${money(c.mean)} average</strong><span>Median ${money(c.median)} · ${c.kept.length} comparable sold prices, before shipping</span></div>` : `<p class="inline-alert">${esc(c.note || 'Too few comparable sales for an average.')}</p>`}<div class="comp-list">${[...c.kept.map(x => ({ ...x, outlier: false })), ...c.excluded.map(x => ({ ...x, outlier: true }))].map(x => `<div class="comp-row"><div>${x.link ? `<a href="${esc(safeLink(x.link))}" target="_blank" rel="noopener noreferrer">${esc(x.title)}</a>` : esc(x.title)}<small>${esc(x.date)} · eBay condition: ${esc(x.condition || 'not listed')}${x.outlier ? ' · outlier excluded' : ''}</small></div><strong>${money(x.amount)}${Number.isFinite(x.shipping) ? `<small>+ ${money(x.shipping)} shipping</small>` : ''}</strong></div>`).join('') || '<p>No matching sales on this search page. Try a different precise grade or inspect auction records.</p>'}</div><p class="value-disclaimer">First page of up to 40 recent search results; title matches are provisional. A seller’s certification claim does not authenticate a rare coin.</p></div>` : ''}</div>`;
}
function salesHTML(sales) {
  const rows = sales.grades.flatMap(g => [...g.kept.map(r => ({ ...r, excluded: false })), ...g.excluded.map(r => ({ ...r, excluded: true }))]);
  if (!rows.length) return '<p class="no-sales">Numista returned no exact-issue sold records with a comparable grade and USD price.</p>';
  return `<div class="observations"><div class="obs-head"><span>GRADE</span><span>SALE</span><span>PRICE</span><span>FILTER</span></div>${rows.map(r => `<div class="obs-row ${r.excluded ? 'excluded' : ''}"><span>${esc(grades[r.grade])}</span><span>${r.link ? `<a href="${esc(safeLink(r.link))}" target="_blank" rel="noopener noreferrer">${esc(r.house || 'Auction')} · ${esc(r.date)}</a>` : `${esc(r.house || 'Auction')} · ${esc(r.date)}`}</span><strong>${money(r.amount)}</strong><span>${r.excluded ? 'Excluded' : 'Kept'}</span></div>`).join('')}</div>`;
}
function renderResults() {
  const el = $('#results'); el.hidden = false;
  const year = state.analysis?.year || $('#search-year').value.trim();
  const is1943Cent = year === '1943' && (state.analysis?.country === 'United States' || state.candidates.some(c => c.issuer === 'United States')) && /lincoln|wheat|cent|penny/i.test([state.analysis?.series, state.query].join(' '));
  el.innerHTML = `<div class="result-head"><div class="section-kicker">RESULTS</div><h2>Review the match.</h2><p>These are catalog candidates, not a guaranteed identification. Choose the matching design and exact issue.</p></div>${analysisHTML()}${is1943Cent ? `<div class="rare-alert"><strong>1943 cent: metal changes the catalog issue.</strong><p>Ordinary 1943 cents are zinc-coated steel. Rare bronze strikes exist, but a copper-colored photo may also show plating or an altered date. A genuine bronze cent is nonmagnetic and weighs about 3.11 g; steel is about 2.7 g. These checks do not replace professional authentication. <a href="https://www.pcgs.com/coinfacts/coin/82709" target="_blank" rel="noopener noreferrer">PCGS diagnostics ↗</a></p><div class="variant-actions"><button data-type="3173">Inspect steel N#3173</button><button data-type="908">Inspect bronze N#908</button></div></div>` : ''}<div class="result-grid"><div class="match-card"><div class="card-eyebrow">NUMISTA SEARCH RESULTS</div><h3>${esc(state.query || 'Catalog matches')}</h3><p class="match-sub">${state.candidates.length} matches · Select one to inspect it.</p><div class="candidates">${state.candidates.length ? state.candidates.map(candidateHTML).join('') : '<p>No catalog matches. Try a broader search above or clearer photos.</p>'}</div></div><div class="details-side">${typeHTML()}</div></div>`;
  el.querySelectorAll('[data-type]').forEach(button => button.addEventListener('click', () => loadType(Number(button.dataset.type))));
  el.querySelector('#issue-choice')?.addEventListener('change', event => { state.issueId = Number(event.target.value) || null; state.values = null; state.priceError = null; state.showSales = false; state.comps = null; state.compsError = null; renderResults(); if (state.issueId) loadPrices(); });
  el.querySelector('#show-sales')?.addEventListener('click', () => { state.showSales = !state.showSales; renderResults(); });
  el.querySelector('#comps-form')?.addEventListener('submit', event => { event.preventDefault(); loadComps(); });
}
async function loadType(typeId) {
  if (state.busy) return;
  busy(true, 'Loading details'); status(`Loading N# ${typeId}…`);
  try {
    const data = await api(`/api/type?id=${typeId}`);
    state.type = data.type; state.issues = data.issues; state.melt = data.melt; state.values = null; state.priceError = null; state.showSales = false; state.comps = null; state.compsError = null;
    state.issueId = null;
    renderResults(); status(`N# ${typeId} loaded. Choose the exact year, mint and variety.`, 'success');
  } catch (error) { status(error.message, 'error'); }
  finally { busy(false); }
}
async function loadComps() {
  if (state.compsBusy || !state.soldCompsReady || !state.type || !state.issueId) return;
  const grade = $('#comps-grade').value.trim().toUpperCase().replace(/\s/g, '');
  if (!/^(MS|PR|PF|AU|XF|EF|VF|VG|F|G)\d{1,2}(BN|RB|RD)?$/.test(grade)) { state.compsError = 'Enter a precise grade such as MS63 or XF40.'; renderResults(); return; }
  state.compsGrade = grade; state.compsBusy = true; state.comps = null; state.compsError = null; renderResults();
  const typeId = state.type.id, issueId = state.issueId;
  try {
    const data = await api(`/api/comps?type=${typeId}&issue=${issueId}&grade=${encodeURIComponent(grade)}`);
    if (state.type?.id === typeId && state.issueId === issueId) state.comps = data;
  } catch (error) { if (state.issueId === issueId) state.compsError = error.message; }
  finally { state.compsBusy = false; renderResults(); }
}
async function loadPrices() {
  const typeId = state.type?.id, issueId = state.issueId;
  if (!typeId || !issueId) return;
  try {
    const data = await api(`/api/prices?type=${typeId}&issue=${issueId}`);
    if (state.type?.id !== typeId || state.issueId !== issueId) return;
    state.values = data; renderResults(); status('Numista prices and available sold records loaded.', 'success');
  } catch (error) { if (state.issueId === issueId) { state.values = null; state.priceError = error.message; renderResults(); status(error.message, 'error'); } }
}
