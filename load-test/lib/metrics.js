// Custom metrics so the k6 summary breaks down latency/errors per step of
// the auth journey instead of one blended http_req_duration number.
import { Trend, Rate } from 'k6/metrics';

export const otpRequestDuration = new Trend('otp_request_duration', true);
export const otpVerifyDuration = new Trend('otp_verify_duration', true);
export const profileDuration = new Trend('profile_duration', true);
export const vehicleDuration = new Trend('vehicle_duration', true);
export const refreshDuration = new Trend('refresh_duration', true);
export const logoutDuration = new Trend('logout_duration', true);

export const journeyErrors = new Rate('journey_errors');
