export const categories = [
  { id: 'ai', label: 'هوش مصنوعی و ایجنت‌ها' },
  { id: 'digital', label: 'تحول دیجیتال' },
  { id: 'platforms', label: 'محصولات و پلتفرم‌ها' },
  { id: 'data', label: 'داده و حاکمیت' },
  { id: 'energy', label: 'انرژی و پایداری' },
  { id: 'business', label: 'کسب‌وکار و عملیات' },
  { id: 'general', label: 'عمومی' },
];

const categoryById = new Map(categories.map(category => [category.id, category]));

const classifiers = [
  ['energy', /انرژی|مصرف برق|تامین برق|تأمین برق|پایداری محیط|تجهیزات انرژی/],
  ['data', /مدیریت دانش|ثبت تصمیم|محصول داده|کیفیت داده|حاکمیت داده|حاکمیت api|شواهد داده/],
  ['digital', /تحول دیجیتال|سفر مشتری|ظرفیت تغییر|تجربه دیجیتال/],
  ['platforms', /پلتفرم|اطلاعات محصول|خدمات دیجیتال/],
  ['business', /مطالبات|فرصت رشد|ظرفیت تولید|استراتژی کسب|برنامه ریزی تقاضا/],
  ['ai', /هوش مصنوعی|ایجنت|مدل زبانی|یادگیری ماشینی/],
];

export function normalizeSearch(value) {
  return value.replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/[\s\u200c]+/g, ' ').trim().toLowerCase();
}

export function getCategory(id) {
  return categoryById.get(id);
}

export function articleCategory(article) {
  const selected = getCategory(article.category);
  if (selected) return selected;
  for (const value of [article.title, article.summary]) {
    const text = normalizeSearch(value || '');
    const match = classifiers.find(([, pattern]) => pattern.test(text));
    if (match) return getCategory(match[0]);
  }
  return getCategory('general');
}

export function withCategory(article) {
  return { ...article, category: articleCategory(article).id };
}
