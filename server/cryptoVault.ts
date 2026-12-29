import { resolveDataDir } from './cloudBoot.ts';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const ENCRYPTED_PREFIX = 'enc:v1:';
const DATA_DIR = resolveDataDir();

function resolveMasterVaultKey(): Buffer {
  let rawSecret = '';

  if (
    process.env.API_KEY_ENCRYPTION_SECRET &&
    process.env.API_KEY_ENCRYPTION_SECRET.trim().length >= 16
  ) {
    rawSecret = process.env.API_KEY_ENCRYPTION_SECRET.trim();
  } else if (
    process.env.SESSION_SECRET &&
    process.env.SESSION_SECRET.trim().length >= 16
  ) {
    rawSecret = process.env.SESSION_SECRET.trim();
  } else {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const keyFile = path.join(DATA_DIR, '.api_key_master');
    if (fs.existsSync(keyFile)) {
      const existing = fs.readFileSync(keyFile, 'utf8').trim();
      if (existing.length >= 32) {
        rawSecret = existing;
      }
    }
    if (!rawSecret) {
      rawSecret = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(keyFile, rawSecret, { mode: 0o600 });
    }
  }

  return crypto
    .createHmac('sha256', rawSecret)
    .update('hb1-digital-network-api-key-vault-v1')
    .digest();
}

const VAULT_KEY = resolveMasterVaultKey();

export function isEncryptedSecret(value: string): boolean {
  return typeof value === 'string' && value.startsWith(ENCRYPTED_PREFIX);
}

export function encryptSecret(plaintext: string): string {
  const clean = typeof plaintext === 'string' ? plaintext.trim() : '';
  if (!clean) return '';
  if (isEncryptedSecret(clean)) return clean;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', VAULT_KEY, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${ENCRYPTED_PREFIX}${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
}

export function decryptSecret(stored: string): string {
  const raw = typeof stored === 'string' ? stored.trim() : '';
  if (!raw) return '';
  if (!isEncryptedSecret(raw)) {
    return raw;
  }

  const payload = raw.slice(ENCRYPTED_PREFIX.length);
  const parts = payload.split(':');
  if (parts.length !== 3) return '';

  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, 'base64');
    const authTag = Buffer.from(tagB64, 'base64');
    const ciphertext = Buffer.from(dataB64, 'base64');

    if (iv.length !== 12 || authTag.length !== 16) return '';

    const decipher = crypto.createDecipheriv('aes-256-gcm', VAULT_KEY, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return decrypted.toString('utf8').trim();
  } catch {
    return '';
  }
}
