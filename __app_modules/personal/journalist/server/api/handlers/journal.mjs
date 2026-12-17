/**
 * Journalist Journal Export Handler
 * @module api/handlers/journalist/journal
 *
 * HTTP endpoint for journal export.
 */

/**
 * Create Journalist journal handler
 * @param {Object} journalistApi
 * @returns {Function} Express handler
 */
export function journalistJournalHandler(journalistApi) {
  return async (req, res) => {
    // Extract chatId from query or body
    const chatId = req.query.chatId || req.body?.chatId;
    const startDate = req.query.startDate || req.body?.startDate;

    if (req.personal) {
      if (req.authIdentity.membership.personId !== req.personal.personId) return res.sendStatus(403);
      // A supplied chat is only a consistency check. It never selects the file.
      const supplied = [req.query.chatId, req.body?.chatId].filter(id => id !== undefined);
      if (supplied.length) {
        const owned = journalistApi.memoConversationFor(req.personal.storageKey);
        if (!owned || supplied.some(id => id !== owned)) return res.sendStatus(403);
      }
    } else if (!chatId) {
      return res.status(400).json({
        ok: false,
        error: 'chatId is required',
      });
    }

    // Get use case
    if (!journalistApi.canExportJournal()) {
      return res.status(501).json({
        ok: false,
        error: 'Export not available',
      });
    }

    // Execute
    const markdown = await journalistApi.export(req.personal
      ? { personal: req.personal, startDate } : { chatId, startDate });

    // Set content type and send
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', req.personal ? 'attachment; filename="journal.md"' : `attachment; filename="journal-${chatId}.md"`);
    res.send(markdown);
  };
}

export default journalistJournalHandler;
