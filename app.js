/* The frontend. All seven views, and the only thing that draws them: the
 * Streamlit app this was ported from was retired on 21 December 2026.
 *
 * It computes nothing. Every number on screen was decided by
 * preprocess.py; this picks a finished spec by name, draws it, and puts
 * the words from text/app.toml around it, shipped as text.json by
 * build_site.py, so FR-BE-11 holds here too.
 *
 * Three things have to stay in step with preprocess.py, and say so where
 * they are: specKey() builds the name it files a spec under, the suffixes
 * below are its suffixes, and keptLayers() picks among the layers it draws.
 */
'use strict';

/* ---- what preprocess.py filed things under ------------------------------ */
const PUB_RECENT = '_pub23';      // FR-UI-14's narrower reading
const PERCENT = '_pct';           // FR-UI-08's share flavour
const CAPPED = '_capped';         // FR-UI-07's 90-day cap
const METRIC_SHARE = '_share';    // FR-UI-09's share flavour
const EPSS_POINTS = '_points';   // FR-UI-10's cloud, a figure of its own
const EPSS_COUNT = '_na';         // FR-UI-EPSS-03's missing-value line
const EPSS_TOTAL = 'epss_total';  // FR-UI-EPSS-04, which is not a window
const PCT_LAYER = 'pct_';         // FR-UI-07-0's named layers
const DELAY_PCTS = ['box', 'whiskers'];   // the two parts of a month's box
const SHARE_KINDS = ['additions', 'slope'];
const DELAY_KINDS = ['delay', 'delay_slope'];
const METRIC_KINDS = ['Attack Vector', 'Attack Complexity', 'Privileges Required',
                      'User Interaction', 'Scope', 'Confidentiality Impact',
                      'Integrity Impact', 'Availability Impact'];
const CPE_KINDS = ['cpe_part', 'cpe_vendor', 'cpe_product'];
const EPSS_KINDS = ['epss_m1', 'epss_p2', 'epss_p7', 'epss_p30'];
const EPSS_POINT_KINDS = EPSS_KINDS.map(k => k + EPSS_POINTS);
// FR-UI-07-0 and FR-UI-10: the charts that draw a box around a median.
const SPREAD_CHARTS = ['delay'].concat(EPSS_KINDS);
const DELAY_CAP = 90;             // must match DELAY_CAP in preprocess.py
const DETAILS_MAX_ROWS = 400;
const DETAILS_SHEET = 'Vulnerability details';
const SUMMARY = 'summary';

// The analyses. The summary is not among them: it answers "which
// catalogue" rather than "which analysis", so it sits in the first bar.
const VIEWS = ['counts', 'delay', 'metrics', 'epss', 'cpe', 'details'];
const THEMES = ['auto', 'light', 'dark'];
const THEME_KEY = 'kev-theme';
const VIEW_CHARTS = {
  counts: ['size', 'additions', 'slope'],
  delay: DELAY_KINDS,
  metrics: METRIC_KINDS,
  epss: EPSS_KINDS.concat([EPSS_TOTAL]),
  cpe: CPE_KINDS,
  details: [],      // drawn by hand: the one chart that sends a click back
  summary: [],      // its own page
};

const DETAILS_LINKS = [
  ['nvd', 'https://nvd.nist.gov/vuln/detail/{lower}'],
  ['cve_details', 'https://www.cvedetails.com/cve/{cve}/'],
  ['cve_org', 'https://www.cve.org/CVERecord?id={cve}'],
  ['euvd', 'https://euvd.enisa.europa.eu/vulnerability/{cve}'],
];

const state = {
  view: 'counts',
  dataset: null,
  recentOnly: true,     // FR-UI-14 opens on the narrower reading
  asShare: false,       // FR-UI-08 opens on absolute counts
  capped: false,        // FR-UI-07 opens with every delay included
  pcts: ['box', 'whiskers'],  // FR-UI-07-0 opens on the whole box
  metricShare: false,   // FR-UI-09 opens on counts
  epssCloud: false,     // FR-UI-10's cloud of every score, off to begin
  epssCount: false,     // FR-UI-EPSS-03 opens with no count
  month: null,          // FR-UI-17's clicked month, null until one is
  // Where to go back to when the reader leaves the summary by picking a
  // catalogue again.
  lastView: 'counts',
};

let manifest = null;
let text = null;
let coverage = null;
const cache = new Map();

/* Every draw is numbered. render() is not awaited - a click calls it and
 * returns - so a second click while the first draw is still fetching used
 * to leave two of them writing into the same page: the second emptied it,
 * the first carried on appending, and charts drawn into a node no longer
 * in the document measure zero width and come out blank or half drawn.
 * That is the "first time a view is shown" bug: nothing is cached then, so
 * every fetch is a real round trip and the window is wide open.
 *
 * An overtaken draw now stops at its next await and leaves the page to the
 * one that overtook it.
 */
