# Frontend-Backend Integration Plan

## Executive Summary
Connect the React frontend (`payment-orchestration-frontend`) to interact with the Express backend APIs. The backend exposes 20+ endpoints across 6 route modules. The frontend will leverage the existing Zustand stores and axios HTTP client to manage state and API communication.

---

## Current State Analysis

### Backend API Structure
The backend runs on `http://localhost:3000` (configurable via PORT env variable) with API base path `/api/v1`.

#### Available API Routes:
1. **Payments** (8 endpoints)
   - POST `/api/v1/payments` - Create payment
   - GET `/api/v1/payments/{id}` - Get by ID
   - GET `/api/v1/payments?merchant_order_id={id}` - Get by merchant order ID
   - POST `/api/v1/payments/{id}/capture` - Capture authorized payment
   - POST `/api/v1/payments/{id}/void` - Void payment
   - POST `/api/v1/payments/{id}/refund` - Initiate refund
   - GET `/api/v1/payments/{id}/refunds` - List refunds
   - GET `/api/v1/payments/{id}/timeline` - Get state history

2. **Webhooks** (4 endpoints)
   - POST `/api/v1/webhooks/razorpay`
   - POST `/api/v1/webhooks/stripe`
   - POST `/api/v1/webhooks/payu`
   - POST `/api/v1/webhooks/upi`

3. **Gateways** (4 endpoints)
   - GET `/api/v1/gateways` - List configured gateways
   - GET `/api/v1/gateways/{name}/health` - Gateway health
   - GET `/api/v1/gateways/{name}/metrics` - Gateway metrics
   - PUT `/api/v1/gateways/{name}/config` - Update config

4. **Analytics** (2 endpoints)
   - GET `/api/v1/analytics/success-rate` - Success rate metrics
   - GET `/api/v1/analytics/volume` - Transaction volume

5. **Routing** (1 endpoint)
   - GET `/api/v1/routing/config` - Get routing weights

6. **Reconciliation** (2 endpoints)
   - POST `/api/v1/reconciliation/trigger` - Trigger reconciliation
   - GET `/api/v1/reconciliation/reports/{run_id}` - Get report

7. **Health** (1 endpoint)
   - GET `/api/v1/health` - System health check

### Frontend Structure
**Current Stack:**
- React 19 + TypeScript
- Zustand (state management)
- Axios (HTTP client - already configured)
- React Router (navigation)
- React Hot Toast (notifications)
- Recharts (data visualization)
- Tailwind CSS (styling)

**Existing Files:**
- `src/api/client.ts` - Axios client with API key interceptor
- `src/store/authStore.ts` - Authentication state
- `src/store/paymentStore.ts` - Payment state
- `src/store/gatewayStore.ts` - Gateway state
- `src/pages/` - Dashboard, Payments, Gateways, Login pages

---

## Integration Architecture

### Layer 1: HTTP Client Configuration
**File:** `src/api/client.ts` ✅ (Already exists)

**Current Implementation:**
```typescript
- Base URL: /api/v1
- Timeout: 10 seconds
- Request interceptor: Adds X-API-Key header from localStorage
```

**Required Enhancements:**
1. Add error handling interceptor
2. Add response transformation
3. Add retry logic for failed requests
4. Add request loading state management
5. Handle 401/403 authentication errors

### Layer 2: API Service Modules
**Files to Create:**

#### 2.1 `src/api/services/payments.ts`
Wrapper functions for payment endpoints:
```
- createPayment(data)
- getPayment(id)
- getPaymentByMerchantOrderId(orderId)
- capturePayment(id, data)
- voidPayment(id, data)
- refundPayment(id, data)
- getPaymentRefunds(id)
- getPaymentTimeline(id)
```

#### 2.2 `src/api/services/gateways.ts`
Wrapper functions for gateway endpoints:
```
- listGateways()
- getGatewayHealth(name)
- getGatewayMetrics(name)
- updateGatewayConfig(name, config)
```

#### 2.3 `src/api/services/analytics.ts`
Wrapper functions for analytics:
```
- getSuccessRate(period)
- getTransactionVolume(period)
```

#### 2.4 `src/api/services/reconciliation.ts`
Wrapper functions for reconciliation:
```
- triggerReconciliation()
- getReconciliationReport(runId)
```

#### 2.5 `src/api/services/routing.ts`
Wrapper function for routing:
```
- getRoutingConfig()
```

