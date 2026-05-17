#!/usr/bin/env node

require('dotenv').config();
const Redis = require('ioredis');
const config = require('../src/config');

async function testRedisConnection() {
  console.log('🔍 Testing Redis connection...');
  console.log(`📍 Redis URL: ${config.REDIS_URL}`);
  
  const redis = new Redis(config.REDIS_URL);

  try {
    // Test basic connection
    const pong = await redis.ping();
    console.log('✅ PING response:', pong);

    // Test SET operation
    await redis.set('test-key', 'test-value', 'EX', 10);
    console.log('✅ SET operation successful');

    // Test GET operation
    const value = await redis.get('test-key');
    console.log('✅ GET operation successful:', value);

    // Test DELETE operation
    await redis.del('test-key');
    console.log('✅ DEL operation successful');

    // Get server info
    const info = await redis.info('server');
    console.log('✅ Server info retrieved');
    console.log('\n📊 Redis Server Info:');
    console.log(info);

    // Get memory stats
    const memoryInfo = await redis.info('memory');
    console.log('\n💾 Memory Stats:');
    console.log(memoryInfo);

    console.log('\n✨ All Redis tests passed!');
    process.exit(0);
  } catch (error) {
    console.error('❌ Redis connection test failed:');
    console.error('Error:', error.message);
    console.error('Code:', error.code);
    if (error.errno) console.error('Errno:', error.errno);
    process.exit(1);
  } finally {
    await redis.quit();
  }
}

testRedisConnection();
