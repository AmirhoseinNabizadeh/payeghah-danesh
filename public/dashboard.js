const $ = id => document.getElementById(id);
const editor = $('editor');
const confirmation = $('confirmation');
const purgeDialog = $('purge-dialog');
const attachments = $('media-items');
const queuedFiles = new WeakMap();
const maxFileBytes = 12 * 1024 * 1024;
const maxArticleMediaBytes = 24 * 1024 * 1024;
const idPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const kinds = {
  image: { label: 'عکس', accept: 'image/jpeg,image/png,image/gif,image/webp' },
  audio: { label: 'صوت', accept: 'audio/mpeg,audio/wav,audio/x-wav,audio/ogg,audio/webm,audio/mp4,.m4a' },
  video: { label: 'ویدیو', accept: 'video/mp4,video/webm,video/ogg' },
  link: { label: 'پیوند' },
};
let serial = 0;
let editing;
let removing;
let purging;
let busy = false;

function showNotice(message) {
  $('notice').textContent = message;
}

function followOldLink() {
  const id = location.hash.startsWith('#article-') ? location.hash.slice(9) : '';
  if (location.pathname === '/' && idPattern.test(id)) location.replace('/article/' + id);
}

function displayResult() {
  const params = new URLSearchParams(location.search);
  const message = { saved: 'تغییرات ذخیره شد.', published: 'مقاله منتشر شد.', deleted: 'مقاله به سطل زباله منتقل شد.', restored: 'مقاله بازیابی شد.', purged: 'مقاله برای همیشه حذف شد.' }[params.get('result')];
  if (!message) return;
  showNotice(message);
  params.delete('result');
  const search = params.size ? '?' + params : '';
  history.replaceState(null, '', location.pathname + search + location.hash);
}

async function request(id, options) {
  const response = await fetch('/api/articles/' + id, options);
  if (!response.ok) {
    const details = await response.json().catch(() => null);
    throw new Error(details?.error || 'ارتباط با سایت برقرار نشد.');
  }
  return response.json();
}

function selectedFile(row) {
  return row.querySelector('[data-file]')?.files[0] ?? queuedFiles.get(row);
}

function clearMediaPreview(row) {
  const preview = row.querySelector('[data-image-preview]');
  if (preview?.dataset.objectUrl) {
    URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
  }
}

