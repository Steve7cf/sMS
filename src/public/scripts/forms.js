(function () {
  function setPath(obj, path, value) {
    var parts = path.replace(/\]/g, '').split('[');
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) {
      var key = parts[i];
      var next = parts[i + 1];
      if (cur[key] == null) cur[key] = /^\d+$/.test(next) ? [] : {};
      cur = cur[key];
    }
    cur[parts[parts.length - 1]] = value;
  }

  function prune(value) {
    if (Array.isArray(value)) {
      var list = value.map(prune).filter(function (item) { return item !== undefined && item !== null; });
      return list.length ? list : undefined;
    }
    if (value && typeof value === 'object') {
      var next = {};
      Object.keys(value).forEach(function (key) {
        var child = prune(value[key]);
        if (child !== undefined) next[key] = child;
      });
      if (!Object.keys(next).length) return undefined;
      if ('name' in value && !next.name) return undefined;
      if ('grade' in value && !next.grade) return undefined;
      return next;
    }
    return value;
  }

  function read(form) {
    var out = {};
    var seen = new Set();
    Array.prototype.forEach.call(form.elements, function (el) {
      if (!el.name || el.disabled || el.type === 'submit' || el.type === 'button' || el.type === 'file') return;
      if (el.type === 'checkbox' && el.dataset.group === 'array') {
        if (seen.has(el.name)) return;
        seen.add(el.name);
        var vals = Array.prototype.filter.call(
          form.querySelectorAll('input[name="' + CSS.escape(el.name) + '"]'),
          function (box) { return box.checked; },
        ).map(function (box) { return box.value; });
        if (vals.length) setPath(out, el.name, vals);
        return;
      }
      if (el.type === 'checkbox') {
        if (el.dataset.type === 'boolean') setPath(out, el.name, el.checked);
        else if (el.checked) setPath(out, el.name, el.value || true);
        return;
      }
      if (el.type === 'radio') {
        if (el.checked) setPath(out, el.name, el.value);
        return;
      }
      var raw = el.value.trim();
      if (raw === '' && !el.hasAttribute('data-keep-empty')) return;
      var value = raw;
      if (el.type === 'number' || el.dataset.type === 'number') value = Number(raw);
      else if (el.dataset.type === 'boolean') value = raw === 'true';
      setPath(out, el.name, value);
    });
    return prune(out) || {};
  }

  function show(form, message) {
    var el = form.querySelector('[data-error]');
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
  }

  function nextUrl(form) {
    var value = form.dataset.next || '';
    if (!value.startsWith('/') || value.startsWith('//')) return window.location.pathname;
    return value;
  }

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.hasAttribute('data-native')) return;
    var method = (form.getAttribute('method') || 'get').toLowerCase();
    if (method === 'get') return;
    event.preventDefault();
    if (form.dataset.confirm && !window.confirm(form.dataset.confirm)) return;

    var token = document.querySelector('meta[name="csrf-token"]');
    if (!token) {
      show(form, 'This page has no security token. Reload and try again.');
      return;
    }

    var body = read(form);
    if (form.dataset.kind === 'marks') {
      body.entries = (body.entries || []).filter(function (entry) {
        return entry && (entry.absent || entry.marks !== undefined);
      });
      if (!body.entries.length) {
        show(form, 'Enter a mark, or mark a student absent.');
        return;
      }
    }

    var button = form.querySelector('[type="submit"]');
    if (button) button.disabled = true;
    show(form, '');

    fetch(form.action, {
      method: (form.dataset.method || method).toUpperCase(),
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': token.content, Accept: 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(body),
    }).then(function (res) {
      return res.text().then(function (text) {
        var payload = null;
        try { payload = text ? JSON.parse(text) : null; } catch (err) { payload = null; }
        return { res: res, payload: payload };
      });
    }).then(function (result) {
      var payload = result.payload;
      if (!result.res.ok || (payload && payload.success === false)) {
        var message = (payload && payload.error && payload.error.message) || 'Could not save that.';
        var details = payload && payload.error && payload.error.details;
        if (Array.isArray(details) && details.length) {
          message = details.map(function (item) { return item.message; }).join(' ');
        }
        show(form, message);
        if (button) button.disabled = false;
        if (result.res.status === 401) window.location.assign('/login');
        return;
      }
      if (payload && payload.data && payload.data.csrfToken) token.content = payload.data.csrfToken;
      if (payload && payload.data && payload.data.mustChangePassword) {
        window.location.assign('/account/password');
        return;
      }
      window.location.assign(nextUrl(form));
    }).catch(function () {
      show(form, 'The network request failed.');
      if (button) button.disabled = false;
    });
  });
})();
