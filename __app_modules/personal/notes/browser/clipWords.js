export const paragraphs = parts => parts.filter(Boolean).join('\n\n');

/** What a page or a person says is words here, whatever Markdown is in it. */
export const plain = text => text.replace(/[\\`*_[\]<>#|]/g, '\\$&');