let generation = 0;
const stale = mine => mine !== generation;

// Vega views outlive the elements they were drawn into unless they are
// finalized, and each one holds timers and listeners.
let plots = [];

function closePlots() {
  for (const view of plots) {
    try { view.finalize(); } catch (error) { /* already gone */ }
  }
  plots = [];
}

/* ---- the theme ----------------------------------------------------------
 * Three states, cycled by one button: follow the system, or force one of
 * the two. Forcing is remembered; following is the absence of a choice,
 * so it is remembered by forgetting.
 *
 * The charts need none of this. preprocess.py gives every spec a
 * transparent background and a palette legible on both, which is the only
 * reason a switch this small is enough.
 */
function readTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'auto';
  } catch (error) {
    return 'auto';      // private window, or storage blocked
  }
}

function applyTheme(choice) {
  if (choice === 'auto') {
    delete document.documentElement.dataset.theme;
  } else {
    document.documentElement.dataset.theme = choice;
  }
  try {
    if (choice === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch (error) { /* nothing to remember it with; this visit still works */ }
}

function drawTheme() {
  const host = document.getElementById('bar-theme');
  host.replaceChildren();
  const now = readTheme();
  // Named one by one rather than built from the key, so apptext.py can
  // see that each of the three is read.
  const named = { auto: say('app', 'theme_auto'),
                  light: say('app', 'theme_light'),
                  dark: say('app', 'theme_dark') };
  const button = document.createElement('button');
  button.textContent = named[now];
  // No printed heading beside it: the first bar needs its width for the
  // catalogues, and a utility control at the end of a bar is understood
  // from its own label. The heading lives in the accessible name instead,
  // so a screen reader still hears what the button is for.
  const heading = say('app', 'theme_header');
  button.title = heading;
  button.setAttribute('aria-label', `${heading}: ${named[now]}`);
  button.addEventListener('click', () => {
    applyTheme(THEMES[(THEMES.indexOf(now) + 1) % THEMES.length]);
    drawTheme();
  });
  host.appendChild(button);
}

/* ---- saying what went wrong, and carrying on ---------------------------- */
function complain(message) {
  // FR-UI-12. Never throw out of a draw: say what is missing where the
  // reader will see it and leave the rest of the page standing.
  const box = document.getElementById('troubles');
  box.hidden = false;
  const line = document.createElement('div');
  line.className = 'trouble';
  line.innerHTML = markdown(message);
  box.appendChild(line);
}

function clearTroubles() {
  const box = document.getElementById('troubles');
  box.replaceChildren();
  box.hidden = true;
}

async function fetchJSON(path) {
  // encodeURI and not encodeURIComponent: a spec key can hold a space
  // ("Attack Vector_share") but the slashes between folders must survive.
  if (!cache.has(path)) {
    cache.set(path, (async () => {
      const response = await fetch(encodeURI(path), { cache: 'no-cache' });
      if (!response.ok) throw new Error(`${path} - ${response.status}`);
      return response.json();
    })());
  }
  return cache.get(path);
}

async function load(path) {
  try {
    return await fetchJSON(path);
  } catch (error) {
    complain(`${path} could not be read (${error.message})`);
    return [];
  }
}

/* ---- the words ---------------------------------------------------------- */
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function markdown(value) {
  // The handful of marks text/app.toml actually uses. Escaped first, so
  // nothing in the data can put a tag on the page.
  return escapeHTML(value)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
}

function fill(template, values) {
  // Python's {name} and {name:,}, which is all the file uses. A field with
  // no value is left as written rather than printed as "undefined", so a
  // missing one is visible instead of quietly wrong.
  return String(template).replace(/\{(\w+)(:,)?\}/g, (whole, name, comma) => {
    if (!(name in values) || values[name] === null || values[name] === undefined) {
      return whole;
    }
    return comma ? Number(values[name]).toLocaleString('en-US') : String(values[name]);
  });
}

function say(section, key) {
  const value = text && text[section] && text[section][key];
  if (value === undefined) {
    complain(`text.json has no \`${section}.${key}\``);
    return '';
  }
  return value;
}

function asDay(month, end) {
  // A month as the dd/mm/YYYY day FR-UI-04 asks the interval to be
  // written in.
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) return String(month || '');
  const day = end ? new Date(Date.UTC(+match[1], +match[2], 0)).getUTCDate() : 1;
  return `${String(day).padStart(2, '0')}/${match[2]}/${match[1]}`;
}

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
                     'August', 'September', 'October', 'November', 'December'];

function monthInWords(key) {
  // 2026-10 as October 2026.
  const match = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!match) return String(key || '');
  return `${MONTH_NAMES[+match[2] - 1]} ${match[1]}`;
}