#### 2.6 `src/api/services/health.ts`
Wrapper function for health:
```
- getSystemHealth()
```

### Layer 3: Zustand Store Updates
**Existing Stores to Enhance:**

#### 3.1 `src/store/authStore.ts`
**Current State:** Basic authentication
**Required Additions:**
```typescript
- setApiKey(key: string)
- checkAuthStatus()
- logout()
- isLoading: boolean
- error: string | null
```

#### 3.2 `src/store/paymentStore.ts`
**Current State:** Likely empty or placeholder
**Required Additions:**
```typescript
State:
- payments: Payment[]
- currentPayment: Payment | null
- isLoading: boolean
- error: string | null
- pagination: { page, limit, total }

Actions:
- fetchPayments(filters?, pagination?)
- fetchPaymentById(id)
- fetchPaymentByMerchantOrderId(orderId)
- createPayment(data)
- capturePayment(id, data)
- voidPayment(id, data)
- refundPayment(id, data)
- fetchPaymentRefunds(id)
- fetchPaymentTimeline(id)
```

#### 3.3 `src/store/gatewayStore.ts`
**Current State:** Likely empty or placeholder
**Required Additions:**
```typescript
State:
- gateways: Gateway[]
- gatewayHealth: Map<string, HealthStatus>
- gatewayMetrics: Map<string, Metrics>
- isLoading: boolean
- error: string | null

Actions:
- fetchGateways()
- fetchGatewayHealth(name)
- fetchGatewayMetrics(name)
- updateGatewayConfig(name, config)
```

#### 3.4 `src/store/analyticsStore.ts` (New)
**Required State & Actions:**
```typescript
State:
- successRateData: any[]
- volumeData: any[]
- period: string ('24h' | '7d' | '30d')
- isLoading: boolean
- error: string | null

Actions:
- fetchSuccessRate(period)
- fetchTransactionVolume(period)
- setPeriod(period)
```

#### 3.5 `src/store/reconciliationStore.ts` (New)
**Required State & Actions:**
```typescript
State:
- reports: ReconciliationReport[]
- currentReport: ReconciliationReport | null
- isLoading: boolean
- error: string | null

Actions:
- triggerReconciliation()
- fetchReconciliationReport(runId)
```

### Layer 4: React Components Integration
**Pages to Update:**

#### 4.1 `src/pages/Login.tsx`
**Integration Points:**
- Validate API key with backend (GET /health or custom endpoint)
- Store API key in localStorage
- Handle authentication errors
- Redirect to dashboard on success

#### 4.2 `src/pages/Dashboard.tsx`
**Integration Points:**
- Fetch payment stats: Total volume, success rate, active gateways, total orders
- Display real-time data from `/analytics/success-rate` and `/analytics/volume`
- Show gateway health status from `/gateways` and `/gateways/{name}/health`
- Display transaction volume chart with data from analytics endpoints
- Show active/inactive gateways with health indicators
- Refresh interval: 30-60 seconds for real-time data

#### 4.3 `src/pages/Payments.tsx`
**Integration Points:**
- Fetch list: GET `/payments` with pagination/filtering
- Create payment: POST `/payments` via modal form
- View payment details: GET `/payments/{id}` or `/payments?merchant_order_id={id}`
- Capture payment: POST `/payments/{id}/capture`
- Void payment: POST `/payments/{id}/void`
- Refund payment: POST `/payments/{id}/refund`
- View payment timeline: GET `/payments/{id}/timeline`
- View refunds: GET `/payments/{id}/refunds`
- Table features: Sort, filter, pagination, search by merchant order ID

#### 4.4 `src/pages/Gateways.tsx`
**Integration Points:**
- Fetch gateways: GET `/gateways`
- Display gateway health: GET `/gateways/{name}/health`
- Display metrics: GET `/gateways/{name}/metrics` (response time, error rate)
- Update config: PUT `/gateways/{name}/config`
- Real-time health status with color indicators
- Performance metrics visualization

---

## Implementation Steps

### Phase 1: Foundation (Days 1-2)
1. **Enhance HTTP Client** (`src/api/client.ts`)
   - Add response interceptor for error handling
   - Add retry logic
   - Add loading state management

2. **Create API Service Modules**
   - `src/api/services/payments.ts`
   - `src/api/services/gateways.ts`
   - `src/api/services/analytics.ts`
   - `src/api/services/reconciliation.ts`
   - `src/api/services/routing.ts`
   - `src/api/services/health.ts`

