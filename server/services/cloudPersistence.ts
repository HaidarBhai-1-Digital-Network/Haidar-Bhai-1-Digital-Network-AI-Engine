import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import pg from 'pg';
import {
  CLOUD_STATE_TABLE_SQL,
  detectProviderLabel,
  getCloudBootState,
  getPgSslConfig,
  resolveDataDir,
} from '../cloudBoot.ts';
import { getDatabase, invalidateAllCaches } from '../db.ts';

const { Pool } = pg;

const BACKUP_FORMAT = 'hb1-full-backup-v1';

// Strict whitelist of persistent tables exported/restored by Admin Backup & Restore.
// Ordered parents-first for readability (FK checks are temporarily disabled inside the import tx).
const BACKUP_TABLES = [
  'company_profile',
  'system_settings',
  'company_knowledge',
  'courses',
  'software_resources',
  'software_store_items',
  'users',
  'verified_student_purchases',
  'software_store_orders',
  'paid_verification_requests',
  'staff_invitations',
  'api_key_slots',
] as const;

type BackupTableName = (typeof BACKUP_TABLES)[number];

const BACKUP_TABLE_SET = new Set<string>(BACKUP_TABLES);

let sharedPool: pg.Pool | null = null;
let sharedPoolUrl = '';

function getCloudPool(): pg.Pool | null {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) return null;
  if (sharedPool && sharedPoolUrl === databaseUrl) {
    return sharedPool;
  }
  if (sharedPool) {
    void sharedPool.end().catch(() => {});
  }
  sharedPoolUrl = databaseUrl;
  sharedPool = new Pool({
    connectionString: databaseUrl,
    ssl: getPgSslConfig(databaseUrl),
    max: 2,
    connectionTimeoutMillis: 12_000,
    idleTimeoutMillis: 30_000,
    statement_timeout: 20_000,
  });
  sharedPool.on('error', (err) => {
    console.warn('[CloudDB] Pool background error:', err.message);
  });
  return sharedPool;
}

let tableEnsured = false;
let syncInFlight: Promise<boolean> | null = null;
let pendingReason: string | null = null;
let debounceTimer: NodeJS.Timeout | null = null;
let maxWaitTimer: NodeJS.Timeout | null = null;
let lastVaultHash = '';

const runtimeState = getCloudBootState();

function readLocalVaultKeysJson(): string | null {
  const dataDir = resolveDataDir();
  const payload: Record<string, string> = {};

  if (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 16) {
    const p = path.join(dataDir, '.session_secret');
    if (fs.existsSync(p)) {
      const val = fs.readFileSync(p, 'utf8').trim();
      if (val.length >= 32) payload.sessionSecret = val;
    }
  }

  if (
    (!process.env.API_KEY_ENCRYPTION_SECRET ||
      process.env.API_KEY_ENCRYPTION_SECRET.trim().length < 16) &&
    (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 16)
  ) {
    const p = path.join(dataDir, '.api_key_master');
    if (fs.existsSync(p)) {
      const val = fs.readFileSync(p, 'utf8').trim();
      if (val.length >= 32) payload.apiKeyMaster = val;
    }
  }

  if (Object.keys(payload).length === 0) return null;
  return JSON.stringify(payload);
}

