


import { authHref } from '../lib/canonicalAuth.js';

export function createPageUrl(pageName: string) {
    return authHref('/' + pageName.toLowerCase().replace(/ /g, '-'));
}
