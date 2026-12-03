import mongoose from 'mongoose';
import { env } from './env.js';
import { logger } from './logger.js';

// Reject query objects from user input that smuggle in operators ($ne, $gt, ...).
// Trusted operators in your own code must be wrapped with mongoose.trusted({ ... }).
mongoose.set('sanitizeFilter', true);
mongoose.set('strictQuery', true);

export async function connectDB() {
    mongoose.connection.on('disconnected', () => logger.warn('MongoDB disconnected'));
    mongoose.connection.on('reconnected', () => logger.info('MongoDB reconnected'));
    mongoose.connection.on('error', (err) => logger.error({ err }, 'MongoDB error'));

    await mongoose.connect(env.MONGO_URI, {
        maxPoolSize: 20,
        minPoolSize: 2,
        serverSelectionTimeoutMS: 5_000,
        socketTimeoutMS: 45_000,
        // Build indexes via migrations in production, never on boot.
        autoIndex: !env.isProd,
    });

    logger.info('MongoDB connected');
    return mongoose.connection;
}

export const disconnectDB = () => mongoose.disconnect();

export const isDbReady = () => mongoose.connection.readyState === 1;