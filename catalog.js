export const catalogSchema = `
  CREATE TABLE IF NOT EXISTS catalog_items (
    assignment INTEGER PRIMARY KEY REFERENCES assignments(id),
    source_assignment INTEGER NOT NULL,
    visibility TEXT NOT NULL CHECK(visibility IN ('free','paid','pro')),
    price INTEGER NOT NULL CHECK(price>=0),
    currency TEXT NOT NULL,
    listed INTEGER NOT NULL DEFAULT 1 CHECK(listed IN (0,1))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS catalog_one_listing_per_assignment
    ON catalog_items(source_assignment) WHERE listed=1;
  CREATE TABLE IF NOT EXISTS catalog_plan (
    id INTEGER PRIMARY KEY CHECK(id=1),
    price INTEGER NOT NULL CHECK(price>0),
    currency TEXT NOT NULL,
    duration_days INTEGER NOT NULL CHECK(duration_days>0),
    payment_instructions TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS catalog_orders (
    id INTEGER PRIMARY KEY,
    student INTEGER NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK(kind IN ('item','pro')),
    item INTEGER REFERENCES catalog_items(assignment),
    title TEXT NOT NULL,
    price INTEGER NOT NULL CHECK(price>0),
    currency TEXT NOT NULL,
    duration_days INTEGER,
    status TEXT NOT NULL CHECK(status IN ('initiated','pending','approved','rejected','refunded')),
    reference TEXT NOT NULL DEFAULT '',
    payment_instructions TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    expires_at INTEGER,
    CHECK((kind='item' AND item IS NOT NULL AND duration_days IS NULL) OR
          (kind='pro' AND item IS NULL AND duration_days>0))
  );
  CREATE UNIQUE INDEX IF NOT EXISTS catalog_one_item_checkout
    ON catalog_orders(student,item) WHERE kind='item' AND status IN ('initiated','pending','approved');
  CREATE UNIQUE INDEX IF NOT EXISTS catalog_one_pro_checkout
    ON catalog_orders(student) WHERE kind='pro' AND status IN ('initiated','pending');
  CREATE INDEX IF NOT EXISTS catalog_student_pro
    ON catalog_orders(student,expires_at) WHERE kind='pro' AND status='approved';
`;

const itemColumns = `
  ci.assignment AS id, ci.source_assignment AS sourceAssignment, a.title, a.kind, a.level,
  json_array_length(a.keys) AS questions, ci.visibility, ci.price, ci.currency, ci.listed
`;

const orderColumns = `
  o.id, o.student, u.name AS studentName, u.email AS studentEmail, o.kind, o.item AS itemId, o.title, o.price, o.currency,
  o.duration_days AS durationDays, o.status, o.reference, o.payment_instructions AS paymentInstructions,
  o.created_at AS createdAt, o.decided_at AS decidedAt, o.expires_at AS expiresAt
`;

const planColumns = `
  price, currency, duration_days AS durationDays, payment_instructions AS paymentInstructions
`;

const dayMs = 24 * 60 * 60 * 1000;
const visibilityTypes = ['free', 'paid', 'pro'];

const itemShape = ({ listed, access, ...row }) => ({
  ...row, listed: Boolean(listed), ...(access === undefined ? {} : { access: Boolean(access) })
});

// The principal and time are parameters shared by the listing and assignment-access queries.
const accessChecks = `
  SELECT ci.assignment,
    EXISTS (SELECT 1 FROM catalog_orders o WHERE o.student=?1 AND o.item=ci.assignment AND o.status='approved') AS purchased,
    EXISTS (SELECT 1 FROM submissions s WHERE s.student=?1 AND s.assignment=ci.assignment) OR
      EXISTS (SELECT 1 FROM reading_attempts r WHERE r.student=?1 AND r.assignment=ci.assignment) AS started,
    EXISTS (SELECT 1 FROM catalog_orders o WHERE o.student=?1 AND o.kind='pro'
      AND o.status='approved' AND o.expires_at>?2) AS pro_active
  FROM catalog_items ci
`;

const hasAccess = `
  (p.purchased OR p.started OR (ci.listed=1 AND (ci.visibility='free' OR (ci.visibility='pro' AND p.pro_active))))
`;

