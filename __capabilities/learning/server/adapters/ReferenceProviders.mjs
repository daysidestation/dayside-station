// Use the same edition and verse blocks the Readalong text surface displays.
export function scriptureProvider(readalong) {
  return async query => {
    if (!readalong) return [];
    const { items } = await readalong.search({ text: query, take: 10 });
    const chapters = items.filter(item => item.metadata?.textKind === 'scripture' &&
      item.metadata.match?.kind === 'reference');
    if (!chapters.length) return [];
    const documents = await readalong.textDocuments();
    const matches = [];
    for (const chapter of chapters) {
      const document = documents.find(doc => doc.id === chapter.id);
      if (!document) continue;
      const verse = chapter.metadata.match.verse;
      if (query.includes(':') && !verse) continue;
      const blocks = (await document.load()).filter(block => block.t === 'verse' && (!verse || block.n === verse));
      const text = blocks.map(block => block.lines.map(line => line.text).join(' ')).join('\n');
      const suffix = verse ? ':' + verse : '';
      if (text) matches.push({ id: chapter.id + suffix, title: chapter.title + suffix,
        canStore: chapter.metadata.canStore !== false, material: { text } });
    }
    return matches;
  };
}

export function plexProvider(plex) {
  return async query => {
    if (!plex || !/^\d+$/.test(query)) return [];
    const id = 'plex:' + query;
    const item = await plex.getItem(id, { strict: true, signal: AbortSignal.timeout(6000) });
    return item?.id === id ? [{ id, title: item.title }] : [];
  };
}

export function wikipediaProvider(encyclopedia) {
  return async query => {
    if (!encyclopedia) return [];
    // The local service can fall back to a fuzzy title. Always show and
    // fingerprint its canonical response, even when there is only one hit.
    const article = await encyclopedia.getArticle(query);
    if (!article?.title || !article.text) return [];
    return [{ id: 'wikipedia:' + article.title, title: article.title,
      canStore: article.canStore !== false, material: { text: article.text } }];
  };
}
