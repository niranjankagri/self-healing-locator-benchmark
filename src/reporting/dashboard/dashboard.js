// The dashboard. Everything it shows comes from data/dashboard.json, which npm run report builds from the raw results.

/** Builds an element. Text is always set as text, so nothing in the data can become markup. */
function h(tag, attributes = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value);
    else if (name === 'style') element.style.cssText = value;
    else element.setAttribute(name, value === true ? '' : value);
  }
  element.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return element;
}

const $ = (selector) => document.querySelector(selector);
const pct = (r) => (r.value === null ? 'n/a' : `${(r.value * 100).toFixed(1)} %`);
const share = (r) => (r.value === null ? 'n/a (0 cases)' : `${pct(r)} (${r.numerator}/${r.denominator})`);
const ms = (v) => (v === null || v === undefined ? 'n/a' : `${v.toFixed(v < 10 ? 1 : 0)} ms`);
const label = (text) =>
  text
    .replaceAll('-', ' ')
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/^Dom\b/, 'DOM');

const browserName = (id) => ({ chromium: 'Chromium', firefox: 'Firefox', webkit: 'WebKit' })[id];

const OUTCOMES = {
  TN: { name: 'Correct repair accepted', color: 'tn' },
  TP: { name: 'Wrong repair rejected', color: 'tp' },
  FP: { name: 'Correct repair rejected', color: 'fp' },
  uncertain: { name: 'Uncertain, needs a person', color: 'open' },
  FN: { name: 'Wrong repair accepted', color: 'fn' },
  failed: { name: 'Could not be checked', color: 'failed' },
  unresolved: { name: 'Locator matches nothing', color: 'failed' },
};
const DECISIONS = {
  accept: 'Accepted',
  reject: 'Rejected',
  uncertain: 'Uncertain',
  failed: 'Failed',
  unresolved: 'Unresolved',
  'not-applicable': 'Not applicable',
};
const colors = (outcome) => `--c:var(--${OUTCOMES[outcome].color});--on:var(--on-${OUTCOMES[outcome].color})`;
const key = (outcome) => h('span', { class: 'key', style: colors(outcome) });

let data;
const state = {
  dataset: 'original',
  strategy: 'D',
  cell: null,
  page: 0,
  sort: 'id',
  down: false,
  filters: {},
};
const strategies = () => data.summary.strategies;
const strategyName = (id) => `${id} ${strategies().find((s) => s.id === id).name}`;
const datasets = () => Object.keys(data.datasetLabels).filter((d) => data.cases.some((c) => c.dataset === d));
const metrics = (dataset, strategy) =>
  data.summary.metrics.find((m) => m.dataset === dataset && m.strategy === strategy)?.metrics;
const byId = (id) => data.cases.find((c) => c.id === id);

