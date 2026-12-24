import "bootstrap";
import "bootstrap/dist/css/bootstrap.min.css";
import "./style.css";
import axios from "axios";
import prettyBytes from "pretty-bytes";
import setupEditors from "./setupEditor";
import {
  buildRequestConfig,
  escapeAttribute,
  parseCsv,
  resolveVariables,
} from "./app-utils";

const STORAGE_KEY = "postman-clone-state-v1";
const SESSION_TOKEN_KEY = "postman-clone-gist-token";
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const uid = () => crypto.randomUUID();
const clone = (value) => JSON.parse(JSON.stringify(value));

function newRequest(name = "Untitled request") {
  return {
    id: uid(),
    name,
    method: "GET",
    url: "",
    params: [],
    headers: [],
    bodyMode: "none",
    body: "{\n\t\n}",
    bodyText: "",
    bodyPairs: [],
    file: null,
    graphqlQuery: "",
    graphqlVariables: "{}",
    auth: { type: "none" },
    preScript: "",
    testScript: "",
    timeout: 30000,
    redirects: true,
    proxyUrl: "",
  };
}

function defaultState() {
  const request = newRequest();
  return {
    collections: [],
    environments: [{ id: uid(), name: "Default", variables: {} }],
    history: [],
    tabs: [request],
    activeTabId: request.id,
    activeSidebar: "collections",
    settings: { theme: "light", gistId: "", proxyUrl: "" },
    comments: [],
    versions: [],
  };
}

function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved?.tabs?.length) return saved;
  } catch (error) {
    toast(`Saved state could not be loaded: ${error.message}`);
  }
  return defaultState();
}

let state = loadState();
let activeRequest = state.tabs.find((tab) => tab.id === state.activeTabId) || state.tabs[0];
let currentResponse = null;
let cancelController = null;
let modalHandler = null;

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function toast(message) {
  const element = $("#toast");
  element.textContent = message;
  element.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove("show"), 2500);
}

function activeEnvironment() {
  const id = $("#environment-select").value;
  return state.environments.find((environment) => environment.id === id);
}

function environmentVariables() {
  const environment = activeEnvironment();
  return environment?.variables || {};
}

function saveActiveRequest() {
  const request = readRequest();
  const index = state.tabs.findIndex((tab) => tab.id === request.id);
  if (index >= 0) state.tabs[index] = request;
  activeRequest = request;
  persist();
  renderTabs();
}

function readRequest() {
  const request = activeRequest || newRequest();
  return {
    ...request,
    name: request.name,
    method: $("#method").value,
    url: $("#url").value,
    params: getPairs($("#params-list")),
    headers: getPairs($("#headers-list")),
    bodyMode: $("#body-mode").value,
    body: requestEditor.state.doc.toString(),
    bodyText: $("#body-text").value,
    bodyPairs: getPairs($("#body-pairs")),
    file: null,
    graphqlQuery: $("#graphql-query").value,
    graphqlVariables: $("#graphql-variables").value,
    auth: readAuth(),
    preScript: $("#pre-script").value,
    testScript: $("#test-script").value,
    timeout: Number($("#timeout").value) || 30000,
    redirects: $("#redirects").checked,
    proxyUrl: $("#proxy-url").value,
  };
}

function readAuth() {
  const type = $("#auth-type").value;
  const auth = { type };
  $$("#auth-fields input").forEach((input) => {
    auth[input.dataset.auth] = input.value;
  });
  return auth;
}

function loadRequest(request) {
  activeRequest = request;
  state.activeTabId = request.id;
  $("#method").value = request.method;
  $("#url").value = request.url;
  $("#timeout").value = request.timeout;
  $("#redirects").checked = request.redirects;
  $("#proxy-url").value = request.proxyUrl || state.settings.proxyUrl || "";
  $("#body-mode").value = request.bodyMode;
  $("#body-text").value = request.bodyText || "";
  $("#graphql-query").value = request.graphqlQuery || "";
  $("#graphql-variables").value = request.graphqlVariables || "{}";
  $("#pre-script").value = request.preScript || "";
  $("#test-script").value = request.testScript || "";
  renderPairs($("#params-list"), request.params || []);
  renderPairs($("#headers-list"), request.headers || []);
  renderPairs($("#body-pairs"), request.bodyPairs || []);
  setEditorDoc(request.body || "{\n\t\n}");
  $("#auth-type").value = request.auth?.type || "none";
  renderAuthFields(request.auth || { type: "none" });
  updateBodyMode();
  persist();
  renderTabs();
}

