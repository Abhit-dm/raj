import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import path from 'path';
import { config } from './config';
import authRoutes from './routes/auth.routes';
import driverRoutes from './routes/driver.routes';
import documentRoutes from './routes/document.routes';
import vehicleRoutes from './routes/vehicle.routes';
import notificationRoutes from './routes/notification.routes';
import adminRoutes from './routes/admin.routes';
import uploadRoutes from './routes/upload.routes';
import fleetRoutes from './routes/fleet.routes';
import pushRoutes from './routes/push.routes';
import partnerRoutes from './routes/partner.routes';
import manageRoutes from './routes/manage.routes';
import { SubscriptionController } from './controllers/subscription.controller';
import { requireFileSignature, signUploadsInResponses } from './lib/files';
import { statementPdf } from './lib/statement';
import { appVersion } from './lib/appVersion';

const app = express();

// Behind Nginx in production: use the real client IP (X-Forwarded-For) so rate limits apply per visitor,
// not to everyone at once as 127.0.0.1.
if (config.nodeEnv === 'production' || process.env.TRUST_PROXY === 'true') {
  app.set('trust proxy', 1);
}

app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

app.use(cors({
  origin: config.corsOrigin,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
}));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300, // the app polls a few screens; still blocks abuse
  message: { success: false, error: 'Too many requests, please try again later.' },
});
app.use('/api/', limiter);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  // Per IP. Kept loose because many drivers share one mobile-network IP; OTP abuse is stopped per phone number
  // (auth.controller) and admin password guessing per account (admin.controller).
  max: 150,
  message: { success: false, error: 'Too many authentication attempts.' },
});
app.use('/api/auth/', authLimiter);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Uploaded documents are private: only signed links (handed out in API responses) can open them
app.use('/uploads', requireFileSignature, express.static(path.join(process.cwd(), 'uploads'), { index: false, dotfiles: 'deny' }));
app.use('/api', signUploadsInResponses);

// Android app downloads for the public website (put the APK in backend/downloads/ on the server)
app.use('/downloads', express.static(path.join(process.cwd(), 'downloads'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.apk')) {
      res.setHeader('Content-Type', 'application/vnd.android.package-archive');
      res.setHeader('Content-Disposition', `attachment; filename="${path.basename(filePath)}"`);
    }
  },
}));

app.use('/api/auth', authRoutes);
app.use('/api/drivers', driverRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/vehicles', vehicleRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/uploads', uploadRoutes);
app.use('/api/fleet', fleetRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/partner', partnerRoutes);
app.use('/api/manage', manageRoutes);
const subscriptions = new SubscriptionController();
// Invoice PDF; the signed token in the link is the permission (the phone's browser has no app login)
app.get('/api/invoices/:id.pdf', subscriptions.invoicePdf);
// Driver month statement PDF (v0.0.6); same signed-link idea, valid 7 days so it can be shared on WhatsApp
app.get('/api/statements/:id.pdf', statementPdf);
// Latest Android app version, so older apps can ask to update (v0.0.6)
app.get('/api/app/version', appVersion);
// PhonePe server-to-server payment callback (verified inside)
app.post('/api/payments/phonepe/webhook', subscriptions.phonePeWebhook);

app.get('/api/health', (_req, res) => {
  res.json({ success: true, message: 'RajWorthman API is running', timestamp: new Date().toISOString() });
});

app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err.stack);
  res.status(500).json({ success: false, error: 'Internal server error' });
});

export default app;