function table(caption, header, rows, numeric = []) {
  const cls = (i) => (numeric.includes(i) ? { class: 'n' } : {});
  return h(
    'div',
    { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': caption },
    h(
      'table',
      {},
      h('caption', {}, caption),
      h(
        'thead',
        {},
        h(
          'tr',
          {},
          header.map((t, i) => h('th', { scope: 'col', ...cls(i) }, t)),
        ),
      ),
      h(
        'tbody',
        {},
        rows.map((r) =>
          h(
            'tr',
            {},
            r.map((v, i) => h('td', cls(i), v)),
          ),
        ),
      ),
    ),
  );
}

/** A labelled control. The label is a sibling, so its text does not swallow the options of a list. */
function field(name, control) {
  control.id ||= `field-${name.toLowerCase().replaceAll(' ', '-')}`;
  return h('div', { class: 'field' }, h('label', { for: control.id }, name), control);
}
function select(name, value, options, onChange) {
  const items = options.map(([v, text]) => h('option', { value: v, selected: v === value }, text));
  return field(name, h('select', { onchange: (e) => onChange(e.target.value) }, items));
}
const datasetPicker = () =>
  select(
    'Dataset',
    state.dataset,
    datasets().map((d) => [d, data.datasetLabels[d]]),
    (v) => {
      state.dataset = v;
      state.cell = null;
      render();
    },
  );

const caseLink = (id) =>
  byId(id)
    ? h('button', { type: 'button', class: 'linkish', onclick: () => openCase(id) }, id)
    : h('span', {}, id);
const caseLinks = (ids) => ids.flatMap((id, i) => (i ? [', ', caseLink(id)] : [caseLink(id)]));
/** Text with `code` spans, as the findings use them. */
const rich = (text) => text.split('`').map((part, i) => (i % 2 ? h('code', {}, part) : part));

function tip(event, text) {
  const box = $('#tip');
  box.textContent = text;
  box.hidden = false;
  const at = event.target.getBoundingClientRect();
  box.style.left = `${Math.min(window.innerWidth - box.offsetWidth - 8, Math.max(8, at.left))}px`;
  box.style.top = `${at.top > 60 ? at.top - box.offsetHeight - 6 : at.bottom + 6}px`;
}
const hover = (text) => ({
  onmouseenter: (e) => tip(e, text),
  onfocus: (e) => tip(e, text),
  onmouseleave: () => {
    $('#tip').hidden = true;
  },
  onblur: () => {
    $('#tip').hidden = true;
  },
});

function outcomeCounts(dataset, strategy) {
  const counts = {};
  for (const c of data.cases) {
    const outcome = c.dataset === dataset && c.decisions[strategy].outcome;
    if (outcome && outcome !== 'not-applicable') counts[outcome] = (counts[outcome] ?? 0) + 1;
  }
  return counts;
}

/** One stacked bar per strategy. Every segment opens the cases behind it. */
function outcomeChart(dataset) {
  const used = new Set();
  const rows = strategies()
    .filter((s) => s.id !== 'F')
    .flatMap((s) => {
      const counts = outcomeCounts(dataset, s.id);
      const total = Object.values(counts).reduce((a, b) => a + b, 0);
      if (!total) return [];
      return [
        h('div', {}, strategyName(s.id)),
        h(
          'div',
          { class: 'stack' },
          Object.keys(OUTCOMES)
            .filter((o) => counts[o])
            .map((o) => {
              used.add(o);
              const text = `${OUTCOMES[o].name}: ${counts[o]} of ${total}`;
              return h(
                'button',
                {
                  type: 'button',
                  class: 'seg',
                  style: `flex:${counts[o]} 1 0;${colors(o)}`,
                  'aria-label': `${strategyName(s.id)}. ${text}. Show the cases`,
                  ...hover(text),
                  onclick: () => showCases({ dataset, strategy: s.id, outcome: o }),
                },
                counts[o] / total > 0.03 ? String(counts[o]) : '',
              );
            }),
        ),
      ];
    });
  return h(
    'div',
    {},
    h(
      'ul',
      { class: 'legend' },
      Object.keys(OUTCOMES)
        .filter((o) => used.has(o))
        .map((o) => h('li', {}, key(o), OUTCOMES[o].name)),
    ),
    h('div', { class: 'bars' }, rows),
  );
}

function showCases(filters) {
  $('#tip').hidden = true;
  state.filters = filters;
  state.page = 0;
  location.hash = 'scenarios';
  if (current() === 'scenarios') render();
}

const stat = (value, text) => h('div', { class: 'stat' }, h('b', {}, value), h('span', {}, text));

// ---------- sections ----------

function overview() {
  const m = data.summary.manifest;
  const healed = metrics('healenium-extended', 'A');
  const original = metrics('original', 'D');
  const wrong = data.cases.filter((c) => c.truth === 'incorrect').length;
  return [
    h('h1', {}, 'Healed locators can point at the wrong element. Which checks notice?'),
    h(
      'p',
      { class: 'lead' },
      `${data.cases.length} proposed repairs were checked on two releases of two applications; ${wrong} of them are wrong. Each proposal went through Healenium's own acceptance, a score and margin rule, and HealGuard's identity and effect checks.`,
    ),
    h(
      'div',
      { class: 'stats' },
      stat(
        `${data.summary.metrics.find((x) => x.dataset === 'original' && x.strategy === 'A').metrics.counts.incorrect} of 18`,
        'original Healenium heals are wrong, by human review',
      ),
      healed &&
        stat(
          `${healed.counts.incorrect} of ${healed.counts.applicable}`,
          "of Healenium's heals on the benchmark pages hit the wrong element",
        ),
      healed &&
        stat(
          `${metrics('healenium-extended', 'E').counts.tp} of ${healed.counts.incorrect}`,
          'of those wrong heals rejected by HealGuard, identity and effect together',
        ),
      stat(
        `${original.counts.fp} of ${original.counts.correct}`,
        'correct original heals rejected by HealGuard; most others were uncertain',
      ),
    ),
    h('h2', {}, 'What each strategy did'),
    h(
      'p',
      {},
      'Select a segment to see its cases. Strategies A and B need a real Healenium score, so they are empty for the synthetic datasets.',
    ),
    datasets().map((d) =>
      h('section', { class: 'panel' }, h('h3', {}, data.datasetLabels[d]), outcomeChart(d)),
    ),
    h('h2', {}, 'This run'),
    h(
      'dl',
      { class: 'facts' },
      [
        [
          'Executed',
          new Date(m.finishedAt).toLocaleString('en-GB', {
            dateStyle: 'long',
            timeStyle: 'short',
            timeZone: 'UTC',
          }) + ' UTC',
        ],
        ['Browser', `${m.browser.name} ${m.browser.version}`],
        [
          'Versions',
          Object.entries(m.dependencies)
            .map(([k, v]) => `${k} ${v}`)
            .join(', '),
        ],
        ['Runtime', `Node ${m.node}, ${m.platform}`],
        ['Commit', m.commit ?? 'unknown'],
        ['Datasets', m.datasets.map((d) => `${d.name} ${d.version} (${d.cases})`).join(', ')],
        [
          'Healenium proposals',
          data.live
            ? `also collected live in this run set, ${data.live.startedAt.slice(0, 10)}`
            : 'recorded; no live run in this result set',
        ],
      ].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]),
    ),
  ];
}

