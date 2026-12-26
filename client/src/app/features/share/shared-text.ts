/** What another app shares with Librete; each part can be missing. */
export interface SharedContent {
  title?: string;
  text?: string;
  url?: string;
}

const NAME_LENGTH = 254;

/** A page's address without what nobody reads, as the name of a shared link. */
function readableUrl(value: string): string {
  try {
    const url = new URL(value);
    return `${url.host.replace(/^www\./, '')}${url.pathname}`.replace(/\/$/, '');
  } catch {
    return value;
  }
}

const isUrl = (value: string) => /^https?:\/\/\S+$/i.test(value);

/**
 * Turns shared content into a name and a text. The name is the title, else the text's first
 * line (a link becomes "example.com/page"). Apps differ: some repeat the title or the link in
 * the text, and Chrome on Android sends a page's link as text.
 */
export function fromShared({ title = '', text = '', url = '' }: SharedContent) {
  title = title.trim().replace(/\s+/g, ' ');
  text = text.replace(/\r\n?/g, '\n').trim();
  url = url.trim();

  const [firstLine = '', ...rest] = text.split('\n');
  const first = firstLine.trim();
  const source = title || first || url;
  let name = isUrl(source) ? readableUrl(source) : source;
  // The name says it all: don't repeat it in the text.
  if (first === name && name.length <= NAME_LENGTH) text = rest.join('\n').trim();
  if (name.length > NAME_LENGTH) name = `${name.slice(0, NAME_LENGTH - 1).trimEnd()}…`;
  if (url && !text.includes(url)) text = text ? `${text}\n\n${url}` : url;
  return { name, text };
}