### Phase 2: State Management (Days 2-3)
1. Enhance `src/store/authStore.ts`
2. Enhance `src/store/paymentStore.ts`
3. Enhance `src/store/gatewayStore.ts`
4. Create `src/store/analyticsStore.ts`
5. Create `src/store/reconciliationStore.ts`
6. Create `src/store/useStore.ts` (combined hook for convenience)

### Phase 3: Component Integration (Days 3-5)
1. Update `Login.tsx` - Authentication flow
2. Update `Dashboard.tsx` - Real-time dashboard data
3. Update `Payments.tsx` - Payment management CRUD
4. Update `Gateways.tsx` - Gateway configuration
5. Create `Payments/PaymentDetail.tsx` (if not exists) - Detailed payment view
6. Create `Gateways/GatewayDetail.tsx` (if not exists) - Detailed gateway view

### Phase 4: Features & Polish (Days 5-6)
1. Implement error handling & toast notifications
2. Add loading states & skeleton loaders
3. Implement pagination & lazy loading
4. Add search/filter functionality
5. Add export/reporting features
6. Implement real-time refresh intervals

---

## Key Implementation Details

### Authentication Flow
```
1. User enters API key in Login page
2. Frontend calls any endpoint to validate (e.g., GET /health)
3. If successful (200), store key in localStorage
4. If failed (401/403), show error and clear stored key
5. All subsequent requests automatically include X-API-Key header via interceptor
```

### Error Handling Strategy
```
1. API Client catches errors from all endpoints
2. Standard error format from backend:
   {
     "success": false,
     "error": {
       "code": "ERROR_CODE",
       "message": "Human readable message",
       "details": { /* optional */ }
     },
     "requestId": "uuid"
   }
3. Show toast notifications for user-facing errors
4. Log requestId for debugging
5. Handle specific error codes: PAYMENT_NOT_FOUND, INVALID_STATE_TRANSITION, etc.
```

### Data Polling Strategy
```
Dashboard:
- Load initial data on page mount
- Refresh every 30-60 seconds (configurable)
- Use abort controller to cancel pending requests on unmount

Payments List:
- Load on mount with default pagination
- Refresh on user action (create, update)
- Manual refresh button

Gateways:
- Load on mount
- Refresh every 60 seconds
- Refresh on manual health check
```

### Loading & Error States
```
1. Show skeleton loaders during initial data fetch
2. Keep existing data visible during refresh
3. Show error toast with retry button
4. Disable form submission during API calls
5. Show loading spinner in button/action elements
```

---

## Environment Configuration

### Frontend `.env` (to be created/updated)
```
VITE_API_BASE_URL=http://localhost:3000/api/v1
VITE_API_TIMEOUT=10000
VITE_POLL_INTERVAL=30000
```

### Backend is already configured
- Port: 3000 (via PORT env var in `src/config/index.js`)
- API prefix: `/api/v1` (via `src/app.js`)
- CORS: Should be enabled to accept requests from frontend domain

---

## Testing Strategy

### API Integration Tests
```
- Test each service module with mock API responses
- Use MSW (Mock Service Worker) or Jest mocks
- Test error handling and retry logic
- Test interceptors (auth, errors)
```

### Store Tests
```
- Test state mutations
- Test async actions
- Test error states
- Test loading states
```

### Component Tests
```
- Test API calls on mount
- Test error rendering
- Test loading states
- Test user interactions trigger correct API calls
```

---

## File Tree After Implementation

```
src/
├── api/
│   ├── client.ts                    # Enhanced HTTP client
│   └── services/
│       ├── payments.ts               # NEW
│       ├── gateways.ts               # NEW
│       ├── analytics.ts              # NEW
│       ├── reconciliation.ts         # NEW
│       ├── routing.ts                # NEW
│       └── health.ts                 # NEW
├── store/
│   ├── authStore.ts                 # ENHANCED
│   ├── paymentStore.ts              # ENHANCED
│   ├── gatewayStore.ts              # ENHANCED
│   ├── analyticsStore.ts            # NEW
│   ├── reconciliationStore.ts       # NEW
│   └── useStore.ts                  # NEW (optional, convenience hook)
├── pages/
│   ├── Login.tsx                    # ENHANCED
│   ├── Dashboard.tsx                # ENHANCED
│   ├── Payments.tsx                 # ENHANCED
│   ├── Gateways.tsx                 # ENHANCED
│   └── payments/                    # NEW (if needed)
│       └── PaymentDetail.tsx         # NEW
├── hooks/                           # NEW
│   ├── usePayments.ts               # Custom hook for payments
│   ├── useGateways.ts               # Custom hook for gateways
│   └── useAnalytics.ts              # Custom hook for analytics
└── ...existing files
```

