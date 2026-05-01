require('dotenv').config();
const http   = require('http');
const createApp = require('./app');
const logger    = require('./utils/logger');
const config    = require('./config');

const app = createApp();
const server = http.createServer(app);

const PORT = config.PORT || 3000;

server.listen(PORT, () => {
  logger.info(`🚀 Server listening on port ${PORT}`);
});

process.on('SIGTERM', () => {
  logger.info('SIGTERM received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});

process.on('SIGINT', () => {
  logger.info('SIGINT received, shutting down gracefully');
  server.close(() => {
    logger.info('Server closed');
    process.exit(0);
  });
});
