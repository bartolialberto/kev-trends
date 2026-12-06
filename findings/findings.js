/* The findings summary.
 *
 * Draws two views of the same data: what the tests proved, which is where a
 * reader lands, and every test there is, which is where they go to dig. It
 * computes nothing - findings.json carries the classification, the states
 * and the report sections, and text.json carries every word on screen, as
 * everywhere else in this app (FR-BE-11).
 *
 * The one judgement made here is visual: six outcomes, five of them a
 * colour and the sixth deliberately not one. "The data could not answer
 * this" is drawn as hatching so that it can never be mistaken for "the
 * answer is no", which is the single most common way a table of p-values
 * gets misread.
 */
"use strict";

const STATES = ["strong", "moderate", "negligible", "null", "thin", "note"];
const PROVED = ["strong", "moderate", "negligible"];
const RANK = { strong: 0, moderate: 1, negligible: 2 };

let T = {};        // the words, from text.json
let D = null;      // the data, from findings.json
let byId = new Map();

/* ---------------------------------------------------------------- utils */
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
};
const fill = (s, vars) =>
  String(s == null ? "" : s).replace(/\{(\w+)\}/g, (m, k) =>
    vars && k in vars ? vars[k] : m);

/* The page's prose is Markdown-ish only where it needs emphasis; this
   handles the two marks text/app.toml actually uses and escapes the rest,
   so a string can never inject markup. */
