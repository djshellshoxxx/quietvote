// A fictional, in-memory interaction demo. No election service or cryptography.
const seeds = [
  { id: 'workshop', question: 'What should we improve in our shared workshop?', method: 'Single choice', open: true,
    options: ['Repair tools', 'Accessible workbench', 'Materials library'], counts: [8, 5, 4] },
  { id: 'policy', question: 'Adopt a repair-first purchasing policy?', method: 'Yes / no', open: true,
    options: ['Yes', 'No'], counts: [14, 4] },
  { id: 'gathering', question: 'Which day works for our community gathering?', method: 'Single choice', open: false,
    options: ['Saturday', 'Sunday', 'Friday'], counts: [10, 8, 6] },
];
const freshDecisions = () => seeds.map((item) => ({ ...item, options: [...item.options], counts: [...item.counts], vote: null }));
let decisions = freshDecisions();
let filter = 'all';
let nextId = 1;
let returnFocus = null;
let focusAfterClose = null;
const $ = (selector) => document.querySelector(selector);
const dialog = $('#demo-dialog');
const content = $('#dialog-content');
const search = $('#decision-search');
const notice = $('#status');

function element(tag, className = '', text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = String(text);
  return node;
}
function button(label, className, action) {
  const node = element('button', `button ${className}`, label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}
function announce(message) {
  notice.textContent = message;
}
function totals(decision) {
  const counts = decision.counts.map((count, index) => count + (decision.vote === index ? 1 : 0));
  return { counts, sample: decision.counts.reduce((sum, count) => sum + count, 0), total: counts.reduce((sum, count) => sum + count, 0) };
}
function participation(decision) {
  const { sample } = totals(decision);
  return `${sample} sample votes${decision.vote === null ? '' : ' + 1 local demo vote'} · 24 sample members`;
}
function heading(text) {
  const title = element('h2', '', text);
  title.id = 'dialog-title';
  title.tabIndex = -1;
  return title;
}
function showContent(nodes, trigger) {
  content.replaceChildren(...nodes);
  if (!dialog.open) {
    returnFocus = trigger instanceof HTMLElement ? trigger : document.activeElement;
    dialog.showModal();
  }
  $('#dialog-title').focus();
}
function closeDialog() { dialog.close(); }
$('#dialog-close').addEventListener('click', closeDialog);
dialog.addEventListener('close', () => {
  const fallback = $('nav [data-view][aria-current="page"]') || $('[data-action="try-vote"]');
  const destination = focusAfterClose && document.getElementById(focusAfterClose);
  const target = destination || (returnFocus?.isConnected && returnFocus.getClientRects().length ? returnFocus : fallback);
  if (destination) destination.tabIndex = -1;
  target?.focus();
  returnFocus = null;
  focusAfterClose = null;
});

function resultsContent(decision) {
  const section = element('div', 'sample-results');
  const { counts, total } = totals(decision);
  section.append(element('p', 'sample-notice', 'Illustrative sample results · not a verified election result'));
  section.append(element('p', 'result-summary', participation(decision)));
  decision.options.forEach((option, index) => {
    const row = element('div', 'result-row');
    row.dataset.optionIndex = String(index);
    const top = element('div', 'result-label');
    top.append(element('span', '', option), element('span', 'result-count', counts[index]));
    const meter = element('meter', 'result-track');
    meter.min = 0;
    meter.max = Math.max(total, 1);
    meter.value = counts[index];
    meter.setAttribute('aria-label', `${option}: ${counts[index]} of ${total} sample and local demo votes`);
    row.append(top, meter);
    section.append(row);
  });
  if (!total) section.append(element('p', 'hint', 'No sample votes yet. Try this decision to add one local demo vote.'));
  return section;
}

function showResults(decision, trigger, recorded = false) {
  const actions = element('div', 'dialog-actions');
  if (decision.open) actions.append(button(decision.vote === null ? 'Try this vote' : 'Change demo vote', 'secondary', () => choose(decision)));
  actions.append(button('Done', 'primary', closeDialog));
  showContent([
    heading(recorded ? 'Demo vote recorded' : 'Sample results'),
    element('p', 'dialog-question', decision.question),
    ...(recorded ? [element('p', 'hint', 'Your choice changed this page’s local preview. Nothing was submitted to an election service.')] : []),
    resultsContent(decision),
    element('p', 'hint', 'Reload or reset the demo to remove local demo votes and restore the sample data.'),
    actions,
  ], trigger);
}

function choose(decision, trigger, selected = decision.vote) {
  if (!decision.open) { showResults(decision, trigger); return; }
  const form = element('form');
  const fieldset = element('fieldset', 'choices');
  fieldset.append(element('legend', '', 'Choose one option'));
  const review = element('button', 'button primary', 'Review my choice');
  review.type = 'submit';
  review.disabled = selected === null;
  decision.options.forEach((option, index) => {
    const label = element('label', `choice${selected === index ? ' choice-selected' : ''}`);
    const input = element('input');
    input.type = 'radio';
    input.name = 'demo-choice';
    input.value = String(index);
    input.checked = selected === index;
    input.addEventListener('change', () => {
      selected = index;
      review.disabled = false;
      for (const item of fieldset.querySelectorAll('.choice')) item.classList.toggle('choice-selected', item === label);
    });
    label.append(input, element('span', '', option));
    fieldset.append(label);
  });
  const actions = element('div', 'dialog-actions');
  actions.append(button('Cancel', 'secondary', closeDialog), review);
  form.append(fieldset, actions);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (selected !== null && Number.isInteger(selected) && selected >= 0 && selected < decision.options.length) showReview(decision, selected);
  });
  showContent([
    heading('Try a demo ballot'),
    element('p', 'dialog-question', decision.question),
    element('p', 'hint', 'Choose, review, then record a local demo vote. This is a fictional decision.'),
    form,
  ], trigger);
}

