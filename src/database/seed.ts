import { AppDataSource } from './config';

async function seedDatabase() {
  try {
    await AppDataSource.initialize();
    console.log('Database connection established');
    console.log('Seeding complete. Mechanics are provisioned through the SSO API.');
    await AppDataSource.destroy();
  } catch (error: any) {
    console.error('Seeding failed:', error.message);
    process.exit(1);
  }
}

seedDatabase();