/* ---- which spec ---------------------------------------------------------
 * The name preprocess.py files each spec under, rebuilt from the option
 * state. It has to stay in step with that script.
 */
function pub(key) {
  return key + (state.recentOnly ? PUB_RECENT : '');
}

function specKey(which) {
  if (DELAY_KINDS.includes(which) && state.capped) return pub(which + CAPPED);
  if (SHARE_KINDS.includes(which) && state.asShare) return pub(which + PERCENT);
  if (METRIC_KINDS.includes(which) && state.metricShare) return pub(which + METRIC_SHARE);
  if (which === EPSS_TOTAL) return pub(which + (state.epssCount ? EPSS_COUNT : ''));
  // No missing-value flavour for the cloud: the chart above it carries it.
  if (EPSS_POINT_KINDS.includes(which)) return pub(which);
  if (EPSS_KINDS.includes(which)) {
    return pub(which + (state.epssCount ? EPSS_COUNT : ''));
  }
  return pub(which);
}

function keptLayers(spec) {
  // FR-UI-07-0: preprocess.py draws both parts of the box and names
  // them; keep the ones switched on. Vega takes
  // the y scale from the layers that remain, so the median alone is scaled
  // to the median alone.
  if (!spec.layer) return spec;
  const wanted = new Set(state.pcts);
  let changed = false;
  const kept = [];
  for (let layer of spec.layer) {
    const name = String(layer.name || '');
    if (name.startsWith(PCT_LAYER) && !wanted.has(name.slice(PCT_LAYER.length))) {
      changed = true;
      continue;
    }
    // The EPSS charts nest their box inside one layer, so that it keeps a
    // single y scale while the missing-value line resolves its own. The
    // names are therefore one level down, and this has to follow.
    if (Array.isArray(layer.layer)) {
      const inner = keptLayers(layer);
      if (inner !== layer) changed = true;
      layer = inner;
    }
    kept.push(layer);
  }
  if (!changed) return spec;
  return Object.assign({}, spec, { layer: kept });
}

function fitted(spec) {
  // preprocess.py sets a height and leaves the width alone: the app it
  // was written for injected the width, and nothing injects it here, so
  // Vega-Lite falls back to its own 400px default and
  // the chart sits in a corner of the card. Width is presentation, not a
  // number, so the page decides it - on a copy, leaving the cached spec as
  // preprocess.py wrote it.
  return Object.assign({}, spec, {
    width: 'container',
    autosize: { type: 'fit', contains: 'padding', resize: true },
  });
}

const chartPath = (dataset, key) => `charts/${dataset}/${key}.json`;

/* ---- the controls ------------------------------------------------------- */
function buttons(host, options, append) {
  // append: the band labels are written into the host first, so emptying
  // it here would take them straight back out.
  if (!append) host.replaceChildren();
  for (const option of options) {
    const button = document.createElement('button');
    button.textContent = option.label;
    button.setAttribute('aria-pressed', String(option.on));
    if (option.apart) button.classList.add('apart');
    // A switch can be pressed again to turn it off; a choice cannot.
    button.disabled = option.on && !option.toggles;
    button.addEventListener('click', option.pick);
    host.appendChild(button);
  }
}

function labelled(host, text) {
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = text;
  host.appendChild(label);
}

