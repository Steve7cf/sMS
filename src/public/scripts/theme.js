(function () {
  var root = document.documentElement;
  var media = window.matchMedia('(prefers-color-scheme: dark)');

  function resolved(choice) {
    if (choice === 'dark') return 'dark';
    if (choice === 'light') return 'light';
    return media.matches ? 'dark' : 'light';
  }

  function apply(choice) {
    if (choice !== 'light' && choice !== 'dark' && choice !== 'auto') choice = 'auto';
    root.dataset.choice = choice;
    root.dataset.appearance = resolved(choice);
    document.cookie = 'appearance=' + choice + '; Path=/; Max-Age=31536000; SameSite=Lax';
    document.querySelectorAll('[data-appearance-toggle] button').forEach(function (button) {
      button.setAttribute('aria-pressed', button.dataset.choice === choice ? 'true' : 'false');
    });
  }

  document.querySelectorAll('[data-appearance-toggle] button').forEach(function (button) {
    button.addEventListener('click', function () { apply(button.dataset.choice); });
  });

  apply(root.dataset.choice || 'auto');
  media.addEventListener('change', function () {
    if (root.dataset.choice === 'auto') apply('auto');
  });
})();