function setEditorDoc(value) {
  requestEditor.dispatch({
    changes: { from: 0, to: requestEditor.state.doc.length, insert: value },
  });
}

function renderPairs(container, pairs) {
  container.innerHTML = "";
  (pairs.length ? pairs : [{ enabled: true, key: "", value: "" }]).forEach((pair) => {
    const row = document.createElement("div");
    row.className = "key-value-row";
    row.innerHTML = `
      <input class="form-check-input pair-enabled" type="checkbox" ${pair.enabled !== false ? "checked" : ""} aria-label="Enable" />
      <input class="form-control form-control-sm pair-key" value="${escapeAttribute(pair.key || "")}" placeholder="Key" />
      <input class="form-control form-control-sm pair-value" value="${escapeAttribute(pair.value || "")}" placeholder="Value" />
      <button class="btn btn-outline-danger btn-sm pair-remove" type="button" aria-label="Remove">×</button>`;
    row.querySelector(".pair-remove").addEventListener("click", () => row.remove());
    container.append(row);
  });
}

function getPairs(container) {
  return [...container.querySelectorAll(".key-value-row")].map((row) => ({
    enabled: row.querySelector(".pair-enabled").checked,
    key: row.querySelector(".pair-key").value,
    value: row.querySelector(".pair-value").value,
  }));
}

function addPair(container) {
  renderPairs(container, [...getPairs(container), { enabled: true, key: "", value: "" }]);
}

function renderAuthFields(auth = { type: "none" }) {
  const fields = {
    bearer: [["token", "Token", "password"]],
    basic: [["username", "Username", "text"], ["password", "Password", "password"]],
    apikey: [["key", "Header/query key", "text"], ["value", "Value", "password"], ["location", "Location", "text"]],
    oauth2: [
      ["authorizationUrl", "Authorization URL", "url"], ["tokenUrl", "Token URL", "url"],
      ["clientId", "Client ID", "text"], ["scope", "Scope", "text"], ["token", "Access token", "password"],
    ],
  }[auth.type] || [];
  $("#auth-fields").innerHTML = fields.map(([name, label, type]) =>
    `<label>${label}<input class="form-control form-control-sm" data-auth="${name}" type="${type}" value="${escapeAttribute(auth[name] || "")}" /></label>`
  ).join("");
  if (auth.type === "oauth2") {
    const button = document.createElement("button");
    button.className = "btn btn-outline-primary btn-sm mt-2";
    button.textContent = "Start OAuth 2.0 PKCE";
    button.type = "button";
    button.addEventListener("click", startOAuth);
    $("#auth-fields").append(button);
  }
}

function updateBodyMode() {
  const mode = $("#body-mode").value;
  $("#body-json").classList.toggle("d-none", !["json"].includes(mode));
  $("#body-text").classList.toggle("d-none", !["text"].includes(mode));
  $("#body-pairs").classList.toggle("d-none", !["form", "urlencoded"].includes(mode));
  $("#body-file").classList.toggle("d-none", mode !== "multipart");
  $("#graphql-fields").classList.toggle("d-none", mode !== "graphql");
}

function renderTabs() {
  $("#tabs").innerHTML = state.tabs.map((tab) =>
    `<button class="tab ${tab.id === state.activeTabId ? "active" : ""}" data-tab-id="${tab.id}">
      ${escapeAttribute(tab.name)} <span data-close-tab="${tab.id}" aria-label="Close">×</span>
    </button>`
  ).join("");
  $$("#tabs [data-tab-id]").forEach((button) => button.addEventListener("click", (event) => {
    if (event.target.dataset.closeTab) return closeTab(event.target.dataset.closeTab);
    switchTab(button.dataset.tabId);
  }));
}

