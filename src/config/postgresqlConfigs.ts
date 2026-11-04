import { DataSource, DataSourceOptions } from 'typeorm';
import dotenv from 'dotenv';
import * as entities from '../entities';

dotenv.config();

export interface DatabaseConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  ssl: boolean;
  maxConnections: number;
  idleTimeoutMillis: number;
  connectionTimeoutMillis: number;
}

export const getDatabaseConfig = (): DatabaseConfig => ({
  host: process.env.DB_HOST || 'localhost',
  port: parseInt(process.env.DB_PORT || '5432'),
  database: process.env.DB_NAME || 'sso_db',
  username: process.env.DB_USER || 'sso_user',
  password: process.env.DB_PASSWORD || 'sso_password',
  ssl: process.env.DB_SSL === 'true',
  maxConnections: parseInt(process.env.DB_MAX_CONNECTIONS || '20'),
  idleTimeoutMillis: parseInt(process.env.DB_IDLE_TIMEOUT || '30000'),
  connectionTimeoutMillis: parseInt(process.env.DB_CONNECTION_TIMEOUT || '60000'),
});

export const createDataSource = (): DataSource => {
  const dbConfig = getDatabaseConfig();

  const dataSourceOptions: DataSourceOptions = {
    type: 'postgres',
    host: dbConfig.host,
    port: dbConfig.port,
    database: dbConfig.database,
    username: dbConfig.username,
    password: dbConfig.password,
    ssl: dbConfig.ssl,
    synchronize: process.env.NODE_ENV !== 'production',
    logging: process.env.DB_LOGGING === 'true',
    // Static imports (not a directory glob) so entity resolution works
    // identically whether run via ts-node, compiled dist, or Vite/Vitest —
    // TypeORM's own glob-based dynamic import of matched files does not
    // resolve correctly under Vite's module runner.
    entities: Object.values(entities),
    migrations: ['src/database/migrations/*.ts'],
    subscribers: [],
    extra: {
      max: dbConfig.maxConnections,
      idleTimeoutMillis: dbConfig.idleTimeoutMillis,
      connectionTimeoutMillis: dbConfig.connectionTimeoutMillis,
      // The database is reached over a public IP. Without keep-alive probes a
      // NAT or firewall can drop an idle pooled connection silently, and the
      // next query on it hangs instead of failing.
      keepAlive: true,
      keepAliveInitialDelayMillis: 10000,
    },
  };

  return new DataSource(dataSourceOptions);
};

export const AppDataSource = createDataSource();