function optionSets() {
  // The options of whichever view is on screen, as separate sets. Each set
  // is one question with one answer; they are never run together into a
  // single row, because "90 days" and "Every score" are not alternatives
  // to each other - FR-UI-01-2.
  if (state.view === 'counts') {
    return [{ label: say('counts', 'options_label'), options: [
      { label: say('counts', 'choice_absolute'), on: !state.asShare,
        pick: () => set({ asShare: false }) },
      { label: say('counts', 'choice_share'), on: state.asShare,
        pick: () => set({ asShare: true }) },
    ] }];
  }
  if (state.view === 'delay') {
    return [
      { label: say('delay', 'options_label'), options: [
        { label: say('delay', 'choice_all'), on: !state.capped,
          pick: () => set({ capped: false }) },
        { label: fill(say('delay', 'choice_capped'), { cap: DELAY_CAP }),
          on: state.capped, pick: () => set({ capped: true }) },
      ] },
      // FR-UI-07-0 asks for the median alone or either part of the box, so
      // this set alone is switches: pressing one already on takes that part
      // off again.
      { label: say('delay', 'pcts_label'), options: DELAY_PCTS.map(name => ({
        label: say('delay', `choice_${name}`),
        on: state.pcts.includes(name),
        toggles: true,
        pick: () => set({
          pcts: DELAY_PCTS.filter(other => (other === name
            ? !state.pcts.includes(name) : state.pcts.includes(other))),
        }),
      })) },
    ];
  }
  if (state.view === 'metrics') {
    return [{ label: say('metrics', 'options_label'), options: [
      { label: say('metrics', 'choice_count'), on: !state.metricShare,
        pick: () => set({ metricShare: false }) },
      { label: say('metrics', 'choice_share'), on: state.metricShare,
        pick: () => set({ metricShare: true }) },
    ] }];
  }
  if (state.view === 'epss') {
    return [
      // FR-UI-10. The same two switches the delay view offers, reading the
      // same state: the two pages draw the same box, and a reader who has
      // turned the whiskers on once should not have to do it again.
      { label: say('epss', 'options_label'), options: DELAY_PCTS.map(name => ({
        label: say('epss', `choice_${name}`),
        on: state.pcts.includes(name),
        toggles: true,
        pick: () => set({
          pcts: DELAY_PCTS.filter(other => (other === name
            ? !state.pcts.includes(name) : state.pcts.includes(other))),
        }),
      })) },
      // FR-UI-10's cloud: a figure of its own under each window, not a
      // third way of drawing the chart above it.
      { label: say('epss', 'cloud_label'), options: [
        { label: say('epss', 'choice_no_cloud'), on: !state.epssCloud,
          pick: () => set({ epssCloud: false }) },
        { label: say('epss', 'choice_cloud'), on: state.epssCloud,
          pick: () => set({ epssCloud: true }) },
      ] },
      // FR-UI-EPSS-03 asks for this one apart from those above: they choose
      // how the scores are drawn, this one whether what is missing from
      // them is drawn at all.
      { label: say('epss', 'count_label'), options: [
        { label: say('epss', 'choice_no_count'), on: !state.epssCount,
          pick: () => set({ epssCount: false }) },
        { label: say('epss', 'choice_count'), on: state.epssCount,
          pick: () => set({ epssCount: true }) },
      ] },
    ];
  }
  return [];
}

function drawControls() {
  // Three bands, in the order the questions depend on each other -
  // FR-UI-01-1: which catalogue, which view of it, and then how that view
  // is drawn, the publication reading included because it is an option
  // over the whole page rather than a question of its own.
  const dataset = document.getElementById('bar-dataset');
  const view = document.getElementById('bar-view');
  const option = document.getElementById('bar-option');

  // 1. What is being looked at: one of the catalogues, or the summary of
  //    all of them. Seven answers to one question, so they share a bar.
  //    No icons here - the names carry themselves, and the icons would
  //    only repeat what the second bar already shows.
  const summarising = state.view === SUMMARY;
  dataset.replaceChildren();
  labelled(dataset, say('sidebar', 'dataset_header'));
  buttons(dataset, manifest.datasets.map(row => ({
    label: row.label,
    on: !summarising && row.key === state.dataset,
    // Picking a catalogue while the summary is up returns to whichever
    // analysis was last open, rather than always to the first.
    pick: () => set({ dataset: row.key,
                      view: summarising ? state.lastView : state.view }),
  })), true);
  buttons(dataset, [{
    label: say('view', SUMMARY), on: summarising, apart: true,
    pick: () => set({ view: SUMMARY }),
  }], true);

  // 2. Which analysis of it. Nothing is pressed while the summary is up:
  //    pressing one is how the reader leaves it.
  view.replaceChildren();
  buttons(view, VIEWS.map(key => ({
    label: say('view', key), on: state.view === key,
    pick: () => set({ view: key }),
  })), true);

  // 3. The publication reading, then this view's own option sets, each
  //    kept apart from the next.
  option.replaceChildren();
  const sets = [{ label: say('sidebar', 'published_header'), options: [
    { label: say('shared', 'published_recent'), on: state.recentOnly,
      pick: () => set({ recentOnly: true }) },
    { label: say('shared', 'published_any'), on: !state.recentOnly,
      pick: () => set({ recentOnly: false }) },
  ] }].concat(optionSets());
  for (const part of sets) {
    const group = document.createElement('div');
    group.className = 'set';
    labelled(group, part.label);
    buttons(group, part.options, true);
    option.appendChild(group);
  }
}

/* ---- the rows of a sheet that belong to the reading on screen ----------- */
function byPub(rows) {
  const wanted = state.recentOnly ? '2023-01 onwards' : 'Any date';
  if (!Array.isArray(rows) || !rows.length) return rows || [];
  if (!('Published From' in rows[0])) return rows;
  const chosen = rows.filter(row => String(row['Published From']).trim() === wanted);
  if (!chosen.length) {
    complain(fill(say('error', 'pub_missing'), { which: wanted }));
    return rows;
  }
  return chosen;
}

function coverageRow() {
  return byPub(coverage || []).find(row => String(row.Key) === state.dataset) || null;
}

