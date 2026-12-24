const menu = document.getElementById('site-menu');
const toggle = document.querySelector('[popovertarget="site-menu"]');

menu.addEventListener('focusout', event => {
  const next = event.relatedTarget;
  if (next && next !== toggle && !menu.contains(next)) menu.hidePopover();
});

// Fragment links and new tabs leave the current document open.
menu.addEventListener('click', event => {
  if (event.target.closest('a')) menu.hidePopover();
});
