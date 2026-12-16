import { readFile } from 'node:fs/promises';
import MarkdownIt from 'markdown-it';
import { publicUrl } from './media.mjs';
import { articleCategory, categories, getCategory, normalizeSearch } from './categories.mjs';

const shell = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const dateFormat = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'long', timeZone: 'Asia/Tehran' });
const numberFormat = new Intl.NumberFormat('fa-IR');
const markdown = new MarkdownIt({ html: false, linkify: true });

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, character => entities[character]);
const articlePath = article => '/article/' + article.id;
const humanDate = article => dateFormat.format(new Date(article.publishedAt));
const categoryOptions = categories.map(({ id, label }) => `<option value="${id}">${label}</option>`).join('');

markdown.renderer.rules.heading_open = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  if (token.tag === 'h1') {
    token.tag = 'h2';
    const close = tokens.slice(index + 1).find(item => item.type === 'heading_close');
    close.tag = 'h2';
  }
  if (token.tag === 'h2' || token.tag === 'h3') {
    const heading = tokens[index + 1];
    const label = heading.children?.map(child => child.content).join('') || heading.content;
    const id = 'section-' + (env.headings.length + 1);
    env.headings.push({ id, label, level: token.tag });
    token.attrSet('id', id);
  }
  return renderer.renderToken(tokens, index, options);
};
markdown.renderer.rules.table_open = () => '<div class="table-scroll"><table>';
markdown.renderer.rules.table_close = () => '</table></div>\n';

function page(content, title = 'پایگاه دانش', description = 'مقاله‌های پایگاه دانش را بخوان و در آرشیو موضوعی جست‌وجو کن.', canonical = '', admin = false) {
  const values = { CONTENT: content, TITLE: escape(title), DESCRIPTION: escape(description), CATEGORIES: categoryOptions };
  values.CANONICAL = canonical ? '<link rel="canonical" href="' + escape(canonical) + '">' : '';
  values.MANAGEMENT = admin ? '<a href="/reviews">صف بررسی</a><a href="/agent">وضعیت ایجنت</a><a href="/trash">سطل زباله</a>' : '';
  values.ACCOUNT = admin ? `<div class="account"><button class="button" type="button" data-new>مقالهٔ تازه</button>
    <form method="post" action="/signout"><button class="chip" type="submit">خروج</button></form></div>` :
    '<a class="button secondary login-link" href="/signin">ورود مدیر</a>';
  const template = admin ? shell : shell.replace(/<!-- ADMIN START -->[\s\S]*?<!-- ADMIN END -->/, '');
  return template.replace(/<!-- (CONTENT|TITLE|DESCRIPTION|CATEGORIES|CANONICAL|MANAGEMENT|ACCOUNT) -->/g, (_, key) => values[key]);
}

export function loginPage(setup, error = '') {
  const title = setup ? 'تنظیم رمز مدیریت' : 'ورود مدیر';
  return page(`<div class="wrap login-layout"><section class="login-panel" aria-labelledby="login-title">
    <div class="login-heading"><span class="login-symbol" aria-hidden="true"></span><h1 id="login-title">${title}</h1></div>
    ${setup ? '<p>رمزی با دست‌کم ۱۴ نویسه انتخاب کنید.</p>' : ''}
    ${error ? `<p class="form-error" role="alert">${escape(error)}</p>` : ''}
    <form class="login-form" method="post" action="${setup ? '/setup' : '/signin'}">
      ${setup ? '<label for="setup-code">کد یک‌بارمصرف تنظیم رمز</label><input id="setup-code" name="code" type="password" dir="ltr" autocomplete="off" maxlength="64" required aria-describedby="setup-code-hint"><p id="setup-code-hint" class="help">اگر کادر خالی است، کد را از پیام تنظیم رمز کپی کنید.</p>' : ''}
      ${setup ? '' : '<label for="username">نام کاربری</label><input id="username" name="username" dir="ltr" autocomplete="username" maxlength="64" required autofocus>'}
      <label for="password">رمز عبور</label>
      <div class="password-field">
        <input id="password" name="password" type="password" dir="ltr" autocomplete="${setup ? 'new-password' : 'current-password'}" maxlength="128" required>
        <button class="chip password-toggle" type="button" aria-controls="password" aria-pressed="false" id="toggle-password" hidden>نمایش رمز</button>
      </div>
      ${setup ? '<label for="confirm">تکرار رمز عبور</label><input id="confirm" name="confirm" type="password" dir="ltr" autocomplete="new-password" minlength="14" maxlength="128" required>' : ''}
      <button class="button password-submit" type="submit">${setup ? 'ثبت رمز و ورود' : 'ورود به مدیریت'}</button>
    </form>
  </section></div>`, title + ' | پایگاه دانش');
}

