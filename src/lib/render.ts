import { convert } from 'html-to-text';
import { clean } from './text.js';

/** Problem statement HTML -> plain text lines wrapped to `width`. */
export function renderProblem(html: string, width: number): string[] {
  const prepared = html
    .replace(/<sup>(.*?)<\/sup>/gs, '^$1')
    .replace(/<sub>(.*?)<\/sub>/gs, '_$1')
    // Non-breaking spaces would stop the wrapping below from breaking long lines
    .replace(/&nbsp;|\u00a0/g, ' ');
  const text = convert(prepared, {
    wordwrap: Math.max(20, width),
    selectors: [
      { selector: 'img', format: 'skip' },
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'ul', options: { itemPrefix: ' • ' } },
    ],
  });
  // html-to-text decodes entities such as &#27;, so control characters are removed after it.
  return clean(text)
    .replace(/ /g, ' ')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    // Keep each example's Input / Output / Explanation together
    .replace(/\n\n(?=(Output|Explanation):)/g, '\n')
    .replace(/Explanation:\n\n/g, 'Explanation:\n')
    .trim()
    .split('\n');
}
