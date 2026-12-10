import {articleText} from '../src/lib/articleText.js';

// Publication eligibility only: source wording and historical records stay intact.
// Do not match unrelated words such as mistakes, stakeholders or idiomatic stakes.
const excludedTopic = /\b(?:(?:re|un)?stak(?:e|ed|ing)|apys?|annual\s+percentage\s+yields?|lock[\s\u2010-\u2015-]*ups?|locked[\s\u2010-\u2015-]+up)\b/i;
const tokenLock = /\b(?:lock(?:s|ing|ed)?\s+(?:(?:your|the|their|these|those)\s+)?(?:(?:duc|sol|usdc|crypto)\s+)?(?:tokens?|coins?|duc|sol|usdc)(?!\s+(?:accounts?|sessions?))\b|(?:tokens?|coins?|duc|sol|usdc)\s+(?:(?:are|is|remain|will\s+be|must\s+be)\s+)?(?:locking|locked)\b)/i;
export function isAllowedBlogArticle(article) {
  return ![article?.title,article?.summary,article?.source_name].some(value=>{
    const text=articleText(value);
    return excludedTopic.test(text)||tokenLock.test(text);
  });
}

export const editorialPublicationMessage = 'This topic is outside the publication policy. Save it unpublished or choose another article.';
