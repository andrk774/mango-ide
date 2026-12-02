'use strict';
// Fixed native metadata operation, never a model-supplied command or shell.
// Paths and the checkpoint descriptor travel only as JSON on stdin.
const cp=require('node:child_process'),path=require('node:path');
const {safePath}=require('./policy');
const program=String.raw`
$ErrorActionPreference='Stop'
[Console]::InputEncoding=New-Object Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object Text.UTF8Encoding($false)
$request=[Console]::In.ReadToEnd() | ConvertFrom-Json
if($request.operation -notin @('read','restore')){throw 'Unknown metadata operation'}
$root=[IO.Path]::GetFullPath([string]$request.root).TrimEnd('\')
$target=[IO.Path]::GetFullPath([string]$request.target)
if(-not $target.StartsWith($root+'\',[StringComparison]::OrdinalIgnoreCase)){throw 'Metadata path outside project'}
$cursor=$target
while($cursor.Length -ge $root.Length){
 $item=Get-Item -LiteralPath $cursor -Force
 if(($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $item.LinkType -eq 'HardLink'){throw 'Metadata links are forbidden'}
 if($cursor -eq $root){break}
 $cursor=[IO.Path]::GetDirectoryName($cursor)
}
$sections=[Security.AccessControl.AccessControlSections]::Access -bor [Security.AccessControl.AccessControlSections]::Owner -bor [Security.AccessControl.AccessControlSections]::Group
$acl=Get-Acl -LiteralPath $target
if($request.operation -eq 'restore'){
 if($request.sddl -isnot [string] -or $request.sddl.Length -gt 32768){throw 'Invalid checkpoint descriptor'}
 $acl.SetSecurityDescriptorSddlForm($request.sddl,$sections)
 Set-Acl -LiteralPath $target -AclObject $acl
 $acl=Get-Acl -LiteralPath $target
 if($acl.GetSecurityDescriptorSddlForm($sections) -ne $request.sddl){throw 'Restored descriptor differs from checkpoint'}
}
@{version=1;sddl=$acl.GetSecurityDescriptorSddlForm($sections)} | ConvertTo-Json -Compress
`;
async function operation(root,name,action,sddl){
 const target=await safePath(root,name);const windowsRoot=process.env.SystemRoot||process.env.WINDIR;
 if(!windowsRoot)throw Error('Windows system directory unavailable for file permissions');
 const binary=path.join(windowsRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const payload=JSON.stringify({root,target,operation:action,sddl});
 return await new Promise((resolve,reject)=>{
  const child=cp.execFile(binary,['-NoLogo','-NoProfile','-NonInteractive','-EncodedCommand',Buffer.from(program,'utf16le').toString('base64')],{windowsHide:true,timeout:15000,maxBuffer:131072,encoding:'utf8'},(error,stdout,stderr)=>{
   if(error){reject(Error('Не удалось '+(action==='read'?'сохранить':'восстановить')+' права Windows: '+String(stderr||error.message).slice(0,1500)));return;}
   try{const value=JSON.parse(stdout.replace(/^\uFEFF/,''));if(value.version!==1||typeof value.sddl!=='string'||value.sddl.length>32768)throw Error('Invalid metadata response');resolve(value);}catch(e){reject(e);}
  });
  child.stdin.on('error',()=>{});child.stdin.end(payload);
 });
}
async function capturePermissions(root,name){return process.platform==='win32'?operation(root,name,'read'):null;}
async function restorePermissions(root,name,metadata){
 if(process.platform!=='win32'||metadata==null)return;
 if(metadata.version!==1||typeof metadata.sddl!=='string'||metadata.sddl.length>32768)throw Error('Повреждённый checkpoint прав Windows');
 await operation(root,name,'restore',metadata.sddl);
}
module.exports={capturePermissions,restorePermissions};
