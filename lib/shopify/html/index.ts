const BOLD_PARAGRAPH = /<p>\s*<(strong|b)>\s*([^<]+?)\s*<\/\1>\s*<\/p>/g;
const BULLET_PARAGRAPH = /<p(?:\s[^>]*)?>((?:<span[^>]*>)*)\s*•\s*([\s\S]*?)<\/p>\s*/g;
const BULLET_RUN = /(?:<p(?:\s[^>]*)?>(?:<span[^>]*>)*\s*•[\s\S]*?<\/p>\s*)+/g;
const NOT_A_HEADING = /^(last updated\b|\S+@\S+$)/i;

// Staff type bullets as "•" paragraphs; render each run as a list so it indents like one.
export function listBulletParagraphs(html: string): string {
  return html.replace(
    BULLET_RUN,
    (run) => `<ul>${run.replace(BULLET_PARAGRAPH, "<li>$1$2</li>")}</ul>\n`,
  );
}

// Staff write section headings as bold paragraphs; render them as h2, but keep date stamps and email lines as text.
export function promoteBoldHeadings(html: string): string {
  return html.replace(BOLD_PARAGRAPH, (paragraph, _tag: string, text: string) =>
    NOT_A_HEADING.test(text) ? paragraph : `<h2>${text}</h2>`,
  );
}
