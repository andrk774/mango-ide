'use strict';
const fs=require('node:fs'),cp=require('node:child_process');
if(fs.existsSync('acceptance.json'))throw Error('Existing results must not be overwritten');
const spec=fs.readFileSync('docs/REQUIREMENTS_RU.txt','utf8');
const rows=[...spec.matchAll(/^\| \*\*(D\d{2})\*\* \| (.+?) \| (.+?) \|$/gm)];
if(rows.length!==20)throw Error('Expected20 criteria');
const sha=cp.execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const results=[];
for(const [,id,threshold] of rows){
 const platforms=id==='D01'?['shared']:id==='D20'?['reference-windows-x64']:['windows-x64','linux-x64','darwin-arm64'];
 for(const platform of platforms){
  const blocked=['linux-x64','darwin-arm64'].includes(platform)||['D06','D20'].includes(id);
  const reason=['D06','D20'].includes(id)?'No configured user-authorized model key/model/prices; real calls not made':blocked?'Native acceptance host/session not available':'Implementation or full prescribed scenario is incomplete';
  results.push({id,platform,status:blocked?'BLOCKED':'FAIL',threshold,observed:reason,command:null,evidence:[],git_sha:sha,environment:'docs/ENVIRONMENT.json',run_id:null,timestamp:new Date().toISOString(),...(blocked?{blocker:reason,unblock:['D06','D20'].includes(id)?'Configure key via trusted IDE input with budget and model':'Provide native target OS/architecture graphical session'}:{})});
 }
}
for(const [id,platform] of [['R01','windows-x64'],['R02','darwin-arm64'],['R03','all']])results.push({id,platform,status:'BLOCKED',threshold:'Signed final distribution evidence per requirements',observed:'Signing identities and publication channel not configured',command:null,evidence:[],git_sha:sha,environment:'docs/ENVIRONMENT.json',run_id:null,timestamp:new Date().toISOString(),blocker:'No authorized signing credentials/channel',unblock:'Configure publisher signing and verify final artifacts without disabling OS security'});
fs.writeFileSync('acceptance.json',JSON.stringify({schemaVersion:1,technicalPlatforms:['windows-x64','linux-x64','darwin-arm64'],results},null,2)+'\n');