/* ---- headings and captions ---------------------------------------------- */
function headingFor(which) {
  const window = manifest.slope_window;
  if (which === 'size') return say('counts', 'size_heading');
  if (which === 'additions') return say('counts', 'additions_heading');
  if (which === 'slope') return fill(say('counts', 'slope_heading'), { window });
  if (which === 'delay') return say('delay', 'median_heading');
  if (which === 'delay_slope') return fill(say('delay', 'slope_heading'), { window });
  if (which === EPSS_TOTAL) return say('epss', 'total_heading');
  if (METRIC_KINDS.includes(which)) return fill(say('metrics', 'heading'), { metric: which });
  if (EPSS_POINT_KINDS.includes(which)) {
    return fill(say('epss', 'points_heading'),
                { window: say('epss_window', which.slice(0, -EPSS_POINTS.length)) });
  }
  if (EPSS_KINDS.includes(which)) {
    return fill(say('epss', 'heading'), { window: say('epss_window', which) });
  }
  if (CPE_KINDS.includes(which)) return say('cpe_chart', which);
  return which;
}

function captionFor(which) {
  const window = manifest.slope_window;
  const row = coverageRow() || {};
  const datable = Number(row['Rows With Publication Date'] || 0);
  const scored = Number(row['EPSS Scores Found'] || 0);
  if (which === 'size') return say('counts', 'size_caption');
  if (which === 'additions') {
    return state.asShare ? say('counts', 'additions_share_caption')
                         : say('counts', 'additions_caption');
  }
  if (which === 'slope') {
    return fill(state.asShare ? say('counts', 'slope_share_caption')
                              : say('counts', 'slope_caption'), { window });
  }
  if (which === 'delay') {
    return datable ? fill(say('delay', 'median_caption'), { cap: DELAY_CAP })
                   : say('delay', 'none');
  }
  if (which === 'delay_slope') {
    return datable ? fill(say('delay', 'slope_caption'), { window })
                   : say('delay', 'none');
  }
  if (METRIC_KINDS.includes(which)) {
    return state.metricShare ? say('metrics', 'share_caption')
                             : say('metrics', 'count_caption');
  }
  if (which === EPSS_TOTAL) {
    if (!scored) return say('epss', 'none');
    return state.epssCount ? say('epss', 'total_count_caption')
                           : say('epss', 'total_caption');
  }
  if (EPSS_POINT_KINDS.includes(which)) {
    return scored ? say('epss', 'points_caption') : say('epss', 'none');
  }
  if (EPSS_KINDS.includes(which)) {
    if (!scored) return say('epss', 'none');
    return state.epssCount ? say('epss', 'count_caption') : say('epss', 'caption');
  }
  if (CPE_KINDS.includes(which)) {
    return fill(say('cpe', 'caption'), { field: say('cpe_chart', which).toLowerCase() });
  }
  return '';
}

/* ---- drawing ------------------------------------------------------------ */
function card(host, heading) {
  const section = document.createElement('section');
  section.className = 'card';
  const title = document.createElement('h3');
  title.textContent = heading;
  const figure = document.createElement('div');
  const note = document.createElement('p');
  note.className = 'caption';
  section.append(title, figure, note);
  host.appendChild(section);
  return { section, figure, note };
}

function caption(host, words) {
  const line = document.createElement('p');
  line.className = 'caption';
  line.innerHTML = markdown(words);
  host.appendChild(line);
}

async function embed(figure, dataset, key, transform) {
  try {
    let spec = await fetchJSON(chartPath(dataset, key));
    // width: container measures the element, and an element no longer in
    // the document measures nothing. Drawing into one is how a chart came
    // out empty; there is no point drawing into it at all.
    if (!figure.isConnected) return null;
    if (transform) spec = transform(spec);
    const result = await vegaEmbed(figure, fitted(spec),
                                   { actions: false, renderer: 'canvas' });
    plots.push(result.view);
    return result;
  } catch (error) {
    const row = coverageRow();
    figure.innerHTML = `<div class="warning">${markdown(
      fill(say('error', 'no_charts'),
           { dataset: (row && row.Dataset) || dataset }))}</div>`;
    complain(`${chartPath(dataset, key)} could not be drawn (${error.message})`);
    return null;
  }
}

function drawDatasetLine() {
  const row = coverageRow();
  const line = document.getElementById('dataset-line');
  const note = document.getElementById('dataset-note');
  if (!row || state.view === SUMMARY) {
    line.textContent = '';
    note.hidden = true;
    return;
  }
  const opens = String(row['Charted From'] || manifest.first_month);
  const late = opens !== manifest.first_month
    ? fill(say('shared', 'dataset_late'), { first: opens }) : '';
  line.innerHTML = markdown(fill(say('shared', 'dataset'), {
    dataset: row.Dataset, rows: row['Rows Charted'],
    start_size: row['Catalog Size At Start'], first: opens, late,
  }));

  // What preprocess.py found wrong with this one, above its charts rather
  // than only in data/README.md.
  const written = String(row.Note || '').trim();
  const whole = String(row.Complete == null ? 'Yes' : row.Complete).trim().toLowerCase();
  let message = '';
  if (written && written.toLowerCase() !== 'nan') {
    message = fill(say('warning', 'dataset_note'), { dataset: row.Dataset, note: written });
  } else if (whole !== 'yes') {
    message = fill(say('warning', 'dataset_note_blank'), { dataset: row.Dataset });
  }
  note.hidden = !message;
  note.innerHTML = message ? markdown(message) : '';
}

