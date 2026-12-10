/*
 * BoMesh landing — interactions (no dependencies).
 * Language switch, navbar, mobile menu, scroll reveal, tabs, accordion and
 * the contact form. Classic script so the page also works from file://.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'bomesh-landing-lang';
  var LANGS = ['vi', 'en'];
  var dict = window.BOMESH_I18N || { en: {}, vi: {} };
  var currentLang = 'vi';

  function $(selector, root) { return (root || document).querySelector(selector); }
  function $all(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }

  function t(key) {
    var table = dict[currentLang] || {};
    if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
    return (dict.vi && dict.vi[key]) || key;
  }

  // ---------------------------------------------------------------- i18n
  function parseAttrSpec(spec) {
    return spec.split(';').map(function (pair) {
      var parts = pair.split(':');
      return { attr: parts[0].trim(), key: parts.slice(1).join(':').trim() };
    }).filter(function (item) { return item.attr && item.key; });
  }

  // Vietnamese is authored in the HTML: read it once so switching back works.
  function captureSourceLanguage() {
    dict.vi = dict.vi || {};
    $all('[data-i18n]').forEach(function (el) {
      var key = el.getAttribute('data-i18n');
      if (!(key in dict.vi)) dict.vi[key] = el.textContent;
    });
    $all('[data-i18n-attr]').forEach(function (el) {
      parseAttrSpec(el.getAttribute('data-i18n-attr')).forEach(function (item) {
        if (!(item.key in dict.vi)) dict.vi[item.key] = el.getAttribute(item.attr) || '';
      });
    });
  }

  function applyLanguage(lang) {
    currentLang = LANGS.indexOf(lang) === -1 ? 'vi' : lang;
    document.documentElement.lang = currentLang;

    $all('[data-i18n]').forEach(function (el) {
      el.textContent = t(el.getAttribute('data-i18n'));
    });
    $all('[data-i18n-attr]').forEach(function (el) {
      parseAttrSpec(el.getAttribute('data-i18n-attr')).forEach(function (item) {
        el.setAttribute(item.attr, t(item.key));
      });
    });
    $all('[data-lang]').forEach(function (button) {
      button.setAttribute('aria-pressed', String(button.getAttribute('data-lang') === currentLang));
    });

    updateMenuLabel();
    retranslateFormMessages();

    try { localStorage.setItem(STORAGE_KEY, currentLang); } catch (e) { /* storage unavailable */ }
  }

  function initialLanguage() {
    var fromQuery = new URLSearchParams(window.location.search).get('lang');
    if (LANGS.indexOf(fromQuery) !== -1) return fromQuery;
    try {
      var stored = localStorage.getItem(STORAGE_KEY);
      if (LANGS.indexOf(stored) !== -1) return stored;
    } catch (e) { /* storage unavailable */ }
    return 'vi';
  }

  function initLanguageSwitch() {
    $all('[data-lang]').forEach(function (button) {
      button.addEventListener('click', function () {
        applyLanguage(button.getAttribute('data-lang'));
      });
    });
  }

  // ---------------------------------------------------------------- navbar
  var menu = $('[data-menu]');
  var menuToggle = $('[data-menu-toggle]');
  var desktopQuery = window.matchMedia('(min-width: 1024px)');

  function isMenuOpen() {
    return menuToggle && menuToggle.getAttribute('aria-expanded') === 'true';
  }

  function updateMenuLabel() {
    if (!menuToggle) return;
    var open = isMenuOpen();
    var label = menuToggle.querySelector('.u-visually-hidden');
    var use = menuToggle.querySelector('use');
    if (label) label.textContent = t(open ? 'ui.menuClose' : 'ui.menuOpen');
    if (use) use.setAttribute('href', open ? '#i-x' : '#i-menu');
  }

  function setMenu(open, restoreFocus) {
    if (!menu || !menuToggle) return;
    menuToggle.setAttribute('aria-expanded', String(open));
    menu.classList.toggle('is-open', open);
    updateMenuLabel();
    if (!open && restoreFocus) menuToggle.focus();
  }

  function initNavbar() {
    var navbar = $('[data-navbar]');
    function onScroll() {
      if (navbar) navbar.classList.toggle('navbar--scrolled', window.scrollY > 8);
    }
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });

    if (menuToggle) {
      menuToggle.addEventListener('click', function () { setMenu(!isMenuOpen(), false); });
    }
    if (menu) {
      menu.addEventListener('click', function (event) {
        if (event.target.closest('a')) setMenu(false, false);
      });
    }
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && isMenuOpen()) setMenu(false, true);
    });
    var onBreakpoint = function (event) { if (event.matches) setMenu(false, false); };
    if (desktopQuery.addEventListener) desktopQuery.addEventListener('change', onBreakpoint);

    // Highlight the nav link of the section in view.
    var links = $all('.navbar__link');
    if (!('IntersectionObserver' in window) || !links.length) return;
    var byId = {};
    links.forEach(function (link) { byId[link.getAttribute('href').slice(1)] = link; });
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        links.forEach(function (link) { link.removeAttribute('aria-current'); });
        var active = byId[entry.target.id];
        if (active) active.setAttribute('aria-current', 'true');
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    Object.keys(byId).forEach(function (id) {
      var section = document.getElementById(id);
      if (section) observer.observe(section);
    });
  }

  // ---------------------------------------------------------------- reveal
  function initReveal() {
    var items = $all('.reveal');
    items.forEach(function (el) {
      var siblings = $all(':scope > .reveal', el.parentElement);
      var index = siblings.indexOf(el);
      if (index > 0) el.style.setProperty('--reveal-delay', Math.min(index, 4) * 80 + 'ms');
    });

    if (!('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('is-visible'); });
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach(function (el) { observer.observe(el); });
  }

  // ---------------------------------------------------------------- tabs
  function initTabs() {
    $all('[data-tabs]').forEach(function (root) {
      var tabs = $all('[role="tab"]', root);

      function select(tab, focus) {
        tabs.forEach(function (other) {
          var selected = other === tab;
          other.setAttribute('aria-selected', String(selected));
          other.tabIndex = selected ? 0 : -1;
          var panel = document.getElementById(other.getAttribute('aria-controls'));
          if (panel) panel.hidden = !selected;
        });
        if (focus) tab.focus();
      }

      tabs.forEach(function (tab, index) {
        tab.addEventListener('click', function () { select(tab, false); });
        tab.addEventListener('keydown', function (event) {
          var next = null;
          if (event.key === 'ArrowRight') next = tabs[(index + 1) % tabs.length];
          else if (event.key === 'ArrowLeft') next = tabs[(index - 1 + tabs.length) % tabs.length];
          else if (event.key === 'Home') next = tabs[0];
          else if (event.key === 'End') next = tabs[tabs.length - 1];
          if (next) {
            event.preventDefault();
            select(next, true);
          }
        });
      });
    });
  }

  // ---------------------------------------------------------------- accordion
  function initAccordion() {
    $all('[data-accordion] .accordion__trigger').forEach(function (trigger) {
      trigger.addEventListener('click', function () {
        var expanded = trigger.getAttribute('aria-expanded') === 'true';
        var panel = document.getElementById(trigger.getAttribute('aria-controls'));
        trigger.setAttribute('aria-expanded', String(!expanded));
        if (panel) panel.hidden = expanded;
      });
    });
  }

  // ---------------------------------------------------------------- contact form
  var form = $('[data-contact-form]');
  var statusEl = form ? $('[data-form-status]', form) : null;

  function setStatus(key, tone) {
    if (!statusEl) return;
    statusEl.dataset.key = key || '';
    statusEl.dataset.tone = tone || '';
    statusEl.textContent = key ? t(key) : '';
  }

  function setFieldError(field, key) {
    var errorEl = form.querySelector('[data-error-for="' + field.id + '"]');
    if (key) {
      field.setAttribute('aria-invalid', 'true');
    } else {
      field.removeAttribute('aria-invalid');
    }
    if (errorEl) {
      errorEl.dataset.key = key || '';
      errorEl.textContent = key ? t(key) : '';
    }
  }

  function validateField(field) {
    var value = field.value.trim();
    if (field.required && !value) return 'ui.required';
    if (field.type === 'email' && value && !field.checkValidity()) return 'ui.email';
    return '';
  }

  function retranslateFormMessages() {
    if (!form) return;
    $all('[data-error-for]', form).forEach(function (el) {
      el.textContent = el.dataset.key ? t(el.dataset.key) : '';
    });
    if (statusEl && statusEl.dataset.key) statusEl.textContent = t(statusEl.dataset.key);
  }

  function initForm() {
    if (!form) return;
    var fields = $all('.form-field__control', form);
    var submit = $('.contact-form__submit', form);

    fields.forEach(function (field) {
      field.addEventListener('blur', function () {
        if (field.value.trim() || field.getAttribute('aria-invalid') === 'true') {
          setFieldError(field, validateField(field));
        }
      });
      field.addEventListener('input', function () {
        if (field.getAttribute('aria-invalid') === 'true') setFieldError(field, validateField(field));
      });
    });

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      var firstInvalid = null;
      fields.forEach(function (field) {
        var error = validateField(field);
        setFieldError(field, error);
        if (error && !firstInvalid) firstInvalid = field;
      });
      if (firstInvalid) {
        setStatus('ui.fixErrors', 'error');
        firstInvalid.focus();
        return;
      }

      var payload = { language: currentLang };
      fields.forEach(function (field) { payload[field.name] = field.value.trim(); });

      var endpoint = form.getAttribute('data-endpoint');
      if (!endpoint) {
        var mailto = form.getAttribute('data-mailto');
        if (!mailto) {
          setStatus('ui.noEndpoint', 'info');
          return;
        }
        // No form backend: hand the request to the visitor's email app.
        var lines = [
          t('form.name') + ': ' + payload.name,
          t('form.company') + ': ' + payload.company,
          t('form.title') + ': ' + payload.title,
          t('form.email') + ': ' + payload.email,
          '',
          t('form.need') + ':',
          payload.need,
        ];
        var subject = t('ui.mailSubject') + ' — ' + payload.company;
        window.location.href = 'mailto:' + mailto + '?subject=' + encodeURIComponent(subject) +
          '&body=' + encodeURIComponent(lines.join('\n'));
        setStatus('ui.mailOpened', 'success');
        return;
      }

      submit.setAttribute('aria-busy', 'true');
      setStatus('ui.sending', '');
      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      }).then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        form.reset();
        setStatus('ui.sent', 'success');
      }).catch(function () {
        setStatus('ui.failed', 'error');
      }).then(function () {
        submit.removeAttribute('aria-busy');
      });
    });
  }

  // ---------------------------------------------------------------- interactive demo
  // The prototype is heavy (dozens of scripts), so it loads only when asked.
  function initPreview() {
    $all('[data-preview]').forEach(function (root) {
      var button = $('[data-preview-load]', root);
      var viewport = $('[data-preview-viewport]', root);
      if (!button || !viewport) return;
      button.addEventListener('click', function () {
        var frame = document.createElement('iframe');
        frame.className = 'try__iframe';
        frame.src = button.getAttribute('data-src');
        frame.title = t('try.frameTitle');
        frame.setAttribute('loading', 'eager');
        viewport.classList.add('is-live');
        viewport.appendChild(frame);
        frame.focus();
      });
    });
  }

  // ---------------------------------------------------------------- boot
  captureSourceLanguage();
  initLanguageSwitch();
  initNavbar();
  initReveal();
  initTabs();
  initAccordion();
  initForm();
  initPreview();
  applyLanguage(initialLanguage());
})();
