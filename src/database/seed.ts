import { AppDataSource } from './config';
// import { UserService } from '../services/userService';

async function seedDatabase() {
  try {
    await AppDataSource.initialize();
    console.log('📊 Database connection established');

    // const userService = new UserService();

    // Create admin user (this would normally be done through Authentik)
    // Note: In production, you would create users through the normal registration flow
    console.log('ℹ️  Seeding complete. Users should be created through the registration API.');
    console.log(
      '💡 To create an admin user, register through the GraphQL API and manually update the role in the database.',
    );

    await AppDataSource.destroy();
  } catch (error: any) {
    console.error('❌ Seeding failed:', error.message);
    process.exit(1);
  }
}

seedDatabase();
