import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import pg from 'pg';

const { Pool } = pg;

export function resolveDataDir(): string {
  const configured = process.env.DATA_DIR?.trim();
  const dir = configured ? path.resolve(configured) : path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

export function getPgSslConfig(databaseUrl: string): false | { rejectUnauthorized: boolean } {
  try {
    const parsed = new URL(databaseUrl);
    const host = parsed.hostname.toLowerCase();
    const sslMode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
    if (sslMode === 'disable') return false;
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
      return false;
    }
    return { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}

export function detectProviderLabel(databaseUrl: string): string {
  try {
    const host = new URL(databaseUrl).hostname.toLowerCase();
    if (host.includes('neon.tech')) return 'Neon PostgreSQL';
    if (host.includes('supabase.co') || host.includes('supabase.com')) return 'Supabase PostgreSQL';
    if (host.includes('render.com')) return 'Render PostgreSQL';
    if (host.includes('railway')) return 'Railway PostgreSQL';
    if (host.includes('aivencloud')) return 'Aiven PostgreSQL';
    return 'PostgreSQL Cloud';
  } catch {
    return 'PostgreSQL Cloud';
  }
}

export interface CloudBootState {
  enabled: boolean;
  providerLabel: string;
  restoredOnBoot: boolean;
  hadCloudSnapshot: boolean;
  lastSyncedAt: string | null;
  lastBytes: number | null;
  lastSha256: string | null;
  lastError: string | null;
}

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');

export const CLOUD_STATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS hb1_cloud_state (
    id TEXT PRIMARY KEY,
    payload BYTEA,
    sha256 TEXT,
    meta_json TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

const bootState: CloudBootState = {
  enabled: false,
  providerLabel: '',
  restoredOnBoot: false,
  hadCloudSnapshot: false,
  lastSyncedAt: null,
  lastBytes: null,
  lastSha256: null,
  lastError: null,
};

(globalThis as Record<string, unknown>).__hb1CloudBootState = bootState;

export function getCloudBootState(): CloudBootState {
  return bootState;
}

async function restoreSnapshotOnBoot(): Promise<void> {
  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    return;
  }

  bootState.enabled = true;
  bootState.providerLabel = detectProviderLabel(databaseUrl);

  const dataDir = resolveDataDir();
  const dbPath = path.join(dataDir, 'app.db');

  const pool = new Pool({
    connectionString: databaseUrl,
    ssl: getPgSslConfig(databaseUrl),
    max: 1,
    connectionTimeoutMillis: 12_000,
    idleTimeoutMillis: 5_000,
    statement_timeout: 15_000,
  });

  try {
    await pool.query(CLOUD_STATE_TABLE_SQL);

    const vaultRow = await pool.query<{ meta_json: string | null }>(
      `SELECT meta_json FROM hb1_cloud_state WHERE id = 'vault_keys' LIMIT 1`
    );
    if (vaultRow.rows[0]?.meta_json) {
      try {
        const parsed = JSON.parse(vaultRow.rows[0].meta_json) as {
          sessionSecret?: string;
          apiKeyMaster?: string;
        };
        if (
          parsed.sessionSecret &&
          parsed.sessionSecret.length >= 32 &&
          (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 16)
        ) {
          fs.writeFileSync(path.join(dataDir, '.session_secret'), parsed.sessionSecret, {
            mode: 0o600,
          });
        }
        if (
          parsed.apiKeyMaster &&
          parsed.apiKeyMaster.length >= 32 &&
          (!process.env.API_KEY_ENCRYPTION_SECRET ||
            process.env.API_KEY_ENCRYPTION_SECRET.trim().length < 16) &&
          (!process.env.SESSION_SECRET || process.env.SESSION_SECRET.trim().length < 16)
        ) {
          fs.writeFileSync(path.join(dataDir, '.api_key_master'), parsed.apiKeyMaster, {
            mode: 0o600,
          });
        }
      } catch (err) {
        console.warn('[CloudDB] Failed to parse stored vault metadata:', err);
      }
    }

    const dbRow = await pool.query<{
      payload: Buffer | null;
      sha256: string | null;
      updated_at: Date | string | null;
    }>(`SELECT payload, sha256, updated_at FROM hb1_cloud_state WHERE id = 'primary' LIMIT 1`);

    const row = dbRow.rows[0];
    if (row?.payload && Buffer.isBuffer(row.payload) && row.payload.length > 0) {
      const sqliteBytes = zlib.gunzipSync(row.payload);
      if (
        sqliteBytes.length < 100 ||
        !sqliteBytes.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC)
      ) {
        throw new Error('Cloud snapshot is not a valid SQLite database file.');
      }

      const tmpPath = `${dbPath}.restore.${process.pid}.tmp`;
      fs.writeFileSync(tmpPath, sqliteBytes);

      for (const suffix of ['-wal', '-shm']) {
        const sidecar = `${dbPath}${suffix}`;
        if (fs.existsSync(sidecar)) {
          try {
            fs.unlinkSync(sidecar);
          } catch {
            // Ignore stale sidecar cleanup errors
          }
        }
      }

      fs.renameSync(tmpPath, dbPath);

      bootState.hadCloudSnapshot = true;
      bootState.restoredOnBoot = true;
      bootState.lastSha256 = row.sha256 || crypto.createHash('sha256').update(row.payload).digest('hex');
      bootState.lastBytes = row.payload.length;
      bootState.lastSyncedAt = row.updated_at ? new Date(row.updated_at).toISOString() : null;
      console.log(
        `[CloudDB] Restored database from ${bootState.providerLabel} (${(
          row.payload.length / 1024
        ).toFixed(1)} KB compressed).`
      );
    } else {
      console.log(
        `[CloudDB] Connected to ${bootState.providerLabel}. No existing cloud snapshot yet — current DB will be uploaded after startup.`
      );
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    bootState.lastError = message;
    console.error('[CloudDB] Boot restore warning (continuing with local database):', message);
  } finally {
    await pool.end().catch(() => {});
  }
}

await restoreSnapshotOnBoot();
