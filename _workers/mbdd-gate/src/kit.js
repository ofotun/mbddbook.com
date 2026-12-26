/**
 * Kit API v4 helpers (Free plan only: forms + subscribers, no Automations/Sequences).
 *
 * Double opt-in rule (official Kit docs):
 * API-created subscribers default to confirmed/active. To preserve DOI:
 *   1) POST /v4/subscribers with state: "inactive"
 *   2) POST /v4/forms/{id}/subscribers
 * Form settings: confirmation email ON, auto-confirm OFF.
 *
 * Form membership: GET /v4/forms/{id}/subscribers does NOT support email_address.
 * Paginate active form subscribers (per_page up to 1000, cursor via after=end_cursor).
 */

const KIT_API = "https://api.kit.com/v4";
const FORM_PAGE_SIZE = 1000;
const FORM_MAX_PAGES = 100;

export async function kitRequest(env, method, path, body) {
  if (!env.KIT_API_KEY) {
    const err = new Error("kit_unconfigured");
    err.code = "kit_unconfigured";
    throw err;
  }
  const res = await fetch(KIT_API + path, {
    method,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Kit-Api-Key": env.KIT_API_KEY
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(function () {
    return {};
  });
  if (!res.ok) {
    const err = new Error("kit_error");
    err.code = "kit_error";
    err.status = res.status;
    err.details = data.errors || data;
    throw err;
  }
  return data;
}

/** Create or upsert as inactive so DOI is not bypassed. */
export async function createInactiveSubscriber(env, email, firstName) {
  return kitRequest(env, "POST", "/subscribers", {
    email_address: email,
    first_name: firstName || null,
    state: "inactive"
  });
}

export async function addSubscriberToForm(env, email, referrer) {
  const formId = env.KIT_FORM_ID;
  if (!formId) {
    const err = new Error("kit_unconfigured");
    err.code = "kit_unconfigured";
    throw err;
  }
  return kitRequest(env, "POST", `/forms/${formId}/subscribers`, {
    email_address: email,
    referrer: referrer || null
  });
}

/**
 * Walk active form subscribers with cursor pagination until email is found.
 * Fail closed on Kit errors. Stops early when found.
 */
export async function isActiveFormMember(env, email) {
  let after = null;
  for (let page = 0; page < FORM_MAX_PAGES; page++) {
    let path =
      `/forms/${env.KIT_FORM_ID}/subscribers` +
      `?status=active&per_page=${FORM_PAGE_SIZE}&slim=true`;
    if (after) {
      path += `&after=${encodeURIComponent(after)}`;
    }
    const data = await kitRequest(env, "GET", path);
    const subscribers = data.subscribers || [];
    const found = subscribers.some(function (s) {
      return String(s.email_address || "").toLowerCase() === email;
    });
    if (found) return true;

    const pagination = data.pagination || {};
    if (!pagination.has_next_page) return false;
    after = pagination.end_cursor;
    if (!after) return false;
  }
  return false;
}

/**
 * Access requires:
 * 1) subscriber.state === "active" (confirmed, not cancelled/inactive/bounced)
 * 2) subscriber appears on the specific MbDD form with active status
 * Fail closed on Kit errors / missing config.
 */
export async function verifyConfirmedFormMember(env, email) {
  if (!env.KIT_API_KEY || !env.KIT_FORM_ID) {
    return { ok: false, reason: "kit_unconfigured" };
  }

  let listed;
  try {
    listed = await kitRequest(
      env,
      "GET",
      `/subscribers?email_address=${encodeURIComponent(email)}&status=all&per_page=1&slim=true`
    );
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  const subscriber = (listed.subscribers || [])[0];
  if (!subscriber) {
    return { ok: false, reason: "not_found" };
  }
  if (String(subscriber.state).toLowerCase() !== "active") {
    return {
      ok: false,
      reason: "not_active",
      state: String(subscriber.state).toLowerCase()
    };
  }

  let onForm;
  try {
    onForm = await isActiveFormMember(env, email);
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  if (!onForm) {
    return { ok: false, reason: "not_on_form" };
  }

  return { ok: true, subscriberId: subscriber.id, state: "active" };
}

export async function subscribeWithDoubleOptIn(env, email, firstName, referrer) {
  await createInactiveSubscriber(env, email, firstName);
  await addSubscriberToForm(env, email, referrer);
  return { status: "pending_confirmation" };
}