function viewNote() {
  // Said above the charts rather than under one of them.
  const host = document.getElementById('view-note');
  host.replaceChildren();
  const row = coverageRow() || {};
  if (state.view === 'delay') {
    caption(host, fill(state.capped ? say('delay', 'note_cap_off')
                                    : say('delay', 'note_cap_on'), { cap: DELAY_CAP }));
  }
  if (state.view === 'epss') {
    if (!Number(row['EPSS Scores Found'] || 0)) {
      const warn = document.createElement('div');
      warn.className = 'warning';
      warn.innerHTML = markdown(say('epss', 'none'));
      host.appendChild(warn);
      return;
    }
    const which = state.pcts.length ? 'note_spread' : 'note_median';
    caption(host, `${say('epss', 'note')} ${say('epss', which)}`
      + (state.epssCount ? ` ${say('epss', 'note_count')}` : ''));
  }
}

function chartsFor(view) {
  // Only the EPSS view varies: FR-UI-10's cloud of every score is a figure
  // of its own, and it goes directly under the chart that summarises the
  // same window rather than at the end of the page.
  if (view !== 'epss' || !state.epssCloud) return VIEW_CHARTS[view] || [];
  const out = [];
  EPSS_KINDS.forEach(k => out.push(k, k + EPSS_POINTS));
  return out.concat([EPSS_TOTAL]);
}

async function drawCharts(mine) {
  const host = document.getElementById('charts');
  const kinds = chartsFor(state.view);

  // Every spec this view needs, at once and before the page is touched.
  // It is quicker than eight round trips one after another, and it keeps
  // the gap between emptying the page and filling it as short as it can
  // be - which is the gap a second click used to slip into.
  await Promise.all(kinds.map(which =>
    fetchJSON(chartPath(state.dataset, specKey(which))).catch(() => null)));
  if (stale(mine)) return;

  // Then the whole page at once, so a draw that is abandoned halfway
  // never leaves a view showing some other view's charts.
  host.replaceChildren();
  const slots = kinds.map(which => {
    const slot = card(host, headingFor(which));
    slot.note.innerHTML = markdown(captionFor(which));
    return [which, slot];
  });
  for (const [which, slot] of slots) {
    await embed(slot.figure, state.dataset, specKey(which),
                SPREAD_CHARTS.includes(which) ? keptLayers : null);
    if (stale(mine)) return;
  }
}

/* ---- FR-UI-17: the clicked month and what it brought in ----------------- */
async function drawDetails(mine) {
  const host = document.getElementById('charts');
  host.replaceChildren();

  const slot = card(host, say('details', 'chart_heading'));
  slot.note.innerHTML = markdown(say('details', 'chart_caption'));
  const listed = document.createElement('section');
  listed.id = 'details-list';
  host.appendChild(listed);

  const result = await embed(slot.figure, state.dataset, pub('details'));
  if (stale(mine)) return;
  if (result) {
    // The whole of FR-UI-17's interaction, client side: Vega hands the
    // selection straight over, so the list redraws without a round trip.
    result.view.addSignalListener('month_pick', (name, value) => {
      const picked = value && value.month_key && value.month_key[0];
      if (picked && String(picked) !== state.month) {
        state.month = String(picked);
        renderList(listed);
      }
    });
  }
  if (!state.month) state.month = manifest.last_month;
  await renderList(listed);
}