function strategySection() {
  const rows = strategies()
    .filter((s) => s.id !== 'F')
    .map((s) => [s, metrics(state.dataset, s.id)])
    .filter(([, m]) => m.counts.applicable);
  return [
    h('h1', {}, 'Strategy comparison'),
    h('div', { class: 'filters' }, datasetPicker()),
    h('div', { class: 'panel' }, outcomeChart(state.dataset)),
    table(
      'All cases: undecided ones count against the strategy',
      [
        'Strategy',
        'Cases',
        'Wrong rejected',
        'Wrong accepted',
        'Correct accepted',
        'Correct rejected',
        'Uncertain',
        'Needs a person',
      ],
      rows.map(([s, m]) => [
        strategyName(s.id),
        m.counts.applicable,
        share(m.overall.detectionRate),
        share(m.overall.escapeRate),
        share(m.overall.verifiedRepairRate),
        share(m.overall.blockedRepairRate),
        share(m.overall.uncertainRate),
        share(m.overall.reviewWorkload),
      ]),
      [1],
    ),
    table(
      'Decided cases only',
      ['Strategy', 'Precision', 'Recall', 'F1', 'Specificity', 'Accuracy', 'Balanced accuracy'],
      rows.map(([s, m]) => [
        strategyName(s.id),
        share(m.decisive.precision),
        share(m.decisive.recall),
        m.decisive.f1?.toFixed(3) ?? 'n/a',
        share(m.decisive.specificity),
        share(m.decisive.accuracy),
        m.decisive.balancedAccuracy?.toFixed(3) ?? 'n/a',
      ]),
    ),
    h('h2', {}, "HealGuard's default mode and strict mode"),
    h(
      'p',
      {},
      'By default an uncertain verdict is reported and the test goes on. Strict mode stops it. The choice moves mistakes from one column to the other.',
    ),
    table(
      'What a test run would do',
      [
        'Strategy',
        'Wrong repairs used, default',
        'Correct repairs stopped, default',
        'Wrong repairs used, strict',
        'Correct repairs stopped, strict',
      ],
      rows
        .filter(([s]) => 'DE'.includes(s.id))
        .map(([s, m]) => [
          strategyName(s.id),
          share(m.operating.lenient.wrongRepairsUsed),
          share(m.operating.lenient.rightRepairsStopped),
          share(m.operating.strict.wrongRepairsUsed),
          share(m.operating.strict.rightRepairsStopped),
        ]),
    ),
    h('h2', {}, "HealGuard's own healing (strategy F)"),
    h(
      'p',
      {},
      'Here HealGuard gets no proposal. It looks for the recorded element itself, so its results are counted per lookup and not in the matrix above.',
    ),
    table(
      'Outcome per lookup',
      [
        'Dataset',
        'Lookups',
        'Right element',
        'Wrong element',
        'Abstained',
        'Rejected, target present',
        'Rejected, target gone',
        'Failed',
      ],
      data.summary.healCounts.map(({ dataset, lookups, counts: c }) => [
        dataset,
        lookups,
        c['accepted-right'],
        c['accepted-wrong'],
        c.abstained,
        c['rejected-target-present'],
        c['rejected-target-gone'],
        c.failed,
      ]),
      [1, 2, 3, 4, 5, 6, 7],
    ),
    sweep(),
    h('h2', {}, 'By category'),
    table(
      `Identity and effect together, ${state.dataset}`,
      ['Category', 'Cases', 'Wrong rejected', 'Correct rejected', 'Uncertain'],
      data.summary.byCategory
        .filter((x) => x.dataset === state.dataset && x.strategy === 'E')
        .map((x) => [
          label(x.category),
          x.metrics.counts.applicable,
          share(x.metrics.overall.detectionRate),
          share(x.metrics.overall.blockedRepairRate),
          share(x.metrics.overall.uncertainRate),
        ]),
      [1],
    ),
    h('h2', {}, 'What the strategies are'),
    h(
      'dl',
      { class: 'facts' },
      strategies().flatMap((s) => [h('dt', {}, strategyName(s.id)), h('dd', {}, s.description)]),
    ),
  ];
}

/** Would other thresholds or margins have helped? Every combination, on the same real scores. */
function sweep() {
  const cells = data.summary.sweep.filter((x) => x.dataset === state.dataset);
  if (!cells.length) return null;
  const margins = [...new Set(cells.map((c) => c.margin))];
  const thresholds = [...new Set(cells.map((c) => c.threshold))];
  const heat = (r) => `background:rgb(var(--heat) / ${(0.55 * (r.value ?? 0)).toFixed(2)})`;
  return h(
    'div',
    {},
    h('h2', {}, 'Other thresholds and margins for strategy B'),
    h(
      'p',
      {},
      'Wrong heals used, then correct heals sent to a person. The upstream setting is threshold 0.5 and margin 0.05; the others are shown for comparison and were not used to pick a setting.',
    ),
    h(
      'div',
      { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Threshold and margin table' },
      h(
        'table',
        {},
        h('caption', {}, 'Darker means more wrong heals used'),
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { scope: 'col' }, 'Threshold'),
            margins.map((m) => h('th', { scope: 'col' }, `Margin ${m}`)),
          ),
        ),
        h(
          'tbody',
          {},
          thresholds.map((t) =>
            h(
              'tr',
              {},
              h('th', { scope: 'row' }, String(t)),
              margins.map((m) => {
                const c = cells.find((x) => x.threshold === t && x.margin === m).metrics;
                return h(
                  'td',
                  { style: heat(c.overall.escapeRate) },
                  `${c.counts.fn} of ${c.counts.incorrect} wrong used, ${c.counts.uncertainCorrect} of ${c.counts.correct} correct held`,
                );
              }),
            ),
          ),
        ),
      ),
    ),
  );
}

