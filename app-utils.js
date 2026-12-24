export function resolveVariables(value, variables = {}) {
  return String(value).replace(/\{\{([^}]+)\}\}/g, (_, key) => {
    const replacement = variables[key.trim()];
    return replacement === undefined ? `{{${key}}}` : String(replacement);
  });
}

export function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;",
  })[character]);
}

export function parseCsv(text) {
  const [header, ...lines] = text.trim().split(/\r?\n/);
  const keys = header.split(",");
  return lines.map((line) =>
    Object.fromEntries(
      keys.map((key, index) => [key.trim(), line.split(",")[index]?.trim()])
    )
  );
}

export function applyAuth(auth = { type: "none" }, headers = {}, params = {}) {
  if (auth.type === "bearer") headers.Authorization = `Bearer ${auth.token}`;
  if (auth.type === "basic") {
    headers.Authorization = `Basic ${btoa(`${auth.username}:${auth.password}`)}`;
  }
  if (auth.type === "apikey" && auth.location === "query") {
    params[auth.key] = auth.value;
  }
  if (auth.type === "apikey" && auth.location !== "query") {
    headers[auth.key] = auth.value;
  }
  if (auth.type === "oauth2") {
    headers.Authorization = `Bearer ${auth.token}`;
  }
  return { headers, params };
}

export function buildRequestConfig(
  request,
  variables = {},
  data = {},
  signal,
  file = null
) {
  const mergedVariables = { ...variables, ...data };
  const resolvedUrl = resolveVariables(request.url, mergedVariables);
  const params = Object.fromEntries(
    (request.params || [])
      .filter((pair) => pair.enabled && pair.key)
      .map((pair) => [
        resolveVariables(pair.key, mergedVariables),
        resolveVariables(pair.value, mergedVariables),
      ])
  );
  const headers = Object.fromEntries(
    (request.headers || [])
      .filter((pair) => pair.enabled && pair.key)
      .map((pair) => [
        resolveVariables(pair.key, mergedVariables),
        resolveVariables(pair.value, mergedVariables),
      ])
  );

  let body;
  if (request.bodyMode === "json") {
    body = JSON.parse(resolveVariables(request.body, mergedVariables));
  } else if (request.bodyMode === "text") {
    body = resolveVariables(request.bodyText, mergedVariables);
  } else if (
    request.bodyMode === "form" ||
    request.bodyMode === "urlencoded"
  ) {
    body = Object.fromEntries(
      (request.bodyPairs || [])
        .filter((pair) => pair.enabled && pair.key)
        .map((pair) => [
          resolveVariables(pair.key, mergedVariables),
          resolveVariables(pair.value, mergedVariables),
        ])
    );
  } else if (request.bodyMode === "multipart") {
    body = new FormData();
    (request.bodyPairs || [])
      .filter((pair) => pair.enabled && pair.key)
      .forEach((pair) =>
        body.append(
          resolveVariables(pair.key, mergedVariables),
          resolveVariables(pair.value, mergedVariables)
        )
      );
    if (file) body.append("file", file);
  } else if (request.bodyMode === "graphql") {
    body = {
      query: resolveVariables(request.graphqlQuery, mergedVariables),
      variables: JSON.parse(
        resolveVariables(request.graphqlVariables, mergedVariables)
      ),
    };
  }

  applyAuth(request.auth, headers, params);
  const url = request.proxyUrl
    ? `${request.proxyUrl.replace(/\/$/, "")}?url=${encodeURIComponent(
        resolvedUrl
      )}`
    : resolvedUrl;

  return {
    url,
    method: request.method,
    params,
    headers,
    data: body,
    timeout: request.timeout,
    maxRedirects: request.redirects ? 5 : 0,
    signal,
  };
}
