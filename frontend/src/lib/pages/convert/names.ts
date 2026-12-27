/** Names and titles of Markdown files. */

/** A title as a file name every system accepts. */
export function fileName(title: string): string {
  const name = [...title]
    .map((char) => (char < ' ' || '<>:"/\\|?*'.includes(char) ? ' ' : char))
    .join('')
    .replace(/\s+/g, ' ')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 100)
    .trim();
  return name || 'Untitled';
}

/** Split off a heading that starts the file: it becomes the page's title. */
export function splitTitle(markdown: string, file: string): { title: string; rest: string } {
  const text = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const heading = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\n|$)/.exec(text);
  if (heading) return { title: plainHeading(heading[1]), rest: text.slice(heading[0].length) };
  return { title: file.replace(/\.[^.]+$/, ''), rest: text };
}

/** A heading's text without its Markdown. */
const plainHeading = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|`)(.+?)\1/g, '$2')
    .replace(/(?<![\\\w*])([*_])(?=\S)(.+?)(?<=[^\s\\])\1(?![\w*])/g, '$2')
    .replace(/\\([\\`*_~[\]#|+])/g, '$1')
    .trim();

/** Point an image of the vault to a file next to the Markdown, whether or not its address has a domain. */
export const replaceImage = (markdown: string, path: string, file: string) =>
  markdown.replace(new RegExp(`(https?://[^/\\s()]+)?${path.replace(/[.]/g, '\\.')}`, 'g'), file);
