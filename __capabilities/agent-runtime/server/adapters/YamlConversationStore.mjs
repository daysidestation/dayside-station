import path from 'path';
import { deleteFileStrict, listFiles, loadYamlSafe, loadYamlForUpdate, resolveYamlPath, saveYaml, strictYamlExists } from '#system/utils/FileIO.mjs';
import { IMemoryDatastore } from "../application/ports/IMemoryDatastore.mjs";

const conversationRows = value => Array.isArray(value) && value.every(row => Object.prototype.toString.call(row) === '[object Object]');

/**
 * YAML-backed conversation history for agents.
 * Implements IMemoryDatastore port.
 *
 * Storage: {basePath}/{agentId}/conversations/{conversationId}.yml
 */
export class YamlConversationStore extends IMemoryDatastore {
  #basePath;

  constructor({ basePath }) {
    super();
    this.#basePath = basePath;
  }

  async getConversation(agentId, conversationId) {
    const { primary, alternate } = this.#paths(agentId, conversationId);
    const data = loadYamlSafe(resolveYamlPath(primary) ?? alternate);
    return Array.isArray(data) ? data : [];
  }

  async saveMessage(agentId, conversationId, message) {
    // Keep the read and atomic replacement in one synchronous turn. Awaiting
    // the tolerant display reader lets concurrent appends reuse the same list.
    const { file, value: messages = [] } = this.#forUpdate(agentId, conversationId);
    messages.push({
      ...message,
      timestamp: message.timestamp || new Date().toISOString(),
    });
    saveYaml(file, messages);
  }

  async clearConversation(agentId, conversationId) {
    const { found, file } = this.#forUpdate(agentId, conversationId);
    if (found) deleteFileStrict(file);
  }

  async listConversations(agentId) {
    const dir = path.join(this.#basePath, agentId, 'conversations');
    return [...new Set(listFiles(dir)
      .filter(f => /\.ya?ml$/.test(f))
      .map(f => f.replace(/\.ya?ml$/, '')))];
  }

  #paths(agentId, conversationId) {
    const dir = path.join(this.#basePath, agentId, 'conversations');
    return { primary: path.join(dir, `${conversationId}.yml`), alternate: path.join(dir, `${conversationId}.yaml`) };
  }

  #forUpdate(agentId, conversationId) {
    // IDs can themselves contain a suffix. Always probe the two exact paths.
    const { primary, alternate } = this.#paths(agentId, conversationId);
    const hasAlternate = strictYamlExists(alternate);
    if (hasAlternate && strictYamlExists(primary)) {
      throw new Error('Conflicting conversation files. Reconcile the history before retrying.');
    }
    const file = hasAlternate ? alternate : primary;
    const { found, value } = loadYamlForUpdate(file, conversationRows, { rejectLinks: true });
    return { found, file, value };
  }
}
