import { readFile } from 'node:fs/promises';
import MarkdownIt from 'markdown-it';
import { publicUrl } from './media.mjs';

const shell = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const dateFormat = new Intl.DateTimeFormat('fa-IR', { dateStyle: 'long', timeZone: 'Asia/Tehran' });
const numberFormat = new Intl.NumberFormat('fa-IR');
const markdown = new MarkdownIt({ html: false, linkify: true });

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, character => entities[character]);
const articlePath = article => '/article/' + article.id;
const humanDate = article => dateFormat.format(new Date(article.publishedAt));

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

function page(content, title = 'پایگاه دانش', description = 'بخوان، جست‌وجو کن و مقاله‌های تازه به پایگاه دانش اضافه کن.') {
  const values = { CONTENT: content, TITLE: escape(title), DESCRIPTION: escape(description) };
  return shell.replace(/<!-- (CONTENT|TITLE|DESCRIPTION) -->/g, (_, key) => values[key]);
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
    <button class="chip" type="button" data-remove="${escape(article.id)}" data-title="${escape(article.title)}" aria-label="حذف ${escape(article.title)}">حذف</button>`;
}

export function dashboardPage(articles) {
  const [featured, ...archive] = articles;
  const cover = featured?.media?.find(item => item.kind === 'image');
  const cards = archive.map(article => `
    <li class="article-card" data-card>
      <div class="card-date">${date(article)}</div>
      <h3><a href="${articlePath(article)}">${escape(article.title)}</a></h3>
      <p>${escape(summary(article))}</p>
      <div class="card-actions">
        <a class="read-link" href="${articlePath(article)}" aria-label="خواندن ${escape(article.title)}">خواندن <span aria-hidden="true">←</span></a>
        <div>${editControls(article)}</div>
      </div>
    </li>`).join('');
  const feature = featured ? `
    <div class="featured" id="featured" data-card>
      <div class="featured-copy">
        <div class="featured-meta"><span>تازه‌ترین مقاله</span>${date(featured)}</div>
        <h2><a href="${articlePath(featured)}">${escape(featured.title)}</a></h2>
        <p>${escape(summary(featured))}</p>
        <div class="actions">
          <a class="button" href="${articlePath(featured)}">خواندن مقاله <span aria-hidden="true">←</span></a>
          ${editControls(featured)}
        </div>
      </div>
      <div class="featured-visual">${cover
        ? `<img src="${escape(source(cover))}" alt="${escape(cover.label)}" fetchpriority="high">`
        : '<div class="cover-graphic" aria-hidden="true"><div class="page-graphic"></div></div>'}
      </div>
    </div>` : `
    <div class="welcome-empty">
      <h2>اولین مقاله را اضافه کن</h2>
      <button class="button" id="first-new" type="button" data-new>افزودن مقاله</button>
    </div>`;
  return page(`
    <div class="wrap dashboard">
      <div class="dashboard-title">
        <h1>پایگاه دانش</h1>
        ${articles.length ? `
          <div class="search">
            <label for="article-search">جست‌وجوی عنوان و خلاصه</label>
            <input id="article-search" type="search" placeholder="جست‌وجوی مقاله…">
          </div>` : ''}
      </div>
      ${feature}
      <section id="archive" aria-labelledby="archive-title">
        <div class="section-title">
          <h2 id="archive-title">آرشیو مقاله‌ها</h2>
          <p id="count" aria-live="polite">${numberFormat.format(archive.length)} مقاله</p>
        </div>
        <p id="no-results" ${archive.length ? 'hidden' : ''}>هنوز مقالهٔ دیگری ثبت نشده است.</p>
        <ul class="article-grid">${cards}</ul>
      </section>
    </div>`);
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
    content = `<img src="${src}" alt="${label}" loading="lazy">`;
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

export function articlePage(article) {
  const headings = [];
  const body = markdown.render(article.body, { headings });
  const attachments = (article.media ?? []).map(renderMedia).join('');
  if (attachments) headings.push({ id: 'media', label: 'رسانه‌ها و پیوندها', level: 'h2' });
  const contents = headings.length > 1 ? `<aside class="article-aside">
    <nav class="contents" aria-labelledby="contents-title">
      <h2 id="contents-title">در این مقاله</h2>
      <ul>${headings.map(item => `<li class="${item.level}"><a href="#${item.id}">${escape(item.label)}</a></li>`).join('')}</ul>
    </nav>
  </aside>` : '';
  return page(`
    <div class="wrap article-wrap">
      <nav class="breadcrumbs" aria-label="مسیر صفحه"><a href="/#archive">آرشیو مقاله‌ها</a><span aria-hidden="true">←</span><span aria-current="page">مقاله</span></nav>
      <article>
        <header class="article-heading">
          <div class="article-date">${date(article)}</div>
          <h1>${escape(article.title)}</h1>
          ${article.summary ? '<p class="article-summary">' + escape(article.summary) + '</p>' : ''}
          <div class="actions">
            <button type="button" class="chip" id="copy-link">کپی پیوند</button>
            ${editControls(article)}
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
    </div>`, article.title + ' | پایگاه دانش', summary(article));
}

export function notFoundPage() {
  return page('<div class="wrap error-page"><h1>صفحه پیدا نشد</h1><p>به آرشیو برگرد و مقالهٔ موردنظر را پیدا کن.</p><a class="button" href="/#archive">آرشیو مقاله‌ها</a></div>', 'صفحه پیدا نشد | پایگاه دانش');
}
