/**
 * Kit API v4 helpers (Free plan only: forms + subscribers, no Automations/Sequences).
 *
 * One-step access design (Kit Free constraint):
 * Kit cannot change an existing subscriber's state via API (create/update upsert
 * only sets state on first create). Creating as inactive + form DOI sends a Kit
 * confirmation email, which would be a second email alongside our Zoho link.
 *
 * Reliable free-plan path:
 *   1) Do not create Kit subscribers until the reader clicks our magic link.
 *   2) On confirm, create with state "active" (API-confirmed) and add to the form.
 *   3) Kit form should auto-confirm (confirmation email OFF or auto-confirm ON)
 *      so cancelled readers who opt in again are not sent a second Kit email.
 *   4) Never recreate an active subscriber as inactive.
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

/** Look up a subscriber by email across all Kit states. */
export async function getSubscriberByEmail(env, email) {
  const listed = await kitRequest(
    env,
    "GET",
    `/subscribers?email_address=${encodeURIComponent(email)}&status=all&per_page=1&slim=true`
  );
  return (listed.subscribers || [])[0] || null;
}

/**
 * Create a new subscriber as active (API-confirmed), or update first name if they
 * already exist. Does not change state on existing rows (Kit limitation).
 * Never pass state "inactive" here: that would force Kit DOI for new users.
 */
export async function createActiveSubscriber(env, email, firstName) {
  return kitRequest(env, "POST", "/subscribers", {
    email_address: email,
    first_name: firstName || null,
    state: "active"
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

  let subscriber;
  try {
    subscriber = await getSubscriberByEmail(env, email);
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  if (!subscriber) {
    return { ok: false, reason: "not_found" };
  }
  if (String(subscriber.state).toLowerCase() !== "active") {
    return {
      ok: false,
      reason: "not_active",
      state: String(subscriber.state).toLowerCase(),
      subscriberId: subscriber.id
    };
  }

  let onForm;
  try {
    onForm = await isActiveFormMember(env, email);
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  if (!onForm) {
    return {
      ok: false,
      reason: "not_on_form",
      state: "active",
      subscriberId: subscriber.id
    };
  }

  return { ok: true, subscriberId: subscriber.id, state: "active" };
}

/**
 * After the reader verifies ownership via our magic link, ensure they are an
 * active MbDD form member. Safe for new, pending, cancelled (with Kit form
 * auto-confirm), and active-but-not-on-form readers. Never creates inactive.
 */
export async function activateConfirmedSubscriber(env, email, firstName, referrer) {
  if (!env.KIT_API_KEY || !env.KIT_FORM_ID) {
    return { ok: false, reason: "kit_unconfigured" };
  }

  let existing;
  try {
    existing = await getSubscriberByEmail(env, email);
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  const state = existing
    ? String(existing.state || "").toLowerCase()
    : "missing";

  // Never demote an active subscriber by recreating them as inactive.
  if (state === "active") {
    try {
      if (firstName) {
        await createActiveSubscriber(env, email, firstName);
      }
      await addSubscriberToForm(env, email, referrer);
    } catch (err) {
      return { ok: false, reason: err.code || "kit_unavailable" };
    }
    return verifyConfirmedFormMember(env, email);
  }

  if (state === "missing") {
    try {
      await createActiveSubscriber(env, email, firstName);
      await addSubscriberToForm(env, email, referrer);
    } catch (err) {
      return { ok: false, reason: err.code || "kit_unavailable" };
    }
    return verifyConfirmedFormMember(env, email);
  }

  // cancelled / inactive / bounced / complained: Kit will not flip state via
  // create upsert. Re-adding to the form is the free-plan resubscribe path;
  // with form auto-confirm ON this can restore active membership without a
  // second Kit confirmation email.
  try {
    if (firstName) {
      await createActiveSubscriber(env, email, firstName);
    }
    await addSubscriberToForm(env, email, referrer);
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  return verifyConfirmedFormMember(env, email);
}

/** Classify Kit membership for the unified access request (internal only). */
export async function classifySubscriber(env, email) {
  if (!env.KIT_API_KEY || !env.KIT_FORM_ID) {
    return { kind: "error", reason: "kit_unconfigured" };
  }

  let subscriber;
  try {
    subscriber = await getSubscriberByEmail(env, email);
  } catch (err) {
    return { kind: "error", reason: err.code || "kit_unavailable" };
  }

  if (!subscriber) {
    return { kind: "new" };
  }

  const state = String(subscriber.state || "").toLowerCase();
  if (state !== "active") {
    return { kind: "needs_activation", state: state, subscriberId: subscriber.id };
  }

  let onForm;
  try {
    onForm = await isActiveFormMember(env, email);
  } catch (err) {
    return { kind: "error", reason: err.code || "kit_unavailable" };
  }

  if (onForm) {
    return { kind: "active_member", subscriberId: subscriber.id };
  }
  return { kind: "active_not_on_form", subscriberId: subscriber.id };
}
