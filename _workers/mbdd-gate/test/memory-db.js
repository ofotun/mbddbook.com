/** Minimal D1-like in-memory database for Worker unit tests. */

export function createMemoryDb() {
  const tables = {
    login_tokens: [],
    sessions: [],
    rate_limits: [],
    assets: [],
    asset_chunks: [],
    download_events: []
  };

  function prepare(sql) {
    const normalised = sql.replace(/\s+/g, " ").trim();
    return {
      bind: function () {
        const args = Array.prototype.slice.call(arguments);
        return {
          first: async function () {
            return runFirst(normalised, args, tables);
          },
          run: async function () {
            return runExec(normalised, args, tables);
          },
          all: async function () {
            return { results: runAll(normalised, args, tables) };
          }
        };
      }
    };
  }

  return {
    prepare: prepare,
    _tables: tables
  };
}

function runFirst(sql, args, tables) {
  if (sql.startsWith("SELECT count, window_start FROM rate_limits")) {
    return (
      tables.rate_limits.find(function (r) {
        return r.bucket_key === args[0];
      }) || null
    );
  }
  if (sql.startsWith("SELECT email, expires_at, consumed_at FROM login_tokens")) {
    return (
      tables.login_tokens.find(function (r) {
        return r.token_hash === args[0];
      }) || null
    );
  }
  if (sql.startsWith("SELECT email, expires_at, revoked_at FROM sessions")) {
    return (
      tables.sessions.find(function (r) {
        return r.session_hash === args[0];
      }) || null
    );
  }
  if (sql.startsWith("SELECT asset_key, object_key, filename")) {
    return (
      tables.assets.find(function (r) {
        return r.asset_key === args[0];
      }) || null
    );
  }
  return null;
}

function runAll(sql, args, tables) {
  if (sql.startsWith("SELECT chunk_index, bytes FROM asset_chunks")) {
    return tables.asset_chunks
      .filter(function (r) {
        return r.asset_key === args[0];
      })
      .sort(function (a, b) {
        return a.chunk_index - b.chunk_index;
      });
  }
  return [];
}

function runExec(sql, args, tables) {
  let changes = 0;
  if (sql.startsWith("INSERT INTO login_tokens")) {
    tables.login_tokens.push({
      token_hash: args[0],
      email: args[1],
      email_hash: args[2],
      expires_at: args[3],
      consumed_at: args[4],
      created_at: args[5]
    });
    changes = 1;
  } else if (sql.startsWith("UPDATE login_tokens SET consumed_at = ? WHERE token_hash")) {
    const row = tables.login_tokens.find(function (r) {
      return (
        r.token_hash === args[1] &&
        r.consumed_at == null &&
        Number(r.expires_at) >= Number(args[2])
      );
    });
    if (row) {
      row.consumed_at = args[0];
      changes = 1;
    }
  } else if (sql.startsWith("UPDATE login_tokens SET consumed_at = COALESCE")) {
    tables.login_tokens.forEach(function (r) {
      if (r.email_hash === args[1] && r.consumed_at == null) {
        r.consumed_at = args[0];
        changes += 1;
      }
    });
  } else if (sql.startsWith("INSERT INTO sessions")) {
    tables.sessions.push({
      session_hash: args[0],
      email: args[1],
      email_hash: args[2],
      expires_at: args[3],
      created_at: args[4],
      revoked_at: args[5]
    });
    changes = 1;
  } else if (sql.startsWith("UPDATE sessions SET revoked_at = ? WHERE email_hash")) {
    tables.sessions.forEach(function (r) {
      if (r.email_hash === args[1] && r.revoked_at == null) {
        r.revoked_at = args[0];
        changes += 1;
      }
    });
  } else if (sql.startsWith("UPDATE sessions SET revoked_at = ? WHERE session_hash")) {
    const row = tables.sessions.find(function (r) {
      return r.session_hash === args[1] && r.revoked_at == null;
    });
    if (row) {
      row.revoked_at = args[0];
      changes = 1;
    }
  } else if (sql.startsWith("INSERT INTO rate_limits")) {
    const existing = tables.rate_limits.find(function (r) {
      return r.bucket_key === args[0];
    });
    if (existing) {
      existing.count = 1;
      existing.window_start = args[1];
    } else {
      tables.rate_limits.push({
        bucket_key: args[0],
        count: 1,
        window_start: args[1]
      });
    }
    changes = 1;
  } else if (sql.startsWith("UPDATE rate_limits SET count = count + 1")) {
    const row = tables.rate_limits.find(function (r) {
      return r.bucket_key === args[0];
    });
    if (row) {
      row.count += 1;
      changes = 1;
    }
  } else if (sql.startsWith("DELETE FROM asset_chunks")) {
    const before = tables.asset_chunks.length;
    tables.asset_chunks = tables.asset_chunks.filter(function (r) {
      return r.asset_key !== args[0];
    });
    changes = before - tables.asset_chunks.length;
  } else if (sql.startsWith("INSERT INTO assets")) {
    tables.assets = tables.assets.filter(function (r) {
      return r.asset_key !== args[0];
    });
    tables.assets.push({
      asset_key: args[0],
      object_key: args[1],
      filename: args[2],
      content_type: args[3],
      size_bytes: args[4],
      chunk_count: args[5],
      updated_at: args[6],
      version: args[7] != null ? args[7] : null,
      display_label: args[8] != null ? args[8] : null
    });
    changes = 1;
  } else if (sql.startsWith("INSERT INTO asset_chunks")) {
    tables.asset_chunks.push({
      asset_key: args[0],
      chunk_index: args[1],
      bytes: args[2]
    });
    changes = 1;
  } else if (sql.startsWith("INSERT INTO download_events")) {
    tables.download_events.push({
      id: tables.download_events.length + 1,
      email: args[0],
      email_hash: args[1],
      asset_key: args[2],
      version: args[3],
      filename: args[4],
      downloaded_at: args[5]
    });
    changes = 1;
  }
  return { success: true, meta: { changes: changes }, changes: changes };
}
