import {buildHeaders} from '../../../../frontend/src/lib/api.mjs';
import {getLogger} from '../../../../frontend/src/lib/logging/Logger.js';
import {AgendaContentId} from '../portable/AgendaContentId.mjs';
import {listRoute} from '../../../../__capabilities/content-catalog/portable/list-route.mjs';

/** A list of one meeting (or a retired plan), in either spelling: not the series, its current list or its weeks. */
const isDatedPlan = id => ['occurrence','plan'].includes(AgendaContentId.tryParse(id || '')?.route);
const defaultFetch = (...args) => fetch(...args);
/**
 * Where a menu is asked for: content-catalog's list route of the id. An agenda
 * id is spelled by AgendaContentId; any other id (a list row inside an agenda
 * menu opens another source's list here too) is passed as it came.
 */
const menuUrl = id => listRoute(AgendaContentId.tryParse(id)?.toString() ?? id);

/** A source-local menu frame; no participant context is propagated to ordinary actions. */
export function createAgendaMenuController(contentId, {fetcher=defaultFetch}={}) {
  let generation=0, selectedId=contentId, selectedMenu=null, returnTo=null;
  async function fetchMenu(id) {
    getLogger().info('agenda-menu.request',{contentId:id});
    try {
      const headers=buildHeaders(localStorage.getItem('ds_token'),false);
      headers['X-Dayside-Participant-Launch-Version']='1';
      const response=await fetcher(menuUrl(id),{headers});
      const data=await response.json();
      if (!response.ok || !Array.isArray(data.items)) throw new Error(data.message || 'Unable to load menu');
      return data;
    } catch(error) {getLogger().warn('agenda-menu.error',{contentId:id,code:error.code});throw error;}
  }
  /** Navigations and refreshes in flight; a pending-list reload waits until there are none. */
  let inflight=0;
  async function tracked(id) {inflight++;try {return await fetchMenu(id);} finally {inflight--;}}
  return {
    async navigate(id) {
      const request=++generation;const data=await tracked(id);
      if (generation!==request) throw Object.assign(new Error('Superseded'),{code:'stale_menu_request'});
      if (!selectedMenu || isDatedPlan(data.id)) {selectedId=data.id || id;selectedMenu=data;}
      return data;
    },
    /**
     * Asks for the selected menu again and replaces it in place. While that
     * menu is a fallback whose list is still being written (`pendingList`),
     * it asks at the address the menu was opened with, not the fallback's own
     * dated list, so the answer can still be pending and polling goes on.
     * A return target an activity named (`returnTarget`) is still honored,
     * unless it is that fallback list itself.
     */
    async refresh() {
      const request=++generation;const menu=selectedMenu,wasPending=!!menu?.pendingList;
      const target=returnTo;returnTo=null;
      const id=wasPending && (!target || target===menu.id) ? contentId : selectedId;const data=await tracked(id);
      if (generation!==request) throw Object.assign(new Error('Superseded'),{code:'stale_menu_request'});
      selectedId=data.id || id;
      if (!menu) selectedMenu=data;
      else {for (const key of Object.keys(menu)) delete menu[key];Object.assign(menu,data);}
      return data;
    },
    /**
     * A menu served while its list is still being written (`pendingList`) is
     * asked for again at the address it was opened with (not the fallback's
     * own dated list). Once the answer is no longer pending it replaces that
     * menu in place and returns it; otherwise it changes nothing and returns
     * null. `menu` defaults to the selected menu; a host passes its root.
     * It never runs alongside a navigation or refresh (it skips the turn), and
     * starts a new generation, so a request begun after it wins.
     */
    async reloadPending(menu=selectedMenu) {
      if (!menu?.pendingList || inflight) return null;
      const request=++generation;
      const data=await fetchMenu(contentId);
      if (generation!==request || !menu.pendingList || data.pendingList) return null;
      if (menu===selectedMenu) selectedId=data.id || contentId;
      for (const key of Object.keys(menu)) delete menu[key];
      Object.assign(menu,data);
      return menu;
    },
    activityStart(menu) {generation++;if(isDatedPlan(menu?.id)){selectedId=menu.id;selectedMenu=menu;}},
    async refreshParticipant(uid,action) {const data=await this.refresh();const row=data.items.find(item=>item.uid===uid);return !row?.disabled ? row?.participantLaunches?.[action] || null : null;},
    returnTarget(target) {if(target?.kind==='content' && typeof target.content_id==='string' && target.content_id.startsWith('agenda:')) selectedId=returnTo=target.content_id;},
    returnMenuId() {return selectedId;},
    cancel() {generation++;},
  };
}