function matrixSection() {
  const chosen = data.cases.filter(
    (c) => c.dataset === state.dataset && c.decisions[state.strategy].decision !== 'not-applicable',
  );
  const count = (truth, decision) =>
    chosen.filter((c) => c.truth === truth && c.decisions[state.strategy].decision === decision).length;
  const cell = (truth, decision, outcome) => {
    const id = `${truth}/${decision}`;
    return h(
      'button',
      {
        type: 'button',
        class: 'cell',
        style: colors(outcome),
        'aria-pressed': String(state.cell === id),
        'data-cell': id,
        onclick: () => {
          state.cell = state.cell === id ? null : id;
          render(`[data-cell="${id}"]`);
        },
      },
      h('b', {}, String(count(truth, decision))),
      outcome === 'uncertain' || outcome === 'failed'
        ? OUTCOMES[outcome].name
        : `${OUTCOMES[outcome].name} (${outcome})`,
    );
  };
  const [truth, decision] = state.cell?.split('/') ?? [];
  const drill = chosen.filter((c) => c.truth === truth && c.decisions[state.strategy].decision === decision);
  const usable = strategies()
    .filter((s) => s.id !== 'F')
    .map((s) => [s.id, strategyName(s.id)]);
  return [
    h('h1', {}, 'Confusion matrix'),
    h(
      'p',
      { class: 'lead' },
      'Rejecting a repair is the positive prediction. Cases without a decision stay visible in their own columns.',
    ),
    h(
      'div',
      { class: 'filters' },
      datasetPicker(),
      select('Strategy', state.strategy, usable, (v) => {
        state.strategy = v;
        state.cell = null;
        render();
      }),
    ),
    chosen.length
      ? h(
          'div',
          { class: 'matrix' },
          h('div', { class: 'corner' }),
          ['Rejected', 'Accepted', 'Uncertain', 'Failed'].map((t) => h('div', { class: 'col' }, t)),
          h('div', { class: 'row' }, 'Repair is wrong'),
          cell('incorrect', 'reject', 'TP'),
          cell('incorrect', 'accept', 'FN'),
          cell('incorrect', 'uncertain', 'uncertain'),
          cell('incorrect', 'failed', 'failed'),
          h('div', { class: 'row' }, 'Repair is correct'),
          cell('correct', 'reject', 'FP'),
          cell('correct', 'accept', 'TN'),
          cell('correct', 'uncertain', 'uncertain'),
          cell('correct', 'failed', 'failed'),
        )
      : h(
          'p',
          {},
          'This strategy does not apply to this dataset: its proposals have no Healenium score or no upstream review.',
        ),
    h(
      'div',
      { id: 'drill', 'aria-live': 'polite' },
      state.cell
        ? table(
            `${drill.length} cases`,
            ['Case', 'What was healed', 'Reason'],
            drill.map((c) => [caseLink(c.id), c.title, c.decisions[state.strategy].reason]),
          )
        : h('p', { class: 'kind' }, 'Select a cell to list its cases.'),
    ),
  ];
}

const PAGE = 25;
function filteredCases() {
  const f = state.filters;
  const text = (f.search ?? '').toLowerCase();
  const strategy = f.strategy ?? 'D';
  return data.cases.filter(
    (c) =>
      (!f.dataset || c.dataset === f.dataset) &&
      (!f.category || c.category === f.category) &&
      (!f.truth || c.truth === f.truth) &&
      (!f.outcome || c.decisions[strategy].outcome === f.outcome) &&
      (!f.browser || c.browsers[f.browser]) &&
      (!text ||
        [c.id, c.title, c.method, c.original, c.proposed, c.subcategory, c.target]
          .join(' ')
          .toLowerCase()
          .includes(text)),
  );
}

