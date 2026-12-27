export function getApiBase() {
  return import.meta.env.PUBLIC_API_URL || "http://localhost:3063";
}

export function clearLegacySessionToken() {
  try {
    localStorage.removeItem("api_token");
  } catch {
    // localStorage may be unavailable in private or restricted contexts.
  }
}

export function webFetch(input: RequestInfo | URL, init: RequestInit = {}) {
  clearLegacySessionToken();
  const headers = new Headers(init.headers);
  if (!headers.has("X-Client-Platform")) {
    headers.set("X-Client-Platform", "web");
  }
  return fetch(input, {
    ...init,
    headers,
    credentials: "include",
  });
}
