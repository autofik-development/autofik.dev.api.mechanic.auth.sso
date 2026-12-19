// Tracing must be initialized before any other module (pg, express, etc.)
// is imported so OpenTelemetry can patch them on first require.
import './tracing';
import 'reflect-metadata';
import pg from 'pg';
pg.types.setTypeParser(1114, (val: string) => new Date(val + 'Z')); // timestamp → always parse as UTC
pg.types.setTypeParser(1184, (val: string) => new Date(val)); // timestamptz → already UTC
import express, { Express } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import { webhookRouter, mechanicRouter, mechanicVerifyTokenRouter } from './routers';
import {
  AppDataSource,
  getRedisClient,
  getAuthentikLinkState,
  startAuthentikHeartbeat,
} from './config';
import { ApiResponse, warmAuthentikJwks } from './utils';
import { languageMiddleware } from './middleware/languageMiddleware';
import { requestLogger, notFoundHandler, errorHandler } from './middleware/errorMiddleware';
import { setupSwagger } from './swaggerApiDoc/swagger';
dotenv.config({
  path: process.env.NODE_ENV === 'production' ? '/vault/secrets/config.env' : '.env',
});

async function checkRedisHealth(): Promise<{ status: string; latencyMs?: number; error?: string }> {
  try {
    const redis = getRedisClient();
    const start = Date.now();
    const pong = await redis.ping();
    const latencyMs = Date.now() - start;

    if (pong !== 'PONG') {
      return { status: 'error', error: `Unexpected ping response: ${pong}` };
    }

    return { status: 'connected', latencyMs };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { status: 'error', error: message };
  }
}

function requireEnvVar(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

// Builds the Express app in isolation from the network listener and the
// startup env-var/DB checks below, so integration tests can exercise the
// real routers/middleware/controllers against a real AppDataSource without
// booting a listening server or requiring Authentik/S3/Plasgate credentials.
export function createApp(): Express {
  const app: Express = express();

  const allowedOrigins = (process.env.CORS_ORIGIN || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  app.use(cors({ origin: allowedOrigins.length ? allowedOrigins : false }));
  app.use(cookieParser());
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use(languageMiddleware);
  app.use(requestLogger);

  // Swagger only in development
  if (process.env.NODE_ENV === 'development') {
    setupSwagger(app);
  }

  app.use('/api/mechanic', mechanicRouter, mechanicVerifyTokenRouter);
  app.use('/webhook', webhookRouter);
  // Health check endpoint
  app.get('/health', async (req, res) => {
    const database = AppDataSource.isInitialized ? 'connected' : 'disconnected';
    const redisHealth = await checkRedisHealth();
    // From the background heartbeat, so this probe never waits on Authentik.
    const authentik = getAuthentikLinkState();

    // Authentik is reported but does not make this probe fail: token checks
    // run on cached signing keys and keep working while Authentik is down, so
    // pulling every pod out of rotation for it would turn a login outage into
    // a full outage.
    const isHealthy = database === 'connected' && redisHealth.status === 'connected';

    const healthData: Record<string, unknown> = {
      status: isHealthy ? 'ok' : 'degraded',
      database,
      redis: redisHealth.status,
      authentik: authentik.status,
    };

    if (redisHealth.latencyMs !== undefined) {
      healthData.redisLatencyMs = redisHealth.latencyMs;
    }

    if (redisHealth.error) {
      healthData.redisError = redisHealth.error;
    }

    if (authentik.latencyMs !== undefined) {
      healthData.authentikLatencyMs = authentik.latencyMs;
    }

    if (authentik.error) {
      healthData.authentikError = authentik.error;
    }

    healthData.timestamp = new Date().toISOString();

    if (isHealthy) {
      ApiResponse.success(res, healthData, 'ok', 'HEALTH_CHECK_SUCCESS');
    } else {
      ApiResponse.error(res, 'Service degraded', 'HEALTH_DEGRADED', 503, {
        database,
        redis: redisHealth.status,
        redisError: redisHealth.error,
        authentik: authentik.status,
      });
    }
  });

  // Must stay last: unknown routes get the JSON envelope instead of Express's
  // HTML 404, and anything thrown outside a controller's own try/catch gets a
  // generic 500 instead of a stack trace.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

async function startServer() {
  try {
    // Initialize database connection
    await AppDataSource.initialize();
    console.log('Database connection established successfully');

    // Synchronize database schema in development
    if (process.env.NODE_ENV === 'development') {
      await AppDataSource.synchronize();
      console.log('Database schema synchronized');
    }

    // Validate env vars at startup
    requireEnvVar('REDIS_URL');
    requireEnvVar('AUTHENTIK_URL');
    requireEnvVar('AUTHENTIK_MECHANIC_FREELAND_CLIENT_ID');
    requireEnvVar('AUTHENTIK_MECHANIC_FREELAND_CLIENT_SECRET');
    requireEnvVar('AUTHENTIK_MECHANIC_FREELAND_REDIRECT_URI');
    requireEnvVar('AUTHENTIK_MECHANIC_FREELAND_APP_SLUG');
    requireEnvVar('AUTHENTIK_API_TOKEN');
    requireEnvVar('PLASGATE_PRIVATE_KEY');
    requireEnvVar('PLASGATE_SECRET_KEY');
    requireEnvVar('S3_ENDPOINT');
    requireEnvVar('S3_REGION');
    requireEnvVar('S3_ACCESS_KEY_ID');
    requireEnvVar('S3_SECRET_ACCESS_KEY');
    requireEnvVar('S3_BUCKET_NAME');

    const app = createApp();
    const PORT = process.env.PORT || 4000;

    // Start the server
    app.listen(PORT, () => {
      console.log(`Server is running at http://localhost:${PORT}`);
      console.log(`Database: ${AppDataSource.isInitialized ? 'Connected' : 'Disconnected'}`);
    });

    // Preload Authentik signing keys so early requests do not wait on them.
    void warmAuthentikJwks();
    // The first heartbeat opens the pooled Authentik connection; later beats
    // keep it open for as long as the process runs. If Authentik is down the
    // server keeps running and the heartbeat keeps retrying.
    void startAuthentikHeartbeat();
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Only boot the real server (DB init, env validation, port listener) when
// this file is run directly (`ts-node src/app.ts`) — not when a test imports
// `createApp` to exercise the app in-process.
if (require.main === module) {
  process.on('uncaughtException', (err) => {
    console.error('[FATAL] Uncaught Exception:', err);
    process.exit(1);
  });

  process.on('unhandledRejection', (reason) => {
    console.error('[FATAL] Unhandled Rejection:', reason);
    process.exit(1);
  });

  startServer();
}
