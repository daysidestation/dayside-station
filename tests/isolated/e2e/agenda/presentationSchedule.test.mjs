import {it,expect} from 'vitest';
import {assertPresentationSchedule} from '../../../live/flow/agenda/presentationSchedule.mjs';
const session={definition:{clues_per_turn:2},state:{turn_order:['a','b','c'],clue_presentations:['reader','reader','image','image','text','text']}};
const modes=new Map([['a','reader'],['b','image'],['c','text']]);
it('requires a complete nonempty schedule with every clue matched to its turn',()=>{
 expect(()=>assertPresentationSchedule(session,modes)).not.toThrow();
 expect(()=>assertPresentationSchedule({...session,state:{...session.state,clue_presentations:[]}},modes)).toThrow();
 expect(()=>assertPresentationSchedule({...session,state:{...session.state,clue_presentations:['reader']}},modes)).toThrow();
 expect(()=>assertPresentationSchedule({...session,state:{...session.state,clue_presentations:['reader','reader','text','image','text','text']}},modes)).toThrow();
 expect(()=>assertPresentationSchedule({...session,state:{...session.state,turn_order:['a','a','c']}},modes)).toThrow();
});
