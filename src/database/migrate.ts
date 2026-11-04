import dotenv from 'dotenv';
import { AppDataSource } from './config';

dotenv.config();

async function runMigrations() {
  try {
    await AppDataSource.initialize();
    console.log('📊 Database connection established');

    // Ensure schema is synchronized for local / non-production setups
    if (process.env.NODE_ENV !== 'production') {
      await AppDataSource.synchronize();
      console.log('✅ Database schema synchronized');
    } else {
      console.log('ℹ️  Production mode detected; run migrations manually.');
    }

    await AppDataSource.destroy();
  } catch (error: any) {
    console.error('❌ Migration failed:', error.message);
    process.exit(1);
  }
}

runMigrations();
