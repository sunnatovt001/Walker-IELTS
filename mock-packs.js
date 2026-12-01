import { randomUUID } from 'node:crypto';
import { readCdPrompt } from './reading.js';

export const mockPackSchema = `
  CREATE TABLE IF NOT EXISTS mock_packs (
    id INTEGER PRIMARY KEY,
    creation_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS mock_pack_slots (
    pack INTEGER NOT NULL REFERENCES mock_packs(id),
    position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 4),
    source INTEGER NOT NULL REFERENCES catalog_items(assignment),
    assignment INTEGER NOT NULL UNIQUE REFERENCES assignments(id),
    duration_minutes INTEGER NOT NULL CHECK(duration_minutes>0),
    PRIMARY KEY(pack,position)
  );
  CREATE TABLE IF NOT EXISTS mock_pack_attempts (
    pack INTEGER NOT NULL REFERENCES mock_packs(id),
    student INTEGER NOT NULL REFERENCES users(id),
    started_at INTEGER NOT NULL,
    PRIMARY KEY(pack,student)
  );
  CREATE TABLE IF NOT EXISTS mock_pack_stage_timers (
    assignment INTEGER NOT NULL REFERENCES mock_pack_slots(assignment),
    student INTEGER NOT NULL REFERENCES users(id),
    deadline INTEGER NOT NULL,
    PRIMARY KEY(assignment,student)
  );
`;

// These durations are Walker IELTS platform mock timings.
const stages = [
  { kind: 'Listening', duration: 40 },
  { kind: 'Reading', duration: 60 },
  { kind: 'Writing', duration: 60 },
  { kind: 'Speaking', duration: 15 },
];

const validId = id => Number.isSafeInteger(id) && id > 0;

const stageFields = `
  sl.pack AS packId, sl.assignment AS assignmentId, sl.position, sl.duration_minutes AS durationMinutes,
  a.kind, a.title, t.deadline, s.assignment IS NOT NULL AS submitted,
  p.student IS NOT NULL AS started,
  NOT EXISTS (
    SELECT 1 FROM mock_pack_slots prev
    WHERE prev.pack=sl.pack AND prev.position<sl.position AND NOT EXISTS (
      SELECT 1 FROM submissions previous WHERE previous.assignment=prev.assignment AND previous.student=?1
    )
  ) AS ready
`;

const stageJoins = `
  FROM mock_pack_slots sl JOIN assignments a ON a.id=sl.assignment
  LEFT JOIN mock_pack_attempts p ON p.pack=sl.pack AND p.student=?1
  LEFT JOIN mock_pack_stage_timers t ON t.assignment=sl.assignment AND t.student=?1
  LEFT JOIN submissions s ON s.assignment=sl.assignment AND s.student=?1
`;

function stageShape({ submitted, started, ready, ...stage }, now) {
  return { ...stage, submitted: Boolean(submitted), locked: !started || !ready,
    expired: stage.deadline !== null && stage.deadline <= now && !submitted };
}

