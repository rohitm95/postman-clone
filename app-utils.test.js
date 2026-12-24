import { describe, expect, it } from "vitest";
import {
  applyAuth,
  buildRequestConfig,
  escapeAttribute,
  parseCsv,
  resolveVariables,
} from "./app-utils";

describe("resolveVariables", () => {
  it("replaces known variables and preserves unknown variables", () => {
    expect(resolveVariables("{{base}}/{{id}}/{{missing}}", { base: "https://example.com", id: 42 }))
      .toBe("https://example.com/42/{{missing}}");
  });

  it("trims variable names", () => {
    expect(resolveVariables("{{ token }}", { token: "abc" })).toBe("abc");
  });
});

describe("escapeAttribute", () => {
  it("escapes HTML-sensitive attribute characters", () => {
    expect(escapeAttribute(`x&<>"'`)).toBe("x&amp;&lt;&gt;&quot;&#039;");
  });
});

describe("parseCsv", () => {
  it("parses headers and rows", () => {
    expect(parseCsv("name,age\nAda,36\nGrace,40")).toEqual([
      { name: "Ada", age: "36" },
      { name: "Grace", age: "40" },
    ]);
  });

  it("trims header names", () => {
    expect(parseCsv(" name , age \nAda,36")).toEqual([{ name: "Ada", age: "36" }]);
  });
});

describe("applyAuth", () => {
  it("adds bearer authentication", () => {
    expect(applyAuth({ type: "bearer", token: "secret" }, {}, {}))
      .toEqual({ headers: { Authorization: "Bearer secret" }, params: {} });
  });

  it("adds basic authentication", () => {
    const result = applyAuth(
      { type: "basic", username: "user", password: "pass" },
      {},
      {}
    );
    expect(result.headers.Authorization).toBe(`Basic ${btoa("user:pass")}`);
  });

  it("places API keys in headers or query parameters", () => {
    const headerResult = applyAuth(
      { type: "apikey", key: "X-Key", value: "header-value", location: "header" },
      {},
      {}
    );
    const queryResult = applyAuth(
      { type: "apikey", key: "api_key", value: "query-value", location: "query" },
      {},
      {}
    );
    expect(headerResult.headers).toEqual({ "X-Key": "header-value" });
    expect(queryResult.params).toEqual({ api_key: "query-value" });
  });
});

describe("buildRequestConfig", () => {
  const baseRequest = {
    method: "POST",
    url: "{{base}}/users/{{id}}",
    params: [{ enabled: true, key: "page", value: "{{page}}" }],
    headers: [
      { enabled: true, key: "X-Token", value: "{{token}}" },
      { enabled: false, key: "X-Disabled", value: "no" },
    ],
    bodyMode: "json",
    body: '{"name":"{{name}}","active":true}',
    auth: { type: "none" },
    timeout: 5000,
    redirects: true,
    proxyUrl: "",
  };

  it("resolves variables and builds JSON request configuration", () => {
    const config = buildRequestConfig(
      baseRequest,
      { base: "https://example.com", token: "secret", page: "2" },
      { id: 7, name: "Ada" },
      "controller"
    );

    expect(config).toMatchObject({
      url: "https://example.com/users/7",
      method: "POST",
      params: { page: "2" },
      headers: { "X-Token": "secret" },
      data: { name: "Ada", active: true },
      timeout: 5000,
      maxRedirects: 5,
      signal: "controller",
    });
  });

  it("uses a proxy URL and disables redirects", () => {
    const config = buildRequestConfig(
      { ...baseRequest, proxyUrl: "https://proxy.example/", redirects: false },
      { base: "https://example.com", token: "secret", page: "2" },
      { id: 7, name: "Ada" }
    );
    expect(config.url).toBe(
      "https://proxy.example?url=https%3A%2F%2Fexample.com%2Fusers%2F7"
    );
    expect(config.maxRedirects).toBe(0);
  });

  it("builds GraphQL request bodies", () => {
    const config = buildRequestConfig({
      ...baseRequest,
      bodyMode: "graphql",
      graphqlQuery: "query($id:Int){ user(id:$id){ name } }",
      graphqlVariables: '{"id":{{id}}}',
      auth: { type: "none" },
    }, {}, { id: 12 });

    expect(config.data).toEqual({
      query: "query($id:Int){ user(id:$id){ name } }",
      variables: { id: 12 },
    });
  });

  it("builds form bodies from enabled pairs", () => {
    const config = buildRequestConfig({
      ...baseRequest,
      bodyMode: "form",
      bodyPairs: [
        { enabled: true, key: "name", value: "{{name}}" },
        { enabled: false, key: "disabled", value: "no" },
      ],
      auth: { type: "none" },
    }, {}, { name: "Ada" });

    expect(config.data).toEqual({ name: "Ada" });
  });

  it("throws on malformed JSON bodies", () => {
    expect(() =>
      buildRequestConfig({ ...baseRequest, body: "{" })
    ).toThrow(SyntaxError);
  });
});
