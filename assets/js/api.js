/* ============================================================
   J Park Hotel — central API client
   Thin fetch wrapper that attaches auth headers and normalises
   errors into { error, offline } objects so callers don't have
   to handle network exceptions directly.

   Usage:
     const data = await JPark.api.get('/api/content');
     if (data.error) { ... } else { use data }
   ============================================================ */
(function () {
  "use strict";
  window.JPark = window.JPark || {};

  function cfg() {
    return (window.JPark.config || { apiBase: "http://localhost:3000" });
  }

  // Plain fetch() has no timeout — left alone, a stalled request (e.g. Neon's
  // compute waking from autosuspend, see backend/db.js) hangs until the OS
  // gives up, which can run to several minutes. Live chat felt this worst:
  // messages are sent one-at-a-time in order (see postChain in chat.js), so
  // one hung request stalled everything typed after it. 20s gives a real
  // Neon cold-start (backend now caps its own connection attempt at 10s)
  // room to finish and still come back as a normal response; past that this
  // fails fast into the existing offline/retry path instead of hanging.
  const REQUEST_TIMEOUT_MS = 20000;
  function fetchWithTimeout(url, opts) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    return fetch(url, Object.assign({}, opts, { signal: controller.signal }))
      .finally(() => clearTimeout(timer));
  }

  function authHeaders() {
    const headers = { "Content-Type": "application/json" };
    // Staff bearer token
    const AT = window.JPark.authToken;
    if (AT) {
      const token = AT.get();
      if (token) headers["Authorization"] = "Bearer " + token;
    }
    return headers;
  }

  // Real server round-trip that renews the SAME session's access token
  // (see backend/routes/auth.js's POST /refresh). Replaces the old
  // client-side self-signing "recovery," which the hardened server always
  // rejected — that mismatch is what silently froze the whole staff
  // console for days once the old 12h token expired. De-duplicated via a
  // shared in-flight promise so the several 6s pollers that can all hit a
  // 401 on the same tick don't each independently call /refresh.
  let refreshPromise = null;
  function refreshToken() {
    const AT = window.JPark && window.JPark.authToken;
    if (!AT || !AT.get()) return Promise.resolve(false); // nothing to refresh
    if (refreshPromise) return refreshPromise;
    const base = cfg().apiBase;
    refreshPromise = fetchWithTimeout(base + "/api/auth/refresh", {
      method: "POST",
      headers: authHeaders(),
    })
      .then(async (res) => {
        if (res.ok) {
          let data = null;
          try { data = await res.json(); } catch (_) {}
          if (data && data.token) { AT.setToken(data.token); return true; }
          return false;
        }
        // Only the server refusing THIS session is final: signed out,
        // revoked by an admin, IP banned, account deactivated, or a token it
        // never issued. Then send the user back to a real login screen.
        if (res.status === 401 || res.status === 403) {
          window.dispatchEvent(new CustomEvent("jpark:force-logout"));
        }
        // Anything else (429, 5xx while the database wakes, a deploy in
        // progress) is temporary: keep the session and try again on the next
        // poll. This used to log the front desk out on any hiccup.
        return false;
      })
      .catch(() => false) // network down / timed out — temporary, same as above
      .finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function request(method, path, body) {
    const base = cfg().apiBase;
    try {
      const opts = { method, headers: authHeaders() };
      if (body !== undefined && body !== null) opts.body = JSON.stringify(body);
      const res = await fetchWithTimeout(base + path, opts);
      let data;
      try { data = await res.json(); } catch (_) { data = {}; }
      if (!res.ok) {
        // On 401, try a real refresh and retry once. Handles the common
        // "access token expired mid-shift" case transparently, with no
        // visible interruption, as long as the session itself is still
        // valid server-side.
        if (res.status === 401) {
          const refreshed = await refreshToken();
          if (refreshed) {
            const opts2 = { method, headers: authHeaders() };
            if (body !== undefined && body !== null) opts2.body = JSON.stringify(body);
            const res2 = await fetchWithTimeout(base + path, opts2);
            let data2;
            try { data2 = await res2.json(); } catch (_) { data2 = {}; }
            if (!res2.ok) return { error: data2.error || ("HTTP " + res2.status), status: res2.status, code: data2.code };
            return data2;
          }
        }
        // `code` rides along so a caller can tell two failures with the same
        // HTTP status apart (a 409 from a duplicate username vs. one from the
        // staff-account ceiling) and show the right translated message.
        return { error: data.error || ("HTTP " + res.status), status: res.status, code: data.code };
      }
      return data;
    } catch (e) {
      // Network error / API unreachable
      return { error: "Network error", offline: true };
    }
  }

  window.JPark.api = {
    get:   (path)        => request("GET",    path, null),
    post:  (path, body)  => request("POST",   path, body),
    patch: (path, body)  => request("PATCH",  path, body),
    put:   (path, body)  => request("PUT",    path, body),
    del:   (path)        => request("DELETE", path, null),
    /* Convenience: return true when the result looks offline */
    isOffline: (result)  => !!(result && result.offline),
  };
})();
