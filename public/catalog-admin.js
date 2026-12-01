const currency = 'UZS';
const dateTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
const skills = ['Listening', 'Reading', 'Writing', 'Speaking'];
const visibilityLabels = { free: 'Free', paid: 'Individual purchase', pro: 'Pro Full Pack' };
const writingCriteria = ['Task achievement / response', 'Coherence and cohesion', 'Lexical resource', 'Grammatical range and accuracy'];

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);

function formatMoney(price, code = currency) {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(price);
}

function formatTime(value) {
  if (value == null || value === '') return '';
  const date = new Date(typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value);
  return Number.isNaN(date.getTime()) ? '' : dateTime.format(date);
}

function renderPublishForm(assignments, items) {
  const listedSources = new Set(items.filter(item => item.listed).map(item => String(item.sourceAssignment)));
  const eligible = assignments.filter(assignment => skills.includes(assignment.kind) && !listedSources.has(String(assignment.id)));
  if (!eligible.length) return '<p class="help">No unpublished assignments are available.</p>';
  return '<form data-catalog-action="publish">' +
    '<label>Assignment<select name="sourceId" aria-label="Assignment" required><option value="">Choose an assignment</option>' +
    eligible.map(assignment => '<option value="' + escapeHtml(assignment.id) + '">' +
      escapeHtml(assignment.kind + ' · ' + assignment.title) + '</option>').join('') + '</select></label>' +
    '<label>Catalog access<select name="visibility" aria-label="Catalog access"><option value="free">Free</option>' +
    '<option value="paid">Individual purchase</option><option value="pro">Pro Full Pack</option></select></label>' +
    '<div data-catalog-price hidden><label>Item price (UZS)<input name="price" type="number" min="1" max="1000000000" step="1" required disabled></label></div>' +
    '<div class="admin-actions"><button type="submit" class="btn accent">Publish to catalog</button></div></form>';
}

function renderListings(items) {
  if (!items.length) return '<p class="empty">No catalog listings yet.</p>';
  return items.map(item => {
    const visibility = visibilityLabels[item.visibility] || item.visibility;
    const terms = item.visibility === 'paid' ? visibility + ' · ' + formatMoney(item.price, item.currency) : visibility;
    return '<article class="row"><div class="grow"><strong>' + escapeHtml(item.title) + '</strong><small>' +
      escapeHtml([item.kind, terms, item.listed ? 'Listed' : 'Unlisted'].filter(Boolean).join(' · ')) + '</small></div>' +
      (item.listed ? '<form data-catalog-action="unpublish" data-id="' + escapeHtml(item.id) + '">' +
        '<button type="submit" class="btn light" aria-label="Unlist ' + escapeHtml(item.title) + '">Unlist</button></form>' : '') +
      '</article>';
  }).join('');
}

function renderProForm(plan, paymentInstructions) {
  return '<form data-catalog-action="plan">' +
    '<label>Pro price (UZS)<input name="price" type="number" min="1" max="1000000000" step="1" value="' +
    escapeHtml(plan?.price) + '" required></label>' +
    '<label>Access period (days)<input name="durationDays" type="number" min="1" max="366" step="1" value="' +
    escapeHtml(plan?.durationDays) + '" required></label>' +
    '<label>Payment instructions for students<textarea name="paymentInstructions" maxlength="2000">' +
    escapeHtml(paymentInstructions) + '</textarea></label>' +
    '<p class="help">Explain how students can pay and share their order reference. Payments are verified manually.</p>' +
    '<div class="admin-actions"><button type="submit" class="btn accent">Save Pro pricing</button></div></form>';
}

function renderOrders(orders) {
  if (!orders.length) return '<p class="empty">No payment orders yet.</p>';
  return orders.map(order => {
    const reference = order.reference || '#' + order.id;
    const title = order.title || (order.kind === 'pro' ? 'Pro Full Pack' : 'Practice pack');
    const created = formatTime(order.createdAt);
    const expires = formatTime(order.expiresAt);
    const metadata = [reference, order.studentName || 'Student', order.studentEmail, formatMoney(order.price, order.currency), created];
    if (order.durationDays) metadata.push(order.durationDays + ' days');
    if (expires) metadata.push('Access ends ' + expires);
    const action = (value, label, style = 'light') => '<button type="submit" class="btn ' + style + '" value="' + value +
      '" aria-label="' + label + ' ' + escapeHtml(reference) + '">' + label + '</button>';
    const awaitingDecision = ['initiated', 'pending'].includes(order.status);
    const actions = awaitingDecision
      ? (order.status === 'pending' ? action('approve', 'Approve payment', 'accent') : '') + action('reject', 'Reject order')
      : order.status === 'approved' ? action('refund', 'Record refund') : '';
    return '<article class="row admin-assignment"><div class="grow"><strong>' + escapeHtml(title) + '</strong>' +
      '<small>' + escapeHtml(metadata.filter(Boolean).join(' · ')) + '</small></div>' +
      '<span class="pill' + (awaitingDecision ? ' pending' : '') + '">' + escapeHtml(order.status) + '</span>' +
      (actions ? '<form class="admin-actions" data-catalog-action="order" data-id="' + escapeHtml(order.id) + '">' + actions + '</form>' : '') +
      '</article>';
  }).join('');
}