export function createCatalog({ database, run, all, get, fail }) {
  function requireId(id) {
    if (!Number.isSafeInteger(id) || id < 1) fail(400, 'Invalid identifier.');
  }

  function requirePrice(price, currency) {
    if (!Number.isSafeInteger(price) || price < 1 || price > 1000000000 || typeof currency !== 'string' ||
      !Intl.supportedValuesOf('currency').includes(currency)) {
      fail(400, 'Enter a whole price from 1 to 1,000,000,000 and a valid three-letter currency code.');
    }
  }

  function paymentReference(value) {
    const reference = typeof value === 'string' ? value.trim() : '';
    if (!reference || reference.length > 120 || /[\u0000-\u001f\u007f]/.test(reference)) {
      fail(400, 'Enter a payment reference of up to 120 characters.');
    }
    return reference;
  }

  async function readOrder(id, student) {
    return get(`SELECT ${orderColumns} FROM catalog_orders o JOIN users u ON u.id=o.student
      WHERE o.id=? AND (? IS NULL OR o.student=?)`, id, student ?? null, student ?? null);
  }

  async function plan() {
    return (await get(`SELECT ${planColumns} FROM catalog_plan WHERE id=1`)) ?? null;
  }

  async function paymentInstructions() {
    return (await plan())?.paymentInstructions ?? '';
  }

  return {
    plan,
    paymentInstructions,
    async configurePlan({ price, currency, durationDays, paymentInstructions: instructions }) {
      requirePrice(price, currency);
      if (!Number.isSafeInteger(durationDays) || durationDays < 1 || durationDays > 366) {
        fail(400, 'Enter a Pro duration from 1 to 366 days.');
      }
      if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > 2000)) {
        fail(400, 'Enter payment instructions up to 2,000 characters.');
      }
      await run(`
        INSERT INTO catalog_plan(id,price,currency,duration_days,payment_instructions)
        VALUES (1,?,?,?,COALESCE(?, ''))
        ON CONFLICT(id) DO UPDATE SET price=excluded.price,currency=excluded.currency,duration_days=excluded.duration_days,
          payment_instructions=COALESCE(?,catalog_plan.payment_instructions)
      `, price, currency, durationDays, instructions?.trim() ?? null, instructions?.trim() ?? null);
      return plan();
    },

    async publish(ownerId, sourceId, { visibility, price, currency }) {
      requireId(ownerId);
      requireId(sourceId);
      if (!visibilityTypes.includes(visibility)) fail(400, 'Choose Free, Paid, or Pro access.');
      if (visibility === 'paid') requirePrice(price, currency);
      else {
        price = 0;
        currency = 'UZS';
      }
      const [clone] = await database().batch([
        {
          sql: `INSERT INTO assignments(teacher,kind,title,prompt,due,level,keys,pdf,audio,audio_type)
            SELECT NULL,kind,title,prompt,NULL,level,keys,pdf,audio,audio_type FROM assignments
            WHERE id=? AND teacher=? AND NOT EXISTS (
              SELECT 1 FROM catalog_items WHERE source_assignment=? AND listed=1
            )`,
          args: [sourceId, ownerId, sourceId],
        },
        {
          sql: `INSERT INTO catalog_items(assignment,source_assignment,visibility,price,currency)
            SELECT last_insert_rowid(),?,?,?,? WHERE changes()=1`,
          args: [sourceId, visibility, price, currency],
        },
      ], 'write');
      if (!clone.rowsAffected) {
        if (!await get('SELECT 1 FROM assignments WHERE id=? AND teacher=?', sourceId, ownerId)) {
          fail(404, 'Source assignment not found.');
        }
        fail(409, 'This assignment is already listed. Unpublish it before publishing another snapshot.');
      }
      const snapshot = await get(`SELECT ${itemColumns} FROM catalog_items ci JOIN assignments a ON a.id=ci.assignment
        WHERE ci.assignment=?`, Number(clone.lastInsertRowid));
      return itemShape(snapshot);
    },

    async unpublish(id) {
      requireId(id);
      const result = await run('UPDATE catalog_items SET listed=0 WHERE assignment=?', id);
      if (!result.rowsAffected) fail(404, 'Catalog item not found.');
      return { id, listed: false };
    },

    async adminItems() {
      return (await all(`SELECT ${itemColumns} FROM catalog_items ci JOIN assignments a ON a.id=ci.assignment
        ORDER BY ci.listed DESC, ci.assignment DESC`)).map(itemShape);
    },

    async list(student) {
      const rows = await all(`WITH privileges AS (${accessChecks})
        SELECT ${itemColumns}, ${hasAccess} AS access
        FROM catalog_items ci JOIN assignments a ON a.id=ci.assignment JOIN privileges p ON p.assignment=ci.assignment
        WHERE ci.listed=1 OR p.purchased OR p.started ORDER BY ci.listed DESC, ci.assignment DESC`, student, Date.now());
      return rows.map(({ sourceAssignment, ...row }) => itemShape(row));
    },

    async access(student, assignment) {
      const row = await get(`WITH privileges AS (${accessChecks})
        SELECT ${hasAccess} AS access FROM catalog_items ci JOIN privileges p ON p.assignment=ci.assignment
        WHERE ci.assignment=?3`, student, Date.now(), assignment);
      return Boolean(row?.access);
    },

    async assignmentIds(student) {
      const rows = await all(`WITH privileges AS (${accessChecks})
        SELECT ci.assignment FROM catalog_items ci JOIN privileges p ON p.assignment=ci.assignment WHERE ${hasAccess}`,
      student, Date.now());
      return rows.map(row => row.assignment);
    },

    async proAccess(student) {
      const row = await get(`SELECT MAX(expires_at) AS expiresAt FROM catalog_orders
        WHERE student=? AND kind='pro' AND status='approved'`, student);
      return { active: (row.expiresAt ?? 0) > Date.now(), expiresAt: row.expiresAt };
    },

    async createOrder(student, { kind, itemId, price, currency, reference: payment }) {
      requireId(student);
      requirePrice(price, currency);
      if (!['item', 'pro'].includes(kind)) fail(400, 'Choose a catalog item or Pro.');
      const now = Date.now();
      const reference = payment === undefined || payment === '' ? '' : paymentReference(payment);
      const status = reference ? 'pending' : 'initiated';
      const quote = kind === 'item'
        ? `SELECT ci.assignment AS item, a.title, ci.price, ci.currency, NULL AS duration_days,
            COALESCE((SELECT payment_instructions FROM catalog_plan WHERE id=1),'') AS payment_instructions
          FROM catalog_items ci JOIN assignments a ON a.id=ci.assignment
          WHERE ci.assignment=? AND ci.visibility='paid' AND ci.listed=1`
        : `SELECT NULL AS item, 'Walker IELTS Pro' AS title, price, currency, duration_days, payment_instructions
          FROM catalog_plan WHERE id=1 AND NOT EXISTS (
            SELECT 1 FROM catalog_orders WHERE student=? AND kind='pro' AND status='approved' AND expires_at>?
          )`;
      if (kind === 'item') requireId(itemId);
      const parameters = kind === 'item' ? [itemId] : [student, now];
      const result = await run(`
        INSERT OR IGNORE INTO catalog_orders(student,kind,item,title,price,currency,duration_days,status,reference,payment_instructions,created_at)
        SELECT ?,?,quote.item,quote.title,quote.price,quote.currency,quote.duration_days,?,?,quote.payment_instructions,?
        FROM (${quote}) quote
        WHERE quote.price=? AND quote.currency=? AND quote.payment_instructions<>''
          AND EXISTS (SELECT 1 FROM users WHERE id=? AND role='student')
      `, student, kind, status, reference, now, ...parameters, price, currency, student);
      if (!result.rowsAffected) {
        if (!await paymentInstructions()) fail(503, 'Payment instructions are unavailable. Contact the school for help.');
        fail(409, 'This order already exists, you already have access, or pricing or availability changed. Refresh and try again.');
      }
      return readOrder(Number(result.lastInsertRowid), student);
    },

    async submitPayment(student, id, { reference }) {
      requireId(id);
      const result = await run(`UPDATE catalog_orders SET reference=?, status='pending'
        WHERE id=? AND student=? AND status='initiated'`, paymentReference(reference), id, student);
      if (!result.rowsAffected) fail(409, 'This checkout is no longer awaiting a payment reference.');
      return readOrder(id, student);
    },

    async studentOrders(student) {
      return all(`SELECT ${orderColumns} FROM catalog_orders o JOIN users u ON u.id=o.student
        WHERE o.student=? ORDER BY o.id DESC`, student);
    },

    async adminOrders() {
      return all(`SELECT ${orderColumns} FROM catalog_orders o JOIN users u ON u.id=o.student ORDER BY o.id DESC`);
    },

    async decideOrder(id, { action }) {
      requireId(id);
      const transitions = {
        approve: { status: 'approved', from: ['pending'] },
        reject: { status: 'rejected', from: ['initiated', 'pending'] },
        refund: { status: 'refunded', from: ['approved'] },
      };
      if (!Object.hasOwn(transitions, action)) fail(400, 'Select Approve, Reject, or Refund.');
      const transition = transitions[action];
      const now = Date.now();
      const result = await run(`
        UPDATE catalog_orders SET status=?, decided_at=?,
          expires_at=CASE WHEN kind='pro' AND ?='approved' THEN ?+duration_days*? ELSE expires_at END
        WHERE id=? AND status IN (${transition.from.map(() => '?').join(',')})
      `, transition.status, now, transition.status, now, dayMs, id, ...transition.from);
      if (!result.rowsAffected) fail(409, 'This order cannot move to that status. Refresh and try again.');
      return readOrder(id);
    },
  };
}
