'use strict';
(() => {
  const $ = sel => document.querySelector(sel);
  const $$ = sel => [...document.querySelectorAll(sel)];
  const contacts = window.SITE_CONTACTS || {};

  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const profileMotion = (dialog, card, reverse) => {
    const sheet = dialog.querySelector('.profile-sheet');
    const start = card.getBoundingClientRect();
    const end = dialog.getBoundingClientRect();
    const x = start.left + start.width/2 - end.left - end.width/2;
    const y = start.top + start.height/2 - end.top - end.height/2;
    const face = dialog.querySelector('.profile-face');
    face.style.width = start.width+'px';
    face.style.height = start.height+'px';
    face.style.transform = 'scale('+(end.width/start.width)+','+(end.height/start.height)+')';
    return sheet.animate([
      {transform:'translate('+x+'px,'+y+'px) scale('+(start.width/end.width)+','+(start.height/end.height)+') rotateY(0deg)'},
      {transform:'translate(0,0) scale(1) rotateY(180deg)'}
    ],{duration:reverse?390:530,easing:'cubic-bezier(.36,.09,.18,1)',direction:reverse?'reverse':'normal',fill:'both'});
  };
  function motion(dialog, reverse) {
    if (reduced.matches || !dialog.animate) return;
    if (dialog.id === 'profileDialog') return profileMotion(dialog,dialog._card,reverse);
    return dialog.animate([
      {opacity:0,transform:'translateY(22px) scale(.93)'},
      {opacity:1,transform:'translateY(0) scale(1)'}
    ],{duration:reverse?165:275,easing:'cubic-bezier(.22,.74,.24,1)',direction:reverse?'reverse':'normal',fill:'both'});
  }
  function openDialog(dialog, trigger) {
    dialog._trigger = trigger;
    dialog._card = trigger.closest('.lawyer-card');
    dialog.showModal();
    dialog.scrollTop = 0;
    if (dialog._card) {
      dialog.querySelector('.profile-scroll').scrollTop = 0;
      dialog._card.classList.add('in-dialog');
    }
    const animation = motion(dialog,false);
    if (animation) {
      dialog._animation = animation;
      animation.onfinish = () => { animation.cancel();dialog._animation = null; };
    }
  }
  function dismiss(dialog) {
    if (dialog.classList.contains('closing')) return;
    if (dialog._animation || reduced.matches || !dialog.animate) {
      dialog.close();
      return;
    }
    dialog.classList.add('closing');
    const animation = motion(dialog,true);
    dialog._animation = animation;
    animation.onfinish = () => dialog.close();
  }
  $$('dialog').forEach(dialog => {
    dialog.querySelector('.close').addEventListener('click', () => dismiss(dialog));
    dialog.addEventListener('cancel',e => {e.preventDefault();dismiss(dialog)});
    dialog.addEventListener('click',e => {
      if(e.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom) dismiss(dialog);
    });
    dialog.addEventListener('close',()=>{
      dialog._animation?.cancel();
      dialog._animation = null;
      dialog.classList.remove('closing');
      dialog._card?.classList.remove('in-dialog');
      dialog.querySelector('.profile-face')?.replaceChildren();
    });
  });

  $$('[data-open]').forEach(button => button.addEventListener('click', () => openDialog(document.getElementById(button.dataset.open),button)));
  for (const link of $$('[data-chat]')) {
    const url = contacts[link.dataset.chat] || (link.dataset.chat === 'max' && contacts.maxWeb);
    if (url && url.startsWith('https://')) link.href = url;
    else link.hidden = true;
  }
  $('#maxHint').hidden = Boolean(contacts.max) || !contacts.maxWeb;
  $('#mapToggle').addEventListener('click', e => {
    const slot = $('#officeMap');
    slot.hidden = !slot.hidden;
    e.currentTarget.setAttribute('aria-expanded', String(!slot.hidden));
    e.currentTarget.textContent = slot.hidden ? 'Показать карту' : 'Скрыть карту';
    if (slot.hidden || slot.firstChild) return;
    const map = document.createElement('iframe');
    const address = $('#officeAddress').textContent.trim();
    map.title = 'Яндекс Карты — ' + address;
    map.referrerPolicy = 'no-referrer';
    map.allowFullscreen = true;
    map.src = 'https://yandex.ru/map-widget/v1/?mode=search&text=' + encodeURIComponent(address) + '&z=17';
    slot.append(map);
  });

  // Объединяем карточки в одну сетку, чтобы выровнять и дополнительные ряды.
  const catalog = $('#catalog'), query = $('#query');
  const cards = $$('.offer-card');
  const featuredCount = catalog.childElementCount;
  catalog.append(...cards.slice(featuredCount));
  const moreOffers = document.createElement('button');
  moreOffers.type = 'button';
  moreOffers.className = 'btn border';
  moreOffers.id = 'showServices';
  moreOffers.setAttribute('aria-controls','catalog');
  const bottom = document.createElement('div');
  bottom.className = 'catalog-bottom';
  const priceLink = document.createElement('a');
  priceLink.className = 'btn solid';
  priceLink.href = 'prices.html';
  priceLink.innerHTML = 'Прайс-лист <span aria-hidden="true">↗</span>';
  bottom.append(moreOffers, priceLink);
  $('#moreOffers').replaceWith(bottom);
  let expanded = false;
  moreOffers.addEventListener('click', () => {
    expanded = !expanded;
    renderCatalog();
    const next = expanded ? cards[featuredCount].querySelector('button,summary') : moreOffers;
    next.focus({preventScroll:true});
    (expanded ? cards[featuredCount] : moreOffers).scrollIntoView({block:expanded?'start':'nearest'});
  });
  const status = $('#count'), empty = $('.empty');
  const normal = s => s.toLowerCase().replace(/ё/g, 'е').trim();
  const searchText = new Map(cards.map(card => [
    card, normal([card.querySelector('h3').textContent, card.querySelector('.offer-summary').textContent, card.dataset.keywords].join(' '))
  ]));
  let group = 'all';
  function renderCatalog() {
    const words = normal(query.value).split(/\s+/).filter(Boolean);
    const matching = group !== 'all' || words.length > 0;
    bottom.hidden = matching;
    moreOffers.textContent = expanded ? 'Свернуть список' : 'Все услуги и цены (' + cards.length + ')';
    moreOffers.setAttribute('aria-expanded', String(expanded));
    let visible = 0;
    for (const [index, card] of cards.entries()) {
      const match = (matching || expanded || index < featuredCount) &&
        (group === 'all' || card.dataset.audience === 'all' || card.dataset.audience === group) &&
        words.every(word => searchText.get(card).includes(word));
      card.hidden = !match;
      visible += Number(match);
    }
    empty.hidden = visible > 0;
    status.textContent = 'Показано ' + visible + ' из ' + cards.length;
    $$('[data-filter]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.filter === group)));
  }
  $$('[data-filter]').forEach(button => button.addEventListener('click', () => {
    group = button.dataset.filter;
    renderCatalog();
  }));
  function searchPanel(show) {
    $('#searchToggle').setAttribute('aria-expanded', String(show));
    $('#searchBox').hidden = !show;
    if (show) query.focus();
    else {
      query.value = '';
      renderCatalog();
      $('#searchToggle').focus();
    }
  }
  $('#searchToggle').addEventListener('click', () => searchPanel($('#searchBox').hidden));
  $('#clear').addEventListener('click', () => searchPanel(false));
  query.addEventListener('input', renderCatalog);
  query.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); searchPanel(false); }
  });
  $('#resetFilter').addEventListener('click', () => {
    group = 'all';
    query.value = '';
    renderCatalog();
    ($('#searchBox').hidden ? $('[data-filter="all"]') : query).focus();
  });
  $('#catalogToolbar').hidden = false;
  renderCatalog();
  // Без JavaScript содержимое открывается прямо в карточке.
  const profile = $('#profileDialog');
  if (typeof profile.showModal === 'function') {
    $('#about').classList.add('interactive-team');
    for (const card of $$('.lawyer-card')) {
      const bio = card.querySelector('.profile-bio');
      const name = card.querySelector('h3').textContent.trim();
      const open = document.createElement('button');
      open.type = 'button';
      open.className = 'profile-open';
      open.textContent = 'Подробнее';
      open.setAttribute('aria-label','Подробнее — ' + name);
      open.setAttribute('aria-haspopup','dialog');
      bio.replaceWith(open);
      open.addEventListener('click', () => {
        const [surname, ...given] = name.split(/\s+/);
        const line = document.createElement('span');
        line.textContent = surname;
        $('#profileTitle').replaceChildren(line, ' ' + given.join(' '));
        $('#profileInfo').replaceChildren(bio.cloneNode(true));
        const face = card.cloneNode(true);
        face.removeAttribute('style');
        $('.profile-face',profile).replaceChildren(face);
        openDialog(profile,open);
      });
      card.addEventListener('pointermove', e => {
        if (e.pointerType !== 'mouse' || reduced.matches || profile.open) return;
        const box = card.getBoundingClientRect();
        card.style.setProperty('--tilt-x', (0.5-(e.clientY-box.top)/box.height)*9+'deg');
        card.style.setProperty('--tilt-y', ((e.clientX-box.left)/box.width-0.5)*12+'deg');
      });
      card.addEventListener('pointerleave', () => {
        card.style.removeProperty('--tilt-x');
        card.style.removeProperty('--tilt-y');
      });
    }
  }
  profile.querySelector('a[href="#appeal"]').addEventListener('click', () => profile.close());

  const serviceDialog = $('#serviceDialog');
  if (typeof serviceDialog.showModal === 'function') {
    for (const card of cards) {
      const details = card.querySelector('.offer-details');
      const title = card.querySelector('h3').textContent;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'offer-open';
      button.textContent = details.querySelector('summary').textContent;
      button.setAttribute('aria-label', button.textContent + ' — ' + title);
      button.setAttribute('aria-haspopup', 'dialog');
      button.addEventListener('click', () => {
        $('#serviceTitle').textContent = title;
        $('#serviceContent').replaceChildren(details.querySelector('.offer-expanded').cloneNode(true));
        openDialog(serviceDialog,button);
      });
      details.replaceWith(button);
    }
  }
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-service]');
    if (!link) return;
    if (serviceDialog.open) serviceDialog.close();
    event.preventDefault();
    $('#subject').value = link.dataset.service;
    location.hash = 'appeal';
    $('#appeal').scrollIntoView();
    $('#person').focus({preventScroll:true});
  });

  const form = $('#request'), person = $('#person'), phone = $('#phone'), question = $('#question');
  const requestStatus = $('#requestStatus');
  const submitButton = form.querySelector('[type=submit]');
  function errorFor(input) {
    const value = input.value.trim();
    if (input === person) {
      if (!value) return 'Укажите имя.';
      if (!/^[\p{L}\p{M}]+(?:[ '’‑-][\p{L}\p{M}]+)*$/u.test(value) || !/\p{L}/u.test(value))
        return 'Введите имя буквами, без цифр и лишних знаков.';
    }
    if (input === phone) {
      if (!value) return 'Укажите телефон.';
      const digits = value.replace(/\D/g,'');
      if (!/^\+?[\d ()-]+$/.test(value) || !/^[^()]*(\(\d{1,5}\)[^()]*)?$/.test(value) ||
          /^-|-$|--/.test(value) || digits.length < 7 || digits.length > 15 || /^(\d)\1+$/.test(digits))
        return 'Проверьте номер. Допустимо от 7 до 15 цифр.';
      if ((value.startsWith('+7') || (!value.startsWith('+') && /^[78]/.test(digits) && digits.length !== 10)) && digits.length !== 11)
        return 'Введите полный номер с кодом +7 и ещё 10 цифрами.';
      if (/^\+ *0/.test(value) || (!value.startsWith('+') && digits.length === 11 && !/^[78]/.test(digits)))
        return 'Проверьте код страны. Для международного номера начните с +.';
      if ((digits.length === 11 && /^[78]/.test(digits) || !value.startsWith('+') && digits.length === 10) && /^(\d)\1{9}$/.test(digits.slice(-10)))
        return 'Проверьте цифры номера телефона.';
      if (!value.startsWith('+') && ![10,11].includes(digits.length))
        return 'Укажите 10 или 11 цифр либо добавьте код страны с плюсом.';
    }
    if (input === question && value && !/[\p{L}\p{N}]/u.test(value))
      return 'Опишите вопрос словами или оставьте поле пустым.';
    return '';
  }
  function validate(input) {
    const error = errorFor(input);
    document.getElementById(input.id + 'Error').textContent = error;
    input.setAttribute('aria-invalid', String(Boolean(error)));
    return !error;
  }
  const fields = [person, phone, question];
  for (const input of fields) {
    input.addEventListener('blur', () => { if (input.value) validate(input); });
    input.addEventListener('input', () => {
      if (input.getAttribute('aria-invalid') === 'true') validate(input);
    });
  }
  question.addEventListener('input', () => $('#counter').textContent = question.value.length + ' / 1500');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submitButton.disabled) return;
    requestStatus.textContent = '';
    const invalid = fields.filter(input => !validate(input));
    if (invalid.length) {
      invalid[0].focus();
      invalid[0].scrollIntoView({block:'center'});
      return;
    }
    if (location.protocol === 'file:') {
      requestStatus.textContent = 'Для отправки откройте сайт через Start-site.bat.';
      return;
    }

    const readFields = () => ({
      person: person.value.trim(),
      phone: phone.value.trim(),
      subject: subject.value,
      question: question.value.trim()
    });
    const body = JSON.stringify(readFields());
    submitButton.disabled = true;
    requestStatus.textContent = 'Отправляем обращение…';
    try {
      const response = await fetch('/api/request', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body
      });
      const result = await response.json();
      if (response.ok && JSON.stringify(readFields()) === body) {
        form.reset();
        fields.forEach(input => input.removeAttribute('aria-invalid'));
        $('#counter').textContent = '0 / 1500';
      }
      requestStatus.textContent = result.message;
    } catch {
      requestStatus.textContent = 'Не удалось подтвердить отправку. Проверьте, запущен ли сервер.';
    } finally {
      submitButton.disabled = false;
    }
  });
  submitButton.disabled = false;
})();
