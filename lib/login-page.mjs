export function loginPage({ setup = false, message = '' } = {}) {
  const action = setup ? '/setup' : '/signin';
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>پایگاه دانش | ${setup ? 'راه‌اندازی' : 'ورود'}</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px; background: #faf5f4; color: #31151f; font: 16px/1.8 Tahoma, 'Segoe UI', sans-serif; }
    main { padding: clamp(24px, 7vw, 42px); width: min(100%, 450px); border: 1px solid #e4d3d9; border-top: 6px solid #702542; background: #fff; border-radius: 16px; }
    h1 { margin: 0; font-size: 2rem; }
    p { margin: 4px 0 20px; color: #6d4d59; }
    label { display: block; font-weight: 700; }
    input, button { font: inherit; border-radius: 8px; min-height: 44px; margin-block-start: 7px; padding: 8px 13px; }
    input { width: 100%; border: 1px solid #c7a6b2; }
    button { width: 100%; margin-block-start: 18px; border: 0; background: #702542; color: white; font-weight: 700; cursor: pointer; }
    button:hover { background: #51192e; }
    :focus-visible { outline: 3px solid #aa496b; outline-offset: 3px; }
    .message { margin: 12px 0 0; color: #812821; }
  </style>
</head>
<body>
  <main>
    <h1>پایگاه دانش</h1>
    <p>${setup ? 'برای ورود به سایت یک رمز انتخاب کن.' : 'برای خواندن و نوشتن مقاله‌ها وارد شو.'}</p>
    <form method="post" action="${action}">
      ${setup ? '<input type="hidden" name="key" id="key">' : ''}
      <label for="password">${setup ? 'رمز ورود (حداقل ۱۲ نویسه)' : 'رمز ورود'}</label>
      <input id="password" type="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" ${setup ? 'minlength="12"' : ''} maxlength="128" required autofocus>
      ${message ? '<p class="message" role="alert">' + message + '</p>' : ''}
      <button type="submit">${setup ? 'ذخیرهٔ رمز و ورود' : 'ورود'}</button>
    </form>
  </main>
  ${setup ? "<script>document.getElementById('key').value = location.hash.slice(1);</script>" : ''}
</body>
</html>`;
}
