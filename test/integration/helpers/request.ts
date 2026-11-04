import request from 'supertest';
import type { Express } from 'express';

// The optional `service-code` header is sent by the frontend / gateway to
// identify the calling microservice. Integration tests call createApp()
// directly, so this helper sets it on every request to exercise that path.
export const TEST_SERVICE_CODE = 'integration-test-service';

export function req(app: Express) {
  return {
    get: (url: string) => request(app).get(url).set('service-code', TEST_SERVICE_CODE),
    post: (url: string) => request(app).post(url).set('service-code', TEST_SERVICE_CODE),
    put: (url: string) => request(app).put(url).set('service-code', TEST_SERVICE_CODE),
    patch: (url: string) => request(app).patch(url).set('service-code', TEST_SERVICE_CODE),
    delete: (url: string) => request(app).delete(url).set('service-code', TEST_SERVICE_CODE),
  };
}
