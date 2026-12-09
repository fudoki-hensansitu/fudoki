export const HOME_REDIRECT_SCRIPT = [
  `(function(){var p=location.pathname;if(p!=='/towns'&&!(p==='/'&&matchMedia('(display-mode: standalone)').matches))return;try{var c=localStorage.getItem('fudoki:home-jurisdiction');`,
  `var t=JSON.parse(localStorage.getItem('fudoki:home-town')||'null');`,
  `if(c&&t&&t.code===c&&typeof t.path==='string'&&/^\\/[a-z0-9-]+(\\/[a-z0-9-]+)*$/.test(t.path))location.replace(t.path)}catch(e){}})()`,
].join('')
