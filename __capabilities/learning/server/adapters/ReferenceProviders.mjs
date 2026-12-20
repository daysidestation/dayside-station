// Use the same edition and verse blocks the Readalong text surface displays.
export function scriptureProvider(readalong) {
  return async (query, sourceId, individualVerses = false) => {
    if (!readalong) return [];
    let chapters;
    if (sourceId) {
      // A live reference must stay in its approved edition, even after the
      // default edition changes. Resolve its chapter directly by document ID.
      const [, id, verse] = /^(readalong:scripture\/[^:]+)(?::(\d+))?$/.exec(sourceId) ?? [];
      if (!id) return [];
      chapters = [{ id, metadata: { match: { verse } } }];
    } else {
      const { items } = await readalong.search({ text: query, take: 10 });
      chapters = items.filter(
        (item) => item.metadata?.textKind === 'scripture' && item.metadata.match?.kind === 'reference',
      );
    }
    if (!chapters.length) return [];
    const documents = await readalong.textDocuments();
    const matches = [];
    for (const chapter of chapters) {
      const document = documents.find((doc) => doc.id === chapter.id);
      if (!document) continue;
      const verse = chapter.metadata.match.verse;
      if (query.includes(':') && !verse) continue;
      const blocks = (await document.load()).filter(
        (block) => block.t === 'verse' && (!verse || String(block.n) === String(verse)),
      );
      if (individualVerses && !verse && !sourceId) {
        for (const block of blocks) {
          const text = block.lines.map((line) => line.text).join(' ');
          if (text)
            matches.push({
              id: chapter.id + ':' + block.n,
              title: chapter.title + ':' + block.n,
              canStore: chapter.metadata.canStore,
              material: { text },
            });
        }
        continue;
      }
      const text = blocks.map((block) => block.lines.map((line) => line.text).join(' ')).join('\n');
      const suffix = verse ? ':' + verse : '';
      if (text)
        matches.push({
          id: chapter.id + suffix,
          title: sourceId ?? chapter.title + suffix,
          canStore: chapter.metadata.canStore,
          material: { text },
        });
    }
    return matches;
  };
}

export function plexProvider(plex) {
  return async (query, sourceId) => {
    if (sourceId) query = sourceId.replace(/^plex:/, '');
    if (!plex || !/^\d+$/.test(query)) return [];
    const id = 'plex:' + query;
    const item = await plex.getItem(id, { strict: true, signal: AbortSignal.timeout(6000) });
    return item?.id === id ? [{ id, title: item.title }] : [];
  };
}

export function wikipediaProvider(encyclopedia) {
  return async (query, sourceId) => {
    if (sourceId) query = sourceId.replace(/^wikipedia:/, '');
    if (!encyclopedia) return [];
    // The local service can fall back to a fuzzy title. Always show and
    // fingerprint its canonical response, even when there is only one hit.
    const article = await encyclopedia.getArticle(query);
    if (!article?.title || !article.text) return [];
    return [
      {
        id: 'wikipedia:' + article.title,
        title: article.title,
        canStore: article.canStore,
        material: { text: article.text },
      },
    ];
  };
}
