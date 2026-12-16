'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const templates=[
  ...['js','ts'].map(ext=>({
    label:ext==='ts'?'TypeScript':'JavaScript',description:'Node.js 24 · node:test',files:{
      'package.json':JSON.stringify({private:true,type:'module',scripts:{test:'node --test src/add.test.'+ext}},null,2)+'\n',
      ...(ext==='ts'?{'tsconfig.json':'{"compilerOptions":{"module":"NodeNext","allowImportingTsExtensions":true,"noEmit":true,"strict":true},"include":["src/add.ts"]}\n'}:{}),
      ['src/add.'+ext]:'export function add('+(ext==='ts'?'a: number, b: number':'a, b')+') {\n  return a + b;\n}\n',
      ['src/add.test.'+ext]:"import {test} from 'node:test';\nimport assert from 'node:assert/strict';\nimport {add} from './add."+ext+"';\n\ntest('add', () => assert.equal(add(2, 3), 5));\n"
    }
  })),
  {label:'Python',description:'Python 3 · pytest',files:{
    'pytest.ini':'[pytest]\ntestpaths = tests\n',
    'app.py':'def add(a, b):\n    return a + b\n',
    'tests/test_app.py':'from app import add\n\n\ndef test_add():\n    assert add(2, 3) == 5\n',
    'requirements-dev.txt':'pytest>=8,<10\n'
  }},
  {label:'Go',description:'Go 1.23+ · go test',files:{
    'go.mod':'module example.com/app\n\ngo 1.23\n',
    'main.go':'package main\n\nimport "fmt"\n\nfunc Add(a, b int) int { return a + b }\n\nfunc main() { fmt.Println(Add(2, 3)) }\n',
    'main_test.go':'package main\n\nimport "testing"\n\nfunc TestAdd(t *testing.T) {\n\tif Add(2, 3) != 5 {\n\t\tt.Fatal("expected 5")\n\t}\n}\n'
  }},
  {label:'Java',description:'JDK 17+ · Maven · JUnit',files:{
    'pom.xml':`<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>example</groupId>
  <artifactId>app</artifactId>
  <version>1.0-SNAPSHOT</version>
  <properties>
    <maven.compiler.release>17</maven.compiler.release>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
  </properties>
  <dependencies>
    <dependency>
      <groupId>junit</groupId><artifactId>junit</artifactId>
      <version>4.13.2</version><scope>test</scope>
    </dependency>
  </dependencies>
</project>
`,
    'src/main/java/example/App.java':'package example;\n\npublic class App {\n    public static int add(int a, int b) { return a + b; }\n    public static void main(String[] args) { System.out.println(add(2, 3)); }\n}\n',
    'src/test/java/example/AppTest.java':'package example;\n\nimport org.junit.Test;\nimport static org.junit.Assert.assertEquals;\n\npublic class AppTest {\n    @Test public void add() { assertEquals(5, App.add(2, 3)); }\n}\n'
  }},
  {label:'Kotlin',description:'JDK 17+ · Gradle · Kotlin/JVM',files:{
    'settings.gradle.kts':'pluginManagement { repositories { mavenCentral(); gradlePluginPortal() } }\nrootProject.name = "app"\n',
    'build.gradle.kts':'plugins {\n    kotlin("jvm") version "2.3.21"\n}\n\nrepositories { mavenCentral() }\ndependencies { testImplementation(kotlin("test-junit")) }\n',
    'src/main/kotlin/example/App.kt':'package example\n\nfun add(a: Int, b: Int) = a + b\n',
    'src/test/kotlin/example/AppTest.kt':'package example\n\nimport kotlin.test.Test\nimport kotlin.test.assertEquals\n\nclass AppTest {\n    @Test fun sum() { assertEquals(5, add(2, 3)) }\n}\n'
  }},
  require('./openal-template')
];
function invalidName(name) {
  if(typeof name!=='string'||!/^[\p{L}\p{N}_-][\p{L}\p{N}_. -]{0,79}$/u.test(name)||/[. ]$/.test(name)||/^(?:con|aux|prn|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name))return 'Укажите имя новой папки без разделителей пути';
}
async function create(parent,name,label){
  const template=templates.find(t=>t.label===label);
  if(!template||invalidName(name))throw Error('Укажите шаблон и корректное имя проекта');
  const root=path.join(await fs.realpath(parent),name);
  try{await fs.mkdir(root);}catch(e){if(e.code==='EEXIST')throw Error('Такой путь уже существует. Выберите другое имя');throw e;}
  for(const [file,content] of Object.entries(template.files)){
    const target=path.join(root,file);
    await fs.mkdir(path.dirname(target),{recursive:true});
    await fs.writeFile(target,content,{flag:'wx'});
  }
  return root;
}
async function wizard(v) {
  const template=await v.window.showQuickPick(templates,{title:'Новый проект с примером и тестом',placeHolder:'Выберите язык и систему сборки'});
  if(!template)return;
  const folder=await v.window.showOpenDialog({canSelectFiles:false,canSelectFolders:true,canSelectMany:false,openLabel:'Создать проект в этой папке'});
  if(folder?.[0]?.scheme!=='file')return;
  const name=await v.window.showInputBox({title:'Название нового проекта',prompt:folder[0].fsPath,validateInput:invalidName});
  if(!name)return;
  const root=await create(folder[0].fsPath,name,template.label);
  return v.commands.executeCommand('vscode.openFolder',v.Uri.file(root),{forceNewWindow:true});
}
module.exports={templates,create,invalidName,wizard};
