import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createRequire } from 'node:module';
import * as React from 'react';
import ts from 'typescript';
import type { TimeQuestionPanel } from '../src/components/time-attack/question-panel';
import { reviewNow, reviewSnapshot } from '../src/dev/time-attack-preview/fixtures';
import { isBlackoutActive } from '../src/features/time-attack/feedback';
import { timeAttackRules } from '../src/features/time-attack/rules';

// Exercise the real panel's handlers across commits, keeping its hook state.
// Native disabled/inert and geometry are checked separately in rendered UI.
function panelHarness() {
 const require=createRequire(import.meta.url);
 let selected:unknown=null;
 const exports:{TimeQuestionPanel?:typeof TimeQuestionPanel}={};
 runInNewContext(ts.transpileModule(readFileSync('src/components/time-attack/question-panel.tsx','utf8'),{
  compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},
 }).outputText,{
  exports,
  require:(id:string)=>{
   if(id==='react')return {...React,useId:()=> 'answer-form',useState:()=>[selected,(next:unknown)=>{selected=next;} ]};
   if(id==='@/features/time-attack/feedback')return {isBlackoutActive};
   if(id==='@/features/time-attack/rules')return {timeAttackRules};
   if(id==='./math-text')return {MathText:()=>null};
   if(id==='@/components/questions/question-assets')return {QuestionAssets:()=>null};
   return require(id);
  },
 });
 const answers:string[]=[];
 const snapshot=reviewSnapshot('Item Battle');
 function render(now=reviewNow) {
  const tree=exports.TimeQuestionPanel!({snapshot,now,busy:false,onAnswer:id=>answers.push(id)});
  const nodes:React.ReactElement<Record<string,unknown>>[]=[];
  function walk(node:React.ReactNode) {
   if(Array.isArray(node)){node.forEach(walk);return;}
   if(!React.isValidElement<Record<string,unknown>>(node))return;
   nodes.push(node);walk(node.props.children as React.ReactNode);
  }
  walk(tree);
  return {
   radios:nodes.filter(n=>n.type==='input'),
   lock:nodes.find(n=>n.type==='button')!,
   form:nodes.find(n=>n.type==='form')!,
   frozen:nodes.some(n=>n.props.className==='combat-freeze-overlay'),
  };
 }
 return {snapshot,answers,render};
}
type Change=()=>void;
type Submit=(e:{preventDefault:()=>void})=>void;
const submit=(form:React.ReactElement<Record<string,unknown>>)=>(form.props.onSubmit as Submit)({preventDefault(){}});

test('Shuffle preserves a selected option by stable ID and submits that same ID; a new question cannot inherit it',()=>{
 const h=panelHarness();let view=h.render();
 const id=view.radios[0]!.props.value;
 (view.radios[0]!.props.onChange as Change)();
 h.snapshot.question!.choices.reverse();
 view=h.render();
 assert.equal(view.radios.find(n=>n.props.checked)!.props.value,id);
 assert.equal(view.lock.props.disabled,false);
 submit(view.form);assert.deepEqual(h.answers,[id]);
 h.snapshot.question!.instance_id='next';
 h.snapshot.question!.choices=h.snapshot.question!.choices.map(c=>({...c,id:`next-${c.id}`}));
 view=h.render();assert.equal(view.radios.some(n=>n.props.checked),false);
 assert.equal(view.lock.props.disabled,true);
 submit(view.form);assert.equal(h.answers.length,1);
});

test('retired Freeze state does not block answer selection or submission',()=>{
 const h=panelHarness();
 h.snapshot.own!.freeze_until=new Date(reviewNow+4000).toISOString();
 let view=h.render();
 (view.radios[1]!.props.onChange as Change)();
 view=h.render();
 assert.equal(view.frozen,false);assert.equal(view.lock.props.disabled,false);
 submit(view.form);assert.deepEqual(h.answers,[view.radios[1]!.props.value]);
});