async function renderList(host) {
  host.replaceChildren();
  const variant = state.recentOnly ? 'recent' : 'any';
  const path = `details/${variant}/${state.dataset}.json`;
  let rows;
  try {
    rows = await fetchJSON(path);
  } catch (error) {
    const warn = document.createElement('div');
    warn.className = 'warning';
    warn.innerHTML = markdown(say('details', 'none'));
    host.appendChild(warn);
    complain(`${path} could not be read (${error.message})`);
    return;
  }

  const month = state.month;
  const mine = rows.filter(row => String(row.Month) === month);
  const heading = document.createElement('h3');
  heading.textContent = fill(say('details', 'list_heading'), {
    count: mine.length === 1 ? '1 vulnerability'
                             : `${mine.length.toLocaleString('en-US')} vulnerabilities`,
    month: monthInWords(month),
  });
  host.appendChild(heading);

  if (!mine.length) {
    caption(host, fill(say('details', 'empty'), { month: monthInWords(month) }));
    return;
  }

  const shown = mine.slice(0, DETAILS_MAX_ROWS);
  const list = document.createElement('ul');
  list.className = 'details';
  for (const row of shown) {
    const cve = String(row['CVE ID'] || '');
    const words = String(row.Description == null ? '' : row.Description).trim();
    // A description the source did not give is left out, not filled in.
    const described = ['', 'nan', 'none'].includes(words.toLowerCase()) ? '' : words;
    const links = DETAILS_LINKS.map(([key, url]) => {
      const href = url.replace('{cve}', cve).replace('{lower}', cve.toLowerCase());
      return `<a href="${escapeHTML(href)}" target="_blank" rel="noopener">`
           + `${escapeHTML(say('details_link', key))}</a>`;
    }).join(' ');
    const item = document.createElement('li');
    item.innerHTML = `<strong>${escapeHTML(cve)}</strong>`
      + (described ? ` - ${escapeHTML(described)}` : '')
      + ` <span class="links">${links}</span>`;
    list.appendChild(item);
  }
  host.appendChild(list);

  if (mine.length > shown.length) {
    caption(host, fill(say('details', 'cut'), {
      shown: shown.length.toLocaleString('en-US'),
      total: mine.length.toLocaleString('en-US'),
      sheet: DETAILS_SHEET,
    }));
  }
  caption(host, say('details', 'list_caption'));
}

/* ---- FR-UI-11: the dataset summary -------------------------------------- */
function table(columns, rows) {
  const element = document.createElement('table');
  const head = element.createTHead().insertRow();
  for (const name of columns) {
    const cell = document.createElement('th');
    cell.textContent = name;
    head.appendChild(cell);
  }
  const body = element.createTBody();
  for (const row of rows) {
    const line = body.insertRow();
    for (const name of columns) {
      const cell = line.insertCell();
      const value = row[name];
      cell.textContent = value === null || value === undefined ? ''
        : (typeof value === 'number' ? value.toLocaleString('en-US') : String(value));
      if (typeof value === 'number') cell.className = 'number';
    }
  }
  return element;
}

function block(host, heading) {
  const section = document.createElement('section');
  section.className = 'card';
  const title = document.createElement('h3');
  title.textContent = heading;
  section.appendChild(title);
  host.appendChild(section);
  return section;
}

async function drawSummary(mine) {
  const host = document.getElementById('charts');
  host.replaceChildren();
  document.getElementById('page-title').textContent = say('summary', 'title');

  caption(host, fill(say('summary', 'interval'), {
    first: asDay(manifest.first_month), last: asDay(manifest.last_month, true),
    months: manifest.months, built: String(manifest.built).replace('T', ' '),
  }));

  const union = byPub(await load('tables/union.json'));
  if (stale(mine)) return;
  const shares = new Map((union || []).map(row =>
    [String(row.Dataset), Number(row['Share Of Union'])]));
  const rows = byPub(coverage || []);

  // ---- the size of each catalogue
  const sizes = block(host, say('summary', 'table_heading'));
  sizes.appendChild(table(
    ['Dataset', 'On file', 'Charts from', 'Held then', 'Added since',
     'Dated by NVD++', 'Share of union'],
    rows.map(row => ({
      'Dataset': `${row.Icon} ${row.Dataset}`.trim(),
      'On file': Number(row['Rows Charted']),
      'Charts from': String(row['Charted From'] || manifest.first_month),
      'Held then': Number(row['Catalog Size At Start']),
      'Added since': Number(row['Rows Charted']) - Number(row['Catalog Size At Start']),
      'Dated by NVD++': Number(row['Rows With Publication Date'] || 0),
      'Share of union': shares.has(String(row.Dataset))
        ? `${shares.get(String(row.Dataset)).toFixed(1)}%` : '',
    }))));
  caption(sizes, fill(say('summary', 'table_caption'), { first: manifest.first_month }));

  // ---- how much of each one the others hold
  const heat = block(host, say('summary', 'heat_heading'));
  const heatFigure = document.createElement('div');
  heat.appendChild(heatFigure);
  await embed(heatFigure, SUMMARY, pub('overlap'));
  if (stale(mine)) return;
  caption(heat, say('summary', 'heat_caption'));

  // ---- which of them are inside which
  const inside = block(host, say('summary', 'inside_heading'));
  const contained = byPub(await load('tables/containment.json'));
  if (stale(mine)) return;
  const icons = new Map(rows.map(row => [String(row.Dataset), String(row.Icon || '')]));
  const named = label => `${icons.get(String(label)) || ''} ${label}`.trim();
  const merged = (rows.find(row => String(row.Key) === 'merged') || {}).Dataset;
  const others = (union || []).filter(row => String(row.Dataset) !== merged);
  others.sort((a, b) => Number(a['Missing From It']) - Number(b['Missing From It']));
  const closest = others[0];

  const lines = [];
  if (closest && merged) {
    // The union is a containment too, and the one to lead with.
    lines.push({
      'Dataset': named(closest.Dataset), 'Is wholly inside': named(merged),
      'Shared': Number(closest['Holds Of Union']),
      'Held only by the larger': Number(closest['Missing From It']),
    });
  }
  for (const row of contained || []) {
    lines.push({
      'Dataset': named(row.Dataset), 'Is wholly inside': named(row.Inside),
      'Shared': Number(row.Shared), 'Held only by the larger': Number(row.Outside),
    });
  }
  if (!(contained || []).length) caption(inside, say('summary', 'inside_none'));
  if (lines.length) {
    inside.appendChild(table(['Dataset', 'Is wholly inside', 'Shared',
                              'Held only by the larger'], lines));
    caption(inside, say('summary', 'inside_caption'));
  }
  if (closest && Number(closest['Missing From It']) && closest['Missing Ids']) {
    caption(inside, fill(say('summary', 'union_ids'),
                         { label: closest.Dataset, ids: closest['Missing Ids'] }));
  }

  // ---- which of them list the same vulnerabilities
  const diagram = block(host, say('summary', 'diagram_heading'));
  const diagramFigure = document.createElement('div');
  diagram.appendChild(diagramFigure);
  const drawn = await embed(diagramFigure, SUMMARY, pub('intersections'));
  const crossings = byPub(await load('tables/intersections.json'));
  if (drawn && crossings && crossings.length) {
    const sources = rows.filter(row => String(row.Key) !== 'merged').length;
    caption(diagram, fill(say('summary', 'diagram_caption'), {
      combinations: crossings.length,
      possible: Math.pow(2, sources) - 1,
      total: crossings.reduce((sum, row) => sum + Number(row.Vulnerabilities || 0), 0),
    }));
  } else if (!drawn) {
    caption(diagram, say('summary', 'diagram_none'));
  }
}