function scenarios() {
  const f = state.filters;
  const strategy = f.strategy ?? 'D';
  const browser = f.browser || data.summary.manifest.browser.name;
  const set = (name) => (value) => {
    f[name] = value || undefined;
    state.page = 0;
    render();
  };
  const all = (text, values) => [['', text], ...values];
  const columns = [
    ['id', 'Case', (c) => c.id],
    ['title', 'What was healed', (c) => c.title],
    ['dataset', 'Dataset', (c) => c.dataset],
    ['category', 'Category', (c) => c.category],
    ['truth', 'Repair is', (c) => c.truth],
    ['decision', `Strategy ${strategy}`, (c) => c.decisions[strategy].decision],
    ['browser', `Identity / effect, ${browser}`, (c) => c.browsers[browser] ?? ''],
    ['score', 'Healenium score', (c) => c.healenium?.score ?? -1],
  ];
  const read = columns.find(([id]) => id === state.sort)[2];
  const rows = filteredCases().sort((a, b) => {
    const [x, y] = [read(a), read(b)];
    return (typeof x === 'number' ? x - y : x.localeCompare(y)) * (state.down ? -1 : 1);
  });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  state.page = Math.min(state.page, pages - 1);
  const turn = (by) => {
    state.page += by;
    render();
  };
  return [
    h('h1', {}, 'Scenarios'),
    h(
      'div',
      { class: 'filters' },
      field(
        'Search',
        h('input', {
          type: 'search',
          id: 'search',
          value: f.search ?? '',
          placeholder: 'Case, title or locator',
          oninput: (e) => {
            f.search = e.target.value;
            state.page = 0;
            render('#search');
          },
        }),
      ),
      select(
        'Dataset',
        f.dataset ?? '',
        all(
          'All datasets',
          datasets().map((d) => [d, label(d)]),
        ),
        set('dataset'),
      ),
      select(
        'Category',
        f.category ?? '',
        all(
          'All categories',
          [...new Set(data.cases.map((c) => c.category))].sort().map((c) => [c, label(c)]),
        ),
        set('category'),
      ),
      select(
        'Repair is',
        f.truth ?? '',
        all('Correct or wrong', [
          ['correct', 'Correct'],
          ['incorrect', 'Wrong'],
        ]),
        set('truth'),
      ),
      select(
        'Strategy',
        strategy,
        strategies()
          .filter((s) => s.id !== 'F')
          .map((s) => [s.id, strategyName(s.id)]),
        set('strategy'),
      ),
      select(
        'Outcome',
        f.outcome ?? '',
        all('Any outcome', [
          ...Object.entries(OUTCOMES).map(([o, { name }]) => [o, name]),
          ['not-applicable', 'Not applicable'],
        ]),
        set('outcome'),
      ),
      select(
        'Browser',
        f.browser ?? '',
        all(
          'Any browser',
          data.browsers.map((b) => [b.name, browserName(b.name)]),
        ),
        set('browser'),
      ),
      h(
        'button',
        {
          type: 'button',
          class: 'quiet',
          onclick: () => {
            state.filters = {};
            state.page = 0;
            render();
          },
        },
        'Clear',
      ),
    ),
    h('p', { role: 'status', id: 'count' }, `${rows.length} of ${data.cases.length} cases`),
    h(
      'div',
      { class: 'scroll', tabindex: '0', role: 'region', 'aria-label': 'Scenario table' },
      h(
        'table',
        { id: 'cases' },
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            columns.map(([id, text]) =>
              h(
                'th',
                {
                  scope: 'col',
                  'aria-sort': state.sort === id ? (state.down ? 'descending' : 'ascending') : null,
                },
                h(
                  'button',
                  {
                    type: 'button',
                    'data-sort': id,
                    onclick: () => {
                      state.down = state.sort === id && !state.down;
                      state.sort = id;
                      render(`[data-sort="${id}"]`);
                    },
                  },
                  text,
                  state.sort === id ? (state.down ? ' ↓' : ' ↑') : '',
                ),
              ),
            ),
          ),
        ),
        h(
          'tbody',
          {},
          rows.slice(state.page * PAGE, (state.page + 1) * PAGE).map((c) => {
            const { decision, outcome } = c.decisions[strategy];
            return h(
              'tr',
              {},
              h('td', {}, caseLink(c.id)),
              h('td', {}, c.title),
              h('td', {}, c.dataset),
              h('td', {}, label(c.category)),
              h('td', {}, c.truth === 'correct' ? 'Correct' : 'Wrong'),
              h(
                'td',
                {},
                h('span', { class: 'tag' }, OUTCOMES[outcome] ? key(outcome) : null, DECISIONS[decision]),
              ),
              h('td', {}, c.browsers[browser] ?? 'not run'),
              h('td', { class: 'n' }, c.healenium ? c.healenium.score.toFixed(3) : 'none'),
            );
          }),
        ),
      ),
    ),
    h(
      'div',
      { class: 'pager' },
      h('button', { type: 'button', disabled: state.page === 0, onclick: () => turn(-1) }, 'Previous'),
      h('span', {}, `Page ${state.page + 1} of ${pages}`),
      h('button', { type: 'button', disabled: state.page >= pages - 1, onclick: () => turn(1) }, 'Next'),
    ),
  ];
}

