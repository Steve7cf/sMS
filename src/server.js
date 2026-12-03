import http from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';

/** Starts the HTTP server and resolves once it is listening. */
async function start() {
    await connectDB();
    const app = await createApp();

    const server = http.createServer(app);

    // Timeouts guard against slowloris-style connections.
    // keepAliveTimeout must exceed the load balancer's idle timeout (commonly 60s)
    // or the proxy may reuse a socket the server has already closed.
    server.keepAliveTimeout = 65_000;
    server.headersTimeout = 66_000;
    server.requestTimeout = 30_000;
    server.maxHeadersCount = 100;

    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(env.PORT, env.HOST, resolve);
    });

    logger.info({ port: env.PORT, host: env.HOST, env: env.NODE_ENV }, 'Server listening');
    return server;
}

/**
 * Graceful shutdown: stop accepting connections, let in-flight requests finish,
 * close the database, and force-exit if that takes too long.
 */
function registerShutdown(server) {
    let shuttingDown = false;

    const shutdown = async (reason, exitCode = 0) => {
        if (shuttingDown) return;
        shuttingDown = true;
        logger.info({ reason }, 'Shutting down');

        const deadline = sleep(env.SHUTDOWN_TIMEOUT_MS).then(() => {
            throw new Error(`Shutdown exceeded ${env.SHUTDOWN_TIMEOUT_MS}ms`);
        });

        const cleanup = (async () => {
            // Idle keep-alive sockets would otherwise hold close() open until they time out.
            server.closeIdleConnections();
            await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
            await disconnectDB();
        })();

        try {
            await Promise.race([cleanup, deadline]);
            logger.info('Shutdown complete');
        } catch (err) {
            logger.error({ err }, 'Forced shutdown');
            server.closeAllConnections();
            exitCode = 1;
        } finally {
            logger.flush?.();
            process.exit(exitCode);
        }
    };

    for (const signal of ['SIGTERM', 'SIGINT']) {
        process.once(signal, () => shutdown(signal));
    }

    // Programmer errors leave the process in an unknown state: log, drain, and let the
    // supervisor (Docker, systemd, PM2) restart a clean process.
    process.on('unhandledRejection', (reason) => {
        logger.fatal({ err: reason }, 'Unhandled promise rejection');
        shutdown('unhandledRejection', 1);
    });
    process.on('uncaughtException', (err) => {
        logger.fatal({ err }, 'Uncaught exception');
        shutdown('uncaughtException', 1);
    });
}

try {
    registerShutdown(await start());
} catch (err) {
    logger.fatal({ err }, 'Failed to start server');
    process.exit(1);
}