async function performSingleSync(
  reason: string,
  options: { force?: boolean } = {}
): Promise<boolean> {
  const pool = getCloudPool();
  if (!pool) return false;

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  runtimeState.enabled = true;
  runtimeState.providerLabel = detectProviderLabel(databaseUrl);

  const tmpPath = path.join(
    os.tmpdir(),
    `hb1-backup-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.db`
  );

  try {
    if (!tableEnsured) {
      await pool.query(CLOUD_STATE_TABLE_SQL);
      tableEnsured = true;
    }

    const db = getDatabase();
    await db.backup(tmpPath);
    const rawBytes = fs.readFileSync(tmpPath);
    const gzipped = zlib.gzipSync(rawBytes, { level: 6 });
    const sha256 = crypto.createHash('sha256').update(gzipped).digest('hex');

    const vaultJson = readLocalVaultKeysJson();
    if (vaultJson) {
      const vaultHash = crypto.createHash('sha256').update(vaultJson).digest('hex');
      if (vaultHash !== lastVaultHash || options.force) {
        await pool.query(
          `INSERT INTO hb1_cloud_state (id, payload, sha256, meta_json, updated_at)
           VALUES ('vault_keys', NULL, $1, $2, NOW())
           ON CONFLICT (id) DO UPDATE
             SET sha256 = EXCLUDED.sha256,
                 meta_json = EXCLUDED.meta_json,
                 updated_at = NOW()`,
          [vaultHash, vaultJson]
        );
        lastVaultHash = vaultHash;
      }
    }

    if (!options.force && runtimeState.lastSha256 && sha256 === runtimeState.lastSha256) {
      runtimeState.lastError = null;
      return true;
    }

    const metaJson = JSON.stringify({
      reason,
      uncompressedBytes: rawBytes.length,
      compressedBytes: gzipped.length,
      at: new Date().toISOString(),
    });

    await pool.query(
      `INSERT INTO hb1_cloud_state (id, payload, sha256, meta_json, updated_at)
       VALUES ('primary', $1, $2, $3, NOW())
       ON CONFLICT (id) DO UPDATE
         SET payload = EXCLUDED.payload,
             sha256 = EXCLUDED.sha256,
             meta_json = EXCLUDED.meta_json,
             updated_at = NOW()`,
      [gzipped, sha256, metaJson]
    );

    runtimeState.hadCloudSnapshot = true;
    runtimeState.lastSha256 = sha256;
    runtimeState.lastBytes = gzipped.length;
    runtimeState.lastSyncedAt = new Date().toISOString();
    runtimeState.lastError = null;
    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    runtimeState.lastError = message;
    console.error(`[CloudDB] Sync failed (${reason}):`, message);
    return false;
  } finally {
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Ignore temp file cleanup errors
    }
  }
}

export function syncDatabaseToCloudNow(
  reason: string,
  options: { force?: boolean } = {}
): Promise<boolean> {
  if (!getCloudPool()) return Promise.resolve(false);

  clearPendingTimers();

  if (syncInFlight) {
    pendingReason = reason;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    let ok = await performSingleSync(reason, options);
    while (pendingReason) {
      const nextReason = pendingReason;
      pendingReason = null;
      ok = await performSingleSync(nextReason);
    }
    return ok;
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

function clearPendingTimers() {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (maxWaitTimer) {
    clearTimeout(maxWaitTimer);
    maxWaitTimer = null;
  }
}

export function scheduleCloudSync(reason: string): void {
  if (!getCloudPool()) return;

  if (debounceTimer) {
    clearTimeout(debounceTimer);
  }
  debounceTimer = setTimeout(() => {
    clearPendingTimers();
    void syncDatabaseToCloudNow(reason);
  }, 1500);

  if (!maxWaitTimer) {
    maxWaitTimer = setTimeout(() => {
      clearPendingTimers();
      void syncDatabaseToCloudNow(reason);
    }, 8000);
  }
}

export async function flushCloudSyncNow(reason: string, timeoutMs = 4500): Promise<void> {
  if (!getCloudPool()) return;
  clearPendingTimers();
  try {
    await Promise.race([
      syncDatabaseToCloudNow(reason),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), timeoutMs)),
    ]);
  } catch {
    // Non-fatal during shutdown
  }
}

export interface CloudPersistenceStatus {
  enabled: boolean;
  providerLabel: string;
  restoredOnBoot: boolean;
  hadCloudSnapshot: boolean;
  lastSyncedAt: string | null;
  lastBytes: number | null;
  sha256Short: string | null;
  lastError: string | null;
  syncInProgress: boolean;
  hasCustomDataDir: boolean;
  hasFixedSessionSecret: boolean;
  hasFixedEncryptionSecret: boolean;
}

