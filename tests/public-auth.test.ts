import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import type { GET } from '../src/app/auth/callback/route';
import type { getSessionContext } from '../src/features/auth/session';
import { schoolGoogleRequired } from '../src/features/auth/access-message';

function authHarness(onboarded:boolean, verified=true, mismatch=false, exchangeError: string | null = null) {
 const user={id:'fixture-google-user',email:verified?'student@school.example':'visitor@external.example'};
 const calls:string[]=[];
 const client={auth:{
  exchangeCodeForSession:async(code:string)=>{assert.equal(code,'oauth-code');calls.push('exchange');return {error:exchangeError ? {message:exchangeError} : null};},
  getUser:async()=>{calls.push('getUser');return {data:{user},error:null};},
  signOut:async()=>{calls.push('signOut');return {error:null};},
 },rpc:(name:string)=>{
  calls.push(name);
  if(name==='is_approved_student')return Promise.resolve({data:verified,error:null});
  if(name==='ensure_profile')return {single:async()=>({data:{id:mismatch?'other-user':user.id,email:user.email,onboarding_completed:onboarded,role:'student'},error:null})};
  throw Error(name);
 }};
 const modules:Record<string,unknown>={
  'server-only':{},react:{cache:(fn:unknown)=>fn},
  'next/headers':{cookies:async()=>{}},
  'next/navigation':{redirect:()=>{throw Error('Unexpected navigation');}},
  'next/server':{NextResponse:{redirect:(url:URL)=>new Response(null,{status:307,headers:{location:url.href}})}},
  '@/lib/supabase/server':{createClient:async()=>client},
  '@/lib/supabase/config':{getPublicSupabaseConfig:()=>({url:'https://fixture.example',key:'fixture'})},
  '@/features/auth/origin':{getSiteOrigin:()=> 'https://arena.example.invalid'},
  '@/features/auth/access-message':{schoolGoogleRequired},
 };
 function load(path:string){
  const exports:Record<string,unknown>={};
  runInNewContext(ts.transpileModule(readFileSync(path,'utf8'),{
   compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
  }).outputText,{exports,URL,Response,require:(id:string)=>{
   if(id in modules)return modules[id];throw Error(`Unexpected auth dependency ${id}`);
  }});
  return exports;
 }
 return {calls,callback:load('src/app/auth/callback/route.ts').GET as typeof GET,
  session:load('src/features/auth/session.ts').getSessionContext as typeof getSessionContext};
}

for(const onboarded of [false,true])test(`${onboarded?'existing':'new'} approved Google user follows the existing callback and profile flow`,async()=>{
 const h=authHarness(onboarded);
 const response=await h.callback(new Request('https://arena.example.invalid/auth/callback?code=oauth-code'));
 assert.equal(response.headers.get('location'),'https://arena.example.invalid/'+(onboarded?'dashboard':'onboarding'));
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(h.calls,['exchange','getUser','is_approved_student','ensure_profile']);
 const session=await h.session();assert.equal(session.status,'ready');
 if(session.status==='ready')assert.equal(session.profile.email,'student@school.example');
});

test('an existing denied Google session cannot create a profile or enter the app',async()=>{
 const h=authHarness(false,false);
 const response=await h.callback(new Request('https://arena.example.invalid/auth/callback?code=oauth-code'));
 assert.equal(response.headers.get('location'),'https://arena.example.invalid/login?error=identity');
 assert.ok(h.calls.includes('signOut'));assert.ok(!h.calls.includes('ensure_profile'));
 assert.equal((await h.session()).status,'denied');
});

test('an Auth signup denial becomes the school-account message before any profile work',async()=>{
 const h=authHarness(false);
 const url=new URL('https://arena.example.invalid/auth/callback');
 url.searchParams.set('error','access_denied');
 url.searchParams.set('error_description',schoolGoogleRequired);
 const response=await h.callback(new Request(url));
 assert.equal(response.headers.get('location'),'https://arena.example.invalid/login?error=identity');
 assert.equal(response.headers.get('cache-control'),'private, no-store');
 assert.deepEqual(h.calls,[]);
});

test('a school-account rejection during code exchange uses the same fixed message',async()=>{
 const h=authHarness(false,true,false,schoolGoogleRequired);
 const response=await h.callback(new Request('https://arena.example.invalid/auth/callback?code=oauth-code'));
 assert.equal(response.headers.get('location'),'https://arena.example.invalid/login?error=identity');
 assert.deepEqual(h.calls,['exchange']);
});

test('arbitrary OAuth error details are not forwarded to the login page',async()=>{
 const h=authHarness(false);
 const response=await h.callback(new Request('https://arena.example.invalid/auth/callback?error=access_denied&error_description=Untrusted+details'));
 assert.equal(response.headers.get('location'),'https://arena.example.invalid/login?error=oauth');
});

test('session ownership check still rejects another users profile',async()=>{
 assert.equal((await authHarness(true,true,true).session()).status,'unavailable');
});
