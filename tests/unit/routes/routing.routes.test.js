jest.mock('../../../src/config/database', () => ({
  query: jest.fn(),
}));

const routingConfigRepository = require('../../../src/repositories/routing-config.repo');
const {
  getConfigHandler,
  putConfigHandler,
} = require('../../../src/routes/routing.routes');

function createResponse() {
  const res = {
    statusCode: 200,
    body: null,
    status: jest.fn(code => {
      res.statusCode = code;
      return res;
    }),
    json: jest.fn(body => {
      res.body = body;
      return res;
    }),
  };

  return res;
}

describe('routing config routes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('GET /api/v1/routing/config returns stored config', async () => {
    jest.spyOn(routingConfigRepository, 'getConfig').mockResolvedValue({
      config_key: 'default',
      weights: { success: 1 },
      thresholds: { failoverTimeoutMs: 2000 },
    });
    const res = createResponse();

    await getConfigHandler({}, res, jest.fn());

    expect(res.statusCode).toBe(200);
    expect(res.body.weights).toEqual({ success: 1 });
  });

  test('GET /api/v1/routing/config falls back to defaults', async () => {
    jest.spyOn(routingConfigRepository, 'getConfig').mockResolvedValue(null);
    const res = createResponse();

    await getConfigHandler({}, res, jest.fn());

    expect(res.statusCode).toBe(200);
    expect(res.body.weights).toEqual(expect.objectContaining({
      success: 0.35,
    }));
  });

  test('PUT /api/v1/routing/config validates weights', async () => {
    const res = createResponse();

    await putConfigHandler({ body: { thresholds: {} } }, res, jest.fn());

    expect(res.statusCode).toBe(400);
    expect(res.body.error).toBe('weights is required');
  });

  test('PUT /api/v1/routing/config upserts config', async () => {
    jest.spyOn(routingConfigRepository, 'upsertConfig').mockResolvedValue({
      config_key: 'default',
      weights: { success: 0.5 },
      thresholds: {},
    });
    const res = createResponse();

    await putConfigHandler({
      body: { weights: { success: 0.5 }, thresholds: {} },
    }, res, jest.fn());

    expect(res.statusCode).toBe(200);
    expect(res.body.weights).toEqual({ success: 0.5 });
  });
});