export function getCloudPersistenceStatus(): CloudPersistenceStatus {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  return {
    enabled: Boolean(databaseUrl),
    providerLabel: databaseUrl ? detectProviderLabel(databaseUrl) : '',
    restoredOnBoot: runtimeState.restoredOnBoot,
    hadCloudSnapshot: runtimeState.hadCloudSnapshot,
    lastSyncedAt: runtimeState.lastSyncedAt,
    lastBytes: runtimeState.lastBytes,
    sha256Short: runtimeState.lastSha256 ? runtimeState.lastSha256.slice(0, 10) : null,
    lastError: runtimeState.lastError,
    syncInProgress: Boolean(syncInFlight),
    hasCustomDataDir: Boolean(process.env.DATA_DIR?.trim()),
    hasFixedSessionSecret: Boolean(
      process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ),
    hasFixedEncryptionSecret: Boolean(
      process.env.API_KEY_ENCRYPTION_SECRET &&
        process.env.API_KEY_ENCRYPTION_SECRET.trim().length >= 16
    ),
  };
}

export function exportFullBackupJson(): {
  format: string;
  exportedAt: string;
  app: string;
  counts: Record<string, number>;
  tables: Record<string, Array<Record<string, unknown>>>;
} {
  const db = getDatabase();
  const tables: Record<string, Array<Record<string, unknown>>> = {};
  const counts: Record<string, number> = {};

  for (const tableName of BACKUP_TABLES) {
    try {
      const rows = db.prepare(`SELECT * FROM ${tableName}`).all() as Array<Record<string, unknown>>;
      tables[tableName] = rows;
      counts[tableName] = rows.length;
    } catch {
      tables[tableName] = [];
      counts[tableName] = 0;
    }
  }

  return {
    format: BACKUP_FORMAT,
    exportedAt: new Date().toISOString(),
    app: 'Haidar Bhai 1 Digital Network',
    counts,
    tables,
  };
}

export function importFullBackupJson(rawPayload: unknown): {
  importedCounts: Record<string, number>;
  totalRows: number;
} {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new Error('ব্যাকআপ ফাইলটি সঠিক JSON ফরম্যাটে নেই।');
  }
  const obj = rawPayload as {
    format?: unknown;
    tables?: unknown;
  };
  if (obj.format !== BACKUP_FORMAT) {
    throw new Error('এটি এই ওয়েবসাইটের বৈধ ব্যাকআপ ফাইল নয়।');
  }
  if (!obj.tables || typeof obj.tables !== 'object' || Array.isArray(obj.tables)) {
    throw new Error('ব্যাকআপ ফাইলে ডাটা টেবিল পাওয়া যায়নি।');
  }

  const incomingTables = obj.tables as Record<string, unknown>;
  const db = getDatabase();
  const importedCounts: Record<string, number> = {};
  let totalRows = 0;

  db.pragma('foreign_keys = OFF');
  try {
    const runImport = db.transaction(() => {
      for (const tableName of BACKUP_TABLES) {
        if (!BACKUP_TABLE_SET.has(tableName)) continue;
        const rows = incomingTables[tableName];
        if (!Array.isArray(rows) || rows.length === 0) {
          importedCounts[tableName] = 0;
          continue;
        }

        const tableCols = (
          db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>
        ).map((c) => c.name);
        if (tableCols.length === 0) {
          importedCounts[tableName] = 0;
          continue;
        }
        const allowedCols = new Set(tableCols);

        let inserted = 0;
        for (const rawRow of rows) {
          if (!rawRow || typeof rawRow !== 'object' || Array.isArray(rawRow)) continue;
          const rowObj = rawRow as Record<string, unknown>;
          const cols = Object.keys(rowObj).filter((k) => allowedCols.has(k));
          if (cols.length === 0) continue;

          const placeholders = cols.map(() => '?').join(', ');
          const values = cols.map((col) => {
            const val = rowObj[col];
            if (val === undefined) return null;
            if (typeof val === 'boolean') return val ? 1 : 0;
            if (val !== null && typeof val === 'object') return JSON.stringify(val);
            return val;
          });

          const sql = `INSERT OR REPLACE INTO ${tableName} (${cols
            .map((c) => `"${c}"`)
            .join(', ')}) VALUES (${placeholders})`;
          db.prepare(sql).run(...values);
          inserted += 1;
        }

        importedCounts[tableName] = inserted;
        totalRows += inserted;
      }
    });

    runImport();
  } finally {
    db.pragma('foreign_keys = ON');
  }

  invalidateAllCaches();
  return { importedCounts, totalRows };
}