function wrongHeals() {
  const escaped = data.cases.filter((c) => c.truth === 'incorrect' && c.decisions.E.decision === 'accept');
  const doubted = data.cases.filter((c) => c.truth === 'incorrect' && c.decisions.E.decision === 'uncertain');
  const real = data.cases.filter((c) => c.truth === 'incorrect' && c.healenium);
  const verdict = (c, s) =>
    h(
      'span',
      { class: 'tag' },
      OUTCOMES[c.decisions[s].outcome] ? key(c.decisions[s].outcome) : null,
      DECISIONS[c.decisions[s].decision],
    );
  return [
    h('h1', {}, 'Wrong heals'),
    h('h2', {}, `The ${real.length} wrong heals Healenium really made`),
    table(
      'Highest score first',
      [
        'Case',
        'What was healed',
        'Score',
        'Runner-up',
        'Threshold and margin',
        'Identity',
        'Identity and effect',
      ],
      real
        .sort((a, b) => b.healenium.score - a.healenium.score)
        .map((c) => [
          caseLink(c.id),
          c.dataset === 'original' ? c.title : `${c.method}: ${c.target}`,
          c.healenium.score.toFixed(3),
          c.healenium.runnerUp?.toFixed(3) ?? 'none',
          verdict(c, 'B'),
          verdict(c, 'D'),
          verdict(c, 'E'),
        ]),
      [2, 3],
    ),
    h('h2', {}, 'Wrong repairs that no HealGuard check rejected'),
    h(
      'p',
      {},
      `${escaped.length} were accepted and ${doubted.length} left uncertain with both checks, over all datasets.`,
    ),
    table(
      'Accepted or uncertain',
      ['Case', 'What was healed', 'Decision', 'Payload comparison', 'Reason'],
      [...escaped, ...doubted].map((c) => [
        caseLink(c.id),
        c.title,
        verdict(c, 'E'),
        c.payload.verdict,
        c.decisions.E.reason,
      ]),
    ),
    h('h2', {}, 'Root causes'),
    h(
      'p',
      {},
      'Every identity verdict that was wrong or open, grouped by the HealGuard rule named in its reason.',
    ),
    table(
      'Identity check',
      ['Repair is', 'Verdict', 'Cause', 'Count', 'Cases'],
      data.rootCauses.map((r) => [
        r.truth === 'correct' ? 'Correct' : 'Wrong',
        r.verdict,
        r.cause,
        r.cases.length,
        h('span', {}, caseLinks(r.cases)),
      ]),
      [3],
    ),
    h('h2', {}, 'Recommendations'),
    data.findings.filter((x) => x.kind === 'recommendation').map(finding),
  ];
}

const STAGES = {
  pageStateMs: 'Open the page and restore its state',
  recordFingerprintMs: 'Record a fingerprint',
  recordEffectMs: 'Record an effect',
  checkIdentityMs: 'Check identity',
  plainActionMs: 'The action alone',
  checkEffectMs: 'The action under the effect check',
  healMs: "HealGuard's own healing",
};
function performanceSection() {
  const parts = [h('h1', {}, 'Performance and repeatability')];
  for (const { manifest: m, stages } of data.performance) {
    const max = Math.max(
      ...Object.values(stages)
        .filter(Boolean)
        .map((d) => d.p95),
    );
    parts.push(
      h('h2', {}, `${browserName(m.browser.name)}: duration of each stage`),
      h(
        'p',
        {},
        `${m.lookups} lookups of the ${m.dataset} dataset, ${m.repeats} repeats, one at a time, on ${m.platform}. Bars show the median.`,
      ),
      h(
        'div',
        { class: 'panel bars' },
        Object.entries(STAGES)
          .filter(([id]) => stages[id])
          .flatMap(([id, name]) => [
            h('div', {}, name),
            h(
              'div',
              {
                class: 'meter',
                ...hover(`${name}: median ${ms(stages[id].median)}, 95th percentile ${ms(stages[id].p95)}`),
              },
              h('i', { style: `width:${(80 * stages[id].median) / max}%` }),
              ms(stages[id].median),
            ),
          ]),
      ),
      table(
        'Same numbers',
        ['Stage', 'Samples', 'Mean', 'Median', '95th percentile', 'Standard deviation'],
        Object.entries(STAGES)
          .filter(([id]) => stages[id])
          .map(([id, name]) => [
            name,
            stages[id].samples,
            ms(stages[id].mean),
            ms(stages[id].median),
            ms(stages[id].p95),
            ms(stages[id].sd),
          ]),
        [1, 2, 3, 4, 5],
      ),
    );
    if (stages.plainActionMs && stages.checkEffectMs) {
      parts.push(
        h(
          'p',
          {},
          `At the median the effect check adds ${ms(stages.checkEffectMs.median - stages.plainActionMs.median)} to an action. HealGuard waits 300 ms for the page to settle by default, which is most of it.`,
        ),
      );
    }
  }
  if (!data.performance.length) parts.push(h('p', {}, 'No performance run in this result set.'));
  parts.push(
    h('h2', {}, 'Browsers and repeats'),
    table(
      'Each browser recorded its own baseline',
      ['Browser', 'Cases', 'Repeats', 'Same verdicts in every repeat', 'Verdicts that differ from Chromium'],
      data.browsers.map((b) => [
        `${browserName(b.name)} ${b.version}`,
        b.cases,
        b.repeats,
        b.repeats > 1 ? `${b.consistency.consistent} of ${b.consistency.cases}` : 'one run only',
        b.differsFromMain.length ? h('span', {}, caseLinks(b.differsFromMain)) : 'none',
      ]),
      [1, 2],
    ),
  );
  if (data.live) {
    const { original, extended, unreviewed } = data.live.comparison;
    parts.push(
      h('h2', {}, 'Live Healenium against the recording'),
      table(
        `Live run of ${data.live.startedAt.slice(0, 10)}`,
        ['Check', 'Result'],
        [
          [
            'Original heals with the same element',
            `${original.filter((o) => o.sameElement).length} of ${original.length}`,
          ],
          [
            'Original heals with the same scores',
            `${original.filter((o) => o.sameScores).length} of ${original.length}`,
          ],
          ['New heals nobody has reviewed', String(unreviewed.length)],
          ['Lookups on the benchmark pages healed', `${extended.healed} of ${extended.lookups}`],
          [
            'Of those, different from the recording',
            extended.changedSinceRecording
              ? String(extended.changedSinceRecording.length)
              : 'nothing recorded before',
          ],
        ],
      ),
    );
  } else
    parts.push(
      h('p', {}, 'This result set has no live Healenium run; the Healenium proposals are the recorded ones.'),
    );
  return parts;
}