---

## Type Definitions

### Create `src/types/index.ts`

```typescript
// API Response Wrapper
export interface ApiResponse<T> {
  success: boolean;
  data: T;
  requestId: string;
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: Record<string, any>;
  };
  requestId: string;
}

// Payment Types
export interface Payment {
  id: string;
  merchantId: string;
  merchantOrderId: string;
  amountPaise: number;
  currency: string;
  state: 'CREATED' | 'AUTHORIZED' | 'CAPTURED' | 'VOIDED' | 'REFUNDED' | 'PARTIALLY_REFUNDED' | 'SETTLEMENT_COMPLETED';
  paymentMethod: 'CARD' | 'UPI' | 'NETBANKING' | 'WALLET';
  gatewayReference?: string;
  createdAt: string;
  updatedAt: string;
}

export interface Refund {
  id: string;
  paymentId: string;
  amountPaise: number;
  reason: string;
  status: string;
  createdAt: string;
}

// Gateway Types
export interface Gateway {
  name: string;
  enabled: boolean;
  config: Record<string, any>;
  createdAt: string;
  updatedAt: string;
}

export interface GatewayHealth {
  gateway: string;
  status: 'UP' | 'DOWN' | 'DEGRADED' | 'UNKNOWN';
  isHealthy: boolean;
  lastChecked: string;
  metrics: {
    responseTimeMs: number;
    errorRate: number;
  };
}

// Analytics Types
export interface SuccessRateData {
  period: string;
  metrics: Array<{ timestamp: string; rate: number }>;
}

export interface VolumeData {
  period: string;
  metrics: Array<{ timestamp: string; volume: number; successCount: number; failureCount: number }>;
}

// Health Types
export interface HealthStatus {
  status: 'UP' | 'DOWN';
  timestamp: string;
  services: {
    database: 'UP' | 'DOWN';
  };
}
```

---

## Migration Checklist

- [ ] Phase 1: HTTP Client & Services
  - [ ] Enhance client.ts with interceptors
  - [ ] Create all service modules
  - [ ] Add TypeScript types
  - [ ] Test service modules

- [ ] Phase 2: State Management
  - [ ] Update authStore
  - [ ] Enhance paymentStore
  - [ ] Enhance gatewayStore
  - [ ] Create analyticsStore
  - [ ] Create reconciliationStore
  - [ ] Test stores

- [ ] Phase 3: Component Integration
  - [ ] Update Login page
  - [ ] Update Dashboard
  - [ ] Update Payments page
  - [ ] Update Gateways page
  - [ ] Add new detail pages if needed

- [ ] Phase 4: Polish
  - [ ] Add comprehensive error handling
  - [ ] Implement loading states
  - [ ] Add toast notifications
  - [ ] Implement pagination
  - [ ] Add search/filter
  - [ ] Test all flows

- [ ] Documentation
  - [ ] Update README
  - [ ] Add API integration guide
  - [ ] Document environment setup

---

## Backend No-Change Requirements

✅ **Confirmed:** No backend modifications needed
- Backend already exposes all required endpoints
- Authentication via X-API-Key header already implemented
- Error response format already standardized
- CORS should be configured (already done in express app)
- All business logic is backend-side

---

## Notes

1. **CORS Configuration**: Backend should have CORS enabled to accept requests from `http://localhost:3000` (frontend dev server)
2. **API Key**: Backend requires `X-API-Key` header - already implemented in client interceptor
3. **Error Codes**: Refer to backend documentation for specific error codes to handle
4. **Webhook Handling**: Frontend doesn't need to handle webhooks (they're backend-to-backend)
5. **Request IDs**: All responses include `requestId` for debugging - use in error logs

---

## Success Criteria

✅ Dashboard displays real-time payment metrics
✅ Users can create, view, capture, void, and refund payments
✅ Gateway health and metrics displayed with real-time updates
✅ Analytics showing success rates and transaction volumes
✅ Authentication via API key working correctly
✅ Error handling with user-friendly messages
✅ Loading states and smooth UX transitions
✅ Pagination and filtering working on payment lists
✅ All API endpoints successfully consumed by frontend
