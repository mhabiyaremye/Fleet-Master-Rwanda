"use strict";
// Inert fixture trace only. No SQL, retries, release or action authority.
const next=Object.freeze({ready:"attempt",attempt:"checkout",checkout:"begun",begun:"bound",bound:"executed",executed:"commit-entered","commit-entered":"driver-ack","driver-ack":"acknowledged"});
function deny(){throw Error("DBT B2 lifecycle denied");}
function classify(phase){
 if(phase==="acknowledged")return "confirmed";
 if(phase==="commit-entered"||phase==="driver-ack")return "unknown"; // B2_UNKNOWN_GUARD
 return "denied";
}
function createLifecycle(){
 let phase="ready",terminal=false,outcome=null;
 const history=[];
 return Object.freeze({
  step(event){
   if(terminal)deny();
   if(!Object.hasOwn(next,phase)||next[phase]!==event)deny(); // B2_ORDER_GUARD
   phase=event;history.push(event);
  },
  finish(){
   if(terminal||phase==="ready")deny(); // B2_TERMINAL_GUARD
   outcome=classify(phase);terminal=true;return outcome;
  },
  snapshot(){return Object.freeze({phase,terminal,outcome,history:Object.freeze([...history])});}
 });
}
module.exports={createLifecycle};
