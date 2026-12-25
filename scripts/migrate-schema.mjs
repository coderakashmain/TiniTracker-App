#!/usr/bin/env node
/**
 * scripts/migrate-schema.mjs — Idempotent schema migration runner.
 *
 * Runs automatically before `npm run dev` and `npm start` (predev / prestart
 * hooks in package.json), outside the Next.js server process. It is safe to run
 * any number of times; each change is guarded or idempotent.
 *
 *  - Creates DB_NAME if it does not exist.
 *  - On an empty database it does nothing: the server creates all tables from
 *    the current models on first boot (sequelize.sync).
 *  - On an existing database it brings older tables up to the current schema,
 *    then adds any column a Sequelize model defines that its table is missing
 *    (using the model's type/null/default). Existing columns are never dropped
 *    or changed by that step; it exits non-zero if a column cannot be added.
 *
 * Manual usage:
 *   npm run migrate:schema
 *
 * Env variables (read from .env.local):
 *   DB_HOST, DB_PORT, DB_USER, DB_PASS, DB_NAME
 *   DB_SOCKET (optional Unix socket path, e.g. /tmp/mysql.sock)
 */
import { createRequire } from 'module';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ── Load .env.local ───────────────────────────────────────────────────────────
function loadEnv() {
  try {
    const envPath = resolve(__dirname, '../.env.local');
    const lines = readFileSync(envPath, 'utf-8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const idx = trimmed.indexOf('=');
      if (idx === -1) continue;
      const key = trimmed.slice(0, idx).trim();
      const val = trimmed.slice(idx + 1).trim().replace(/^["']|["']$/g, '');
      if (!process.env[key]) process.env[key] = val;
    }
  } catch {
    // .env.local is optional — env vars may already be set
  }
}
loadEnv();

const require = createRequire(import.meta.url);
const mysql = require('mysql2/promise');

const DB_NAME = process.env.DB_NAME || process.env.MYSQL_DATABASE || 'tinitracker';

function connOptions() {
  const opts = {
    user:     process.env.DB_USER || process.env.MYSQL_USER || 'root',
    // DB_PASS is what the app itself reads (lib/db/sequelize.js).
    password: process.env.DB_PASS ?? process.env.DB_PASSWORD ?? process.env.MYSQL_PASSWORD ?? '',
  };
  // Use a Unix socket only when one is configured explicitly, or when DB_HOST is
  // localhost and the classic macOS socket exists. Otherwise TCP (always on Windows).
  const defaultSock = '/tmp/mysql.sock';
  const socketPath = process.env.DB_SOCKET
    || (process.env.DB_HOST === 'localhost' && existsSync(defaultSock) ? defaultSock : null);
  if (socketPath) {
    opts.socketPath = socketPath;
  } else {
    opts.host = process.env.DB_HOST || 'localhost';
    opts.port = Number(process.env.DB_PORT) || 3306;
  }
  return opts;
}

/**
 * Connect to DB_NAME, creating the database first if it does not exist.
 * Tries the database directly first so a user without CREATE privilege still
 * works when the database is already there.
 */
async function getConn() {
  const opts = connOptions();
  try {
    return await mysql.createConnection({ ...opts, database: DB_NAME });
  } catch (err) {
    if (err.code !== 'ER_BAD_DB_ERROR') throw err;
  }
  const admin = await mysql.createConnection(opts);
  try {
    await admin.query(
      `CREATE DATABASE IF NOT EXISTS \`${DB_NAME.replace(/`/g, '``')}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
    console.log(`✅ Created database \`${DB_NAME}\``);
  } finally {
    await admin.end();
  }
  return mysql.createConnection({ ...opts, database: DB_NAME });
}

async function tableExists(conn, table) {
  const [rows] = await conn.query('SHOW TABLES LIKE ?', [table]);
  return rows.length > 0;
}

/** Check if a column exists, run DDL if not. Returns true if the DDL ran. */
async function addColumnIfMissing(conn, table, column, ddl) {
  if (!(await tableExists(conn, table))) {
    console.log(`  ⏭  ${table} does not exist yet (created by the server on first boot)`);
    return false;
  }
  const [rows] = await conn.query(`SHOW COLUMNS FROM \`${table}\` LIKE '${column}';`);
  if (rows.length === 0) {
    await conn.query(ddl);
    console.log(`  ✅ Added column ${table}.${column}`);
    return true;
  }
  console.log(`  ⏭  ${table}.${column} already exists`);
  return false;
}

/** Check if an index exists, run DDL if not. */
async function addIndexIfMissing(conn, table, indexName, ddl) {
  if (!(await tableExists(conn, table))) {
    console.log(`  ⏭  ${table} does not exist yet (created by the server on first boot)`);
    return false;
  }
  const [rows] = await conn.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = '${indexName}';`);
  if (rows.length === 0) {
    await conn.query(ddl);
    console.log(`  ✅ Added index ${indexName} on ${table}`);
    return true;
  }
  console.log(`  ⏭  Index ${indexName} on ${table} already exists`);
  return false;
}

/**
 * Compare every Sequelize model with its table and add any column the model
 * defines but the table is missing, using the model's own type/default/null
 * settings. Tables that do not exist are left to the server's sequelize.sync().
 * Never drops or changes existing columns. Sets a non-zero exit code if a
 * column could not be added, so a deploy does not silently run on a broken schema.
 */
async function addMissingModelColumns() {
  // lib/db/models uses ESM syntax in a package without "type": "module"; Node
  // >= 20.19 / 22.12 detects that and warns. Silence only that one warning.
  const emitWarning = process.emitWarning;
  process.emitWarning = (w, ...rest) => {
    const code = typeof rest[0] === 'object' ? rest[0]?.code : rest[1];
    if (code === 'MODULE_TYPELESS_PACKAGE_JSON') return;
    return emitWarning.call(process, w, ...rest);
  };

  let sequelize;
  try {
    ({ sequelize } = await import('../lib/db/models/index.js'));
  } catch (err) {
    console.log(`  ⚠️  Could not load models (${err.message}); skipping model column check.`);
    return;
  } finally {
    process.emitWarning = emitWarning;
  }

  const qi = sequelize.getQueryInterface();
  let added = 0;
  const failed = [];
  try {
    for (const model of Object.values(sequelize.models)) {
      const table = model.getTableName();
      const tableName = typeof table === 'string' ? table : table.tableName;
      let existing;
      try {
        existing = await qi.describeTable(tableName);
      } catch {
        continue; // table does not exist yet: created by sequelize.sync() on boot
      }
      for (const [name, attr] of Object.entries(model.getAttributes())) {
        const column = attr.field || name;
        if (existing[column] || attr.primaryKey) continue;
        // Foreign keys and unique indexes are deliberately not added here: on a
        // table that already has rows they can fail or need a data fix first.
        const def = { type: attr.type, allowNull: attr.allowNull !== false };
        const dv = attr.defaultValue;
        // JS-side defaults (DataTypes.NOW, UUIDV4, functions) have no SQL DEFAULT.
        if (dv !== undefined && typeof dv !== 'function' && !(dv && typeof dv === 'object' && dv.key)) {
          def.defaultValue = dv;
        }
        try {
          await qi.addColumn(tableName, column, def);
          console.log(`  ✅ Added column ${tableName}.${column}`);
          added++;
        } catch (err) {
          console.log(`  ❌ Could not add ${tableName}.${column}: ${err.message}`);
          failed.push(`${tableName}.${column}`);
        }
      }
    }
  } finally {
    await sequelize.close();
  }

  if (failed.length) {
    console.log(`  ❌ ${failed.length} column(s) still missing: ${failed.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log(added ? `  ✅ ${added} column(s) added from models` : '  ⏭  all model columns present');
  }
}

async function run() {
  const conn = await getConn();
  console.log('✅ Connected to MySQL\n');

  try {
    // Fresh database: the server creates every table from the current models on
    // first boot (sequelize.sync), so there is nothing to migrate yet.
    const [tables] = await conn.query('SHOW TABLES');
    if (tables.length === 0) {
      console.log('ℹ️  Empty database — tables will be created by the server on first boot. Nothing to migrate.\n');
      return;
    }

    // ── Phase 1–3: roles.role VARCHAR(64) ────────────────────────────────────
    console.log('--- users.role VARCHAR(64) ---');
    await conn.query(
      "ALTER TABLE users MODIFY COLUMN role VARCHAR(64) NOT NULL DEFAULT 'staff';"
    ).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 3: patient_type ENUM ────────────────────────────────────────────
    console.log('--- patients.patient_type ENUM ---');
    await conn.query(
      "ALTER TABLE patients MODIFY COLUMN patient_type ENUM('pregnant','immunization','both') NOT NULL;"
    ).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 3 / Step 12: delivery clinical fields ───────────────────────────
    console.log('--- patients delivery fields ---');
    await addColumnIfMissing(conn, 'patients', 'delivery_mode',  "ALTER TABLE patients ADD COLUMN delivery_mode  VARCHAR(30)    NULL");
    await addColumnIfMissing(conn, 'patients', 'birth_weight',   "ALTER TABLE patients ADD COLUMN birth_weight   DECIMAL(5,2)   NULL");
    await addColumnIfMissing(conn, 'patients', 'apgar_1min',     "ALTER TABLE patients ADD COLUMN apgar_1min     INT            NULL");
    await addColumnIfMissing(conn, 'patients', 'apgar_5min',     "ALTER TABLE patients ADD COLUMN apgar_5min     INT            NULL");
    await addColumnIfMissing(conn, 'patients', 'delivery_notes', "ALTER TABLE patients ADD COLUMN delivery_notes TEXT           NULL");

    // ── Phase 4 / Step 14: patient_history event_type ENUM ───────────────────
    console.log('--- patient_history.event_type ENUM ---');
    await conn.query(
      "ALTER TABLE patient_history MODIFY COLUMN event_type ENUM('stage_visited','stage_skipped','stage_rescheduled','edd_updated','delivery_recorded','hospital_transferred','patient_edited','patient_status_changed','note_added') NOT NULL;"
    ).catch(e => console.log('  ⚠️ ', e.message));

    // ── Step 12: unique (patient_id, stage_template_id) index ─────────────────
    console.log('--- patient_stages unique index ---');
    await addIndexIfMissing(
      conn, 'patient_stages', 'patient_stage_unique',
      'ALTER TABLE patient_stages ADD UNIQUE INDEX patient_stage_unique (patient_id, stage_template_id);'
    );

    // ── patients.whatsapp_number: one phone can belong to several patients ────
    console.log('--- patients.whatsapp_number not unique ---');
    if (await tableExists(conn, 'patients')) {
      await addIndexIfMissing(
        conn, 'patients', 'patients_whatsapp_idx',
        'ALTER TABLE patients ADD INDEX patients_whatsapp_idx (whatsapp_number);'
      );
      const [unique] = await conn.query(
        "SHOW INDEX FROM patients WHERE Column_name = 'whatsapp_number' AND Non_unique = 0;"
      );
      for (const { Key_name: name } of unique) {
        await conn.query(`ALTER TABLE patients DROP INDEX \`${name}\`;`);
        console.log(`  ✅ Dropped unique index ${name}`);
      }
      if (!unique.length) console.log('  ⏭  no unique index');
    }

    // ── Phase 4: app_notifications.event_type ENUM ────────────────────────────
    console.log('--- app_notifications.event_type ENUM ---');
    await conn.query(
      "ALTER TABLE app_notifications MODIFY COLUMN event_type ENUM('patient_registered','visit_marked','stage_skipped','stage_rescheduled','delivery_recorded','edd_updated','batch_run','patient_edited','platform_announcement','subscription_upgraded','subscription_rejected','transfer_requested','transfer_answered') NOT NULL;"
    ).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 4: notifications actor attribution ──────────────────────────────
    console.log('--- notifications sent_by columns ---');
    await addColumnIfMissing(conn, 'notifications', 'sent_by',      'ALTER TABLE notifications ADD COLUMN sent_by      INT          NULL');
    await addColumnIfMissing(conn, 'notifications', 'sent_by_name', 'ALTER TABLE notifications ADD COLUMN sent_by_name VARCHAR(100) NULL');

    // ── Phase 4: system_configs timezone + cron tracking ─────────────────────
    console.log('--- system_configs new columns ---');
    await addColumnIfMissing(conn, 'system_configs', 'timezone',            "ALTER TABLE system_configs ADD COLUMN timezone            VARCHAR(64)  NOT NULL DEFAULT 'Asia/Kolkata'");
    await addColumnIfMissing(conn, 'system_configs', 'last_batch_run_date', 'ALTER TABLE system_configs ADD COLUMN last_batch_run_date  VARCHAR(10)  NULL');
    await addColumnIfMissing(conn, 'system_configs', 'last_batch_run_at',   'ALTER TABLE system_configs ADD COLUMN last_batch_run_at    DATETIME     NULL');

    // ── Phase 5: subscriptions.billing_cycle column ───────────────────────────
    console.log('--- subscriptions.billing_cycle ---');
    await addColumnIfMissing(
      conn, 'subscriptions', 'billing_cycle',
      "ALTER TABLE subscriptions ADD COLUMN billing_cycle VARCHAR(20) NOT NULL DEFAULT 'monthly';"
    );

    // ── Phase 5: derive billing cycle from legacy plan names ──────────────────
    console.log('--- subscriptions billing_cycle data migration ---');
    await conn.query(`
      UPDATE subscriptions
      SET billing_cycle = CASE
        WHEN plan = 'monthly'                             THEN 'monthly'
        WHEN plan = 'quarterly'                           THEN 'quarterly'
        WHEN plan IN ('yearly','annual','custom','migrated') THEN 'yearly'
        WHEN billing_cycle IN ('monthly','quarterly','yearly') THEN billing_cycle
        ELSE 'monthly'
      END
    `).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 5: rewrite legacy plan names to canonical values ────────────────
    console.log('--- subscriptions plan data migration ---');
    await conn.query(`
      UPDATE subscriptions
      SET plan = CASE
        WHEN plan = 'monthly'                             THEN 'starter'
        WHEN plan = 'quarterly'                           THEN 'professional'
        WHEN plan IN ('yearly','annual','custom','migrated') THEN 'enterprise'
        WHEN plan IN ('free_trial','starter','professional','enterprise') THEN plan
        ELSE 'professional'
      END
    `).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 5: subscription_requests billing_cycle enum expansion ───────────
    console.log('--- subscription_requests billing_cycle enum ---');
    // Only needed while the legacy 'annual' value is still in the enum; skipping
    // it otherwise avoids rebuilding the table on every run.
    const [bcCol] = await conn.query("SHOW COLUMNS FROM subscription_requests LIKE 'billing_cycle'")
      .catch(() => [[]]);
    if (bcCol.length && /'annual'/.test(bcCol[0].Type)) {
      await conn.query(
        "ALTER TABLE subscription_requests MODIFY COLUMN billing_cycle ENUM('monthly','quarterly','annual','yearly') NOT NULL DEFAULT 'monthly';"
      ).catch(e => console.log('  ⚠️ ', e.message));
      await conn.query(
        "UPDATE subscription_requests SET billing_cycle='yearly' WHERE billing_cycle='annual';"
      ).catch(e => console.log('  ⚠️ ', e.message));
      await conn.query(
        "ALTER TABLE subscription_requests MODIFY COLUMN billing_cycle ENUM('monthly','quarterly','yearly') NOT NULL DEFAULT 'monthly';"
      ).catch(e => console.log('  ⚠️ ', e.message));
    } else {
      console.log('  ⏭  already canonical');
    }

    // ── Phase 5: subscription_requests plan migration ─────────────────────────
    console.log('--- subscription_requests plan data migration ---');
    await conn.query(`
      UPDATE subscription_requests
      SET requested_plan = CASE
            WHEN requested_plan = 'monthly'    THEN 'starter'
            WHEN requested_plan = 'quarterly'  THEN 'professional'
            WHEN requested_plan IN ('yearly','annual','custom','migrated') THEN 'enterprise'
            WHEN requested_plan IN ('free_trial','starter','professional','enterprise') THEN requested_plan
            ELSE 'professional'
          END,
          current_plan = CASE
            WHEN current_plan = 'monthly'    THEN 'starter'
            WHEN current_plan = 'quarterly'  THEN 'professional'
            WHEN current_plan IN ('yearly','annual','custom','migrated') THEN 'enterprise'
            WHEN current_plan IN ('free_trial','starter','professional','enterprise') THEN current_plan
            ELSE 'free_trial'
          END
    `).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 5: patient_stages.skip_reason TEXT ──────────────────────────────
    console.log('--- patient_stages.skip_reason TEXT ---');
    await conn.query(
      'ALTER TABLE patient_stages MODIFY COLUMN skip_reason TEXT;'
    ).catch(e => console.log('  ⚠️ ', e.message));

    // ── Phase 5: users.force_password_change column ───────────────────────────
    console.log('--- users.force_password_change ---');
    await addColumnIfMissing(
      conn, 'users', 'force_password_change',
      'ALTER TABLE users ADD COLUMN force_password_change TINYINT(1) NOT NULL DEFAULT 0;'
    );

    // ── Block flags (User.is_blocked, Hospital.is_blocked) ───────────────────
    console.log('--- is_blocked columns ---');
    await addColumnIfMissing(
      conn, 'users', 'is_blocked',
      'ALTER TABLE users ADD COLUMN is_blocked TINYINT(1) NULL DEFAULT 0;'
    );
    await addColumnIfMissing(
      conn, 'hospitals', 'is_blocked',
      'ALTER TABLE hospitals ADD COLUMN is_blocked TINYINT(1) NOT NULL DEFAULT 0;'
    );

    // ── Catch-all: add any other column a model defines but the table lacks ──
    console.log('--- columns from Sequelize models ---');
    await addMissingModelColumns();

    console.log('\n🎉 Schema migration complete!\n');
  } finally {
    await conn.end();
  }
}

run().catch(err => {
  console.error('❌ Migration failed:', err.message);
  process.exit(1);
});

