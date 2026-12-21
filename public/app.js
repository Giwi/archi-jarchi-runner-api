const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const API_KEY_STORAGE = 'archi-server-api-key';

const state = {
  apiKey: sessionStorage.getItem(API_KEY_STORAGE) ?? '',
  models: [],
  scripts: [],
};

function newCorrelationId(prefix) {
  const suffix = crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${suffix}`;
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setNote(node, message, tone = '') {
  node.textContent = message;
  node.className = `form-note${tone ? ` ${tone}` : ''}`;
}

function errorMessage(data, fallback) {
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string') {
      if (data.details !== undefined) {
        const details = typeof data.details === 'string' ? data.details : JSON.stringify(data.details);
        return `${data.error}\n${details}`;
      }
      return data.error;
    }
  }
  if (typeof data === 'string' && data.trim() !== '') return data;
  return fallback;
}

async function api(path, options = {}) {
  const headers = new Headers(options.headers ?? {});
  if (state.apiKey) headers.set('x-api-key', state.apiKey);
  if (typeof options.body === 'string') headers.set('content-type', 'application/json');

  let response;
  try {
    response = await fetch(path, { ...options, headers });
  } catch {
    return { ok: false, status: 0, data: { error: 'Network error: API is unreachable.' } };
  }

  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { ok: response.ok, status: response.status, data };
}

function setBadge(node, label, tone = 'idle') {
  node.textContent = label;
  node.className = `badge badge-${tone}`;
}

function markInvalid(field, invalid) {
  if (invalid) {
    field.setAttribute('aria-invalid', 'true');
  } else {
    field.removeAttribute('aria-invalid');
  }
}

function clearInvalid(form) {
  $$('[aria-invalid="true"]', form).forEach((field) => field.removeAttribute('aria-invalid'));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.append(area);
    area.select();
    let copied;
    try {
      copied = document.execCommand('copy');
    } catch {
      copied = false;
    }
    area.remove();
    return copied;
  }
}

function outputSection(title, text, { muted = false } = {}) {
  const section = element('div', 'output-section');
  const header = element('div', 'output-header');
  header.append(element('h3', '', title));

  const copyButton = element('button', 'btn btn-sm', 'Copy');
  copyButton.type = 'button';
  copyButton.addEventListener('click', async () => {
    const copied = await copyText(text);
    copyButton.textContent = copied ? 'Copied' : 'Failed';
    setTimeout(() => {
      copyButton.textContent = 'Copy';
    }, 1200);
  });
  header.append(copyButton);

  const pre = element('pre', `output${muted ? ' muted' : ''}`, text);
  section.append(header, pre);
  return section;
}

function renderResponse(container, badge, response, durationMs) {
  const { status, ok, data } = response;
  container.replaceChildren();
  container.className = '';

  if (status === 0) {
    setBadge(badge, 'Offline', 'err');
    const alert = element('div', 'alert');
    alert.append(element('strong', '', 'Network error'), errorMessage(data, 'Request failed.'));
    container.append(alert);
    return;
  }

  const structured = data && typeof data === 'object' && 'exitCode' in data;
  const isTimeout = status === 504 && structured;

  if (!structured) {
    if (ok) {
      setBadge(badge, `${status} OK`, 'ok');
    } else {
      setBadge(badge, status === 401 ? 'Unauthorized' : `${status} Error`, 'err');
    }

    const alert = element('div', 'alert');
    const label =
      status === 401
        ? 'Unauthorized'
        : status === 404
          ? 'Not found'
          : status === 400
            ? 'Invalid request'
            : 'Request failed';
    alert.append(element('strong', '', label), errorMessage(data, `HTTP ${status}`));
    container.append(alert);

    if (status === 401) {
      const hint = element(
        'p',
        'hint',
        'Enter the API key in the header field, then try again.',
      );
      hint.style.marginTop = '10px';
      container.append(hint);
    }
    return;
  }

  const exitCode = data.exitCode;
  if (isTimeout) {
    setBadge(badge, 'Timed out', 'warn');
  } else if (exitCode !== 0 && exitCode !== null) {
    setBadge(badge, `Exit ${exitCode}`, 'warn');
  } else {
    setBadge(badge, `${status} OK`, 'ok');
  }

  const meta = element('div', 'meta-row');
  if (data.correlationId) meta.append(element('span', 'meta', `correlation ${data.correlationId}`));
  meta.append(element('span', 'meta', `exit ${exitCode === null ? 'none' : exitCode}`));
  if (typeof durationMs === 'number') {
    meta.append(element('span', 'meta', `${(durationMs / 1000).toFixed(2)}s`));
  }
  if (data.result) {
    meta.append(element('span', 'meta', `${data.result.encoding} · ${data.result.size} B`));
  }
  container.append(meta);

  if (isTimeout) {
    const alert = element('div', 'alert');
    alert.style.marginBottom = '16px';
    alert.append(
      element('strong', '', 'Timeout'),
      'The run exceeded the server timeout and was terminated.',
    );
    container.append(alert);
  }

  if (typeof data.markdown === 'string') {
    container.append(outputSection('Markdown', data.markdown));
  }

  const stdout = typeof data.stdout === 'string' ? data.stdout : '';
  const stderr = typeof data.stderr === 'string' ? data.stderr : '';
  container.append(outputSection('stdout', stdout || '(empty)', { muted: !stdout }));
  container.append(outputSection('stderr', stderr || '(empty)', { muted: !stderr }));

  const resultText = data.result === null ? 'No result file advertised.' : JSON.stringify(data.result, null, 2);
  container.append(outputSection('result', resultText, { muted: data.result === null }));
}

/* ---- Tabs ---- */

function switchTab(name) {
  $$('.tab').forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.setAttribute('aria-selected', String(active));
  });
  $$('.panel').forEach((panel) => {
    panel.hidden = panel.id !== `panel-${name}`;
  });
  if (name === 'repos') loadRepos();
}

/* ---- Health ---- */

async function checkHealth() {
  const box = $('#health');
  const text = $('#health-text');
  const response = await api('/health');
  const healthy = response.ok && response.data && response.data.status === 'ok';
  box.classList.toggle('ok', healthy);
  box.classList.toggle('err', !healthy);
  box.title = healthy ? 'API online' : errorMessage(response.data, 'API offline');
  text.textContent = healthy ? 'Online' : 'Offline';
}

/* ---- Run ---- */

function updateScriptMode() {
  const mode = $('input[name="script-mode"]:checked').value;
  $('#run-inline-field').hidden = mode !== 'inline';
  $('#run-path-field').hidden = mode !== 'path';
}

function validateRunForm() {
  const form = $('#run-form');
  clearInvalid(form);
  const mode = $('input[name="script-mode"]:checked').value;
  const correlation = $('#run-correlation');
  const model = $('#run-model');
  const script = $('#run-script');
  const scriptPath = $('#run-script-path');
  const invalid = [];

  if (correlation.value.trim() === '') {
    markInvalid(correlation, true);
    invalid.push(correlation);
  }
  if (model.value.trim() === '') {
    markInvalid(model, true);
    invalid.push(model);
  }
  if (mode === 'inline' && script.value.trim() === '') {
    markInvalid(script, true);
    invalid.push(script);
  }
  if (mode === 'path' && scriptPath.value.trim() === '') {
    markInvalid(scriptPath, true);
    invalid.push(scriptPath);
  }
  return invalid;
}

async function submitRun(event) {
  event.preventDefault();
  const note = $('#run-note');
  const invalid = validateRunForm();
  if (invalid.length > 0) {
    setNote(note, 'Fill in the required fields.', 'error');
    invalid[0].focus();
    return;
  }

  const mode = $('input[name="script-mode"]:checked').value;
  const body = {
    correlationId: $('#run-correlation').value.trim(),
    model: $('#run-model').value.trim(),
  };
  if (mode === 'inline') {
    body.script = $('#run-script').value;
  } else {
    body.scriptPath = $('#run-script-path').value.trim();
  }

  const button = $('#run-submit');
  const output = $('#run-output');
  const badge = $('#run-badge');
  button.disabled = true;
  button.textContent = 'Running…';
  setNote(note, 'Waiting for Archi…');
  setBadge(badge, 'Running', 'idle');
  output.replaceChildren(element('div', 'output-empty', 'Running script…'));
  output.className = 'output-empty';

  const started = performance.now();
  const response = await api('/api/run', { method: 'POST', body: JSON.stringify(body) });
  const duration = performance.now() - started;

  renderResponse(output, badge, response, duration);
  if (response.ok) {
    setNote(note, 'Run finished.', 'ok');
  } else {
    setNote(note, errorMessage(response.data, `Request failed (${response.status})`).split('\n')[0], 'error');
  }

  button.disabled = false;
  button.textContent = 'Run script';
}

/* ---- Export ---- */

function validateExportForm() {
  const form = $('#export-form');
  clearInvalid(form);
  const correlation = $('#export-correlation');
  const model = $('#export-model');
  const view = $('#export-view');
  const folder = $('#export-folder');
  const invalid = [];

  if (correlation.value.trim() === '') {
    markInvalid(correlation, true);
    invalid.push(correlation);
  }
  if (model.value.trim() === '') {
    markInvalid(model, true);
    invalid.push(model);
  }
  if (view.value.trim() !== '' && folder.value.trim() !== '') {
    markInvalid(view, true);
    markInvalid(folder, true);
    invalid.push(view);
  }
  return invalid;
}

async function submitExport(event) {
  event.preventDefault();
  const note = $('#export-note');
  const invalid = validateExportForm();
  if (invalid.length > 0) {
    const both = $('#export-view').value.trim() !== '' && $('#export-folder').value.trim() !== '';
    setNote(
      note,
      both ? 'Provide either view or folder, not both.' : 'Fill in the required fields.',
      'error',
    );
    invalid[0].focus();
    return;
  }

  const body = {
    correlationId: $('#export-correlation').value.trim(),
    model: $('#export-model').value.trim(),
    direction: $('#export-direction').value,
    relationships: $('#export-relationships').checked,
  };
  const view = $('#export-view').value.trim();
  const folder = $('#export-folder').value.trim();
  if (view) body.view = view;
  if (folder) body.folder = folder;

  const button = $('#export-submit');
  const output = $('#export-output');
  const badge = $('#export-badge');
  button.disabled = true;
  button.textContent = 'Exporting…';
  setNote(note, 'Waiting for Archi…');
  setBadge(badge, 'Running', 'idle');
  output.replaceChildren(element('div', 'output-empty', 'Exporting views…'));
  output.className = 'output-empty';

  const started = performance.now();
  const response = await api('/api/export/mermaid', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  const duration = performance.now() - started;

  renderResponse(output, badge, response, duration);
  if (response.ok) {
    setNote(note, 'Export finished.', 'ok');
  } else {
    setNote(note, errorMessage(response.data, `Request failed (${response.status})`).split('\n')[0], 'error');
  }

  button.disabled = false;
  button.textContent = 'Export views';
}

/* ---- Repositories ---- */

function updateDatalists() {
  const modelList = $('#model-list');
  modelList.replaceChildren(
    ...state.models.map((repo) => {
      const option = document.createElement('option');
      option.value = repo.id;
      return option;
    }),
  );

  const scriptList = $('#script-repo-list');
  scriptList.replaceChildren(
    ...state.scripts.map((repo) => {
      const option = document.createElement('option');
      option.value = `${repo.id}/`;
      return option;
    }),
  );
}

function repoMetaLine(repo) {
  const branch = repo.branch || 'detached';
  const commit = repo.commit ? repo.commit.slice(0, 8) : 'no commit';
  let date = '';
  if (repo.date) {
    const parsed = new Date(repo.date);
    if (!Number.isNaN(parsed.getTime())) date = ` · ${parsed.toLocaleString()}`;
  }
  return `${branch} · ${commit}${date}`;
}

function renderRepoList(kind) {
  const isModel = kind === 'models';
  const repos = isModel ? state.models : state.scripts;
  const list = $(isModel ? '#models-list' : '#scripts-list');
  const count = $(isModel ? '#models-count' : '#scripts-count');
  count.textContent = String(repos.length);
  list.replaceChildren();

  if (repos.length === 0) {
    list.append(element('div', 'repo-empty', 'No repositories yet.'));
    return;
  }

  for (const repo of repos) {
    const item = element('div', 'repo-item');
    const head = element('div', 'repo-item-head');
    head.append(element('span', 'repo-id', repo.id));
    if (repo.dirty) head.append(element('span', 'dirty', 'dirty'));
    item.append(head);

    const meta = element('p', 'repo-meta');
    meta.append(document.createTextNode(repoMetaLine(repo)));
    if (repo.subject) {
      meta.append(document.createElement('br'), document.createTextNode(repo.subject));
    }
    if (repo.url) {
      meta.append(document.createElement('br'), document.createTextNode(repo.url));
    }
    item.append(meta);

    const actions = element('div', 'repo-actions');
    if (isModel) {
      const use = element('button', 'btn btn-sm', 'Use in run');
      use.type = 'button';
      use.addEventListener('click', () => {
        $('#run-model').value = repo.id;
        $('#export-model').value = repo.id;
        switchTab('run');
        $('#run-model').focus();
      });
      actions.append(use);
    }

    const sync = element('button', 'btn btn-sm', 'Sync');
    sync.type = 'button';
    sync.addEventListener('click', async () => {
      sync.disabled = true;
      sync.textContent = 'Syncing…';
      const response = await api(`/api/${kind}/${encodeURIComponent(repo.id)}/sync`, {
        method: 'POST',
      });
      if (response.ok) {
        const updated = response.data && response.data.updated;
        setNote(
          $('#repos-note'),
          updated ? `Synced ${repo.id}.` : `${repo.id} is already up to date.`,
          'ok',
        );
      } else {
        setNote(
          $('#repos-note'),
          errorMessage(response.data, `Could not sync ${repo.id}.`).split('\n')[0],
          'error',
        );
      }
      await loadRepos();
    });
    actions.append(sync);

    const remove = element('button', 'btn btn-sm btn-danger', 'Delete');
    remove.type = 'button';
    remove.addEventListener('click', async () => {
      const label = isModel ? 'model' : 'scripts';
      const confirmed = window.confirm(
        `Remove ${label} repository "${repo.id}"? This deletes the folder and cannot be undone.`,
      );
      if (!confirmed) return;
      remove.disabled = true;
      remove.textContent = 'Deleting…';
      const response = await api(`/api/${kind}/${encodeURIComponent(repo.id)}`, {
        method: 'DELETE',
      });
      if (response.ok) {
        setNote($('#repos-note'), `Removed ${repo.id}.`, 'ok');
      } else {
        setNote(
          $('#repos-note'),
          errorMessage(response.data, `Could not remove ${repo.id}.`).split('\n')[0],
          'error',
        );
      }
      await loadRepos();
    });
    actions.append(remove);

    item.append(actions);
    list.append(item);
  }
}

async function loadRepos({ announce = false } = {}) {
  const note = $('#repos-note');
  if (announce) setNote(note, 'Refreshing repositories…');
  const [modelsResponse, scriptsResponse] = await Promise.all([api('/api/models'), api('/api/scripts')]);

  if (modelsResponse.ok && Array.isArray(modelsResponse.data?.models)) {
    state.models = modelsResponse.data.models;
  } else if (modelsResponse.status === 401) {
    state.models = [];
  }
  if (scriptsResponse.ok && Array.isArray(scriptsResponse.data?.scripts)) {
    state.scripts = scriptsResponse.data.scripts;
  } else if (scriptsResponse.status === 401) {
    state.scripts = [];
  }

  renderRepoList('models');
  renderRepoList('scripts');
  updateDatalists();

  if (modelsResponse.status === 401 || scriptsResponse.status === 401) {
    setNote(note, 'API key required to list repositories. Enter it in the header.', 'error');
    return;
  }
  const failed = !modelsResponse.ok ? modelsResponse : !scriptsResponse.ok ? scriptsResponse : null;
  if (failed) {
    setNote(
      note,
      errorMessage(failed.data, `Could not load repositories (HTTP ${failed.status}).`).split('\n')[0],
      'error',
    );
    return;
  }
  if (announce) setNote(note, 'Repositories refreshed.', 'ok');
}

async function submitClone(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const kind = form.dataset.kind;
  const note = $('#repos-note');
  clearInvalid(form);

  const urlField = $('input[name="url"]', form);
  if (urlField.value.trim() === '') {
    markInvalid(urlField, true);
    setNote(note, 'Git URL is required.', 'error');
    urlField.focus();
    return;
  }

  const body = { url: urlField.value.trim() };
  for (const name of ['id', 'branch', 'username', 'token']) {
    const field = $(`input[name="${name}"]`, form);
    if (field && field.value.trim() !== '') body[name] = field.value.trim();
  }

  const button = $('button[type="submit"]', form);
  const original = button.textContent;
  button.disabled = true;
  button.textContent = 'Cloning…';
  setNote(note, 'Cloning repository…');

  const response = await api(`/api/${kind}`, {
    method: 'POST',
    body: JSON.stringify(body),
  });

  button.disabled = false;
  button.textContent = original;

  if (response.ok) {
    form.reset();
    const cloned = response.data?.id ?? body.id ?? 'repository';
    setNote(note, `Cloned ${cloned}.`, 'ok');
    await loadRepos();
  } else {
    setNote(
      note,
      errorMessage(response.data, `Clone failed (HTTP ${response.status}).`).split('\n')[0],
      'error',
    );
  }
}

/* ---- Init ---- */

function init() {
  const apiKeyInput = $('#api-key');
  apiKeyInput.value = state.apiKey;

  apiKeyInput.addEventListener('change', () => {
    state.apiKey = apiKeyInput.value.trim();
    if (state.apiKey) {
      sessionStorage.setItem(API_KEY_STORAGE, state.apiKey);
    } else {
      sessionStorage.removeItem(API_KEY_STORAGE);
    }
    checkHealth();
    loadRepos();
  });
  apiKeyInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      apiKeyInput.blur();
    }
  });

  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  });

  $('#new-correlation').addEventListener('click', () => {
    $('#run-correlation').value = newCorrelationId('gui');
  });
  $('#run-correlation').value = newCorrelationId('gui');
  $('#export-correlation').value = newCorrelationId('export');

  $$('input[name="script-mode"]').forEach((radio) => {
    radio.addEventListener('change', updateScriptMode);
  });
  updateScriptMode();

  $('#run-form').addEventListener('submit', submitRun);
  $('#export-form').addEventListener('submit', submitExport);
  $('#refresh-repos').addEventListener('click', () => loadRepos({ announce: true }));
  $$('.clone-form').forEach((form) => {
    form.addEventListener('submit', submitClone);
  });

  $$('input, textarea, select').forEach((field) => {
    field.addEventListener('input', () => markInvalid(field, false));
  });

  checkHealth();
  loadRepos();
}

init();
