const Joi = require('joi');

const schema = Joi.object({
  NODE_ENV:    Joi.string().valid('development', 'test', 'production').default('development'),
  PORT:        Joi.number().default(3000),
  DB_HOST:     Joi.string().required(),
  DB_PORT:     Joi.number().required(),
  DB_NAME:     Joi.string().required(),
  DB_USER:     Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_POOL_MAX: Joi.number().default(20),
  REDIS_URL:   Joi.string().required(),
  JWT_SECRET:  Joi.string().min(32).required(),
}).unknown(true);

const { error, value } = schema.validate(process.env);
if (error) throw new Error(`Config validation error: ${error.message}`);

module.exports = value;