function switchTab(id) {
  saveActiveRequest();
  const tab = state.tabs.find((item) => item.id === id);
  if (!tab) return;
  state.activeTabId = id;
  loadRequest(tab);
}

function closeTab(id) {
  if (state.tabs.length === 1) return;
  const index = state.tabs.findIndex((tab) => tab.id === id);
  state.tabs.splice(index, 1);
  if (state.activeTabId === id) {
    state.activeTabId = state.tabs[Math.max(0, index - 1)].id;
    loadRequest(state.tabs.find((tab) => tab.id === state.activeTabId));
  }
  persist();
  renderTabs();
}

function renderEnvironmentSelect() {
  $("#environment-select").innerHTML = state.environments.map((environment) =>
    `<option value="${environment.id}">${escapeAttribute(environment.name)}</option>`
  ).join("");
}

function renderSidebar() {
  const content = $("#sidebar-content");
  const query = $("#global-search").value.trim().toLowerCase();
  if (state.activeSidebar === "collections") {
    content.innerHTML = state.collections.map((collection) =>
      `<div class="item-card" data-collection="${collection.id}">
        <div class="item-title">${escapeAttribute(collection.name)}</div>
        ${collection.requests.filter((request) => request.name.toLowerCase().includes(query)).map((request) =>
          `<div class="item-meta" data-request="${request.id}">${escapeAttribute(request.name)} · ${request.method}</div>`
        ).join("")}
      </div>`
    ).join("") || "<span class=\"item-meta\">No collections yet</span>";
    $$("[data-request]", content).forEach((element) => element.addEventListener("click", () => {
      const collection = state.collections.find((item) => item.requests.some((request) => request.id === element.dataset.request));
      const request = collection.requests.find((item) => item.id === element.dataset.request);
      openInTab(request);
    }));
  } else if (state.activeSidebar === "history") {
    content.innerHTML = state.history.filter((item) => item.name.toLowerCase().includes(query)).map((item) =>
      `<div class="item-card" data-history="${item.id}"><div class="item-title">${escapeAttribute(item.name)}</div>
      <div class="item-meta">${item.method} · ${new Date(item.createdAt).toLocaleString()}</div></div>`
    ).join("") || "<span class=\"item-meta\">No history</span>";
    $$("[data-history]", content).forEach((element) => element.addEventListener("click", () => {
      openInTab(state.history.find((item) => item.id === element.dataset.history).request);
    }));
  } else {
    content.innerHTML = state.environments.map((environment) =>
      `<div class="item-card" data-environment="${environment.id}">
        <div class="item-title">${escapeAttribute(environment.name)}</div>
        <div class="item-meta">${Object.keys(environment.variables).length} variables</div>
      </div>`
    ).join("") + `<button id="new-environment" class="btn btn-outline-success btn-sm">New environment</button>`;
    $$("[data-environment]", content).forEach((element) => element.addEventListener("click", () => editEnvironment(element.dataset.environment)));
    $("#new-environment")?.addEventListener("click", () => editEnvironment());
  }
}

function openInTab(request) {
  const existing = state.tabs.find((tab) => tab.id === request.id);
  if (!existing) state.tabs.push(clone(request));
  state.activeTabId = request.id;
  loadRequest(existing || request);
}

function openModal(title, body, handler) {
  $("#modal-title").textContent = title;
  $("#modal-body").innerHTML = body;
  modalHandler = handler;
  $("#modal").showModal();
}

function modalSubmit(event) {
  event.preventDefault();
  if (modalHandler) modalHandler($("#modal-body"));
  $("#modal").close();
}