/* ---- the page ----------------------------------------------------------- */
const PAGE_TITLE = {
  counts: ['counts', 'title'], delay: ['delay', 'title'],
  metrics: ['metrics', 'title'], epss: ['epss', 'title'],
  cpe: ['cpe', 'title'], details: ['details', 'title'],
};

function dropTooltip() {
  // vega-embed puts one tooltip element on the document and leaves it
  // there. Changing view while the pointer is over a chart removes the
  // chart and not the tooltip, which then floats over the next page.
  const tip = document.querySelector('#vg-tooltip-element');
  if (tip) tip.remove();
}

async function render() {
  const mine = ++generation;
  clearTroubles();
  dropTooltip();
  closePlots();
  drawControls();
  drawTheme();
  drawDatasetLine();
  viewNote();
  if (state.view === SUMMARY) return drawSummary(mine);
  const where = PAGE_TITLE[state.view];
  document.getElementById('page-title').textContent = say(where[0], where[1]);
  return state.view === 'details' ? drawDetails(mine) : drawCharts(mine);
}

function set(change) {
  // So that picking a catalogue again comes back to the analysis that was
  // open before the summary, not to the first one.
  if (change.view === SUMMARY && state.view !== SUMMARY) state.lastView = state.view;
  // A different reading of FR-UI-14, or a different catalogue, is a
  // different set of months - so the month picked under the old one is let
  // go rather than carried across to a chart that may not have it.
  if ('recentOnly' in change || 'dataset' in change) state.month = null;
  Object.assign(state, change);
  render();
}

(async () => {
  try {
    manifest = await fetchJSON('manifest.json');
  } catch (error) {
    complain(`manifest.json could not be read (${error.message}). `
             + 'Run `python build_site.py`.');
    return;
  }
  try {
    text = await fetchJSON('text.json');
  } catch (error) {
    complain(`text.json could not be read (${error.message}).`);
    text = {};
  }
  coverage = await load('tables/coverage.json');

  const put = (id, value) => { document.getElementById(id).textContent = value; };
  const built = String(manifest.built).replace('T', ' ');

  document.title = say('app', 'tab_title') || document.title;
  put('brand', say('app', 'brand'));
  put('headline', say('app', 'title'));

  // The facts row: what every number below it is drawn from, said once.
  put('facts-interval-label', say('sidebar', 'interval_header'));
  put('facts-interval',
      `${asDay(manifest.first_month)} - ${asDay(manifest.last_month, true)}`);
  put('facts-months-label', say('app', 'facts_months'));
  put('facts-months', manifest.months);
  put('facts-built-label', say('app', 'facts_built'));
  put('facts-built', built);
  put('built', `${say('app', 'brand')} - ${built}`);
  put('findings-link', say('findings', 'nav'));

  state.dataset = (manifest.datasets[0] || {}).key || null;
  if (!state.dataset) {
    complain('The manifest names no dataset. Run `python preprocess.py`.');
    return;
  }
  render();
})();