function summary(article) {
  const text = article.summary || article.body.replace(/^\s*#{1,6}\s*/gm, '').replace(/\s+/g, ' ');
  return text.length > 155 && !article.summary ? text.slice(0, 155).trimEnd() + '…' : text;
}

function source(item) {
  return item.fileId ? '/media/' + item.fileId : publicUrl(item.url, item.kind !== 'link');
}

function date(article) {
  return '<time datetime="' + escape(article.publishedAt) + '">' + humanDate(article) + '</time>';
}

function editControls(article) {
  return `<button class="chip" type="button" data-edit="${escape(article.id)}" aria-label="ویرایش ${escape(article.title)}">ویرایش</button>
    <button class="chip" type="button" data-remove="${escape(article.id)}" data-title="${escape(article.title)}" aria-label="حذف ${escape(article.title)}">حذف</button>
    <a class="chip" href="/article/${article.id}/history">تاریخچه</a>`;
}

export function trashPage(articles) {
  return page(`<div class="wrap dashboard"><h1>سطل زباله</h1>
    <p>مقاله‌ها همراه متن و رسانه‌هایشان قابل بازیابی هستند.</p>
    <ul class="article-grid">${articles.map(article => `<li class="article-card">
      <h2>${escape(article.title)}</h2><p>انتقال در ${escape(dateFormat.format(new Date(article.deletedAt)))}</p>
      <div class="actions"><button class="button" data-restore="${article.id}">بازیابی مقاله</button>
      <a class="chip" href="/article/${article.id}/history">تاریخچه</a>
      <button class="chip danger-outline" type="button" data-purge="${article.id}" data-title="${escape(article.title)}" aria-label="حذف دائمی ${escape(article.title)}">حذف دائمی</button></div>
    </li>`).join('')}</ul>${articles.length ? `
      <dialog id="purge-dialog" aria-labelledby="purge-heading">
        <h2 id="purge-heading">حذف دائمی مقاله</h2>
        <p>مقاله پس از این عملیات قابل بازیابی نیست.</p>
        <p class="purge-title" id="purge-title" dir="auto"></p>
        <form id="purge-form">
          <label for="purge-title-input">عنوان بالا را دقیق وارد کنید.</label>
          <input id="purge-title-input" name="title" dir="auto" maxlength="120" autocomplete="off" autocapitalize="off" spellcheck="false" required aria-describedby="purge-title" autofocus>
          <p class="form-error" id="purge-error" role="alert"></p>
          <div class="actions">
            <button class="button secondary" type="button" data-close="purge-dialog">انصراف</button>
            <button id="purge-submit" class="button" type="submit" disabled>حذف دائمی</button>
          </div>
        </form>
      </dialog>` : '<p>سطل زباله خالی است.</p>'}</div>`, 'سطل زباله | پایگاه دانش', undefined, '', true);
}

export function historyPage(id, versions) {
  const actions = { PUT: 'پیش از ویرایش', DELETE: 'پیش از حذف', RESTORE: 'پیش از بازیابی', REVISION: 'پیش از بازگردانی نسخه' };
  return page(`<div class="wrap dashboard"><h1>تاریخچهٔ ویرایش</h1>
    <a class="read-link" href="/article/${id}">باز کردن مقاله ←</a>
    <p>هر بازگردانی به‌عنوان تغییر تازه ثبت می‌شود. رسانه‌های نسخه‌های قبلی نگهداری می‌شوند.</p>
    <div class="history-list">${versions.map(entry => `<details class="history-entry">
      <summary>${escape(dateFormat.format(new Date(entry.savedAt)))} · ${escape(new Intl.DateTimeFormat('fa-IR', { timeStyle: 'medium', timeZone: 'Asia/Tehran' }).format(new Date(entry.savedAt)))} · ${actions[entry.action] ?? 'نسخهٔ قبلی'}</summary>
      <h2>${escape(entry.article.title)}</h2><p>${escape(entry.article.summary)}</p>
      <div class="prose">${markdown.render(entry.article.body, { headings: [] })}</div>
      <section class="attachments">${(entry.article.media ?? []).map(renderMedia).join('')}</section>
      <button class="button" data-restore="${id}" data-revision="${entry.revisionId}">بازگردانی این نسخه</button>
    </details>`).join('')}</div>
    ${versions.length ? '' : '<p>هنوز نسخهٔ قبلی ثبت نشده است.</p>'}</div>`, 'تاریخچهٔ ویرایش | پایگاه دانش', undefined, '', true);
}

const runLabels = { running: 'در حال اجرا', pending: 'در انتظار', succeeded: 'موفق', partial: 'بخشی ناموفق', failed: 'ناموفق', unknown: 'گزارش نشده' };
const reviewDecisions = { pending: 'در انتظار بررسی', accepted: 'بررسی‌شده', rejected: 'رد شده' };
const dateTimeFormat = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Tehran' });

function statusPill(status, label) {
  return `<span class="status-pill status-${status}">${label}</span>`;
}

function statusTime(value) {
  return `<time datetime="${escape(value)}">${escape(dateTimeFormat.format(new Date(value)))}</time>`;
}

export function agentPage(runs, linked, admin) {
  return page(`<div class="wrap dashboard operations">
    <header class="operations-heading"><div><h1>وضعیت ایجنت مقاله</h1>
      <p>انتشار، ایمیل و گزارش بازبین برای هر نوبت اجرا</p></div>
      <div class="actions"><a class="button secondary" href="/agent">تازه‌سازی</a><a class="button" href="/reviews">صف بررسی مقاله</a></div>
    </header>
    ${runs.length ? '' : '<p class="archive-empty">هنوز گزارشی از اجرای ایجنت ثبت نشده است.</p>'}
    <div class="operations-list">${runs.map((run, index) => {
      const reports = run.articleIds.filter(id => linked.get(id)?.review.checkedAt).length;
      const reportCount = run.articleIds.length ? `${numberFormat.format(reports)} از ${numberFormat.format(run.articleIds.length)} ثبت شده` : 'مقاله‌ای برای بررسی ثبت نشده';
      return `<section class="operations-card agent-run" id="run-${run.id}">
        <header class="operation-card-heading">
          <div>${index === 0 ? '<p class="operation-kicker">آخرین اجرا</p>' : ''}
          <h2>${statusTime(run.startedAt)}</h2></div>
          ${statusPill(run.status, runLabels[run.status])}
        </header>
        <dl class="run-status">
          <div><dt>انتشار در سایت</dt><dd>${statusPill(run.publication, runLabels[run.publication])}</dd></div>
          <div><dt>ارسال ایمیل</dt><dd>${statusPill(run.email, runLabels[run.email])}</dd></div>
          <div><dt>گزارش بازبین</dt><dd>${statusPill(reports && reports === run.articleIds.length ? 'succeeded' : 'pending', reportCount)}</dd></div>
        </dl>
        ${run.articleIds.length ? `<ul class="run-articles">${run.articleIds.map(id => {
          const entry = linked.get(id);
          if (!entry) return '<li>مقاله در آرشیو عمومی در دسترس نیست.</li>';
          const { article, review } = entry;
          return `<li><a href="${articlePath(article)}">${escape(article.title)}</a>
            <a class="read-link" href="/reviews?status=${review.decision}#review-${article.id}">${review.checkedAt ? 'گزارش نسخهٔ فعلی' : 'در انتظار گزارش نسخهٔ فعلی'} <span aria-hidden="true">←</span></a></li>`;
        }).join('')}</ul>` : ''}
        ${run.message ? `<p class="run-message">${escape(run.message)}</p>` : ''}
        <p class="operation-time">آخرین به‌روزرسانی ${statusTime(run.updatedAt)}</p>
      </section>`;
    }).join('')}</div></div>`, 'وضعیت ایجنت | پایگاه دانش', undefined, '', admin);
}

function archiveLink(category, query = '') {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (query) params.set('q', query);
  return (params.size ? '/?' + params : '/') + '#archive';
}

export function reviewPage(entries, filter, admin) {
  const decisions = reviewDecisions;
  const categories = { links: 'پیوند', sources: 'منبع', visuals: 'تصویر و نمودار', duplicate: 'شباهت', other: 'سایر' };
  const active = Object.hasOwn(decisions, filter) ? filter : 'pending';
  const visible = entries.filter(entry => entry.review.decision === active);
  return page(`<div class="wrap dashboard operations">
    <header class="operations-heading"><div><h1>صف بررسی مقاله</h1>
      <p>گزارش بازبین، چک‌لیست سئو و تصمیم بررسی برای نسخهٔ فعلی هر مقاله</p></div>
      <a class="button secondary" href="/agent">وضعیت ایجنت</a></header>
    <nav class="review-filters" aria-label="وضعیت بررسی">${Object.entries(decisions).map(([id, label]) => `<a class="archive-filter" href="/reviews?status=${id}"${active === id ? ' aria-current="true"' : ''}>${label} <span>${numberFormat.format(entries.filter(entry => entry.review.decision === id).length)}</span></a>`).join('')}</nav>
    ${visible.length ? '' : '<p class="archive-empty">مقاله‌ای در این وضعیت نیست.</p>'}
    <div class="operations-list">${visible.map(({ article, review, automatic, seo }) => {
      const path = articlePath(article);
      const findings = items => `<ul class="review-findings">${items.map(item => `<li><strong>${categories[item.kind]}</strong> · ${escape(item.message)} ${item.anchor ? `<a class="read-link" href="${path}#${item.anchor}">بخش مقاله ←</a>` : ''}</li>`).join('')}</ul>`;
      return `<section class="operations-card review-card" id="review-${article.id}" data-review="${article.id}" data-fingerprint="${review.fingerprint}">
        <header class="operation-card-heading">
          <div><h2><a href="${path}">${escape(article.title)}</a></h2><p class="operation-time">منتشرشده در ${date(article)}</p></div>
          ${statusPill(review.decision, decisions[review.decision])}
        </header>
        <div class="review-report">
          <div class="operation-card-heading"><h3>گزارش بازبین</h3>${statusPill(review.checkedAt ? 'succeeded' : 'pending', review.checkedAt ? 'گزارش بازبین ثبت شده است.' : 'در انتظار گزارش بازبین')}</div>
          ${review.checkedAt ? `<p class="operation-time">${statusTime(review.checkedAt)}</p>` : ''}
          ${review.findings.length ? findings(review.findings) : review.checkedAt ? '<p>بازبین موردی برای رسیدگی گزارش نکرده است.</p>' : ''}
        </div>
        ${automatic.length ? `<div class="review-automatic"><h3>بررسی خودکار سایت</h3>${findings(automatic)}</div>` : ''}
        <details class="seo-checklist"><summary>چک‌لیست سئو · ${numberFormat.format(seo.filter(check => check.passed).length)} از ${numberFormat.format(seo.length)} مورد</summary>
          <ul>${seo.map(check => `<li><strong>${check.passed ? 'انجام شده' : 'نیاز به بررسی'}</strong> · ${escape(check.label)}${check.passed ? '' : `<p>${escape(check.hint)}</p>`}</li>`).join('')}</ul>
          <p>تناسب عنوان با موضوع، صحت منابع و کارکرد پیوندها به بررسی بازبین نیاز دارد.</p>
        </details>
        ${admin ? `<div class="actions">${Object.entries(decisions).filter(([id]) => id !== active).map(([id, label]) => `<button type="button" class="chip" data-decision="${id}">${label}</button>`).join('')}</div>` : ''}
        <p data-review-error role="alert"></p>
      </section>`;
    }).join('')}</div></div>`, 'صف بررسی | پایگاه دانش', undefined, '', admin);
}

function categoryLink(article) {
  const { id, label } = articleCategory(article);
  return `<a class="topic-label topic-${id}" href="${archiveLink(id)}">${label}</a>`;
}

function articleCard(article, admin) {
  const { id: topic } = articleCategory(article);
  const cover = article.media?.find(item => item.kind === 'image');
  const coverUrl = cover && source(cover);
  const readingMinutes = Math.max(1, Math.ceil(article.body.trim().split(/\s+/).length / 230));
  return `
    <li class="article-card archive-card topic-${topic}">
      ${coverUrl ? `<a class="card-cover" href="${articlePath(article)}" aria-label="خواندن ${escape(article.title)}"><img src="${escape(coverUrl)}" alt="" loading="lazy"></a>` : ''}
      <div class="archive-card-content">
        <div class="card-meta">${categoryLink(article)}${date(article)}</div>
        <h3><a href="${articlePath(article)}">${escape(article.title)}</a></h3>
        <p>${escape(summary(article))}</p>
        <div class="card-actions">
          <span class="reading-time">${numberFormat.format(readingMinutes)} دقیقه مطالعه</span>
          <a class="read-link" href="${articlePath(article)}" aria-label="خواندن ${escape(article.title)}">خواندن مقاله <span aria-hidden="true">←</span></a>
        </div>
        ${admin ? `<div class="actions">${editControls(article)}</div>` : ''}
      </div>
    </li>`;
}

function archiveSection(articles, params, admin) {
  const active = getCategory(params.get('category'))?.id || '';
  const query = (params.get('q') || '').trim().slice(0, 100);
  const terms = normalizeSearch(query).split(' ').filter(Boolean);
  const totals = new Map(categories.map(item => [item.id, 0]));
  const matches = articles.filter(article => {
    const text = normalizeSearch([article.title, article.summary, article.body].join(' '));
    if (!terms.every(term => text.includes(term))) return false;
    const topic = articleCategory(article).id;
    totals.set(topic, totals.get(topic) + 1);
    return true;
  });
  const visible = active ? matches.filter(article => articleCategory(article).id === active) : matches;
  const filters = [{ id: '', label: 'همهٔ مقاله‌ها' }, ...categories].map(({ id, label }) => `
    <a class="archive-filter${id ? ' topic-' + id : ''}" href="${escape(archiveLink(id, query))}"${active === id ? ' aria-current="true"' : ''}>
      <span class="filter-label">${label}</span><span class="filter-count">${numberFormat.format(id ? totals.get(id) : matches.length)}</span>
    </a>`).join('');
  return `
    <section id="archive" aria-labelledby="archive-title" class="${active || query ? 'filtered-archive' : ''}">
      <div class="archive-header">
        <div class="section-title">
          <h2 id="archive-title">آرشیو مقاله‌ها</h2>
          <p id="count">${numberFormat.format(visible.length)} مقاله</p>
        </div>
        <form class="archive-search" action="/#archive" role="search" aria-label="جست‌وجوی متن کامل">
          <label for="article-search">جست‌وجو در آرشیو</label>
          <div class="archive-search-controls">
            ${active ? `<input type="hidden" name="category" value="${active}">` : ''}
            <div class="archive-search-field"><input id="article-search" type="search" name="q" maxlength="100" placeholder="عنوان، موضوع یا واژه‌ای از متن مقاله" value="${escape(query)}"></div>
            <button type="submit" class="button">جست‌وجو</button>
          </div>
        </form>
        <div class="archive-topics">
          <div class="archive-topics-heading">
            <h3 id="archive-topics-title">دسته‌بندی‌ها</h3>
            ${active || query ? '<a class="read-link" href="/#archive">پاک کردن فیلترها</a>' : ''}
          </div>
          <nav class="archive-filters" aria-labelledby="archive-topics-title">${filters}</nav>
        </div>
      </div>
      ${visible.length ? `<ul class="article-grid">${visible.map(article => articleCard(article, admin)).join('')}</ul>` : `
        <div class="archive-empty">
          <p>${active || query ? 'مقاله‌ای برای این فیلتر پیدا نشد.' : 'هنوز مقاله‌ای ثبت نشده است.'}</p>
          ${active || query ? '<a class="read-link" href="/#archive">دیدن همهٔ مقاله‌ها ←</a>' : ''}
        </div>`}
    </section>`;
}

export function dashboardPage(articles, params, canonical, admin) {
  const [featured] = articles;
  const cover = featured?.media?.find(item => item.kind === 'image');
  const feature = featured ? `
    <div class="featured" id="featured">
      <div class="featured-copy">
        <div class="featured-meta"><span>تازه‌ترین مقاله</span>${date(featured)}</div>
        <h2><a href="${articlePath(featured)}">${escape(featured.title)}</a></h2>
        <p>${escape(summary(featured))}</p>
        <div class="actions">
          <a class="button" href="${articlePath(featured)}">خواندن مقاله <span aria-hidden="true">←</span></a>
          ${admin ? editControls(featured) : '<a class="read-link" href="#archive">مرور آرشیو</a>'}
        </div>
      </div>
      <div class="featured-visual">${cover
        ? `<img src="${escape(source(cover))}" alt="${escape(cover.label)}" fetchpriority="high">`
        : '<div class="cover-graphic" aria-hidden="true"><div class="page-graphic"></div></div>'}
      </div>
    </div>` : `
    <div class="welcome-empty">
      <h2>اولین مقاله را اضافه کن</h2>
      ${admin ? '<button class="button" id="first-new" type="button" data-new>افزودن مقاله</button>' : ''}
    </div>`;
  return page(`
    <div class="wrap dashboard">
      <h1>پایگاه دانش</h1>
      ${params.has('q') || params.has('category') ? '' : feature}
      ${archiveSection(articles, params, admin)}
    </div>`, undefined, undefined, canonical, admin);
}

function videoEmbed(url) {
  const video = new URL(url, 'https://local.invalid');
  const host = video.hostname.replace(/^www\./, '');
  const path = video.pathname.split('/').filter(Boolean);
  if (host === 'aparat.com' && path[0] === 'v' && /^[a-z0-9]{3,30}$/i.test(path[1] ?? '')) {
    return 'https://www.aparat.com/video/video/embed/videohash/' + path[1] + '/vt/frame';
  }
  let id;
  if (host === 'youtu.be') id = path[0];
  if (host === 'youtube.com') id = video.searchParams.get('v') ?? (['embed', 'shorts'].includes(path[0]) ? path[1] : null);
  return /^[\w-]{11}$/.test(id ?? '') ? 'https://www.youtube-nocookie.com/embed/' + id : null;
}

function renderMedia(item) {
  const url = source(item);
  if (!url) return '';
  const src = escape(url);
  const labels = { image: 'عکس مقاله', audio: 'فایل صوتی', video: 'ویدیو', link: 'باز کردن پیوند' };
  const label = escape(item.label || labels[item.kind]);
  if (item.kind === 'link') return `<a class="attachment-link" href="${src}" target="_blank" rel="noopener noreferrer">${label} <span aria-hidden="true">↗</span></a>`;
  let content;
  if (item.kind === 'image') {
    return imageFigure(`<img src="${src}" alt="${label}" loading="lazy" decoding="async">`, url, item.label, item.label);
  } else if (item.kind === 'audio') {
    content = `<audio src="${src}" controls preload="metadata" aria-label="${label}"></audio>`;
  } else {
    const embed = videoEmbed(url);
    content = embed
      ? `<iframe src="${escape(embed)}" title="${label}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe><a class="source-link" href="${src}" target="_blank" rel="noopener noreferrer">باز کردن ویدیو در سایت منبع</a>`
      : `<video src="${src}" controls playsinline preload="metadata" aria-label="${label}"></video>`;
  }
  return `<figure>${content}${item.label ? '<figcaption>' + label + '</figcaption>' : ''}</figure>`;
}

function imageFigure(image, url, caption, label) {
  const original = url ? `<a class="image-original" href="${escape(url)}" target="_blank" rel="noopener noreferrer"${label ? ` aria-label="${escape('باز کردن تصویر در اندازهٔ اصلی. ' + label)}"` : ''}>اندازهٔ اصلی <span aria-hidden="true">↗</span></a>` : '';
  return `<figure class="article-figure">${image}${caption || original ? `<figcaption>${caption ? `<span>${escape(caption)}</span>` : ''}${original}</figcaption>` : ''}</figure>`;
}

function renderArticleBody(article, canonical, headings) {
  const context = { headings };
  const tokens = markdown.parse(article.body, context);
  const media = article.media ?? [];
  const embedded = new Set();
  const resolveImage = value => {
    try {
      return publicUrl(new URL(value, canonical).href);
    } catch {
      return null;
    }
  };
  const images = media.filter(item => item.kind === 'image' && source(item))
    .map(item => ({ item, url: resolveImage(source(item)) }));
  for (let index = 0; index < tokens.length; index++) {
    const opening = tokens[index];
    const inline = tokens[index + 1];
    const image = inline?.children?.[0];
    if (opening.type !== 'paragraph_open' || opening.hidden || opening.level !== 0 ||
      inline.children?.length !== 1 || image?.type !== 'image') continue;
    const url = resolveImage(image.attrGet('src'));
    const attachment = url && images.find(candidate => candidate.url === url);
    if (attachment) embedded.add(attachment.item);
    const caption = attachment?.item.label || image.content.trim();
    const following = tokens[index + 4];
    const includesCaption = Boolean(caption && tokens[index + 3]?.type === 'paragraph_open' &&
      following?.children?.length === 1 && following.children[0].type === 'text' && following.content.trim() === caption);
    image.attrSet('loading', 'lazy');
    image.attrSet('decoding', 'async');
    const markup = markdown.renderer.renderInline([image], markdown.options, context);
    opening.type = 'html_block';
    opening.content = imageFigure(markup, url, caption, caption);
    tokens.splice(index + 1, includesCaption ? 5 : 2);
  }
  return {
    body: markdown.renderer.render(tokens, markdown.options, context),
    attachments: media.filter(item => !embedded.has(item)).map(renderMedia).join(''),
  };
}

function relatedArticles(article, articles) {
  const terms = item => new Set(normalizeSearch(item.title + ' ' + item.summary).match(/[\p{L}\p{N}]{4,}/gu) ?? []);
  const current = terms(article);
  return articles.filter(item => item.id !== article.id).map(item => {
    const shared = [...terms(item)].filter(term => current.has(term)).length;
    return { item, score: shared + (item.category === article.category && article.category !== 'general' ? 3 : 0) };
  }).filter(({ score }) => score >= 2).sort((a, b) => b.score - a.score).slice(0, 3).map(({ item }) => item);
}

export function articlePage(article, articles = [], canonical, admin) {
  const headings = [];
  const { body, attachments } = renderArticleBody(article, canonical, headings);
  const related = relatedArticles(article, articles);
  if (attachments) headings.push({ id: 'media', label: 'رسانه‌ها و پیوندها', level: 'h2' });
  const contents = headings.length > 1 ? `<aside class="article-aside">
    <details class="contents" open>
      <summary id="contents-title">فهرست مطالب</summary>
      <nav aria-labelledby="contents-title">
      <ul>${headings.map(item => `<li class="${item.level}"><a href="#${item.id}">${escape(item.label)}</a></li>`).join('')}</ul>
      </nav>
    </details>
  </aside>` : '';
  return page(`
    <div class="wrap article-wrap">
      <nav class="breadcrumbs" aria-label="مسیر صفحه"><a href="/#archive">آرشیو مقاله‌ها</a><span aria-hidden="true">←</span><span aria-current="page">مقاله</span></nav>
      <article>
        <header class="article-heading">
          <div class="article-date">${categoryLink(article)}${date(article)}</div>
          <h1>${escape(article.title)}</h1>
          ${article.summary ? '<p class="article-summary">' + escape(article.summary) + '</p>' : ''}
          <div class="actions">
            <button type="button" class="button secondary" id="copy-link">کپی پیوند مقاله</button>
            ${admin ? editControls(article) : ''}
          </div>
        </header>
        <div class="article-layout${contents ? ' has-contents' : ''}">
          ${contents}
          <div class="article-content">
            <div class="prose">${body}</div>
            ${attachments ? '<section class="attachments" id="media"><h2>رسانه‌ها و پیوندها</h2>' + attachments + '</section>' : ''}
          </div>
        </div>
      </article>
      ${related.length ? `<section class="related-articles" aria-labelledby="related-title">
        <h2 id="related-title">مطالب مرتبط</h2><ul class="article-grid">${related.map(item => `<li class="article-card topic-${articleCategory(item).id}">${categoryLink(item)}<h3><a href="${articlePath(item)}">${escape(item.title)}</a></h3><p>${escape(summary(item))}</p></li>`).join('')}</ul>
      </section>` : ''}
    </div>`, article.title + ' | پایگاه دانش', summary(article), canonical, admin);
}

export function notFoundPage() {
  return page('<div class="wrap error-page"><h1>صفحه پیدا نشد</h1><p>به آرشیو برگرد و مقالهٔ موردنظر را پیدا کن.</p><a class="button" href="/#archive">آرشیو مقاله‌ها</a></div>', 'صفحه پیدا نشد | پایگاه دانش');
}