function saveRequestToCollection() {
  const request = readRequest();
  const collectionOptions = state.collections.map((item) =>
    `<option value="${item.id}">${escapeAttribute(item.name)}</option>`
  ).join("");
  openModal("Save request", `
    <label>Request name<input id="save-name" class="form-control" value="${escapeAttribute(request.name)}" /></label>
    <label>Collection<select id="save-collection" class="form-control">${collectionOptions}</select></label>
    <label>New collection<input id="save-new-collection" class="form-control" placeholder="Optional" /></label>
  `, () => {
    const name = $("#save-name").value.trim();
    if (!name) return toast("Request name is required");
    let collection = state.collections.find((item) => item.id === $("#save-collection").value);
    const newName = $("#save-new-collection").value.trim();
    if (newName) {
      collection = { id: uid(), name: newName, requests: [] };
      state.collections.push(collection);
    }
    if (!collection) {
      collection = { id: uid(), name: "Default", requests: [] };
      state.collections.push(collection);
    }
    request.name = name;
    request.id = uid();
    collection.requests.push(request);
    persist();
    renderSidebar();
    toast("Request saved");
  });
}

function editEnvironment(id) {
  const environment = state.environments.find((item) => item.id === id) || { id: uid(), name: "", variables: {} };
  openModal("Environment", `
    <label>Name<input id="environment-name" class="form-control" value="${escapeAttribute(environment.name)}" /></label>
    <label>Variables JSON<textarea id="environment-vars" class="form-control" rows="10">${escapeAttribute(JSON.stringify(environment.variables, null, 2))}</textarea></label>
  `, () => {
    try {
      const variables = JSON.parse($("#environment-vars").value);
      environment.name = $("#environment-name").value.trim();
      environment.variables = variables;
      if (!state.environments.some((item) => item.id === environment.id)) state.environments.push(environment);
      persist();
      renderEnvironmentSelect();
      renderSidebar();
      toast("Environment saved");
    } catch (error) {
      toast(`Invalid variables JSON: ${error.message}`);
    }
  });
}

function buildRequest(request, data = {}) {
  return buildRequestConfig(
    request,
    environmentVariables(),
    data,
    cancelController.signal,
    $("#body-file").files[0]
  );
}

async function executeRequest(request, data = {}) {
  const preRequest = clone(request);
  if (preRequest.preScript) {
    const runPre = new Function("request", "env", "pm", preRequest.preScript);
    runPre(preRequest, environmentVariables(), createPm());
  }
  const config = buildRequest(preRequest, data);
  const started = performance.now();
  const response = await axios(config);
  response.customData = { time: Math.round(performance.now() - started) };
  runTests(preRequest.testScript, response);
  return response;
}

async function sendRequest() {
  saveActiveRequest();
  const request = readRequest();
  cancelController = new AbortController();
  $("#send-btn").disabled = true;
  $("#cancel-btn").disabled = false;
  try {
    const response = await executeRequest(request);
    currentResponse = response;
    showResponse(response);
    state.history.unshift({ id: uid(), name: request.name, method: request.method, createdAt: Date.now(), request });
    state.history = state.history.slice(0, 100);
    persist();
  } catch (error) {
    const response = error.response || {
      status: 0,
      statusText: error.message,
      data: { error: error.message },
      headers: {},
      customData: { time: 0 },
    };
    currentResponse = response;
    showResponse(response);
    toast(`Request failed: ${error.message}`);
  } finally {
    $("#send-btn").disabled = false;
    $("#cancel-btn").disabled = true;
  }
}

function showResponse(response) {
  const data = response.data;
  const dataText = typeof data === "string" ? data : JSON.stringify(data, null, 2);
  updateResponseEditor(dataText);
  $("#response-status").textContent = `${response.status || 0} ${response.statusText || ""}`;
  $("#response-time").textContent = `${response.customData?.time || 0} ms`;
  $("#response-size").textContent = prettyBytes(new Blob([dataText]).size);
  $("#response-headers").textContent = JSON.stringify(response.headers || {}, null, 2);
  $("#response-cookies").textContent = response.headers?.["set-cookie"] || "No cookie header visible to browser";
  $("#response-details").textContent = JSON.stringify({
    url: response.config?.url,
    method: response.config?.method,
    status: response.status,
    headers: response.headers,
  }, null, 2);
  const contentType = response.headers?.["content-type"] || "";
  if (contentType.includes("html") || contentType.includes("xml")) {
    $("#response-preview").srcdoc = dataText;
  } else if (contentType.includes("image")) {
    $("#response-preview").src = URL.createObjectURL(data);
  } else {
    $("#response-preview").srcdoc = "<p>Preview unavailable for this response type.</p>";
  }
}

