/**
 * Kit API v4 helpers (Free plan only: forms + subscribers, no Automations/Sequences).
 *
 * Consistency (official Kit docs):
 *   - List/filter endpoints (including GET /subscribers?email_address= and
 *     form subscriber lists) are eventually consistent (~30s median, up to 5 min).
 *   - Write responses and GET /subscribers/:id are strongly consistent.
 * After activate, trust write responses and record a D1 membership grant. Session
 * checks use GET-by-id for state so unsubscribes revoke access immediately, without
 * depending on lagging list reads for newly confirmed readers.
 *
 * State constraints (official Kit docs):
 *   - POST /subscribers upsert cannot change an existing subscriber's state.
 *   - New readers: create as active after our Zoho verification (never inactive).
 *   - Cancelled: re-add to the form (Kit's documented resubscribe path).
 *   - Inactive already on a DOI form may not get another Kit incentive email;
 *     if form add cannot make them active, do not loop them through resubmit.
 *   - Bounced / complained: never reactivate.
 *
 * Kit form settings for one Zoho email:
 *   Turn OFF "Send confirmation email" on the MbDD form. API-created active
 *   subscribers still receive Kit's confirmation email when that setting is on.
 *   Do not embed this form publicly without DOI; our Worker is the intake after
 *   Zoho verification. See Worker README.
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

/** Strongly consistent subscriber lookup by id. */
export async function getSubscriberById(env, subscriberId) {
  if (!subscriberId) return null;
  const data = await kitRequest(env, "GET", `/subscribers/${subscriberId}`);
  return data.subscriber || null;
}

/**
 * Look up by email via list endpoint (eventually consistent).
 * Prefer getSubscriberById once an id is known.
 */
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
 * Eventually consistent. Prefer membership grants for newly confirmed readers.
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

function subscriberState(subscriber) {
  return String((subscriber && subscriber.state) || "").toLowerCase();
}

/**
 * After Zoho verification, activate newsletter membership using write responses
 * (strongly consistent). Does not re-read list endpoints.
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

  const priorState = existing ? subscriberState(existing) : "missing";

  if (priorState === "bounced" || priorState === "complained") {
    return {
      ok: false,
      reason: "blocked_state",
      state: priorState,
      subscriberId: existing && existing.id
    };
  }

  let subscriber;
  try {
    if (priorState === "missing") {
      const created = await createActiveSubscriber(env, email, firstName);
      subscriber = created.subscriber;
    } else if (priorState === "active") {
      if (firstName) {
        const updated = await createActiveSubscriber(env, email, firstName);
        subscriber = updated.subscriber || existing;
      } else {
        subscriber = existing;
      }
    } else {
      // cancelled or inactive: Kit upsert cannot flip state. Re-add to form
      // (documented resubscribe path). Prefer strongly consistent GET-by-id
      // after the form write when we already have an id.
      if (firstName) {
        await createActiveSubscriber(env, email, firstName);
      }
      subscriber = existing;
    }

    const formResult = await addSubscriberToForm(env, email, referrer);
    if (formResult && formResult.subscriber) {
      subscriber = formResult.subscriber;
    }

    if (subscriber && subscriber.id && priorState !== "missing" && priorState !== "active") {
      try {
        const fresh = await getSubscriberById(env, subscriber.id);
        if (fresh) subscriber = fresh;
      } catch (err) {
        return { ok: false, reason: err.code || "kit_unavailable" };
      }
    }
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  const state = subscriberState(subscriber);
  if (!subscriber || !subscriber.id) {
    return { ok: false, reason: "kit_unavailable" };
  }
  if (state !== "active") {
    return {
      ok: false,
      reason: priorState === "inactive" ? "inactive_unrecoverable" : "not_active",
      state: state,
      subscriberId: subscriber.id
    };
  }

  return {
    ok: true,
    subscriberId: subscriber.id,
    state: "active",
    source: "write_trust"
  };
}

/**
 * Verify access for an existing session or sign-in confirm.
 * Prefer strongly consistent GET-by-id when kitSubscriberId is known.
 * hasFormGrant is true only during the short post-activation grace window;
 * after that, form list pagination must confirm membership so removals revoke access.
 */
export async function verifyConfirmedFormMember(env, email, options) {
  const opts = options || {};
  if (!env.KIT_API_KEY || !env.KIT_FORM_ID) {
    return { ok: false, reason: "kit_unconfigured" };
  }

  let subscriber;
  try {
    if (opts.kitSubscriberId) {
      subscriber = await getSubscriberById(env, opts.kitSubscriberId);
    } else {
      subscriber = await getSubscriberByEmail(env, email);
    }
  } catch (err) {
    return { ok: false, reason: err.code || "kit_unavailable" };
  }

  if (!subscriber) {
    return { ok: false, reason: "not_found" };
  }
  if (subscriberState(subscriber) !== "active") {
    return {
      ok: false,
      reason: "not_active",
      state: subscriberState(subscriber),
      subscriberId: subscriber.id
    };
  }

  if (opts.hasFormGrant === true) {
    return { ok: true, subscriberId: subscriber.id, state: "active" };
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

  const state = subscriberState(subscriber);
  if (state === "bounced" || state === "complained") {
    return {
      kind: "blocked",
      state: state,
      subscriberId: subscriber.id
    };
  }
  if (state !== "active") {
    return {
      kind: "needs_activation",
      state: state,
      subscriberId: subscriber.id
    };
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
