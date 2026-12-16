// In production, route API requests through the frontend load balancer's Nginx
// reverse proxy. Set REACT_APP_BACKEND_URL to an absolute URL only when the
// API is intentionally hosted on a separate public origin.
export const baseUrl = process.env.REACT_APP_BACKEND_URL || "/api";