function rich(s) {
  const safe = String(s == null ? "" : s)
    .replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  return safe.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
             .replace(/`([^`]+)`/g, "<code>$1</code>");
}
const esc = s => String(s == null ? "" : s)
  .replace(/[&<>]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

const fmtP = p => p === null || p === undefined ? "—"
  : p < 0.001 ? "< 0.001" : p.toFixed(3);
const num = n => n === null || n === undefined ? "—"
  : n.toLocaleString("en-GB");

/* Who a row is about, in the shortest form that stays unambiguous. */
function who(r) {
  const S = D.short;
  if (r.scope === "pair") return `${S[r.a] || r.a} vs ${S[r.b] || r.b}`;
  if (r.scope === "omnibus") return r.stratum || r.members;
  return (S[r.dataset] || r.dataset) + (r.facet ? " · " + r.facet : "");
}

/* A direction glyph only where the statistic plainly carries one. No arrow
   is better than a wrong arrow, so anything ambiguous gets none. */
function direction(r) {
  let m = /(?:tau|rho|z|b2|slope|delta)\s*=\s*([+-])/i.exec(r.stat);
  if (m) return m[1] === "+" ? "↑" : "↓";
  m = /odds ratio ([0-9.]+)/.exec(r.stat);
  if (m) return parseFloat(m[1]) > 1 ? "↑" : "↓";
  return "";
}

/* The one-line answer. The effect size word comes from what the test
   actually reported, never from the state, so the sentence can never
   contradict the figure printed below it. */
function plainly(r) {
  const S = D.short;
  const subject = r.scope === "pair" ? `${S[r.a]} and ${S[r.b]}`
    : r.scope === "omnibus" ? (r.stratum || "these catalogues")
    : (S[r.dataset] || r.dataset);
  const named = r.effect && !/^[0-9+\-.]/.test(r.effect);
  // apptext strips each string, so a clause meant to follow a word cannot
  // carry its own leading space; it is added here instead.
  const size = named ? " " + fill(T.size_clause, { size: r.effect }).trim() : "";
  return fill(T["plain_" + r.state] || T.plain_note,
              { who: subject, what: r.measure, size });
}

/* ------------------------------------------------------------- the cell */
function cell(r) {
  const b = el("button", "f-cell");
  if (!r) { b.dataset.empty = "1"; b.disabled = true; return b; }
  b.dataset.state = r.state;
  b.title = `${r.question}\n${r.verdict}`;
  const d = direction(r);
  if (d && (r.state === "strong" || r.state === "moderate")) {
    b.append(el("span", "dir", d));
  }
  b.onclick = () => openDrawer(r);
  return b;
}

/* ----------------------------------------------------------- the drawer */
function openDrawer(r) {
  const parts = [];
  parts.push(`<span class="f-pill">${esc(r.run)}</span>` +
             `<span class="f-pill">${esc(r.nature)}</span>`);
  parts.push(`<div class="f-q">${esc(r.question)}</div>`);
  parts.push(`<div class="f-sub">${esc(r.measure)} &middot; ${esc(who(r))}</div>`);
  parts.push(`<div class="f-plain">${esc(plainly(r))}</div>`);
  parts.push(`<div class="f-kv"><dl>
    <dt>${esc(T.label_verdict)}</dt><dd>${esc(r.verdict)}</dd>
    <dt>${esc(T.label_criterion)}</dt><dd>${esc(r.test)}</dd>
    <dt>${esc(T.label_result)}</dt><dd>${esc(r.stat)}</dd>
    <dt>${esc(T.label_p)}</dt><dd>${fmtP(r.p)}</dd>
    <dt>${esc(r.effect_name || T.label_effect)}</dt><dd>${esc(r.effect)}</dd>
    <dt>${esc(T.label_sample)}</dt><dd>${num(r.n)}</dd>
  </dl>${r.notes ? `<p class="f-note">${esc(r.notes)}</p>` : ""}</div>`);

  // Where the report explains the method, and where it discusses the
  // result. The report is a document rather than a page, so these are
  // references and not hyperlinks, and the page says so.
  const ref = [];
  const named = s => fill(T.section_ref,
                          { section: s, title: D.sections[s] || "" });
  if (r.method) {
    ref.push(`<div class="line"><b>${esc(T.label_method)}:</b> ${esc(named(r.method))}</div>`);
  }
  if (r.discussion) {
    ref.push(`<div class="line"><b>${esc(T.label_discussion)}:</b> ${esc(named(r.discussion))}</div>`);
  }
  if (ref.length) {
    parts.push(`<div class="f-ref">${ref.join("")}
      <p class="f-note">${rich(T.report_note)}</p></div>`);
  }
  $("drawerBody").innerHTML = parts.join("");
  $("f-drawer").classList.add("open");
}

/* ------------------------------------------------------- view: proved */
function drawFunnel() {
  const host = $("funnel"), key = $("funnelKey");
  host.replaceChildren(); key.replaceChildren();
  STATES.forEach(s => {
    const n = D.counts[s] || 0;
    if (!n) return;
    const d = el("div", "k-" + s, n >= 40 ? String(n) : "");
    d.style.flex = String(n);
    d.style.background = s === "thin"
      ? "repeating-linear-gradient(135deg,var(--s-thin),var(--s-thin) 4px,transparent 4px,transparent 8px)"
      : `var(--s-${s})`;
    d.title = `${n} — ${T["state_" + s]}`;
    host.append(d);
    const k = el("span");
    k.innerHTML = `<b>${n}</b> ${esc(String(T["state_" + s]).toLowerCase())}`;
    key.append(k);
  });
  const t = D.totals;
  $("funnelLine").innerHTML = rich(fill(T.funnel_line, {
    tests: t.tests, proved: t.proved, negligible: t.negligible,
    actionable: t.actionable, pct: Math.round(100 * t.actionable / t.tests),
  }));
}

function drawLegend() {
  const host = $("legend");
  host.replaceChildren();
  STATES.forEach(s => {
    const d = el("div");
    const sw = el("span", "f-sw");
    sw.style.cssText = s === "thin"
      ? "background:repeating-linear-gradient(135deg,var(--s-thin),var(--s-thin) 4px,transparent 4px,transparent 8px);border-style:dashed"
      : `background:var(--s-${s})`;
    d.append(sw, document.createTextNode(T["state_" + s]));
    host.append(d);
  });
}

function findingRow(r) {
  const b = el("button", "f-item");
  const chip = el("span", "f-chip");
  chip.style.background = `var(--s-${r.state})`;
  const mid = el("span");
  mid.append(el("span", "f-what", r.question.replace(/\?$/, "")),
             el("span", "f-where", `${r.measure} · ${who(r)}`));
  mid.firstChild.style.display = "block";
  mid.lastChild.style.display = "block";
  const mag = el("span", "f-mag");
  mag.innerHTML = `${esc(r.effect)}<br><span style="color:var(--ink-faint)">p ${fmtP(r.p)}</span>`;
  b.append(chip, mid, mag);
  b.onclick = () => openDrawer(r);
  return b;
}

function drawProvedList() {
  const host = $("provedList");
  host.replaceChildren();
  const proved = D.rows.filter(r => r.state in RANK);
  D.topics.forEach((topic, i) => {
    const here = proved.filter(r => r.topic === topic)
      .sort((a, b) => RANK[a.state] - RANK[b.state] ||
                      (a.p == null ? 1 : a.p) - (b.p == null ? 1 : b.p));
    if (!here.length) return;
    const det = el("details", "f-block");
    if (i === 0) det.open = true;
    const sum = el("summary");
    sum.append(document.createTextNode(topic));
    const tally = el("span", "f-tally");
    PROVED.forEach(s => {
      const n = here.filter(r => r.state === s).length;
      for (let k = 0; k < Math.min(n, 16); k++) {
        const i2 = el("i");
        i2.style.background = `var(--s-${s})`;
        i2.title = `${n} ${T["state_" + s]}`;
        tally.append(i2);
      }
    });
    tally.append(el("i", "n", fill(T.topic_count, { n: here.length })));
    sum.append(tally);
    det.append(sum);
    here.forEach(r => det.append(findingRow(r)));
    host.append(det);
  });
}

function drawAnswered() {
  const host = $("answered");
  host.replaceChildren();
  D.questions.forEach(q => {
    const lab = el("div", "q", q.question.replace(/\?$/, ""));
    const track = el("div", "track");
    const f = el("div", "fill");
    f.style.width = (100 * q.proved / q.total) + "%";
    if (!q.proved) f.style.background = "var(--s-null)";
    track.append(f);
    const n = el("div", "num");
    n.innerHTML = q.proved ? `${q.proved} / ${q.total}`
      : `<span class="f-zero">0 / ${q.total}</span>`;
    host.append(lab, track, n);
  });
}

function drawNegligible() {
  const host = $("negligibleList");
  host.replaceChildren();
  const negs = D.rows.filter(r => r.state === "negligible")
    .sort((a, b) => (a.p == null ? 1 : a.p) - (b.p == null ? 1 : b.p));
  $("negligibleIntro").innerHTML = rich(fill(T.negligible_intro, { n: negs.length }));
  const det = el("details", "f-block");
  det.open = true;
  const sum = el("summary");
  sum.append(document.createTextNode(T.negligible_heading));
  const tally = el("span", "f-tally");
  tally.append(el("i", "n", fill(T.topic_count, { n: negs.length })));
  sum.append(tally);
  det.append(sum);
  negs.forEach(r => det.append(findingRow(r)));
  host.append(det);
}

function drawNothing() {
  const host = $("nothing");
  host.replaceChildren();
  const empty = D.questions.filter(q => q.proved === 0);
  const tested = empty.filter(q => q.tested > 0);
  const untested = empty.filter(q => q.tested === 0);
  const structural = tested.filter(q => q.structural);

  const lead = el("div", "f-callout");
  lead.innerHTML = rich(fill(T.nothing_lead, {
    empty: tested.length, questions: D.questions.length,
    structural: structural.length,
    structural_tests: structural.reduce((a, q) => a + q.total, 0),
  }));
  host.append(lead);

  const bars = el("div", "f-bars");
  tested.forEach(q => {
    bars.append(el("div", "q", q.question.replace(/\?$/, "")),
                el("div", "track"));
    const n = el("div", "num");
    n.innerHTML = `<span class="f-zero">0 / ${q.total}</span>`;
    bars.append(n);
  });
  host.append(bars);

  if (untested.length) {
    const quiet = el("div", "f-callout quiet");
    quiet.innerHTML = rich(fill(T.untested_lead, {
      n: untested.length,
      tests: untested.reduce((a, q) => a + q.total, 0),
    }));
    host.append(quiet);
    const b2 = el("div", "f-bars");
    untested.forEach(q => {
      b2.append(el("div", "q", q.question.replace(/\?$/, "")),
                el("div", "track"));
      const n = el("div", "num");
      n.innerHTML = `<span style="color:var(--ink-faint)">${fill(T.untested_count, { n: q.total })}</span>`;
      b2.append(n);
    });
    host.append(b2);
  }
}

/* ---------------------------------------------------------- view: all */
const FAMILY = m => m.startsWith("CVSS") ? 0 : m.startsWith("EPSS") ? 1
  : /delay/i.test(m) ? 2 : /additions/i.test(m) ? 3 : 4;

function drawSingle(measure) {
  const singles = D.rows.filter(r => r.scope === "single");
  [...$("measureTabs").children].forEach(t =>
    t.setAttribute && t.setAttribute("aria-pressed", String(t.textContent === measure)));
  const here = singles.filter(r => r.measure === measure);
  const qs = [...new Set(here.map(r => r.question))].sort();
  const facets = [...new Set(here.map(r => r.facet))].filter(Boolean).sort();
  const wanted = facets.length
    ? D.datasets.flatMap(d => [[d, ""], ...facets.map(f => [d, f])])
    : D.datasets.map(d => [d, ""]);
  const present = wanted.filter(([d, f]) =>
    here.some(r => r.dataset === d && (r.facet || "") === f));

  const g = el("div", "f-grid");
  g.style.gridTemplateColumns =
    `minmax(135px,auto) repeat(${qs.length},minmax(68px,1fr))`;
  g.append(el("div"));
  qs.forEach(q => {
    const c = el("div", "f-collab");
    c.innerHTML = `<b>${esc(q.replace(/\?$/, ""))}</b>`;
    g.append(c);
  });
  present.forEach(([d, f]) => {
    g.append(el("div", "f-rowlab",
                (D.short[d] || d) + (f ? " · " + f : "")));
    qs.forEach(q => g.append(cell(here.find(
      r => r.dataset === d && (r.facet || "") === f && r.question === q))));
  });
  $("singleGrid").replaceChildren(g);
}

function drawAllView() {
  const singles = D.rows.filter(r => r.scope === "single");
  const measures = [...new Set(singles.map(r => r.measure))]
    .sort((a, b) => FAMILY(a) - FAMILY(b) || a.localeCompare(b));
  const tabs = $("measureTabs");
  tabs.replaceChildren();
  let last = null;
  measures.forEach(m => {
    if (last !== null && FAMILY(m) !== last) {
      const gap = el("span");
      gap.style.cssText = "width:1px;background:var(--rule);margin:.1rem .35rem";
      tabs.append(gap);
    }
    last = FAMILY(m);
    const b = el("button", null, m);
    b.onclick = () => drawSingle(m);
    tabs.append(b);
  });
  if (measures.length) drawSingle(measures[0]);

  // pairs
  const pairHost = $("pairBlocks");
  pairHost.replaceChildren();
  const pairs = D.rows.filter(r => r.scope === "pair");
  const byQuestion = new Map();
  pairs.forEach(r => {
    if (!byQuestion.has(r.question)) byQuestion.set(r.question, []);
    byQuestion.get(r.question).push(r);
  });
  [...byQuestion.entries()].sort((a, b) => b[1].length - a[1].length)
    .forEach(([q, rs], i) => {
      const det = el("details", "f-block");
      if (i === 0) det.open = true;
      const sum = el("summary");
      sum.append(document.createTextNode(q));
      const tally = el("span", "f-tally");
      tally.append(el("i", "n", fill(T.block_count, { n: rs.length })));
      sum.append(tally);
      det.append(sum);
      const body = el("div");
      body.style.padding = ".2rem .85rem 1rem";
      const blocks = [...new Set(rs.map(r => r.measure + "\u0000" + (r.stratum || "")))].sort();
      blocks.forEach(keyed => {
        const [measure, stratum] = keyed.split("\u0000");
        const here = rs.filter(r => r.measure === measure &&
                                    (r.stratum || "") === stratum);
        const members = D.datasets.filter(d =>
          here.some(r => r.a === d || r.b === d));
        if (members.length < 2) return;
        const h = el("h3", null, measure + (stratum ? "  ·  " + stratum : ""));
        h.style.cssText = "font-size:.88rem;font-weight:600;margin:1.1rem 0 .4rem";
        const g = el("div", "f-grid");
        g.style.gridTemplateColumns =
          `minmax(110px,auto) repeat(${members.length},minmax(56px,74px))`;
        g.append(el("div"));
        members.forEach(m => {
          const c = el("div", "f-collab");
          c.innerHTML = `<b>${esc(D.short[m] || m)}</b>`;
          g.append(c);
        });
        members.forEach((rowD, ri) => {
          g.append(el("div", "f-rowlab", D.short[rowD] || rowD));
          members.forEach((colD, ci) => {
            if (ci >= ri) { g.append(el("div")); return; }
            g.append(cell(here.find(r =>
              (r.a === rowD && r.b === colD) || (r.a === colD && r.b === rowD))));
          });
        });
        body.append(h, g);
      });
      det.append(body);
      pairHost.append(det);
    });

  // omnibus
  const omniHost = $("omniGrids");
  omniHost.replaceChildren();
  const omni = D.rows.filter(r => r.scope === "omnibus");
  [...new Set(omni.map(r => r.question))].forEach(q => {
    const rs = omni.filter(r => r.question === q);
    const ms = [...new Set(rs.map(r => r.measure))].sort();
    const strata = D.strata.filter(s => rs.some(r => r.stratum === s));
    const h = el("h3", null, q);
    h.style.cssText = "font-size:.88rem;font-weight:600;margin:1.2rem 0 .4rem";
    const g = el("div", "f-grid");
    g.style.gridTemplateColumns =
      `minmax(190px,auto) repeat(${strata.length},minmax(110px,1fr))`;
    g.append(el("div"));
    strata.forEach(s => {
      const c = el("div", "f-collab");
      c.innerHTML = `<b>${esc(s.replace(" catalogues", ""))}</b>`;
      g.append(c);
    });
    ms.forEach(m => {
      g.append(el("div", "f-rowlab", m));
      strata.forEach(s => g.append(cell(
        rs.find(r => r.measure === m && r.stratum === s))));
    });
    omniHost.append(h, g);
  });
}

/* ------------------------------------------------------------- startup */
function words() {
  const set = (id, key, asRich) => {
    const n = $(id);
    if (!n) return;
    if (asRich) n.innerHTML = rich(T[key]); else n.textContent = T[key];
  };
  document.title = T.title;
  set("title", "title");
  set("subtitle", "subtitle");
  set("h-legend", "legend_heading");
  set("legendNote", "legend_note", true);
  set("powerCaveat", "power_caveat", true);
  set("h-proved", "proved_heading");
  set("provedIntro", "proved_intro");
  set("h-answered", "answered_heading");
  set("answeredIntro", "answered_intro");
  set("h-negligible", "negligible_heading");
  set("h-nothing", "nothing_heading");
  set("h-single", "single_heading");
  set("singleIntro", "single_intro");
  set("h-pairs", "pairs_heading");
  set("pairsIntro", "pairs_intro");
  set("h-omni", "omni_heading");
  set("omniIntro", "omni_intro");
  $("btn-proved").textContent = T.view_proved;
  $("btn-all").textContent = T.view_all;
  $("drawerClose").textContent = T.drawer_close;
  $("back").textContent = "← " + T.back;
}

function showView(which) {
  const proved = which === "proved";
  $("view-proved").classList.toggle("f-hidden", !proved);
  $("view-all").classList.toggle("f-hidden", proved);
  $("btn-proved").setAttribute("aria-pressed", String(proved));
  $("btn-all").setAttribute("aria-pressed", String(!proved));
  if (!proved && !$("measureTabs").children.length) drawAllView();
  location.hash = proved ? "" : "all";
  window.scrollTo({ top: 0 });
}

async function start() {
  try {
    // no-cache rather than a version in the URL: these two files are
    // served with a ten-minute max-age, and a page holding a stale
    // findings.json would quote counts that no longer match it.
    const [text, data] = await Promise.all([
      fetch("../text.json", { cache: "no-cache" }).then(r => r.json()),
      fetch("findings.json", { cache: "no-cache" }).then(r => r.json()),
    ]);
    T = text.findings || {};
    D = data;
  } catch (err) {
    const box = $("trouble");
    box.hidden = false;
    box.textContent = (T && T.error_data) ||
      "The findings could not be loaded.";
    return;
  }
  byId = new Map(D.rows.map(r => [r.id, r]));
  words();
  drawFunnel();
  drawLegend();
  drawProvedList();
  drawAnswered();
  drawNegligible();
  drawNothing();

  $("btn-proved").onclick = () => showView("proved");
  $("btn-all").onclick = () => showView("all");
  $("drawerClose").onclick = () => $("f-drawer").classList.remove("open");
  document.addEventListener("keydown", e => {
    if (e.key === "Escape") $("f-drawer").classList.remove("open");
  });
  if (location.hash === "#all") showView("all");
}

start();
