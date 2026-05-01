const Redis = require('ioredis');
const config = require('./index');

const redis = new Redis(config.REDIS_URL);

module.exports = redis;
