'use strict';
(() => {
  const box = document.querySelector('.rate-search');
  const input = box.querySelector('input');
  const header = document.querySelector('.header');
  const rates = document.querySelector('.rates');
  const empty = document.querySelector('.no-rates');
  const status = document.getElementById('results');
  const normalize = value => value.toLowerCase().replace(/ё/g, 'е').trim();
  const groups = Array.from(document.querySelectorAll('.rate-index a'), link => {
    const section = document.querySelector(link.hash);
    const title = section.querySelector('h2').textContent;
    const rows = Array.from(section.querySelectorAll('dl > div'), row => ({
      row, text: normalize(title + ' ' + row.textContent)
    }));
    return {link, section, rows};
  });

  function highlight() {
    const visible = groups.filter(group => !group.section.hidden);
    const top = header.offsetHeight + 48;
    let active = visible.filter(group => group.section.getBoundingClientRect().top <= top).pop() || visible[0];
    if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) {
      active = visible[visible.length - 1];
    }
    for (const group of groups) {
      if (group === active) group.link.setAttribute('aria-current', 'location');
      else group.link.removeAttribute('aria-current');
    }
  }

  function filter() {
    const words = normalize(input.value).split(/\s+/).filter(Boolean);
    let count = 0;
    for (const {link, section, rows} of groups) {
      let matches = 0;
      for (const {row, text} of rows) {
        row.hidden = !words.every(word => text.includes(word));
        if (!row.hidden) matches++;
      }
      link.hidden = section.hidden = matches === 0;
      count += matches;
    }
    empty.hidden = count > 0;
    document.querySelector('.rate-index').hidden = !count;
    status.textContent = 'Найдено позиций — ' + count;
    if (rates.getBoundingClientRect().top < header.offsetHeight - 2) {
      rates.scrollIntoView({behavior: 'instant', block: 'start'});
    }
    highlight();
  }

  box.hidden = false;
  empty.querySelector('button').addEventListener('click', () => {
    input.value = '';
    filter();
    input.focus({preventScroll:true});
  });
  input.addEventListener('input', filter);
  window.addEventListener('scroll', highlight, {passive:true});
  window.addEventListener('resize', highlight);
  window.addEventListener('pageshow', () => input.value ? filter() : highlight());
  highlight();
})();