function showReview(decision, selected) {
  const actions = element('div', 'dialog-actions');
  const record = button('Record demo vote', 'primary', () => {
    if (record.disabled || !decision.open) return;
    record.disabled = true;
    decision.vote = selected;
    render();
    announce('Demo vote recorded in this page. Sample results updated.');
    showResults(decision, undefined, true);
  });
  actions.append(button('Edit my choice', 'secondary', () => choose(decision, undefined, selected)), record);
  showContent([
    heading('Review your demo choice'),
    element('p', 'dialog-question', decision.question),
    element('div', 'selection-review', decision.options[selected]),
    element('p', 'hint', decision.vote === null
      ? 'Recording adds one local demo vote to the sample results. This walkthrough does not encrypt or submit a real ballot.'
      : 'Recording replaces your previous local demo vote. It does not add a second vote.'),
    actions,
  ]);
}

function decisionCard(decision) {
  const card = element('article', 'decision-card');
  card.dataset.decisionId = decision.id;
  const top = element('div', 'decision-top');
  top.append(element('span', `badge ${decision.open ? 'badge-open' : 'badge-closed'}`, decision.open ? 'Open demo' : 'Closed sample'));
  if (decision.vote !== null) top.append(element('span', 'badge badge-voted', 'Demo vote recorded'));
  card.append(top, element('h3', 'decision-title', decision.question),
    element('p', 'decision-description', `${decision.method} · Cedar Grove Cooperative`),
    element('p', 'decision-meta', participation(decision)));
  const actions = element('div', 'decision-footer');
  if (decision.open) actions.append(button(decision.vote === null ? 'Try this vote' : 'Change demo vote', 'primary', (event) => choose(decision, event.currentTarget)));
  actions.append(button('View sample results', 'secondary', (event) => showResults(decision, event.currentTarget)));
  card.append(actions);
  return card;
}

function render() {
  const term = search.value.trim().toLowerCase();
  const visible = decisions.filter((decision) => (filter === 'all' || (filter === 'open') === decision.open)
    && [decision.question, ...decision.options].join(' ').toLowerCase().includes(term));
  const list = $('#decision-list');
  list.replaceChildren(...visible.map(decisionCard));
  if (!visible.length) list.append(element('p', 'empty-state', 'No matching decisions. Try another search or filter.'));
  const openCount = decisions.filter((decision) => decision.open).length;
  $('#open-count').textContent = String(openCount);
  const navCount = $('.nav-count');
  if (navCount) navCount.textContent = `${openCount} open`;
  $('#closed-count').textContent = String(decisions.filter((decision) => !decision.open).length);
  for (const control of document.querySelectorAll('[data-filter]')) {
    control.setAttribute('aria-pressed', String(control.dataset.filter === filter));
  }
  $('#results-list').replaceChildren(...decisions.map((decision) => {
    const card = element('article', 'decision-card');
    card.dataset.resultId = decision.id;
    card.append(element('span', `badge ${decision.open ? 'badge-open' : 'badge-closed'}`, decision.open ? 'Open demo' : 'Closed sample'),
      element('h3', 'decision-title', decision.question), resultsContent(decision));
    return card;
  }));
}