export function createMockPacks({ database, run, get, all, fail }) {
  async function packRows(student, includeAll, id = null) {
    const rows = await all(`
      SELECT ${stageFields}, pck.title AS packTitle, sl.source AS sourceId
      ${stageJoins} JOIN mock_packs pck ON pck.id=sl.pack
      WHERE (?2 OR p.student IS NOT NULL) AND (?3 IS NULL OR pck.id=?3)
      ORDER BY pck.id DESC, sl.position
    `, student, Number(includeAll), id);
    const packs = new Map();
    const now = Date.now();
    for (const { packTitle, sourceId, ...row } of rows) {
      if (!packs.has(row.packId)) {
        packs.set(row.packId, { id: row.packId, title: packTitle, started: Boolean(row.started), stages: [] });
      }
      const stage = stageShape(row, now);
      if (student === null) stage.sourceId = sourceId;
      packs.get(row.packId).stages.push(stage);
    }
    return [...packs.values()].map(pack => ({
      ...pack,
      completed: pack.stages.every(stage => stage.submitted),
      currentStage: pack.started ? pack.stages.find(stage => !stage.submitted) ?? null : null,
    }));
  }

  async function stageRow(student, assignment) {
    return get(`SELECT ${stageFields} ${stageJoins} WHERE sl.assignment=?2`, student, assignment);
  }

  return {
    adminList: () => packRows(null, true),

    async create({ title, items }) {
      if (typeof title !== 'string' || !title.trim() || title.trim().length > 180 ||
          !Array.isArray(items) || items.length !== stages.length || !items.every(validId) ||
          new Set(items).size !== stages.length) {
        fail(400, 'Enter a pack title and choose one Pro test per skill.');
      }
      const sourceRows = await all(`
        SELECT a.id,a.kind,CASE WHEN a.kind='Reading' THEN a.prompt END AS readingPrompt
        FROM catalog_items ci JOIN assignments a ON a.id=ci.assignment
        WHERE ci.listed=1 AND ci.visibility='pro' AND ci.assignment IN (?,?,?,?)
      `, ...items);
      const sources = new Map(sourceRows.map(row => [row.id, row]));
      for (const [index, stage] of stages.entries()) {
        const source = sources.get(items[index]);
        if (source?.kind !== stage.kind || (stage.kind === 'Reading' && readCdPrompt(source.readingPrompt)?.length !== 3)) {
          fail(400, 'Choose listed Pro tests in Listening, CD Reading, Writing, and Speaking order.');
        }
      }
      const creationKey = randomUUID();
      const statements = [{
        sql: `INSERT INTO mock_packs(creation_key,title)
          SELECT ?,? WHERE (
            SELECT COUNT(*) FROM catalog_items WHERE listed=1 AND visibility='pro' AND assignment IN (?,?,?,?)
          )=4`,
        args: [creationKey, title.trim(), ...items],
      }];
      for (const [index, stage] of stages.entries()) {
        statements.push({
          sql: `INSERT INTO assignments(teacher,kind,title,prompt,due,level,keys,pdf,audio,audio_type)
            SELECT NULL,kind,title,prompt,NULL,level,keys,pdf,audio,audio_type FROM assignments
            WHERE id=? AND EXISTS (SELECT 1 FROM mock_packs WHERE creation_key=?)`,
          args: [items[index], creationKey],
        }, {
          sql: `INSERT INTO mock_pack_slots(pack,position,source,assignment,duration_minutes)
            SELECT id,?,?,last_insert_rowid(),? FROM mock_packs WHERE creation_key=? AND changes()=1`,
          args: [index + 1, items[index], stage.duration, creationKey],
        });
      }
      const [result] = await database().batch(statements, 'write');
      if (!result.rowsAffected) fail(409, 'The selected Pro catalog changed. Refresh and try again.');
      return (await packRows(null, true, Number(result.lastInsertRowid)))[0];
    },

    list: (student, proActive) => packRows(student, proActive),

    async start(student, packId, proActive) {
      if (!validId(packId)) fail(400, 'Invalid mock pack.');
      if (proActive) {
        await run(`
          INSERT OR IGNORE INTO mock_pack_attempts(pack,student,started_at)
          SELECT id,?,? FROM mock_packs WHERE id=? AND EXISTS (SELECT 1 FROM users WHERE id=? AND role='student')
        `, student, Date.now(), packId, student);
      }
      const [pack] = await packRows(student, false, packId);
      if (!pack) {
        if (proActive) fail(404, 'Mock pack not found.');
        fail(403, 'An active Pro plan is required to start a full mock.');
      }
      return pack;
    },

    async stageAccess(student, assignment) {
      const row = await stageRow(student, assignment);
      return Boolean(row?.started && (row.submitted || (row.ready && row.deadline !== null)));
    },

    async stageState(student, assignment) {
      const row = await stageRow(student, assignment);
      return row?.started && (row.ready || row.submitted) ? stageShape(row, Date.now()) : null;
    },

    async beginStage(student, assignment) {
      const row = await stageRow(student, assignment);
      if (!row?.started || !row.ready) fail(409, 'Finish the previous stages before starting this stage.');
      if (!row.submitted && row.deadline === null) {
        await run(`
          INSERT OR IGNORE INTO mock_pack_stage_timers(assignment,student,deadline)
          SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM submissions WHERE assignment=? AND student=?)
        `, assignment, student, Date.now() + row.durationMinutes * 60_000, assignment, student);
      }
      return stageShape(await stageRow(student, assignment), Date.now());
    },
  };
}
