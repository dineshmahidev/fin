import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const API_ROOT = path.resolve(here, '..');
export const DATA_DIR = path.resolve(API_ROOT, process.env.FINANCEPRO_DATA_DIR || './data');
export const DB_DIR = path.join(DATA_DIR, 'pgdata');
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
export const BACKUP_DIR = path.join(DATA_DIR, 'backups');

for (const dir of [DATA_DIR, DB_DIR, UPLOAD_DIR, BACKUP_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

export const PORT = Number(process.env.PORT || 4000);
export const NODE_ENV = process.env.NODE_ENV || 'development';
export const WEB_ORIGINS = (process.env.WEB_ORIGINS || 'http://localhost:5173,http://localhost:4173')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

const jwtSecret = process.env.JWT_SECRET || (NODE_ENV === 'production' ? '' : 'financepro-dev-jwt-secret-change-before-production-2026');
if (!jwtSecret) throw new Error('JWT_SECRET must be set in production');
export const JWT_SECRET = jwtSecret;
export const JWT_EXPIRES_IN = '12h';

// Encryption key: 32 bytes hex. In development, generate and persist a local key file once.
function loadEncryptionKey(): Buffer {
  const fromEnv = process.env.ENCRYPTION_KEY;
  if (fromEnv) {
    const key = Buffer.from(fromEnv, 'hex');
    if (key.length !== 32) throw new Error('ENCRYPTION_KEY must be 64 hex characters (32 bytes)');
    return key;
  }
  if (NODE_ENV === 'production') throw new Error('ENCRYPTION_KEY must be set in production');
  const keyFile = path.join(DATA_DIR, '.dev-encryption-key');
  if (fs.existsSync(keyFile)) return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
  const key = crypto.randomBytes(32);
  fs.writeFileSync(keyFile, key.toString('hex'), { mode: 0o600 });
  return key;
}
export const ENCRYPTION_KEY = loadEncryptionKey();

export const MAX_UPLOAD_BYTES = Number(process.env.MAX_UPLOAD_MB || 5) * 1024 * 1024;
export const AUTO_BACKUP_HOURS = Math.max(1, Number(process.env.AUTO_BACKUP_HOURS || 24));

export const SEED_ADMIN_EMAIL = process.env.SEED_ADMIN_EMAIL || 'admin@financepro.local';
export const SEED_ADMIN_PASSWORD = process.env.SEED_ADMIN_PASSWORD || 'Admin@12345';