function renderReviews(reviews) {
  if (!reviews.length) return '<p class="empty">No Writing or Speaking submissions yet.</p>';
  return reviews.map(review => {
    const writing = review.kind === 'Writing';
    const submissionPath = 'admin/catalog/' + encodeURIComponent(review.assignment) + '/reviews/' + encodeURIComponent(review.student);
    const response = writing
      ? '<div class="prompt">' + escapeHtml(review.response) + '</div>'
      : review.hasAudio ? '<audio controls preload="none" src="/api/' + submissionPath + '/audio"></audio>' : '<p class="help">No audio available.</p>';
    let criteria = review.criteria;
    if (typeof criteria === 'string') {
      try { criteria = JSON.parse(criteria); }
      catch { criteria = null; }
    }
    const bandField = (name, label, value) => '<label>' + label + '<input type="number" name="' + name +
      '" min="0" max="9" step="0.5" value="' + escapeHtml(value) + '" required></label>';
    const fields = writing
      ? writingCriteria.map((label, index) => bandField('criterion-' + index, label, criteria?.[index])).join('')
      : bandField('band', 'Speaking band', review.band);
    return '<details class="cd-editor"><summary>' + escapeHtml([review.title, review.studentName || 'Student', review.kind,
      review.band == null ? 'Awaiting review' : 'Band ' + review.band].join(' · ')) + '</summary>' + response +
      '<form data-catalog-action="review" data-path="' + submissionPath + '" data-kind="' + escapeHtml(review.kind) + '">' + fields +
      '<label>Feedback for the student<textarea name="feedback" maxlength="10000">' + escapeHtml(review.feedback) +
      '</textarea></label><div class="admin-actions"><button type="submit" class="btn accent">Save review</button></div></form></details>';
  }).join('');
}

function renderMockPacks(items, packs) {
  const options = skills.map(kind => items.filter(item => item.listed && item.visibility === 'pro' && item.kind === kind));
  const list = packs.length ? '<ul>' + packs.map(pack => '<li>' + escapeHtml(pack.title) + '</li>').join('') + '</ul>' : '';
  if (options.some(group => !group.length)) return list + '<p>Publish one Pro test for each skill to create a pack.</p>';
  return list + '<form data-catalog-action="pack"><label>Pack title<input name="title" maxlength="180" required></label>' +
    skills.map((kind, index) => '<label>' + kind + '<select required name="stage-' + index + '"><option value="">Choose a test</option>' +
      options[index].map(item => '<option value="' + item.id + '">' + escapeHtml(item.title) + '</option>').join('') +
      '</select></label>').join('') + '<button type="submit" class="btn accent">Publish Full Mock</button></form>';
}

export function renderCatalogAdmin({ assignments = [], items = [], plan = null, orders = [], reviews = [], packs = [], paymentInstructions = plan?.paymentInstructions || '' }) {
  return '<details class="cd-editor" open><summary>Catalog listings</summary>' +
    '<p class="help">Publish a copy of a classroom assignment. Students keep access to approved purchases when a listing is unlisted.</p>' +
    renderPublishForm(assignments, items) + '<div class="panel" aria-label="Catalog listings">' + renderListings(items) + '</div></details>' +
    '<details class="cd-editor" open><summary>Pro pricing</summary>' + renderProForm(plan, paymentInstructions) + '</details>' +
    '<details class="cd-editor" open><summary>Manual payment orders</summary>' +
    '<p class="help">Approve only after independently verifying payment. Recording a refund removes access from this order and does not move money.</p>' +
    '<div class="panel" aria-label="Payment orders">' + renderOrders(orders) + '</div></details>' +
    '<details class="cd-editor"><summary>Pro Full Mock packs</summary>' + renderMockPacks(items, packs) + '</details>' +
    '<details class="cd-editor" open><summary>Writing and Speaking reviews</summary>' + renderReviews(reviews) + '</details>';
}

