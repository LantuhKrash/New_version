'use strict';
(() => {
  const $ = sel => document.querySelector(sel);
  const $$ = sel => [...document.querySelectorAll(sel)];
  const menu = $('#navigation'), toggle = $('#menuToggle');
  function setMenu(open) {
    menu.classList.toggle('visible', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
  }
  toggle.addEventListener('click', () => setMenu(!menu.classList.contains('visible')));
  document.addEventListener('click', e => {
    if (!toggle.contains(e.target)) setMenu(false);
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && menu.classList.contains('visible')) {
      setMenu(false);
      toggle.focus();
    }
  });
  document.addEventListener('focusin', e => {
    if (!e.target.closest('.header')) setMenu(false);
  });
  toggle.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey && menu.classList.contains('visible')) {
      e.preventDefault();
      menu.querySelector('a').focus();
    }
  });
  menu.lastElementChild.addEventListener('keydown', e => {
    if (e.key === 'Tab' && !e.shiftKey && menu.classList.contains('visible')) {
      e.preventDefault();
      setMenu(false);
      $('main a').focus();
    }
  });
  matchMedia('(max-width:1100px)').addEventListener('change', () => setMenu(false));

  if (menu.querySelector('[aria-current="page"]')) return;
  const links = $$('#navigation a[href^="#"]');
  function updateNav() {
    const current = links.filter(a => document.getElementById(a.hash.slice(1))?.getBoundingClientRect().top <= $('.header').offsetHeight + 80).pop();
    links.forEach(a => {
      if (current === a) a.setAttribute('aria-current','location');
      else a.removeAttribute('aria-current');
    });
  }
  document.addEventListener('scroll', updateNav, {passive:true});
  updateNav();

})();
