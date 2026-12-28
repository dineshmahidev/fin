import crypto from 'node:crypto';
import { ENCRYPTION_KEY } from '../config.js';

const ALGO = 'aes-256-gcm';

/** Encrypt a sensitive string with AES-256-GCM. Format: v1.<iv>.<tag>.<ciphertext> (base64url). */
export function encryptSensitive(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ALGO, ENCRYPTION_KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), enc.toString('base64url')].join('.');
}

export function decryptSensitive(payload: string | null | undefined): string | null {
  if (!payload) return null;
  const parts = payload.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const decipher = crypto.createDecipheriv(ALGO, ENCRYPTION_KEY, Buffer.from(parts[1], 'base64url'));
    decipher.setAuthTag(Buffer.from(parts[2], 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export const normalizeAadhaar = (v: string) => v.replace(/\s|-/g, '');
export const normalizePan = (v: string) => v.trim().toUpperCase();

export const maskAadhaar = (last4?: string | null) => (last4 ? `XXXX XXXX ${last4}` : '');
export const maskPan = (last4?: string | null) => (last4 ? `XXXXX${last4}` : '');