const finding = (f) =>
  h(
    'article',
    { class: 'panel' },
    h('h3', {}, f.title),
    h('p', {}, rich(f.text)),
    f.cases.length ? h('p', { class: 'kind' }, 'Cases: ', caseLinks(f.cases)) : null,
  );
function findingsSection() {
  const group = (kind, title, intro) => [
    h('h2', {}, title),
    h('p', {}, intro),
    data.findings.filter((f) => f.kind === kind).map(finding),
  ];
  return [
    h('h1', {}, 'Research findings'),
    group('finding', 'Findings', 'Measured in this run.'),
    group('hypothesis', 'Hypotheses', 'Fits the evidence, not proven.'),
    group('recommendation', 'Recommendations', 'Judgement, based on the findings.'),
    group('limitation', 'Limitations', 'What these results cannot show.'),
    h('h2', {}, 'Reproduce it'),
    h(
      'pre',
      { class: 'panel' },
      h(
        'code',
        {},
        'git clone https://github.com/niranjankagri/self-healing-locator-benchmark\ncd self-healing-locator-benchmark\nnpm ci\nnpm run setup\nnpm run benchmark\nnpm run report\nnpm run report:serve',
      ),
    ),
  ];
}

function downloads() {
  const files = [
    ['report.html', 'This dashboard as one file, without screenshots'],
    ['results.csv', 'One line per case and strategy'],
    ['summary.json', 'Decisions and metrics'],
    ['BENCHMARK_RESULTS.md', 'Result tables in Markdown'],
    ['dashboard.json', 'The data behind this page'],
    ...data.browsers.map((b) => [
      `raw-recorded-${b.name}.json`,
      `Raw results, ${browserName(b.name)}: fingerprints, effects, requests, timings`,
    ]),
    ...(data.live ? [['raw-live-chromium.json', 'Raw results of the live Healenium run']] : []),
  ];
  return [
    h('h1', {}, 'Downloads'),
    table(
      'Files of this run',
      ['File', 'Contents'],
      files.map(([name, text]) => [h('a', { href: `data/${name}`, download: true }, name), text]),
    ),
  ];
}

// ---------- evidence ----------