function createDecision(trigger) {
  const form = element('form');
  form.noValidate = true;
  const inputs = [];
  const field = (labelText, maxLength, required) => {
    const wrap = element('div', 'field');
    const input = element('input');
    input.type = 'text';
    input.id = `create-field-${inputs.length}`;
    input.maxLength = maxLength;
    input.required = required;
    input.autocomplete = 'off';
    const label = element('label', '', labelText);
    label.htmlFor = input.id;
    wrap.append(label, input);
    inputs.push(input);
    form.append(wrap);
    return input;
  };
  const question = field('Question', 120, true);
  const options = [field('Option 1', 80, true), field('Option 2', 80, true), field('Option 3 (optional)', 80, false), field('Option 4 (optional)', 80, false)];
  const error = element('p', 'error');
  error.id = 'create-error';
  error.setAttribute('role', 'alert');
  const actions = element('div', 'dialog-actions');
  const submit = element('button', 'button primary', 'Create demo decision');
  submit.type = 'submit';
  actions.append(button('Cancel', 'secondary', closeDialog), submit);
  form.append(error, actions);
  const invalid = (input, message) => {
    input.setAttribute('aria-invalid', 'true');
    input.setAttribute('aria-describedby', error.id);
    error.textContent = message;
    input.focus();
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    for (const input of inputs) { input.removeAttribute('aria-invalid'); input.removeAttribute('aria-describedby'); }
    error.textContent = '';
    const title = question.value.trim();
    if (!title || title.length > 120) return invalid(question, 'Enter a question between 1 and 120 characters.');
    const labels = [];
    const seen = new Set();
    for (const input of options) {
      const label = input.value.trim();
      if (!label && !input.required) continue;
      if (!label || label.length > 80) return invalid(input, 'Enter an option between 1 and 80 characters. The first two options are required.');
      const key = label.normalize('NFKC').toLowerCase();
      if (seen.has(key)) return invalid(input, 'Use a different label for each option.');
      seen.add(key);
      labels.push(label);
    }
    submit.disabled = true;
    decisions.unshift({ id: `local-${nextId++}`, question: title, method: 'Single choice', open: true, options: labels, counts: labels.map(() => 0), vote: null });
    search.value = '';
    filter = 'all';
    render();
    navigate('decisions');
    focusAfterClose = 'decisions-title';
    closeDialog();
    announce('Local demo decision created. It is available only in this page and will be removed on reload or reset.');
  });
  showContent([
    heading('Create a demo decision'),
    element('p', 'hint', 'Try a fictional question with 2–4 options. Single choice only. Use sample text, without personal information.'),
    element('p', 'sample-notice', 'Local preview only · disappears on reload or reset'),
    form,
  ], trigger);
}

function about(trigger) {
  const source = element('a', '', 'Explore the QuietVote source');
  source.href = 'https://github.com/djshellshoxxx/quietvote';
  const actions = element('div', 'dialog-actions');
  actions.append(button('Got it', 'primary', closeDialog));
  showContent([
    heading('About this demo'),
    element('p', 'sample-notice', 'Experimental · DEMO — not for real votes'),
    element('p', '', 'This is a concept walkthrough with fictional decisions and sample counts. Demo choices and custom questions stay in this page’s memory and disappear on reload or reset.'),
    element('p', '', 'The demo does not run a real election, encrypt ballots, verify eligibility, or perform cryptographic verification. Sample results are illustrative.'),
    element('p', '', 'GitHub Pages serves the site and may receive ordinary web requests. The demo has no analytics and sends no choices to an election service.'),
    source, actions,
  ], trigger);
}

function route(focusHeading = false) {
  const requested = location.hash.slice(1);
  const view = ['overview', 'decisions', 'results', 'process'].includes(requested) ? requested : 'overview';
  $('#overview-intro').hidden = view !== 'overview';
  $('#decision-section').hidden = view !== 'overview' && view !== 'decisions';
  $('#results-section').hidden = view !== 'results';
  $('#process-section').hidden = view !== 'process';
  for (const link of document.querySelectorAll('[data-view]')) {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (focusHeading) {
    const target = document.getElementById({ overview: 'welcome-title', decisions: 'decisions-title', results: 'results-title', process: 'process-title' }[view]);
    target.tabIndex = -1;
    target.focus();
  }
}
function navigate(view) {
  if (location.hash === `#${view}`) route(true);
  else location.hash = view;
}
for (const control of document.querySelectorAll('[data-filter]')) control.addEventListener('click', () => {
  filter = control.dataset.filter;
  render();
  announce(`${$('#decision-list').querySelectorAll('.decision-card').length} matching demo decisions.`);
});
search.addEventListener('input', render);
for (const control of document.querySelectorAll('[data-action]')) control.addEventListener('click', (event) => {
  const trigger = event.currentTarget;
  switch (control.dataset.action) {
    case 'try-vote': choose(decisions.find((decision) => decision.id === 'workshop'), trigger); break;
    case 'create': createDecision(trigger); break;
    case 'reset':
      decisions = freshDecisions(); nextId = 1; filter = 'all'; search.value = ''; render();
      if (dialog.open) closeDialog();
      announce('Demo reset. Sample decisions restored and local demo votes removed.');
      break;
    case 'about': about(trigger); break;
    case 'process': navigate('process'); break;
  }
});
$('.skip-link')?.addEventListener('click', (event) => { event.preventDefault(); $('#main').focus(); });
window.addEventListener('hashchange', () => route(true));
render();
route();