function createPm() {
  return {
    test(name, callback) {
      try {
        callback();
        $("#test-results").insertAdjacentHTML("beforeend", `<div>✓ ${escapeAttribute(name)}</div>`);
      } catch (error) {
        $("#test-results").insertAdjacentHTML("beforeend", `<div>✗ ${escapeAttribute(name)}: ${escapeAttribute(error.message)}</div>`);
      }
    },
    expect(value) {
      return {
        toBe(expected) { if (value !== expected) throw new Error(`Expected ${value} to be ${expected}`); },
        toContain(expected) { if (!String(value).includes(expected)) throw new Error(`Expected ${value} to contain ${expected}`); },
        toBeGreaterThan(expected) { if (value <= expected) throw new Error(`Expected ${value} to be greater than ${expected}`); },
      };
    },
  };
}

function runTests(script, response) {
  $("#test-results").innerHTML = "";
  if (!script.trim()) return;
  try {
    new Function("response", "pm", script)(response, createPm());
  } catch (error) {
    $("#test-results").textContent = `Test script error: ${error.message}`;
  }
}

function formatResponse() {
  if (!currentResponse) return;
  try {
    updateResponseEditor(JSON.stringify(JSON.parse(currentResponse.data), null, 2));
  } catch {
    toast("Response is not valid JSON");
  }
}

function downloadResponse() {
  if (!currentResponse) return;
  const blob = new Blob([typeof currentResponse.data === "string" ? currentResponse.data : JSON.stringify(currentResponse.data, null, 2)]);
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "response.txt";
  link.click();
  URL.revokeObjectURL(link.href);
}