export async function openCatalogAdmin({ api, openModal, assignments }) {
  openModal('Manage practice catalog', '<p role="status" class="help" tabindex="-1" data-catalog-status>Loading catalog…</p>' +
    '<p role="alert" class="error" data-catalog-error hidden></p><div data-catalog-admin></div>', true);
  const view = document.querySelector('[data-catalog-admin]');
  const status = document.querySelector('[data-catalog-status]');
  const alert = document.querySelector('[data-catalog-error]');
  const active = () => view.isConnected && view.closest('dialog')?.open;
  let busy = false;

  function showError(error) {
    alert.textContent = error?.message || 'Unable to complete this action.';
    alert.hidden = false;
  }

  async function load(message = '') {
    busy = true;
    status.textContent = message || 'Loading catalog…';
    status.hidden = false;
    if (message) status.focus({ preventScroll: true });
    view.innerHTML = '';
    alert.hidden = true;
    try {
      const data = await api('admin/catalog');
      if (!active()) return;
      view.innerHTML = renderCatalogAdmin({ ...data, assignments });
      status.hidden = !message;
    } catch (error) {
      if (!active()) return;
      status.hidden = !message;
      showError(error);
      view.innerHTML = '<button type="button" class="btn light" data-catalog-retry>Retry loading catalog</button>';
    } finally {
      busy = false;
    }
  }

  view.addEventListener('click', event => {
    if (!busy && event.target.closest('[data-catalog-retry]')) void load();
  });
  view.addEventListener('change', event => {
    if (event.target.name !== 'visibility') return;
    const price = event.target.form.elements.price;
    price.disabled = event.target.value !== 'paid';
    price.closest('[data-catalog-price]').hidden = price.disabled;
  });
  view.addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.target;
    if (busy) return;

    const data = new FormData(form);
    const operation = form.dataset.catalogAction;
    const id = form.dataset.id;
    let path;
    let payload;
    let message;
    if (operation === 'publish') {
      const visibility = data.get('visibility');
      path = 'admin/catalog';
      payload = { sourceId: Number(data.get('sourceId')), visibility,
        price: visibility === 'paid' ? Number(data.get('price')) : 0, currency };
      message = 'Assignment published to the catalog.';
    } else if (operation === 'pack') {
      path = 'admin/mock-packs';
      payload = { title: String(data.get('title')).trim(), items: skills.map((_, index) => Number(data.get('stage-' + index))) };
      message = 'Full Mock published.';
    } else if (operation === 'plan') {
      path = 'admin/pro-plan';
      payload = { price: Number(data.get('price')), currency, durationDays: Number(data.get('durationDays')),
        paymentInstructions: String(data.get('paymentInstructions')).trim() };
      message = 'Pro pricing saved.';
    } else if (operation === 'unpublish') {
      if (!window.confirm('Unlist this assignment from the catalog? Existing purchases are retained.')) return;
      path = 'admin/catalog/' + encodeURIComponent(id) + '/unpublish';
      payload = {};
      message = 'Assignment unlisted.';
    } else if (operation === 'review') {
      path = form.dataset.path;
      payload = { feedback: String(data.get('feedback')).trim() };
      if (form.dataset.kind === 'Writing') {
        payload.criteria = writingCriteria.map((_, index) => Number(data.get('criterion-' + index)));
      } else {
        payload.band = Number(data.get('band'));
      }
      message = 'Submission review saved.';
    } else if (operation === 'order') {
      const decision = event.submitter?.value;
      if (!['approve', 'reject', 'refund'].includes(decision)) return;
      const prompts = {
        approve: 'Confirm that payment was verified for this order.',
        reject: 'Reject this order?',
        refund: 'Record a refund for this order? Its access will be revoked. No money is moved.'
      };
      if (!window.confirm(prompts[decision])) return;
      path = 'admin/orders/' + encodeURIComponent(id);
      payload = { action: decision };
      message = 'Payment order updated.';
    } else {
      return;
    }

    busy = true;
    alert.hidden = true;
    const buttons = [...view.querySelectorAll('button[type=submit]')];
    buttons.forEach(button => { button.disabled = true; });
    try {
      await api(path, payload);
      if (active()) await load(message);
    } catch (error) {
      if (active()) showError(error);
    } finally {
      busy = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  });
  await load();
}