function updateMediaPreview(row) {
  const preview = row.querySelector('[data-image-preview]');
  if (!preview) return;
  clearMediaPreview(row);
  const file = selectedFile(row);
  const address = row.querySelector('[data-url]')?.value.trim();
  const saved = row.dataset.fileId ? '/media/' + row.dataset.fileId : '';
  if (file) preview.dataset.objectUrl = URL.createObjectURL(file);
  const source = preview.dataset.objectUrl || saved || (/^https:\/\//i.test(address ?? '') ? address : '');
  const image = preview.querySelector('img');
  if (source) image.src = source;
  else image.removeAttribute('src');
  preview.hidden = !source;
  preview.querySelector('figcaption').textContent = file?.name || '';
}

function addMedia(item, focus = false, pickedFile) {
  if (attachments.children.length >= 12) {
    $('media-error').textContent = 'حداکثر ۱۲ رسانه یا پیوند می‌توانی به هر مقاله اضافه کنی.';
    return;
  }
  const preset = kinds[item.kind];
  const number = ++serial;
  const row = document.createElement('section');
  row.className = 'media-item';
  row.dataset.kind = item.kind;
  row.dataset.fileId = item.fileId || '';
  row.innerHTML = `
    <div class="media-item-header">
      <strong>${preset.label}</strong>
      <button class="chip" type="button" aria-label="برداشتن ${preset.label}" data-remove-media>برداشتن</button>
    </div>
    ${item.kind === 'image' ? '<figure class="image-preview" data-image-preview hidden><img alt="پیش‌نمایش عکس" referrerpolicy="no-referrer"><figcaption></figcaption></figure>' : ''}
    ${item.kind === 'image' ? `
    <input class="editor-file-input" id="media-file-${number}" data-file type="file" accept="${preset.accept}">
    <label class="button secondary" for="media-file-${number}">${item.fileId || pickedFile ? 'جایگزینی عکس' : 'انتخاب عکس'}</label>` : preset.accept ? `
    <label for="media-file-${number}">${item.fileId || pickedFile ? 'جایگزینی فایل' : 'بارگذاری فایل'}</label>
    <input id="media-file-${number}" data-file type="file" accept="${preset.accept}">` : ''}
    ${item.fileId ? '' : `
    <label for="media-url-${number}">نشانی وب</label>
    <input id="media-url-${number}" data-url type="url" maxlength="2000" placeholder="https://">`}
    <label for="media-label-${number}">${item.kind === 'image' ? 'توضیح عکس' : 'عنوان نمایشی'} <span class="optional">(اختیاری)</span></label>
    <input id="media-label-${number}" data-label dir="auto" maxlength="160">`;
  row.querySelector('[data-label]').value = item.label || '';
  const address = row.querySelector('[data-url]');
  if (address) address.value = item.url || '';
  const file = row.querySelector('[data-file]');
  if (pickedFile) queuedFiles.set(row, pickedFile);
  if (address) address.disabled = Boolean(pickedFile);
  address?.addEventListener('change', () => updateMediaPreview(row));
  file?.addEventListener('change', () => {
    if (file.files[0]) queuedFiles.delete(row);
    if (address) address.disabled = Boolean(selectedFile(row));
    updateMediaPreview(row);
  });
  if (item.fileId) {
    const current = document.createElement('a');
    current.className = 'saved-file';
    current.href = '/media/' + item.fileId;
    current.target = '_blank';
    current.rel = 'noopener';
    current.textContent = 'باز کردن فایل ثبت‌شده';
    row.append(current);
  }
  row.querySelector('[data-remove-media]').addEventListener('click', () => {
    clearMediaPreview(row);
    row.remove();
    $('form-error').textContent = '';
    $('media-error').textContent = '';
    document.querySelector('[data-add-media="' + item.kind + '"]').focus();
  });
  attachments.append(row);
  updateMediaPreview(row);
  if (focus) (address ?? row.querySelector('[data-label]')).focus();
  return row;
}

async function openEditor(id) {
  if (busy) return;
  busy = true;
  try {
    const original = id ? (await request(id)).article : null;
    editing = { id: original?.id || crypto.randomUUID(), create: !original };
    $('article-form').reset();
    attachments.replaceChildren();
    $('editor-title').textContent = original ? 'ویرایش مقاله' : 'مقالهٔ تازه';
    $('submit').textContent = original ? 'ذخیرهٔ تغییرات' : 'انتشار مقاله';
    for (const field of ['title', 'summary', 'body', 'category']) $(field).value = original?.[field] || '';
    $('form-error').textContent = '';
    $('media-error').textContent = '';
    original?.media?.forEach(item => addMedia(item));
    editor.showModal();
  } catch (error) {
    showNotice(error.message);
  } finally {
    busy = false;
  }
}

function formatBody(format) {
  const body = $('body');
  const start = body.selectionStart;
  const end = body.selectionEnd;
  const selected = body.value.slice(start, end);
  const lineBreak = start && body.value[start - 1] !== '\n' ? '\n' : '';
  const styles = {
    heading: lineBreak + '## ' + (selected || 'عنوان بخش'),
    bold: '**' + (selected || 'متن پررنگ') + '**',
    list: lineBreak + '- ' + (selected || 'مورد فهرست'),
    link: '[' + (selected || 'عنوان پیوند') + '](https://)',
  };
  body.setRangeText(styles[format], start, end, 'select');
  body.focus();
}

function buildArticleForm() {
  const data = Object.fromEntries(['title', 'summary', 'body', 'category'].map(field => [field, $(field).value.trim()]));
  if (!data.title || !data.body) throw new Error('عنوان و متن مقاله را وارد کن.');
  const form = new FormData();
  const media = [];
  let bytes = 0;
  for (const row of attachments.children) {
    const kind = row.dataset.kind;
    const label = row.querySelector('[data-label]').value.trim();
    const url = row.querySelector('[data-url]')?.value.trim();
    const file = selectedFile(row);
    if (file) {
      bytes += file.size;
      if (file.size > maxFileBytes || bytes > maxArticleMediaBytes) throw new Error('اندازهٔ فایل‌ها از حد مجاز بیشتر است.');
      form.append('file-' + media.length, file);
      media.push({ kind, label });
    } else if (row.dataset.fileId) {
      media.push({ kind, label, fileId: row.dataset.fileId });
    } else if (url && (kind === 'link' ? /^https?:\/\//i : /^https:\/\//i).test(url)) {
      media.push({ kind, label, url });
    } else {
      throw new Error('برای «' + kinds[kind].label + '» فایل یا نشانی وب معتبر وارد کن.');
    }
  }
  form.append('article', JSON.stringify({ ...data, media }));
  return form;
}

async function saveArticle(event) {
  event.preventDefault();
  if (busy) return;
  busy = true;
  $('submit').disabled = true;
  $('form-error').textContent = '';
  try {
    const { id, create } = editing;
    await request(id, { method: create ? 'POST' : 'PUT', body: buildArticleForm() });
    location.assign('/article/' + id + '?result=' + (create ? 'published' : 'saved'));
  } catch (error) {
    $('form-error').textContent = error.message;
    busy = false;
    $('submit').disabled = false;
  }
}

async function deleteArticle() {
  if (busy) return;
  busy = true;
  $('confirm-delete').disabled = true;
  $('delete-error').textContent = '';
  try {
    await request(removing, { method: 'DELETE' });
    location.replace('/?result=deleted#archive');
  } catch (error) {
    $('delete-error').textContent = error.message;
    busy = false;
    $('confirm-delete').disabled = false;
  }
}

document.querySelectorAll('[data-new]').forEach(button => button.addEventListener('click', () => openEditor()));
document.querySelectorAll('[data-decision]').forEach(button => button.addEventListener('click', async () => {
  const card = button.closest('[data-review]');
  const buttons = card.querySelectorAll('[data-decision]');
  const error = card.querySelector('[data-review-error]');
  buttons.forEach(item => { item.disabled = true; });
  error.textContent = '';
  try {
    const response = await fetch('/api/reviews/' + card.dataset.review, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fingerprint: card.dataset.fingerprint, decision: button.dataset.decision }),
    });
    if (!response.ok) throw new Error((await response.json()).error);
    location.reload();
  } catch (failure) {
    error.textContent = failure.message;
    buttons.forEach(item => { item.disabled = false; });
  }
}));
document.querySelectorAll('[data-restore]').forEach(button => button.addEventListener('click', async () => {
  if (busy) return;
  if (button.dataset.revision && !window.confirm('این نسخه به‌عنوان نسخهٔ فعلی مقاله بازگردانی شود؟')) return;
  busy = true;
  button.disabled = true;
  try {
    const suffix = button.dataset.revision ? '/' + button.dataset.revision : '';
    await request(button.dataset.restore + '/restore' + suffix, { method: 'POST' });
    location.assign('/article/' + button.dataset.restore + '?result=restored');
  } catch (error) {
    showNotice(error.message);
    busy = false;
    button.disabled = false;
  }
}));
document.querySelectorAll('[data-edit]').forEach(button => button.addEventListener('click', () => openEditor(button.dataset.edit)));
document.querySelectorAll('[data-remove]').forEach(button => button.addEventListener('click', () => {
  removing = button.dataset.remove;
  $('delete-title').textContent = button.dataset.title;
  $('delete-error').textContent = '';
  confirmation.showModal();
}));
document.querySelectorAll('[data-purge]').forEach(button => button.addEventListener('click', () => {
  if (busy) return;
  purging = { id: button.dataset.purge, title: button.dataset.title };
  $('purge-title').textContent = purging.title;
  $('purge-title-input').value = '';
  $('purge-submit').disabled = true;
  $('purge-error').textContent = '';
  purgeDialog.showModal();
}));
$('purge-title-input')?.addEventListener('input', event => {
  $('purge-submit').disabled = event.target.value !== purging?.title;
  $('purge-error').textContent = '';
});
$('purge-form')?.addEventListener('submit', async event => {
  event.preventDefault();
  const title = $('purge-title-input').value;
  if (busy || !purging || title !== purging.title) return;
  busy = true;
  $('purge-submit').disabled = true;
  $('purge-title-input').readOnly = true;
  $('purge-error').textContent = '';
  try {
    await request(purging.id + '/purge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title }),
    });
    location.replace('/trash?result=purged');
  } catch (error) {
    $('purge-error').textContent = error.message;
    $('purge-title-input').readOnly = false;
    $('purge-submit').disabled = false;
    busy = false;
  }
});
document.querySelectorAll('[data-close]').forEach(button => button.addEventListener('click', () => {
  if (!busy) $(button.dataset.close).close();
}));
document.querySelectorAll('[data-add-media]').forEach(button => button.addEventListener('click', () => addMedia({ kind: button.dataset.addMedia }, true)));
document.querySelectorAll('[data-format]').forEach(button => button.addEventListener('click', () => formatBody(button.dataset.format)));
$('editor-add-photo')?.addEventListener('click', () => $('quick-images').click());
$('quick-images')?.addEventListener('change', event => {
  const input = event.currentTarget;
  const files = Array.from(input.files);
  input.value = '';
  if (!files.length) return;
  $('media-error').textContent = '';
  const existingBytes = [...attachments.children].reduce((sum, row) => sum + (selectedFile(row)?.size ?? 0), 0);
  if (files.some(file => file.size > maxFileBytes) ||
      existingBytes + files.reduce((total, file) => total + file.size, 0) > maxArticleMediaBytes) {
    $('media-error').textContent = 'اندازهٔ عکس‌ها از حد مجاز بیشتر است.';
    $('media-error').scrollIntoView({ block: 'center' });
    return;
  }
  const first = files.map(file => addMedia({ kind: 'image' }, false, file)).find(Boolean);
  (first ?? $('media-error')).scrollIntoView({ block: 'center' });
});
editor?.addEventListener('close', () => {
  [...attachments.children].forEach(clearMediaPreview);
  attachments.replaceChildren();
});
[editor, confirmation, purgeDialog].forEach(dialog => dialog?.addEventListener('cancel', event => { if (busy) event.preventDefault(); }));
$('article-form')?.addEventListener('submit', saveArticle);
$('confirm-delete')?.addEventListener('click', deleteArticle);
const setupCode = $('setup-code');
if (setupCode && location.hash) {
  setupCode.value = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
}
const passwordToggle = $('toggle-password');
if (passwordToggle) {
  passwordToggle.hidden = false;
  passwordToggle.addEventListener('click', () => {
    const password = $('password');
    const reveal = password.type === 'password';
    password.type = reveal ? 'text' : 'password';
    passwordToggle.textContent = reveal ? 'پنهان کردن رمز' : 'نمایش رمز';
    passwordToggle.setAttribute('aria-pressed', String(reveal));
  });
}
const contents = document.querySelector('details.contents');
if (contents) {
  const compact = matchMedia('(max-width: 710px)');
  if (compact.matches) contents.open = false;
  contents.querySelector('nav').addEventListener('click', event => {
    if (compact.matches && event.target.closest('a')) contents.open = false;
  });
}
$('copy-link')?.addEventListener('click', async event => {
  const button = event.currentTarget;
  try {
    await navigator.clipboard.writeText(location.origin + location.pathname);
    button.textContent = 'پیوند کپی شد';
  } catch {
    showNotice('برای اشتراک، نشانی این صفحه را از نوار مرورگر کپی کن.');
  }
});
window.addEventListener('hashchange', followOldLink);
followOldLink();
displayResult();