function importExport() {
  openModal("Import / Export", `
    <label>JSON<textarea id="import-json" class="form-control" rows="12" placeholder="Paste app state or Postman collection JSON"></textarea></label>
    <button id="export-json" type="button" class="btn btn-outline-primary btn-sm mt-2">Download app state</button>
    <button id="export-postman" type="button" class="btn btn-outline-primary btn-sm mt-2">Download Postman collection</button>
  `, () => {
    const value = $("#import-json").value;
    if (!value.trim()) return;
    try {
      const parsed = JSON.parse(value);
      if (parsed.info?.schema?.includes("postman")) importPostman(parsed);
      else {
        state = { ...defaultState(), ...parsed };
        persist();
        location.reload();
      }
    } catch (error) {
      toast(`Import failed: ${error.message}`);
    }
  });
  $("#export-json").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "postman-clone-state.json";
    link.click();
  });
  $("#export-postman").addEventListener("click", () => {
    const collection = {
      info: { name: "Postman Clone Export", schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json" },
      item: state.collections.map((folder) => ({
        name: folder.name,
        item: folder.requests.map((request) => ({
          name: request.name,
          request: {
            method: request.method,
            header: request.headers.map((header) => ({ key: header.key, value: header.value, disabled: !header.enabled })),
            url: { raw: request.url, query: request.params.map((param) => ({ key: param.key, value: param.value, disabled: !param.enabled })) },
            body: { mode: request.bodyMode === "json" ? "raw" : request.bodyMode, raw: request.body },
          },
        })),
      })),
    };
    const blob = new Blob([JSON.stringify(collection, null, 2)], { type: "application/json" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "postman-collection.json";
    link.click();
  });
}

function importPostman(collection) {
  const requests = [];
  function walk(items) {
    items.forEach((item) => {
      if (item.item) walk(item.item);
      else if (item.request) {
        const request = newRequest(item.name);
        request.method = item.request.method || "GET";
        request.url = typeof item.request.url === "string"
          ? item.request.url
          : item.request.url?.raw || "";
        request.headers = (item.request.header || []).map((header) => ({ enabled: !header.disabled, key: header.key, value: header.value }));
        request.params = (item.request.url?.query || []).map((param) => ({ enabled: !param.disabled, key: param.key, value: param.value }));
        request.bodyMode = item.request.body?.mode === "raw" ? "json" : item.request.body?.mode || "none";
        request.body = item.request.body?.raw || "{\n\t\n}";
        requests.push(request);
      }
    });
  }
  walk(collection.item || []);
  state.collections.push({ id: uid(), name: collection.info?.name || "Imported", requests });
  persist();
  renderSidebar();
  toast(`Imported ${requests.length} requests`);
}

function cloudSync() {
  openModal("Cloud sync with GitHub Gist", `
    <label>Gist ID<input id="gist-id" class="form-control" value="${escapeAttribute(state.settings.gistId)}" /></label>
    <label>GitHub token<input id="gist-token" class="form-control" type="password" value="${escapeAttribute(sessionStorage.getItem(SESSION_TOKEN_KEY) || "")}" /></label>
    <div class="d-flex gap-2 mt-2">
      <button id="gist-push" type="button" class="btn btn-outline-primary">Push</button>
      <button id="gist-pull" type="button" class="btn btn-outline-primary">Pull</button>
      <button id="share-link" type="button" class="btn btn-outline-primary">Share link</button>
    </div>
    <label class="mt-3">Comment<input id="workspace-comment" class="form-control" /></label>
    <button id="add-comment" type="button" class="btn btn-outline-secondary btn-sm mt-2">Add comment</button>
    <pre id="workspace-history">${escapeAttribute(JSON.stringify({ comments: state.comments, versions: state.versions }, null, 2))}</pre>
  `, () => {});
  $("#gist-push").addEventListener("click", pushGist);
  $("#gist-pull").addEventListener("click", pullGist);
  $("#share-link").addEventListener("click", shareLink);
  $("#add-comment").addEventListener("click", () => {
    state.comments.push({ id: uid(), text: $("#workspace-comment").value, createdAt: Date.now() });
    state.versions.push({ id: uid(), createdAt: Date.now(), state: clone(state) });
    persist();
    toast("Comment and version saved");
  });
}

async function gistRequest(method, id, body) {
  const token = $("#gist-token").value || sessionStorage.getItem(SESSION_TOKEN_KEY);
  sessionStorage.setItem(SESSION_TOKEN_KEY, token);
  const response = await fetch(`https://api.github.com/gists${id ? `/${id}` : ""}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function pushGist() {
  try {
    state.settings.gistId = $("#gist-id").value.trim();
    const payload = { description: "Postman Clone workspace", public: false, files: { "workspace.json": { content: JSON.stringify(state, null, 2) } } };
    const gist = state.settings.gistId ? await gistRequest("PATCH", state.settings.gistId, payload) : await gistRequest("POST", null, payload);
    state.settings.gistId = gist.id;
    $("#gist-id").value = gist.id;
    persist();
    toast(`Gist ${gist.id} saved`);
  } catch (error) {
    toast(`Gist push failed: ${error.message}`);
  }
}

async function pullGist() {
  try {
    const gist = await gistRequest("GET", $("#gist-id").value.trim());
    const content = gist.files["workspace.json"]?.content;
    if (!content) throw new Error("workspace.json is missing");
    state = { ...defaultState(), ...JSON.parse(content) };
    persist();
    location.reload();
  } catch (error) {
    toast(`Gist pull failed: ${error.message}`);
  }
}

function shareLink() {
  const payload = btoa(unescape(encodeURIComponent(JSON.stringify(state))));
  const url = `${location.origin}${location.pathname}#workspace=${payload}`;
  navigator.clipboard.writeText(url);
  toast("Share link copied");
}

function loadSharedLink() {
  if (!location.hash.startsWith("#workspace=")) return;
  try {
    state = { ...defaultState(), ...JSON.parse(decodeURIComponent(escape(atob(location.hash.slice(11)))) ) };
    persist();
    toast("Shared workspace loaded");
  } catch (error) {
    toast(`Shared workspace is invalid: ${error.message}`);
  }
}

function gitStorage() {
  openModal("Git-backed storage", `
    <label>Repository (owner/repo)<input id="git-repo" class="form-control" /></label>
    <label>Branch<input id="git-branch" class="form-control" value="main" /></label>
    <label>Path<input id="git-path" class="form-control" value="postman-clone/workspace.json" /></label>
    <label>GitHub token<input id="git-token" class="form-control" type="password" /></label>
    <div class="d-flex gap-2 mt-2"><button id="git-push" type="button" class="btn btn-outline-primary">Push</button><button id="git-pull" type="button" class="btn btn-outline-primary">Pull</button></div>
  `, () => {});
  $("#git-push").addEventListener("click", gitPush);
  $("#git-pull").addEventListener("click", gitPull);
}

async function gitApi(path, method, token, body) {
  const response = await fetch(`https://api.github.com/repos/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function gitPush() {
  try {
    const repo = $("#git-repo").value;
    const branch = $("#git-branch").value;
    const path = $("#git-path").value;
    const token = $("#git-token").value;
    const endpoint = `${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`;
    let sha;
    try { sha = (await gitApi(endpoint, "GET", token)).sha; } catch {}
    const content = btoa(unescape(encodeURIComponent(JSON.stringify(state, null, 2))));
    await gitApi(`${repo}/contents/${path}`, "PUT", token, { message: "Update Postman Clone workspace", content, sha, branch });
    toast("Git workspace pushed");
  } catch (error) {
    toast(`Git push failed: ${error.message}`);
  }
}

async function gitPull() {
  try {
    const repo = $("#git-repo").value;
    const branch = $("#git-branch").value;
    const path = $("#git-path").value;
    const token = $("#git-token").value;
    const file = await gitApi(`${repo}/contents/${path}?ref=${encodeURIComponent(branch)}`, "GET", token);
    state = { ...defaultState(), ...JSON.parse(decodeURIComponent(escape(atob(file.content.replace(/\n/g, "")))) ) };
    persist();
    location.reload();
  } catch (error) {
    toast(`Git pull failed: ${error.message}`);
  }
}

async function startOAuth() {
  const auth = readAuth();
  const randomBytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = btoa(String.fromCharCode(...randomBytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  const challenge = btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  sessionStorage.setItem("oauth-verifier", verifier);
  sessionStorage.setItem("oauth-auth", JSON.stringify(auth));
  const params = new URLSearchParams({
    response_type: "code", client_id: auth.clientId, redirect_uri: location.origin + location.pathname,
    scope: auth.scope, code_challenge: challenge, code_challenge_method: "S256",
  });
  location.href = `${auth.authorizationUrl}?${params}`;
}

async function completeOAuth() {
  const code = new URLSearchParams(location.search).get("code");
  if (!code) return;
  const auth = JSON.parse(sessionStorage.getItem("oauth-auth") || "{}");
  const verifier = sessionStorage.getItem("oauth-verifier");
  const response = await fetch(auth.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "authorization_code", code, client_id: auth.clientId,
      redirect_uri: location.origin + location.pathname, code_verifier: verifier,
    }),
  });
  if (!response.ok) throw new Error(await response.text());
  const tokens = await response.json();
  auth.token = tokens.access_token;
  activeRequest.auth = auth;
  persist();
  history.replaceState({}, "", location.pathname);
  toast("OAuth 2.0 token received");
}

function runCollection() {
  openModal("Collection runner", `
    <label>Collection<select id="runner-collection" class="form-control">${state.collections.map((item) => `<option value="${item.id}">${escapeAttribute(item.name)}</option>`).join("")}</select></label>
    <label>Data JSON or CSV<textarea id="runner-data" class="form-control" rows="8" placeholder='[{"id":1}]'></textarea></label>
  `, async () => {
    const collection = state.collections.find((item) => item.id === $("#runner-collection").value);
    if (!collection) return toast("Select a collection");
    let rows = [{}];
    const raw = $("#runner-data").value.trim();
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        rows = Array.isArray(parsed) ? parsed : [parsed];
      } catch {
        rows = parseCsv(raw);
      }
    }
    const report = [];
    for (const row of rows) {
      for (const request of collection.requests) {
        try {
          const response = await executeRequest(request, row);
          report.push({ request: request.name, status: response.status, tests: $("#test-results").textContent });
        } catch (error) {
          report.push({ request: request.name, error: error.message });
        }
      }
    }
    openModal("Collection report", `<pre>${escapeAttribute(JSON.stringify(report, null, 2))}</pre>`, () => {});
  });
}

function bindEvents() {
  $("#new-request").addEventListener("click", () => {
    saveActiveRequest();
    const request = newRequest();
    state.tabs.push(request);
    state.activeTabId = request.id;
    loadRequest(request);
  });
  $("#send-btn").addEventListener("click", sendRequest);
  $("#cancel-btn").addEventListener("click", () => cancelController?.abort());
  $("#add-param").addEventListener("click", () => addPair($("#params-list")));
  $("#add-header").addEventListener("click", () => addPair($("#headers-list")));
  $("#body-mode").addEventListener("change", updateBodyMode);
  $("#auth-type").addEventListener("change", () => renderAuthFields({ type: $("#auth-type").value }));
  $("#save-btn").addEventListener("click", saveRequestToCollection);
  $("#duplicate-btn").addEventListener("click", () => {
    const request = readRequest();
    request.id = uid();
    request.name += " copy";
    state.tabs.push(request);
    state.activeTabId = request.id;
    loadRequest(request);
  });
  $("#run-btn").addEventListener("click", runCollection);
  $("#sync-btn").addEventListener("click", cloudSync);
  $("#git-btn").addEventListener("click", gitStorage);
  $("#import-export-btn").addEventListener("click", importExport);
  $("#format-response").addEventListener("click", formatResponse);
  $("#copy-response").addEventListener("click", () => {
    if (!currentResponse) return toast("No response to copy");
    const value = typeof currentResponse.data === "string"
      ? currentResponse.data
      : JSON.stringify(currentResponse.data, null, 2);
    navigator.clipboard.writeText(value).then(() => toast("Response copied"));
  });
  $("#download-response").addEventListener("click", downloadResponse);
  $("#response-search").addEventListener("input", () => {
    const query = $("#response-search").value;
    if (query) window.find(query, false, false, true);
  });
  $("#theme-toggle").addEventListener("click", () => {
    state.settings.theme = state.settings.theme === "dark" ? "light" : "dark";
    document.body.classList.toggle("dark", state.settings.theme === "dark");
    persist();
  });
  $$(".sidebar-nav [data-sidebar]").forEach((button) => button.addEventListener("click", () => {
    state.activeSidebar = button.dataset.sidebar;
    $$(".sidebar-nav [data-sidebar]").forEach((item) => item.classList.toggle("active", item === button));
    renderSidebar();
  }));
  $("#global-search").addEventListener("input", renderSidebar);
  $$(".request-tabs [data-request-tab]").forEach((button) => button.addEventListener("click", () => {
    $$(".request-tabs [data-request-tab]").forEach((item) => item.classList.toggle("active", item === button));
    $$("[data-request-panel]").forEach((panel) => panel.classList.toggle("d-none", panel.dataset.requestPanel !== button.dataset.requestTab));
  }));
  $$(".response-tabs [data-response-tab]").forEach((button) => button.addEventListener("click", () => {
    $$(".response-tabs [data-response-tab]").forEach((item) => item.classList.toggle("active", item === button));
    ["body", "headers", "cookies", "preview", "details"].forEach((panel) => {
      $(`#response-${panel}`).classList.toggle("d-none", panel !== button.dataset.responseTab);
    });
  }));
  $("#modal-submit").addEventListener("click", modalSubmit);
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") sendRequest();
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      saveRequestToCollection();
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
      event.preventDefault();
      $("#new-request").click();
    }
  });
  window.addEventListener("beforeunload", saveActiveRequest);
}

const { requestEditor, updateResponseEditor } = setupEditors();

loadSharedLink();
activeRequest = state.tabs.find((tab) => tab.id === state.activeTabId) || state.tabs[0];
document.body.classList.toggle("dark", state.settings.theme === "dark");
renderEnvironmentSelect();
renderSidebar();
renderTabs();
bindEvents();
loadRequest(activeRequest);
completeOAuth().catch((error) => toast(`OAuth failed: ${error.message}`));

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/service-worker.js").catch((error) => toast(`Offline mode failed: ${error.message}`));
}
