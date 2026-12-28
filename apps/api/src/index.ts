import 'dotenv/config';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { AUTO_BACKUP_HOURS, NODE_ENV, PORT, WEB_ORIGINS } from './config.js';
import { db, initDb } from './db.js';
import { initRealtime } from './lib/realtime.js';
import { requireAuth, type AuthedRequest } from './middleware/auth.js';
import { createLogicalBackup, runReminderJob } from './jobs.js';
import authRouter from './routes/auth.js';
import customersRouter from './routes/customers.js';
import loansRouter from './routes/loans.js';
import paymentsRouter from './routes/payments.js';
import accountingRouter from './routes/accounting.js';
import reportsRouter from './routes/reports.js';
import staffRouter from './routes/staff.js';
import notificationsRouter from './routes/notifications.js';
import adminRouter from './routes/admin.js';
import { HttpError } from './lib/util.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

const allowVercelPreviews = process.env.ALLOW_VERCEL_PREVIEWS === 'true';
function originAllowed(origin: string | undefined): boolean {
  if (!origin) return true;
  if (WEB_ORIGINS.includes(origin)) return true;
  if (allowVercelPreviews && /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin)) return true;
  return false;
}

app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
app.use(cors({
  origin: (origin, cb) => (originAllowed(origin) ? cb(null, true) : cb(new Error('Origin not allowed by CORS'))),
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['Content-Disposition'],
  maxAge: 86400,
}));
app.use(express.json({ limit: '1mb' }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 1500, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { error: 'Too many requests. Please try again in a few minutes.' },
});
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false, skipSuccessfulRequests: true,
  message: { error: 'Too many sign-in attempts. Please wait 15 minutes and try again.' },
});
app.use('/api', apiLimiter);
app.use('/api/auth/login', loginLimiter);

app.get('/api/health', async (_req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({ status: 'ok', service: 'FinancePro API', database: 'connected', time: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'error', service: 'FinancePro API', database: 'unavailable' });
  }
});

app.use('/api/auth', authRouter);

// Every business route below requires a valid staff session.
app.use('/api', requireAuth);
app.use('/api/customers', customersRouter);
app.use('/api/loans', loansRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/accounting', accountingRouter);
app.use('/api', staffRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/admin', adminRouter);
app.use('/api', reportsRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

app.use((err: any, req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  if (err instanceof HttpError) {
    return res.status(err.status).json({ error: err.message, details: err.details });
  }
  if (err?.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'File is too large. Maximum size is 5 MB (or MAX_UPLOAD_MB).' : `Upload error: ${err.message}`;
    return res.status(413).json({ error: msg });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'Request body is too large' });
  const code = err?.code;
  if (code === '23505') return res.status(409).json({ error: 'A record with this unique value already exists' });
  if (code === '23503') return res.status(400).json({ error: 'This record is linked to other data and cannot be changed that way' });
  if (code === '22P02') return res.status(400).json({ error: 'One of the submitted values has an invalid format' });
  if (String(err?.message || '').includes('CORS')) return res.status(403).json({ error: 'This web address is not allowed to call the API' });
  console.error(`[error] ${req.method} ${req.originalUrl}`, err);
  const message = NODE_ENV === 'production' ? 'Something went wrong on the server. Please try again.' : (err?.message || 'Internal server error');
  res.status(500).json({ error: message });
});

async function start() {
  await initDb();
  const server = http.createServer(app);
  const io = initRealtime(server);

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[api] FinancePro API ready on http://localhost:${PORT} (${NODE_ENV})`);
  });

  // Notification reminder job: at startup and every 6 hours.
  const runReminders = async () => {
    try {
      const r = await runReminderJob();
      if (r.upcoming || r.overdue) console.log(`[jobs] reminders created: upcoming=${r.upcoming}, overdue=${r.overdue}`);
    } catch (err) {
      console.error('[jobs] reminder job failed:', err);
    }
  };
  setTimeout(runReminders, 5000).unref();
  setInterval(runReminders, 6 * 60 * 60 * 1000).unref();

  // Automated logical backups: at startup when due, then on a timer.
  const runBackupIfDue = async () => {
    try {
      const last = await db.query<{ created_at: Date | string }>('SELECT created_at FROM backups ORDER BY created_at DESC LIMIT 1');
      const lastAt = last.rows[0] ? new Date(last.rows[0].created_at).getTime() : 0;
      if (Date.now() - lastAt >= AUTO_BACKUP_HOURS * 60 * 60 * 1000) {
        const b = await createLogicalBackup('auto', null);
        console.log(`[jobs] automatic backup created: ${b.file_name} (${b.size_bytes} bytes)`);
      }
    } catch (err) {
      console.error('[jobs] automatic backup failed:', err);
    }
  };
  setTimeout(runBackupIfDue, 15000).unref();
  setInterval(runBackupIfDue, AUTO_BACKUP_HOURS * 60 * 60 * 1000).unref();

  const shutdown = async (signal: string) => {
    console.log(`[api] ${signal} received, shutting down`);
    io.close();
    server.close(async () => {
      try { await db.close(); } catch { /* ignore */ }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

start().catch((err) => {
  console.error('[api] failed to start:', err);
  process.exit(1);
});