function openCase(id) {
  const c = byId(id);
  const dialog = $('#detail');
  const shot = (file, text) =>
    file &&
    h(
      'figure',
      {},
      h('img', { src: `screenshots/${file}`, alt: text, loading: 'lazy', width: 1280, height: 900 }),
      h('figcaption', {}, text),
    );
  const list = (items) => (items?.length ? items.join('; ') : 'none');
  const pair = (caption, before, after) =>
    table(
      caption,
      ['Property', 'Original release', 'Modified release'],
      Object.keys(before)
        .filter((k) => before[k] || after[k])
        .map((k) => {
          const changed = before[k] !== after[k];
          return [
            k,
            before[k] || '(empty)',
            h(
              'span',
              { class: changed ? 'changed' : null },
              after[k] || '(empty)',
              changed ? ' (changed)' : '',
            ),
          ];
        }),
    );
  const effect = (e) => ({
    requests: list(e.requests),
    'page change': e.urlChange ?? 'none',
    dialogs: list(e.dialogs),
    'element counts': JSON.stringify(e.domDelta),
    focus: e.focusRole ?? 'nothing',
    'form values changed': String(e.valueChanges),
  });
  const content = [
    h('button', { type: 'button', class: 'quiet close', onclick: () => dialog.close() }, 'Close'),
    h('h2', { id: 'detail-title', style: 'margin-top:0' }, `${c.id}: ${c.title}`),
    h(
      'p',
      {},
      h('strong', {}, c.truth === 'correct' ? 'The repair is correct. ' : 'The repair is wrong. '),
      c.justification,
    ),
    h(
      'div',
      { class: 'shots' },
      shot(c.shots?.original, 'Original release, with the target of the test'),
      shot(c.shots?.modified, 'Modified release, with the proposed and the expected element'),
    ),
    h('h3', {}, 'Locators'),
    h(
      'dl',
      { class: 'facts' },
      [
        ['Business target', c.target],
        ['Page object method', c.method],
        ['Original', h('code', {}, c.original)],
        ['Proposed', h('code', {}, c.proposed)],
        ['Expected', c.expected ? h('code', {}, c.expected) : 'none, the target was removed'],
        [
          'Proposal by',
          {
            synthetic: 'written by hand for this benchmark',
            'healenium-recorded': 'Healenium, recorded run',
            'healenium-live': 'Healenium, live run',
          }[c.source],
        ],
        ['Elements it matches', String(c.matches)],
        ['Steps', c.steps.join('. ')],
      ].flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]),
    ),
    table(
      'Decisions',
      ['Strategy', 'Decision', 'Reason'],
      Object.entries(c.decisions)
        .filter(([, d]) => d.decision !== 'not-applicable')
        .map(([s, d]) => [
          strategyName(s),
          h('span', { class: 'tag' }, key(d.outcome), DECISIONS[d.decision]),
          d.reason,
        ]),
    ),
    c.healenium
      ? table(
          "Healenium's ranking",
          ['Score', 'Element'],
          c.healenium.candidates.map((x) => [x.score.toFixed(3), h('code', {}, x.element)]),
          [0],
        )
      : null,
    c.before && c.after
      ? [
          h('h3', {}, 'What HealGuard recorded and saw'),
          pair('Recorded and actual fingerprint', c.before, c.after),
        ]
      : null,
    c.effect
      ? [
          h('h3', {}, `Effect of the action: ${c.effect.verdict}`),
          h('p', {}, list(c.effect.reasons)),
          c.effect.before && c.effect.after
            ? pair('Recorded and actual effect', effect(c.effect.before), effect(c.effect.after))
            : null,
        ]
      : null,
    h('h3', {}, `Payload comparison by this benchmark: ${c.payload.verdict}`),
    h('p', {}, h('code', {}, list(c.payload.reasons))),
    c.observation?.text !== null && c.observation?.text !== undefined
      ? h('p', {}, 'Text the test would read: ', h('code', {}, c.observation.text))
      : null,
    h('h3', {}, 'Browsers'),
    h(
      'p',
      {},
      Object.entries(c.browsers)
        .map(([b, v]) => `${browserName(b)}: ${v ?? 'not run'}`)
        .join(' · '),
    ),
  ];
  dialog.replaceChildren(...content.flat(Infinity).filter(Boolean));
  dialog.showModal();
  dialog.scrollTop = 0;
}

// ---------- shell ----------

const SECTIONS = {
  overview: ['Overview', overview],
  strategies: ['Strategies', strategySection],
  matrix: ['Confusion matrix', matrixSection],
  scenarios: ['Scenarios', scenarios],
  'wrong-heals': ['Wrong heals', wrongHeals],
  performance: ['Performance', performanceSection],
  findings: ['Findings', findingsSection],
  downloads: ['Downloads', downloads],
};
const current = () => (location.hash.slice(1) in SECTIONS ? location.hash.slice(1) : 'overview');

/** Draws the current section. `focus` keeps the keyboard where it was after a control redraws its own section. */
function render(focus) {
  const id = current();
  $('#nav').replaceChildren(
    ...Object.entries(SECTIONS).map(([key, [name]]) =>
      h('li', {}, h('a', { href: `#${key}`, 'aria-current': key === id ? 'page' : null }, name)),
    ),
  );
  const caret = document.activeElement?.selectionStart;
  $('#content').replaceChildren(...SECTIONS[id][1]().flat(Infinity).filter(Boolean));
  document.title = `${SECTIONS[id][0]} - Self-healing locator benchmark`;
  if (typeof focus === 'string') {
    const element = $(focus);
    element?.focus();
    if (typeof caret === 'number') element?.setSelectionRange?.(caret, caret);
  }
}

const THEMES = ['system', 'light', 'dark'];
function applyTheme(theme) {
  if (theme === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  $('#theme').textContent = `Theme: ${theme}`;
}
let theme = localStorage.getItem('theme') ?? 'system';
applyTheme(theme);
$('#theme').addEventListener('click', () => {
  theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  localStorage.setItem('theme', theme);
  applyTheme(theme);
});

async function load() {
  const embedded = $('#embedded-data');
  if (embedded) return JSON.parse(embedded.textContent);
  const response = await fetch('data/dashboard.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

try {
  data = await load();
  render();
  window.addEventListener('hashchange', () => {
    render();
    window.scrollTo(0, 0);
    $('#content').focus();
  });
} catch (error) {
  $('#loading').textContent =
    `The results could not be loaded (${error.message}). They are also in data/BENCHMARK_RESULTS.md.`;
}
