/* NABD Clinic — shared client interactions (vanilla JS, Bootstrap 5) */
(function () {
  'use strict';

  const i18n = window.NABD_I18N || {};

  function tr(key, fallback) {
    return i18n[key] || fallback;
  }

  function plural(count, singular, pluralValue) {
    return Number(count) === 1 ? singular : pluralValue;
  }

  function formatMoney(value) {
    const amount = Number(value || 0);
    try {
      return new Intl.NumberFormat(i18n.numberLocale || 'en-GB', {
        style: 'currency',
        currency: i18n.currency || 'EGP',
        currencyDisplay: 'code',
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
      }).format(amount);
    } catch (error) {
      return `${i18n.currency || 'EGP'} ${amount.toFixed(2)}`;
    }
  }

  function ready(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Sidebar (mobile)                                                    */
  /* ------------------------------------------------------------------ */
  function initSidebar() {
    const sidebar = document.getElementById('appSidebar');
    if (!sidebar) return;
    const backdrops = document.querySelectorAll('.sidebar-backdrop');
    const open = () => {
      sidebar.classList.add('open');
      backdrops.forEach(el => el.classList.add('show'));
      document.body.style.overflow = 'hidden';
    };
    const close = () => {
      sidebar.classList.remove('open');
      backdrops.forEach(el => el.classList.remove('show'));
      document.body.style.overflow = '';
    };
    document.querySelectorAll('[data-sidebar-open]').forEach(btn => btn.addEventListener('click', open));
    document.querySelectorAll('[data-sidebar-close]').forEach(btn => btn.addEventListener('click', close));
    sidebar.querySelectorAll('.nav-item').forEach(link => link.addEventListener('click', () => {
      if (window.innerWidth < 992) close();
    }));
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && sidebar.classList.contains('open')) close();
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth >= 992) close();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Password visibility                                                 */
  /* ------------------------------------------------------------------ */
  function initPasswordToggles() {
    document.querySelectorAll('[data-toggle-password]').forEach(button => {
      button.addEventListener('click', () => {
        const target = document.querySelector(button.getAttribute('data-toggle-password'));
        if (!target) return;
        const show = target.getAttribute('type') === 'password';
        target.setAttribute('type', show ? 'text' : 'password');
        button.setAttribute('aria-label', show ? tr('hidePassword', 'Hide password') : tr('showPassword', 'Show password'));
        const icon = button.querySelector('i');
        if (icon) icon.className = show ? 'bi bi-eye-slash' : 'bi bi-eye';
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Demo login fill                                                     */
  /* ------------------------------------------------------------------ */
  function initDemoAccounts() {
    document.querySelectorAll('[data-demo-email]').forEach(button => {
      button.addEventListener('click', () => {
        const email = document.getElementById('email');
        const password = document.getElementById('password');
        if (email) email.value = button.getAttribute('data-demo-email') || '';
        if (password) password.value = button.getAttribute('data-demo-password') || '';
        if (email) email.focus();
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Flash auto-dismiss                                                  */
  /* ------------------------------------------------------------------ */
  function initAlerts() {
    document.querySelectorAll('.app-alert').forEach(alert => {
      if (alert.dataset.persist === '1') return;
      window.setTimeout(() => {
        if (!alert.isConnected) return;
        alert.classList.remove('show');
        window.setTimeout(() => alert.remove(), 250);
      }, 7000);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Confirm modal for destructive actions                               */
  /* ------------------------------------------------------------------ */
  function initConfirmations() {
    const modalEl = document.getElementById('confirmModal');
    if (!modalEl || !window.bootstrap) return;
    const modal = new window.bootstrap.Modal(modalEl);
    const titleEl = document.getElementById('confirmModalTitle');
    const textEl = document.getElementById('confirmModalText');
    const acceptEl = document.getElementById('confirmModalAccept');
    const defaultTitle = titleEl ? titleEl.textContent : tr('pleaseConfirm', 'Please confirm');
    const defaultText = textEl ? textEl.textContent : tr('confirmText', 'Are you sure you want to continue?');
    let pendingForm = null;

    document.querySelectorAll('form[data-confirm]').forEach(form => {
      form.addEventListener('submit', event => {
        if (form.dataset.confirmed === '1') {
          form.dataset.confirmed = '0';
          return;
        }
        event.preventDefault();
        pendingForm = form;
        if (titleEl) titleEl.textContent = form.getAttribute('data-confirm-title') || defaultTitle;
        if (textEl) textEl.textContent = form.getAttribute('data-confirm') || defaultText;
        if (acceptEl) {
          acceptEl.className = 'btn ' + (form.getAttribute('data-confirm-danger') === '1' ? 'btn-danger' : 'btn-primary');
          acceptEl.textContent = form.getAttribute('data-confirm-accept') || tr('yesContinue', 'Yes, continue');
        }
        modal.show();
      });
    });

    if (acceptEl) {
      acceptEl.addEventListener('click', () => {
        if (!pendingForm) return;
        pendingForm.dataset.confirmed = '1';
        modal.hide();
        if (typeof pendingForm.requestSubmit === 'function') pendingForm.requestSubmit();
        else pendingForm.submit();
        pendingForm = null;
      });
    }
    modalEl.addEventListener('hidden.bs.modal', () => {
      pendingForm = null;
      if (titleEl) titleEl.textContent = defaultTitle;
      if (textEl) textEl.textContent = defaultText;
    });
  }

  /* ------------------------------------------------------------------ */
  /* Loading state on submit                                             */
  /* ------------------------------------------------------------------ */
  function initLoadingForms() {
    document.querySelectorAll('form[data-loading]').forEach(form => {
      form.addEventListener('submit', () => {
        const button = form.querySelector('button[type="submit"]');
        if (!button || button.dataset.loading === '1') return;
        button.dataset.loading = '1';
        const label = button.getAttribute('data-loading-label') || tr('working', 'Working…');
        button.dataset.originalHtml = button.innerHTML;
        button.disabled = true;
        button.innerHTML = '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>' + label;
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Live slot picker                                                    */
  /* ------------------------------------------------------------------ */
  function initSlotPickers() {
    document.querySelectorAll('[data-slot-picker]').forEach(root => {
      const doctorEl = root.querySelector('[data-doctor-select]');
      const dateEl = root.querySelector('[data-date-input]');
      const timeEl = root.querySelector('[data-time-input]');
      const listEl = root.querySelector('[data-slot-list]');
      const metaEl = root.querySelector('[data-slot-meta]');
      const textEl = root.querySelector('[data-slot-text]');
      const alternativesEl = root.querySelector('[data-slot-alternatives]');
      const exclude = root.getAttribute('data-exclude') || '';
      if (!doctorEl || !dateEl || !timeEl || !listEl) return;

      const setMessage = html => {
        if (textEl) { textEl.innerHTML = html; textEl.hidden = false; }
      };
      const clearMessage = () => { if (textEl) textEl.hidden = true; };
      const setLoading = () => {
        listEl.innerHTML = `<span class="slot-empty"><span class="spinner-border spinner-border-sm me-2"></span>${escapeHtml(tr('checkingAvailability', 'Checking availability…'))}</span>`;
      };

      const renderAlternatives = (alternatives) => {
        if (!alternativesEl) return;
        if (!alternatives || !alternatives.length) { alternativesEl.innerHTML = ''; return; }
        const buttons = alternatives.map(alt =>
          `<button type="button" class="slot-btn" data-alt-date="${alt.date}" data-alt-time="${alt.time}">${escapeHtml(alt.label)}</button>`
        ).join('');
        alternativesEl.innerHTML = `<div class="mt-2"><div class="slot-meta mb-1"><strong>${escapeHtml(tr('nearestSlots', 'Nearest available slots'))}</strong></div><div class="slot-picker">${buttons}</div></div>`;
        alternativesEl.querySelectorAll('[data-alt-date]').forEach(btn => {
          btn.addEventListener('click', () => {
            dateEl.value = btn.getAttribute('data-alt-date');
            load(btn.getAttribute('data-alt-time'));
          });
        });
      };

      const escapeHtml = value => String(value == null ? '' : value)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

      const select = (time, button) => {
        timeEl.value = time;
        listEl.querySelectorAll('.slot-btn').forEach(b => b.classList.toggle('selected', b === button));
      };

      async function load(preselect) {
        if (alternativesEl) alternativesEl.innerHTML = '';
        clearMessage();
        const doctorId = doctorEl.value;
        const date = dateEl.value;
        if (!doctorId || !date) {
          listEl.innerHTML = `<span class="slot-empty">${escapeHtml(tr('chooseDoctorDate', 'Choose a doctor and a date to see available times.'))}</span>`;
          if (metaEl) metaEl.textContent = '';
          return;
        }
        setLoading();
        if (metaEl) metaEl.textContent = '';
        try {
          const params = new URLSearchParams({ doctorId, date });
          if (exclude) params.set('exclude', exclude);
          const response = await fetch('/api/slots?' + params.toString(), {
            headers: { Accept: 'application/json' },
            credentials: 'same-origin'
          });
          const data = await response.json();
          if (!response.ok) throw new Error(data.error || tr('availabilityError', 'Availability could not be loaded.'));
          if (!data.working) {
            listEl.innerHTML = `<span class="slot-empty">${escapeHtml(tr('doctorNotWorking', 'The doctor does not work on this day.'))}</span>`;
            if (metaEl) metaEl.textContent = '';
            renderAlternatives(data.alternatives);
            return;
          }
          if (metaEl) {
            const slotWord = plural(data.slots.length, tr('slot', 'slot'), tr('slots', 'slots'));
            metaEl.innerHTML = `<i class="bi bi-clock"></i> ${escapeHtml(tr('workingHours', 'Working hours'))} <strong>${escapeHtml(data.schedule.start)}–${escapeHtml(data.schedule.end)}</strong> · ${escapeHtml(String(data.slots.length))} ${escapeHtml(slotWord)}`;
          }
          if (!data.slots.length) {
            listEl.innerHTML = `<span class="slot-empty">${escapeHtml(tr('noTimes', 'No times remain on this day.'))}</span>`;
            renderAlternatives(data.alternatives);
            return;
          }
          listEl.innerHTML = '';
          data.slots.forEach(slot => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'slot-btn';
            button.textContent = slot.label;
            button.dataset.time = slot.time;
            if ((preselect || timeEl.value) === slot.time) {
              button.classList.add('selected');
              timeEl.value = slot.time;
            }
            button.addEventListener('click', () => select(slot.time, button));
            listEl.appendChild(button);
          });
        } catch (error) {
          listEl.innerHTML = `<span class="slot-empty">${escapeHtml(tr('availabilityError', 'Availability could not be loaded. Please try again.'))}</span>`;
          setMessage(escapeHtml(error.message));
        }
      }

      doctorEl.addEventListener('change', () => { timeEl.value = ''; load(); });
      dateEl.addEventListener('change', () => { timeEl.value = ''; load(); });
      load(timeEl.value || null);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Print                                                               */
  /* ------------------------------------------------------------------ */
  function initPrint() {
    document.querySelectorAll('[data-print]').forEach(button => {
      button.addEventListener('click', () => window.print());
    });
  }

  /* ------------------------------------------------------------------ */
  /* Dependent role fields on the admin user form                        */
  /* ------------------------------------------------------------------ */
  function initRoleFields() {
    const roleSelect = document.querySelector('[data-role-select]');
    if (!roleSelect) return;
    const groups = document.querySelectorAll('[data-role-group]');
    const sync = () => {
      groups.forEach(group => {
        const roles = (group.getAttribute('data-role-group') || '').split(',');
        group.hidden = !roles.includes(roleSelect.value);
      });
    };
    roleSelect.addEventListener('change', sync);
    sync();
  }

  /* ------------------------------------------------------------------ */
  /* Billing quick calculator                                            */
  /* ------------------------------------------------------------------ */
  function initInvoiceCalculator() {
    const form = document.querySelector('[data-invoice-calculator]');
    if (!form) return;
    const discountEl = form.querySelector('[name="discount_amount"]');
    const insuranceEl = form.querySelector('[name="insurance_id"]');
    const taxEl = form.querySelector('[name="tax_rate"]');
    const output = form.querySelector('[data-calc-output]');
    const itemsBody = form.querySelector('[data-invoice-items] tbody');
    if (!discountEl || !output || !itemsBody) return;
    const money = value => formatMoney(value);
    const rowValue = (row, name) => {
      const el = row.querySelector(`[name="${name}"]`);
      return el ? Number(el.value) || 0 : 0;
    };
    const sync = () => {
      const invoiceRate = taxEl ? Math.max(Number(taxEl.value) || 0, 0) : 0;
      let subtotal = 0;
      let tax = 0;
      itemsBody.querySelectorAll('[data-invoice-item]').forEach(row => {
        const quantity = Math.max(rowValue(row, 'item_quantity'), 0);
        const unit = Math.max(rowValue(row, 'item_unit_price'), 0);
        const rate = rowValue(row, 'item_tax_rate') || invoiceRate;
        const line = quantity * unit;
        const lineTax = line * (rate / 100);
        subtotal += line;
        tax += lineTax;
        const cell = row.querySelector('[data-line-total]');
        if (cell) cell.textContent = money(line + lineTax);
      });
      const total = subtotal + tax;
      const discount = Math.max(Number(discountEl.value) || 0, 0);
      const option = insuranceEl && insuranceEl.selectedOptions[0];
      const coverage = option ? Number(option.getAttribute('data-coverage') || 0) : 0;
      const afterDiscount = Math.max(total - discount, 0);
      const insuranceAmount = afterDiscount * (coverage / 100);
      const payable = Math.max(afterDiscount - insuranceAmount, 0);
      output.innerHTML = [
        `<div class="row"><span>${tr('subtotal', 'Subtotal')}</span><span>${money(subtotal)}</span></div>`,
        `<div class="row"><span>${tr('tax', 'Tax')}</span><span>${money(tax)}</span></div>`,
        `<div class="row"><span>${tr('total', 'Total')}</span><span>${money(total)}</span></div>`,
        `<div class="row"><span>${tr('discount', 'Discount')}</span><span>− ${money(discount)}</span></div>`,
        `<div class="row"><span>${tr('insurance', 'Insurance')} (${coverage}%)</span><span>− ${money(insuranceAmount)}</span></div>`,
        `<div class="row total"><span>${tr('patientPayable', 'Patient payable')}</span><span>${money(payable)}</span></div>`
      ].join('');
    };

    const addButton = form.querySelector('[data-add-item]');
    if (addButton) {
      addButton.addEventListener('click', () => {
        const row = itemsBody.querySelector('[data-invoice-item]');
        const clone = row.cloneNode(true);
        clone.querySelectorAll('input').forEach(input => {
          if (input.name === 'item_quantity') input.value = '1';
          else if (input.name === 'item_tax_rate' && taxEl) input.value = taxEl.value;
          else input.value = '';
        });
        itemsBody.appendChild(clone);
        const first = clone.querySelector('[name="item_description"]');
        if (first) first.focus();
        sync();
      });
    }
    itemsBody.addEventListener('click', event => {
      const button = event.target.closest('[data-remove-item]');
      if (!button) return;
      const rows = itemsBody.querySelectorAll('[data-invoice-item]');
      if (rows.length <= 1) {
        rows[0].querySelectorAll('input').forEach(input => {
          if (input.name !== 'item_quantity') input.value = '';
        });
      } else {
        button.closest('[data-invoice-item]').remove();
      }
      sync();
    });
    form.addEventListener('input', sync);
    if (insuranceEl) insuranceEl.addEventListener('change', sync);
    sync();
  }

  /* ------------------------------------------------------------------ */
  /* Bidi-aware text inputs                                              */
  /* ------------------------------------------------------------------ */
  function initBidiInputs() {
    document.querySelectorAll('input[type="text"], input[type="search"], textarea').forEach(input => {
      if (!input.hasAttribute('dir')) input.setAttribute('dir', 'auto');
    });
  }

  ready(function () {
    initSidebar();
    initPasswordToggles();
    initDemoAccounts();
    initAlerts();
    initConfirmations();
    initLoadingForms();
    initSlotPickers();
    initPrint();
    initRoleFields();
    initInvoiceCalculator();
    initBidiInputs();
  });
})();
